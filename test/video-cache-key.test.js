import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  computeSceneCleanKey,
  computeGlobalCompositeKey,
  planInvalidation,
} from '../src/video-cache-key.js'
import * as phase0CacheKey from '../scripts/video-phase0/cache-key.mjs'
import {
  MIN_DESKTOP_RENDER_NODE,
  assertDesktopRenderRuntime,
  parsePsTreeOutput,
  samplePidTreeRssMb,
  createRssMonitor,
  killProcessTree,
} from '../src/video-process.js'

function makeSampleScene(overrides = {}) {
  return {
    id: 's02_evidence',
    templateId: 'evidence-card',
    templateVersion: '1.0.0',
    headline: '实测数据对比',
    localDuration: 4.0,
    localCuePoints: [
      { id: 'cue_1', atSec: 0.4, action: 'reveal-title' },
      { id: 'cue_2', atSec: 1.8, action: 'highlight-metric' },
    ],
    visualProps: {
      layout: 'split',
      accent: '#38bdf8',
      cards: [
        { label: '吞吐', value: 285, computedStartSec: 3.0, computedEndSec: 7.0 },
      ],
      nested: {
        computedStartSec: 3.0,
        computedEndSec: 7.0,
        theme: 'retro',
      },
      computedStartSec: 3.0,
      computedEndSec: 7.0,
    },
    lines: [
      {
        id: 'line_1',
        text: '原始口播字幕第一句',
        ttsText: '原始口播字幕第一句',
        audioHash: 'abc123',
        durationSec: 2.0,
        startLocalSec: 0,
        endLocalSec: 2.0,
      },
      {
        id: 'line_2',
        text: '原始口播字幕第二句',
        ttsText: '原始口播字幕第二句',
        audioHash: 'def456',
        durationSec: 1.65,
        startLocalSec: 2.0,
        endLocalSec: 3.65,
      },
    ],
    computedStartSec: 3.0,
    computedEndSec: 7.0,
    assetId: 'shot_1',
    ...overrides,
  }
}

function makeSampleContext(overrides = {}) {
  return {
    rendererVersion: 'canvas-1.0',
    width: 1080,
    height: 1440,
    fps: 24,
    fontFingerprint: 'pingfang-sc-1.0',
    visualStyleTokens: { bg: '#0b1020', accent: '#38bdf8' },
    assets: {
      shot_1: { sha256: 'deadbeef01' },
    },
    ...overrides,
  }
}

test('computeSceneCleanKey changes on templateId or localCuePoints and ignores top-level & nested global timing', () => {
  const ctx = makeSampleContext()
  const baseScene = makeSampleScene()
  const baseKey = computeSceneCleanKey(baseScene, ctx)
  assert.match(baseKey, /^[a-f0-9]{64}$/)

  // Moving scene globally (top-level + deeply nested visualProps + cue points) must NOT change key
  const shiftedScene = makeSampleScene({
    computedStartSec: 42.5,
    computedEndSec: 46.5,
    localCuePoints: [
      { id: 'cue_1', atSec: 0.4, action: 'reveal-title', computedStartSec: 42.9, computedEndSec: 44.0 },
      { id: 'cue_2', atSec: 1.8, action: 'highlight-metric', computedStartSec: 44.3, computedEndSec: 46.5 },
    ],
    visualProps: {
      layout: 'split',
      accent: '#38bdf8',
      cards: [
        { label: '吞吐', value: 285, computedStartSec: 42.5, computedEndSec: 46.5 },
      ],
      nested: {
        computedStartSec: 99.0,
        computedEndSec: 103.0,
        theme: 'retro',
      },
      computedStartSec: 42.5,
      computedEndSec: 46.5,
    },
  })
  assert.equal(computeSceneCleanKey(shiftedScene, ctx), baseKey)

  // Changing ONLY templateId must change key
  const diffTemplate = computeSceneCleanKey(makeSampleScene({ templateId: 'hero-quote' }), ctx)
  assert.notEqual(diffTemplate, baseKey)

  // Changing ONLY localCuePoints must change key
  const diffCuePoints = computeSceneCleanKey(makeSampleScene({
    localCuePoints: [
      { id: 'cue_1', atSec: 0.4, action: 'reveal-title' },
      { id: 'cue_2', atSec: 2.3, action: 'highlight-metric' },
    ],
  }), ctx)
  assert.notEqual(diffCuePoints, baseKey)

  // Changing visual props (excluding global timing) must change key
  const diffVisual = computeSceneCleanKey(makeSampleScene({
    visualProps: { ...baseScene.visualProps, accent: '#f97316' },
  }), ctx)
  assert.notEqual(diffVisual, baseKey)
})

