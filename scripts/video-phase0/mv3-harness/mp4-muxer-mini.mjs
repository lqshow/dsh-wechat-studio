const TEXT_ENCODER = new TextEncoder()

const VIDEO_TIMESCALE = 90000
const MOVIE_TIMESCALE = 1000
const IDENTITY_MATRIX = [
  0x00010000, 0, 0,
  0, 0x00010000, 0,
  0, 0, 0x40000000,
]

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

function copyBytes(input) {
  const view = toUint8Array(input)
  if (!view) return null
  const out = new Uint8Array(view.byteLength)
  out.set(view)
  return out
}

function extractChunkBytes(chunk) {
  if (!chunk) {
    throw new TypeError('Encoded chunk is required')
  }
  if (typeof chunk.copyTo === 'function') {
    const byteLength = Number(chunk.byteLength)
    if (!Number.isInteger(byteLength) || byteLength < 0) {
      throw new RangeError(`Invalid encoded chunk byteLength: ${chunk.byteLength}`)
    }
    const out = new Uint8Array(byteLength)
    if (byteLength > 0) chunk.copyTo(out)
    return out
  }
  const copied = copyBytes(chunk.data)
  if (copied) return copied
  throw new TypeError('Encoded chunk must provide copyTo() or a Uint8Array/ArrayBuffer data field')
}

function concatBytes(parts) {
  let total = 0
  for (let i = 0; i < parts.length; i += 1) {
    total += parts[i].byteLength
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (let i = 0; i < parts.length; i += 1) {
    out.set(parts[i], offset)
    offset += parts[i].byteLength
  }
  return out
}

function u32(value) {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value >>> 0, false)
  return out
}

function fourcc(type) {
  const bytes = TEXT_ENCODER.encode(type)
  if (bytes.byteLength !== 4) {
    throw new RangeError(`ISO BMFF box type must be 4 ASCII bytes, got "${type}"`)
  }
  return bytes
}

function box(type, ...children) {
  const header = fourcc(type)
  let payloadSize = 0
  for (let i = 0; i < children.length; i += 1) {
    payloadSize += children[i].byteLength
  }
  const total = 8 + payloadSize
  const out = new Uint8Array(total)
  new DataView(out.buffer).setUint32(0, total >>> 0, false)
  out.set(header, 4)
  let offset = 8
  for (let i = 0; i < children.length; i += 1) {
    out.set(children[i], offset)
    offset += children[i].byteLength
  }
  return out
}

function fullBox(type, version, flags, ...children) {
  const vf = new Uint8Array(4)
  vf[0] = version & 0xff
  vf[1] = (flags >>> 16) & 0xff
  vf[2] = (flags >>> 8) & 0xff
  vf[3] = flags & 0xff
  return box(type, vf, ...children)
}

function encodeDescriptorLength(length) {
  const out = []
  let remaining = length >>> 0
  const bytes = []
  do {
    bytes.push(remaining & 0x7f)
    remaining >>>= 7
  } while (remaining > 0)
  for (let i = bytes.length - 1; i >= 0; i -= 1) {
    out.push(i > 0 ? (bytes[i] | 0x80) : bytes[i])
  }
  return new Uint8Array(out)
}

function descriptor(tag, payload) {
  return concatBytes([
    new Uint8Array([tag & 0xff]),
    encodeDescriptorLength(payload.byteLength),
    payload,
  ])
}

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000,
  24000, 22050, 16000, 12000, 11025, 8000, 7350,
]

function buildFallbackAacAsc(sampleRate, channels) {
  const audioObjectType = 2 // AAC-LC
  let freqIndex = AAC_SAMPLE_RATES.indexOf(sampleRate)
  if (freqIndex < 0) freqIndex = 4 // Default 44100 Hz
  const chanConfig = Math.max(1, Math.min(7, channels | 0))
  const b0 = ((audioObjectType << 3) | (freqIndex >>> 1)) & 0xff
  const b1 = (((freqIndex & 1) << 7) | (chanConfig << 3)) & 0xff
  return new Uint8Array([b0, b1])
}

