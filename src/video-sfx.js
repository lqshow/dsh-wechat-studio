// Pure-JS procedural B-roll audio & tactile UI foley synthesis engine.
// Zero node:* imports, zero DOM dependencies, 100% deterministic seeded DSP.
// Works identically in Node, Desktop renderer, and Chrome MV3 / Web Audio builds.

export const VIDEO_AUDIO_SAMPLE_RATE = 48000

export const BUILTIN_SFX_NAMES = Object.freeze([
  'power_on',
  'intro_ding',
  'mouse_click',
  'shutter_click',
  'wood_thud',
  'tick_pop',
  'soft_pop',
  'paper_slide',
  'paper_turn',
  'check_ok',
  'warm_chime',
  'sub_drop',
  'slash',
  'outro_shimmer',
])

const KNOWN_SFX_SET = new Set(BUILTIN_SFX_NAMES)
const TWO_PI = Math.PI * 2
const HEADROOM_CEILING = 0.96
const WAV_CLIP_LIMIT = 0.98

function roundMs(value) {
  const n = Math.round(Number(value) * 1000) / 1000
  return Object.is(n, -0) ? 0 : n
}

function assertPositiveSampleRate(sampleRate) {
  const sr = Math.round(Number(sampleRate))
  if (!Number.isFinite(sr) || sr < 8000 || sr > 192000) {
    throw new RangeError(`Invalid sampleRate: ${sampleRate} (expected 8000..192000)`)
  }
  return sr
}

function durationToSampleCount(durationSec, sampleRate) {
  const dur = Number(durationSec)
  if (!Number.isFinite(dur) || dur <= 0) return 0
  return Math.max(0, Math.round(dur * sampleRate))
}

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32) & Box-Muller Gaussian Noise
// ---------------------------------------------------------------------------

function mixSeed(baseSeed, label = '') {
  let h = ((Number(baseSeed) >>> 0) ^ 0x811c9dc5) >>> 0
  const str = String(label)
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h || 1
}

