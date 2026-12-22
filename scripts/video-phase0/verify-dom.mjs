import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findHeadlessBrowser } from '../../src/xhs-cli-export.js'
import { killProcessTree } from './env-preflight.mjs'
import { createPhase0Fixture } from './fixture.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

function delay(ms) {
  return new Promise(r => setTimeout(r, ms))
}

function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex')
}

async function fetchJson(url, options, timeoutMs = 3000) {
  try {
    const res = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

async function removeDirWithRetry(dirPath) {
  if (!dirPath) return
  for (let i = 0; i < 4; i += 1) {
    try {
      await rm(dirPath, { recursive: true, force: true })
      return
    } catch {
      await delay(150)
    }
  }
}

async function startStaticServer(rootDir) {
  const absRoot = resolve(rootDir)
  const server = createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      if (reqUrl.pathname === '/favicon.ico') {
        res.writeHead(204)
        res.end()
        return
      }
      const relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '') || 'stage-harness.html'
      const candidate = resolve(absRoot, relPath)
      if (candidate !== absRoot && !candidate.startsWith(absRoot + sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Forbidden')
        return
      }
      const body = await readFile(candidate)
      const mime = MIME_TYPES[extname(candidate).toLowerCase()] || 'application/octet-stream'
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
      })
      res.end(body)
    } catch (err) {
      const status = err?.code === 'ENOENT' ? 404 : 500
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(status === 404 ? 'Not Found' : 'Internal Server Error')
    }
  })

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', rejectPromise)
      resolvePromise()
    })
  })

  const addr = server.address()
  return {
    server,
    origin: `http://127.0.0.1:${addr.port}`,
    async close() {
      await new Promise(resolvePromise => server.close(() => resolvePromise()))
    },
  }
}

