import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findHeadlessBrowser } from '../../src/xhs-cli-export.js'
import { killProcessTree } from './env-preflight.mjs'
import { createPhase0Fixture } from './fixture.mjs'

const PHASE0_DIR = dirname(fileURLToPath(import.meta.url))

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
}

function delay(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

function sha256PngDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) {
    throw new Error(`Expected PNG data URL, got: ${String(dataUrl).slice(0, 64)}`)
  }
  const pngBytes = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64')
  const sha256 = createHash('sha256').update(pngBytes).digest('hex')
  return { sha256, bytes: pngBytes }
}

function startStaticServer(rootDir) {
  const absRoot = resolve(rootDir)
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer(async (req, res) => {
      try {
        const rawUrl = new URL(req.url || '/', 'http://127.0.0.1')
        const pathname = decodeURIComponent(rawUrl.pathname)
        if (pathname === '/favicon.ico') {
          res.writeHead(204)
          res.end()
          return
        }
        const relPath = pathname === '/' ? 'stage-harness.html' : pathname.replace(/^\/+/, '')
        const filePath = resolve(absRoot, relPath)
        if (filePath !== absRoot && !filePath.startsWith(absRoot + sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Forbidden')
          return
        }
        const content = await readFile(filePath)
        const mimeType = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream'
        res.writeHead(200, {
          'Content-Type': mimeType,
          'Cache-Control': 'no-store',
        })
        res.end(content)
      } catch (err) {
        if (err?.code === 'ENOENT' || err?.code === 'EISDIR') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Not found')
          return
        }
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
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

async function waitForDevToolsPort(child, profileDir, stderrRef, spawnState, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (spawnState.error) {
      throw new Error(`Browser failed to start: ${spawnState.error.message || String(spawnState.error)}`)
    }
    const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderrRef.text)
    if (match) return Number(match[1])
    try {
      const content = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')
      const port = Number(content.split(/\r?\n/)[0]?.trim())
      if (Number.isInteger(port) && port > 0) return port
    } catch {
      // DevToolsActivePort not written yet
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Browser exited early (${child.exitCode ?? child.signalCode}): ${stderrRef.text.trim()}`)
    }
    await delay(100)
  }
  throw new Error(`Timed out waiting for DevTools port after ${timeoutMs}ms`)
}

async function waitForPageTarget(port, targetUrlPrefix, child, spawnState, timeoutMs = 10000) {
  const listUrl = `http://127.0.0.1:${port}/json/list`
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (spawnState.error) throw spawnState.error
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Browser exited while waiting for target (${child.exitCode ?? child.signalCode})`)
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
      entry.reject(new Error(msg.error.message || 'CDP command error'))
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

  function send(method, params = {}, cmdTimeoutMs = 15000) {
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

  async function evaluate(expression, cmdTimeoutMs = 20000) {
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
      // Ignore close errors
    }
  }

  return { send, evaluate, close }
}

async function removeDirWithRetry(dirPath) {
  for (let i = 0; i < 4; i += 1) {
    try {
      await rm(dirPath, { recursive: true, force: true })
      return
    } catch {
      await delay(150)
    }
  }
}

function isPixelWhite(px) {
  return Boolean(px && px.r > 240 && px.g > 240 && px.b > 240 && px.a === 255)
}

function pixelsMatch(a, b, tolerance = 2) {
  if (!a || !b) return false
  return (
    Math.abs(a.r - b.r) <= tolerance
    && Math.abs(a.g - b.g) <= tolerance
    && Math.abs(a.b - b.b) <= tolerance
    && Math.abs(a.a - b.a) <= tolerance
  )
}

export async function verifyCanvasStage({ browserPath = null } = {}) {
  const resolvedBrowser = browserPath || await findHeadlessBrowser()
  if (!resolvedBrowser) {
    throw new Error('No local headless Chrome / Chromium / Edge browser found')
  }

  const { server, baseUrl } = await startStaticServer(PHASE0_DIR)
  const targetUrl = `${baseUrl}/stage-harness.html?engine=canvas`
  const profileDir = await mkdtemp(join(tmpdir(), 'video-phase0-verify-canvas-'))
  const spawnState = { error: null }
  const stderrRef = { text: '' }
  let child = null
  let cdp = null

  try {
    const args = [
      '--remote-debugging-port=0',
      '--headless=new',
      '--disable-gpu',
      '--use-mock-keychain',
      '--password-store=basic',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-dev-shm-usage',
      '--window-size=1080,1440',
      `--user-data-dir=${profileDir}`,
      targetUrl,
    ]

    child = spawn(resolvedBrowser, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
    })
    child.on('error', (err) => {
      spawnState.error = err
    })
    child.stderr.on('data', (chunk) => {
      stderrRef.text = (stderrRef.text + chunk.toString('utf8')).slice(-8192)
    })

    const port = await waitForDevToolsPort(child, profileDir, stderrRef, spawnState, 10000)
    const target = await waitForPageTarget(port, `${baseUrl}/stage-harness.html`, child, spawnState, 10000)
    cdp = await connectCdp(target.webSocketDebuggerUrl, 10000)
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')

    // Wait for stage-boot.mjs to attach window.__phase0BootReady
    const bootWaitDeadline = Date.now() + 10000
    let hasBootPromise = false
    while (Date.now() < bootWaitDeadline) {
      hasBootPromise = await cdp.evaluate('Boolean(window.__phase0BootReady)')
      if (hasBootPromise) break
      await delay(50)
    }
    if (!hasBootPromise) {
      throw new Error('stage-harness.html did not expose window.__phase0BootReady')
    }

    await cdp.evaluate('window.__phase0BootReady.then((api) => ({ engine: api.engine, rendererVersion: api.rendererVersion }))')

    const project = createPhase0Fixture({ durationSec: 10 })
    const projectJson = JSON.stringify(project)

    const report = await cdp.evaluate(`(async () => {
      const project = ${projectJson};
      const stage = window.__phase0Stage;
      const canvas = document.getElementById('stage-canvas');
      const ctx = canvas.getContext('2d');
      const readPixel = (x, y) => {
        const d = ctx.getImageData(x, y, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
      };

      const initResult = await stage.init(project, project.assets);

      // Check 2: Frame-0 immediately after init()
      const frame0MetaBefore = stage.renderSceneAt('s01_hook', 0.0, { showSubtitles: true });
      const frame0BeforeDataUrl = canvas.toDataURL('image/png');

      // Seek away to s02_evidence @ 2.5s and back to s01_hook @ 0.0s
      stage.renderSceneAt('s02_evidence', 2.5, { showSubtitles: true });
      const frame0MetaAfter = stage.renderSceneAt('s01_hook', 0.0, { showSubtitles: true });
      const frame0AfterDataUrl = canvas.toDataURL('image/png');

      // Check 3: Forward seek vs reverse seek on s02_evidence @ 1.0s
      stage.renderSceneAt('s02_evidence', 1.0, { showSubtitles: true });
      const forwardSeekDataUrl = canvas.toDataURL('image/png');
      stage.renderSceneAt('s02_evidence', 3.5, { showSubtitles: true });
      stage.renderSceneAt('s02_evidence', 1.0, { showSubtitles: true });
      const reverseSeekDataUrl = canvas.toDataURL('image/png');

      // Check 4: Sync flash pixel (1060, 20) at localT = 0.50s vs 0.70s
      const flashOnMeta = stage.renderSceneAt('s01_hook', 0.50, { showSubtitles: true });
      const syncFlashPixelOn = readPixel(1060, 20);
      const syncFlashNeighborOn = readPixel(1035, 20);
      const flashOffMeta = stage.renderSceneAt('s01_hook', 0.70, { showSubtitles: true });
      const syncFlashPixelOff = readPixel(1060, 20);

      // Benchmark pure renderSceneAt average frame time across 24 frames
      const benchFrames = 24;
      const t0 = performance.now();
      for (let i = 0; i < benchFrames; i++) {
        const scene = project.scenes[i % project.scenes.length];
        const localT = (i / benchFrames) * Math.max(0.5, scene.localDuration - 0.1);
        stage.renderSceneAt(scene.id, localT, { showSubtitles: true });
      }
      const avgFrameMs = (performance.now() - t0) / benchFrames;

      return {
        rendererVersion: stage.rendererVersion,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        initResult,
        frame0MetaBefore,
        frame0MetaAfter,
        frame0BeforeDataUrl,
        frame0AfterDataUrl,
        forwardSeekDataUrl,
        reverseSeekDataUrl,
        flashOnMeta,
        flashOffMeta,
        syncFlashPixelOn,
        syncFlashNeighborOn,
        syncFlashPixelOff,
        cspViolations: Array.isArray(window.__phase0CspViolations) ? window.__phase0CspViolations : [],
        avgFrameMs,
      };
    })()`, 30000)

    const f0Before = sha256PngDataUrl(report.frame0BeforeDataUrl)
    const f0After = sha256PngDataUrl(report.frame0AfterDataUrl)
    const fwd = sha256PngDataUrl(report.forwardSeekDataUrl)
    const rev = sha256PngDataUrl(report.reverseSeekDataUrl)

    const fontsLoaded = report.initResult?.fontsLoaded === true
    const imagesDecoded = Number(report.initResult?.imagesDecoded ?? 0)
    const frame0Deterministic = f0Before.sha256 === f0After.sha256 && f0Before.bytes.equals(f0After.bytes)
    const reverseSeekDeterministic = fwd.sha256 === rev.sha256 && fwd.bytes.equals(rev.bytes)
    const syncFlashVerified = (
      report.flashOnMeta?.syncFlashOn === true
      && report.flashOffMeta?.syncFlashOn === false
      && isPixelWhite(report.syncFlashPixelOn)
      && !isPixelWhite(report.syncFlashPixelOff)
      && pixelsMatch(report.syncFlashPixelOff, report.syncFlashNeighborOn, 2)
    )
    const cspViolations = report.cspViolations || []
    const avgFrameMs = Math.round(Number(report.avgFrameMs) * 100) / 100
    const ok = (
      fontsLoaded
      && imagesDecoded >= 1
      && frame0Deterministic
      && reverseSeekDeterministic
      && syncFlashVerified
      && cspViolations.length === 0
      && report.canvasWidth === 1080
      && report.canvasHeight === 1440
    )

    return {
      ok,
      rendererVersion: report.rendererVersion,
      fontsLoaded,
      imagesDecoded,
      frame0Deterministic,
      reverseSeekDeterministic,
      syncFlashVerified,
      cspViolations,
      avgFrameMs,
      frame0Sha256Before: f0Before.sha256,
      frame0Sha256After: f0After.sha256,
      forwardSeekSha256: fwd.sha256,
      reverseSeekSha256: rev.sha256,
      syncFlashPixelOn: report.syncFlashPixelOn,
      syncFlashPixelOff: report.syncFlashPixelOff,
      syncFlashNeighborOn: report.syncFlashNeighborOn,
    }
  } finally {
    cdp?.close()
    await killProcessTree(child, spawnState).catch(() => {})
    await closeServer(server).catch(() => {})
    await removeDirWithRetry(profileDir).catch(() => {})
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  verifyCanvasStage()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2))
      if (!result.ok) {
        process.exitCode = 1
      }
    })
    .catch((err) => {
      console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2))
      process.exitCode = 1
    })
}