test('computeSceneCleanKey is invariant to subtitle-only lines[].text edits while planInvalidation rebuilds subtitles', () => {
  const ctx = makeSampleContext()
  const baseScene = makeSampleScene()
  const editedSubtitleScene = makeSampleScene({
    subtitle: '仅修改旧字段字幕',
    lines: baseScene.lines.map((line, idx) =>
      idx === 0 ? { ...line, text: '修改后的口播字幕第一句（仅改文字）' } : { ...line },
    ),
  })

  // Clean scene cache key MUST stay 100% identical on subtitle-only text edit
  assert.equal(
    computeSceneCleanKey(editedSubtitleScene, ctx),
    computeSceneCleanKey(baseScene, ctx),
  )

  const prevProject = {
    width: 1080,
    height: 1440,
    fps: 24,
    durationSec: 4.0,
    assets: ctx.assets,
    scenes: [baseScene],
  }
  const nextProject = {
    ...prevProject,
    scenes: [editedSubtitleScene],
  }

  const plan = planInvalidation(prevProject, nextProject, { rendererVersion: 'canvas-1.0' })
  assert.deepEqual(plan.invalidatedSceneIds, [])
  assert.deepEqual(plan.cachedSceneIds, ['s02_evidence'])
  assert.deepEqual(plan.rebuildGlobal, {
    subtitles: true,
    voiceConcat: false,
    bgmMix: false,
    finalMux: true,
  })

  const cleanKey = computeSceneCleanKey(baseScene, { rendererVersion: 'canvas-1.0', project: prevProject })
  assert.notEqual(
    computeGlobalCompositeKey(prevProject, [cleanKey]),
    computeGlobalCompositeKey(nextProject, [cleanKey]),
  )

  // Phase 1A VideoScene shape (uses `props` instead of `visualProps`)
  const phase1aScene = {
    id: 'scene_01',
    templateId: 'hero-title',
    templateVersion: '1.0',
    headline: '开场标题',
    props: { kicker: '实测', accent: '#f43f5e', nested: { computedStartSec: 0, computedEndSec: 3.2 } },
    lines: [{ id: 'line_1', text: '旧字幕', ttsText: '旧字幕', durationSec: 2.85, startLocalSec: 0, endLocalSec: 2.85 }],
    localDuration: 3.2,
    localCuePoints: [{ id: 'c1', atSec: 0.5 }],
    computedStartSec: 0,
    computedEndSec: 3.2,
  }
  const p1aKey = computeSceneCleanKey(phase1aScene, ctx)
  assert.equal(
    computeSceneCleanKey({
      ...phase1aScene,
      computedStartSec: 12.0,
      computedEndSec: 15.2,
      props: { ...phase1aScene.props, nested: { computedStartSec: 12.0, computedEndSec: 15.2 } },
      lines: [{ ...phase1aScene.lines[0], text: '新字幕（仅改展示文案）' }],
    }, ctx),
    p1aKey,
  )
  assert.notEqual(
    computeSceneCleanKey({
      ...phase1aScene,
      props: { ...phase1aScene.props, kicker: '对比' },
    }, ctx),
    p1aKey,
  )
})