function buildFtyp() {
  return box(
    'ftyp',
    fourcc('isom'),
    u32(0x00000200),
    fourcc('isom'),
    fourcc('iso2'),
    fourcc('avc1'),
    fourcc('mp41'),
  )
}

function buildMvhd(durationMs, nextTrackId) {
  const payload = new Uint8Array(96)
  const dv = new DataView(payload.buffer)
  // creation_time (0), modification_time (0)
  dv.setUint32(8, MOVIE_TIMESCALE, false)
  dv.setUint32(12, durationMs >>> 0, false)
  dv.setUint32(16, 0x00010000, false) // rate = 1.0
  dv.setUint16(20, 0x0100, false) // volume = 1.0
  // reserved (10 bytes at 22..31)
  for (let i = 0; i < 9; i += 1) {
    dv.setUint32(32 + i * 4, IDENTITY_MATRIX[i] >>> 0, false)
  }
  // pre_defined (24 bytes at 68..91)
  dv.setUint32(92, nextTrackId >>> 0, false)
  return fullBox('mvhd', 0, 0, payload)
}

function buildTkhd({ trackId, durationMs, width = 0, height = 0, isAudio = false }) {
  const payload = new Uint8Array(80)
  const dv = new DataView(payload.buffer)
  // creation_time (0), modification_time (0)
  dv.setUint32(8, trackId >>> 0, false)
  // reserved (12..15)
  dv.setUint32(16, durationMs >>> 0, false)
  // reserved (20..27)
  // layer (28..29), alternate_group (30..31)
  dv.setUint16(32, isAudio ? 0x0100 : 0x0000, false) // volume
  // reserved (34..35)
  for (let i = 0; i < 9; i += 1) {
    dv.setUint32(36 + i * 4, IDENTITY_MATRIX[i] >>> 0, false)
  }
  dv.setUint32(72, ((width & 0xffff) << 16) >>> 0, false)
  dv.setUint32(76, ((height & 0xffff) << 16) >>> 0, false)
  // flags = 0x000003 (track_enabled | track_in_movie)
  return fullBox('tkhd', 0, 0x000003, payload)
}

function buildEdts(segmentDurationMs, mediaTimeTicks) {
  const entry = new Uint8Array(12)
  const dv = new DataView(entry.buffer)
  dv.setUint32(0, segmentDurationMs >>> 0, false)
  dv.setInt32(4, mediaTimeTicks | 0, false)
  dv.setUint16(8, 1, false) // media_rate_integer
  dv.setUint16(10, 0, false) // media_rate_fraction
  return box('edts', fullBox('elst', 0, 0, u32(1), entry))
}

function buildMdhd(timescale, durationTicks) {
  const payload = new Uint8Array(20)
  const dv = new DataView(payload.buffer)
  // creation_time (0), modification_time (0)
  dv.setUint32(8, timescale >>> 0, false)
  dv.setUint32(12, durationTicks >>> 0, false)
  dv.setUint16(16, 0x55c4, false) // language = 'und'
  dv.setUint16(18, 0, false) // pre_defined
  return fullBox('mdhd', 0, 0, payload)
}

function buildHdlr(handlerType, name) {
  const nameBytes = TEXT_ENCODER.encode(`${name}\0`)
  return fullBox('hdlr', 0, 0, u32(0), fourcc(handlerType), new Uint8Array(12), nameBytes)
}

function buildVmhd() {
  return fullBox('vmhd', 0, 1, new Uint8Array(8))
}

function buildSmhd() {
  return fullBox('smhd', 0, 0, new Uint8Array(4))
}

function buildDinf() {
  const url = fullBox('url ', 0, 1)
  return box('dinf', fullBox('dref', 0, 0, u32(1), url))
}

function buildAvc1Stsd(width, height, avcDescription) {
  const header = new Uint8Array(78)
  const dv = new DataView(header.buffer)
  // 0..5 reserved
  dv.setUint16(6, 1, false) // data_reference_index
  // 8..23 pre_defined/reserved
  dv.setUint16(24, width & 0xffff, false)
  dv.setUint16(26, height & 0xffff, false)
  dv.setUint32(28, 0x00480000, false) // horizresolution = 72 dpi
  dv.setUint32(32, 0x00480000, false) // vertresolution = 72 dpi
  // 36..39 reserved
  dv.setUint16(40, 1, false) // frame_count
  // 42..73 compressorname (32 bytes)
  dv.setUint16(74, 0x0018, false) // depth = 24
  dv.setInt16(76, -1, false) // pre_defined = -1
  const avcC = box('avcC', avcDescription)
  const avc1 = box('avc1', header, avcC)
  return fullBox('stsd', 0, 0, u32(1), avc1)
}

