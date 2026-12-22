import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { EventEmitter } from 'node:events'
import {
  PHASE0_THRESHOLDS,
  parsePsTreeOutput,
  evaluateThresholds,
  killProcessTree,
} from '../scripts/video-phase0/env-preflight.mjs'
import {
  createPhase0Fixture,
  computeGlobalSyncMarkersSec,
  generateSyncBeepWav,
  detectAudioMarkersSec,
} from '../scripts/video-phase0/fixture.mjs'
import {
  computeSceneCleanKey,
  computeGlobalCompositeKey,
  planInvalidation,
} from '../scripts/video-phase0/cache-key.mjs'

test('PHASE0_THRESHOLDS is frozen with exact Phase 0 limits', () => {
  assert.equal(Object.isFrozen(PHASE0_THRESHOLDS), true)
  assert.deepEqual(PHASE0_THRESHOLDS, {
    browserTreePeakRssMb10s: 1500,
    browserTreePeakRssMb90s: 2500,
    ffmpegPeakRssMb10s: 512,
    ffmpegPeakRssMb90s: 768,
    webcodecsMaxQueueBacklog: 16,
    consecutive5xHeapDeltaMb: 64,
    consecutive5xBrowserRssDeltaMb: 250,
    avSyncMaxErrorFrames: 1,
  })
})

test('parsePsTreeOutput sums root PID and all recursive descendant RSS in MB', () => {
  const ps = [
    '  100     1  102400',
    '  101   100  204800',
    '  102   101   51200',
    '  200     1  999999',
  ].join('\n')
  const res = parsePsTreeOutput(ps, 100)
  assert.deepEqual(res.pids.sort((a, b) => a - b), [100, 101, 102])
  assert.equal(res.totalRssMb, 350) // (100 + 200 + 50) MB
})

test('parsePsTreeOutput handles missing root, blank lines, and cycles safely', () => {
  const missing = parsePsTreeOutput('  200 1 1024\n\n  bad line', 999)
  assert.deepEqual(missing, { pids: [], totalRssMb: 0 })

  const cyclic = parsePsTreeOutput([
    '  10 11 1024',
    '  11 10 2048',
    '  12 11 1024',
  ].join('\n'), 10)
  assert.deepEqual(cyclic.pids.sort((a, b) => a - b), [10, 11, 12])
  assert.equal(cyclic.totalRssMb, 4)

  assert.deepEqual(parsePsTreeOutput('100 1 1024', 0), { pids: [], totalRssMb: 0 })
  assert.deepEqual(parsePsTreeOutput('100 1 1024', Number.NaN), { pids: [], totalRssMb: 0 })
})

test('evaluateThresholds marks null/skipped values as SKIPPED and violations as FAIL', () => {
  const rows = evaluateThresholds({
    browserTreePeakRssMb10s: 900,
    ffmpegPeakRssMb10s: 600,
    webcodecsMaxQueueBacklog: null,
  }, PHASE0_THRESHOLDS)
  const byMetric = Object.fromEntries(rows.map(r => [r.metric, r.status]))
  assert.equal(byMetric.browserTreePeakRssMb10s, 'PASS')
  assert.equal(byMetric.ffmpegPeakRssMb10s, 'FAIL')
  assert.equal(byMetric.webcodecsMaxQueueBacklog, 'SKIPPED')
})

test('evaluateThresholds treats exact limit as PASS and missing/non-finite as SKIPPED', () => {
  const rows = evaluateThresholds({
    browserTreePeakRssMb10s: 1500,
    ffmpegPeakRssMb90s: 768.01,
    avSyncMaxErrorFrames: Number.NaN,
    consecutive5xHeapDeltaMb: undefined,
  })
  const byMetric = Object.fromEntries(rows.map(r => [r.metric, r]))
  assert.deepEqual(byMetric.browserTreePeakRssMb10s, {
    metric: 'browserTreePeakRssMb10s',
    value: 1500,
    limit: 1500,
    status: 'PASS',
  })
  assert.equal(byMetric.ffmpegPeakRssMb90s.status, 'FAIL')
  assert.equal(byMetric.avSyncMaxErrorFrames.status, 'SKIPPED')
  assert.equal(byMetric.consecutive5xHeapDeltaMb.status, 'SKIPPED')
  assert.equal(byMetric.consecutive5xBrowserRssDeltaMb.status, 'SKIPPED')
})