test('computeSceneCleanKey uses deterministic code-unit sort for Map keys regardless of insertion order', () => {
  const ctx = makeSampleContext()
  const mapA = new Map([
    ['a', 1],
    ['Z', 2],
    ['ä', 3],
    ['B', 4],
  ])
  const mapB = new Map([
    ['ä', 3],
    ['B', 4],
    ['Z', 2],
    ['a', 1],
  ])
  const keyA = computeSceneCleanKey(makeSampleScene({ visualProps: { map: mapA } }), ctx)
  const keyB = computeSceneCleanKey(makeSampleScene({ visualProps: { map: mapB } }), ctx)
  assert.equal(keyA, keyB)

  // Distinct key->value associations must hash differently
  const mapC = new Map([
    ['a', 2],
    ['Z', 1],
    ['ä', 3],
    ['B', 4],
  ])
  const keyC = computeSceneCleanKey(makeSampleScene({ visualProps: { map: mapC } }), ctx)
  assert.notEqual(keyC, keyA)
})

test('scripts/video-phase0/cache-key.mjs re-exports exact production functions from src/video-cache-key.js', () => {
  assert.equal(phase0CacheKey.computeSceneCleanKey, computeSceneCleanKey)
  assert.equal(phase0CacheKey.computeGlobalCompositeKey, computeGlobalCompositeKey)
  assert.equal(phase0CacheKey.planInvalidation, planInvalidation)
})

test('MIN_DESKTOP_RENDER_NODE and assertDesktopRenderRuntime enforce Node >=22.4 and global WebSocket', () => {
  assert.equal(Object.isFrozen(MIN_DESKTOP_RENDER_NODE), true)
  assert.deepEqual(MIN_DESKTOP_RENDER_NODE, [22, 4, 0])

  assert.throws(
    () => assertDesktopRenderRuntime({ nodeVersion: '20.18.0', hasWebSocket: false }),
    (err) => {
      assert.ok(err instanceof Error)
      assert.match(err.message, /22\.4/)
      assert.match(err.message, /WebSocket/i)
      return true
    },
  )

  assert.throws(
    () => assertDesktopRenderRuntime({ nodeVersion: '22.3.9', hasWebSocket: true }),
    (err) => err instanceof Error && /22\.4/.test(err.message),
  )

  assert.throws(
    () => assertDesktopRenderRuntime({ nodeVersion: '22.4.0', hasWebSocket: false }),
    (err) => err instanceof Error && /22\.4/.test(err.message) && /WebSocket/i.test(err.message),
  )

  assert.doesNotThrow(() => assertDesktopRenderRuntime({ nodeVersion: '22.4.0', hasWebSocket: true }))
  assert.doesNotThrow(() => assertDesktopRenderRuntime({ nodeVersion: 'v22.4.0', hasWebSocket: true }))
  assert.doesNotThrow(() => assertDesktopRenderRuntime({ nodeVersion: '23.11.0', hasWebSocket: true }))
  assert.doesNotThrow(() => assertDesktopRenderRuntime({ nodeVersion: '24.1.0', hasWebSocket: true }))
})

test('parsePsTreeOutput, samplePidTreeRssMb, and createRssMonitor aggregate PID trees without spawning ps when injected', async () => {
  const ps = [
    '  100     1  102400',
    '  101   100  204800',
    '  102   101   51200',
    '  200     1  999999',
  ].join('\n')

  const parsed = parsePsTreeOutput(ps, 100)
  assert.deepEqual(parsed.pids.sort((a, b) => a - b), [100, 101, 102])
  assert.equal(parsed.totalRssMb, 350)

  const sampled = await samplePidTreeRssMb(100, { readPs: async () => ps })
  assert.equal(sampled.totalRssMb, 350)

  const monitor = createRssMonitor(() => [100], 25, { readPs: async () => ps })
  const stats = await monitor.stop()
  assert.equal(stats.peakMb, 350)
  assert.equal(stats.lastMb, 350)
  assert.ok(stats.samples >= 1)
})