function createMulberry32(seed = 2026) {
  let state = (Number(seed) >>> 0) || 1
  return function nextUniform() {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function createGaussianRng(seed = 2026) {
  const nextUniform = createMulberry32(seed)
  let spare = null
  return function nextGaussian() {
    if (spare !== null) {
      const val = spare
      spare = null
      return val
    }
    const u1 = Math.max(1e-12, nextUniform())
    const u2 = nextUniform()
    const mag = Math.sqrt(-2.0 * Math.log(u1))
    const angle = TWO_PI * u2
    spare = mag * Math.sin(angle)
    return mag * Math.cos(angle)
  }
}

function fillGaussianNoise(length, nextGaussian) {
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    out[i] = nextGaussian()
  }
  return out
}

// ---------------------------------------------------------------------------
// Pure-JS RBJ Audio EQ Cookbook 2nd-Order Biquad Bandpass Filter
// ---------------------------------------------------------------------------

function biquadBandpass(input, lowHz, highHz, sampleRate, stages = 2) {
  const n = input.length
  if (n === 0) return new Float32Array(0)

  const nyquist = sampleRate * 0.5
  const lo = Math.max(20, Math.min(Number(lowHz), nyquist * 0.94))
  const hi = Math.max(lo + 20, Math.min(Number(highHz), nyquist * 0.97))
  const f0 = Math.sqrt(lo * hi)
  const bw = Math.max(20, hi - lo)
  const q = Math.max(0.25, f0 / bw)

  const w0 = (TWO_PI * f0) / sampleRate
  const cosW0 = Math.cos(w0)
  const sinW0 = Math.sin(w0)
  const alpha = sinW0 / (2.0 * q)

  // Constant 0 dB peak gain bandpass coefficients
  const a0 = 1.0 + alpha
  const b0 = alpha / a0
  const b2 = -alpha / a0
  const a1 = (-2.0 * cosW0) / a0
  const a2 = (1.0 - alpha) / a0

  let src = input
  for (let s = 0; s < stages; s++) {
    const dst = new Float32Array(n)
    let z1 = 0.0
    let z2 = 0.0
    for (let i = 0; i < n; i++) {
      const x = src[i]
      const y = b0 * x + z1
      z1 = z2 - a1 * y
      z2 = b2 * x - a2 * y
      dst[i] = y
    }
    src = dst
  }
  return src
}

// ---------------------------------------------------------------------------
// Broadcast-Safe Headroom & Envelope Shaping Helpers
// ---------------------------------------------------------------------------

function applyEdgeDeclick(buf, sampleRate, fadeInMs = 1.0, fadeOutMs = 2.5) {
  const n = buf.length
  if (n < 4) return buf

  const inN = Math.min(Math.floor((fadeInMs / 1000) * sampleRate), Math.floor(n / 4))
  if (inN > 1) {
    for (let i = 0; i < inN; i++) {
      buf[i] *= i / inN
    }
  }

  const outN = Math.min(Math.floor((fadeOutMs / 1000) * sampleRate), Math.floor(n / 4))
  if (outN > 1) {
    const denom = outN - 1
    for (let i = 0; i < outN; i++) {
      buf[n - outN + i] *= 1.0 - i / denom
    }
  }
  return buf
}

function softSaturateChannel(buf, ceiling = HEADROOM_CEILING) {
  const n = buf.length
  const invCeil = 1.0 / ceiling
  for (let i = 0; i < n; i++) {
    const v = buf[i]
    if (!Number.isFinite(v)) {
      buf[i] = 0
    } else {
      buf[i] = ceiling * Math.tanh(v * invCeil)
    }
  }
  return buf
}

function ensureChannelHeadroom(buf, ceiling = HEADROOM_CEILING) {
  const n = buf.length
  let peak = 0
  for (let i = 0; i < n; i++) {
    const v = buf[i]
    if (!Number.isFinite(v)) {
      buf[i] = 0
      continue
    }
    const a = Math.abs(v)
    if (a > peak) peak = a
  }
  if (peak > ceiling * 0.92) {
    softSaturateChannel(buf, ceiling)
  }
  return buf
}

function duplicateMonoToStereo(mono) {
  return {
    left: mono,
    right: new Float32Array(mono),
  }
}

// ---------------------------------------------------------------------------
// WAV Encoder (44-byte RIFF/WAVE Header + Interleaved 16-bit Signed PCM)
// ---------------------------------------------------------------------------

export function encodeStereoWav(left, right, sampleRate = VIDEO_AUDIO_SAMPLE_RATE) {
  const sr = assertPositiveSampleRate(sampleRate)
  if (!left || typeof left.length !== 'number') {
    throw new TypeError('encodeStereoWav requires a left channel Float32Array or array-like')
  }
  const rhs = right && typeof right.length === 'number' ? right : left
  const numSamples = Math.max(left.length, rhs.length)
  const numChannels = 2
  const bitsPerSample = 16
  const blockAlign = numChannels * (bitsPerSample / 8)
  const byteRate = sr * blockAlign
  const dataByteLength = numSamples * blockAlign
  const buffer = new ArrayBuffer(44 + dataByteLength)
  const view = new DataView(buffer)

  // RIFF chunk descriptor
  view.setUint8(0, 0x52) // R
  view.setUint8(1, 0x49) // I
  view.setUint8(2, 0x46) // F
  view.setUint8(3, 0x46) // F
  view.setUint32(4, 36 + dataByteLength, true)
  view.setUint8(8, 0x57)  // W
  view.setUint8(9, 0x41)  // A
  view.setUint8(10, 0x56) // V
  view.setUint8(11, 0x45) // E

  // fmt sub-chunk
  view.setUint8(12, 0x66) // f
  view.setUint8(13, 0x6d) // m
  view.setUint8(14, 0x74) // t
  view.setUint8(15, 0x20) // ' '
  view.setUint32(16, 16, true) // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true)  // AudioFormat (1 = PCM)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sr, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitsPerSample, true)

  // data sub-chunk
  view.setUint8(36, 0x64) // d
  view.setUint8(37, 0x61) // a
  view.setUint8(38, 0x74) // t
  view.setUint8(39, 0x61) // a
  view.setUint32(40, dataByteLength, true)

  let offset = 44
  for (let i = 0; i < numSamples; i++) {
    const rawL = i < left.length ? left[i] : 0
    const rawR = i < rhs.length ? rhs[i] : 0
    const clampedL = Number.isFinite(rawL)
      ? Math.max(-WAV_CLIP_LIMIT, Math.min(WAV_CLIP_LIMIT, rawL))
      : 0
    const clampedR = Number.isFinite(rawR)
      ? Math.max(-WAV_CLIP_LIMIT, Math.min(WAV_CLIP_LIMIT, rawR))
      : 0
    view.setInt16(offset, Math.round(clampedL * 32767), true)
    view.setInt16(offset + 2, Math.round(clampedR * 32767), true)
    offset += 4
  }

  return new Uint8Array(buffer)
}

// ---------------------------------------------------------------------------
// 124 BPM Sizzle Funk B-Roll Groove Synthesizer
// ---------------------------------------------------------------------------

const SIZZLE_BASS_PATTERN = Object.freeze([
  [0, 73.42, 0.19],
  [3, 73.42, 0.14],
  [4, 87.31, 0.16],
  [6, 98.0, 0.18],
  [8, 73.42, 0.19],
  [10, 110.0, 0.15],
  [12, 98.0, 0.17],
  [14, 87.31, 0.16],
])

const SIZZLE_KICK_STEPS = new Set([0, 4, 8, 12, 14])
const SIZZLE_SNARE_STEPS = new Set([4, 12])
const SIZZLE_STAB_STEPS = new Set([2, 6, 10, 14, 15])
const SIZZLE_STAB_FREQS = Object.freeze([293.66, 349.23, 440.0, 523.25])

export function synthesizeSizzleFunkPcm(
  durationSec,
  { sampleRate = VIDEO_AUDIO_SAMPLE_RATE, seed = 1214, bpm = 124 } = {},
) {
  const sr = assertPositiveSampleRate(sampleRate)
  const tempo = Number.isFinite(Number(bpm)) && Number(bpm) > 0 ? Number(bpm) : 124
  const nSamples = durationToSampleCount(durationSec, sr)
  const left = new Float32Array(nSamples)
  const right = new Float32Array(nSamples)

  if (nSamples === 0) {
    return { left, right, sampleRate: sr, durationSec: 0 }
  }

  const actualDurationSec = nSamples / sr
  const stepSec = 60.0 / tempo / 4.0
  const nextGaussian = createGaussianRng(seed)

  const activeDur = actualDurationSec > 0.30 ? actualDurationSec - 0.20 : actualDurationSec
  const totalSteps = Math.ceil(Math.max(0.05, activeDur) / stepSec)

  for (let st = 0; st < totalSteps; st++) {
    const p = st % 16
    const i0 = Math.round(st * stepSec * sr)
    if (i0 >= nSamples) break

    // 1. Punchy kick (steps 0, 4, 8, 12, 14)
    if (SIZZLE_KICK_STEPS.has(p)) {
      const kl = Math.min(Math.floor(0.15 * sr), nSamples - i0)
      const vel = p === 14 ? 0.28 : 0.50
      let phase = 0
      for (let k = 0; k < kl; k++) {
        const t = k / sr
        const kf = 152.0 * Math.exp(-t * 42.0) + 46.0
        phase += (TWO_PI * kf) / sr
        const kick = Math.tanh(Math.sin(phase) * 1.6) * Math.exp(-t * 21.0) * vel
        left[i0 + k] += kick
        right[i0 + k] += kick
      }
    }

    // 2. Snare body + bandpass noise snap (steps 4, 12)
    if (SIZZLE_SNARE_STEPS.has(p)) {
      const sl = Math.min(Math.floor(0.16 * sr), nSamples - i0)
      const snapNoise = biquadBandpass(fillGaussianNoise(sl, nextGaussian), 1400, 7200, sr, 2)
      for (let k = 0; k < sl; k++) {
        const t = k / sr
        const body = Math.sin(TWO_PI * (195.0 * Math.exp(-t * 22.0) + 120.0) * t) * Math.exp(-t * 26.0) * 0.28
        const snap = snapNoise[k] * Math.exp(-t * 32.0) * 0.36
        const sn = body + snap
        left[i0 + k] += sn * 0.96
        right[i0 + k] += sn * 1.04
      }
    }

    // 3. Stereo hi-hat (all 16 steps)
    const hl = Math.min(Math.floor(0.05 * sr), nSamples - i0)
    const hatNoise = biquadBandpass(fillGaussianNoise(hl, nextGaussian), 6500, 13000, sr, 2)
    const isEven = p % 2 === 0
    const hatVel = isEven ? 0.14 : 0.07
    const hatL = isEven ? 1.1 : 0.8
    const hatR = isEven ? 0.8 : 1.1
    for (let k = 0; k < hl; k++) {
      const t = k / sr
      const hat = hatNoise[k] * Math.exp(-t * 75.0) * hatVel
      left[i0 + k] += hat * hatL
      right[i0 + k] += hat * hatR
    }

    // 4. D-minor funk bassline with harmonics + tanh warmth
    for (let b = 0; b < SIZZLE_BASS_PATTERN.length; b++) {
      const [bp, bf, durB] = SIZZLE_BASS_PATTERN[b]
      if (p !== bp) continue
      const bl = Math.min(Math.floor(durB * sr), nSamples - i0)
      for (let k = 0; k < bl; k++) {
        const t = k / sr
        const harm =
          Math.sin(TWO_PI * bf * t) +
          0.55 * Math.sin(TWO_PI * 2 * bf * t) * Math.exp(-t * 12.0) +
          0.30 * Math.sin(TWO_PI * 3 * bf * t) * Math.exp(-t * 20.0)
        const bSig = Math.tanh(harm * 1.3) * (1.0 - Math.exp(-t * 160.0)) * Math.exp(-t * 9.5) * 0.28
        left[i0 + k] += bSig
        right[i0 + k] += bSig
      }
    }

    // 5. Rhodes / brass chord stabs with stereo panning
    if (SIZZLE_STAB_STEPS.has(p)) {
      const cl = Math.min(Math.floor(0.11 * sr), nSamples - i0)
      const panL = st % 4 < 2 ? 1.18 : 0.82
      const panR = 2.0 - panL
      for (let k = 0; k < cl; k++) {
        const t = k / sr
        let chord = 0
        for (let fIdx = 0; fIdx < SIZZLE_STAB_FREQS.length; fIdx++) {
          const f = SIZZLE_STAB_FREQS[fIdx]
          chord += Math.sin(TWO_PI * f * t) + 0.30 * Math.sin(TWO_PI * 2 * f * t)
        }
        const cSig = chord * (1.0 - Math.exp(-t * 180.0)) * Math.exp(-t * 26.0) * 0.065
        left[i0 + k] += cSig * panL
        right[i0 + k] += cSig * panR
      }
    }
  }

  // Smooth micro attack de-click (2ms) and clean 160ms tail fade-out
  const fadeInN = Math.min(Math.floor(0.002 * sr), Math.floor(nSamples / 8))
  for (let i = 0; i < fadeInN; i++) {
    const g = i / Math.max(1, fadeInN)
    left[i] *= g
    right[i] *= g
  }

  const stopN = Math.min(Math.floor(0.16 * sr), Math.max(1, Math.floor(nSamples / 4)))
  const stopDenom = Math.max(1, stopN - 1)
  for (let i = 0; i < stopN; i++) {
    const g = 1.0 - i / stopDenom
    const idx = nSamples - stopN + i
    left[idx] *= g
    right[idx] *= g
  }

  ensureChannelHeadroom(left, HEADROOM_CEILING)
  ensureChannelHeadroom(right, HEADROOM_CEILING)

  return {
    left,
    right,
    sampleRate: sr,
    durationSec: actualDurationSec,
  }
}

// ---------------------------------------------------------------------------
// Studio Tactile UI Micro-Foley SFX Synthesizer
// ---------------------------------------------------------------------------

export function synthesizeSfxPcm(
  name,
  { sampleRate = VIDEO_AUDIO_SAMPLE_RATE, seed = 2026 } = {},
) {
  if (typeof name !== 'string' || !KNOWN_SFX_SET.has(name)) {
    throw new Error(
      `Unknown SFX name "${name}". Expected one of: ${BUILTIN_SFX_NAMES.join(', ')}`,
    )
  }

  const sr = assertPositiveSampleRate(sampleRate)
  const nextGaussian = createGaussianRng(mixSeed(seed, name))

  let left
  let right

  switch (name) {
    case 'power_on': {
      const n = durationToSampleCount(0.55, sr)
      const noise = biquadBandpass(fillGaussianNoise(n, nextGaussian), 1800, 6200, sr, 2)
      const mono = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const click = noise[i] * Math.exp(-t * 140.0) * 0.45
        const hum =
          (Math.sin(TWO_PI * 220.0 * t) + 0.30 * Math.sin(TWO_PI * 330.0 * t)) *
          (1.0 - Math.exp(-t * 25.0)) *
          Math.exp(-t * 5.2) *
          0.22
        mono[i] = click + hum
      }
      applyEdgeDeclick(mono, sr, 0.8, 3.0)
      ;({ left, right } = duplicateMonoToStereo(mono))
      break
    }

    case 'intro_ding': {
      const n = durationToSampleCount(0.85, sr)
      left = new Float32Array(n)
      right = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const ding =
          (0.55 * Math.sin(TWO_PI * 1318.51 * t) * Math.exp(-t * 5.2) +
            0.30 * Math.sin(TWO_PI * 2637.02 * t) * Math.exp(-t * 9.5) +
            0.20 * Math.sin(TWO_PI * 1975.53 * t) * Math.exp(-t * 6.8)) *
          (1.0 - Math.exp(-t * 240.0)) *
          0.42
        left[i] = ding
        right[i] = ding * 0.97
      }
      applyEdgeDeclick(left, sr, 0.5, 4.0)
      applyEdgeDeclick(right, sr, 0.5, 4.0)
      break
    }

    case 'mouse_click': {
      const n = durationToSampleCount(0.12, sr)
      const n1 = biquadBandpass(fillGaussianNoise(n, nextGaussian), 2000, 7500, sr, 2)
      const n2 = biquadBandpass(fillGaussianNoise(n, nextGaussian), 2400, 8200, sr, 2)
      const mono = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const c1 = n1[i] * Math.exp(-t * 170.0) * 0.52
        const c2 = t >= 0.035 ? n2[i] * Math.exp(-(t - 0.035) * 200.0) * 0.36 : 0
        mono[i] = c1 + c2
      }
      applyEdgeDeclick(mono, sr, 0.4, 2.0)
      ;({ left, right } = duplicateMonoToStereo(mono))
      break
    }

    case 'shutter_click': {
      const n = durationToSampleCount(0.12, sr)
      const n1 = biquadBandpass(fillGaussianNoise(n, nextGaussian), 2000, 7500, sr, 2)
      const mono = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const c1 = n1[i] * Math.exp(-t * 170.0) * 0.52 * 0.85
        let latch = 0
        if (t >= 0.035) {
          const t2 = t - 0.035
          latch = Math.sin(TWO_PI * 1080.0 * t2) * (1.0 - Math.exp(-t2 * 600.0)) * Math.exp(-t2 * 54.0) * 0.18
        }
        mono[i] = c1 + latch
      }
      applyEdgeDeclick(mono, sr, 0.4, 2.0)
      ;({ left, right } = duplicateMonoToStereo(mono))
      break
    }

    case 'wood_thud': {
      const n = durationToSampleCount(0.18, sr)
      const knockNoise = biquadBandpass(fillGaussianNoise(n, nextGaussian), 700, 2600, sr, 2)
      const mono = new Float32Array(n)
      let phase = 0
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const freq = 165.0 * Math.exp(-t * 34.0) + 68.0
        phase += (TWO_PI * freq) / sr
        const body = Math.sin(phase) * (1.0 - Math.exp(-t * 450.0)) * Math.exp(-t * 24.0) * 0.60
        const knock = knockNoise[i] * Math.exp(-t * 85.0) * 0.24
        mono[i] = body + knock
      }
      applyEdgeDeclick(mono, sr, 0.5, 2.5)
      ;({ left, right } = duplicateMonoToStereo(mono))
      break
    }

    case 'tick_pop':
    case 'soft_pop': {
      const n = durationToSampleCount(0.09, sr)
      const scale = name === 'soft_pop' ? 0.86 : 1.0
      const mono = new Float32Array(n)
      let phase = 0
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const freq = 500.0 + 400.0 * (1.0 - Math.exp(-t * 55.0))
        phase += (TWO_PI * freq) / sr
        mono[i] = Math.sin(phase) * (1.0 - Math.exp(-t * 600.0)) * Math.exp(-t * 38.0) * 0.32 * scale
      }
      applyEdgeDeclick(mono, sr, 0.4, 2.0)
      ;({ left, right } = duplicateMonoToStereo(mono))
      break
    }

    case 'paper_slide':
    case 'paper_turn': {
      const dur = 0.24
      const n = durationToSampleCount(dur, sr)
      const bp = biquadBandpass(fillGaussianNoise(n, nextGaussian), 550, 3300, sr, 2)
      left = new Float32Array(n)
      right = new Float32Array(n)
      const denom = Math.max(1, n - 1)
      const reverseSweep = name === 'paper_turn'
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const arch = Math.pow(Math.max(0, Math.sin((Math.PI * t) / dur)), 1.8)
        const sw = bp[i] * arch * Math.exp(-t * 2.5) * 0.25
        const u = i / denom
        const panA = 1.05 - (1.05 - 0.72) * u
        const panB = 0.72 + (1.05 - 0.72) * u
        left[i] = sw * (reverseSweep ? panB : panA)
        right[i] = sw * (reverseSweep ? panA : panB)
      }
      applyEdgeDeclick(left, sr, 1.0, 3.0)
      applyEdgeDeclick(right, sr, 1.0, 3.0)
      break
    }

    case 'check_ok':
    case 'warm_chime': {
      const n = durationToSampleCount(0.38, sr)
      const scale = name === 'warm_chime' ? 0.90 : 1.0
      const mono = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const note1 = Math.sin(TWO_PI * 783.99 * t) * (1.0 - Math.exp(-t * 400.0)) * Math.exp(-t * 13.0)
        let note2 = 0
        if (t >= 0.08) {
          const t2 = t - 0.08
          note2 = Math.sin(TWO_PI * 1046.5 * t2) * (1.0 - Math.exp(-t2 * 400.0)) * Math.exp(-t2 * 10.5)
        }
        mono[i] = (note1 + note2) * 0.28 * scale
      }
      applyEdgeDeclick(mono, sr, 0.5, 3.5)
      ;({ left, right } = duplicateMonoToStereo(mono))
      break
    }

    case 'sub_drop': {
      const n = durationToSampleCount(0.65, sr)
      const mono = new Float32Array(n)
      let phase = 0
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const freq = 90.0 * Math.exp(-t * 4.8) + 35.0
        phase += (TWO_PI * freq) / sr
        mono[i] = Math.sin(phase) * (1.0 - Math.exp(-t * 45.0)) * Math.exp(-t * 4.2) * 0.38
      }
      applyEdgeDeclick(mono, sr, 1.0, 5.0)
      ;({ left, right } = duplicateMonoToStereo(mono))
      break
    }

    case 'slash': {
      const n = durationToSampleCount(0.16, sr)
      const bp = biquadBandpass(fillGaussianNoise(n, nextGaussian), 1200, 5800, sr, 2)
      const mono = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const t = i / sr
        mono[i] = bp[i] * (1.0 - Math.exp(-t * 140.0)) * Math.exp(-t * 20.0) * 0.32
      }
      applyEdgeDeclick(mono, sr, 0.5, 2.5)
      ;({ left, right } = duplicateMonoToStereo(mono))
      break
    }

    case 'outro_shimmer': {
      const n = durationToSampleCount(1.2, sr)
      const freqs = [293.66, 440.0, 554.37, 659.25]
      const pans = [0.44, 0.48, 0.52, 0.56]
      left = new Float32Array(n)
      right = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const t = i / sr
        const env = (1.0 - Math.exp(-t * 20.0)) * Math.exp(-t * 2.5) * 0.08
        let sumL = 0
        let sumR = 0
        for (let k = 0; k < freqs.length; k++) {
          const s = Math.sin(TWO_PI * freqs[k] * t)
          sumL += s * (2.0 * (1.0 - pans[k]))
          sumR += s * (2.0 * pans[k])
        }
        left[i] = sumL * env
        right[i] = sumR * env
      }
      applyEdgeDeclick(left, sr, 2.0, 8.0)
      applyEdgeDeclick(right, sr, 2.0, 8.0)
      break
    }
  }

  ensureChannelHeadroom(left, HEADROOM_CEILING)
  ensureChannelHeadroom(right, HEADROOM_CEILING)

  return {
    left,
    right,
    sampleRate: sr,
    durationSec: left.length / sr,
  }
}