test('killProcessTree skips signaling when spawnState has an error', async () => {
  const signals = []
  const child = Object.assign(new EventEmitter(), { pid: 4000, exitCode: null, signalCode: null, kill(sig) { signals.push(['child', sig]) } })
  await killProcessTree(child, { error: new Error('ENOEXEC') }, {
    readPs: async () => '4000 1 1024\n4001 4000 1024',
    killPid: (pid, sig) => signals.push([pid, sig]),
    platform: 'darwin',
    termTimeoutMs: 50,
    killTimeoutMs: 50,
  })
  assert.deepEqual(signals, [])
})

test('killProcessTree signals process group and descendants and escalates to SIGKILL', async () => {
  const signals = []
  const child = Object.assign(new EventEmitter(), {
    pid: 5000,
    exitCode: null,
    signalCode: null,
    kill(sig) {
      signals.push(['child', sig])
      if (sig === 'SIGKILL') {
        this.signalCode = 'SIGKILL'
        this.emit('exit', null, 'SIGKILL')
      }
    },
  })
  const psOutput = [
    '5000 1 10240',
    '5001 5000 20480',
    '5002 5001 5120',
    '9999 1 1024',
  ].join('\n')
  const alive = new Set([5000, 5001, 5002])
  await killProcessTree(child, { error: null }, {
    readPs: async () => psOutput,
    killPid: (pid, sig) => {
      if (sig === 0) {
        if (!alive.has(pid)) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
        return
      }
      signals.push([pid, sig])
      if (sig === 'SIGKILL') alive.delete(Math.abs(pid))
    },
    platform: 'darwin',
    termTimeoutMs: 25,
    killTimeoutMs: 25,
  })
  const termTargets = signals.filter(([, sig]) => sig === 'SIGTERM').map(([target]) => target)
  const killTargets = signals.filter(([, sig]) => sig === 'SIGKILL').map(([target]) => target)
  assert.ok(termTargets.includes(-5000), 'expected SIGTERM to process group -5000')
  assert.ok(termTargets.includes(5001) && termTargets.includes(5002), 'expected SIGTERM to descendants')
  assert.ok(!termTargets.includes(9999), 'must not signal unrelated PID 9999')
  assert.ok(killTargets.includes(-5000), 'expected SIGKILL escalation to process group -5000')
  assert.ok(killTargets.includes(5001) && killTargets.includes(5002), 'expected SIGKILL escalation to descendants')
})

function parseAndVerifyPngDataUri(dataUri) {
  assert.ok(typeof dataUri === 'string' && dataUri.startsWith('data:image/png;base64,'))
  const bytes = Buffer.from(dataUri.slice('data:image/png;base64,'.length), 'base64')
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  assert.equal(bytes.subarray(0, 8).equals(sig), true, 'valid PNG signature')

  let offset = 8
  const chunks = []
  const idatParts = []
  let width = 0
  let height = 0
  let colorType = 0
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii')
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    chunks.push(type)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]
    } else if (type === 'IDAT') {
      idatParts.push(data)
    }
    offset += 12 + length
  }
  assert.equal(offset, bytes.length, 'PNG chunks must align with byte length')
  assert.equal(chunks[0], 'IHDR')
  assert.ok(chunks.includes('IDAT'))
  assert.equal(chunks[chunks.length - 1], 'IEND')

  const raw = inflateSync(Buffer.concat(idatParts))
  const channels = colorType === 6 ? 4 : 3
  assert.equal(raw.length, height * (1 + width * channels), 'inflated scanline byte count')
  return { width, height, channels, chunks }
}

