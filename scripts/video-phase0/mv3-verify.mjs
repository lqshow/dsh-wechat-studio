import { spawn } from 'node:child_process'
import { access, copyFile, mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as esbuild } from 'esbuild'
import { verifyOutputVideo } from './desktop-render.mjs'
import {
  PHASE0_THRESHOLDS,
  createRssMonitor,
  killProcessTree,
  runEnvPreflight,
} from './env-preflight.mjs'
import { computeGlobalSyncMarkersSec, createPhase0Fixture } from './fixture.mjs'

const PHASE0_DIR = dirname(fileURLToPath(import.meta.url))
const HARNESS_SRC_DIR = join(PHASE0_DIR, 'mv3-harness')
const TRANSFER_CHUNK_BYTES = 2 * 1024 * 1024

function delay(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

function roundTo(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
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

async function fetchJson(url, options = undefined, timeoutMs = 2000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...options, signal: controller.signal })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function waitForDevToolsPort(child, profileDir, stderrRef, spawnState, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (spawnState?.error) {
      throw new Error(`Browser failed to start: ${spawnState.error.message || String(spawnState.error)}`)
    }
    const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderrRef.text)
    if (match) return Number(match[1])
    try {
      const content = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')
      const port = Number(content.split(/\r?\n/)[0]?.trim())
      if (Number.isInteger(port) && port > 0) return port
    } catch {
      // Not written yet
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Browser exited early (${child.exitCode ?? child.signalCode}): ${stderrRef.text.trim()}`)
    }
    await delay(100)
  }
  throw new Error(`Timed out waiting for DevTools port after ${timeoutMs}ms`)
}

async function connectCdp(wsUrl, timeoutMs = 10000) {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Global WebSocket API is unavailable in this Node.js runtime')
  }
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

  async function evaluate(expression, cmdTimeoutMs = 30000) {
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

async function stageMv3Extension(extDir) {
  await mkdir(extDir, { recursive: true })
  const swJs = [
    'function openRunnerTab() {',
    "  chrome.tabs.create({ url: chrome.runtime.getURL('runner.html'), active: true }).catch(() => {});",
    '}',
    'chrome.runtime.onInstalled.addListener(openRunnerTab);',
    'chrome.runtime.onStartup.addListener(openRunnerTab);',
    '',
  ].join('\n')

  await Promise.all([
    copyFile(join(HARNESS_SRC_DIR, 'manifest.json'), join(extDir, 'manifest.json')),
    copyFile(join(HARNESS_SRC_DIR, 'runner.html'), join(extDir, 'runner.html')),
    writeFile(join(extDir, 'sw.js'), swJs, 'utf8'),
    esbuild({
      entryPoints: [join(HARNESS_SRC_DIR, 'runner.js')],
      outfile: join(extDir, 'runner.bundle.js'),
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'chrome120',
      minify: false,
      legalComments: 'none',
      logLevel: 'silent',
    }),
  ])
}

async function waitForExtensionRunnerTarget(port, child, spawnState, timeoutMs = 12000) {
  const listUrl = `http://127.0.0.1:${port}/json/list`
  const deadline = Date.now() + timeoutMs
  let extensionId = null
  let runnerTarget = null
  let seenSwAt = 0
  const triedOpening = new Set()

  while (Date.now() < deadline) {
    if (spawnState?.error || child.exitCode !== null || child.signalCode !== null) break
    const targets = await fetchJson(listUrl, undefined, 2000)
    if (Array.isArray(targets)) {
      for (const target of targets) {
        const url = String(target?.url || '')
        const match = /^chrome-extension:\/\/([a-z]{32})\/(.*)$/.exec(url)
        if (!match) continue
        const [, id, rest] = match
        if (rest === 'runner.html' || rest.startsWith('runner.html?') || rest.startsWith('runner.html#')) {
          extensionId = id
          runnerTarget = target
          break
        }
        if (rest === 'sw.js' && !extensionId) {
          extensionId = id
          seenSwAt = Date.now()
        }
      }
      if (runnerTarget) break
      if (extensionId && !triedOpening.has(extensionId) && Date.now() - seenSwAt >= 800) {
        triedOpening.add(extensionId)
        const runnerUrl = `chrome-extension://${extensionId}/runner.html`
        await fetchJson(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(runnerUrl)}`, { method: 'PUT' }, 2000)
      }
    }
    await delay(150)
  }

  return { extensionId, runnerTarget }
}

async function pullMp4FromPage(cdp, destPath) {
  const info = await cdp.evaluate('window.__phase0Mv3.getMp4Info()', 10000)
  if (!info?.available || !Number.isInteger(info.byteLength) || info.byteLength <= 0) {
    throw new Error(`No MP4 buffer available in extension page (${JSON.stringify(info)})`)
  }
  await mkdir(dirname(destPath), { recursive: true })
  const handle = await open(destPath, 'w')
  let bytesWritten = 0
  try {
    for (let offset = 0; offset < info.byteLength; offset += TRANSFER_CHUNK_BYTES) {
      const length = Math.min(TRANSFER_CHUNK_BYTES, info.byteLength - offset)
      const b64 = await cdp.evaluate(
        `window.__phase0Mv3.readMp4ChunkBase64(${offset}, ${length})`,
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
    await cdp.evaluate('window.__phase0Mv3.clearMp4()', 10000).catch(() => {})
  }
  if (bytesWritten !== info.byteLength) {
    throw new Error(`Transferred MP4 byte mismatch: wrote ${bytesWritten}, expected ${info.byteLength}`)
  }
  return bytesWritten
}

/**
 * Runs real Chrome MV3 extension WebCodecs verification against an extension-capable browser.
 * Truthfully returns `SKIPPED` or `FAIL` if browserPath is null or the extension page fails to load.
 */
export async function runMv3Verification({
  browserPath,
  engine = 'canvas',
  durationSec = 10,
  runs = 1,
  abortAtFrame = null,
  outDir,
} = {}) {
  if (!browserPath) {
    return {
      status: 'SKIPPED',
      supported: false,
      engine,
      durationSec,
      runs,
      reason: 'No extension-capable Chromium / Chrome for Testing browser binary supplied',
    }
  }
  if (engine !== 'canvas' && engine !== 'dom') {
    return {
      status: 'FAIL',
      supported: false,
      engine,
      durationSec,
      reason: `Unsupported engine "${engine}" (expected "canvas" or "dom")`,
    }
  }
  if (!outDir) {
    throw new TypeError('outDir is required')
  }

  const resolvedOutDir = resolve(outDir)
  await mkdir(resolvedOutDir, { recursive: true })

  const stageTempDir = await mkdtemp(join(tmpdir(), 'wechat-studio-phase0-mv3-'))
  const extDir = join(stageTempDir, 'ext')
  const profileDir = join(stageTempDir, 'profile')
  await mkdir(profileDir, { recursive: true })

  let child = null
  const spawnState = { error: null }
  const stderrRef = { text: '' }
  let cdp = null
  let rssMonitor = null
  let browserPid = null

  let result = null
  try {
    await stageMv3Extension(extDir)

    const args = [
      '--headless=new',
      '--enable-extensions',
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      `--user-data-dir=${profileDir}`,
      '--remote-debugging-port=0',
      '--enable-precise-memory-info',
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
      'about:blank',
    ]

    rssMonitor = createRssMonitor(() => (child?.pid ? [child.pid] : []), 200)
    child = spawn(browserPath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
    })
    browserPid = child.pid ?? null
    child.on('error', (err) => {
      spawnState.error = err
    })
    child.stderr.on('data', (chunk) => {
      stderrRef.text = (stderrRef.text + chunk.toString('utf8')).slice(-8192)
    })

    const port = await waitForDevToolsPort(child, profileDir, stderrRef, spawnState, 12000)
    const { extensionId, runnerTarget } = await waitForExtensionRunnerTarget(port, child, spawnState, 12000)

    if (!extensionId || !runnerTarget?.webSocketDebuggerUrl) {
      const stderrTail = stderrRef.text.trim().split(/\r?\n/).slice(-5).join(' | ')
      result = {
        status: 'FAIL',
        supported: false,
        browserPath,
        engine,
        durationSec,
        extensionId,
        reason: `Extension failed to load chrome-extension://<id>/runner.html${stderrTail ? `; stderr: ${stderrTail}` : ''}`,
      }
      return result
    }

    cdp = await connectCdp(runnerTarget.webSocketDebuggerUrl, 12000)
    await cdp.send('Runtime.enable')

    const bootDeadline = Date.now() + 10000
    let ready = false
    while (Date.now() < bootDeadline) {
      ready = await cdp.evaluate('Boolean(window.__phase0Mv3Ready)', 5000)
      if (ready) break
      await delay(100)
    }
    if (!ready) {
      result = {
        status: 'FAIL',
        supported: false,
        browserPath,
        extensionId,
        engine,
        durationSec,
        reason: `Loaded ${runnerTarget.url} but window.__phase0Mv3Ready never became true`,
      }
      return result
    }

    const pageHref = await cdp.evaluate('String(location.href || "")', 5000)
    if (!pageHref.startsWith(`chrome-extension://${extensionId}/runner.html`)) {
      result = {
        status: 'FAIL',
        supported: false,
        browserPath,
        extensionId,
        engine,
        durationSec,
        reason: `Unexpected runner URL: ${pageHref}`,
      }
      return result
    }

    const totalRuns = Math.max(1, Number(runs) || 1)
    const isAbortRun = Number.isInteger(abortAtFrame) && abortAtFrame >= 0
    const runReports = []
    const expectedFixture = createPhase0Fixture({ durationSec })
    const expectedMarkers = computeGlobalSyncMarkersSec(expectedFixture)
    const evalTimeoutMs = durationSec >= 90 ? 600_000 : 180_000

    for (let runIdx = 0; runIdx < totalRuns; runIdx += 1) {
      const saveMp4 = !isAbortRun && (runIdx === totalRuns - 1 || totalRuns === 1)
      const params = {
        engine,
        durationSec,
        abortAtFrame: isAbortRun ? abortAtFrame : null,
        saveMp4,
      }
      const runRes = await cdp.evaluate(
        `window.__phase0Mv3.run(${JSON.stringify(params)})`,
        evalTimeoutMs,
      )
      if (!runRes || typeof runRes !== 'object') {
        result = {
          status: 'FAIL',
          supported: true,
          browserPath,
          extensionId,
          pageHref,
          engine,
          durationSec,
          reason: `Harness run ${runIdx + 1} returned invalid result: ${JSON.stringify(runRes)}`,
        }
        return result
      }

      if (runRes.status === 'ABORTED') {
        runReports.push({ runIndex: runIdx + 1, ...runRes })
        break
      }

      if (runRes.status !== 'PASS') {
        runReports.push({ runIndex: runIdx + 1, ...runRes })
        const rss = await rssMonitor.stop()
        rssMonitor = null
        result = {
          status: 'FAIL',
          supported: true,
          browserPath,
          extensionId,
          pageHref,
          engine,
          durationSec,
          runs: runReports,
          browserTreePeakRssMb: roundTo(rss.peakMb, 2),
          reason: runRes.reason || `Harness run ${runIdx + 1} failed`,
        }
        return result
      }

      let mp4Path = null
      let verify = null
      if (saveMp4) {
        mp4Path = join(resolvedOutDir, `mv3-${engine}-${durationSec}s-run${runIdx + 1}.mp4`)
        const writtenBytes = await pullMp4FromPage(cdp, mp4Path)
        verify = await verifyOutputVideo({
          mp4Path,
          expectedFrames: expectedFixture.totalFrames,
          expectedWidth: expectedFixture.width,
          expectedHeight: expectedFixture.height,
          expectedMarkerTimesSec: expectedMarkers,
          fps: expectedFixture.fps,
        })
        runRes.mp4ByteLength = writtenBytes
      }

      runReports.push({
        runIndex: runIdx + 1,
        ...runRes,
        mp4Path,
        verify,
      })

      // Give V8 a brief idle tick between consecutive runs so GC can settle before next baseline.
      if (runIdx < totalRuns - 1) {
        await delay(150)
      }
    }

    const rss = await rssMonitor.stop()
    rssMonitor = null
    const browserTreePeakRssMb = roundTo(rss.peakMb, 2)
    const maxQueueBacklog = Math.max(0, ...runReports.map(r => r.maxQueueBacklog || 0))
    const peakJsHeapMb = roundTo(Math.max(0, ...runReports.map(r => r.peakJsHeapMb || 0)), 2)
    const cspViolations = runReports.flatMap(r => r.cspViolations || [])
    const lastRun = runReports[runReports.length - 1]
    const firstRun = runReports[0]

    const heapDeltaMb = (
      runReports.length >= 2
      && typeof firstRun.endJsHeapMb === 'number'
      && typeof lastRun.endJsHeapMb === 'number'
    )
      ? roundTo(lastRun.endJsHeapMb - firstRun.endJsHeapMb, 2)
      : null

    if (isAbortRun) {
      const ok = (
        lastRun.status === 'ABORTED'
        && lastRun.abortedAtFrame === abortAtFrame
        && lastRun.encodersClosed === true
        && cspViolations.length === 0
      )
      result = {
        status: ok ? 'PASS' : 'FAIL',
        supported: true,
        browserPath,
        extensionId,
        pageHref,
        engine,
        durationSec,
        mode: 'abort',
        abortedAtFrame: lastRun.abortedAtFrame,
        encodersClosed: lastRun.encodersClosed,
        maxQueueBacklog,
        peakJsHeapMb,
        browserTreePeakRssMb,
        cspViolations,
        runs: runReports,
        ...(ok ? {} : { reason: `Abort check did not meet expected state: ${JSON.stringify(lastRun)}` }),
      }
      return result
    }

    const errors = []
    if (cspViolations.length > 0) errors.push(`CSP violations detected: ${cspViolations.length}`)
    if (maxQueueBacklog > PHASE0_THRESHOLDS.webcodecsMaxQueueBacklog) {
      errors.push(`maxQueueBacklog ${maxQueueBacklog} > ${PHASE0_THRESHOLDS.webcodecsMaxQueueBacklog}`)
    }
    const rssLimit = durationSec >= 90
      ? PHASE0_THRESHOLDS.browserTreePeakRssMb90s
      : PHASE0_THRESHOLDS.browserTreePeakRssMb10s
    if (browserTreePeakRssMb !== null && browserTreePeakRssMb > rssLimit) {
      errors.push(`browserTreePeakRssMb ${browserTreePeakRssMb} > ${rssLimit}`)
    }
    if (lastRun?.verify && !lastRun.verify.ok) {
      errors.push(`verifyOutputVideo failed: ${lastRun.verify.errors.join('; ')}`)
    }
    if (heapDeltaMb !== null && runReports.length >= 5 && heapDeltaMb > PHASE0_THRESHOLDS.consecutive5xHeapDeltaMb) {
      errors.push(`consecutive5xHeapDeltaMb ${heapDeltaMb} > ${PHASE0_THRESHOLDS.consecutive5xHeapDeltaMb}`)
    }

    result = {
      status: errors.length === 0 ? 'PASS' : 'FAIL',
      supported: true,
      browserPath,
      extensionId,
      pageHref,
      engine,
      durationSec,
      runCount: runReports.length,
      videoCodec: lastRun?.videoCodec ?? null,
      videoLatencyMode: lastRun?.videoLatencyMode ?? null,
      audioCodec: lastRun?.audioCodec ?? null,
      firstVideoTimestampUs: lastRun?.firstVideoTimestampUs ?? null,
      firstAudioTimestampUs: lastRun?.firstAudioTimestampUs ?? null,
      mp4Path: lastRun?.mp4Path ?? null,
      mp4ByteLength: lastRun?.mp4ByteLength ?? null,
      maxQueueBacklog,
      peakJsHeapMb,
      heapDeltaMb,
      browserTreePeakRssMb,
      cspViolations,
      verify: lastRun?.verify ?? null,
      runs: runReports,
      errors,
      ...(errors.length > 0 ? { reason: errors.join('; ') } : {}),
    }
    return result
  } catch (err) {
    result = {
      status: 'FAIL',
      supported: false,
      browserPath,
      engine,
      durationSec,
      reason: err?.message || String(err),
    }
    return result
  } finally {
    if (rssMonitor) await rssMonitor.stop().catch(() => {})
    cdp?.close()
    await killProcessTree(child, spawnState).catch(() => {})
    await removeDirWithRetry(stageTempDir)
    if (browserPid && !isPidDead(browserPid)) {
      await delay(200)
    }
    if (result && typeof result === 'object') {
      result.stageTempDirRemoved = !(await pathExists(stageTempDir))
      result.browserPid = browserPid
      result.browserPidDead = isPidDead(browserPid)
    }
  }
}

/**
 * Runs live MV3 self-check suite:
 * 1. Env preflight browser discovery
 * 2. 10s Canvas WebCodecs export + verifyOutputVideo (240 frames, 3 markers)
 * 3. 5x consecutive 10s Canvas runs (heap & RSS deltas)
 * 4. Mid-render abort at frame 48 (clean encoder close, zero leaked dirs)
 * 5. Optional 10s DOM foreignObject probe (truthfully reported)
 * 6. 90s Canvas WebCodecs stress run + verifyOutputVideo (2160 frames, 18 markers)
 */
export async function runMv3SelfCheck() {
  const preflight = await runEnvPreflight(process.env)
  if (!preflight.extensionReady || !preflight.extensionBrowser?.path) {
    return {
      status: 'SKIPPED',
      supported: false,
      preflight: {
        extensionReady: preflight.extensionReady,
        extensionBrowser: preflight.extensionBrowser,
        extensionProbeResults: preflight.extensionProbeResults,
        blockers: preflight.blockers,
      },
      reason: preflight.blockers.join('; ') || 'No extension-capable Chromium found on host',
    }
  }

  const browserPath = preflight.extensionBrowser.path
  const workRoot = await mkdtemp(join(tmpdir(), 'wechat-studio-phase0-mv3-selfcheck-'))
  const report = {
    status: 'FAIL',
    supported: true,
    browser: preflight.extensionBrowser,
    canvas10s: null,
    consecutive5x10s: null,
    abortAtFrame48: null,
    dom10sProbe: null,
    canvas90s: null,
    workRootRemoved: false,
    errors: [],
  }

  try {
    // 1. 10s Canvas MV3 export
    report.canvas10s = await runMv3Verification({
      browserPath,
      engine: 'canvas',
      durationSec: 10,
      runs: 1,
      outDir: join(workRoot, 'canvas-10s'),
    })
    if (report.canvas10s.status !== 'PASS') {
      report.errors.push(`canvas10s: ${report.canvas10s.reason || report.canvas10s.status}`)
    }

    // 2. 5x consecutive 10s Canvas runs
    report.consecutive5x10s = await runMv3Verification({
      browserPath,
      engine: 'canvas',
      durationSec: 10,
      runs: 5,
      outDir: join(workRoot, 'canvas-5x10s'),
    })
    if (report.consecutive5x10s.status !== 'PASS') {
      report.errors.push(`consecutive5x10s: ${report.consecutive5x10s.reason || report.consecutive5x10s.status}`)
    }
    if (
      report.canvas10s?.browserTreePeakRssMb != null
      && report.consecutive5x10s?.browserTreePeakRssMb != null
    ) {
      const rssDelta = roundTo(
        report.consecutive5x10s.browserTreePeakRssMb - report.canvas10s.browserTreePeakRssMb,
        2,
      )
      report.consecutive5x10s.rssDeltaVsSingleMb = rssDelta
      if (rssDelta > PHASE0_THRESHOLDS.consecutive5xBrowserRssDeltaMb) {
        report.errors.push(`consecutive5xBrowserRssDeltaMb ${rssDelta} > ${PHASE0_THRESHOLDS.consecutive5xBrowserRssDeltaMb}`)
      }
    }

    // 3. Mid-render abort at frame 48
    report.abortAtFrame48 = await runMv3Verification({
      browserPath,
      engine: 'canvas',
      durationSec: 10,
      abortAtFrame: 48,
      outDir: join(workRoot, 'abort-48'),
    })
    if (report.abortAtFrame48.status !== 'PASS') {
      report.errors.push(`abortAtFrame48: ${report.abortAtFrame48.reason || report.abortAtFrame48.status}`)
    }
    if (report.abortAtFrame48.stageTempDirRemoved === false) {
      report.errors.push('abortAtFrame48: stageTempDir was not removed')
    }
    if (report.abortAtFrame48.browserPidDead === false) {
      report.errors.push(`abortAtFrame48: browser PID ${report.abortAtFrame48.browserPid} still alive`)
    }

    // 4. Optional 10s DOM foreignObject probe (truthful, non-fatal if DOM foreignObject fails/taints in MV3)
    report.dom10sProbe = await runMv3Verification({
      browserPath,
      engine: 'dom',
      durationSec: 10,
      runs: 1,
      outDir: join(workRoot, 'dom-10s'),
    })

    // 5. 90s Canvas stress run
    report.canvas90s = await runMv3Verification({
      browserPath,
      engine: 'canvas',
      durationSec: 90,
      runs: 1,
      outDir: join(workRoot, 'canvas-90s'),
    })
    if (report.canvas90s.status !== 'PASS') {
      report.errors.push(`canvas90s: ${report.canvas90s.reason || report.canvas90s.status}`)
    }

    report.status = report.errors.length === 0 ? 'PASS' : 'FAIL'
  } catch (err) {
    report.status = 'FAIL'
    report.errors.push(err?.message || String(err))
  } finally {
    await removeDirWithRetry(workRoot)
    report.workRootRemoved = !(await pathExists(workRoot))
  }

  return report
}

const isMainModule = process.argv[1]
  ? import.meta.url === pathToFileURL(resolve(process.argv[1])).href
  : false

if (isMainModule && process.argv.includes('--self-check')) {
  runMv3SelfCheck()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2))
      if (report.status === 'FAIL') {
        process.exitCode = 1
      }
    })
    .catch((err) => {
      console.error(JSON.stringify({ status: 'FAIL', errors: [err?.message || String(err)] }, null, 2))
      process.exitCode = 1
    })
}
