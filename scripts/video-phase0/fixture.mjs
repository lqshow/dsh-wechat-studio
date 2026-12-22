const TEXT_ENCODER = new TextEncoder()
const TEXT_DECODER = new TextDecoder()

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes, initial = 0xffffffff) {
  let crc = initial >>> 0
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function adler32(bytes) {
  let s1 = 1
  let s2 = 0
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % 65521
    s2 = (s2 + s1) % 65521
  }
  return ((s2 << 16) | s1) >>> 0
}

function bytesToBase64(bytes) {
  const parts = []
  const len = bytes.length
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]
    const hasB1 = i + 1 < len
    const hasB2 = i + 2 < len
    const b1 = hasB1 ? bytes[i + 1] : 0
    const b2 = hasB2 ? bytes[i + 2] : 0
    const triplet = (b0 << 16) | (b1 << 8) | b2
    parts.push(
      BASE64_ALPHABET[(triplet >>> 18) & 0x3f],
      BASE64_ALPHABET[(triplet >>> 12) & 0x3f],
      hasB1 ? BASE64_ALPHABET[(triplet >>> 6) & 0x3f] : '=',
      hasB2 ? BASE64_ALPHABET[triplet & 0x3f] : '=',
    )
  }
  return parts.join('')
}

/**
 * Wraps raw bytes in a valid zlib stream using uncompressed DEFLATE stored blocks
 * (RFC 1950 + RFC 1951) with zero Node-only dependencies.
 */
function zlibStore(rawBytes) {
  const maxBlock = 65535
  const blockCount = Math.max(1, Math.ceil(rawBytes.length / maxBlock))
  const totalLength = 2 + rawBytes.length + blockCount * 5 + 4
  const out = new Uint8Array(totalLength)
  let pos = 0

  // Zlib header: CM=8, CINFO=7, FCHECK makes (0x7801 % 31 === 0)
  out[pos++] = 0x78
  out[pos++] = 0x01

  let offset = 0
  for (let blockIdx = 0; blockIdx < blockCount; blockIdx++) {
    const isFinal = blockIdx === blockCount - 1 ? 1 : 0
    const blockLen = Math.min(maxBlock, rawBytes.length - offset)
    const nlen = (~blockLen) & 0xffff

    out[pos++] = isFinal
    out[pos++] = blockLen & 0xff
    out[pos++] = (blockLen >>> 8) & 0xff
    out[pos++] = nlen & 0xff
    out[pos++] = (nlen >>> 8) & 0xff

    if (blockLen > 0) {
      out.set(rawBytes.subarray(offset, offset + blockLen), pos)
      pos += blockLen
      offset += blockLen
    }
  }

  const checksum = adler32(rawBytes)
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  view.setUint32(pos, checksum, false)
  return out
}

function createPngChunk(type, payload) {
  const typeBytes = TEXT_ENCODER.encode(type)
  const chunk = new Uint8Array(12 + payload.length)
  const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  view.setUint32(0, payload.length, false)
  chunk.set(typeBytes, 4)
  chunk.set(payload, 8)

  let crc = 0xffffffff
  for (let i = 0; i < 4; i++) {
    crc = CRC32_TABLE[(crc ^ typeBytes[i]) & 0xff] ^ (crc >>> 8)
  }
  const chunkCrc = crc32(payload, crc)
  view.setUint32(8 + payload.length, chunkCrc, false)
  return chunk
}

let cachedScreenshotDataUri = null

function buildFixtureScreenshotDataUri() {
  if (cachedScreenshotDataUri) return cachedScreenshotDataUri

  const width = 320
  const height = 200
  const stride = 1 + width * 3
  const raw = new Uint8Array(height * stride)

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride
    raw[rowStart] = 0 // PNG filter type 0 (None)
    const gradY = y / (height - 1)
    for (let x = 0; x < width; x++) {
      const gradX = x / (width - 1)
      const px = rowStart + 1 + x * 3
      let r = Math.round(16 + 22 * gradX)
      let g = Math.round(24 + 34 * gradY)
      let b = Math.round(42 + 48 * (1 - gradY))

      if (x % 32 === 0 || y % 32 === 0) {
        r += 14
        g += 18
        b += 26
      }
      if (y >= 36 && y <= 54 && x >= 24 && x <= 200) {
        r = 56
        g = 189
        b = 248
      } else if (y >= 72 && y <= 164 && x >= 24 && x <= 296) {
        const bar = ((x - 24) % 44) < 28 && y >= 156 - Math.round((((x - 24) / 44) | 0) * 12 + 24)
        if (bar) {
          r = 52
          g = 211
          b = 153
        } else {
          r = 28
          g = 38
          b = 58
        }
      }

      raw[px] = Math.min(255, r)
      raw[px + 1] = Math.min(255, g)
      raw[px + 2] = Math.min(255, b)
    }
  }

  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type: RGB
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const idatPayload = zlibStore(raw)
  const pngSignature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdrChunk = createPngChunk('IHDR', ihdr)
  const idatChunk = createPngChunk('IDAT', idatPayload)
  const iendChunk = createPngChunk('IEND', new Uint8Array(0))

  const png = new Uint8Array(
    pngSignature.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  )
  let offset = 0
  for (const part of [pngSignature, ihdrChunk, idatChunk, iendChunk]) {
    png.set(part, offset)
    offset += part.length
  }

  cachedScreenshotDataUri = `data:image/png;base64,${bytesToBase64(png)}`
  return cachedScreenshotDataUri
}