// ---------------------------------------------------------------------------
// Auto Foley & Sizzle Beat Choreography Planner
// ---------------------------------------------------------------------------

function firstFiniteNumber(...candidates) {
  for (let i = 0; i < candidates.length; i++) {
    const val = candidates[i]
    if (val === null || val === undefined || val === '') continue
    const num = Number(val)
    if (Number.isFinite(num)) return num
  }
  return null
}

function normalizeSceneTimings(scenes) {
  const list = Array.isArray(scenes) ? scenes : []
  const normalized = []
  let cursor = 0

  for (let idx = 0; idx < list.length; idx++) {
    const sc = list[idx] && typeof list[idx] === 'object' ? list[idx] : {}
    const id = typeof sc.id === 'string' && sc.id.trim() ? sc.id.trim() : `scene_${idx}`
    const explicitStart = firstFiniteNumber(sc.computedStartSec, sc.start)
    const startSec = Math.max(0, explicitStart !== null ? explicitStart : cursor)
    const explicitEnd = firstFiniteNumber(sc.computedEndSec, sc.end)
    const explicitDur = firstFiniteNumber(sc.localDuration, sc.duration)

    let durSec
    if (explicitDur !== null && explicitDur >= 0) {
      durSec = explicitDur
    } else if (explicitEnd !== null && explicitEnd >= startSec) {
      durSec = explicitEnd - startSec
    } else {
      durSec = 0
    }

    const endSec = explicitEnd !== null && explicitEnd >= startSec
      ? explicitEnd
      : startSec + durSec
    if (durSec <= 0 && endSec > startSec) {
      durSec = endSec - startSec
    }

    cursor = Math.max(cursor, endSec)

    const lines = Array.isArray(sc.lines) ? sc.lines : []
    normalized.push({
      raw: sc,
      id,
      index: idx,
      templateId: typeof sc.templateId === 'string' ? sc.templateId.trim() : '',
      role: typeof sc.role === 'string' ? sc.role.trim() : '',
      type: typeof sc.type === 'string' ? sc.type.trim() : '',
      startSec,
      endSec,
      durSec,
      lines,
    })
  }

  return normalized
}