function buildEsds(audioSpecificConfig, avgBitrate = 128000) {
  const dsi = descriptor(0x05, audioSpecificConfig)
  const decConfigHeader = new Uint8Array(13)
  const dv = new DataView(decConfigHeader.buffer)
  decConfigHeader[0] = 0x40 // Audio ISO/IEC 14496-3 (AAC)
  decConfigHeader[1] = 0x15 // streamType=0x05 (audio), upstream=0, reserved=1
  // bufferSizeDB = 0 (3 bytes at 2..4)
  dv.setUint32(5, avgBitrate >>> 0, false) // maxBitrate
  dv.setUint32(9, avgBitrate >>> 0, false) // avgBitrate
  const dcd = descriptor(0x04, concatBytes([decConfigHeader, dsi]))
  const slcd = descriptor(0x06, new Uint8Array([0x02]))
  const esdHeader = new Uint8Array([0x00, 0x02, 0x00]) // ES_ID=2, flags=0
  const esd = descriptor(0x03, concatBytes([esdHeader, dcd, slcd]))
  return fullBox('esds', 0, 0, esd)
}

function buildMp4aStsd(sampleRate, channels, audioSpecificConfig, avgBitrate) {
  const header = new Uint8Array(28)
  const dv = new DataView(header.buffer)
  // 0..5 reserved
  dv.setUint16(6, 1, false) // data_reference_index
  // 8..15 reserved (version, revision, vendor)
  dv.setUint16(16, channels & 0xffff, false)
  dv.setUint16(18, 16, false) // samplesize
  // 20..23 pre_defined, reserved
  dv.setUint32(24, ((sampleRate & 0xffff) << 16) >>> 0, false)
  const esds = buildEsds(audioSpecificConfig, avgBitrate)
  const mp4a = box('mp4a', header, esds)
  return fullBox('stsd', 0, 0, u32(1), mp4a)
}

function runLengthEncode(values) {
  const runs = []
  for (let i = 0; i < values.length; i += 1) {
    const val = values[i]
    const last = runs[runs.length - 1]
    if (last && last.value === val) {
      last.count += 1
    } else {
      runs.push({ count: 1, value: val })
    }
  }
  return runs
}

function buildStts(deltas) {
  const runs = runLengthEncode(deltas)
  const table = new Uint8Array(runs.length * 8)
  const dv = new DataView(table.buffer)
  for (let i = 0; i < runs.length; i += 1) {
    dv.setUint32(i * 8, runs[i].count >>> 0, false)
    dv.setUint32(i * 8 + 4, Math.max(1, runs[i].value) >>> 0, false)
  }
  return fullBox('stts', 0, 0, u32(runs.length), table)
}

function buildCtts(offsets) {
  const runs = runLengthEncode(offsets)
  const table = new Uint8Array(runs.length * 8)
  const dv = new DataView(table.buffer)
  for (let i = 0; i < runs.length; i += 1) {
    dv.setUint32(i * 8, runs[i].count >>> 0, false)
    dv.setUint32(i * 8 + 4, runs[i].value >>> 0, false)
  }
  return fullBox('ctts', 0, 0, u32(runs.length), table)
}

function buildStss(syncSampleNumbers) {
  const table = new Uint8Array(syncSampleNumbers.length * 4)
  const dv = new DataView(table.buffer)
  for (let i = 0; i < syncSampleNumbers.length; i += 1) {
    dv.setUint32(i * 4, syncSampleNumbers[i] >>> 0, false)
  }
  return fullBox('stss', 0, 0, u32(syncSampleNumbers.length), table)
}