function roundMs(sec) {
  return Math.round(sec * 1000) / 1000
}

const TEN_SEC_TEMPLATES = [
  {
    id: 's01_hook',
    defaultDuration: 3.0,
    headline: '从 29B 到 285B：算力效率跃迁',
    subtitle: '实测长文本视频化管线首帧延迟与同步稳定性',
    cueLabels: ['钩子开场', '同步节拍', '关键数字'],
  },
  {
    id: 's02_evidence',
    defaultDuration: 4.0,
    headline: '8192 卡集群实测吞吐翻倍',
    subtitle: '对比传统渲染链路，内存峰值与帧率曲线保持平滑',
    cueLabels: ['截图入画', '同步节拍', '趋势对比'],
  },
  {
    id: 's03_outro',
    defaultDuration: 3.0,
    headline: '一稿多发：公众号与短视频同步成片',
    subtitle: '点击关注获取完整基准测试数据与工程模板',
    cueLabels: ['收尾总结', '同步节拍', '行动号召'],
  },
]

const NINETY_SEC_TOPICS = [
  ['s01_hook', '为什么图文团队需要零漂移成片管线', '三分钟看懂九十秒长视频稳定性压测'],
  ['s02_background', '传统剪辑工具的三大瓶颈', '时间轴偏移、字体缺失与内存失控'],
  ['s03_architecture', '双阶段确定性渲染架构', '先逐帧采样画面，再精确合流音频脉冲'],
  ['s04_timeline', '声明式分镜与本地时间轴', '每一幕独立计时，改首幕时长自动顺延后续'],
  ['s05_typography', '中文字体子集与版式一致性', '确保 1080×1440 竖屏排版清晰锐利'],
  ['s06_asset_embed', '内嵌高保真截图资产', '零外部网络请求即可完成离线复现'],
  ['s07_metric_anim', '核心指标动态递增至 285%', '通过缓动函数与帧号锁定消除抖动'],
  ['s08_svg_arc', '矢量进度环与视觉节奏锚点', '每一秒进度与音频节拍严格对齐'],
  ['s09_memory_guard', '长时渲染内存水位控制', '90 秒 2160 帧全流程无泄漏'],
  ['s10_webcodecs', 'WebCodecs 编码队列背压调节', '防止高分辨率帧积压拖垮渲染线程'],
  ['s11_audio_sync', '44.1kHz 立体声同步脉冲基准', '18 个检测点误差控制在半帧以内'],
  ['s12_ffmpeg_pipe', 'FFmpeg 子进程流式封装管线', '低峰值内存完成 H.264 与 AAC 混流'],
  ['s13_mv3_sandbox', 'Chrome MV3 扩展环境零阻塞', '严格 CSP 下不依赖 eval 与远端脚本'],
  ['s14_batch_perf', '连续五轮压测增量追踪', '验证堆内存与浏览器进程树稳定收敛'],
  ['s15_error_recovery', '异常超时自动清理进程树', '杜绝僵尸进程占用系统计算资源'],
  ['s16_chinese_subtitles', '中文字幕断句与视觉呼吸感', '兼顾手机竖屏阅读习惯与信息密度'],
  ['s17_benchmark', '实测对比：手工导出与自动成片', '端到端交付效率提升至 285%'],
  ['s18_outro', 'Phase 0 技术验证结论与下一步', '所有客观阈值通过后正式进入产品化阶段'],
]