function resolveLineStartSec(sceneInfo, lineIdx) {
  const lines = sceneInfo.lines
  if (!Array.isArray(lines) || lineIdx < 0 || lineIdx >= lines.length) {
    return sceneInfo.startSec
  }
  const ln = lines[lineIdx]
  if (!ln || typeof ln !== 'object') return sceneInfo.startSec

  const globalStart = firstFiniteNumber(ln.computedStartSec, ln.start)
  if (globalStart !== null) return Math.max(0, globalStart)

  const localStart = firstFiniteNumber(ln.startLocalSec)
  if (localStart !== null) return Math.max(0, sceneInfo.startSec + localStart)

  // Estimate from previous line durations if startLocalSec wasn't precomputed
  let offset = 0
  for (let i = 0; i < lineIdx; i++) {
    const prev = lines[i]
    offset += Math.max(0, firstFiniteNumber(prev?.pauseBeforeSec, 0))
    offset += Math.max(0, firstFiniteNumber(prev?.durationSec, 0))
  }
  offset += Math.max(0, firstFiniteNumber(ln.pauseBeforeSec, 0))
  return Math.max(0, sceneInfo.startSec + offset)
}

function isSizzleScene(sc) {
  return sc.templateId === 'broll-sizzle' || sc.role === 'sizzle' || sc.type === 'sizzle'
}

