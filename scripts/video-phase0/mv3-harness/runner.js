import {
  computeGlobalSyncMarkersSec,
  createPhase0Fixture,
  generateSyncBeepWav,
} from '../fixture.mjs'
import { createCanvasStage } from '../stage-canvas.mjs'
import { createDomHybridStage } from '../stage-dom-hybrid.mjs'
import { createMp4Muxer } from './mp4-muxer-mini.mjs'

const BACKPRESSURE_HIGH_WATER = 8
const AUDIO_CHUNK_FRAMES = 1024
const TEXT_DECODER = new TextDecoder('ascii')

const cspViolations = []
window.__phase0CspViolations = cspViolations
window.__phase0LastMp4 = null
window.__phase0AbortRequested = false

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

function setStatus(text) {
  const el = document.getElementById('runner-status')
  if (el) el.textContent = text
}

function readJsHeapMb() {
  const used = performance?.memory?.usedJSHeapSize
  if (typeof used !== 'number' || !Number.isFinite(used)) return null
  return Math.round((used / (1024 * 1024)) * 100) / 100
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
          const sample = view.getInt16(frameByte + ch * 2, true) / 32768
          planar[ch * count + i] = sample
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
        // Try next codec / latency mode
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
      // Try next config
    }
  }
  throw new Error('No supported AAC (mp4a.40.2) AudioEncoder config found')
}

