import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  VIDEO_AUDIO_SAMPLE_RATE,
  BUILTIN_SFX_NAMES,
  encodeStereoWav,
  synthesizeSizzleFunkPcm,
  synthesizeSfxPcm,
  planAutoSfxEvents,
  renderFoleyBedWav,
} from '../src/video-sfx.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SFX_SOURCE_PATH = path.resolve(__dirname, '../src/video-sfx.js')

function computeRms(samples, start = 0, end = samples.length) {
  const s0 = Math.max(0, start)
  const s1 = Math.min(samples.length, end)
  if (s1 <= s0) return 0
  let sumSq = 0
  for (let i = s0; i < s1; i++) {
    sumSq += samples[i] * samples[i]
  }
  return Math.sqrt(sumSq / (s1 - s0))
}

function computePeak(samples) {
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]
    assert.ok(Number.isFinite(v), `non-finite sample at index ${i}: ${v}`)
    const a = Math.abs(v)
    if (a > peak) peak = a
  }
  return peak
}

function decodeStereoWavPcm(wavBytes) {
  assert.ok(wavBytes instanceof Uint8Array, 'wavBytes must be Uint8Array')
  assert.ok(wavBytes.byteLength >= 44, 'WAV must be at least 44 bytes')
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength)
  const ascii = (offset, len) => String.fromCharCode(...wavBytes.subarray(offset, offset + len))

  const riff = ascii(0, 4)
  const riffSize = view.getUint32(4, true)
  const wave = ascii(8, 4)
  const fmt = ascii(12, 4)
  const fmtSize = view.getUint32(16, true)
  const audioFormat = view.getUint16(20, true)
  const numChannels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const byteRate = view.getUint32(28, true)
  const blockAlign = view.getUint16(32, true)
  const bitsPerSample = view.getUint16(34, true)
  const dataTag = ascii(36, 4)
  const dataSize = view.getUint32(40, true)

  const sampleCount = dataSize / 4
  const left = new Float32Array(sampleCount)
  const right = new Float32Array(sampleCount)
  for (let i = 0; i < sampleCount; i++) {
    left[i] = view.getInt16(44 + i * 4, true) / 32768
    right[i] = view.getInt16(44 + i * 4 + 2, true) / 32768
  }

  return {
    riff,
    riffSize,
    wave,
    fmt,
    fmtSize,
    audioFormat,
    numChannels,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    dataTag,
    dataSize,
    sampleCount,
    left,
    right,
  }
}