export function planAutoSfxEvents(scenes = [], explicitCues = []) {
  const normalizedScenes = normalizeSceneTimings(scenes)
  const sceneMap = new Map()
  const sizzleWindows = []

  for (const sc of normalizedScenes) {
    sceneMap.set(sc.id, sc)
    if (isSizzleScene(sc) && sc.endSec > sc.startSec) {
      sizzleWindows.push({
        sceneId: sc.id,
        startSec: roundMs(sc.startSec),
        endSec: roundMs(sc.endSec),
        gain: 1.0,
      })
    }
  }

  sizzleWindows.sort((a, b) => a.startSec - b.startSec)

  const hasExplicit = Array.isArray(explicitCues) && explicitCues.length > 0
  const sfxEvents = []

  if (hasExplicit) {
    for (const cue of explicitCues) {
      if (!cue || typeof cue !== 'object') continue
      const name = typeof cue.name === 'string' ? cue.name.trim() : ''
      if (!KNOWN_SFX_SET.has(name)) continue

      const directTime = firstFiniteNumber(cue.timeSec, cue.time)
      const sceneKey = typeof cue.sceneId === 'string' && cue.sceneId.trim()
        ? cue.sceneId.trim()
        : (typeof cue.scene === 'string' && cue.scene.trim() ? cue.scene.trim() : null)

      let timeSec = null
      let resolvedSceneId = sceneKey

      if (directTime !== null) {
        timeSec = Math.max(0, directTime)
      } else if (sceneKey && sceneMap.has(sceneKey)) {
        const sc = sceneMap.get(sceneKey)
        const lineIdx = firstFiniteNumber(cue.line)
        const baseT = lineIdx !== null && sc.lines.length > 0
          ? resolveLineStartSec(sc, Math.floor(lineIdx))
          : sc.startSec
        const offset = firstFiniteNumber(cue.offset, 0) ?? 0
        timeSec = Math.max(0, baseT + offset)
      } else {
        continue
      }

      const rawGain = firstFiniteNumber(cue.gain, 0.55)
      sfxEvents.push({
        name,
        timeSec: roundMs(timeSec),
        gain: Math.max(0, rawGain ?? 0.55),
        sceneId: resolvedSceneId,
      })
    }

    sfxEvents.sort((a, b) => a.timeSec - b.timeSec)
    return { sizzleWindows, sfxEvents }
  }

  // Automatic template-aware foley choreography
  for (const sc of normalizedScenes) {
    const { id: sceneId, index, templateId, role, type, startSec, endSec, durSec, lines } = sc

    if (index === 0 || templateId === 'hook-hero') {
      sfxEvents.push({
        name: 'power_on',
        timeSec: roundMs(startSec + 0.04),
        gain: 0.55,
        sceneId,
      })
      if (templateId === 'hook-hero') {
        sfxEvents.push({
          name: 'wood_thud',
          timeSec: roundMs(startSec + Math.min(1.8, durSec * 0.45)),
          gain: 0.58,
          sceneId,
        })
        continue
      }
    }

    if (isSizzleScene(sc)) {
      sfxEvents.push({
        name: 'intro_ding',
        timeSec: roundMs(Math.max(0, endSec - 0.04)),
        gain: 0.72,
        sceneId,
      })
    } else if (templateId === 'divider-beat' || role === 'divider' || type === 'divider') {
      sfxEvents.push({
        name: 'sub_drop',
        timeSec: roundMs(startSec + 0.02),
        gain: 0.52,
        sceneId,
      })
    } else if (templateId === 'code2video-3d') {
      sfxEvents.push({
        name: 'paper_turn',
        timeSec: roundMs(startSec + 0.04),
        gain: 0.45,
        sceneId,
      })
      sfxEvents.push({
        name: 'check_ok',
        timeSec: roundMs(startSec + durSec * 0.62),
        gain: 0.52,
        sceneId,
      })
    } else if (templateId === 'terminal-broll') {
      sfxEvents.push({
        name: 'mouse_click',
        timeSec: roundMs(startSec + 0.08),
        gain: 0.48,
        sceneId,
      })
      sfxEvents.push({
        name: 'check_ok',
        timeSec: roundMs(startSec + durSec * 0.72),
        gain: 0.48,
        sceneId,
      })
    } else if (templateId === 'compare-split') {
      sfxEvents.push({
        name: 'paper_slide',
        timeSec: roundMs(startSec + 0.04),
        gain: 0.46,
        sceneId,
      })
      sfxEvents.push({
        name: 'slash',
        timeSec: roundMs(startSec + durSec * 0.46),
        gain: 0.52,
        sceneId,
      })
    } else if (templateId === 'media-focus') {
      sfxEvents.push({
        name: 'shutter_click',
        timeSec: roundMs(startSec + 0.06),
        gain: 0.46,
        sceneId,
      })
      if (lines.length >= 2) {
        sfxEvents.push({
          name: 'tick_pop',
          timeSec: roundMs(resolveLineStartSec(sc, 1)),
          gain: 0.42,
          sceneId,
        })
      }
    } else if (templateId === 'quote-outro' || role === 'outro' || type === 'outro') {
      sfxEvents.push({
        name: 'outro_shimmer',
        timeSec: roundMs(startSec + 0.06),
        gain: 0.58,
        sceneId,
      })
    } else if (index > 0) {
      sfxEvents.push({
        name: 'paper_turn',
        timeSec: roundMs(startSec + 0.04),
        gain: 0.44,
        sceneId,
      })
    }
  }

  sfxEvents.sort((a, b) => a.timeSec - b.timeSec)
  return { sizzleWindows, sfxEvents }
}