async function measureAudioEncoderPrimingSamples(audioConfig) {
  if (typeof AudioEncoder !== 'function' || typeof AudioDecoder !== 'function') {
    return { priming: 0, reason: 'AudioEncoder/AudioDecoder unavailable' }
  }
  const sampleRate = audioConfig.sampleRate
  const numChannels = audioConfig.numberOfChannels
  const probeFrames = 16384 // ~372ms at 44.1kHz (plenty of room past priming + pulse)
  const pulseStart = 2048
  const pulseLen = Math.round(0.015 * sampleRate)
  const omega = (2 * Math.PI * 1000) / sampleRate

  const chunks = []
  let decoderDesc = null
  const encErrors = []
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      if (!decoderDesc && meta?.decoderConfig?.description) {
        const d = meta.decoderConfig.description
        decoderDesc = new Uint8Array(d instanceof ArrayBuffer ? d : new Uint8Array(d.buffer, d.byteOffset, d.byteLength)).slice()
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
    return { priming: 0, reason: `encode failed: ${encErrors.join('; ')}`, chunkCount: chunks.length }
  }

  let decSupported = false
  const decConfig = {
    codec: audioConfig.codec,
    sampleRate,
    numberOfChannels: numChannels,
    ...(decoderDesc ? { description: decoderDesc } : {}),
  }
  try {
    const sup = await AudioDecoder.isConfigSupported(decConfig)
    decSupported = Boolean(sup?.supported)
  } catch {
    decSupported = false
  }
  if (!decSupported) {
    // Open-source Chromium builds omit proprietary AAC AudioDecoder even when macOS
    // AudioToolbox provides AAC AudioEncoder (TN2258: 2112 priming samples -> ~47.9ms @ 44.1kHz).
    const expectedFrames = Math.ceil(probeFrames / AUDIO_CHUNK_FRAMES)
    const surplusFrames = chunks.length - expectedFrames
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent || '')
    if (isMac && surplusFrames >= 2) {
      return {
        priming: 2112,
        source: 'coreaudio-aac-priming-fallback',
        chunkCount: chunks.length,
        expectedFrames,
        surplusFrames,
        reason: 'AudioDecoder unsupported for mp4a.40.2; encoder emitted surplus priming frames on macOS',
      }
    }
    return {
      priming: 0,
      source: 'none',
      chunkCount: chunks.length,
      expectedFrames,
      surplusFrames,
      reason: 'AudioDecoder unsupported for mp4a.40.2',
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
      } catch (e) {
        copyErr = e?.message || String(e)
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
      reason: `decode threw: ${err?.message || String(err)}`,
      chunkCount: chunks.length,
      decErrors,
    }
  } finally {
    if (decoder.state !== 'closed') decoder.close()
  }

  if (copyErr || decErrors.length > 0 || onsetFrame < pulseStart) {
    return {
      priming: 0,
      source: 'none',
      reason: copyErr || decErrors.join('; ') || `onsetFrame=${onsetFrame} < pulseStart=${pulseStart}`,
      chunkCount: chunks.length,
      decodedSampleCursor,
      onsetFrame,
    }
  }
  const priming = onsetFrame - pulseStart
  return {
    priming: priming >= 0 && priming <= 8192 ? priming : 0,
    source: 'decoder-measured',
    chunkCount: chunks.length,
    decodedSampleCursor,
    onsetFrame,
    pulseStart,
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

function uint8ToBase64(bytes) {
  let binary = ''
  const sliceSize = 0x8000
  for (let i = 0; i < bytes.byteLength; i += sliceSize) {
    const sub = bytes.subarray(i, Math.min(i + sliceSize, bytes.byteLength))
    binary += String.fromCharCode.apply(null, sub)
  }
  return btoa(binary)
}

async function runHarness({
  engine = 'canvas',
  durationSec = 10,
  abortAtFrame = null,
  saveMp4 = true,
  videoBitrate = 4_000_000,
  audioBitrate = 128_000,
} = {}) {
  const startWallMs = performance.now()
  window.__phase0LastMp4 = null
  window.__phase0AbortRequested = false
  cspViolations.length = 0

  if (engine !== 'canvas' && engine !== 'dom') {
    return {
      status: 'FAIL',
      reason: `Unsupported engine "${engine}"`,
      cspViolations: [],
    }
  }

  const canvas = document.getElementById('stage-canvas')
  const domRoot = document.getElementById('stage-dom')
  if (!canvas || !domRoot) {
    return {
      status: 'FAIL',
      reason: 'Missing #stage-canvas or #stage-dom in runner.html',
      cspViolations: [],
    }
  }

  if (engine === 'canvas') {
    domRoot.hidden = true
    canvas.hidden = false
  } else {
    canvas.hidden = false
    domRoot.hidden = false
  }

  const startJsHeapMb = readJsHeapMb()
  let peakJsHeapMb = startJsHeapMb ?? 0
  const sampleHeap = () => {
    const mb = readJsHeapMb()
    if (mb !== null && mb > peakJsHeapMb) peakJsHeapMb = mb
    return mb
  }

  let videoEncoder = null
  let audioEncoder = null
  let encodersClosed = false
  let maxQueueBacklog = 0
  let maxVideoQueue = 0
  let maxAudioQueue = 0
  let videoChunkCount = 0
  let audioChunkCount = 0
  let firstAudioTimestampUs = null
  let firstVideoTimestampUs = null
  let firstVideoHasDesc = false
  let firstAudioHasDesc = false
  let firstVideoPrefixHex = null
  let firstVideoMetaKeys = null
  let firstVideoDescLen = 0
  let firstAudioDescLen = 0
  let renderedFrames = 0
  let aborted = false
  let abortedAtFrameValue = null
  let videoConfig = null
  let audioConfig = null
  let audioPrimingSamples = 0
  let audioPrimingDiag = null
  let rendererVersion = null
  const encoderErrors = []
  let muxer = null

  const updateQueueStats = () => {
    const vq = videoEncoder?.state === 'configured' ? videoEncoder.encodeQueueSize : 0
    const aq = audioEncoder?.state === 'configured' ? audioEncoder.encodeQueueSize : 0
    if (vq > maxVideoQueue) maxVideoQueue = vq
    if (aq > maxAudioQueue) maxAudioQueue = aq
    const total = vq + aq
    if (total > maxQueueBacklog) maxQueueBacklog = total
  }

  const drainIfNeeded = async () => {
    let waitedSteps = 0
    while (
      encoderErrors.length === 0
      && waitedSteps < 2000
      && (
        (videoEncoder?.state === 'configured' && videoEncoder.encodeQueueSize >= BACKPRESSURE_HIGH_WATER)
        || (audioEncoder?.state === 'configured' && audioEncoder.encodeQueueSize >= BACKPRESSURE_HIGH_WATER)
      )
    ) {
      updateQueueStats()
      await waitForQueueDrainStep(videoEncoder, audioEncoder, 4)
      waitedSteps += 1
    }
    updateQueueStats()
  }

  try {
    setStatus(`initializing ${engine} ${durationSec}s`)
    const project = createPhase0Fixture({ durationSec })
    const fps = project.fps
    const markerTimesSec = computeGlobalSyncMarkersSec(project)
    const sampleRate = 44100
    const channels = 2

    const stage = engine === 'canvas'
      ? createCanvasStage(canvas)
      : createDomHybridStage(domRoot)
    rendererVersion = stage.rendererVersion
    await stage.init(project, project.assets)

    // Probe DOM foreignObject rasterization before allocating encoders.
    if (engine === 'dom') {
      stage.renderSceneAt(project.scenes[0].id, 0, { showSubtitles: true })
      const probe = await stage.rasterizeToCanvas(canvas)
      if (!probe?.ok) {
        return {
          status: 'FAIL',
          engine,
          rendererVersion,
          tainted: Boolean(probe?.tainted),
          reason: `DOM foreignObject rasterization failed: ${probe?.error || 'unknown error'}`,
          cspViolations: [...cspViolations],
          href: String(location.href),
          startJsHeapMb,
          peakJsHeapMb: sampleHeap(),
          endJsHeapMb: readJsHeapMb(),
          elapsedMs: Math.round(performance.now() - startWallMs),
        }
      }
    }

    videoConfig = await selectVideoEncoderConfig({
      width: project.width,
      height: project.height,
      fps,
      bitrate: videoBitrate,
    })
    audioConfig = await selectAudioEncoderConfig({
      sampleRate,
      numberOfChannels: channels,
      bitrate: audioBitrate,
    })
    audioPrimingDiag = await measureAudioEncoderPrimingSamples(audioConfig)
    audioPrimingSamples = audioPrimingDiag.priming

    muxer = createMp4Muxer({
      width: project.width,
      height: project.height,
      fps,
      sampleRate,
      channels,
      audioBitrate,
      audioPrimingSamples,
    })

    videoEncoder = new VideoEncoder({
      output(chunk, meta) {
        if (videoChunkCount === 0) {
          firstVideoTimestampUs = chunk.timestamp
          firstVideoHasDesc = Boolean(meta?.decoderConfig?.description)
          firstVideoDescLen = meta?.decoderConfig?.description?.byteLength ?? 0
          firstVideoMetaKeys = meta ? Object.keys(meta) : null
          const full = new Uint8Array(chunk.byteLength)
          chunk.copyTo(full)
          firstVideoPrefixHex = Array.from(full.subarray(0, 16)).map(b => b.toString(16).padStart(2, '0')).join(' ')
        }
        videoChunkCount += 1
        muxer.addVideoChunk(chunk, meta)
      },
      error(err) {
        encoderErrors.push(`VideoEncoder: ${err?.message || String(err)}`)
      },
    })
    audioEncoder = new AudioEncoder({
      output(chunk, meta) {
        if (audioChunkCount === 0) {
          firstAudioTimestampUs = chunk.timestamp
          firstAudioHasDesc = Boolean(meta?.decoderConfig?.description)
          firstAudioDescLen = meta?.decoderConfig?.description?.byteLength ?? 0
        }
        audioChunkCount += 1
        muxer.addAudioChunk(chunk, meta)
      },
      error(err) {
        encoderErrors.push(`AudioEncoder: ${err?.message || String(err)}`)
      },
    })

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
        updateQueueStats()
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
        if (
          (Number.isInteger(abortAtFrame) && abortAtFrame >= 0 && globalFrame >= abortAtFrame)
          || window.__phase0AbortRequested
        ) {
          aborted = true
          abortedAtFrameValue = globalFrame
          break
        }

        const localT = frameIdx / fps
        const timestampUs = Math.round((globalFrame * 1_000_000) / fps)
        const nextTimestampUs = Math.round(((globalFrame + 1) * 1_000_000) / fps)
        const durationUs = Math.max(1, nextTimestampUs - timestampUs)

        // Feed audio chunks interleaved with video timestamps to keep queues tiny & mdat interleaved.
        await feedAudioUpTo(nextTimestampUs)
        if (encoderErrors.length > 0) {
          throw new Error(encoderErrors.join('; '))
        }

        stage.renderSceneAt(scene.id, localT, { showSubtitles: true })
        if (engine === 'dom') {
          const raster = await stage.rasterizeToCanvas(canvas)
          if (!raster?.ok) {
            throw new Error(`DOM foreignObject rasterization failed at frame ${globalFrame}: ${raster?.error || 'unknown'}`)
          }
        }

        const videoFrame = new VideoFrame(canvas, {
          timestamp: timestampUs,
          duration: durationUs,
        })
        try {
          videoEncoder.encode(videoFrame, { keyFrame: globalFrame % fps === 0 })
        } finally {
          videoFrame.close()
        }
        renderedFrames += 1
        globalFrame += 1

        updateQueueStats()
        await drainIfNeeded()
        if (globalFrame % 8 === 0 || globalFrame === 1) {
          sampleHeap()
          setStatus(`encoding ${engine} ${globalFrame}/${project.totalFrames}`)
        }
      }
      if (aborted) break
    }

    if (aborted) {
      if (videoEncoder.state !== 'closed') videoEncoder.close()
      if (audioEncoder.state !== 'closed') audioEncoder.close()
      encodersClosed = videoEncoder.state === 'closed' && audioEncoder.state === 'closed'
      muxer = null
      sampleHeap()
      setStatus(`aborted at frame ${abortedAtFrameValue}`)
      return {
        status: 'ABORTED',
        engine,
        rendererVersion,
        href: String(location.href),
        durationSec: project.durationSec,
        expectedFrames: project.totalFrames,
        renderedFrames,
        abortedAtFrame: abortedAtFrameValue,
        encodersClosed,
        videoCodec: videoConfig?.codec ?? null,
        audioCodec: audioConfig?.codec ?? null,
        maxQueueBacklog,
        maxVideoQueue,
        maxAudioQueue,
        startJsHeapMb,
        peakJsHeapMb,
        endJsHeapMb: readJsHeapMb(),
        cspViolations: [...cspViolations],
        elapsedMs: Math.round(performance.now() - startWallMs),
      }
    }

    // Feed remaining audio tail before flushing both encoders.
    await feedAudioUpTo(null)
    if (encoderErrors.length > 0) {
      throw new Error(encoderErrors.join('; '))
    }

    await Promise.all([videoEncoder.flush(), audioEncoder.flush()])
    if (encoderErrors.length > 0) {
      throw new Error(encoderErrors.join('; '))
    }

    if (videoEncoder.state !== 'closed') videoEncoder.close()
    if (audioEncoder.state !== 'closed') audioEncoder.close()
    encodersClosed = videoEncoder.state === 'closed' && audioEncoder.state === 'closed'

    const mp4Bytes = muxer.finalize()
    const muxerStats = muxer.getStats()
    muxer = null
    if (saveMp4) {
      window.__phase0LastMp4 = mp4Bytes
    }
    sampleHeap()
    const endJsHeapMb = readJsHeapMb()
    setStatus(`done ${engine} ${durationSec}s (${mp4Bytes.byteLength} bytes)`)

    return {
      status: cspViolations.length === 0 ? 'PASS' : 'FAIL',
      ...(cspViolations.length > 0 ? { reason: `Detected ${cspViolations.length} CSP violation(s)` } : {}),
      engine,
      rendererVersion,
      href: String(location.href),
      durationSec: project.durationSec,
      expectedFrames: project.totalFrames,
      expectedMarkerTimesSec: markerTimesSec,
      renderedFrames,
      videoChunkCount,
      audioChunkCount,
      firstVideoTimestampUs,
      firstAudioTimestampUs,
      firstVideoHasDesc,
      firstAudioHasDesc,
      firstVideoDescLen,
      firstAudioDescLen,
      firstVideoPrefixHex,
      firstVideoMetaKeys,
      videoConfig,
      audioConfig,
      audioPrimingSamples,
      audioPrimingDiag,
      muxerStats,
      mp4ByteLength: mp4Bytes.byteLength,
      encodersClosed,
      videoCodec: videoConfig?.codec ?? null,
      videoLatencyMode: videoConfig?.latencyMode ?? null,
      audioCodec: audioConfig?.codec ?? null,
      maxQueueBacklog,
      maxVideoQueue,
      maxAudioQueue,
      startJsHeapMb,
      peakJsHeapMb,
      endJsHeapMb,
      cspViolations: [...cspViolations],
      elapsedMs: Math.round(performance.now() - startWallMs),
    }
  } catch (err) {
    setStatus(`error: ${err?.message || String(err)}`)
    return {
      status: 'FAIL',
      engine,
      rendererVersion,
      href: String(location.href),
      reason: err?.message || String(err),
      encoderErrors,
      renderedFrames,
      videoChunkCount,
      audioChunkCount,
      firstVideoTimestampUs,
      firstAudioTimestampUs,
      firstVideoHasDesc,
      firstAudioHasDesc,
      firstVideoDescLen,
      firstAudioDescLen,
      firstVideoPrefixHex,
      firstVideoMetaKeys,
      videoConfig,
      audioConfig,
      encodersClosed: (
        (!videoEncoder || videoEncoder.state === 'closed')
        && (!audioEncoder || audioEncoder.state === 'closed')
      ),
      maxQueueBacklog,
      maxVideoQueue,
      maxAudioQueue,
      startJsHeapMb,
      peakJsHeapMb: sampleHeap(),
      endJsHeapMb: readJsHeapMb(),
      cspViolations: [...cspViolations],
      elapsedMs: Math.round(performance.now() - startWallMs),
    }
  } finally {
    try {
      if (videoEncoder && videoEncoder.state !== 'closed') videoEncoder.close()
    } catch {
      // Ignore close error
    }
    try {
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close()
    } catch {
      // Ignore close error
    }
    if (videoEncoder && audioEncoder) {
      encodersClosed = videoEncoder.state === 'closed' && audioEncoder.state === 'closed'
    }
  }
}

window.__phase0Mv3 = {
  run: runHarness,
  requestAbort() {
    window.__phase0AbortRequested = true
    return true
  },
  getMp4Info() {
    const buf = window.__phase0LastMp4
    return {
      available: buf instanceof Uint8Array,
      byteLength: buf instanceof Uint8Array ? buf.byteLength : 0,
    }
  },
  readMp4ChunkBase64(offset, length) {
    const buf = window.__phase0LastMp4
    if (!(buf instanceof Uint8Array)) return ''
    const start = Math.max(0, Math.min(buf.byteLength, offset | 0))
    const end = Math.max(start, Math.min(buf.byteLength, start + (length | 0)))
    if (start >= end) return ''
    return uint8ToBase64(buf.subarray(start, end))
  },
  clearMp4() {
    window.__phase0LastMp4 = null
    return true
  },
  getHeapMb: readJsHeapMb,
  getCspViolations: () => [...cspViolations],
}

window.__phase0Mv3Ready = true
setStatus('ready')