test('killProcessTree signals process group -pid even when rootExited === true (crashed root with detached grandchildren)', async () => {
  const calls = []
  let sleepCalls = 0
  let pgroupAlive = true
  const child = Object.assign(new EventEmitter(), {
    pid: 7777,
    exitCode: 1,
    signalCode: null,
    kill(sig) {
      calls.push(['child', sig])
    },
  })

  await killProcessTree(child, { error: null }, {
    platform: 'darwin',
    listPidsImpl: async () => [],
    sleepImpl: async () => {
      sleepCalls += 1
    },
    killImpl: (pid, sig) => {
      if (sig === 0) {
        if (pid === -7777 && pgroupAlive) return
        throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
      }
      calls.push([pid, sig])
      if (pid === -7777 && sig === 'SIGKILL') {
        pgroupAlive = false
      }
    },
  })

  assert.deepEqual(calls, [
    [-7777, 'SIGTERM'],
    [-7777, 'SIGKILL'],
  ])
  assert.equal(sleepCalls, 1)
})

test('killProcessTree exits immediately without sleeping when rootExited === true and process group is already gone (ESRCH)', async () => {
  const calls = []
  let sleepCalls = 0
  const child = Object.assign(new EventEmitter(), {
    pid: 8888,
    exitCode: 0,
    signalCode: null,
    kill(sig) {
      calls.push(['child', sig])
    },
  })

  await killProcessTree(child, { error: null }, {
    platform: 'darwin',
    listPidsImpl: async () => [],
    sleepImpl: async () => {
      sleepCalls += 1
    },
    killImpl: (pid, sig) => {
      calls.push([pid, sig])
      throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
    },
  })

  assert.deepEqual(calls, [[-8888, 'SIGTERM']])
  assert.equal(sleepCalls, 0)
})

test('killProcessTree supports listPidsImpl/killImpl/sleepImpl for live root + descendants and skips win32 negative pid', async () => {
  const calls = []
  const alive = new Set([6000, 6001, 6002])
  const child = Object.assign(new EventEmitter(), {
    pid: 6000,
    exitCode: null,
    signalCode: null,
    kill(sig) {
      calls.push(['child', sig])
      if (sig === 'SIGKILL') {
        this.signalCode = 'SIGKILL'
        alive.delete(6000)
        this.emit('exit', null, 'SIGKILL')
      }
    },
  })

  await killProcessTree(child, { error: null }, {
    platform: 'linux',
    listPidsImpl: async () => [6000, 6001, 6002],
    sleepImpl: async () => {},
    killImpl: (pid, sig) => {
      if (sig === 0) {
        if (!alive.has(pid)) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
        return
      }
      calls.push([pid, sig])
      if (sig === 'SIGKILL') alive.delete(Math.abs(pid))
    },
  })

  const termTargets = calls.filter(([, sig]) => sig === 'SIGTERM').map(([t]) => t)
  const killTargets = calls.filter(([, sig]) => sig === 'SIGKILL').map(([t]) => t)
  assert.ok(termTargets.includes(-6000))
  assert.ok(termTargets.includes(6001) && termTargets.includes(6002))
  assert.ok(termTargets.includes('child'))
  assert.ok(killTargets.includes(-6000))
  assert.ok(killTargets.includes(6001) && killTargets.includes(6002))

  // On win32, must NOT signal negative process group PID
  const winCalls = []
  const winChild = Object.assign(new EventEmitter(), {
    pid: 6100,
    exitCode: 0,
    signalCode: null,
    kill(sig) { winCalls.push(['child', sig]) },
  })
  await killProcessTree(winChild, { error: null }, {
    platform: 'win32',
    listPidsImpl: async () => [],
    sleepImpl: async () => {},
    killImpl: (pid, sig) => winCalls.push([pid, sig]),
  })
  assert.deepEqual(winCalls, [])
})