test('src/video-sfx.js is pure ESM with zero node:* imports and zero Math.random()', () => {
  const source = fs.readFileSync(SFX_SOURCE_PATH, 'utf8')
  assert.equal(/\bfrom\s+['"]node:/.test(source), false, 'must not import node:* modules')
  assert.equal(/\bimport\s+/.test(source), false, 'must have zero external imports')
  assert.equal(/Math\.random\b/.test(source), false, 'must not call Math.random()')
  assert.equal(VIDEO_AUDIO_SAMPLE_RATE, 48000)
  assert.equal(BUILTIN_SFX_NAMES.length, 14)
})

test('every built-in SFX synthesizes cleanly, stays <= 0.98 peak, and is 100% deterministic', () => {
  const expectedDurations = {
    power_on: 0.55,
    intro_ding: 0.85,
    mouse_click: 0.12,
    shutter_click: 0.12,
    wood_thud: 0.18,
    tick_pop: 0.09,
    soft_pop: 0.09,
    paper_slide: 0.24,
    paper_turn: 0.24,
    check_ok: 0.38,
    warm_chime: 0.38,
    sub_drop: 0.65,
    slash: 0.16,
    outro_shimmer: 1.2,
  }

  for (const name of BUILTIN_SFX_NAMES) {
    const a = synthesizeSfxPcm(name)
    const b = synthesizeSfxPcm(name)

    assert.equal(a.sampleRate, VIDEO_AUDIO_SAMPLE_RATE)
    assert.ok(a.left instanceof Float32Array)
    assert.ok(a.right instanceof Float32Array)
    assert.equal(a.left.length, a.right.length)
    assert.equal(a.left.length, Math.round(expectedDurations[name] * VIDEO_AUDIO_SAMPLE_RATE), `${name} sample count`)
    assert.ok(Math.abs(a.durationSec - expectedDurations[name]) < 1e-6, `${name} durationSec`)

    const peakL = computePeak(a.left)
    const peakR = computePeak(a.right)
    assert.ok(peakL <= 0.98 && peakR <= 0.98, `${name} peak must be <= 0.98 (got L=${peakL}, R=${peakR})`)

    const rmsL = computeRms(a.left)
    const rmsR = computeRms(a.right)
    assert.ok(rmsL > 1e-3 && rmsR > 1e-3, `${name} must have non-zero RMS energy (got L=${rmsL}, R=${rmsR})`)

    // Byte-for-byte determinism across repeated calls
    const wavA = encodeStereoWav(a.left, a.right, a.sampleRate)
    const wavB = encodeStereoWav(b.left, b.right, b.sampleRate)
    assert.deepEqual(wavA, wavB, `${name} WAV bytes must be 100% deterministic`)
  }

  // Stereo sweep check for paper_slide & paper_turn
  for (const sweepName of ['paper_slide', 'paper_turn']) {
    const { left, right } = synthesizeSfxPcm(sweepName)
    let diffEnergy = 0
    for (let i = 0; i < left.length; i++) {
      const d = left[i] - right[i]
      diffEnergy += d * d
    }
    assert.ok(Math.sqrt(diffEnergy / left.length) > 1e-3, `${sweepName} should have audible stereo sweep separation`)
  }

  assert.throws(
    () => synthesizeSfxPcm('nonexistent_sfx'),
    /Unknown SFX name/,
  )
})

test('synthesizeSizzleFunkPcm(3.6) produces exact sample count, stereo groove, headroom, and clean tail fade-out', () => {
  const dur = 3.6
  const track = synthesizeSizzleFunkPcm(dur)
  const expectedSamples = Math.round(dur * VIDEO_AUDIO_SAMPLE_RATE)

  assert.equal(track.sampleRate, VIDEO_AUDIO_SAMPLE_RATE)
  assert.equal(track.left.length, expectedSamples)
  assert.equal(track.right.length, expectedSamples)
  assert.ok(Math.abs(track.durationSec - dur) < 1e-6)

  const peakL = computePeak(track.left)
  const peakR = computePeak(track.right)
  assert.ok(peakL <= 0.98 && peakR <= 0.98, `sizzle peak must be <= 0.98 (L=${peakL}, R=${peakR})`)

  // Stereo separation check
  let diffSq = 0
  for (let i = 0; i < expectedSamples; i++) {
    const d = track.left[i] - track.right[i]
    diffSq += d * d
  }
  const stereoDiffRms = Math.sqrt(diffSq / expectedSamples)
  assert.ok(stereoDiffRms > 0.005, `expected non-trivial stereo separation, got ${stereoDiffRms}`)

  // Groove energy in middle vs clean tail fade-out in last 10ms
  const midStart = Math.floor(1.0 * VIDEO_AUDIO_SAMPLE_RATE)
  const midEnd = Math.floor(2.6 * VIDEO_AUDIO_SAMPLE_RATE)
  const last10ms = Math.floor(0.01 * VIDEO_AUDIO_SAMPLE_RATE)

  const midRmsL = computeRms(track.left, midStart, midEnd)
  const midRmsR = computeRms(track.right, midStart, midEnd)
  const tailRmsL = computeRms(track.left, expectedSamples - last10ms, expectedSamples)
  const tailRmsR = computeRms(track.right, expectedSamples - last10ms, expectedSamples)

  assert.ok(midRmsL > 0.05 && midRmsR > 0.05, `middle groove RMS should be strong (L=${midRmsL}, R=${midRmsR})`)
  assert.ok(
    tailRmsL < midRmsL * 0.05 && tailRmsR < midRmsR * 0.05,
    `last 10ms RMS must be < 5% of middle RMS (tail L=${tailRmsL}, mid L=${midRmsL})`,
  )

  // Determinism check
  const track2 = synthesizeSizzleFunkPcm(dur)
  assert.deepEqual(
    encodeStereoWav(track.left, track.right),
    encodeStereoWav(track2.left, track2.right),
  )
})

test('planAutoSfxEvents choreographs all 8 templates and supports explicit cue overrides', () => {
  const scenes = [
    {
      id: 's01',
      templateId: 'hook-hero',
      role: 'hook',
      computedStartSec: 0,
      computedEndSec: 4.0,
      localDuration: 4.0,
      lines: [{ startLocalSec: 0.1, durationSec: 3.5 }],
    },
    {
      id: 's02',
      templateId: 'broll-sizzle',
      role: 'sizzle',
      computedStartSec: 4.0,
      computedEndSec: 7.6,
      localDuration: 3.6,
      lines: [],
    },
    {
      id: 's03',
      templateId: 'divider-beat',
      role: 'divider',
      computedStartSec: 7.6,
      computedEndSec: 9.0,
      localDuration: 1.4,
      lines: [],
    },
    {
      id: 's04',
      templateId: 'code2video-3d',
      role: 'explain',
      computedStartSec: 9.0,
      computedEndSec: 15.0,
      localDuration: 6.0,
      lines: [{ startLocalSec: 0.0, durationSec: 5.5 }],
    },
    {
      id: 's05',
      templateId: 'terminal-broll',
      role: 'demo',
      computedStartSec: 15.0,
      computedEndSec: 20.0,
      localDuration: 5.0,
      lines: [{ startLocalSec: 0.0, durationSec: 4.5 }],
    },
    {
      id: 's06',
      templateId: 'compare-split',
      role: 'compare',
      computedStartSec: 20.0,
      computedEndSec: 26.0,
      localDuration: 6.0,
      lines: [{ startLocalSec: 0.0, durationSec: 5.5 }],
    },
    {
      id: 's07',
      templateId: 'media-focus',
      role: 'evidence',
      computedStartSec: 26.0,
      computedEndSec: 32.0,
      localDuration: 6.0,
      lines: [
        { startLocalSec: 0.1, durationSec: 2.4 },
        { startLocalSec: 2.7, durationSec: 2.8 },
      ],
    },
    {
      id: 's08',
      templateId: 'quote-outro',
      role: 'outro',
      computedStartSec: 32.0,
      computedEndSec: 36.0,
      localDuration: 4.0,
      lines: [{ startLocalSec: 0.1, durationSec: 3.2 }],
    },
  ]

  const plan = planAutoSfxEvents(scenes)

  // Sizzle window recorded for broll-sizzle
  assert.equal(plan.sizzleWindows.length, 1)
  assert.deepEqual(plan.sizzleWindows[0], {
    sceneId: 's02',
    startSec: 4.0,
    endSec: 7.6,
    gain: 1.0,
  })

  // Events must be sorted by timeSec
  for (let i = 1; i < plan.sfxEvents.length; i++) {
    assert.ok(plan.sfxEvents[i].timeSec >= plan.sfxEvents[i - 1].timeSec)
  }

  const byScene = id => plan.sfxEvents.filter(e => e.sceneId === id)

  assert.deepEqual(byScene('s01'), [
    { name: 'power_on', timeSec: 0.04, gain: 0.55, sceneId: 's01' },
    { name: 'wood_thud', timeSec: 1.8, gain: 0.58, sceneId: 's01' },
  ])
  assert.deepEqual(byScene('s02'), [
    { name: 'intro_ding', timeSec: 7.56, gain: 0.72, sceneId: 's02' },
  ])
  assert.deepEqual(byScene('s03'), [
    { name: 'sub_drop', timeSec: 7.62, gain: 0.52, sceneId: 's03' },
  ])
  assert.deepEqual(byScene('s04'), [
    { name: 'paper_turn', timeSec: 9.04, gain: 0.45, sceneId: 's04' },
    { name: 'check_ok', timeSec: 12.72, gain: 0.52, sceneId: 's04' },
  ])
  assert.deepEqual(byScene('s05'), [
    { name: 'mouse_click', timeSec: 15.08, gain: 0.48, sceneId: 's05' },
    { name: 'check_ok', timeSec: 18.6, gain: 0.48, sceneId: 's05' },
  ])
  assert.deepEqual(byScene('s06'), [
    { name: 'paper_slide', timeSec: 20.04, gain: 0.46, sceneId: 's06' },
    { name: 'slash', timeSec: 22.76, gain: 0.52, sceneId: 's06' },
  ])
  assert.deepEqual(byScene('s07'), [
    { name: 'shutter_click', timeSec: 26.06, gain: 0.46, sceneId: 's07' },
    { name: 'tick_pop', timeSec: 28.7, gain: 0.42, sceneId: 's07' },
  ])
  assert.deepEqual(byScene('s08'), [
    { name: 'outro_shimmer', timeSec: 32.06, gain: 0.58, sceneId: 's08' },
  ])

  // Explicit cue overrides (filters unknown names, resolves scene+line+offset and direct time)
  const explicit = planAutoSfxEvents(scenes, [
    { name: 'unknown_fx', time: 1.0, gain: 0.9 },
    { name: 'warm_chime', scene: 's07', line: 1, offset: 0.25, gain: 0.61 },
    { name: 'soft_pop', time: 0.5, gain: 0.4 },
  ])

  assert.equal(explicit.sizzleWindows.length, 1)
  assert.deepEqual(explicit.sfxEvents, [
    { name: 'soft_pop', timeSec: 0.5, gain: 0.4, sceneId: null },
    { name: 'warm_chime', timeSec: 28.95, gain: 0.61, sceneId: 's07' },
  ])
})

test('renderFoleyBedWav produces valid 48kHz 16-bit stereo WAV with energy on cues and silence in empty stretches', () => {
  const totalDurationSec = 10.0
  const scenes = [
    {
      id: 's01',
      templateId: 'broll-sizzle',
      role: 'sizzle',
      computedStartSec: 1.0,
      computedEndSec: 3.0,
      localDuration: 2.0,
      lines: [],
    },
    {
      id: 's02',
      templateId: 'media-focus',
      role: 'evidence',
      computedStartSec: 3.0,
      computedEndSec: 9.0,
      localDuration: 6.0,
      lines: [{ startLocalSec: 0.0, durationSec: 5.5 }],
    },
    {
      id: 's03',
      templateId: 'quote-outro',
      role: 'outro',
      computedStartSec: 9.0,
      computedEndSec: 10.0,
      localDuration: 1.0,
      lines: [],
    },
  ]

  const res = renderFoleyBedWav({ totalDurationSec, scenes })
  const expectedSamples = Math.round(totalDurationSec * VIDEO_AUDIO_SAMPLE_RATE)

  assert.equal(res.wavBytes.byteLength, 44 + expectedSamples * 4)
  assert.equal(res.durationSec, totalDurationSec)
  assert.equal(res.sizzleWindowCount, 1)
  assert.ok(res.sfxEventCount >= 3)

  const wav = decodeStereoWavPcm(res.wavBytes)
  assert.equal(wav.riff, 'RIFF')
  assert.equal(wav.wave, 'WAVE')
  assert.equal(wav.fmt, 'fmt ')
  assert.equal(wav.fmtSize, 16)
  assert.equal(wav.audioFormat, 1)
  assert.equal(wav.numChannels, 2)
  assert.equal(wav.sampleRate, VIDEO_AUDIO_SAMPLE_RATE)
  assert.equal(wav.byteRate, VIDEO_AUDIO_SAMPLE_RATE * 4)
  assert.equal(wav.blockAlign, 4)
  assert.equal(wav.bitsPerSample, 16)
  assert.equal(wav.dataTag, 'data')
  assert.equal(wav.dataSize, expectedSamples * 4)
  assert.equal(wav.riffSize, 36 + expectedSamples * 4)

  // Non-zero energy during sizzle window (1.2s..2.6s)
  const sizzleRms = computeRms(
    wav.left,
    Math.floor(1.2 * VIDEO_AUDIO_SAMPLE_RATE),
    Math.floor(2.6 * VIDEO_AUDIO_SAMPLE_RATE),
  )
  assert.ok(sizzleRms > 0.02, `sizzle window should have non-zero energy, got ${sizzleRms}`)

  // Non-zero energy during quote-outro shimmer (9.06s..9.8s)
  const outroRms = computeRms(
    wav.left,
    Math.floor(9.06 * VIDEO_AUDIO_SAMPLE_RATE),
    Math.floor(9.8 * VIDEO_AUDIO_SAMPLE_RATE),
  )
  assert.ok(outroRms > 0.001, `outro foley cue should have non-zero energy, got ${outroRms}`)

  // Near-silence during empty middle stretch (5.5s..8.5s — no sizzle and no foley cues)
  const quietRmsL = computeRms(
    wav.left,
    Math.floor(5.5 * VIDEO_AUDIO_SAMPLE_RATE),
    Math.floor(8.5 * VIDEO_AUDIO_SAMPLE_RATE),
  )
  const quietRmsR = computeRms(
    wav.right,
    Math.floor(5.5 * VIDEO_AUDIO_SAMPLE_RATE),
    Math.floor(8.5 * VIDEO_AUDIO_SAMPLE_RATE),
  )
  assert.ok(quietRmsL < 1e-4 && quietRmsR < 1e-4, `empty stretch should be near-silent (L=${quietRmsL}, R=${quietRmsR})`)

  // Full determinism on renderFoleyBedWav
  const res2 = renderFoleyBedWav({ totalDurationSec, scenes })
  assert.deepEqual(res.wavBytes, res2.wavBytes)
})