function buildScene(index, id, localDuration, headline, subtitle, cueLabels) {
  return {
    id,
    index,
    localDuration,
    headline,
    subtitle,
    localCuePoints: [
      { id: 'enter', atSec: 0, label: cueLabels[0] },
      { id: 'sync_beat', atSec: 0.5, label: cueLabels[1] },
      { id: 'highlight', atSec: Math.min(1.5, roundMs(localDuration * 0.5)), label: cueLabels[2] },
    ],
    syncMarkersLocalSec: [0.5],
    assetId: 'screenshot',
  }
}

/**
 * Creates a deterministic Phase 0 video benchmark project (10s or 90s)
 * using only browser-safe standard JS primitives.
 */
export function createPhase0Fixture({ durationSec = 10, scene1DurationSec } = {}) {
  if (durationSec !== 10 && durationSec !== 90) {
    throw new RangeError(`Unsupported Phase 0 fixture durationSec: ${durationSec} (expected 10 or 90)`)
  }
  if (scene1DurationSec !== undefined && (!Number.isFinite(scene1DurationSec) || scene1DurationSec <= 0)) {
    throw new RangeError(`scene1DurationSec must be a positive finite number, got ${scene1DurationSec}`)
  }

  const fps = 24
  const scenes = durationSec === 10
    ? TEN_SEC_TEMPLATES.map((tpl, idx) =>
        buildScene(
          idx,
          tpl.id,
          idx === 0 && scene1DurationSec !== undefined ? scene1DurationSec : tpl.defaultDuration,
          tpl.headline,
          tpl.subtitle,
          tpl.cueLabels,
        ))
    : NINETY_SEC_TOPICS.map(([id, headline, subtitle], idx) =>
        buildScene(
          idx,
          id,
          idx === 0 && scene1DurationSec !== undefined ? scene1DurationSec : 5.0,
          headline,
          subtitle,
          ['章节入场', '同步节拍', '要点展开'],
        ))

  const actualDurationSec = roundMs(scenes.reduce((sum, scene) => sum + scene.localDuration, 0))
  const totalFrames = Math.round(actualDurationSec * fps)
  const screenshotDataUri = buildFixtureScreenshotDataUri()

  return {
    id: durationSec === 10 ? 'phase0-10s' : 'phase0-90s',
    title: durationSec === 10 ? 'Phase 0 基准测试样片（10秒）' : 'Phase 0 长视频基准样片（90秒）',
    width: 1080,
    height: 1440,
    fps,
    durationSec: actualDurationSec,
    totalFrames,
    metric: {
      label: '实测吞吐提升',
      from: 0,
      to: 285,
      unit: '%',
    },
    progressArc: {
      cx: 920,
      cy: 180,
      r: 54,
      strokeWidth: 10,
      startAngleDeg: -90,
      sweepDeg: 360,
    },
    assets: {
      screenshot: {
        id: 'screenshot',
        width: 320,
        height: 200,
        mimeType: 'image/png',
        dataUri: screenshotDataUri,
      },
    },
    scenes,
  }
}

/**
 * Computes global sync marker timestamps (in seconds) by accumulating
 * each scene's `localDuration` offset plus its `syncMarkersLocalSec`.
 */
export function computeGlobalSyncMarkersSec(project) {
  if (!project || !Array.isArray(project.scenes)) {
    throw new TypeError('project.scenes must be an array')
  }
  const markers = []
  let offsetSec = 0
  for (const scene of project.scenes) {
    const localMarkers = Array.isArray(scene.syncMarkersLocalSec) ? scene.syncMarkersLocalSec : []
    for (const localSec of localMarkers) {
      markers.push(roundMs(offsetSec + localSec))
    }
    offsetSec += scene.localDuration
  }
  return markers
}

/**
 * Generates a 44.1kHz 16-bit stereo PCM WAV containing a -28 dBFS ambient tone
 * and -3 dBFS 1000 Hz 40ms sync pulses at each `markerTimesSec[i]`.
 */
