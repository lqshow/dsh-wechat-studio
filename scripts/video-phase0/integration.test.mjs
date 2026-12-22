import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PHASE0_THRESHOLDS,
  runEnvPreflight,
} from './env-preflight.mjs'
import {
  computeGlobalSyncMarkersSec,
  createPhase0Fixture,
} from './fixture.mjs'
import { verifyCanvasStage } from './verify-canvas.mjs'
import { verifyDomHybridStage } from './verify-dom.mjs'
import {
  evaluateSyncAlignment,
  renderDesktopVideo,
  verifyOutputVideo,
} from './desktop-render.mjs'
import { runMv3Verification } from './mv3-verify.mjs'

let cachedPreflightPromise = null
function getPreflight() {
  if (!cachedPreflightPromise) {
    cachedPreflightPromise = runEnvPreflight(process.env)
  }
  return cachedPreflightPromise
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

async function pathExists(targetPath) {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

async function removeDirWithRetry(dirPath) {
  if (!dirPath) return
  for (let i = 0; i < 6; i += 1) {
    try {
      await rm(dirPath, { recursive: true, force: true })
      return
    } catch {
      await new Promise(resolve => setTimeout(resolve, 150))
    }
  }
}

function formatProbeSummary(preflight) {
  const candidates = (preflight.extensionProbeResults || []).map(
    entry => `${entry.kind}:${entry.version || 'unknown'} -> supported=${entry.supported} (${entry.reason})`,
  )
  return candidates.length > 0 ? candidates.join('; ') : 'no browser candidates found'
}

test('Task 0 preflight verifies desktop toolchain and extension-capable browser truthfully', { timeout: 60_000 }, async () => {
  const preflight = await getPreflight()
  assert.equal(preflight.node.ok, true, `Node >= 20 required, got ${preflight.node.version}`)
  assert.equal(preflight.ffmpeg.ok, true, 'FFmpeg binary not found')
  assert.equal(preflight.ffprobe.ok, true, 'ffprobe binary not found')
  assert.equal(preflight.desktopBrowser.ok, true, 'Desktop headless browser binary not found')
  assert.equal(preflight.desktopReady, true, `Desktop toolchain not ready: ${preflight.blockers.join('; ')}`)
  assert.equal(
    preflight.extensionReady,
    true,
    `No extension-capable browser passed MV3 --load-extension probe (NOT skipped/passed): ${formatProbeSummary(preflight)}`,
  )
  assert.equal(preflight.extensionBrowser?.probePageLoaded, true)
  assert.equal(preflight.status, 'PASS')
})

test('Task 3 Canvas 2D stage passes determinism, frame-0 font stability, sync flash, and CSP checks', { timeout: 60_000 }, async () => {
  const result = await verifyCanvasStage()
  assert.equal(result.ok, true, `verifyCanvasStage failed: ${JSON.stringify(result)}`)
  assert.equal(result.fontsLoaded, true)
  assert.ok(result.imagesDecoded >= 1, `Expected imagesDecoded >= 1, got ${result.imagesDecoded}`)
  assert.equal(result.frame0Deterministic, true)
  assert.equal(result.reverseSeekDeterministic, true)
  assert.equal(result.syncFlashVerified, true)
  assert.deepEqual(result.cspViolations, [])
})

test('Task 4 DOM+SVG hybrid stage passes determinism, attr SVG seek, sync flash, and reports SMIL/foreignObject truthfully', { timeout: 60_000 }, async () => {
  const result = await verifyDomHybridStage()
  assert.equal(result.ok, true, `verifyDomHybridStage failed: ${JSON.stringify(result)}`)
  assert.equal(result.fontsLoaded, true)
  assert.ok(result.imagesDecoded >= 1, `Expected imagesDecoded >= 1, got ${result.imagesDecoded}`)
  assert.equal(result.frame0Deterministic, true)
  assert.equal(result.attrSvgReverseSeekExact, true)
  assert.equal(result.syncFlashVerified, true)
  assert.deepEqual(result.cspViolations, [])
  assert.equal(typeof result.smilReverseSeekExact, 'boolean', 'smilReverseSeekExact must be truthfully reported as boolean')
  assert.equal(typeof result.foreignObjectRasterize?.ok, 'boolean', 'foreignObjectRasterize.ok must be truthfully reported as boolean')
  assert.equal(typeof result.foreignObjectRasterize?.tainted, 'boolean', 'foreignObjectRasterize.tainted must be truthfully reported as boolean')
})

test('Task 5 desktop renderer passes 10s canvas/dom, cache reuse, Scene 1 duration shift, rounding boundary, and abort cleanup', { timeout: 240_000 }, async () => {
  const workRoot = await mkdtemp(join(tmpdir(), 'wechat-studio-phase0-int-desktop-'))
  try {
    const baseProject = createPhase0Fixture({ durationSec: 10 })
    const expectedMarkers10s = computeGlobalSyncMarkersSec(baseProject)

    // 1. 10s Canvas render + verify
    const canvasCacheDir = join(workRoot, 'cache-canvas')
    const canvasRender = await renderDesktopVideo({
      project: baseProject,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: join(workRoot, 'out-canvas-10s'),
    })
    const canvasVerify = await verifyOutputVideo({
      mp4Path: canvasRender.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers10s,
      fps: 24,
    })
    assert.equal(canvasVerify.ok, true, `Canvas 10s verify failed: ${canvasVerify.errors.join('; ')}`)
    assert.equal(canvasVerify.frameCount, 240)
    assert.ok(canvasVerify.maxAvSyncFrames <= PHASE0_THRESHOLDS.avSyncMaxErrorFrames)
    assert.ok(canvasRender.browserTreePeakRssMb <= PHASE0_THRESHOLDS.browserTreePeakRssMb10s)
    assert.ok(canvasRender.ffmpegPeakRssMb <= PHASE0_THRESHOLDS.ffmpegPeakRssMb10s)

    // 2. 10s DOM render + verify
    const domRender = await renderDesktopVideo({
      project: baseProject,
      engine: 'dom',
      cacheDir: join(workRoot, 'cache-dom'),
      outDir: join(workRoot, 'out-dom-10s'),
    })
    const domVerify = await verifyOutputVideo({
      mp4Path: domRender.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers10s,
      fps: 24,
    })
    assert.equal(domVerify.ok, true, `DOM 10s verify failed: ${domVerify.errors.join('; ')}`)
    assert.equal(domVerify.frameCount, 240)
    assert.ok(domVerify.maxAvSyncFrames <= PHASE0_THRESHOLDS.avSyncMaxErrorFrames)
    assert.ok(domRender.browserTreePeakRssMb <= PHASE0_THRESHOLDS.browserTreePeakRssMb10s)
    assert.ok(domRender.ffmpegPeakRssMb <= PHASE0_THRESHOLDS.ffmpegPeakRssMb10s)

    // 3. Scene 2 headline edit -> 100% cache hit on Scenes 1 & 3
    const scene2Edited = structuredClone(baseProject)
    scene2Edited.scenes[1].headline = '8192 卡集群二轮优化：吞吐再提 32%'
    const scene2Render = await renderDesktopVideo({
      project: scene2Edited,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: join(workRoot, 'out-canvas-scene2-edit'),
    })
    assert.deepEqual(scene2Render.cacheHits, ['s01_hook', 's03_outro'])
    assert.deepEqual(scene2Render.cacheMisses, ['s02_evidence'])
    assert.equal(scene2Render.renderedFrames, 96)
    const scene2Verify = await verifyOutputVideo({
      mp4Path: scene2Render.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: computeGlobalSyncMarkersSec(scene2Edited),
      fps: 24,
    })
    assert.equal(scene2Verify.ok, true, `Scene 2 edit verify failed: ${scene2Verify.errors.join('; ')}`)

    // 4. Scene 1 duration shift (3.0s -> 5.0s) -> reuse Scenes 2 & 3, 288f, Scene 2 marker at 5.50s
    const shiftedProject = createPhase0Fixture({ durationSec: 10, scene1DurationSec: 5.0 })
    const expectedShiftedMarkers = computeGlobalSyncMarkersSec(shiftedProject)
    assert.ok(Math.abs(expectedShiftedMarkers[1] - 5.5) < 1e-6)
    const shiftedRender = await renderDesktopVideo({
      project: shiftedProject,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: join(workRoot, 'out-canvas-scene1-shift'),
    })
    assert.ok(shiftedRender.cacheHits.includes('s02_evidence'))
    assert.ok(shiftedRender.cacheHits.includes('s03_outro'))
    assert.deepEqual(shiftedRender.cacheMisses, ['s01_hook'])
    const shiftedVerify = await verifyOutputVideo({
      mp4Path: shiftedRender.mp4Path,
      expectedFrames: 288,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedShiftedMarkers,
      fps: 24,
    })
    assert.equal(shiftedVerify.ok, true, `Scene 1 shift verify failed: ${shiftedVerify.errors.join('; ')}`)
    assert.equal(shiftedVerify.frameCount, 288)
    assert.ok(Math.abs(shiftedVerify.detectedAudioMarkersSec[1] - 5.5) <= 1 / 24)
    assert.ok(Math.abs(shiftedVerify.detectedVisualMarkersSec[1] - 5.5) <= 1 / 24)

    // 5. Exact 1-frame rounding boundary check
    const oneFrameLag = evaluateSyncAlignment({
      expectedMarkerTimesSec: [0.5],
      detectedAudioMarkersSec: [0.5],
      visualOnsetFrames: [13],
      fps: 24,
    })
    assert.equal(oneFrameLag.ok, true)
    assert.equal(oneFrameLag.maxAvSyncFrames, 1)
    const twoFrameLag = evaluateSyncAlignment({
      expectedMarkerTimesSec: [0.5],
      detectedAudioMarkersSec: [0.5],
      visualOnsetFrames: [14],
      fps: 24,
    })
    assert.equal(twoFrameLag.ok, false)

    // 6. Mid-render abort safety
    const abortCacheDir = join(workRoot, 'cache-abort')
    const abortOutDir = join(workRoot, 'out-abort')
    const abortController = new AbortController()
    let abortErr = null
    let abortedAtFrame = null
    try {
      await renderDesktopVideo({
        project: baseProject,
        engine: 'dom',
        cacheDir: abortCacheDir,
        outDir: abortOutDir,
        signal: abortController.signal,
        onProgress: (info) => {
          if (info.renderedFrames === 6 && !abortController.signal.aborted) {
            abortedAtFrame = info.renderedFrames
            abortController.abort()
          }
        },
      })
    } catch (err) {
      abortErr = err
    }
    assert.ok(abortErr, 'Expected abort to reject')
    assert.equal(abortErr.name, 'AbortError')
    assert.equal(abortedAtFrame, 6)
    const killedPids = Array.isArray(abortErr.killedPids) ? abortErr.killedPids : []
    assert.ok(killedPids.length >= 2, `Expected >=2 killed PIDs, got ${JSON.stringify(killedPids)}`)
    assert.deepEqual(killedPids.filter(pid => !isPidDead(pid)), [])
    assert.ok(abortErr.tempDir, 'Expected AbortError to include tempDir metadata for cleanup verification')
    assert.equal(await pathExists(abortErr.tempDir), false, `Abort tempDir leaked: ${abortErr.tempDir}`)
    const cacheEntries = await readdir(join(abortCacheDir, 'scenes')).catch(() => [])
    assert.deepEqual(cacheEntries.filter(name => /tmp|partial/i.test(name)), [])
    assert.equal(await pathExists(join(abortOutDir, 'video.mp4')), false)
  } finally {
    await removeDirWithRetry(workRoot)
    assert.equal(await pathExists(workRoot), false, `Integration desktop workRoot leaked: ${workRoot}`)
  }
})

test('Task 6 MV3 extension WebCodecs passes 10s canvas, 10s DOM, abort@48, and 90s canvas AV-sync', { timeout: 360_000 }, async () => {
  const preflight = await getPreflight()
  assert.equal(
    preflight.extensionReady && Boolean(preflight.extensionBrowser?.path),
    true,
    `Cannot run MV3 WebCodecs integration check — no extension-capable browser passed preflight (NOT skipped/passed): ${formatProbeSummary(preflight)}`,
  )
  const browserPath = preflight.extensionBrowser.path
  const workRoot = await mkdtemp(join(tmpdir(), 'wechat-studio-phase0-int-mv3-'))

  try {
    // 1. 10s Canvas MV3 export
    const canvas10s = await runMv3Verification({
      browserPath,
      engine: 'canvas',
      durationSec: 10,
      runs: 1,
      outDir: join(workRoot, 'canvas-10s'),
    })
    assert.equal(canvas10s.status, 'PASS', `MV3 canvas10s failed: ${canvas10s.reason || JSON.stringify(canvas10s)}`)
    assert.equal(canvas10s.verify?.ok, true)
    assert.equal(canvas10s.verify?.frameCount, 240)
    assert.ok(canvas10s.verify?.maxAvSyncFrames <= PHASE0_THRESHOLDS.avSyncMaxErrorFrames)
    assert.ok(canvas10s.maxQueueBacklog <= PHASE0_THRESHOLDS.webcodecsMaxQueueBacklog)
    assert.ok(canvas10s.browserTreePeakRssMb <= PHASE0_THRESHOLDS.browserTreePeakRssMb10s)
    assert.deepEqual(canvas10s.cspViolations, [])
    assert.equal(canvas10s.stageTempDirRemoved, true)
    assert.equal(canvas10s.browserPidDead, true)

    // 2. 10s DOM foreignObject MV3 export
    const dom10s = await runMv3Verification({
      browserPath,
      engine: 'dom',
      durationSec: 10,
      runs: 1,
      outDir: join(workRoot, 'dom-10s'),
    })
    assert.equal(dom10s.status, 'PASS', `MV3 dom10s failed: ${dom10s.reason || JSON.stringify(dom10s)}`)
    assert.equal(dom10s.verify?.ok, true)
    assert.equal(dom10s.verify?.frameCount, 240)
    assert.ok(dom10s.verify?.maxAvSyncFrames <= PHASE0_THRESHOLDS.avSyncMaxErrorFrames)
    assert.deepEqual(dom10s.cspViolations, [])
    assert.equal(dom10s.stageTempDirRemoved, true)
    assert.equal(dom10s.browserPidDead, true)

    // 3. Mid-render abort at frame 48
    const abort48 = await runMv3Verification({
      browserPath,
      engine: 'canvas',
      durationSec: 10,
      abortAtFrame: 48,
      outDir: join(workRoot, 'abort-48'),
    })
    assert.equal(abort48.status, 'PASS', `MV3 abort@48 failed: ${abort48.reason || JSON.stringify(abort48)}`)
    assert.equal(abort48.abortedAtFrame, 48)
    assert.equal(abort48.encodersClosed, true)
    assert.equal(abort48.stageTempDirRemoved, true)
    assert.equal(abort48.browserPidDead, true)

    // 4. 90s Canvas MV3 stress & 18-marker AV-sync
    const canvas90s = await runMv3Verification({
      browserPath,
      engine: 'canvas',
      durationSec: 90,
      runs: 1,
      outDir: join(workRoot, 'canvas-90s'),
    })
    assert.equal(canvas90s.status, 'PASS', `MV3 canvas90s failed: ${canvas90s.reason || JSON.stringify(canvas90s)}`)
    assert.equal(canvas90s.verify?.ok, true)
    assert.equal(canvas90s.verify?.frameCount, 2160)
    assert.equal(canvas90s.verify?.detectedAudioMarkersSec?.length, 18)
    assert.equal(canvas90s.verify?.detectedVisualMarkersSec?.length, 18)
    assert.ok(canvas90s.verify?.maxAvSyncFrames <= PHASE0_THRESHOLDS.avSyncMaxErrorFrames)
    assert.ok(canvas90s.maxQueueBacklog <= PHASE0_THRESHOLDS.webcodecsMaxQueueBacklog)
    assert.ok(canvas90s.browserTreePeakRssMb <= PHASE0_THRESHOLDS.browserTreePeakRssMb90s)
    assert.deepEqual(canvas90s.cspViolations, [])
    assert.equal(canvas90s.stageTempDirRemoved, true)
    assert.equal(canvas90s.browserPidDead, true)
  } finally {
    await removeDirWithRetry(workRoot)
    assert.equal(await pathExists(workRoot), false, `Integration MV3 workRoot leaked: ${workRoot}`)
  }
})
