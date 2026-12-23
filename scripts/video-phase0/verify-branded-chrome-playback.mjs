import { execFile, spawn } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import { access, mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { arch, homedir, platform, release, tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build as esbuild } from 'esbuild'
import { assertDesktopRenderRuntime, killProcessTree } from '../../src/video-process.js'
import { findFfmpeg, findHeadlessBrowser } from '../../src/xhs-cli-export.js'
import { verifyOutputVideo } from './desktop-render.mjs'
import { computeGlobalSyncMarkersSec, createPhase0Fixture } from './fixture.mjs'

const execFileAsync = promisify(execFile)
const PHASE0_DIR = dirname(fileURLToPath(import.meta.url))

export const STRICT_CSP_HEADER = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"

const TRANSFER_CHUNK_BYTES = 2 * 1024 * 1024

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
})

const FFPROBE_CANDIDATES = [
  '/opt/homebrew/bin/ffprobe',
  '/usr/local/bin/ffprobe',
  '/usr/bin/ffprobe',
]

function getBrandedChromeCandidates(env = process.env, hostPlatform = platform()) {
  const home = env?.HOME || homedir()
  if (hostPlatform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    ]
  }
  if (hostPlatform === 'win32') {
    const localAppData = env?.LOCALAPPDATA || ''
    return [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      localAppData ? join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    ].filter(Boolean)
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/google-chrome',
  ]
}