test('computeSceneCleanKey tracks props.mediaRef asset sha256 changes and invalidates only affected scenes', () => {
  const sceneMedia = {
    id: 's02_media',
    templateId: 'media-focus',
    templateVersion: '1.0',
    headline: '实测截图证据',
    props: { mediaRef: 'asset_img_01', caption: '首轮测试图' },
    lines: [{ id: 'l1', text: '看这张截图', durationSec: 3.0, startLocalSec: 0, endLocalSec: 3.0 }],
    localDuration: 3.35,
  }
  const sceneOther = {
    id: 's01_hook',
    templateId: 'hook-hero',
    templateVersion: '1.0',
    headline: '开场结论',
    props: { kicker: '实测' },
    lines: [{ id: 'l0', text: '先看结论', durationSec: 2.5, startLocalSec: 0, endLocalSec: 2.5 }],
    localDuration: 2.85,
  }
  const prevProject = {
    width: 1080,
    height: 1440,
    fps: 24,
    durationSec: 6.2,
    assets: {
      asset_img_01: { sha256: '1111111111111111' },
    },
    scenes: [sceneOther, sceneMedia],
  }
  const nextProject = {
    ...prevProject,
    assets: {
      asset_img_01: { sha256: '2222222222222222' },
    },
  }

  const prevKey = computeSceneCleanKey(sceneMedia, { rendererVersion: 'canvas-1a-0.1', project: prevProject })
  const nextKey = computeSceneCleanKey(sceneMedia, { rendererVersion: 'canvas-1a-0.1', project: nextProject })
  assert.notEqual(nextKey, prevKey, 'changing project.assets[mediaRef].sha256 must change computeSceneCleanKey')

  const plan = planInvalidation(prevProject, nextProject, { rendererVersion: 'canvas-1a-0.1' })
  assert.deepEqual(plan.invalidatedSceneIds, ['s02_media'])
  assert.deepEqual(plan.cachedSceneIds, ['s01_hook'])
  assert.equal(plan.rebuildGlobal.finalMux, true)
})

test('killProcessTree cancels default exit timeout timer immediately when child exits cleanly', async () => {
  const start = Date.now()
  const child = Object.assign(new EventEmitter(), {
    pid: 6200,
    exitCode: null,
    signalCode: null,
    kill(sig) {
      if (sig === 'SIGTERM') {
        this.exitCode = 0
        queueMicrotask(() => this.emit('exit', 0, null))
      }
    },
  })

  await killProcessTree(child, { error: null }, {
    platform: 'darwin',
    termTimeoutMs: 60_000,
    listPidsImpl: async () => [],
    killImpl: (_pid, sig) => {
      if (sig === 0) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
    },
  })

  assert.ok(Date.now() - start < 1000, 'must resolve immediately without waiting for termTimeoutMs')
})

test('computeSceneCleanKey preserves cache hit on subtitle-only text edit while invalidating on lines[].startLocalSec beat shift', () => {
  const baseScene = {
    id: 's01_3d',
    templateId: 'hook-hero',
    templateVersion: '1.0',
    headline: '2.74T 旗舰实测',
    props: { hookStyle: '3d-object', elementSymbol: 'M4' },
    localCuePoints: [],
    lines: [
      { id: 'l1', text: '第一句原始字幕', ttsText: '第一句', startLocalSec: 0, endLocalSec: 2.2, durationSec: 2.2 },
      { id: 'l2', text: '第二句原始字幕', ttsText: '第二句', startLocalSec: 2.4, endLocalSec: 5.0, durationSec: 2.6 },
    ],
    localDuration: 5.4,
  }

  const typoFixedScene = {
    ...baseScene,
    lines: [
      { ...baseScene.lines[0], text: '第一句修正错别字后的字幕' },
      { ...baseScene.lines[1], text: '第二句修正错别字后的字幕' },
    ],
  }

  const timingShiftedScene = {
    ...baseScene,
    lines: [
      { ...baseScene.lines[0], endLocalSec: 3.1, durationSec: 3.1 },
      { ...baseScene.lines[1], startLocalSec: 3.3, endLocalSec: 5.0, durationSec: 1.7 },
    ],
  }

  const kBase = computeSceneCleanKey(baseScene, { rendererVersion: 'canvas-1a-0.3' })
  const kTypo = computeSceneCleanKey(typoFixedScene, { rendererVersion: 'canvas-1a-0.3' })
  const kShifted = computeSceneCleanKey(timingShiftedScene, { rendererVersion: 'canvas-1a-0.3' })

  assert.equal(kTypo, kBase, 'subtitle-only text edit must preserve scene clean cache key')
  assert.notEqual(kShifted, kBase, 'shifting lines[].startLocalSec must invalidate scene clean cache key')
})