async function waitForDevToolsPort(child, profileDir, stderrRef, timeoutMs = 10000, spawnState = null) {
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
      // Not ready yet
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Browser exited early with code ${child.exitCode ?? child.signalCode}`)
    }
    await delay(100)
  }
  throw new Error(`Timed out waiting for DevTools port after ${timeoutMs}ms`)
}

function createCdpClient(wsUrl) {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Global WebSocket API is unavailable in this Node.js runtime')
  }
  const ws = new globalThis.WebSocket(wsUrl)
  const pending = new Map()
  const listeners = new Map()
  let nextId = 1
  let closed = false

  const openPromise = new Promise((resolvePromise, rejectPromise) => {
    const onOpen = () => {
      ws.removeEventListener('error', onError)
      resolvePromise()
    }
    const onError = (err) => {
      ws.removeEventListener('open', onOpen)
      rejectPromise(new Error(err?.message || 'CDP WebSocket connection error'))
    }
    ws.addEventListener('open', onOpen, { once: true })
    ws.addEventListener('error', onError, { once: true })
  })

  ws.addEventListener('message', (event) => {
    let msg
    try {
      msg = JSON.parse(String(event.data))
    } catch {
      return
    }
    if (typeof msg.id === 'number') {
      const entry = pending.get(msg.id)
      if (!entry) return
      pending.delete(msg.id)
      clearTimeout(entry.timer)
      if (msg.error) {
        entry.reject(new Error(`${entry.method}: ${msg.error.message || 'CDP error'}`))
      } else {
        entry.resolve(msg.result)
      }
      return
    }
    if (msg.method) {
      const set = listeners.get(msg.method)
      if (!set) return
      for (const handler of set) {
        try {
          handler(msg.params)
        } catch {
          // Ignore listener errors
        }
      }
    }
  })

  ws.addEventListener('close', () => {
    closed = true
    for (const [, entry] of pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error(`CDP WebSocket closed while awaiting ${entry.method}`))
    }
    pending.clear()
  })

  async function send(method, params = {}, timeoutMs = 15000) {
    await openPromise
    if (closed) throw new Error(`CDP WebSocket already closed before ${method}`)
    const id = nextId++
    return await new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        rejectPromise(new Error(`CDP command ${method} timed out after ${timeoutMs}ms`))
      }, timeoutMs)
      pending.set(id, { method, resolve: resolvePromise, reject: rejectPromise, timer })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  function on(method, handler) {
    let set = listeners.get(method)
    if (!set) {
      set = new Set()
      listeners.set(method, set)
    }
    set.add(handler)
    return () => set.delete(handler)
  }

  async function evaluate(expression, timeoutMs = 15000) {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }, timeoutMs)
    if (result?.exceptionDetails) {
      const desc = result.exceptionDetails.exception?.description
        || result.exceptionDetails.text
        || 'JS exception in stage page'
      throw new Error(desc)
    }
    return result?.result?.value
  }

  function close() {
    closed = true
    try {
      ws.close()
    } catch {
      // Ignore close errors
    }
  }

  return { send, on, evaluate, close, ready: openPromise }
}

async function capturePngBuffer(cdp, clip = null) {
  const params = { format: 'png', fromSurface: true }
  if (clip) {
    params.clip = {
      x: Math.max(0, Math.floor(clip.x)),
      y: Math.max(0, Math.floor(clip.y)),
      width: Math.max(1, Math.ceil(clip.width)),
      height: Math.max(1, Math.ceil(clip.height)),
      scale: 1,
    }
  }
  const res = await cdp.send('Page.captureScreenshot', params, 15000)
  return Buffer.from(res.data, 'base64')
}

async function readPixelFromPngInPage(cdp, pngBuffer, x = 0, y = 0) {
  const base64 = pngBuffer.toString('base64')
  return await cdp.evaluate(`(async () => {
    const img = new Image();
    img.src = 'data:image/png;base64,${base64}';
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(${x}, ${y}, 1, 1).data;
    return { r: data[0], g: data[1], b: data[2], a: data[3] };
  })()`)
}

async function waitTwoRafs(cdp) {
  await cdp.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
}

export async function verifyDomHybridStage({ env = process.env } = {}) {
  const browserPath = await findHeadlessBrowser(env)
  if (!browserPath) {
    throw new Error('Headless Chrome / Chromium binary not found (set CHROME_PATH or WECHAT_STUDIO_CHROME)')
  }

  const staticServer = await startStaticServer(SCRIPT_DIR)
  const profileDir = await mkdtemp(join(tmpdir(), 'wechat-studio-phase0-dom-'))
  let child = null
  let cdp = null
  const spawnState = { error: null }
  const stderrRef = { text: '' }
  const pageExceptions = []

  try {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--use-mock-keychain',
      '--password-store=basic',
      '--disable-sync',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      '--window-size=1080,1440',
      'about:blank',
    ]

    child = spawn(browserPath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
    })
    child.on('error', err => { spawnState.error = err })
    child.stderr.on('data', chunk => {
      stderrRef.text = (stderrRef.text + chunk.toString('utf8')).slice(-8192)
    })

    const port = await waitForDevToolsPort(child, profileDir, stderrRef, 10000, spawnState)
    const list = await fetchJson(`http://127.0.0.1:${port}/json/list`, undefined, 3000)
    const pageTarget = Array.isArray(list) ? list.find(t => t.type === 'page' && t.webSocketDebuggerUrl) : null
    if (!pageTarget) {
      throw new Error('No inspectable page target returned by Chrome DevTools /json/list')
    }

    cdp = createCdpClient(pageTarget.webSocketDebuggerUrl)
    await cdp.ready
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1080,
      height: 1440,
      deviceScaleFactor: 1,
      mobile: false,
    })

    cdp.on('Runtime.exceptionThrown', (params) => {
      const text = params?.exceptionDetails?.exception?.description
        || params?.exceptionDetails?.text
        || 'Unknown runtime exception'
      pageExceptions.push(text)
    })

    let loadResolve
    const loadPromise = new Promise((resolvePromise) => {
      loadResolve = resolvePromise
    })
    const offLoad = cdp.on('Page.loadEventFired', () => loadResolve(true))

    const harnessUrl = `${staticServer.origin}/stage-harness.html?engine=dom`
    await cdp.send('Page.navigate', { url: harnessUrl })
    await Promise.race([
      loadPromise,
      delay(10000).then(() => { throw new Error('Timed out waiting for stage-harness.html load event') }),
    ])
    offLoad()

    // Wait for dynamic import of stage-dom-hybrid.mjs to resolve or reject cleanly.
    await cdp.evaluate(`(async () => {
      if (!window.__phase0BootReady) throw new Error('window.__phase0BootReady missing');
      await window.__phase0BootReady;
      if (!window.__phase0Stage) throw new Error('window.__phase0Stage missing after boot');
      return true;
    })()`)

    const project = createPhase0Fixture({ durationSec: 10 })
    const initResult = await cdp.evaluate(`(async () => {
      const project = ${JSON.stringify(project)};
      window.__phase0Project = project;
      const res = await window.__phase0Stage.init(project, project.assets);
      return {
        rendererVersion: window.__phase0Stage.rendererVersion,
        init: res,
      };
    })()`)

    const fontsLoaded = Boolean(initResult?.init?.fontsLoaded)
    const imagesDecoded = Number(initResult?.init?.imagesDecoded ?? 0)

    // 1. Frame-0 determinism: pre-seek vs post-seek (s02_evidence @ 2.5s -> s01_hook @ 0.0s)
    await cdp.evaluate(`window.__phase0Stage.renderSceneAt('s01_hook', 0.0, { showSubtitles: true })`)
    await waitTwoRafs(cdp)
    const frame0PreBuf = await capturePngBuffer(cdp)
    const frame0PreHash = sha256Hex(frame0PreBuf)

    await cdp.evaluate(`window.__phase0Stage.renderSceneAt('s02_evidence', 2.5, { showSubtitles: true })`)
    await waitTwoRafs(cdp)

    await cdp.evaluate(`window.__phase0Stage.renderSceneAt('s01_hook', 0.0, { showSubtitles: true })`)
    await waitTwoRafs(cdp)
    const frame0PostBuf = await capturePngBuffer(cdp)
    const frame0PostHash = sha256Hex(frame0PostBuf)
    const frame0Deterministic = frame0PreHash === frame0PostHash

    // 2. Attribute-driven SVG & SMIL reverse-seek benchmark on s02_evidence: 1.0s -> 3.5s -> 1.0s
    const readSvgProbes = async () => cdp.evaluate(`(() => {
      const attrSvg = document.getElementById('attr-progress-svg');
      const attrRing = document.getElementById('attr-progress-ring');
      const smilSvg = document.getElementById('smil-probe');
      const smilBar = document.getElementById('smil-probe-bar');
      const smilDot = document.getElementById('smil-probe-dot');
      if (!attrSvg || !attrRing) throw new Error('Missing #attr-progress-svg or #attr-progress-ring');
      if (!smilSvg || !smilBar || !smilDot) throw new Error('Missing #smil-probe / #smil-probe-bar / #smil-probe-dot');
      const attrRect = attrSvg.getBoundingClientRect();
      const smilRect = smilSvg.getBoundingClientRect();
      return {
        attrRect: { x: attrRect.x, y: attrRect.y, width: attrRect.width, height: attrRect.height },
        attrStrokeDashoffset: attrRing.getAttribute('stroke-dashoffset'),
        attrStrokeDasharray: attrRing.getAttribute('stroke-dasharray'),
        smilRect: { x: smilRect.x, y: smilRect.y, width: smilRect.width, height: smilRect.height },
        smilCurrentTime: typeof smilSvg.getCurrentTime === 'function' ? smilSvg.getCurrentTime() : null,
        smilPaused: typeof smilSvg.animationsPaused === 'function' ? smilSvg.animationsPaused() : null,
        smilBarWidthAnim: smilBar.width?.animVal?.value ?? null,
        smilDotCxAnim: smilDot.cx?.animVal?.value ?? null,
        smilBarWidthAttr: smilBar.getAttribute('width'),
      };
    })()`)

    await cdp.evaluate(`window.__phase0Stage.renderSceneAt('s02_evidence', 1.0, { showSubtitles: true })`)
    await waitTwoRafs(cdp)
    const fwdState = await readSvgProbes()
    const attrFwdHash = sha256Hex(await capturePngBuffer(cdp, fwdState.attrRect))
    const smilFwdHash = sha256Hex(await capturePngBuffer(cdp, fwdState.smilRect))

    await cdp.evaluate(`window.__phase0Stage.renderSceneAt('s02_evidence', 3.5, { showSubtitles: true })`)
    await waitTwoRafs(cdp)
    const midState = await readSvgProbes()
    const attrMidHash = sha256Hex(await capturePngBuffer(cdp, midState.attrRect))
    const smilMidHash = sha256Hex(await capturePngBuffer(cdp, midState.smilRect))

    await cdp.evaluate(`window.__phase0Stage.renderSceneAt('s02_evidence', 1.0, { showSubtitles: true })`)
    await waitTwoRafs(cdp)
    const revState = await readSvgProbes()
    const attrRevHash = sha256Hex(await capturePngBuffer(cdp, revState.attrRect))
    const smilRevHash = sha256Hex(await capturePngBuffer(cdp, revState.smilRect))

    const attrMoved = attrMidHash !== attrFwdHash && fwdState.attrStrokeDashoffset !== midState.attrStrokeDashoffset
    const attrSvgReverseSeekExact = Boolean(
      attrMoved
      && fwdState.attrStrokeDashoffset === revState.attrStrokeDashoffset
      && attrFwdHash === attrRevHash,
    )

    const smilPixelMovedAtMid = smilMidHash !== smilFwdHash
    const smilMovedAtMid = Boolean(
      smilPixelMovedAtMid
      && typeof fwdState.smilBarWidthAnim === 'number'
      && typeof midState.smilBarWidthAnim === 'number'
      && Math.abs(midState.smilBarWidthAnim - fwdState.smilBarWidthAnim) > 1,
    )
    const smilAnimValMatch = Boolean(
      typeof fwdState.smilBarWidthAnim === 'number'
      && typeof revState.smilBarWidthAnim === 'number'
      && Math.abs(fwdState.smilBarWidthAnim - revState.smilBarWidthAnim) < 1e-3
      && typeof fwdState.smilDotCxAnim === 'number'
      && typeof revState.smilDotCxAnim === 'number'
      && Math.abs(fwdState.smilDotCxAnim - revState.smilDotCxAnim) < 1e-3,
    )
    const smilPixelMatch = smilFwdHash === smilRevHash
    const smilReverseSeekExact = Boolean(smilMovedAtMid && smilAnimValMatch && smilPixelMatch)

    // 3. Test foreignObject rasterizeToCanvas() truthfully
    const foreignObjectRasterize = await cdp.evaluate(`(async () => {
      if (typeof window.__phase0Stage.rasterizeToCanvas !== 'function') {
        return { ok: false, tainted: false, elapsedMs: 0, nonBlank: false, error: 'rasterizeToCanvas not exposed' };
      }
      window.__phase0Stage.renderSceneAt('s02_evidence', 1.0, { showSubtitles: true });
      return await window.__phase0Stage.rasterizeToCanvas();
    })()`)

    // 4. Verify top-right sync-flash indicator at (1060, 20) for 0.50s (ON) vs 0.70s (OFF)
    await cdp.evaluate(`window.__phase0Stage.renderSceneAt('s01_hook', 0.50, { showSubtitles: true })`)
    await waitTwoRafs(cdp)
    const flashOnPng = await capturePngBuffer(cdp, { x: 1059, y: 19, width: 3, height: 3 })
    const flashOnPixel = await readPixelFromPngInPage(cdp, flashOnPng, 1, 1)

    await cdp.evaluate(`window.__phase0Stage.renderSceneAt('s01_hook', 0.70, { showSubtitles: true })`)
    await waitTwoRafs(cdp)
    const flashOffPng = await capturePngBuffer(cdp, { x: 1059, y: 19, width: 3, height: 3 })
    const flashOffPixel = await readPixelFromPngInPage(cdp, flashOffPng, 1, 1)

    const onIsWhite = flashOnPixel.r >= 250 && flashOnPixel.g >= 250 && flashOnPixel.b >= 250
    const offIsDark = flashOffPixel.r < 80 && flashOffPixel.g < 80 && flashOffPixel.b < 80
    const syncFlashVerified = Boolean(onIsWhite && offIsDark)

    // 5. Measure avgFrameMs across 24 deterministic frames (renderSceneAt + synchronous layout flush)
    const perf = await cdp.evaluate(`(async () => {
      const domRoot = document.getElementById('stage-dom');
      const project = window.__phase0Project;
      const samples = [];
      const rafSamples = [];
      for (let i = 0; i < 24; i++) {
        const sceneIdx = i % project.scenes.length;
        const scene = project.scenes[sceneIdx];
        const localT = (i / 23) * scene.localDuration;
        const t0 = performance.now();
        window.__phase0Stage.renderSceneAt(scene.id, localT, { showSubtitles: true });
        void domRoot.offsetHeight;
        const t1 = performance.now();
        samples.push(t1 - t0);
        await new Promise(r => requestAnimationFrame(() => r()));
        rafSamples.push(performance.now() - t0);
      }
      const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
      return {
        avgRenderLayoutMs: Math.round(avg(samples) * 1000) / 1000,
        avgRafFrameMs: Math.round(avg(rafSamples) * 1000) / 1000,
      };
    })()`)

    const cspViolations = await cdp.evaluate('Array.isArray(window.__phase0CspViolations) ? window.__phase0CspViolations : []')

    const ok = Boolean(
      fontsLoaded
      && imagesDecoded >= 1
      && Array.isArray(cspViolations) && cspViolations.length === 0
      && pageExceptions.length === 0
      && frame0Deterministic
      && attrSvgReverseSeekExact
      && syncFlashVerified,
    )

    return {
      ok,
      rendererVersion: initResult?.rendererVersion ?? null,
      fontsLoaded,
      imagesDecoded,
      frame0Deterministic,
      attrSvgReverseSeekExact,
      smilReverseSeekExact,
      foreignObjectRasterize,
      syncFlashVerified,
      cspViolations,
      avgFrameMs: perf.avgRenderLayoutMs,
      avgRafFrameMs: perf.avgRafFrameMs,
      details: {
        frame0PreHash,
        frame0PostHash,
        attrSvg: {
          movedAtMid: attrMoved,
          forwardDashoffset: fwdState.attrStrokeDashoffset,
          midDashoffset: midState.attrStrokeDashoffset,
          reverseDashoffset: revState.attrStrokeDashoffset,
          pixelMatch: attrFwdHash === attrRevHash,
        },
        smilProbe: {
          movedAtMid: smilMovedAtMid,
          pixelMovedAtMid: smilPixelMovedAtMid,
          animValMatch: smilAnimValMatch,
          pixelMatch: smilPixelMatch,
          forward: {
            currentTime: fwdState.smilCurrentTime,
            paused: fwdState.smilPaused,
            barWidthAnim: fwdState.smilBarWidthAnim,
            dotCxAnim: fwdState.smilDotCxAnim,
          },
          mid: {
            currentTime: midState.smilCurrentTime,
            paused: midState.smilPaused,
            barWidthAnim: midState.smilBarWidthAnim,
            dotCxAnim: midState.smilDotCxAnim,
          },
          reverse: {
            currentTime: revState.smilCurrentTime,
            paused: revState.smilPaused,
            barWidthAnim: revState.smilBarWidthAnim,
            dotCxAnim: revState.smilDotCxAnim,
          },
        },
        syncFlash: {
          onPixelAt050s: flashOnPixel,
          offPixelAt070s: flashOffPixel,
        },
        pageExceptions,
      },
    }
  } finally {
    cdp?.close()
    await killProcessTree(child, spawnState)
    await removeDirWithRetry(profileDir)
    await staticServer.close().catch(() => {})
  }
}

const isMainModule = process.argv[1]
  ? import.meta.url === pathToFileURL(resolve(process.argv[1])).href
  : false

if (isMainModule) {
  try {
    const result = await verifyDomHybridStage()
    console.log(JSON.stringify(result, null, 2))
    if (!result.ok) {
      process.exitCode = 1
    }
  } catch (err) {
    console.error(err?.stack || err?.message || String(err))
    process.exitCode = 1
  }
}