function delay(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

function roundTo(value, digits = 3) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

async function isExecutableFile(filePath) {
  if (!filePath) return false
  try {
    await access(filePath, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

async function pathExists(targetPath) {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

function isPidDead(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true
  try {
    process.kill(pid, 0)
    return false
  } catch (err) {
    return err?.code === 'ESRCH'
  }
}

async function removeDirWithRetry(dirPath) {
  if (!dirPath) return
  for (let i = 0; i < 6; i += 1) {
    try {
      await rm(dirPath, { recursive: true, force: true })
      return
    } catch {
      await delay(150)
    }
  }
}

async function getToolVersion(binPath, args = ['--version']) {
  if (!binPath) return null
  try {
    const { stdout, stderr } = await execFileAsync(binPath, args, {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    })
    const firstLine = `${stdout || ''}\n${stderr || ''}`
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean)
    return firstLine || null
  } catch {
    return null
  }
}

function isUnbrandedOrNonChromePath(browserPath) {
  const lower = String(browserPath || '').toLowerCase()
  return (
    lower.includes('chrome for testing')
    || lower.includes('chromium')
    || lower.includes('microsoft edge')
    || lower.includes('microsoft-edge')
    || lower.includes('brave browser')
    || lower.includes('brave-browser')
    || lower.includes('.cache/rod')
    || lower.includes('.cache\\rod')
    || lower.includes('ms-playwright')
    || lower.includes('puppeteer/chrome')
    || lower.includes('puppeteer\\chrome')
    || lower.includes('chrome-headless-shell')
  )
}

function isBrandedGoogleChrome(browserPath, versionString, hostPlatform = platform()) {
  if (!browserPath || isUnbrandedOrNonChromePath(browserPath)) return false
  const lowerVer = String(versionString || '').toLowerCase()
  if (
    lowerVer.includes('chrome for testing')
    || lowerVer.includes('chromium')
    || lowerVer.includes('edge')
    || lowerVer.includes('brave')
  ) {
    return false
  }
  if (/^google chrome\s+\d+/i.test(String(versionString || '').trim())) {
    return true
  }
  // On Windows, chrome.exe --version often writes nothing to stdout; allow official Google Chrome install path.
  if (hostPlatform === 'win32' && !versionString) {
    const lowerPath = String(browserPath).toLowerCase()
    return lowerPath.endsWith('\\google\\chrome\\application\\chrome.exe')
  }
  return false
}

/**
 * Discovers ONLY branded Google Chrome on the current host OS.
 * Never falls back to unbranded Chromium, rod Chromium 128, Chrome for Testing, Edge, or Brave.
 */
export async function findBrandedGoogleChrome({ chromePath = null, env = process.env } = {}) {
  const tried = []
  const hostPlatform = platform()
  const explicit = String(chromePath || env?.BRANDED_CHROME_PATH || '').trim()

  const candidates = []
  if (explicit) {
    candidates.push({ path: explicit, source: chromePath ? 'cli:--chrome-path' : 'env:BRANDED_CHROME_PATH' })
  } else {
    for (const candidate of getBrandedChromeCandidates(env, hostPlatform)) {
      candidates.push({ path: candidate, source: 'os-standard' })
    }
    // Also consult shared findHeadlessBrowser() without ever accepting unbranded/non-Chrome binaries.
    const sharedBrowser = await findHeadlessBrowser(env)
    if (sharedBrowser) {
      candidates.push({ path: sharedBrowser, source: 'findHeadlessBrowser' })
    }
  }

  const seen = new Set()
  for (const candidate of candidates) {
    const normalized = resolve(candidate.path)
    if (seen.has(normalized)) continue
    seen.add(normalized)

    const executable = await isExecutableFile(candidate.path)
    if (!executable) {
      tried.push({ path: candidate.path, source: candidate.source, accepted: false, reason: 'not found or not executable' })
      continue
    }
    const version = await getToolVersion(candidate.path, ['--version'])
    if (!isBrandedGoogleChrome(candidate.path, version, hostPlatform)) {
      tried.push({
        path: candidate.path,
        source: candidate.source,
        version,
        accepted: false,
        reason: 'rejected: not branded Google Chrome (refusing unbranded Chromium / Chrome for Testing / Edge / Brave fallback)',
      })
      continue
    }
    tried.push({ path: candidate.path, source: candidate.source, version, accepted: true })
    return {
      found: true,
      path: candidate.path,
      source: candidate.source,
      version,
      tried,
    }
  }

  return {
    found: false,
    path: null,
    source: null,
    version: null,
    tried,
  }
}

async function findFfprobe(env = process.env, ffmpegPath = null) {
  const explicit = String(env?.FFPROBE_PATH || '').trim()
  if (explicit && await isExecutableFile(explicit)) return explicit
  if (ffmpegPath) {
    const sibling = join(dirname(ffmpegPath), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
    if (await isExecutableFile(sibling)) return sibling
  }
  for (const candidate of FFPROBE_CANDIDATES) {
    if (await isExecutableFile(candidate)) return candidate
  }
  return null
}

/**
 * Builds the browser-side verification bundle directly into `outBundlePath` via esbuild,
 * reusing Phase 0's fixture.mjs, stage-canvas.mjs, and mv3-harness/mp4-muxer-mini.mjs.
 */
async function buildBrowserRunnerBundle(outBundlePath) {
  const entrySource = `
import {
  computeGlobalSyncMarkersSec,
  createPhase0Fixture,
  generateSyncBeepWav,
} from './fixture.mjs'
import { createCanvasStage } from './stage-canvas.mjs'
import { createMp4Muxer } from './mv3-harness/mp4-muxer-mini.mjs'

const BACKPRESSURE_HIGH_WATER = 8
const AUDIO_CHUNK_FRAMES = 1024
const TEXT_DECODER = new TextDecoder('ascii')

const cspViolations = []
document.addEventListener('securitypolicyviolation', (event) => {
  cspViolations.push({
    violatedDirective: event.violatedDirective,
    effectiveDirective: event.effectiveDirective,
    blockedURI: event.blockedURI,
    sourceFile: event.sourceFile,
    lineNumber: event.lineNumber,
    columnNumber: event.columnNumber,
    sample: event.sample,
  })
})

window.__brandedVerifyMp4 = null

function setStatus(text) {
  const el = document.getElementById('status')
  if (el) el.textContent = text
}

function uint8ToBase64(bytes) {
  let binary = ''
  const sliceSize = 0x8000
  for (let i = 0; i < bytes.byteLength; i += sliceSize) {
    const sub = bytes.subarray(i, Math.min(i + sliceSize, bytes.byteLength))
    binary += String.fromCharCode.apply(null, sub)
  }
  return btoa(binary)
}

function toUint8Array(input) {
  if (!input) return null
  if (input instanceof Uint8Array) return input
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input)
  }
  return null
}

function getAvccLengthSize(avcC) {
  if (!avcC || avcC.byteLength < 5) return 4
  const size = (avcC[4] & 0x03) + 1
  return size === 1 || size === 2 || size === 4 ? size : 4
}

function parseAvccNalus(bytes, lengthSize) {
  if (!bytes || bytes.byteLength < lengthSize + 1) {
    return { valid: false, nalus: [] }
  }
  const nalus = []
  let offset = 0
  while (offset < bytes.byteLength) {
    if (offset + lengthSize > bytes.byteLength) {
      return { valid: false, nalus: [] }
    }
    let naluLen = 0
    for (let i = 0; i < lengthSize; i += 1) {
      naluLen = naluLen * 256 + bytes[offset + i]
    }
    if (naluLen <= 0 || offset + lengthSize + naluLen > bytes.byteLength) {
      return { valid: false, nalus: [] }
    }
    const naluType = bytes[offset + lengthSize] & 0x1f
    nalus.push({ length: naluLen, type: naluType })
    offset += lengthSize + naluLen
  }
  return { valid: offset === bytes.byteLength, nalus }
}

function looksLikeAnnexBStartCode(bytes) {
  if (bytes.byteLength >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 1) {
    return true
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1) {
    return true
  }
  return false
}

function bytesEqual(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function parsePcmWavPlanarChunks(wavBytes, chunkFrames = AUDIO_CHUNK_FRAMES) {
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength)
  let sampleRate = 44100
  let numChannels = 2
  let bitsPerSample = 16
  let dataOffset = -1
  let dataSize = 0

  let offset = 12
  while (offset + 8 <= wavBytes.byteLength) {
    const id = TEXT_DECODER.decode(wavBytes.subarray(offset, offset + 4))
    const size = view.getUint32(offset + 4, true)
    const payloadStart = offset + 8
    if (id === 'fmt ' && size >= 16) {
      numChannels = view.getUint16(payloadStart + 2, true)
      sampleRate = view.getUint32(payloadStart + 4, true)
      bitsPerSample = view.getUint16(payloadStart + 14, true)
    } else if (id === 'data') {
      dataOffset = payloadStart
      dataSize = Math.min(size, wavBytes.byteLength - payloadStart)
      break
    }
    offset = payloadStart + size + (size & 1)
  }

  if (dataOffset < 0 || bitsPerSample !== 16) {
    throw new Error('Failed to parse 16-bit PCM WAV data chunk')
  }

  const bytesPerFrame = numChannels * 2
  const totalFrames = Math.floor(dataSize / bytesPerFrame)
  return {
    sampleRate,
    numChannels,
    totalFrames,
    chunkFrames,
    readChunk(startFrame) {
      const count = Math.min(chunkFrames, totalFrames - startFrame)
      if (count <= 0) return null
      const planar = new Float32Array(count * numChannels)
      for (let i = 0; i < count; i += 1) {
        const frameByte = dataOffset + (startFrame + i) * bytesPerFrame
        for (let ch = 0; ch < numChannels; ch += 1) {
          planar[ch * count + i] = view.getInt16(frameByte + ch * 2, true) / 32768
        }
      }
      return {
        data: planar,
        numberOfFrames: count,
        numberOfChannels: numChannels,
        sampleRate,
        timestampUs: Math.round((startFrame * 1_000_000) / sampleRate),
      }
    },
  }
}

async function selectVideoEncoderConfig({ width, height, fps, bitrate }) {
  if (typeof VideoEncoder !== 'function') {
    throw new Error('VideoEncoder API is unavailable in this browser context')
  }
  const codecs = [
    'avc1.640028',
    'avc1.4d0028',
    'avc1.420028',
    'avc1.42e028',
    'avc1.42001f',
  ]
  const latencyModes = ['realtime', 'quality']
  for (const codec of codecs) {
    for (const latencyMode of latencyModes) {
      const candidate = {
        codec,
        width,
        height,
        framerate: fps,
        bitrate,
        avc: { format: 'avc' },
        latencyMode,
        hardwareAcceleration: 'no-preference',
      }
      try {
        const res = await VideoEncoder.isConfigSupported(candidate)
        if (res?.supported) {
          return {
            ...candidate,
            ...(res.config || {}),
            avc: res.config?.avc || candidate.avc,
          }
        }
      } catch {
        // Try next candidate
      }
    }
  }
  throw new Error('No supported H.264 AVCC VideoEncoder config found')
}

async function selectAudioEncoderConfig({ sampleRate, numberOfChannels, bitrate }) {
  if (typeof AudioEncoder !== 'function') {
    throw new Error('AudioEncoder API is unavailable in this browser context')
  }
  const candidates = [
    { codec: 'mp4a.40.2', sampleRate, numberOfChannels, bitrate, aac: { format: 'aac' } },
    { codec: 'mp4a.40.2', sampleRate, numberOfChannels, bitrate },
  ]
  for (const candidate of candidates) {
    try {
      const res = await AudioEncoder.isConfigSupported(candidate)
      if (res?.supported) {
        return {
          ...candidate,
          ...(res.config || {}),
          ...(candidate.aac ? { aac: res.config?.aac || candidate.aac } : {}),
        }
      }
    } catch {
      // Try next candidate
    }
  }
  throw new Error('No supported AAC (mp4a.40.2) AudioEncoder config found')
}

async function measureAudioEncoderPrimingSamples(audioConfig) {
  if (typeof AudioEncoder !== 'function' || typeof AudioDecoder !== 'function') {
    return {
      priming: 0,
      source: 'none',
      audioDecoderSupported: false,
      reason: 'AudioEncoder/AudioDecoder unavailable',
    }
  }
  const sampleRate = audioConfig.sampleRate
  const numChannels = audioConfig.numberOfChannels
  const probeFrames = 16384
  const pulseStart = 2048
  const pulseLen = Math.round(0.015 * sampleRate)
  const omega = (2 * Math.PI * 1000) / sampleRate

  const chunks = []
  let decoderDesc = null
  const encErrors = []
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      if (!decoderDesc && meta?.decoderConfig?.description) {
        const view = toUint8Array(meta.decoderConfig.description)
        if (view) decoderDesc = view.slice()
      }
      const copy = new Uint8Array(chunk.byteLength)
      chunk.copyTo(copy)
      chunks.push({
        type: chunk.type,
        timestamp: chunk.timestamp,
        duration: chunk.duration,
        data: copy,
      })
    },
    error(err) {
      encErrors.push(err?.message || String(err))
    },
  })

  try {
    encoder.configure(audioConfig)
    for (let offset = 0; offset < probeFrames; offset += AUDIO_CHUNK_FRAMES) {
      const count = Math.min(AUDIO_CHUNK_FRAMES, probeFrames - offset)
      const planar = new Float32Array(count * numChannels)
      for (let i = 0; i < count; i += 1) {
        const idx = offset + i
        const v = (idx >= pulseStart && idx < pulseStart + pulseLen)
          ? 0.7 * Math.sin(omega * (idx - pulseStart))
          : 0
        for (let ch = 0; ch < numChannels; ch += 1) {
          planar[ch * count + i] = v
        }
      }
      const data = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: count,
        numberOfChannels: numChannels,
        timestamp: Math.round((offset * 1_000_000) / sampleRate),
        data: planar,
      })
      try {
        encoder.encode(data)
      } finally {
        data.close()
      }
    }
    await encoder.flush()
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }

  if (encErrors.length > 0 || chunks.length === 0) {
    return {
      priming: 0,
      source: 'none',
      audioDecoderSupported: false,
      chunkCount: chunks.length,
      reason: 'encode failed: ' + encErrors.join('; '),
    }
  }

  const decConfig = {
    codec: audioConfig.codec,
    sampleRate,
    numberOfChannels: numChannels,
    ...(decoderDesc ? { description: decoderDesc } : {}),
  }
  let decSupported = false
  try {
    const sup = await AudioDecoder.isConfigSupported(decConfig)
    decSupported = Boolean(sup?.supported)
  } catch {
    decSupported = false
  }
  if (!decSupported) {
    return {
      priming: 0,
      source: 'fallback-disallowed',
      audioDecoderSupported: false,
      chunkCount: chunks.length,
      ascHex: decoderDesc ? Array.from(decoderDesc).map(b => b.toString(16).padStart(2, '0')).join(' ') : null,
      reason: 'AudioDecoder.isConfigSupported returned false for mp4a.40.2 (branded Chrome gate requires decoder-measured priming)',
    }
  }

  let decodedSampleCursor = 0
  let onsetFrame = -1
  let copyErr = null
  const decErrors = []
  const decoder = new AudioDecoder({
    output(audioData) {
      try {
        if (onsetFrame < 0) {
          const fmt = audioData.format
          const count = audioData.numberOfFrames
          const chCount = audioData.numberOfChannels
          const sizeBytes = audioData.allocationSize({ planeIndex: 0, format: fmt })
          const raw = new Uint8Array(sizeBytes)
          audioData.copyTo(raw, { planeIndex: 0, format: fmt })
          const isPlanar = fmt.endsWith('-planar')
          if (fmt.startsWith('f32')) {
            const view = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
            const stride = isPlanar ? 1 : chCount
            for (let i = 0; i < count; i += 1) {
              if (Math.abs(view[i * stride]) >= 0.2) {
                onsetFrame = decodedSampleCursor + i
                break
              }
            }
          } else if (fmt.startsWith('s16')) {
            const view = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2)
            const stride = isPlanar ? 1 : chCount
            for (let i = 0; i < count; i += 1) {
              if (Math.abs(view[i * stride]) / 32768 >= 0.2) {
                onsetFrame = decodedSampleCursor + i
                break
              }
            }
          }
        }
        decodedSampleCursor += audioData.numberOfFrames
      } catch (err) {
        copyErr = err?.message || String(err)
      } finally {
        audioData.close()
      }
    },
    error(err) {
      decErrors.push(err?.message || String(err))
    },
  })

  try {
    decoder.configure(decConfig)
    for (let i = 0; i < chunks.length; i += 1) {
      const c = chunks[i]
      decoder.decode(new EncodedAudioChunk({
        type: c.type,
        timestamp: c.timestamp,
        duration: c.duration,
        data: c.data,
      }))
    }
    await decoder.flush()
  } catch (err) {
    return {
      priming: 0,
      source: 'none',
      audioDecoderSupported: true,
      chunkCount: chunks.length,
      decErrors,
      reason: 'AudioDecoder threw: ' + (err?.message || String(err)),
    }
  } finally {
    if (decoder.state !== 'closed') decoder.close()
  }

  if (copyErr || decErrors.length > 0 || onsetFrame < pulseStart) {
    return {
      priming: 0,
      source: 'none',
      audioDecoderSupported: true,
      chunkCount: chunks.length,
      decodedSampleCursor,
      onsetFrame,
      pulseStart,
      reason: copyErr || decErrors.join('; ') || ('onsetFrame=' + onsetFrame + ' < pulseStart=' + pulseStart),
    }
  }
  const priming = onsetFrame - pulseStart
  if (!Number.isInteger(priming) || priming < 0 || priming > 8192) {
    return {
      priming: 0,
      source: 'none',
      audioDecoderSupported: true,
      chunkCount: chunks.length,
      decodedSampleCursor,
      onsetFrame,
      pulseStart,
      measuredPrimingOutOfRange: priming,
      reason: 'Measured AAC priming out of range (0..8192): ' + priming,
    }
  }
  return {
    priming,
    source: 'decoder-measured',
    audioDecoderSupported: true,
    chunkCount: chunks.length,
    decodedSampleCursor,
    onsetFrame,
    pulseStart,
    ascHex: decoderDesc ? Array.from(decoderDesc).map(b => b.toString(16).padStart(2, '0')).join(' ') : null,
  }
}

/**
 * Targeted branded-Chrome WebCodecs probe that specifically exercises real H.264 P-frames
 * whose AVCC NALU length falls in 256..511 bytes (leading bytes 0x00 0x00 0x01 xx, identical
 * to a 3-byte Annex-B start code) and verifies mp4-muxer-mini preserves them unmodified and
 * VideoDecoder decodes all frames cleanly.
 */
async function runAvcc256To511PFrameProbe() {
  const width = 320
  const height = 240
  const fps = 24
  const probeCanvas = document.createElement('canvas')
  probeCanvas.width = width
  probeCanvas.height = height
  const ctx = probeCanvas.getContext('2d')

  const config = await selectVideoEncoderConfig({
    width,
    height,
    fps,
    bitrate: 180_000,
  })

  const chunks = []
  let avcC = null
  const encErrors = []
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      if (!avcC && meta?.decoderConfig?.description) {
        const view = toUint8Array(meta.decoderConfig.description)
        if (view) avcC = view.slice()
      }
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      chunks.push({
        type: chunk.type,
        timestamp: chunk.timestamp,
        duration: chunk.duration,
        data,
        meta,
      })
    },
    error(err) {
      encErrors.push(err?.message || String(err))
    },
  })

  try {
    encoder.configure(config)
    // Vary small moving block sizes across frames to naturally trigger 256..511 B P-frames
    for (let i = 0; i < 48; i += 1) {
      ctx.fillStyle = '#181614'
      ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = '#2c2723'
      ctx.fillRect(16, 16, width - 32, height - 32)
      // Tiny incremental detail changes produce compact P-frames across 80..900 bytes
      const barCount = 1 + (i % 6)
      for (let b = 0; b < barCount; b += 1) {
        ctx.fillStyle = b % 2 === 0 ? '#f59e0b' : '#38bdf8'
        ctx.fillRect(32 + ((i * 7 + b * 29) % 220), 40 + b * 24, 10 + (i % 12), 10)
      }
      const frame = new VideoFrame(probeCanvas, {
        timestamp: Math.round((i * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      })
      try {
        encoder.encode(frame, { keyFrame: i === 0 })
      } finally {
        frame.close()
      }
    }
    await encoder.flush()
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }

  const lengthSize = getAvccLengthSize(avcC)
  let validAvccCount = 0
  let pFrames256To511 = 0
  let pFramesWith000001Prefix = 0
  const matchedSizes = []

  const muxer = createMp4Muxer({ width, height, fps })
  for (let i = 0; i < chunks.length; i += 1) {
    const c = chunks[i]
    const parsed = parseAvccNalus(c.data, lengthSize)
    if (parsed.valid) validAvccCount += 1
    if (c.type === 'delta') {
      const has256To511Nalu = parsed.nalus.some(n => n.length >= 256 && n.length <= 511)
      if (has256To511Nalu) {
        pFrames256To511 += 1
        if (matchedSizes.length < 8) matchedSizes.push(c.data.byteLength)
      }
      if (c.data.byteLength >= 3 && c.data[0] === 0 && c.data[1] === 0 && c.data[2] === 1) {
        pFramesWith000001Prefix += 1
      }
    }
    muxer.addVideoChunk(
      { type: c.type, timestamp: c.timestamp, duration: c.duration, data: c.data },
      i === 0 ? c.meta : undefined,
    )
  }

  // Also test an exact synthetic 300-byte AVCC delta sample (prefix 00 00 01 2c) through the muxer
  // to guarantee deterministic coverage of the 256-511 B boundary even if encoder bitrate shifts.
  const syntheticPayloadLen = 300
  const syntheticSample = new Uint8Array(4 + syntheticPayloadLen)
  new DataView(syntheticSample.buffer).setUint32(0, syntheticPayloadLen, false)
  syntheticSample[4] = 0x41 // non-IDR slice NALU header
  for (let i = 5; i < syntheticSample.byteLength; i += 1) {
    syntheticSample[i] = (i * 31) & 0xff
  }
  const syntheticMuxer = createMp4Muxer({ width, height, fps })
  if (chunks.length > 0) {
    syntheticMuxer.addVideoChunk(
      { type: chunks[0].type, timestamp: 0, duration: Math.round(1_000_000 / fps), data: chunks[0].data },
      chunks[0].meta,
    )
    syntheticMuxer.addVideoChunk(
      { type: 'delta', timestamp: Math.round(1_000_000 / fps), duration: Math.round(1_000_000 / fps), data: syntheticSample },
    )
  }
  const syntheticMp4 = chunks.length > 0 ? syntheticMuxer.finalize() : new Uint8Array(0)
  // Find mdat payload in syntheticMp4 and verify syntheticSample bytes are preserved verbatim after keyframe.
  let syntheticPreservedVerbatim = false
  if (syntheticMp4.byteLength > syntheticSample.byteLength) {
    const tail = syntheticMp4.subarray(syntheticMp4.byteLength - syntheticSample.byteLength)
    syntheticPreservedVerbatim = bytesEqual(tail, syntheticSample)
  }

  const mp4Bytes = muxer.finalize()
  const muxerStats = muxer.getStats()

  // Locate mdat box inside mp4Bytes and verify every real Chrome chunk (including all 256..511 B P-frames)
  // was preserved byte-for-byte without Annex-B misclassification or truncation.
  let expectedMdatBytes = 0
  for (const c of chunks) expectedMdatBytes += c.data.byteLength
  const expectedMdat = new Uint8Array(expectedMdatBytes)
  let copyOffset = 0
  for (const c of chunks) {
    expectedMdat.set(c.data, copyOffset)
    copyOffset += c.data.byteLength
  }

  let mdatPayload = null
  const mp4View = new DataView(mp4Bytes.buffer, mp4Bytes.byteOffset, mp4Bytes.byteLength)
  let boxPos = 0
  while (boxPos + 8 <= mp4Bytes.byteLength) {
    const boxSize = mp4View.getUint32(boxPos, false)
    const boxType = String.fromCharCode(
      mp4Bytes[boxPos + 4],
      mp4Bytes[boxPos + 5],
      mp4Bytes[boxPos + 6],
      mp4Bytes[boxPos + 7],
    )
    if (boxSize < 8 || boxPos + boxSize > mp4Bytes.byteLength) break
    if (boxType === 'mdat') {
      mdatPayload = mp4Bytes.subarray(boxPos + 8, boxPos + boxSize)
      break
    }
    boxPos += boxSize
  }
  const realChunksPreservedVerbatimInMdat = Boolean(
    mdatPayload
    && chunks.length > 0
    && muxerStats.mdatBytes === expectedMdatBytes
    && bytesEqual(mdatPayload, expectedMdat),
  )

  // Decode post-mux mdat slices back through branded Chrome VideoDecoder to confirm AVCC stream integrity.
  let decodedFrames = 0
  const decErrors = []
  if (typeof VideoDecoder === 'function' && avcC && chunks.length > 0 && realChunksPreservedVerbatimInMdat) {
    const decoder = new VideoDecoder({
      output(frame) {
        decodedFrames += 1
        frame.close()
      },
      error(err) {
        decErrors.push(err?.message || String(err))
      },
    })
    try {
      decoder.configure({
        codec: config.codec,
        codedWidth: width,
        codedHeight: height,
        description: avcC,
      })
      let mdatCursor = 0
      for (const c of chunks) {
        const muxedSlice = mdatPayload.subarray(mdatCursor, mdatCursor + c.data.byteLength)
        mdatCursor += c.data.byteLength
        decoder.decode(new EncodedVideoChunk({
          type: c.type,
          timestamp: c.timestamp,
          duration: c.duration,
          data: muxedSlice,
        }))
      }
      await decoder.flush()
    } finally {
      if (decoder.state !== 'closed') decoder.close()
    }
  }

  return {
    codec: config.codec,
    totalChunks: chunks.length,
    validAvccCount,
    avcCLengthSize: lengthSize,
    pFrames256To511Observed: pFrames256To511,
    pFramesWith000001PrefixObserved: pFramesWith000001Prefix,
    sampleMatchedByteLengths: matchedSizes,
    expectedMdatBytes,
    muxedMdatBytes: muxerStats.mdatBytes,
    realChunksPreservedVerbatimInMdat,
    synthetic300Byte000001PreservedVerbatim: syntheticPreservedVerbatim,
    muxedMp4ByteLength: mp4Bytes.byteLength,
    decodedFrames,
    encErrors,
    decErrors,
  }
}

function waitForQueueDrainStep(videoEncoder, audioEncoder, timeoutMs = 4) {
  return new Promise((resolvePromise) => {
    let settled = false
    const onDequeue = () => finish()
    const timer = setTimeout(() => finish(), timeoutMs)
    function finish() {
      if (settled) return
      settled = true
      clearTimeout(timer)
      videoEncoder?.removeEventListener('dequeue', onDequeue)
      audioEncoder?.removeEventListener('dequeue', onDequeue)
      resolvePromise()
    }
    videoEncoder?.addEventListener('dequeue', onDequeue, { once: true })
    audioEncoder?.addEventListener('dequeue', onDequeue, { once: true })
  })
}

async function runEncodeAndInspect({ durationSec = 10, videoBitrate = 4_000_000, audioBitrate = 128_000 } = {}) {
  const startMs = performance.now()
  cspViolations.length = 0
  window.__brandedVerifyMp4 = null

  const canvas = document.getElementById('stage-canvas')
  if (!canvas) throw new Error('Missing #stage-canvas')

  const project = createPhase0Fixture({ durationSec })
  const fps = project.fps
  const sampleRate = 44100
  const channels = 2
  const markerTimesSec = computeGlobalSyncMarkersSec(project)

  setStatus('initializing stage')
  const stage = createCanvasStage(canvas)
  await stage.init(project, project.assets)

  const videoConfig = await selectVideoEncoderConfig({
    width: project.width,
    height: project.height,
    fps,
    bitrate: videoBitrate,
  })
  const audioConfig = await selectAudioEncoderConfig({
    sampleRate,
    numberOfChannels: channels,
    bitrate: audioBitrate,
  })

  setStatus('measuring AAC priming via AudioDecoder')
  const audioPrimingDiag = await measureAudioEncoderPrimingSamples(audioConfig)
  const audioPrimingSamples = audioPrimingDiag.priming

  setStatus('running 256-511 B P-frame AVCC probe')
  const avcc256To511Probe = await runAvcc256To511PFrameProbe()

  setStatus('encoding 10s Phase 0 fixture')
  const muxer = createMp4Muxer({
    width: project.width,
    height: project.height,
    fps,
    sampleRate,
    channels,
    audioBitrate,
    audioPrimingSamples,
  })

  let avcCBytes = null
  let avcCLengthSize = 4
  let videoChunkCount = 0
  let keyChunkCount = 0
  let deltaChunkCount = 0
  let validAvccChunkCount = 0
  let nonAvccChunkCount = 0
  let annexBLookingAvccChunkCount = 0
  let mainPFrames256To511Count = 0
  let mainNalus256To511Count = 0
  let minDeltaBytes = Infinity
  let maxDeltaBytes = 0
  let firstVideoHasDesc = false
  let firstVideoDescLen = 0
  let firstVideoPrefixHex = null
  let audioChunkCount = 0
  let firstAudioHasDesc = false
  let firstAudioDescLen = 0
  const encoderErrors = []

  const videoEncoder = new VideoEncoder({
    output(chunk, meta) {
      const bytes = new Uint8Array(chunk.byteLength)
      chunk.copyTo(bytes)
      if (videoChunkCount === 0) {
        const descView = toUint8Array(meta?.decoderConfig?.description)
        if (descView) {
          avcCBytes = descView.slice()
          avcCLengthSize = getAvccLengthSize(avcCBytes)
          firstVideoHasDesc = true
          firstVideoDescLen = avcCBytes.byteLength
        }
        firstVideoPrefixHex = Array.from(bytes.subarray(0, 16))
          .map(b => b.toString(16).padStart(2, '0'))
          .join(' ')
      }
      videoChunkCount += 1
      if (chunk.type === 'key') {
        keyChunkCount += 1
      } else {
        deltaChunkCount += 1
        if (bytes.byteLength < minDeltaBytes) minDeltaBytes = bytes.byteLength
        if (bytes.byteLength > maxDeltaBytes) maxDeltaBytes = bytes.byteLength
      }
      const parsed = parseAvccNalus(bytes, avcCLengthSize)
      if (parsed.valid) {
        validAvccChunkCount += 1
        if (looksLikeAnnexBStartCode(bytes)) {
          annexBLookingAvccChunkCount += 1
        }
        let chunkHas256To511 = false
        for (const nalu of parsed.nalus) {
          if (nalu.length >= 256 && nalu.length <= 511) {
            mainNalus256To511Count += 1
            chunkHas256To511 = true
          }
        }
        if (chunk.type === 'delta' && chunkHas256To511) {
          mainPFrames256To511Count += 1
        }
      } else {
        nonAvccChunkCount += 1
      }
      muxer.addVideoChunk({ type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration, data: bytes }, meta)
    },
    error(err) {
      encoderErrors.push('VideoEncoder: ' + (err?.message || String(err)))
    },
  })

  const audioEncoder = new AudioEncoder({
    output(chunk, meta) {
      if (audioChunkCount === 0) {
        const descView = toUint8Array(meta?.decoderConfig?.description)
        firstAudioHasDesc = Boolean(descView)
        firstAudioDescLen = descView ? descView.byteLength : 0
      }
      audioChunkCount += 1
      muxer.addAudioChunk(chunk, meta)
    },
    error(err) {
      encoderErrors.push('AudioEncoder: ' + (err?.message || String(err)))
    },
  })

  const drainIfNeeded = async () => {
    let waited = 0
    while (
      encoderErrors.length === 0
      && waited < 2000
      && (
        (videoEncoder.state === 'configured' && videoEncoder.encodeQueueSize >= BACKPRESSURE_HIGH_WATER)
        || (audioEncoder.state === 'configured' && audioEncoder.encodeQueueSize >= BACKPRESSURE_HIGH_WATER)
      )
    ) {
      await waitForQueueDrainStep(videoEncoder, audioEncoder, 4)
      waited += 1
    }
  }

  try {
    videoEncoder.configure(videoConfig)
    audioEncoder.configure(audioConfig)

    const wavBytes = generateSyncBeepWav({
      durationSec: project.durationSec,
      sampleRate,
      markerTimesSec,
    })
    const pcmReader = parsePcmWavPlanarChunks(wavBytes, AUDIO_CHUNK_FRAMES)
    let audioFrameCursor = 0

    const feedAudioUpTo = async (targetTimestampUs) => {
      while (audioFrameCursor < pcmReader.totalFrames) {
        if (encoderErrors.length > 0) break
        const nextTsUs = Math.round((audioFrameCursor * 1_000_000) / pcmReader.sampleRate)
        if (targetTimestampUs !== null && nextTsUs > targetTimestampUs) break
        const pcmChunk = pcmReader.readChunk(audioFrameCursor)
        if (!pcmChunk) break
        audioFrameCursor += pcmChunk.numberOfFrames
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: pcmChunk.sampleRate,
          numberOfFrames: pcmChunk.numberOfFrames,
          numberOfChannels: pcmChunk.numberOfChannels,
          timestamp: pcmChunk.timestampUs,
          data: pcmChunk.data,
        })
        try {
          audioEncoder.encode(audioData)
        } finally {
          audioData.close()
        }
        await drainIfNeeded()
      }
    }

    let globalFrame = 0
    for (const scene of project.scenes) {
      const sceneFrameCount = Math.max(1, Math.round(scene.localDuration * fps))
      for (let frameIdx = 0; frameIdx < sceneFrameCount; frameIdx += 1) {
        if (encoderErrors.length > 0) {
          throw new Error(encoderErrors.join('; '))
        }
        const localT = frameIdx / fps
        const timestampUs = Math.round((globalFrame * 1_000_000) / fps)
        const nextTimestampUs = Math.round(((globalFrame + 1) * 1_000_000) / fps)
        const durationUs = Math.max(1, nextTimestampUs - timestampUs)

        await feedAudioUpTo(nextTimestampUs)
        stage.renderSceneAt(scene.id, localT, { showSubtitles: true })

        const videoFrame = new VideoFrame(canvas, {
          timestamp: timestampUs,
          duration: durationUs,
        })
        try {
          videoEncoder.encode(videoFrame, { keyFrame: globalFrame % fps === 0 })
        } finally {
          videoFrame.close()
        }
        globalFrame += 1
        await drainIfNeeded()
      }
    }

    await feedAudioUpTo(null)
    await Promise.all([videoEncoder.flush(), audioEncoder.flush()])
    if (encoderErrors.length > 0) {
      throw new Error(encoderErrors.join('; '))
    }
  } finally {
    if (videoEncoder.state !== 'closed') videoEncoder.close()
    if (audioEncoder.state !== 'closed') audioEncoder.close()
  }

  const mp4Bytes = muxer.finalize()
  const muxerStats = muxer.getStats()
  window.__brandedVerifyMp4 = mp4Bytes
  setStatus('encoded mp4 (' + mp4Bytes.byteLength + ' bytes)')

  const avcFraming = (videoChunkCount > 0 && firstVideoHasDesc && nonAvccChunkCount === 0)
    ? 'avcc'
    : (validAvccChunkCount === 0 ? 'annexb' : 'mixed')

  return {
    userAgent: navigator.userAgent,
    origin: location.origin,
    href: location.href,
    durationSec: project.durationSec,
    expectedFrames: project.totalFrames,
    expectedMarkerTimesSec: markerTimesSec,
    videoConfig,
    audioConfig,
    avcFraming,
    avcCLengthSize,
    firstVideoHasDesc,
    firstVideoDescLen,
    firstVideoPrefixHex,
    videoChunkCount,
    keyChunkCount,
    deltaChunkCount,
    validAvccChunkCount,
    nonAvccChunkCount,
    annexBLookingAvccChunkCount,
    mainPFrames256To511Count,
    mainNalus256To511Count,
    minDeltaBytes: Number.isFinite(minDeltaBytes) ? minDeltaBytes : null,
    maxDeltaBytes: deltaChunkCount > 0 ? maxDeltaBytes : null,
    avcc256To511Probe,
    audioChunkCount,
    firstAudioHasDesc,
    firstAudioDescLen,
    audioPrimingSamples,
    audioPrimingDiag,
    muxerStats,
    mp4ByteLength: mp4Bytes.byteLength,
    cspViolations: [...cspViolations],
    elapsedMs: Math.round(performance.now() - startMs),
  }
}

async function verifyVideoElementPlayback({ url = '/output.mp4', seekTargetsSec = [0.5, 3.5, 7.5] } = {}) {
  const video = document.getElementById('playback-video')
  if (!video) throw new Error('Missing #playback-video')

  video.pause()
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'

  const waitForEvent = (el, eventName, timeoutMs = 15000) => new Promise((resolvePromise, rejectPromise) => {
    let settled = false
    const onOk = () => finish(resolvePromise)
    const onErr = () => {
      const code = el.error?.code ?? 'unknown'
      const msg = el.error?.message || 'HTMLMediaElement error'
      finish(() => rejectPromise(new Error('video error (code ' + code + '): ' + msg)))
    }
    const timer = setTimeout(() => {
      finish(() => rejectPromise(new Error('Timed out waiting for <video> ' + eventName + ' after ' + timeoutMs + 'ms')))
    }, timeoutMs)
    function finish(fn) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      el.removeEventListener(eventName, onOk)
      el.removeEventListener('error', onErr)
      fn()
    }
    el.addEventListener(eventName, onOk, { once: true })
    el.addEventListener('error', onErr, { once: true })
  })

  const metaPromise = waitForEvent(video, 'loadedmetadata', 15000)
  const dataPromise = waitForEvent(video, 'loadeddata', 15000)
  video.src = url
  video.load()
  await metaPromise
  await dataPromise

  // Play briefly to verify real frame decode progression.
  const playStartTime = video.currentTime
  await video.play()
  const playDeadline = performance.now() + 2500
  while (performance.now() < playDeadline) {
    const q = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null
    if (video.currentTime - playStartTime >= 0.45 && (q ? q.totalVideoFrames >= 4 : true)) {
      break
    }
    await new Promise(r => setTimeout(r, 50))
  }
  video.pause()

  const playedTimeSec = Math.round(video.currentTime * 1000) / 1000
  const qualityAfterPlay = typeof video.getVideoPlaybackQuality === 'function'
    ? {
        totalVideoFrames: video.getVideoPlaybackQuality().totalVideoFrames,
        droppedVideoFrames: video.getVideoPlaybackQuality().droppedVideoFrames,
        corruptedVideoFrames: video.getVideoPlaybackQuality().corruptedVideoFrames,
      }
    : null

  // Verify seeking to each sync marker and sampling decoded frame pixels via offscreen 2D canvas.
  const sampleCanvas = document.createElement('canvas')
  sampleCanvas.width = 40
  sampleCanvas.height = 40
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true })
  const seekResults = []

  for (const targetSec of seekTargetsSec) {
    const seekPromise = waitForEvent(video, 'seeked', 10000)
    video.currentTime = targetSec
    await seekPromise
    // Allow compositor one frame tick so video frame is ready to draw
    await new Promise(r => requestAnimationFrame(() => r()))
    sampleCtx.drawImage(video, Math.max(0, video.videoWidth - 40), 0, 40, 40, 0, 0, 40, 40)
    const pixels = sampleCtx.getImageData(0, 0, 40, 40).data
    let sumLuma = 0
    for (let i = 0; i < pixels.length; i += 4) {
      sumLuma += 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]
    }
    const meanTopRightLuma = Math.round((sumLuma / (40 * 40)) * 100) / 100
    seekResults.push({
      targetSec,
      actualSec: Math.round(video.currentTime * 1000) / 1000,
      diffSec: Math.round(Math.abs(video.currentTime - targetSec) * 1000) / 1000,
      readyState: video.readyState,
      meanTopRightLuma,
      error: video.error ? { code: video.error.code, message: video.error.message } : null,
    })
  }

  const finalQuality = typeof video.getVideoPlaybackQuality === 'function'
    ? {
        totalVideoFrames: video.getVideoPlaybackQuality().totalVideoFrames,
        droppedVideoFrames: video.getVideoPlaybackQuality().droppedVideoFrames,
        corruptedVideoFrames: video.getVideoPlaybackQuality().corruptedVideoFrames,
      }
    : qualityAfterPlay

  return {
    ok: (
      video.error === null
      && video.videoWidth > 0
      && video.videoHeight > 0
      && Number.isFinite(video.duration)
      && video.duration > 0
      && playedTimeSec > 0
      && (finalQuality ? finalQuality.totalVideoFrames > 0 && finalQuality.corruptedVideoFrames === 0 : true)
      && seekResults.every(s => s.error === null && s.readyState >= 2 && s.diffSec <= 0.15)
      && cspViolations.length === 0
    ),
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    durationSec: Math.round(video.duration * 1000) / 1000,
    readyState: video.readyState,
    playedTimeSec,
    playbackQuality: finalQuality,
    webkitDecodedFrameCount: typeof video.webkitDecodedFrameCount === 'number' ? video.webkitDecodedFrameCount : null,
    seekResults,
    error: video.error ? { code: video.error.code, message: video.error.message } : null,
    cspViolations: [...cspViolations],
  }
}

window.__brandedVerify = {
  runEncodeAndInspect,
  verifyVideoElementPlayback,
  getMp4Info() {
    const buf = window.__brandedVerifyMp4
    return {
      available: buf instanceof Uint8Array,
      byteLength: buf instanceof Uint8Array ? buf.byteLength : 0,
    }
  },
  readMp4ChunkBase64(offset, length) {
    const buf = window.__brandedVerifyMp4
    if (!(buf instanceof Uint8Array)) return ''
    const start = Math.max(0, Math.min(buf.byteLength, offset | 0))
    const end = Math.max(start, Math.min(buf.byteLength, start + (length | 0)))
    if (start >= end) return ''
    return uint8ToBase64(buf.subarray(start, end))
  },
  clearMp4() {
    window.__brandedVerifyMp4 = null
    return true
  },
  getCspViolations: () => [...cspViolations],
}

window.__brandedVerifyReady = true
setStatus('ready')
`

  await esbuild({
    stdin: {
      contents: entrySource,
      resolveDir: PHASE0_DIR,
      sourcefile: 'branded-chrome-runner-entry.mjs',
      loader: 'js',
    },
    outfile: outBundlePath,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    minify: false,
    legalComments: 'none',
    logLevel: 'silent',
  })
}

function buildRunnerHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${STRICT_CSP_HEADER}" />
  <title>Branded Chrome WebCodecs / AAC Priming / Playback Verifier</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      background: #0f0d0c;
      color: #f7f3eb;
      font-family: -apple-system, BlinkMacSystemFont, sans-serif;
    }
    #stage-canvas {
      display: block;
      width: 1080px;
      height: 1440px;
    }
    #playback-video {
      display: block;
      width: 360px;
      height: 480px;
    }
    #status {
      position: fixed;
      left: 8px;
      bottom: 8px;
      padding: 4px 8px;
      background: rgba(0, 0, 0, 0.72);
      font-size: 12px;
      z-index: 9999;
    }
  </style>
</head>
<body>
  <canvas id="stage-canvas" width="1080" height="1440"></canvas>
  <video id="playback-video" muted playsinline></video>
  <div id="status">booting</div>
  <script src="/runner.bundle.js"></script>
</body>
</html>
`
}

function startStrictCspServer(rootDir) {
  const absRoot = resolve(rootDir)
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer(async (req, res) => {
      try {
        const rawUrl = new URL(req.url || '/', 'http://127.0.0.1')
        const pathname = decodeURIComponent(rawUrl.pathname)
        if (pathname === '/favicon.ico') {
          res.writeHead(204, { 'Content-Security-Policy': STRICT_CSP_HEADER })
          res.end()
          return
        }
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
        const filePath = resolve(absRoot, relPath)
        if (filePath !== absRoot && !filePath.startsWith(absRoot + sep)) {
          res.writeHead(403, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Security-Policy': STRICT_CSP_HEADER,
          })
          res.end('Forbidden')
          return
        }
        const info = await stat(filePath)
        if (!info.isFile()) {
          res.writeHead(404, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Security-Policy': STRICT_CSP_HEADER,
          })
          res.end('Not found')
          return
        }
        const mimeType = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream'
        const rangeHeader = req.headers.range
        if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
          const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, '').split('-')
          const start = rawStart === '' ? 0 : Number(rawStart)
          const end = rawEnd === '' ? info.size - 1 : Math.min(info.size - 1, Number(rawEnd))
          if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= info.size) {
            res.writeHead(416, {
              'Content-Range': `bytes */${info.size}`,
              'Content-Security-Policy': STRICT_CSP_HEADER,
            })
            res.end()
            return
          }
          const chunkLen = end - start + 1
          const fh = await open(filePath, 'r')
          try {
            const buf = Buffer.allocUnsafe(chunkLen)
            await fh.read(buf, 0, chunkLen, start)
            res.writeHead(206, {
              'Content-Type': mimeType,
              'Content-Length': String(chunkLen),
              'Content-Range': `bytes ${start}-${end}/${info.size}`,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'no-store',
              'Content-Security-Policy': STRICT_CSP_HEADER,
            })
            res.end(buf)
          } finally {
            await fh.close()
          }
          return
        }

        const content = await readFile(filePath)
        res.writeHead(200, {
          'Content-Type': mimeType,
          'Content-Length': String(content.byteLength),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': STRICT_CSP_HEADER,
        })
        res.end(content)
      } catch (err) {
        if (err?.code === 'ENOENT' || err?.code === 'EISDIR') {
          res.writeHead(404, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Security-Policy': STRICT_CSP_HEADER,
          })
          res.end('Not found')
          return
        }
        res.writeHead(500, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Security-Policy': STRICT_CSP_HEADER,
        })
        res.end(err?.message || 'Internal server error')
      }
    })
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolvePromise({
        server,
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      })
    })
  })
}

async function closeServer(server) {
  if (!server) return
  server.closeAllConnections?.()
  await new Promise(resolvePromise => {
    server.close(() => resolvePromise())
  })
}

async function fetchJson(url, timeoutMs = 2000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function waitForDevToolsPort(child, profileDir, stderrRef, spawnState, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (spawnState?.error) {
      throw new Error(`Branded Chrome failed to start: ${spawnState.error.message || String(spawnState.error)}`)
    }
    const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderrRef.text)
    if (match) return Number(match[1])
    try {
      const content = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')
      const port = Number(content.split(/\r?\n/)[0]?.trim())
      if (Number.isInteger(port) && port > 0) return port
    } catch {
      // DevToolsActivePort not yet written
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Branded Chrome exited early (${child.exitCode ?? child.signalCode}): ${stderrRef.text.trim()}`)
    }
    await delay(100)
  }
  throw new Error(`Timed out waiting for DevTools port after ${timeoutMs}ms`)
}