function buildStscSingleSamplePerChunk() {
  const entry = new Uint8Array(12)
  const dv = new DataView(entry.buffer)
  dv.setUint32(0, 1, false) // first_chunk
  dv.setUint32(4, 1, false) // samples_per_chunk
  dv.setUint32(8, 1, false) // sample_description_index
  return fullBox('stsc', 0, 0, u32(1), entry)
}

function buildStsz(samples) {
  const sizes = new Uint8Array(samples.length * 4)
  const dv = new DataView(sizes.buffer)
  for (let i = 0; i < samples.length; i += 1) {
    dv.setUint32(i * 4, samples[i].size >>> 0, false)
  }
  return fullBox('stsz', 0, 0, u32(0), u32(samples.length), sizes)
}

function buildStco(samples, mdatPayloadStart) {
  const offsets = new Uint8Array(samples.length * 4)
  const dv = new DataView(offsets.buffer)
  for (let i = 0; i < samples.length; i += 1) {
    const absOffset = mdatPayloadStart + samples[i].mdatOffset
    if (absOffset > 0xffffffff) {
      throw new RangeError('MP4 exceeds 32-bit stco offset limit (4 GiB)')
    }
    dv.setUint32(i * 4, absOffset >>> 0, false)
  }
  return fullBox('stco', 0, 0, u32(samples.length), offsets)
}

function computeTrackTiming(samples, timescale, defaultDurationTicks) {
  if (samples.length === 0) {
    return {
      deltas: [],
      cttsOffsets: null,
      totalTicks: 0,
      mediaTimeTicks: 0,
    }
  }

  const ptsList = samples.map(s => Number(s.timestampUs) || 0)
  const sortedPts = [...ptsList].sort((a, b) => a - b)
  let hasReordering = false
  for (let i = 1; i < ptsList.length; i += 1) {
    if (ptsList[i] < ptsList[i - 1]) {
      hasReordering = true
      break
    }
  }

  const basePtsUs = sortedPts[0]
  let mediaTimeTicks = basePtsUs < 0
    ? Math.round((-basePtsUs * timescale) / 1_000_000)
    : 0

  const dtsUsList = hasReordering ? sortedPts : ptsList
  const dtsTicks = dtsUsList.map(us => Math.round(((us - basePtsUs) * timescale) / 1_000_000))
  const deltas = []
  let totalTicks = 0
  for (let i = 0; i < samples.length; i += 1) {
    let delta
    if (i < samples.length - 1) {
      delta = dtsTicks[i + 1] - dtsTicks[i]
      if (!Number.isFinite(delta) || delta <= 0) {
        const durUs = Number(samples[i].durationUs)
        delta = Number.isFinite(durUs) && durUs > 0
          ? Math.max(1, Math.round((durUs * timescale) / 1_000_000))
          : defaultDurationTicks
      }
    } else {
      const durUs = Number(samples[i].durationUs)
      delta = Number.isFinite(durUs) && durUs > 0
        ? Math.max(1, Math.round((durUs * timescale) / 1_000_000))
        : defaultDurationTicks
    }
    deltas.push(delta)
    totalTicks += delta
  }

  let cttsOffsets = null
  if (hasReordering) {
    const rawOffsets = ptsList.map((ptsUs, i) => {
      const ptsTick = Math.round(((ptsUs - basePtsUs) * timescale) / 1_000_000)
      return ptsTick - dtsTicks[i]
    })
    const minOffset = Math.min(...rawOffsets)
    const cttsShift = minOffset < 0 ? -minOffset : 0
    cttsOffsets = rawOffsets.map(v => v + cttsShift)
    // Compensate the non-negative ctts v0 shift in edts/elst media_time so PTS stays aligned at t=0.
    mediaTimeTicks += cttsShift
  }

  return {
    deltas,
    cttsOffsets,
    totalTicks,
    mediaTimeTicks,
  }
}

function getAvccLengthSize(avcC) {
  if (!avcC || avcC.byteLength < 5) return 4
  const size = (avcC[4] & 0x03) + 1
  return size === 1 || size === 2 || size === 4 ? size : 4
}