test('createPhase0Fixture(10s) produces 1080x1440 24fps 3-scene Chinese fixture with valid 320x200 PNG', () => {
  const project = createPhase0Fixture({ durationSec: 10 })
  assert.equal(project.width, 1080)
  assert.equal(project.height, 1440)
  assert.equal(project.fps, 24)
  assert.equal(project.durationSec, 10)
  assert.equal(project.totalFrames, 240)
  assert.equal(project.scenes.length, 3)
  assert.deepEqual(
    project.scenes.map(s => [s.id, s.localDuration]),
    [
      ['s01_hook', 3.0],
      ['s02_evidence', 4.0],
      ['s03_outro', 3.0],
    ],
  )
  for (const scene of project.scenes) {
    assert.match(scene.headline, /[\u4e00-\u9fff]/, `${scene.id} headline must contain Chinese text`)
    assert.match(scene.subtitle, /[\u4e00-\u9fff]/, `${scene.id} subtitle must contain Chinese text`)
    assert.ok(Array.isArray(scene.localCuePoints) && scene.localCuePoints.length > 0)
    assert.deepEqual(scene.syncMarkersLocalSec, [0.5])
  }
  assert.deepEqual(project.metric, { label: project.metric.label, from: 0, to: 285, unit: project.metric.unit })
  assert.equal(typeof project.progressArc.r, 'number')
  assert.equal(typeof project.progressArc.sweepDeg, 'number')

  const pngInfo = parseAndVerifyPngDataUri(project.assets.screenshot.dataUri)
  assert.equal(pngInfo.width, 320)
  assert.equal(pngInfo.height, 200)

  assert.deepEqual(computeGlobalSyncMarkersSec(project), [0.5, 3.5, 7.5])
})

test('createPhase0Fixture supports scene1DurationSec override and propagates marker offsets', () => {
  const project = createPhase0Fixture({ durationSec: 10, scene1DurationSec: 4.5 })
  assert.equal(project.scenes[0].localDuration, 4.5)
  assert.equal(project.durationSec, 11.5)
  assert.equal(project.totalFrames, 276)
  assert.deepEqual(computeGlobalSyncMarkersSec(project), [0.5, 5.0, 9.0])
})

test('createPhase0Fixture(90s) produces 18 scenes, 2160 frames, and 18 sync markers from 0.5s to 85.5s', () => {
  const project = createPhase0Fixture({ durationSec: 90 })
  assert.equal(project.width, 1080)
  assert.equal(project.height, 1440)
  assert.equal(project.fps, 24)
  assert.equal(project.durationSec, 90)
  assert.equal(project.totalFrames, 2160)
  assert.equal(project.scenes.length, 18)
  for (const scene of project.scenes) {
    assert.equal(scene.localDuration, 5.0)
    assert.match(scene.headline, /[\u4e00-\u9fff]/)
    assert.match(scene.subtitle, /[\u4e00-\u9fff]/)
    assert.deepEqual(scene.syncMarkersLocalSec, [0.5])
  }
  const markers = computeGlobalSyncMarkersSec(project)
  assert.equal(markers.length, 18)
  assert.equal(markers[0], 0.5)
  assert.equal(markers[17], 85.5)
})

test('generateSyncBeepWav and detectAudioMarkersSec round-trip 10s and 90s markers within 5ms', () => {
  const markers10 = [0.5, 3.5, 7.5]
  const wav10 = generateSyncBeepWav({ durationSec: 10, sampleRate: 44100, markerTimesSec: markers10 })
  assert.ok(wav10 instanceof Uint8Array)
  assert.equal(wav10.length, 44 + 10 * 44100 * 4)
  const dv10 = new DataView(wav10.buffer, wav10.byteOffset, wav10.byteLength)
  assert.equal(Buffer.from(wav10.subarray(0, 4)).toString('ascii'), 'RIFF')
  assert.equal(Buffer.from(wav10.subarray(8, 12)).toString('ascii'), 'WAVE')
  assert.equal(dv10.getUint16(22, true), 2)
  assert.equal(dv10.getUint32(24, true), 44100)
  assert.equal(dv10.getUint16(34, true), 16)

  const detected10 = detectAudioMarkersSec(wav10)
  assert.equal(detected10.length, markers10.length)
  for (let i = 0; i < markers10.length; i++) {
    assert.ok(Math.abs(detected10[i] - markers10[i]) <= 0.005, `10s marker ${i}: ${detected10[i]} vs ${markers10[i]}`)
  }

  const project90 = createPhase0Fixture({ durationSec: 90 })
  const markers90 = computeGlobalSyncMarkersSec(project90)
  const wav90 = generateSyncBeepWav({ durationSec: 90, sampleRate: 44100, markerTimesSec: markers90 })
  const detected90 = detectAudioMarkersSec(wav90)
  assert.equal(detected90.length, 18)
  for (let i = 0; i < markers90.length; i++) {
    assert.ok(Math.abs(detected90[i] - markers90[i]) <= 0.005, `90s marker ${i}: ${detected90[i]} vs ${markers90[i]}`)
  }
})