async function waitForPageTarget(port, targetUrlPrefix, child, spawnState, timeoutMs = 12000) {
  const listUrl = `http://127.0.0.1:${port}/json/list`
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (spawnState?.error) throw spawnState.error
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Branded Chrome exited while waiting for page target (${child.exitCode ?? child.signalCode})`)
    }
    const targets = await fetchJson(listUrl, 2000)
    if (Array.isArray(targets)) {
      const target = targets.find(
        item => item?.type === 'page'
          && typeof item?.url === 'string'
          && item.url.startsWith(targetUrlPrefix)
          && item.webSocketDebuggerUrl,
      )
      if (target) return target
    }
    await delay(100)
  }
  throw new Error(`Timed out waiting for page target matching ${targetUrlPrefix}`)
}

async function connectCdp(wsUrl, timeoutMs = 12000) {
  const ws = new globalThis.WebSocket(wsUrl)
  const pending = new Map()
  let nextId = 1
  let closed = false

  await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new Error(`Timed out connecting to CDP WebSocket after ${timeoutMs}ms`))
    }, timeoutMs)
    ws.addEventListener('open', () => {
      clearTimeout(timer)
      resolvePromise()
    }, { once: true })
    ws.addEventListener('error', (err) => {
      clearTimeout(timer)
      rejectPromise(new Error(err?.message || 'CDP WebSocket connection failed'))
    }, { once: true })
  })

  function rejectAll(err) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(err)
    }
    pending.clear()
  }

  ws.addEventListener('message', (event) => {
    let msg
    try {
      msg = JSON.parse(String(event.data))
    } catch {
      return
    }
    if (!msg.id || !pending.has(msg.id)) return
    const entry = pending.get(msg.id)
    pending.delete(msg.id)
    clearTimeout(entry.timer)
    if (msg.error) {
      entry.reject(new Error(msg.error.message || 'CDP error'))
      return
    }
    entry.resolve(msg.result)
  })

  ws.addEventListener('close', () => {
    closed = true
    rejectAll(new Error('CDP WebSocket closed'))
  })

  ws.addEventListener('error', (err) => {
    rejectAll(new Error(err?.message || 'CDP WebSocket error'))
  })

  function send(method, params = {}, cmdTimeoutMs = 30000) {
    if (closed) return Promise.reject(new Error('CDP WebSocket is closed'))
    const id = nextId++
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        rejectPromise(new Error(`CDP ${method} timed out after ${cmdTimeoutMs}ms`))
      }, cmdTimeoutMs)
      pending.set(id, { resolve: resolvePromise, reject: rejectPromise, timer })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async function evaluate(expression, cmdTimeoutMs = 60000) {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, cmdTimeoutMs)
    if (result?.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description
        || result.exceptionDetails.text
        || 'JavaScript evaluation error'
      throw new Error(detail)
    }
    return result?.result?.value
  }

  function close() {
    if (closed) return
    closed = true
    rejectAll(new Error('CDP WebSocket closed by verifier'))
    try {
      ws.close()
    } catch {
      // Ignore close error
    }
  }

  return { send, evaluate, close }
}

async function pullMp4FromPage(cdp, destPath) {
  const info = await cdp.evaluate('window.__brandedVerify.getMp4Info()', 10000)
  if (!info?.available || !Number.isInteger(info.byteLength) || info.byteLength <= 0) {
    throw new Error(`No MP4 buffer available in page (${JSON.stringify(info)})`)
  }
  await mkdir(dirname(destPath), { recursive: true })
  const handle = await open(destPath, 'w')
  let bytesWritten = 0
  try {
    for (let offset = 0; offset < info.byteLength; offset += TRANSFER_CHUNK_BYTES) {
      const length = Math.min(TRANSFER_CHUNK_BYTES, info.byteLength - offset)
      const b64 = await cdp.evaluate(
        `window.__brandedVerify.readMp4ChunkBase64(${offset}, ${length})`,
        30000,
      )
      if (typeof b64 !== 'string' || b64.length === 0) {
        throw new Error(`Empty base64 MP4 chunk at offset ${offset}`)
      }
      const chunkBuf = Buffer.from(b64, 'base64')
      await handle.write(chunkBuf)
      bytesWritten += chunkBuf.byteLength
    }
  } finally {
    await handle.close()
    await cdp.evaluate('window.__brandedVerify.clearMp4()', 10000).catch(() => {})
  }
  if (bytesWritten !== info.byteLength) {
    throw new Error(`Transferred MP4 byte mismatch: wrote ${bytesWritten}, expected ${info.byteLength}`)
  }
  return bytesWritten
}

/**
 * Pure-JS ISO BMFF box inspector that extracts `mvhd`, `trak` (`tkhd`, `mdhd`, `hdlr`),
 * and exact `edts`/`elst` edit-list entries directly from the generated MP4 binary.
 */
export function parseMp4EdtsElstBoxes(mp4Bytes) {
  const view = new DataView(mp4Bytes.buffer, mp4Bytes.byteOffset, mp4Bytes.byteLength)

  function readFourcc(offset) {
    return String.fromCharCode(
      mp4Bytes[offset],
      mp4Bytes[offset + 1],
      mp4Bytes[offset + 2],
      mp4Bytes[offset + 3],
    )
  }

  function iterBoxes(start, end) {
    const boxes = []
    let pos = start
    while (pos + 8 <= end) {
      let size = view.getUint32(pos, false)
      const type = readFourcc(pos + 4)
      let headerSize = 8
      if (size === 1 && pos + 16 <= end) {
        const hi = view.getUint32(pos + 8, false)
        const lo = view.getUint32(pos + 12, false)
        size = hi * 2 ** 32 + lo
        headerSize = 16
      } else if (size === 0) {
        size = end - pos
      }
      if (size < headerSize || pos + size > end) break
      boxes.push({ type, start: pos, dataStart: pos + headerSize, end: pos + size, size })
      pos += size
    }
    return boxes
  }

  const topBoxes = iterBoxes(0, mp4Bytes.byteLength)
  const moov = topBoxes.find(b => b.type === 'moov')
  if (!moov) return { movieTimescale: null, movieDuration: null, tracks: [] }

  const moovChildren = iterBoxes(moov.dataStart, moov.end)
  let movieTimescale = null
  let movieDuration = null
  const mvhd = moovChildren.find(b => b.type === 'mvhd')
  if (mvhd && mvhd.dataStart + 20 <= mvhd.end) {
    const version = mp4Bytes[mvhd.dataStart]
    if (version === 0) {
      movieTimescale = view.getUint32(mvhd.dataStart + 12, false)
      movieDuration = view.getUint32(mvhd.dataStart + 16, false)
    }
  }

  const tracks = []
  for (const trak of moovChildren.filter(b => b.type === 'trak')) {
    const trakChildren = iterBoxes(trak.dataStart, trak.end)
    let trackId = null
    let handlerType = null
    let mediaTimescale = null
    let mediaDuration = null
    let elst = null

    const tkhd = trakChildren.find(b => b.type === 'tkhd')
    if (tkhd && tkhd.dataStart + 24 <= tkhd.end) {
      const version = mp4Bytes[tkhd.dataStart]
      if (version === 0) {
        trackId = view.getUint32(tkhd.dataStart + 12, false)
      }
    }

    const mdia = trakChildren.find(b => b.type === 'mdia')
    if (mdia) {
      const mdiaChildren = iterBoxes(mdia.dataStart, mdia.end)
      const mdhd = mdiaChildren.find(b => b.type === 'mdhd')
      if (mdhd && mdhd.dataStart + 20 <= mdhd.end) {
        const version = mp4Bytes[mdhd.dataStart]
        if (version === 0) {
          mediaTimescale = view.getUint32(mdhd.dataStart + 12, false)
          mediaDuration = view.getUint32(mdhd.dataStart + 16, false)
        }
      }
      const hdlr = mdiaChildren.find(b => b.type === 'hdlr')
      if (hdlr && hdlr.dataStart + 12 <= hdlr.end) {
        handlerType = readFourcc(hdlr.dataStart + 8)
      }
    }

    const edts = trakChildren.find(b => b.type === 'edts')
    if (edts) {
      const elstBox = iterBoxes(edts.dataStart, edts.end).find(b => b.type === 'elst')
      if (elstBox && elstBox.dataStart + 8 <= elstBox.end) {
        const version = mp4Bytes[elstBox.dataStart]
        const entryCount = view.getUint32(elstBox.dataStart + 4, false)
        const entries = []
        let pos = elstBox.dataStart + 8
        for (let i = 0; i < entryCount; i += 1) {
          if (version === 0 && pos + 12 <= elstBox.end) {
            entries.push({
              segmentDuration: view.getUint32(pos, false),
              mediaTime: view.getInt32(pos + 4, false),
              mediaRateInteger: view.getInt16(pos + 8, false),
              mediaRateFraction: view.getInt16(pos + 10, false),
            })
            pos += 12
          } else if (version === 1 && pos + 20 <= elstBox.end) {
            const segHi = view.getUint32(pos, false)
            const segLo = view.getUint32(pos + 4, false)
            const mtHi = view.getInt32(pos + 8, false)
            const mtLo = view.getUint32(pos + 12, false)
            entries.push({
              segmentDuration: segHi * 2 ** 32 + segLo,
              mediaTime: mtHi * 2 ** 32 + mtLo,
              mediaRateInteger: view.getInt16(pos + 16, false),
              mediaRateFraction: view.getInt16(pos + 18, false),
            })
            pos += 20
          }
        }
        elst = { version, entryCount, entries }
      }
    }

    tracks.push({
      trackId,
      handlerType,
      mediaTimescale,
      mediaDuration,
      hasEdts: Boolean(edts),
      elst,
    })
  }

  return { movieTimescale, movieDuration, tracks }
}

async function inspectContainerTiming({ mp4Path, ffprobePath }) {
  const mp4Buf = await readFile(mp4Path)
  const boxes = parseMp4EdtsElstBoxes(new Uint8Array(mp4Buf.buffer, mp4Buf.byteOffset, mp4Buf.byteLength))

  let ffprobeSummary = null
  if (ffprobePath) {
    const [{ stdout: jsonOut }, { stdout: firstVideoPktOut }, { stdout: firstAudioPktOut }, { stderr: traceStderr }] = await Promise.all([
      execFileAsync(
        ffprobePath,
        [
          '-v', 'error',
          '-show_format',
          '-show_streams',
          '-print_format', 'json',
          mp4Path,
        ],
        { maxBuffer: 8 * 1024 * 1024, timeout: 30000 },
      ),
      execFileAsync(
        ffprobePath,
        [
          '-v', 'error',
          '-select_streams', 'v:0',
          '-show_packets',
          '-read_intervals', '%+#1',
          '-print_format', 'json',
          mp4Path,
        ],
        { maxBuffer: 2 * 1024 * 1024, timeout: 15000 },
      ),
      execFileAsync(
        ffprobePath,
        [
          '-v', 'error',
          '-select_streams', 'a:0',
          '-show_packets',
          '-read_intervals', '%+#1',
          '-print_format', 'json',
          mp4Path,
        ],
        { maxBuffer: 2 * 1024 * 1024, timeout: 15000 },
      ),
      execFileAsync(
        ffprobePath,
        ['-v', 'trace', '-show_format', '-print_format', 'json', mp4Path],
        { maxBuffer: 8 * 1024 * 1024, timeout: 30000 },
      ).catch(err => ({ stdout: err?.stdout || '', stderr: err?.stderr || '' })),
    ])

    const parsed = JSON.parse(jsonOut || '{}')
    const streams = Array.isArray(parsed.streams) ? parsed.streams : []
    const videoStream = streams.find(s => s.codec_type === 'video') || null
    const audioStream = streams.find(s => s.codec_type === 'audio') || null
    const firstVideoPacket = JSON.parse(firstVideoPktOut || '{}')?.packets?.[0] || null
    const firstAudioPacket = JSON.parse(firstAudioPktOut || '{}')?.packets?.[0] || null

    const elstTraceLines = String(traceStderr || '')
      .split(/\r?\n/)
      .filter(line => /elst|edts|edit list|skip_samples|avcC|esds/i.test(line))
      .map(line => line.trim())
      .slice(0, 20)

    ffprobeSummary = {
      ffprobePath,
      formatDurationSec: parsed?.format?.duration ? Number(parsed.format.duration) : null,
      video: videoStream
        ? {
            codecName: videoStream.codec_name,
            codecTag: videoStream.codec_tag_string,
            width: videoStream.width,
            height: videoStream.height,
            timeBase: videoStream.time_base,
            startPts: videoStream.start_pts,
            startTimeSec: Number(videoStream.start_time),
            durationSec: Number(videoStream.duration),
            nbFrames: Number(videoStream.nb_frames),
            firstPacketPts: firstVideoPacket ? Number(firstVideoPacket.pts) : null,
            firstPacketDts: firstVideoPacket ? Number(firstVideoPacket.dts) : null,
            firstPacketPtsTimeSec: firstVideoPacket ? Number(firstVideoPacket.pts_time) : null,
          }
        : null,
      audio: audioStream
        ? {
            codecName: audioStream.codec_name,
            codecTag: audioStream.codec_tag_string,
            sampleRate: Number(audioStream.sample_rate),
            channels: audioStream.channels,
            timeBase: audioStream.time_base,
            startPts: audioStream.start_pts,
            startTimeSec: Number(audioStream.start_time),
            durationSec: Number(audioStream.duration),
            nbFrames: Number(audioStream.nb_frames),
            firstPacketPts: firstAudioPacket ? Number(firstAudioPacket.pts) : null,
            firstPacketDts: firstAudioPacket ? Number(firstAudioPacket.dts) : null,
            firstPacketPtsTimeSec: firstAudioPacket ? Number(firstAudioPacket.pts_time) : null,
          }
        : null,
      elstTraceLines,
    }
  }

  let afinfoSummary = { available: false, reason: 'macOS only' }
  if (platform() === 'darwin' && await isExecutableFile('/usr/bin/afinfo')) {
    try {
      const { stdout } = await execFileAsync('/usr/bin/afinfo', [mp4Path], {
        maxBuffer: 2 * 1024 * 1024,
        timeout: 15000,
      })
      const text = String(stdout || '')
      const pick = (regex) => {
        const match = regex.exec(text)
        return match ? match[1].trim() : null
      }
      const framesLineMatch = /audio\s+(\d+)\s+valid frames\s+\+\s+(\d+)\s+priming\s+\+\s+(\d+)\s+remainder\s+=\s+(\d+)/i.exec(text)
      const durationMatch = /estimated duration:\s*([0-9.]+)\s*sec/i.exec(text)
      afinfoSummary = {
        available: true,
        path: '/usr/bin/afinfo',
        estimatedDurationSec: durationMatch ? Number(durationMatch[1]) : null,
        validFrames: framesLineMatch ? Number(framesLineMatch[1]) : null,
        primingFrames: framesLineMatch ? Number(framesLineMatch[2]) : null,
        remainderFrames: framesLineMatch ? Number(framesLineMatch[3]) : null,
        totalFrames: framesLineMatch ? Number(framesLineMatch[4]) : null,
        audioFramesSummary: framesLineMatch ? framesLineMatch[0] : null,
        dataFormat: pick(/Data format:\s*(.+)/i),
        bitRate: pick(/bit rate:\s*(.+)/i),
        audioPackets: pick(/audio packets:\s*(.+)/i),
      }
    } catch (err) {
      afinfoSummary = {
        available: true,
        path: '/usr/bin/afinfo',
        error: err?.message || String(err),
      }
    }
  }

  return { boxes, ffprobe: ffprobeSummary, afinfo: afinfoSummary }
}

function buildPhase3CarryOverRows(hostPlatform) {
  return [
    {
      row: 4,
      id: 'macos-quicktime-safari-playback',
      name: 'macOS QuickTime Player / Safari playback sync verification',
      gate: 'Phase 3 Carry-Over',
      executionTarget: 'Separate macOS player check',
      status: 'PENDING',
      evidence: {
        executed: false,
        note: 'Not executed in automated CDP harness; requires separate macOS QuickTime Player / Safari verification in Phase 3.',
      },
    },
    {
      row: 5,
      id: 'windows-branded-chrome',
      name: 'Windows Branded Chrome WebCodecs + decoder-measured AAC priming + <video>',
      gate: 'Phase 3 Carry-Over',
      executionTarget: 'Windows host / CI',
      status: 'PENDING',
      evidence: {
        executed: false,
        currentHostPlatform: hostPlatform,
        note: hostPlatform === 'win32'
          ? 'Windows host verification must be recorded explicitly as Windows Phase 3 sign-off.'
          : `Not executed: current host OS is ${hostPlatform}, not win32.`,
      },
    },
    {
      row: 6,
      id: 'linux-branded-chrome-chromium',
      name: 'Linux Branded Chrome / Chromium WebCodecs + <video>',
      gate: 'Phase 3 Carry-Over',
      executionTarget: 'Linux host / CI',
      status: 'PENDING',
      evidence: {
        executed: false,
        currentHostPlatform: hostPlatform,
        note: hostPlatform === 'linux'
          ? 'Linux host verification must be recorded explicitly as Linux Phase 3 sign-off.'
          : `Not executed: current host OS is ${hostPlatform}, not linux.`,
      },
    },
  ]
}

function buildSkippedReport({ browserDiscovery, hostInfo, reason }) {
  const skippedRows = [
    {
      row: 1,
      id: 'branded-chrome-h264-avcc',
      name: 'Branded Chrome (current host OS) H.264 AVCC framing (incl. 256–511 B P-frames)',
      gate: 'Phase 1A Gate',
      executionTarget: 'Automated via CDP',
      status: 'SKIPPED (NOT PASS)',
      evidence: { reason },
    },
    {
      row: 2,
      id: 'branded-chrome-aac-priming',
      name: 'Branded Chrome (current host OS) AudioDecoder mp4a.40.2 decoder-measured AAC priming (NOT fallback)',
      gate: 'Phase 1A Gate',
      executionTarget: 'Automated via CDP',
      status: 'SKIPPED (NOT PASS)',
      evidence: { reason },
    },
    {
      row: 3,
      id: 'branded-chrome-video-playback-sync-elst',
      name: 'Branded Chrome (current host OS) <video> playback + verifyOutputVideo() (maxAvSyncFrames <= 1) + ffprobe/afinfo edts/elst check',
      gate: 'Phase 1A Gate',
      executionTarget: 'Automated via CDP + ffprobe',
      status: 'SKIPPED (NOT PASS)',
      evidence: { reason },
    },
  ]
  const carryOverRows = buildPhase3CarryOverRows(hostInfo.platform)
  return {
    phase1aGateStatus: 'SKIPPED (NOT PASS)',
    crossPlatformStatus: 'NOT_RUN_AND_PENDING',
    allPlatformsPassed: false,
    pendingCarryOverRows: [4, 5, 6],
    scope: {
      originType: 'local-http-strict-csp',
      cspHeader: STRICT_CSP_HEADER,
      doesNotClaimMv3LoadExtensionCompatibility: true,
      note: 'This local HTTP (127.0.0.1) strict-CSP test validates codec, muxer, priming, and <video> playback behavior ONLY and does NOT claim MV3 --load-extension compatibility.',
    },
    host: hostInfo,
    browser: browserDiscovery,
    matrix: [...skippedRows, ...carryOverRows],
    cleanup: {
      chromePid: null,
      chromePidDead: true,
      tempDirRemoved: true,
    },
  }
}

export async function runBrandedChromeCompatibilityMatrix({
  chromePath = null,
  durationSec = 10,
  env = process.env,
} = {}) {
  assertDesktopRenderRuntime()

  const hostInfo = {
    platform: platform(),
    arch: arch(),
    osRelease: release(),
    nodeVersion: process.versions.node,
  }

  const browserDiscovery = await findBrandedGoogleChrome({ chromePath, env })
  if (!browserDiscovery.found || !browserDiscovery.path) {
    return buildSkippedReport({
      browserDiscovery,
      hostInfo,
      reason: 'Branded Google Chrome binary not found on current host OS (refusing silent fallback to unbranded Chromium / Chrome for Testing). Pass --chrome-path or BRANDED_CHROME_PATH to specify branded Google Chrome.',
    })
  }

  const ffmpegPath = await findFfmpeg(env)
  const ffprobePath = await findFfprobe(env, ffmpegPath)

  const stageDir = await mkdtemp(join(tmpdir(), 'wechat-studio-branded-chrome-'))
  const webDir = join(stageDir, 'web')
  const profileDir = join(stageDir, 'profile')
  const outDir = join(stageDir, 'out')
  await Promise.all([
    mkdir(webDir, { recursive: true }),
    mkdir(profileDir, { recursive: true }),
    mkdir(outDir, { recursive: true }),
  ])

  let server = null
  let chromeChild = null
  const chromeSpawnState = { error: null }
  const chromeStderr = { text: '' }
  let cdp = null
  let chromePid = null
  let report = null

  try {
    await Promise.all([
      writeFile(join(webDir, 'index.html'), buildRunnerHtml(), 'utf8'),
      buildBrowserRunnerBundle(join(webDir, 'runner.bundle.js')),
    ])

    const httpServer = await startStrictCspServer(webDir)
    server = httpServer.server
    const pageUrl = `${httpServer.baseUrl}/`

    // Verify exact CSP response header before launching Chrome
    const cspProbe = await fetch(pageUrl)
    const observedCspHeader = cspProbe.headers.get('content-security-policy')
    await cspProbe.text()
    if (observedCspHeader !== STRICT_CSP_HEADER) {
      throw new Error(`CSP header mismatch: expected "${STRICT_CSP_HEADER}", got "${observedCspHeader}"`)
    }

    const chromeArgs = [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      '--autoplay-policy=no-user-gesture-required',
      '--use-mock-keychain',
      '--password-store=basic',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-dev-shm-usage',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--window-size=1080,1440',
      pageUrl,
    ]

    chromeChild = spawn(browserDiscovery.path, chromeArgs, {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
    })
    chromePid = chromeChild.pid ?? null
    chromeChild.on('error', (err) => {
      chromeSpawnState.error = err
    })
    chromeChild.stderr.on('data', (chunk) => {
      chromeStderr.text = (chromeStderr.text + chunk.toString('utf8')).slice(-8192)
    })

    const devtoolsPort = await waitForDevToolsPort(chromeChild, profileDir, chromeStderr, chromeSpawnState, 15000)
    const target = await waitForPageTarget(devtoolsPort, httpServer.baseUrl, chromeChild, chromeSpawnState, 15000)
    cdp = await connectCdp(target.webSocketDebuggerUrl, 12000)
    await cdp.send('Runtime.enable')

    const bootDeadline = Date.now() + 12000
    let ready = false
    while (Date.now() < bootDeadline) {
      ready = await cdp.evaluate('Boolean(window.__brandedVerifyReady)', 5000)
      if (ready) break
      await delay(100)
    }
    if (!ready) {
      throw new Error('Branded Chrome runner page did not expose window.__brandedVerifyReady')
    }

    // Run encode + AVCC inspection + AudioDecoder priming measurement inside branded Chrome
    const encodeResult = await cdp.evaluate(
      `window.__brandedVerify.runEncodeAndInspect(${JSON.stringify({ durationSec })})`,
      180_000,
    )

    // Transfer generated MP4 out of browser memory to both outDir and webDir/output.mp4
    const mp4Path = join(outDir, `branded-chrome-${durationSec}s.mp4`)
    const transferredBytes = await pullMp4FromPage(cdp, mp4Path)
    const webMp4Path = join(webDir, 'output.mp4')
    await writeFile(webMp4Path, await readFile(mp4Path))

    const expectedFixture = createPhase0Fixture({ durationSec })
    const expectedMarkers = computeGlobalSyncMarkersSec(expectedFixture)

    // Run <video> playback & seek verification inside branded Chrome over strict-CSP HTTP
    const playbackResult = await cdp.evaluate(
      `window.__brandedVerify.verifyVideoElementPlayback(${JSON.stringify({
        url: '/output.mp4',
        seekTargetsSec: expectedMarkers,
      })})`,
      60_000,
    )

    // Run verifyOutputVideo() + ffprobe/afinfo edts/elst container inspection
    const verifyResult = await verifyOutputVideo({
      mp4Path,
      expectedFrames: expectedFixture.totalFrames,
      expectedWidth: expectedFixture.width,
      expectedHeight: expectedFixture.height,
      expectedMarkerTimesSec: expectedMarkers,
      fps: expectedFixture.fps,
      ffmpegPath,
      ffprobePath,
    })
    const containerTiming = await inspectContainerTiming({ mp4Path, ffprobePath })

    // --- Evaluate Row 1: H.264 AVCC framing (incl. 256-511 B P-frames) ---
    const probe = encodeResult.avcc256To511Probe || {}
    const observed256To511Natural = (
      (encodeResult.mainPFrames256To511Count || 0) > 0
      || (probe.pFrames256To511Observed || 0) > 0
    )
    const row1Errors = []
    if (encodeResult.avcFraming !== 'avcc') {
      row1Errors.push(`Expected avcFraming='avcc', got '${encodeResult.avcFraming}'`)
    }
    if (!encodeResult.firstVideoHasDesc || encodeResult.avcCLengthSize !== 4) {
      row1Errors.push(`Expected 4-byte length-prefixed avcC, got hasDesc=${encodeResult.firstVideoHasDesc}, lengthSize=${encodeResult.avcCLengthSize}`)
    }
    if (encodeResult.nonAvccChunkCount !== 0 || encodeResult.validAvccChunkCount !== expectedFixture.totalFrames) {
      row1Errors.push(`Expected ${expectedFixture.totalFrames}/${expectedFixture.totalFrames} valid AVCC chunks, got valid=${encodeResult.validAvccChunkCount}, nonAvcc=${encodeResult.nonAvccChunkCount}`)
    }
    if (!(probe.totalChunks > 0)) {
      row1Errors.push(`256-511 B AVCC probe emitted zero video chunks (totalChunks=${probe.totalChunks})`)
    }
    if (!probe.realChunksPreservedVerbatimInMdat) {
      row1Errors.push(`256-511 B AVCC probe mdat did not preserve real encoded chunks verbatim (expectedMdatBytes=${probe.expectedMdatBytes}, muxedMdatBytes=${probe.muxedMdatBytes})`)
    }
    if (Array.isArray(probe.encErrors) && probe.encErrors.length > 0) {
      row1Errors.push(`256-511 B AVCC probe encoder errors: ${probe.encErrors.join('; ')}`)
    }
    if (Array.isArray(probe.decErrors) && probe.decErrors.length > 0) {
      row1Errors.push(`256-511 B AVCC probe decoder errors: ${probe.decErrors.join('; ')}`)
    }
    if (!probe.synthetic300Byte000001PreservedVerbatim) {
      row1Errors.push('Synthetic 300-byte (00 00 01 2c) AVCC P-frame was not preserved verbatim in muxer mdat')
    }
    if (probe.validAvccCount !== probe.totalChunks || probe.decodedFrames !== probe.totalChunks) {
      row1Errors.push(`256-511 B AVCC probe decode mismatch: validAvcc=${probe.validAvccCount}/${probe.totalChunks}, decoded=${probe.decodedFrames}/${probe.totalChunks}`)
    }
    if ((encodeResult.cspViolations || []).length > 0) {
      row1Errors.push(`Detected ${encodeResult.cspViolations.length} CSP violation(s)`)
    }

    const row1 = {
      row: 1,
      id: 'branded-chrome-h264-avcc',
      name: 'Branded Chrome (current host OS) H.264 AVCC framing (incl. 256–511 B P-frames)',
      gate: 'Phase 1A Gate',
      executionTarget: 'Automated via CDP',
      status: row1Errors.length === 0 ? 'PASS' : 'FAIL',
      evidence: {
        codec: encodeResult.videoConfig?.codec ?? null,
        latencyMode: encodeResult.videoConfig?.latencyMode ?? null,
        avcFraming: encodeResult.avcFraming,
        avcCLengthSize: encodeResult.avcCLengthSize,
        firstVideoHasDesc: encodeResult.firstVideoHasDesc,
        firstVideoDescLen: encodeResult.firstVideoDescLen,
        firstVideoPrefixHex: encodeResult.firstVideoPrefixHex,
        totalVideoChunks: encodeResult.videoChunkCount,
        keyChunkCount: encodeResult.keyChunkCount,
        deltaChunkCount: encodeResult.deltaChunkCount,
        validAvccChunkCount: encodeResult.validAvccChunkCount,
        nonAvccChunkCount: encodeResult.nonAvccChunkCount,
        annexBLookingAvccChunkCount: encodeResult.annexBLookingAvccChunkCount,
        mainPFrames256To511Count: encodeResult.mainPFrames256To511Count,
        mainNalus256To511Count: encodeResult.mainNalus256To511Count,
        deltaByteRange: {
          min: encodeResult.minDeltaBytes,
          max: encodeResult.maxDeltaBytes,
        },
        observed256To511BytePFramesNaturally: observed256To511Natural,
        avcc256To511Probe: probe,
        cspViolations: encodeResult.cspViolations,
        errors: row1Errors,
      },
    }

    // --- Evaluate Row 2: AudioDecoder mp4a.40.2 decoder-measured AAC priming (NOT fallback) ---
    const primingDiag = encodeResult.audioPrimingDiag || {}
    const row2Errors = []
    if (!primingDiag.audioDecoderSupported) {
      row2Errors.push('AudioDecoder.isConfigSupported returned false for mp4a.40.2')
    }
    if (primingDiag.source !== 'decoder-measured') {
      row2Errors.push(`Expected primingSource='decoder-measured', got '${primingDiag.source}'`)
    }
    if (!Number.isInteger(encodeResult.audioPrimingSamples) || encodeResult.audioPrimingSamples < 0 || encodeResult.audioPrimingSamples > 8192) {
      row2Errors.push(`Invalid measured priming sample count: ${encodeResult.audioPrimingSamples}`)
    }
    if (!encodeResult.firstAudioHasDesc || encodeResult.audioChunkCount <= 0) {
      row2Errors.push(`Missing AAC AudioSpecificConfig or chunks (hasDesc=${encodeResult.firstAudioHasDesc}, chunks=${encodeResult.audioChunkCount})`)
    }

    const row2 = {
      row: 2,
      id: 'branded-chrome-aac-priming',
      name: 'Branded Chrome (current host OS) AudioDecoder mp4a.40.2 decoder-measured AAC priming (NOT fallback)',
      gate: 'Phase 1A Gate',
      executionTarget: 'Automated via CDP',
      status: row2Errors.length === 0 ? 'PASS' : 'FAIL',
      evidence: {
        codec: encodeResult.audioConfig?.codec ?? null,
        sampleRate: encodeResult.audioConfig?.sampleRate ?? null,
        numberOfChannels: encodeResult.audioConfig?.numberOfChannels ?? null,
        audioDecoderSupported: Boolean(primingDiag.audioDecoderSupported),
        primingSource: primingDiag.source ?? null,
        primingSamples: encodeResult.audioPrimingSamples,
        primingMs: encodeResult.audioConfig?.sampleRate
          ? roundTo((encodeResult.audioPrimingSamples * 1000) / encodeResult.audioConfig.sampleRate, 3)
          : null,
        onsetFrame: primingDiag.onsetFrame ?? null,
        pulseStart: primingDiag.pulseStart ?? null,
        decodedSampleCursor: primingDiag.decodedSampleCursor ?? null,
        probeChunkCount: primingDiag.chunkCount ?? null,
        ascHex: primingDiag.ascHex ?? null,
        mainAudioChunkCount: encodeResult.audioChunkCount,
        firstAudioHasDesc: encodeResult.firstAudioHasDesc,
        firstAudioDescLen: encodeResult.firstAudioDescLen,
        errors: row2Errors,
      },
    }

    // --- Evaluate Row 3: <video> playback + verifyOutputVideo() + ffprobe/afinfo edts/elst ---
    const audioTrackBox = containerTiming.boxes.tracks.find(t => t.handlerType === 'soun') || null
    const videoTrackBox = containerTiming.boxes.tracks.find(t => t.handlerType === 'vide') || null
    const elstAudioMediaTime = audioTrackBox?.elst?.entries?.[0]?.mediaTime ?? null

    const row3Errors = []
    if (!playbackResult?.ok) {
      row3Errors.push(`Branded Chrome <video> playback check failed: ${JSON.stringify(playbackResult?.error || playbackResult)}`)
    }
    if (playbackResult?.videoWidth !== expectedFixture.width || playbackResult?.videoHeight !== expectedFixture.height) {
      row3Errors.push(`<video> dimensions ${playbackResult?.videoWidth}x${playbackResult?.videoHeight} !== ${expectedFixture.width}x${expectedFixture.height}`)
    }
    if (!verifyResult.ok) {
      row3Errors.push(`verifyOutputVideo failed: ${verifyResult.errors.join('; ')}`)
    }
    if (typeof verifyResult.maxAvSyncFrames !== 'number' || verifyResult.maxAvSyncFrames > 1) {
      row3Errors.push(`maxAvSyncFrames ${verifyResult.maxAvSyncFrames} > 1`)
    }
    if (!audioTrackBox?.hasEdts || !audioTrackBox?.elst || elstAudioMediaTime !== encodeResult.audioPrimingSamples) {
      row3Errors.push(`Audio track edts/elst media_time (${elstAudioMediaTime}) does not match decoder-measured priming (${encodeResult.audioPrimingSamples})`)
    }
    if (!videoTrackBox?.hasEdts || !videoTrackBox?.elst) {
      row3Errors.push('Video track missing edts/elst box')
    }
    if (!containerTiming.ffprobe) {
      row3Errors.push('ffprobe unavailable to inspect container timing')
    }

    const row3 = {
      row: 3,
      id: 'branded-chrome-video-playback-sync-elst',
      name: 'Branded Chrome (current host OS) <video> playback + verifyOutputVideo() (maxAvSyncFrames <= 1) + ffprobe/afinfo edts/elst check',
      gate: 'Phase 1A Gate',
      executionTarget: 'Automated via CDP + ffprobe',
      status: row3Errors.length === 0 ? 'PASS' : 'FAIL',
      evidence: {
        mp4ByteLength: transferredBytes,
        videoElementPlayback: playbackResult,
        verifyOutputVideo: {
          ok: verifyResult.ok,
          frameCount: verifyResult.frameCount,
          width: verifyResult.width,
          height: verifyResult.height,
          durationSec: verifyResult.durationSec,
          videoCodec: verifyResult.videoCodec,
          audioCodec: verifyResult.audioCodec,
          maxAvSyncFrames: verifyResult.maxAvSyncFrames,
          maxAudioToVisualFrames: verifyResult.maxAudioToVisualFrames,
          maxAudioToExpectedFrames: verifyResult.maxAudioToExpectedFrames,
          maxVisualToExpectedFrames: verifyResult.maxVisualToExpectedFrames,
          expectedMarkerTimesSec: verifyResult.expectedMarkerTimesSec,
          detectedAudioMarkersSec: verifyResult.detectedAudioMarkersSec,
          detectedVisualMarkersSec: verifyResult.detectedVisualMarkersSec,
          markerPairs: verifyResult.markerPairs,
          errors: verifyResult.errors,
        },
        edtsElst: {
          boxes: containerTiming.boxes,
          audioElstMediaTimeMatchesMeasuredPriming: elstAudioMediaTime === encodeResult.audioPrimingSamples,
          ffprobe: containerTiming.ffprobe,
          afinfo: containerTiming.afinfo,
        },
        errors: row3Errors,
      },
    }

    const phase1aRows = [row1, row2, row3]
    const carryOverRows = buildPhase3CarryOverRows(hostInfo.platform)
    const phase1aPassed = phase1aRows.every(r => r.status === 'PASS')

    report = {
      phase1aGateStatus: phase1aPassed ? 'PASS' : 'FAIL',
      crossPlatformStatus: 'PARTIAL_PENDING',
      allPlatformsPassed: false,
      pendingCarryOverRows: carryOverRows.filter(r => r.status === 'PENDING').map(r => r.row),
      summaryNote: phase1aPassed
        ? 'Phase 1A Gate (Rows 1–3 on current host OS) PASSED. Phase 3 Carry-Over Rows 4–6 remain PENDING and are NOT rolled into PASS.'
        : 'Phase 1A Gate (Rows 1–3 on current host OS) FAILED. Phase 3 Carry-Over Rows 4–6 remain PENDING.',
      scope: {
        originType: 'local-http-strict-csp',
        origin: encodeResult.origin,
        cspHeader: observedCspHeader,
        cspViolationsCount: (encodeResult.cspViolations?.length || 0) + (playbackResult?.cspViolations?.length || 0),
        doesNotClaimMv3LoadExtensionCompatibility: true,
        note: 'This local HTTP (127.0.0.1) strict-CSP test validates codec, muxer, priming, and <video> playback behavior ONLY and does NOT claim MV3 --load-extension compatibility.',
      },
      host: hostInfo,
      browser: {
        path: browserDiscovery.path,
        source: browserDiscovery.source,
        version: browserDiscovery.version,
        userAgent: encodeResult.userAgent,
      },
      matrix: [...phase1aRows, ...carryOverRows],
      elapsedMs: encodeResult.elapsedMs,
      cleanup: null,
    }
    return report
  } finally {
    cdp?.close()
    await killProcessTree(chromeChild, chromeSpawnState).catch(() => {})
    await closeServer(server).catch(() => {})
    await removeDirWithRetry(stageDir)
    if (chromePid && !isPidDead(chromePid)) {
      await delay(200)
    }
    if (report && typeof report === 'object') {
      report.cleanup = {
        chromePid,
        chromePidDead: isPidDead(chromePid),
        tempDirRemoved: !(await pathExists(stageDir)),
      }
    }
  }
}

function parseCliArgs(argv) {
  const opts = { chromePath: null, durationSec: 10 }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--chrome-path' && argv[i + 1]) {
      opts.chromePath = argv[++i]
    } else if (arg.startsWith('--chrome-path=')) {
      opts.chromePath = arg.slice('--chrome-path='.length)
    } else if (arg === '--duration' && argv[i + 1]) {
      opts.durationSec = Number(argv[++i])
    } else if (arg.startsWith('--duration=')) {
      opts.durationSec = Number(arg.slice('--duration='.length))
    }
  }
  return opts
}

const isMainModule = process.argv[1]
  ? import.meta.url === pathToFileURL(resolve(process.argv[1])).href
  : false

if (isMainModule) {
  const opts = parseCliArgs(process.argv.slice(2))
  runBrandedChromeCompatibilityMatrix(opts)
    .then((report) => {
      console.log(JSON.stringify(report, null, 2))
      if (report.phase1aGateStatus !== 'PASS') {
        process.exitCode = 1
      }
    })
    .catch((err) => {
      console.error(JSON.stringify({
        phase1aGateStatus: 'FAIL',
        crossPlatformStatus: 'PARTIAL_PENDING',
        allPlatformsPassed: false,
        error: err?.message || String(err),
      }, null, 2))
      process.exitCode = 1
    })
}