// ---------------------------------------------------------------------------
// Full Foley + Sizzle Bed Renderer
// ---------------------------------------------------------------------------

function mixStereoInto(dstL, dstR, srcL, srcR, startSample, gain) {
  if (!Number.isFinite(gain) || gain === 0) return
  const total = dstL.length
  const i0 = Math.max(0, startSample)
  if (i0 >= total) return
  const srcLen = Math.min(srcL.length, srcR.length)
  const count = Math.min(srcLen, total - i0)
  for (let i = 0; i < count; i++) {
    dstL[i0 + i] += srcL[i] * gain
    dstR[i0 + i] += srcR[i] * gain
  }
}

export function renderFoleyBedWav({
  totalDurationSec,
  scenes = [],
  explicitCues = [],
  sizzleGain = 0.42,
  foleyGainScale = 0.24,
  sampleRate = VIDEO_AUDIO_SAMPLE_RATE,
} = {}) {
  const sr = assertPositiveSampleRate(sampleRate)
  const plan = planAutoSfxEvents(scenes, explicitCues)

  let resolvedDur = firstFiniteNumber(totalDurationSec)
  if (resolvedDur === null || resolvedDur < 0) {
    const normalized = normalizeSceneTimings(scenes)
    resolvedDur = normalized.reduce((maxEnd, sc) => Math.max(maxEnd, sc.endSec), 0)
    for (const win of plan.sizzleWindows) {
      resolvedDur = Math.max(resolvedDur, win.endSec)
    }
  }

  const totalSamples = durationToSampleCount(resolvedDur, sr)
  const left = new Float32Array(totalSamples)
  const right = new Float32Array(totalSamples)

  // 1. Mix sizzle funk windows
  const baseSizzleGain = Number.isFinite(Number(sizzleGain)) ? Math.max(0, Number(sizzleGain)) : 0.42
  for (let idx = 0; idx < plan.sizzleWindows.length; idx++) {
    const win = plan.sizzleWindows[idx]
    const winDur = Math.max(0, win.endSec - win.startSec)
    if (winDur <= 0) continue
    const track = synthesizeSizzleFunkPcm(winDur, { sampleRate: sr, seed: 1214 + idx })
    const gain = baseSizzleGain * (Number.isFinite(win.gain) ? win.gain : 1.0)
    mixStereoInto(left, right, track.left, track.right, Math.round(win.startSec * sr), gain)
  }

  // 2. Mix UI foley events (cached per SFX name within one render pass)
  const baseFoleyScale = Number.isFinite(Number(foleyGainScale)) ? Math.max(0, Number(foleyGainScale)) : 0.24
  const sfxCache = new Map()
  for (const ev of plan.sfxEvents) {
    let sfx = sfxCache.get(ev.name)
    if (!sfx) {
      sfx = synthesizeSfxPcm(ev.name, { sampleRate: sr })
      sfxCache.set(ev.name, sfx)
    }
    const gain = (Number.isFinite(ev.gain) ? ev.gain : 0.55) * baseFoleyScale
    mixStereoInto(left, right, sfx.left, sfx.right, Math.round(ev.timeSec * sr), gain)
  }

  // 3. Gentle broadcast-safe soft saturation
  softSaturateChannel(left, HEADROOM_CEILING)
  softSaturateChannel(right, HEADROOM_CEILING)

  const wavBytes = encodeStereoWav(left, right, sr)

  return {
    wavBytes,
    durationSec: totalSamples / sr,
    sizzleWindowCount: plan.sizzleWindows.length,
    sfxEventCount: plan.sfxEvents.length,
    events: plan,
  }
}