function isValidAvccSample(bytes, lengthSize) {
  if (!bytes || bytes.byteLength < lengthSize + 1) return false
  let offset = 0
  while (offset < bytes.byteLength) {
    if (offset + lengthSize > bytes.byteLength) return false
    let naluLen = 0
    for (let i = 0; i < lengthSize; i += 1) {
      naluLen = naluLen * 256 + bytes[offset + i]
    }
    if (naluLen <= 0) return false
    offset += lengthSize + naluLen
    if (offset > bytes.byteLength) return false
  }
  return offset === bytes.byteLength
}

function isAnnexB(bytes) {
  if (bytes.byteLength >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 1) {
    return true
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1) {
    return true
  }
  return false
}

function splitAnnexBNalus(bytes) {
  const nalus = []
  const len = bytes.byteLength
  let i = 0

  const findStartCode = (from) => {
    for (let p = from; p + 2 < len; p += 1) {
      if (bytes[p] === 0 && bytes[p + 1] === 0) {
        if (bytes[p + 2] === 1) return { index: p, size: 3 }
        if (p + 3 < len && bytes[p + 2] === 0 && bytes[p + 3] === 1) {
          return { index: p, size: 4 }
        }
      }
    }
    return null
  }

  let current = findStartCode(i)
  while (current) {
    const nalStart = current.index + current.size
    const next = findStartCode(nalStart)
    const nalEnd = next ? next.index : len
    if (nalEnd > nalStart) {
      nalus.push(bytes.subarray(nalStart, nalEnd))
    }
    current = next
  }
  return nalus
}

function buildAvcCFromParameterSets(spsList, ppsList) {
  if (spsList.length === 0 || ppsList.length === 0) return null
  const primarySps = spsList[0]
  if (primarySps.byteLength < 4) return null
  const parts = [
    new Uint8Array([
      0x01, // configurationVersion
      primarySps[1], // AVCProfileIndication
      primarySps[2], // profile_compatibility
      primarySps[3], // AVCLevelIndication
      0xff, // lengthSizeMinusOne = 3 (4-byte NALU lengths)
      0xe0 | (spsList.length & 0x1f),
    ]),
  ]
  for (let i = 0; i < spsList.length; i += 1) {
    const sps = spsList[i]
    parts.push(new Uint8Array([(sps.byteLength >>> 8) & 0xff, sps.byteLength & 0xff]), sps)
  }
  parts.push(new Uint8Array([ppsList.length & 0xff]))
  for (let i = 0; i < ppsList.length; i += 1) {
    const pps = ppsList[i]
    parts.push(new Uint8Array([(pps.byteLength >>> 8) & 0xff, pps.byteLength & 0xff]), pps)
  }
  return concatBytes(parts)
}