export function generateSyncBeepWav({ durationSec, sampleRate = 44100, markerTimesSec = [] } = {}) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new RangeError(`durationSec must be a positive finite number, got ${durationSec}`)
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`sampleRate must be a positive finite number, got ${sampleRate}`)
  }

  const numChannels = 2
  const bitsPerSample = 16
  const blockAlign = (numChannels * bitsPerSample) >> 3
  const numSamples = Math.round(durationSec * sampleRate)
  const dataSize = numSamples * blockAlign
  const wav = new Uint8Array(44 + dataSize)
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)

  wav.set(TEXT_ENCODER.encode('RIFF'), 0)
  view.setUint32(4, 36 + dataSize, true)
  wav.set(TEXT_ENCODER.encode('WAVE'), 8)
  wav.set(TEXT_ENCODER.encode('fmt '), 12)
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM audio format
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitsPerSample, true)
  wav.set(TEXT_ENCODER.encode('data'), 36)
  view.setUint32(40, dataSize, true)

  const ambientAmp = Math.pow(10, -28 / 20)
  const pulseAmp = Math.pow(10, -3 / 20)
  const ambientOmega = (2 * Math.PI * 220) / sampleRate
  const pulseOmega = (2 * Math.PI * 1000) / sampleRate
  const pulseSamples = Math.round(0.04 * sampleRate)

  const samples = new Float32Array(numSamples)
  for (let i = 0; i < numSamples; i++) {
    samples[i] = ambientAmp * Math.sin(ambientOmega * i)
  }

  for (const markerSec of markerTimesSec) {
    if (!Number.isFinite(markerSec)) continue
    const startIdx = Math.round(markerSec * sampleRate)
    const endIdx = Math.min(numSamples, startIdx + pulseSamples)
    for (let i = Math.max(0, startIdx); i < endIdx; i++) {
      samples[i] += pulseAmp * Math.sin(pulseOmega * (i - startIdx))
    }
  }

  let bytePos = 44
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    const pcm = Math.round(clamped * 32767)
    const lo = pcm & 0xff
    const hi = (pcm >> 8) & 0xff
    wav[bytePos++] = lo
    wav[bytePos++] = hi
    wav[bytePos++] = lo
    wav[bytePos++] = hi
  }

  return wav
}

/**
 * Detects pulse onset timestamps (in seconds) in a 16-bit PCM WAV buffer.
 * Uses a 20ms gap cooldown so 40ms 1000 Hz bursts yield a single onset within 5ms.
 */
export function detectAudioMarkersSec(wavBytes, { threshold = 0.25 } = {}) {
  if (!(wavBytes instanceof Uint8Array) || wavBytes.byteLength < 44) {
    throw new TypeError('wavBytes must be a valid WAV Uint8Array')
  }

  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength)
  const riff = TEXT_DECODER.decode(wavBytes.subarray(0, 4))
  const wave = TEXT_DECODER.decode(wavBytes.subarray(8, 12))
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Invalid RIFF/WAVE header')
  }

  let sampleRate = 0
  let numChannels = 0
  let bitsPerSample = 0
  let dataOffset = -1
  let dataSize = 0

  let offset = 12
  while (offset + 8 <= wavBytes.byteLength) {
    const chunkId = TEXT_DECODER.decode(wavBytes.subarray(offset, offset + 4))
    const chunkSize = view.getUint32(offset + 4, true)
    const payloadOffset = offset + 8
    if (chunkId === 'fmt ' && chunkSize >= 16) {
      const audioFormat = view.getUint16(payloadOffset, true)
      if (audioFormat !== 1) {
        throw new Error(`Unsupported WAV audioFormat: ${audioFormat} (expected PCM=1)`)
      }
      numChannels = view.getUint16(payloadOffset + 2, true)
      sampleRate = view.getUint32(payloadOffset + 4, true)
      bitsPerSample = view.getUint16(payloadOffset + 14, true)
    } else if (chunkId === 'data') {
      dataOffset = payloadOffset
      dataSize = Math.min(chunkSize, wavBytes.byteLength - payloadOffset)
      break
    }
    offset = payloadOffset + chunkSize + (chunkSize & 1)
  }

  if (dataOffset < 0 || sampleRate <= 0 || numChannels <= 0 || bitsPerSample !== 16) {
    throw new Error('Missing or unsupported 16-bit PCM fmt/data chunk in WAV')
  }

  const bytesPerFrame = numChannels * 2
  const totalFrames = Math.floor(dataSize / bytesPerFrame)
  const cooldownFrames = Math.round(0.02 * sampleRate)

  const onsets = []
  let lastAboveFrame = -Infinity

  for (let frame = 0; frame < totalFrames; frame++) {
    const frameOffset = dataOffset + frame * bytesPerFrame
    let maxAmp = 0
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = view.getInt16(frameOffset + ch * 2, true)
      const amp = Math.abs(sample) / 32768
      if (amp > maxAmp) maxAmp = amp
    }
    if (maxAmp >= threshold) {
      if (frame - lastAboveFrame > cooldownFrames) {
        onsets.push(roundMs(frame / sampleRate))
      }
      lastAboveFrame = frame
    }
  }

  return onsets
}