test('fixture.mjs has zero node: imports and zero Buffer references for MV3 browser bundle compatibility', () => {
  const src = readFileSync(new URL('../scripts/video-phase0/fixture.mjs', import.meta.url), 'utf8')
  assert.equal(/\bfrom\s+['"]node:/.test(src), false, 'must not import node:* modules')
  assert.equal(/\bimport\s*\(\s*['"]node:/.test(src), false, 'must not dynamically import node:* modules')
  assert.equal(/\bBuffer\b/.test(src), false, 'must not reference Node Buffer global')
})

test('computeSceneCleanKey ignores computedStartSec/computedEndSec and differentiates templateId and localCuePoints', () => {
  const project = createPhase0Fixture({ durationSec: 10 })
  const context = {
    rendererVersion: 'canvas-0.1',
    project,
    fontFingerprint: 'pingfang-sc-1.0',
  }
  const baseScene = {
    ...project.scenes[1],
    templateId: 'evidence-card',
    templateVersion: '1.0.0',
    visualProps: { layout: 'split', accent: '#38bdf8', headline: project.scenes[1].headline },
    styleTokens: { bg: '#0b1020' },
    computedStartSec: 3.0,
    computedEndSec: 7.0,
  }

  const keyBase = computeSceneCleanKey(baseScene, context)
  assert.match(keyBase, /^[a-f0-9]{64}$/)

  // 1. Changing computedStartSec / computedEndSec leaves sceneCleanKey identical
  const keyShiftedGlobal = computeSceneCleanKey({
    ...baseScene,
    computedStartSec: 5.0,
    computedEndSec: 9.0,
  }, context)
  assert.equal(keyShiftedGlobal, keyBase)

  // 2. Changing ONLY templateId (same templateVersion and visualProps) changes sceneCleanKey
  const keyDiffTemplate = computeSceneCleanKey({
    ...baseScene,
    templateId: 'evidence-hero-alt',
  }, context)
  assert.notEqual(keyDiffTemplate, keyBase)

  // 3. Changing ONLY localCuePoints (same localDuration) changes sceneCleanKey
  const keyDiffCue = computeSceneCleanKey({
    ...baseScene,
    localCuePoints: baseScene.localCuePoints.map((cue, idx) =>
      idx === 2 ? { ...cue, atSec: cue.atSec + 0.5 } : { ...cue },
    ),
  }, context)
  assert.notEqual(keyDiffCue, keyBase)

  // 4. Changing project.metric.to or project.styleTokens still changes sceneCleanKey even when scene.styleTokens is set
  const keyDiffMetric = computeSceneCleanKey(baseScene, {
    ...context,
    project: {
      ...project,
      styleTokens: { accent: '#38bdf8' },
      metric: { ...project.metric, to: 300 },
    },
  })
  assert.notEqual(keyDiffMetric, keyBase)

  const keyWithProjectTokens = computeSceneCleanKey(baseScene, {
    ...context,
    project: {
      ...project,
      styleTokens: { accent: '#38bdf8', surface: '#111827' },
    },
  })
  const keyWithChangedProjectTokens = computeSceneCleanKey(baseScene, {
    ...context,
    project: {
      ...project,
      styleTokens: { accent: '#38bdf8', surface: '#1e293b' },
    },
  })
  assert.notEqual(keyWithChangedProjectTokens, keyWithProjectTokens)
})

test('planInvalidation handles Scene 1 duration extension, scene swap, and subtitle-only edit', () => {
  const prevProject = createPhase0Fixture({ durationSec: 10 })

  // 4. Extending Scene 1 localDuration from 3.0 to 5.0 invalidates ONLY s01_hook
  const extendedProject = createPhase0Fixture({ durationSec: 10, scene1DurationSec: 5.0 })
  const extPlan = planInvalidation(prevProject, extendedProject, { rendererVersion: 'canvas-0.1' })
  assert.deepEqual(extPlan.invalidatedSceneIds, ['s01_hook'])
  assert.deepEqual(extPlan.cachedSceneIds, ['s02_evidence', 's03_outro'])
  assert.deepEqual(extPlan.rebuildGlobal, {
    subtitles: true,
    voiceConcat: true,
    bgmMix: true,
    finalMux: true,
  })

  // 5. Swapping Scene 2 & Scene 3 invalidates zero scenes and sets rebuildGlobal all true
  const swappedProject = {
    ...prevProject,
    scenes: [
      prevProject.scenes[0],
      { ...prevProject.scenes[2], index: 1 },
      { ...prevProject.scenes[1], index: 2 },
    ],
  }
  const swapPlan = planInvalidation(prevProject, swappedProject, { rendererVersion: 'canvas-0.1' })
  assert.deepEqual(swapPlan.invalidatedSceneIds, [])
  assert.deepEqual(swapPlan.cachedSceneIds, ['s01_hook', 's03_outro', 's02_evidence'])
  assert.deepEqual(swapPlan.rebuildGlobal, {
    subtitles: true,
    voiceConcat: true,
    bgmMix: true,
    finalMux: true,
  })

  // 6. Editing only subtitle text (no cue/visual change) invalidates zero scenes and only rebuilds subtitles + finalMux
  const subtitleEditedProject = {
    ...prevProject,
    scenes: prevProject.scenes.map((scene, idx) =>
      idx === 1 ? { ...scene, subtitle: '更新后的中文字幕文本，不触发画面重绘' } : scene,
    ),
  }
  const subPlan = planInvalidation(prevProject, subtitleEditedProject, { rendererVersion: 'canvas-0.1' })
  assert.deepEqual(subPlan.invalidatedSceneIds, [])
  assert.deepEqual(subPlan.cachedSceneIds, ['s01_hook', 's02_evidence', 's03_outro'])
  assert.deepEqual(subPlan.rebuildGlobal, {
    subtitles: true,
    voiceConcat: false,
    bgmMix: false,
    finalMux: true,
  })

  // Composite key changes when subtitle or scene order changes, and is deterministic
  const cleanKeys = prevProject.scenes.map(s => computeSceneCleanKey(s, { rendererVersion: 'canvas-0.1', project: prevProject }))
  const gk1 = computeGlobalCompositeKey(prevProject, cleanKeys)
  const gk2 = computeGlobalCompositeKey(prevProject, cleanKeys)
  const gkSub = computeGlobalCompositeKey(subtitleEditedProject, cleanKeys)
  assert.match(gk1, /^[a-f0-9]{64}$/)
  assert.equal(gk1, gk2)
  assert.notEqual(gkSub, gk1)
})

test('stage-harness.html enforces strict MV3 CSP with zero inline scripts and valid stage roots', () => {
  const html = readFileSync(new URL('../scripts/video-phase0/stage-harness.html', import.meta.url), 'utf8')
  assert.ok(
    html.includes('<meta http-equiv="Content-Security-Policy" content="script-src \'self\' \'wasm-unsafe-eval\'; object-src \'self\';">'),
    'must include exact strict MV3 CSP meta tag',
  )

  const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  assert.equal(scriptMatches.length, 1, 'must have exactly one external module script tag')
  const [, attrs, body] = scriptMatches[0]
  assert.match(attrs, /\btype=["']module["']/)
  assert.match(attrs, /\bsrc=["']\.\/stage-boot\.mjs["']/)
  assert.equal(body.trim(), '', 'script tag must have empty inline body')

  assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'must have zero inline event handlers')
  assert.match(html, /<canvas\b[^>]*\bid=["']stage-canvas["'][^>]*\bwidth=["']1080["'][^>]*\bheight=["']1440["']/)
  assert.match(html, /<div\b[^>]*\bid=["']stage-dom["']/)

  const bootSrc = readFileSync(new URL('../scripts/video-phase0/stage-boot.mjs', import.meta.url), 'utf8')
  assert.match(bootSrc, /securitypolicyviolation/)
  assert.match(bootSrc, /__phase0CspViolations/)
  assert.match(bootSrc, /__phase0Stage/)
  assert.match(bootSrc, /__phase0BootReady/)
  assert.match(bootSrc, /import\(['"]\.\/stage-canvas\.mjs['"]\)/)
  assert.match(bootSrc, /import\(['"]\.\/stage-dom-hybrid\.mjs['"]\)/)
})