function bytesEqual(a, b) {
  if (a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function appendUniqueParamSet(list, nalu) {
  for (let i = 0; i < list.length; i += 1) {
    if (bytesEqual(list[i], nalu)) return
  }
  const copy = new Uint8Array(nalu.byteLength)
  copy.set(nalu)
  list.push(copy)
}

/**
 * Zero-dependency pure-JS ISO BMFF MP4 muxer supporting H.264 (`avc1` + `avcC`,
 * accepting both AVCC and Annex-B byte streams) and AAC-LC (`mp4a` + `esds`).
 * Pure Web/JS compatible without Node built-ins.
 */
export function createMp4Muxer({
  width,
  height,
  fps = 24,
  sampleRate = 44100,
  channels = 2,
  audioBitrate = 128000,
  audioPrimingSamples = 0,
} = {}) {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new RangeError(`width and height must be positive numbers (got ${width}x${height})`)
  }
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new RangeError(`fps must be positive (got ${fps})`)
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`sampleRate must be positive (got ${sampleRate})`)
  }
  if (!Number.isInteger(channels) || channels <= 0) {
    throw new RangeError(`channels must be a positive integer (got ${channels})`)
  }

  const mdatChunks = []
  let mdatSize = 0
  const videoSamples = []
  const audioSamples = []
  const annexBSpsList = []
  const annexBPpsList = []
  let decoderProvidedAvcC = null
  let avcDescription = null
  let audioDescription = null

  function addVideoChunk(chunk, meta) {
    const desc = meta?.decoderConfig?.description
    if (desc && !decoderProvidedAvcC) {
      decoderProvidedAvcC = copyBytes(desc)
      avcDescription = decoderProvidedAvcC
    }
    let bytes = extractChunkBytes(chunk)
    // Prefer length-prefixed AVCC when decoderConfig.description is supplied so valid
    // 256-511 B (0x00 0x00 0x01 xx) or 1 B (0x00 0x00 0x00 0x01) NALUs are never misread as Annex-B.
    const isAvcc = decoderProvidedAvcC
      ? isValidAvccSample(bytes, getAvccLengthSize(decoderProvidedAvcC))
      : false
    if (!isAvcc && isAnnexB(bytes)) {
      const nalus = splitAnnexBNalus(bytes)
      const avccParts = []
      for (let i = 0; i < nalus.length; i += 1) {
        const nal = nalus[i]
        const nalType = nal[0] & 0x1f
        if (nalType === 7) {
          appendUniqueParamSet(annexBSpsList, nal)
        } else if (nalType === 8) {
          appendUniqueParamSet(annexBPpsList, nal)
        } else if (nalType === 9) {
          // Drop Access Unit Delimiter NALs inside MP4 sample payloads.
        } else {
          avccParts.push(u32(nal.byteLength), nal)
        }
      }
      if (!avcDescription && annexBSpsList.length > 0 && annexBPpsList.length > 0) {
        avcDescription = buildAvcCFromParameterSets(annexBSpsList, annexBPpsList)
      }
      bytes = avccParts.length > 0 ? concatBytes(avccParts) : new Uint8Array(0)
      if (bytes.byteLength === 0) return
    }
    const mdatOffset = mdatSize
    mdatChunks.push(bytes)
    mdatSize += bytes.byteLength
    videoSamples.push({
      mdatOffset,
      size: bytes.byteLength,
      isKey: chunk.type === 'key',
      timestampUs: Number(chunk.timestamp) || 0,
      durationUs: Number(chunk.duration) || 0,
    })
  }

  function addAudioChunk(chunk, meta) {
    const desc = meta?.decoderConfig?.description
    if (desc && !audioDescription) {
      audioDescription = copyBytes(desc)
    }
    const bytes = extractChunkBytes(chunk)
    const mdatOffset = mdatSize
    mdatChunks.push(bytes)
    mdatSize += bytes.byteLength
    audioSamples.push({
      mdatOffset,
      size: bytes.byteLength,
      timestampUs: Number(chunk.timestamp) || 0,
      durationUs: Number(chunk.duration) || 0,
    })
  }

  function buildMoov(mdatPayloadStart) {
    const defaultVideoDelta = Math.max(1, Math.round(VIDEO_TIMESCALE / fps))
    const videoTiming = computeTrackTiming(videoSamples, VIDEO_TIMESCALE, defaultVideoDelta)
    const videoDurationMs = Math.round((videoTiming.totalTicks * MOVIE_TIMESCALE) / VIDEO_TIMESCALE)

    const defaultAudioDelta = 1024
    const audioTiming = computeTrackTiming(audioSamples, sampleRate, defaultAudioDelta)
    const effectiveAudioPriming = Math.max(
      audioTiming.mediaTimeTicks,
      Number.isInteger(audioPrimingSamples) && audioPrimingSamples > 0 ? audioPrimingSamples : 0,
    )
    const effectiveAudioTicks = Math.max(0, audioTiming.totalTicks - effectiveAudioPriming)
    const audioDurationMs = Math.round((effectiveAudioTicks * MOVIE_TIMESCALE) / sampleRate)

    const movieDurationMs = Math.max(videoDurationMs, audioDurationMs)
    const traks = []
    let nextTrackId = 1

    if (videoSamples.length > 0) {
      if (!avcDescription) {
        throw new Error('Missing H.264 decoderConfig.description (avcC) for video track')
      }
      const syncSampleNumbers = []
      for (let i = 0; i < videoSamples.length; i += 1) {
        if (videoSamples[i].isKey) syncSampleNumbers.push(i + 1)
      }
      const stblChildren = [
        buildAvc1Stsd(width, height, avcDescription),
        buildStts(videoTiming.deltas),
      ]
      if (videoTiming.cttsOffsets) {
        stblChildren.push(buildCtts(videoTiming.cttsOffsets))
      }
      if (syncSampleNumbers.length > 0) {
        stblChildren.push(buildStss(syncSampleNumbers))
      }
      stblChildren.push(
        buildStscSingleSamplePerChunk(),
        buildStsz(videoSamples),
        buildStco(videoSamples, mdatPayloadStart),
      )

      const videoTrak = box(
        'trak',
        buildTkhd({
          trackId: nextTrackId++,
          durationMs: videoDurationMs,
          width,
          height,
          isAudio: false,
        }),
        buildEdts(videoDurationMs, videoTiming.mediaTimeTicks),
        box(
          'mdia',
          buildMdhd(VIDEO_TIMESCALE, videoTiming.totalTicks),
          buildHdlr('vide', 'VideoHandler'),
          box(
            'minf',
            buildVmhd(),
            buildDinf(),
            box('stbl', ...stblChildren),
          ),
        ),
      )
      traks.push(videoTrak)
    }

    if (audioSamples.length > 0) {
      const asc = audioDescription || buildFallbackAacAsc(sampleRate, channels)
      const audioStbl = box(
        'stbl',
        buildMp4aStsd(sampleRate, channels, asc, audioBitrate),
        buildStts(audioTiming.deltas),
        buildStscSingleSamplePerChunk(),
        buildStsz(audioSamples),
        buildStco(audioSamples, mdatPayloadStart),
      )

      const audioTrak = box(
        'trak',
        buildTkhd({
          trackId: nextTrackId++,
          durationMs: audioDurationMs,
          isAudio: true,
        }),
        buildEdts(audioDurationMs, effectiveAudioPriming),
        box(
          'mdia',
          buildMdhd(sampleRate, audioTiming.totalTicks),
          buildHdlr('soun', 'SoundHandler'),
          box(
            'minf',
            buildSmhd(),
            buildDinf(),
            audioStbl,
          ),
        ),
      )
      traks.push(audioTrak)
    }

    return box('moov', buildMvhd(movieDurationMs, nextTrackId), ...traks)
  }

  function finalize() {
    if (videoSamples.length === 0 && audioSamples.length === 0) {
      throw new Error('Cannot finalize MP4 muxer with zero video and audio chunks')
    }
    const ftyp = buildFtyp()
    // Faststart layout: compute exact moov size with placeholder offsets, then rebuild with final mdat start.
    const moovMeasure = buildMoov(0)
    const mdatHeaderSize = 8
    const mdatPayloadStart = ftyp.byteLength + moovMeasure.byteLength + mdatHeaderSize
    const moov = buildMoov(mdatPayloadStart)
    if (moov.byteLength !== moovMeasure.byteLength) {
      throw new Error('Internal muxer error: moov size changed after stco offset resolution')
    }

    const totalMdatBoxSize = mdatHeaderSize + mdatSize
    const totalSize = ftyp.byteLength + moov.byteLength + totalMdatBoxSize
    if (totalSize > 0xffffffff) {
      throw new RangeError('MP4 exceeds 32-bit size limit (4 GiB)')
    }

    const out = new Uint8Array(totalSize)
    let offset = 0
    out.set(ftyp, offset)
    offset += ftyp.byteLength
    out.set(moov, offset)
    offset += moov.byteLength

    const dv = new DataView(out.buffer)
    dv.setUint32(offset, totalMdatBoxSize >>> 0, false)
    out.set(fourcc('mdat'), offset + 4)
    offset += 8

    for (let i = 0; i < mdatChunks.length; i += 1) {
      out.set(mdatChunks[i], offset)
      offset += mdatChunks[i].byteLength
    }

    return out
  }

  function getStats() {
    return {
      videoSamples: videoSamples.length,
      audioSamples: audioSamples.length,
      mdatBytes: mdatSize,
      hasAvcC: Boolean(avcDescription),
      hasAudioSpecificConfig: Boolean(audioDescription),
    }
  }

  return {
    addVideoChunk,
    addAudioChunk,
    finalize,
    getStats,
  }
}
