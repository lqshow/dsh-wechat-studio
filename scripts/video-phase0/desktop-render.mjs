import { execFile, spawn } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { findFfmpeg, findHeadlessBrowser } from '../../src/xhs-cli-export.js'
import { computeSceneCleanKey } from './cache-key.mjs'
import { PHASE0_THRESHOLDS, createRssMonitor, killProcessTree } from './env-preflight.mjs'
import {
  computeGlobalSyncMarkersSec,
  createPhase0Fixture,
  detectAudioMarkersSec,
  generateSyncBeepWav,
} from './fixture.mjs'

const execFileAsync = promisify(execFile)
const PHASE0_DIR = dirname(fileURLToPath(import.meta.url))

const FFPROBE_CANDIDATES = [
  '/opt/homebrew/bin/ffprobe',
  '/usr/local/bin/ffprobe',
  '/usr/bin/ffprobe',
]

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

const SYNC_BOX_SIZE = 40

function delay(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

function roundTo(value, digits = 3) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function createAbortError(message = 'Desktop video render aborted', metadata = {}) {
  const err = new Error(message)
  err.name = 'AbortError'
  err.killedPids = metadata.killedPids ?? []
  err.tempDir = metadata.tempDir ?? null
  return err
}

function isAbortError(err) {
  return err?.name === 'AbortError'
}

async function isExecutableFile(filePath) {
  if (!filePath) return false
  try {
    await access(filePath, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

async function fileExistsNonEmpty(filePath) {
  try {
    const info = await stat(filePath)
    return info.isFile() && info.size > 0
  } catch {
    return false
  }
}

async function findFfprobe(env = process.env, ffmpegPath = null) {
  const explicit = String(env?.FFPROBE_PATH || '').trim()
  if (explicit && await isExecutableFile(explicit)) return explicit
  if (ffmpegPath) {
    const sibling = join(dirname(ffmpegPath), 'ffprobe')
    if (await isExecutableFile(sibling)) return sibling
  }
  for (const candidate of FFPROBE_CANDIDATES) {
    if (await isExecutableFile(candidate)) return candidate
  }
  return null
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

async function atomicMoveFile(srcPath, destPath) {
  await mkdir(dirname(destPath), { recursive: true })
  try {
    await rename(srcPath, destPath)
    return
  } catch (err) {
    if (err?.code !== 'EXDEV') throw err
  }
  const stagedDest = join(
    dirname(destPath),
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`,
  )
  try {
    await copyFile(srcPath, stagedDest)
    await rename(stagedDest, destPath)
  } finally {
    await rm(stagedDest, { force: true }).catch(() => {})
    await rm(srcPath, { force: true }).catch(() => {})
  }
}

async function collectDescendantPids(rootPid) {
  if (!Number.isInteger(rootPid) || rootPid <= 0) return []
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid='], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 5000,
    })
    const childrenByPpid = new Map()
    const knownPids = new Set()
    for (const line of String(stdout || '').split(/\r?\n/)) {
      const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
      if (!match) continue
      const pid = Number(match[1])
      const ppid = Number(match[2])
      if (!Number.isInteger(pid) || pid <= 0) continue
      knownPids.add(pid)
      let children = childrenByPpid.get(ppid)
      if (!children) {
        children = []
        childrenByPpid.set(ppid, children)
      }
      children.push(pid)
    }
    const visited = new Set()
    if (!knownPids.has(rootPid)) return []
    const stack = [rootPid]
    visited.add(rootPid)
    while (stack.length > 0) {
      const current = stack.pop()
      const children = childrenByPpid.get(current)
      if (!children) continue
      for (const childPid of children) {
        if (!visited.has(childPid) && knownPids.has(childPid)) {
          visited.add(childPid)
          stack.push(childPid)
        }
      }
    }
    visited.delete(process.pid)
    return [...visited]
  } catch {
    return []
  }
}

async function killProcessTreeTracked(child, spawnState, killedPidSet) {
  if (!child || spawnState?.error || !Number.isInteger(child.pid) || child.pid <= 0) return
  const pidsBefore = await collectDescendantPids(child.pid)
  if (child.pid !== process.pid && (pidsBefore.length > 0 || (child.exitCode === null && child.signalCode === null))) {
    killedPidSet.add(child.pid)
  }
  for (const pid of pidsBefore) {
    killedPidSet.add(pid)
  }
  await killProcessTree(child, spawnState).catch(() => {})
}

function escapeConcatFilePath(filePath) {
  return String(filePath).replace(/'/g, "'\\''")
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

async function waitForDevToolsPort(child, profileDir, stderrRef, spawnState, signal, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw createAbortError()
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

async function waitForPageTarget(port, targetUrlPrefix, child, spawnState, signal, timeoutMs = 10000) {
  const listUrl = `http://127.0.0.1:${port}/json/list`
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw createAbortError()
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
    rejectAll(new Error('CDP WebSocket closed by renderer'))
    try {
      ws.close()
    } catch {
      // Ignore close errors
    }
  }

  return { send, evaluate, close }
}

function decodePngDataUrl(dataUrl) {
  const prefix = 'data:image/png;base64,'
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) {
    throw new Error(`Expected PNG data URL, got: ${String(dataUrl).slice(0, 64)}`)
  }
  return Buffer.from(dataUrl.slice(prefix.length), 'base64')
}

async function writeWithBackpressure(stream, buffer, signal) {
  if (signal?.aborted) throw createAbortError()
  if (stream.write(buffer)) return
  await new Promise((resolvePromise, rejectPromise) => {
    const onDrain = () => {
      cleanup()
      resolvePromise()
    }
    const onError = (err) => {
      cleanup()
      rejectPromise(err)
    }
    const onClose = () => {
      cleanup()
      rejectPromise(new Error('FFmpeg stdin closed unexpectedly'))
    }
    const onAbort = () => {
      cleanup()
      rejectPromise(createAbortError())
    }
    const cleanup = () => {
      stream.off('drain', onDrain)
      stream.off('error', onError)
      stream.off('close', onClose)
      signal?.removeEventListener('abort', onAbort)
    }
    stream.once('drain', onDrain)
    stream.once('error', onError)
    stream.once('close', onClose)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function waitForChildClose(child, spawnState, stderrRef, label) {
  if (spawnState.error) {
    throw new Error(`${label} failed to start: ${spawnState.error.message || String(spawnState.error)}`)
  }
  if (child.exitCode === null && child.signalCode === null) {
    await new Promise((resolvePromise) => {
      child.once('close', resolvePromise)
    })
  }
  if (spawnState.error) {
    throw new Error(`${label} failed: ${spawnState.error.message || String(spawnState.error)}`)
  }
  if (child.exitCode !== 0) {
    const detail = stderrRef.text.trim()
    throw new Error(`${label} exited with code ${child.exitCode ?? child.signalCode}${detail ? `: ${detail}` : ''}`)
  }
}

async function runFfmpegCommand(ffmpegPath, args, {
  label = 'FFmpeg',
  activeChildren,
  activePids,
  killedPids,
  signal,
} = {}) {
  if (signal?.aborted) throw createAbortError()
  const spawnState = { error: null }
  const stderrRef = { text: '' }
  const child = spawn(ffmpegPath, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: process.platform !== 'win32',
  })
  const entry = { child, spawnState }
  activeChildren?.add(entry)
  if (Number.isInteger(child.pid) && child.pid > 0) activePids?.add(child.pid)

  child.on('error', (err) => {
    spawnState.error = err
  })
  child.stderr.on('data', (chunk) => {
    stderrRef.text = (stderrRef.text + chunk.toString('utf8')).slice(-8192)
  })
  child.once('close', () => {
    activeChildren?.delete(entry)
    if (child.pid) activePids?.delete(child.pid)
  })

  try {
    await waitForChildClose(child, spawnState, stderrRef, label)
  } catch (err) {
    if (signal?.aborted) {
      await killProcessTreeTracked(child, spawnState, killedPids)
      throw createAbortError()
    }
    throw err
  }
}

function getSceneFrameCount(scene, fps) {
  return Math.max(1, Math.round(Number(scene.localDuration) * fps))
}

async function computeCanvasRendererVersion() {
  // Read lazily by opening the stage harness once inside Chrome.
  return 'canvas-0.1'
}

/**
 * Renders a Phase 0 project to `outDir/video.mp4` using a persistent headless Chrome CDP tab,
 * per-scene FFmpeg `image2pipe` caching in `cacheDir/scenes/<sceneCleanKey>.mp4`, and global
 * FFmpeg concat + sync-beep WAV mux.
 */
export async function renderDesktopVideo({
  project,
  engine = 'canvas',
  cacheDir,
  outDir,
  signal,
  browserPath = null,
  ffmpegPath = null,
  onProgress = null,
} = {}) {
  if (signal?.aborted) {
    throw createAbortError('Desktop video render aborted before start', { killedPids: [], tempDir: null })
  }
  if (!project || !Array.isArray(project.scenes) || project.scenes.length === 0) {
    throw new TypeError('project.scenes must be a non-empty array')
  }
  if (engine !== 'canvas' && engine !== 'dom') {
    throw new RangeError(`Unsupported engine "${engine}" (expected "canvas" or "dom")`)
  }
  if (!cacheDir || !outDir) {
    throw new TypeError('cacheDir and outDir are required')
  }

  const resolvedBrowser = browserPath || await findHeadlessBrowser()
  if (!resolvedBrowser) {
    throw new Error('No local headless Chrome / Chromium / Edge browser found')
  }
  const resolvedFfmpeg = ffmpegPath || await findFfmpeg()
  if (!resolvedFfmpeg) {
    throw new Error('No local FFmpeg binary found')
  }

  const startMs = performance.now()
  const width = Number(project.width) || 1080
  const height = Number(project.height) || 1440
  const fps = Number(project.fps) || 24
  const resolvedCacheDir = resolve(cacheDir)
  const resolvedOutDir = resolve(outDir)
  const scenesDir = join(resolvedCacheDir, 'scenes')
  await mkdir(scenesDir, { recursive: true })
  await mkdir(resolvedOutDir, { recursive: true })

  const tempDir = await mkdtemp(join(resolvedCacheDir, '.render-tmp-'))
  const profileDir = join(tempDir, 'chrome-profile')
  await mkdir(profileDir, { recursive: true })

  const killedPidSet = new Set()
  const activeFfmpegChildren = new Set()
  const activeFfmpegPids = new Set()
  let chromeChild = null
  const chromeSpawnState = { error: null }
  const chromeStderr = { text: '' }
  let server = null
  let cdp = null
  let browserRssMonitor = null
  let ffmpegRssMonitor = null
  let abortCleanupPromise = null
  let browserTreePeakRssMb = 0
  let ffmpegPeakRssMb = 0

  async function runAbortCleanup() {
    if (abortCleanupPromise) return abortCleanupPromise
    abortCleanupPromise = (async () => {
      cdp?.close()
      const ffmpegEntries = [...activeFfmpegChildren]
      await Promise.all([
        killProcessTreeTracked(chromeChild, chromeSpawnState, killedPidSet),
        ...ffmpegEntries.map(entry => killProcessTreeTracked(entry.child, entry.spawnState, killedPidSet)),
      ])
      await closeServer(server).catch(() => {})
      await removeDirWithRetry(tempDir)
    })()
    return abortCleanupPromise
  }

  function handleAbort() {
    runAbortCleanup().catch(() => {})
  }

  signal?.addEventListener('abort', handleAbort, { once: true })

  const cacheHits = []
  const cacheMisses = []
  const sceneKeys = {}
  const sceneMp4Paths = []
  let renderedFrames = 0
  let totalFrames = 0
  let rendererVersion = engine === 'canvas' ? await computeCanvasRendererVersion() : 'dom-hybrid-0.1'

  try {
    ffmpegRssMonitor = createRssMonitor(() => [...activeFfmpegPids], 100)
    browserRssMonitor = createRssMonitor(() => (chromeChild?.pid ? [chromeChild.pid] : []), 200)

    const staticServer = await startStaticServer(PHASE0_DIR)
    server = staticServer.server
    if (signal?.aborted) throw createAbortError()
    const targetUrl = `${staticServer.baseUrl}/stage-harness.html?engine=${engine}`

    const chromeArgs = [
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
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      `--window-size=${width},${height}`,
      `--user-data-dir=${profileDir}`,
      targetUrl,
    ]

    if (signal?.aborted) throw createAbortError()

    chromeChild = spawn(resolvedBrowser, chromeArgs, {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
    })
    chromeChild.on('error', (err) => {
      chromeSpawnState.error = err
    })
    chromeChild.stderr.on('data', (chunk) => {
      chromeStderr.text = (chromeStderr.text + chunk.toString('utf8')).slice(-8192)
    })

    const port = await waitForDevToolsPort(chromeChild, profileDir, chromeStderr, chromeSpawnState, signal, 10000)
    const target = await waitForPageTarget(port, `${staticServer.baseUrl}/stage-harness.html`, chromeChild, chromeSpawnState, signal, 10000)
    if (signal?.aborted) throw createAbortError()

    cdp = await connectCdp(target.webSocketDebuggerUrl, 10000)
    if (signal?.aborted) throw createAbortError()
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })

    const bootDeadline = Date.now() + 10000
    let hasBootPromise = false
    while (Date.now() < bootDeadline) {
      if (signal?.aborted) throw createAbortError()
      hasBootPromise = await cdp.evaluate('Boolean(window.__phase0BootReady)')
      if (hasBootPromise) break
      await delay(50)
    }
    if (!hasBootPromise) {
      throw new Error('stage-harness.html did not expose window.__phase0BootReady')
    }

    const bootInfo = await cdp.evaluate(
      'window.__phase0BootReady.then((api) => ({ engine: api.engine, rendererVersion: api.rendererVersion }))',
    )
    if (bootInfo?.rendererVersion) {
      rendererVersion = bootInfo.rendererVersion
    }

    // Compute cache keys using live stage rendererVersion so cache misses/hits match runtime exactly.
    const plannedScenes = []
    for (const scene of project.scenes) {
      const cleanKey = computeSceneCleanKey(scene, { rendererVersion, project })
      const finalSceneMp4 = join(scenesDir, `${cleanKey}.mp4`)
      const frameCount = getSceneFrameCount(scene, fps)
      const isHit = await fileExistsNonEmpty(finalSceneMp4)
      sceneKeys[scene.id] = cleanKey
      sceneMp4Paths.push(finalSceneMp4)
      totalFrames += frameCount
      plannedScenes.push({ scene, cleanKey, finalSceneMp4, frameCount, isHit })
      if (isHit) cacheHits.push(scene.id)
      else cacheMisses.push(scene.id)
    }

    if (cacheMisses.length > 0) {
      if (signal?.aborted) throw createAbortError()
      const projectJson = JSON.stringify(project)
      await cdp.evaluate(`window.__phase0Stage.init(${projectJson}, (${projectJson}).assets)`, 30000)

      for (const item of plannedScenes) {
        if (item.isHit) continue
        if (signal?.aborted) throw createAbortError()

        const partialSceneMp4 = join(tempDir, `${item.scene.id}-${item.cleanKey.slice(0, 12)}.partial.mp4`)
        const ffArgs = [
          '-y',
          '-hide_banner',
          '-loglevel', 'error',
          '-f', 'image2pipe',
          '-vcodec', 'png',
          '-framerate', String(fps),
          '-i', 'pipe:0',
          '-frames:v', String(item.frameCount),
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '18',
          '-bf', '0',
          '-g', String(fps),
          '-pix_fmt', 'yuv420p',
          '-fps_mode', 'cfr',
          '-r', String(fps),
          '-video_track_timescale', '90000',
          '-an',
          '-movflags', '+faststart',
          partialSceneMp4,
        ]

        const ffSpawnState = { error: null }
        const ffStderr = { text: '' }
        const ffChild = spawn(resolvedFfmpeg, ffArgs, {
          stdio: ['pipe', 'ignore', 'pipe'],
          detached: process.platform !== 'win32',
        })
        const ffEntry = { child: ffChild, spawnState: ffSpawnState }
        activeFfmpegChildren.add(ffEntry)
        if (Number.isInteger(ffChild.pid) && ffChild.pid > 0) activeFfmpegPids.add(ffChild.pid)

        ffChild.on('error', (err) => {
          ffSpawnState.error = err
        })
        ffChild.stdin.on('error', () => {
          // Handled via exit/abort paths to avoid unhandled EPIPE crashes
        })
        ffChild.stderr.on('data', (chunk) => {
          ffStderr.text = (ffStderr.text + chunk.toString('utf8')).slice(-8192)
        })
        ffChild.once('close', () => {
          activeFfmpegChildren.delete(ffEntry)
          if (ffChild.pid) activeFfmpegPids.delete(ffChild.pid)
        })

        const sceneIdJson = JSON.stringify(item.scene.id)
        try {
          for (let frameIdx = 0; frameIdx < item.frameCount; frameIdx += 1) {
            if (signal?.aborted) throw createAbortError()
            const localT = frameIdx / fps
            let pngBuffer

            if (engine === 'canvas') {
              const dataUrl = await cdp.evaluate(`(() => {
                window.__phase0Stage.renderSceneAt(${sceneIdJson}, ${localT}, { showSubtitles: true });
                return document.getElementById('stage-canvas').toDataURL('image/png');
              })()`, 30000)
              pngBuffer = decodePngDataUrl(dataUrl)
            } else {
              await cdp.evaluate(`(async () => {
                window.__phase0Stage.renderSceneAt(${sceneIdJson}, ${localT}, { showSubtitles: true });
                await new Promise(resolveRaf => requestAnimationFrame(() => requestAnimationFrame(resolveRaf)));
                return true;
              })()`, 30000)
              if (signal?.aborted) throw createAbortError()
              const shot = await cdp.send('Page.captureScreenshot', {
                format: 'png',
                clip: { x: 0, y: 0, width, height, scale: 1 },
                captureBeyondViewport: true,
              }, 30000)
              if (!shot?.data) {
                throw new Error(`Page.captureScreenshot returned empty payload for ${item.scene.id} frame ${frameIdx}`)
              }
              pngBuffer = Buffer.from(shot.data, 'base64')
            }

            if (signal?.aborted) throw createAbortError()
            await writeWithBackpressure(ffChild.stdin, pngBuffer, signal)
            renderedFrames += 1
            onProgress?.({
              sceneId: item.scene.id,
              frameIdx,
              sceneFrameCount: item.frameCount,
              renderedFrames,
              totalFrames,
            })
          }

          ffChild.stdin.end()
          await waitForChildClose(ffChild, ffSpawnState, ffStderr, `FFmpeg scene encode (${item.scene.id})`)
          if (signal?.aborted) throw createAbortError()
          await atomicMoveFile(partialSceneMp4, item.finalSceneMp4)
        } catch (err) {
          await killProcessTreeTracked(ffChild, ffSpawnState, killedPidSet)
          await rm(partialSceneMp4, { force: true }).catch(() => {})
          throw err
        }
      }
    }

    if (signal?.aborted) throw createAbortError()

    // Level 2: global FFmpeg concat + sync-beep WAV mux
    const concatListPath = join(tempDir, 'concat.txt')
    const concatText = sceneMp4Paths.map(p => `file '${escapeConcatFilePath(resolve(p))}'`).join('\n') + '\n'
    await writeFile(concatListPath, concatText, 'utf8')

    const totalDurationSec = totalFrames / fps
    const markerTimesSec = computeGlobalSyncMarkersSec(project)
    const wavBytes = generateSyncBeepWav({
      durationSec: totalDurationSec,
      sampleRate: 44100,
      markerTimesSec,
    })
    const wavPath = join(tempDir, 'sync-audio.wav')
    await writeFile(wavPath, wavBytes)

    const partialOutMp4 = join(tempDir, 'video.partial.mp4')
    const finalOutMp4 = join(resolvedOutDir, 'video.mp4')

    await runFfmpegCommand(
      resolvedFfmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'concat',
        '-safe', '0',
        '-i', concatListPath,
        '-i', wavPath,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-ar', '44100',
        '-ac', '2',
        '-b:a', '192k',
        '-movflags', '+faststart',
        partialOutMp4,
      ],
      {
        label: 'FFmpeg global concat+mux',
        activeChildren: activeFfmpegChildren,
        activePids: activeFfmpegPids,
        killedPids: killedPidSet,
        signal,
      },
    )

    if (signal?.aborted) throw createAbortError()
    await atomicMoveFile(partialOutMp4, finalOutMp4)

    const browserRss = await browserRssMonitor.stop()
    const ffmpegRss = await ffmpegRssMonitor.stop()
    browserTreePeakRssMb = roundTo(browserRss.peakMb, 2)
    ffmpegPeakRssMb = roundTo(ffmpegRss.peakMb, 2)

    return {
      ok: true,
      engine,
      rendererVersion,
      mp4Path: finalOutMp4,
      cacheHits,
      cacheMisses,
      sceneKeys,
      sceneMp4Paths,
      totalFrames,
      renderedFrames,
      durationSec: roundTo(totalDurationSec, 3),
      expectedMarkerTimesSec: markerTimesSec,
      browserTreePeakRssMb,
      ffmpegPeakRssMb,
      elapsedMs: Math.round(performance.now() - startMs),
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      await runAbortCleanup()
      if (browserRssMonitor) await browserRssMonitor.stop().catch(() => {})
      if (ffmpegRssMonitor) await ffmpegRssMonitor.stop().catch(() => {})
      throw createAbortError('Desktop video render aborted', {
        killedPids: [...killedPidSet],
        tempDir,
      })
    }
    throw err
  } finally {
    signal?.removeEventListener('abort', handleAbort)
    if (browserRssMonitor) await browserRssMonitor.stop().catch(() => {})
    if (ffmpegRssMonitor) await ffmpegRssMonitor.stop().catch(() => {})
    if (abortCleanupPromise) {
      await abortCleanupPromise.catch(() => {})
    }
    // Always run idempotent cleanup so handles assigned during an in-flight startup abort cannot leak.
    cdp?.close()
    await Promise.all([
      killProcessTreeTracked(chromeChild, chromeSpawnState, killedPidSet),
      ...[...activeFfmpegChildren].map(entry => killProcessTreeTracked(entry.child, entry.spawnState, killedPidSet)),
    ])
    await closeServer(server).catch(() => {})
    await removeDirWithRetry(tempDir)
  }
}

function median(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

async function extractSyncBoxFrameMeans(ffmpegPath, mp4Path, width) {
  const cropX = Math.max(0, width - SYNC_BOX_SIZE)
  const frameBytes = SYNC_BOX_SIZE * SYNC_BOX_SIZE
  const args = [
    '-hide_banner',
    '-loglevel', 'error',
    '-i', mp4Path,
    '-vf', `crop=${SYNC_BOX_SIZE}:${SYNC_BOX_SIZE}:${cropX}:0,format=gray`,
    '-fps_mode', 'passthrough',
    '-f', 'rawvideo',
    'pipe:1',
  ]

  return await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(ffmpegPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const frameMeans = []
    let remainder = Buffer.alloc(0)
    let stderrText = ''

    child.on('error', rejectPromise)
    child.stderr.on('data', (chunk) => {
      stderrText = (stderrText + chunk.toString('utf8')).slice(-4096)
    })
    child.stdout.on('data', (chunk) => {
      const combined = remainder.length > 0 ? Buffer.concat([remainder, chunk]) : chunk
      let offset = 0
      while (offset + frameBytes <= combined.length) {
        let sum = 0
        const end = offset + frameBytes
        for (let i = offset; i < end; i += 1) {
          sum += combined[i]
        }
        frameMeans.push(sum / frameBytes)
        offset = end
      }
      remainder = offset < combined.length ? Buffer.from(combined.subarray(offset)) : Buffer.alloc(0)
    })
    child.once('close', (code) => {
      if (code !== 0) {
        rejectPromise(new Error(`FFmpeg sync-box extraction exited with code ${code}: ${stderrText.trim()}`))
        return
      }
      if (remainder.length !== 0) {
        rejectPromise(new Error(`Truncated rawvideo frame in sync-box pipe (${remainder.length} leftover bytes)`))
        return
      }
      resolvePromise(frameMeans)
    })
  })
}

const AV_SYNC_EPSILON_FRAMES = 1e-4

function detectVisualMarkersFromMeans(frameMeans, fps) {
  const baselineMean = median(frameMeans)
  const maxMean = frameMeans.length ? Math.max(...frameMeans) : 0
  // White (#FFFFFF) in limited-range YUV420p converts to gray ~235 (or ~255 full-range);
  // dark stage corner stays well below 100. Require both an absolute floor and clear jump.
  const threshold = Math.max(150, Math.min(200, baselineMean + 80))
  const onsetFrames = []
  let prevBright = false
  for (let i = 0; i < frameMeans.length; i += 1) {
    const isBright = frameMeans[i] >= threshold
    if (isBright && !prevBright) {
      onsetFrames.push(i)
    }
    prevBright = isBright
  }
  return {
    onsetFrames,
    detectedVisualMarkersSec: onsetFrames.map(frameIdx => roundTo(frameIdx / fps, 6)),
    flashStats: {
      baselineMean: roundTo(baselineMean, 2),
      maxMean: roundTo(maxMean, 2),
      threshold: roundTo(threshold, 2),
      sampledFrames: frameMeans.length,
    },
  }
}

export function evaluateSyncAlignment({
  expectedMarkerTimesSec = [],
  detectedAudioMarkersSec = [],
  visualOnsetFrames = [],
  detectedVisualMarkersSec = null,
  fps = 24,
  maxErrorFrames = PHASE0_THRESHOLDS.avSyncMaxErrorFrames,
} = {}) {
  const expectedMarkers = Array.isArray(expectedMarkerTimesSec) ? expectedMarkerTimesSec : []
  const visualSecList = Array.isArray(detectedVisualMarkersSec)
    ? detectedVisualMarkersSec
    : visualOnsetFrames.map(frameIdx => roundTo(frameIdx / fps, 6))
  const errors = []

  if (detectedAudioMarkersSec.length !== expectedMarkers.length) {
    errors.push(`Detected ${detectedAudioMarkersSec.length} audio markers, expected ${expectedMarkers.length}`)
  }
  if (visualSecList.length !== expectedMarkers.length) {
    errors.push(`Detected ${visualSecList.length} visual markers, expected ${expectedMarkers.length}`)
  }

  const pairCount = Math.min(expectedMarkers.length, detectedAudioMarkersSec.length, visualSecList.length)
  let maxAudioToVisualFrames = 0
  let maxAudioToExpectedFrames = 0
  let maxVisualToExpectedFrames = 0
  const markerPairs = []

  for (let i = 0; i < pairCount; i += 1) {
    const expectedSec = expectedMarkers[i]
    const audioSec = detectedAudioMarkersSec[i]
    const rawVisualSec = Number.isInteger(visualOnsetFrames[i])
      ? visualOnsetFrames[i] / fps
      : visualSecList[i]
    const visualSec = visualSecList[i]
    const avFrames = Math.abs(audioSec - rawVisualSec) * fps
    const audioExpFrames = Math.abs(audioSec - expectedSec) * fps
    const visualExpFrames = Math.abs(rawVisualSec - expectedSec) * fps
    if (avFrames > maxAudioToVisualFrames) maxAudioToVisualFrames = avFrames
    if (audioExpFrames > maxAudioToExpectedFrames) maxAudioToExpectedFrames = audioExpFrames
    if (visualExpFrames > maxVisualToExpectedFrames) maxVisualToExpectedFrames = visualExpFrames
    markerPairs.push({
      index: i,
      expectedSec,
      audioSec,
      visualSec,
      avDiffFrames: roundTo(avFrames, 4),
      audioToExpectedFrames: roundTo(audioExpFrames, 4),
      visualToExpectedFrames: roundTo(visualExpFrames, 4),
    })
  }

  const rawMaxAvSyncFrames = Math.max(
    maxAudioToVisualFrames,
    maxAudioToExpectedFrames,
    maxVisualToExpectedFrames,
  )
  const maxAvSyncFrames = roundTo(rawMaxAvSyncFrames, 4)
  if (expectedMarkers.length > 0 && pairCount === expectedMarkers.length) {
    if (rawMaxAvSyncFrames > maxErrorFrames + AV_SYNC_EPSILON_FRAMES) {
      errors.push(`AV sync error ${maxAvSyncFrames} frames exceeds limit ${maxErrorFrames}`)
    }
  } else if (expectedMarkers.length > 0) {
    errors.push('Incomplete marker pairing; cannot satisfy AV sync check')
  }

  return {
    ok: errors.length === 0,
    maxAudioToVisualFrames: roundTo(maxAudioToVisualFrames, 4),
    maxAudioToExpectedFrames: roundTo(maxAudioToExpectedFrames, 4),
    maxVisualToExpectedFrames: roundTo(maxVisualToExpectedFrames, 4),
    maxAvSyncFrames,
    markerPairs,
    errors,
  }
}

/**
 * Shared MP4 verifier reused by both Desktop FFmpeg renders and MV3 WebCodecs renders.
 * Checks container metadata via `ffprobe`, decoded audio pulse onsets via `detectAudioMarkersSec`,
 * and top-right 40x40 sync-flash visual onsets via an FFmpeg rawvideo crop pipe.
 */
export async function verifyOutputVideo({
  mp4Path,
  expectedFrames,
  expectedWidth = 1080,
  expectedHeight = 1440,
  expectedMarkerTimesSec = [],
  fps = 24,
  audioThreshold = 0.25,
  ffmpegPath = null,
  ffprobePath = null,
} = {}) {
  const resolvedFfmpeg = ffmpegPath || await findFfmpeg()
  if (!resolvedFfmpeg) throw new Error('No local FFmpeg binary found')
  const resolvedFfprobe = ffprobePath || await findFfprobe(process.env, resolvedFfmpeg)
  if (!resolvedFfprobe) throw new Error('No local ffprobe binary found')

  const { stdout: probeStdout } = await execFileAsync(
    resolvedFfprobe,
    [
      '-v', 'error',
      '-show_format',
      '-show_streams',
      '-count_frames',
      '-print_format', 'json',
      mp4Path,
    ],
    { maxBuffer: 8 * 1024 * 1024, timeout: 60000 },
  )

  const probe = JSON.parse(probeStdout || '{}')
  const streams = Array.isArray(probe.streams) ? probe.streams : []
  const videoStream = streams.find(s => s?.codec_type === 'video') || null
  const audioStream = streams.find(s => s?.codec_type === 'audio') || null

  const frameCount = Number(videoStream?.nb_read_frames ?? videoStream?.nb_frames ?? 0)
  const width = Number(videoStream?.width ?? 0)
  const height = Number(videoStream?.height ?? 0)
  const videoDuration = Number(videoStream?.duration)
  const formatDuration = Number(probe?.format?.duration)
  const durationSec = roundTo(
    Number.isFinite(videoDuration) && videoDuration > 0
      ? videoDuration
      : (Number.isFinite(formatDuration) ? formatDuration : 0),
    4,
  )
  const videoCodec = videoStream?.codec_name ?? null
  const audioCodec = audioStream?.codec_name ?? null
  const videoStartTimeSec = roundTo(Number(videoStream?.start_time) || 0, 4)

  const errors = []
  if (!videoStream) errors.push('Missing video stream')
  if (!audioStream) errors.push('Missing audio stream')
  if (expectedFrames !== undefined && frameCount !== expectedFrames) {
    errors.push(`Expected ${expectedFrames} frames, got ${frameCount}`)
  }
  if (expectedWidth !== undefined && width !== expectedWidth) {
    errors.push(`Expected width ${expectedWidth}, got ${width}`)
  }
  if (expectedHeight !== undefined && height !== expectedHeight) {
    errors.push(`Expected height ${expectedHeight}, got ${height}`)
  }

  let detectedAudioMarkersSec = []
  if (audioStream) {
    const wavTempDir = await mkdtemp(join(tmpdir(), 'wechat-studio-verify-wav-'))
    const wavPath = join(wavTempDir, 'decoded.wav')
    try {
      await execFileAsync(
        resolvedFfmpeg,
        [
          '-y',
          '-hide_banner',
          '-loglevel', 'error',
          '-i', mp4Path,
          '-vn',
          '-acodec', 'pcm_s16le',
          '-ar', '44100',
          '-ac', '2',
          wavPath,
        ],
        { maxBuffer: 4 * 1024 * 1024, timeout: 60000 },
      )
      const wavBuf = await readFile(wavPath)
      detectedAudioMarkersSec = detectAudioMarkersSec(
        new Uint8Array(wavBuf.buffer, wavBuf.byteOffset, wavBuf.byteLength),
        { threshold: audioThreshold },
      )
    } finally {
      await removeDirWithRetry(wavTempDir)
    }
  }

  let detectedVisualMarkersSec = []
  let visualOnsetFrames = []
  let flashStats = null
  if (videoStream && width >= SYNC_BOX_SIZE && height >= SYNC_BOX_SIZE) {
    const frameMeans = await extractSyncBoxFrameMeans(resolvedFfmpeg, mp4Path, width)
    const visual = detectVisualMarkersFromMeans(frameMeans, fps)
    visualOnsetFrames = visual.onsetFrames
    detectedVisualMarkersSec = visual.detectedVisualMarkersSec
    flashStats = visual.flashStats
    if (expectedFrames !== undefined && frameMeans.length !== expectedFrames) {
      errors.push(`Visual sync scan read ${frameMeans.length} frames, expected ${expectedFrames}`)
    }
  }

  const expectedMarkers = Array.isArray(expectedMarkerTimesSec) ? expectedMarkerTimesSec : []
  const syncResult = evaluateSyncAlignment({
    expectedMarkerTimesSec: expectedMarkers,
    detectedAudioMarkersSec,
    visualOnsetFrames,
    detectedVisualMarkersSec,
    fps,
    maxErrorFrames: PHASE0_THRESHOLDS.avSyncMaxErrorFrames,
  })
  errors.push(...syncResult.errors)

  return {
    ok: errors.length === 0,
    mp4Path,
    frameCount,
    width,
    height,
    durationSec,
    videoCodec,
    audioCodec,
    videoStartTimeSec,
    expectedMarkerTimesSec: expectedMarkers,
    detectedAudioMarkersSec,
    detectedVisualMarkersSec,
    maxAudioToVisualFrames: syncResult.maxAudioToVisualFrames,
    maxAudioToExpectedFrames: syncResult.maxAudioToExpectedFrames,
    maxVisualToExpectedFrames: syncResult.maxVisualToExpectedFrames,
    maxAvSyncFrames: syncResult.maxAvSyncFrames,
    markerPairs: syncResult.markerPairs,
    flashStats,
    errors,
  }
}

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

function isPidDead(pid) {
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

function arraysEqual(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * Runs all 4 Task 5 desktop renderer self-checks against real Chrome & FFmpeg:
 * 1. 10s 1080x1440@24fps (240f) for both `canvas` and `dom` with `verifyOutputVideo`
 * 2. Scene 2 headline edit -> cacheHits ['s01_hook', 's03_outro'], cacheMisses ['s02_evidence']
 * 3. Scene 1 duration edit (3.0s -> 5.0s) -> cacheHits includes ['s02_evidence', 's03_outro'], 288f, Scene 2 marker at 5.50s
 * 4. Mid-render AbortController.abort() -> AbortError, killed PIDs dead (ESRCH), tempDir removed
 */
export async function runDesktopSelfCheck() {
  const workRoot = await mkdtemp(join(tmpdir(), 'wechat-studio-phase0-desktop-check-'))
  const results = {
    ok: false,
    canvas10s: null,
    dom10s: null,
    scene2EditCache: null,
    scene1DurationShift: null,
    abortSafety: null,
    errors: [],
  }

  try {
    const baseProject = createPhase0Fixture({ durationSec: 10 })
    const expectedMarkers10s = computeGlobalSyncMarkersSec(baseProject)

    // Check 1a: Canvas 10s (240 frames)
    const canvasCacheDir = join(workRoot, 'cache-canvas')
    const canvasOutDir = join(workRoot, 'out-canvas-10s')
    const canvasRender = await renderDesktopVideo({
      project: baseProject,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: canvasOutDir,
    })
    const canvasVerify = await verifyOutputVideo({
      mp4Path: canvasRender.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers10s,
      fps: 24,
    })
    assertCondition(canvasVerify.ok, `Canvas 10s verification failed: ${canvasVerify.errors.join('; ')}`)
    assertCondition(canvasVerify.frameCount === 240, `Canvas frameCount ${canvasVerify.frameCount} !== 240`)
    assertCondition(canvasVerify.maxAvSyncFrames <= 1, `Canvas maxAvSyncFrames ${canvasVerify.maxAvSyncFrames} > 1`)
    results.canvas10s = {
      render: canvasRender,
      verify: canvasVerify,
    }

    // Check 1b: DOM 10s (240 frames)
    const domCacheDir = join(workRoot, 'cache-dom')
    const domOutDir = join(workRoot, 'out-dom-10s')
    const domRender = await renderDesktopVideo({
      project: baseProject,
      engine: 'dom',
      cacheDir: domCacheDir,
      outDir: domOutDir,
    })
    const domVerify = await verifyOutputVideo({
      mp4Path: domRender.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers10s,
      fps: 24,
    })
    assertCondition(domVerify.ok, `DOM 10s verification failed: ${domVerify.errors.join('; ')}`)
    assertCondition(domVerify.frameCount === 240, `DOM frameCount ${domVerify.frameCount} !== 240`)
    assertCondition(domVerify.maxAvSyncFrames <= 1, `DOM maxAvSyncFrames ${domVerify.maxAvSyncFrames} > 1`)
    results.dom10s = {
      render: domRender,
      verify: domVerify,
    }

    // Check 2: Scene 2 edit -> cacheHits ['s01_hook', 's03_outro'], cacheMisses ['s02_evidence']
    const scene2Edited = structuredClone(baseProject)
    scene2Edited.scenes[1].headline = '8192 卡集群二轮优化：吞吐再提 32%'
    const scene2Render = await renderDesktopVideo({
      project: scene2Edited,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: join(workRoot, 'out-canvas-scene2-edit'),
    })
    assertCondition(
      arraysEqual(scene2Render.cacheHits, ['s01_hook', 's03_outro']),
      `Scene 2 edit cacheHits mismatch: ${JSON.stringify(scene2Render.cacheHits)}`,
    )
    assertCondition(
      arraysEqual(scene2Render.cacheMisses, ['s02_evidence']),
      `Scene 2 edit cacheMisses mismatch: ${JSON.stringify(scene2Render.cacheMisses)}`,
    )
    const scene2Verify = await verifyOutputVideo({
      mp4Path: scene2Render.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: computeGlobalSyncMarkersSec(scene2Edited),
      fps: 24,
    })
    assertCondition(scene2Verify.ok, `Scene 2 edit verification failed: ${scene2Verify.errors.join('; ')}`)
    results.scene2EditCache = {
      render: scene2Render,
      verify: scene2Verify,
    }

    // Check 3: Scene 1 duration edit 3.0s -> 5.0s -> cacheHits includes s02_evidence & s03_outro, 288 frames, Scene 2 marker at 5.50s
    const shiftedProject = createPhase0Fixture({ durationSec: 10, scene1DurationSec: 5.0 })
    const expectedShiftedMarkers = computeGlobalSyncMarkersSec(shiftedProject)
    assertCondition(
      Math.abs(expectedShiftedMarkers[1] - 5.5) < 1e-6,
      `Expected shifted Scene 2 marker 5.50s, got ${expectedShiftedMarkers[1]}`,
    )
    const shiftedRender = await renderDesktopVideo({
      project: shiftedProject,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: join(workRoot, 'out-canvas-scene1-shift'),
    })
    assertCondition(
      shiftedRender.cacheHits.includes('s02_evidence') && shiftedRender.cacheHits.includes('s03_outro'),
      `Scene 1 duration shift cacheHits missing s02_evidence/s03_outro: ${JSON.stringify(shiftedRender.cacheHits)}`,
    )
    assertCondition(
      arraysEqual(shiftedRender.cacheMisses, ['s01_hook']),
      `Scene 1 duration shift cacheMisses mismatch: ${JSON.stringify(shiftedRender.cacheMisses)}`,
    )
    const shiftedVerify = await verifyOutputVideo({
      mp4Path: shiftedRender.mp4Path,
      expectedFrames: 288,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedShiftedMarkers,
      fps: 24,
    })
    assertCondition(shiftedVerify.ok, `Scene 1 shift verification failed: ${shiftedVerify.errors.join('; ')}`)
    assertCondition(shiftedVerify.frameCount === 288, `Shifted frameCount ${shiftedVerify.frameCount} !== 288`)
    assertCondition(
      Math.abs(shiftedVerify.detectedAudioMarkersSec[1] - 5.5) <= 1 / 24,
      `Shifted audio marker[1] ${shiftedVerify.detectedAudioMarkersSec[1]}s not within 1 frame of 5.50s`,
    )
    assertCondition(
      Math.abs(shiftedVerify.detectedVisualMarkersSec[1] - 5.5) <= 1 / 24,
      `Shifted visual marker[1] ${shiftedVerify.detectedVisualMarkersSec[1]}s not within 1 frame of 5.50s`,
    )
    results.scene1DurationShift = {
      render: shiftedRender,
      verify: shiftedVerify,
    }

    // Check 4: Mid-render AbortController.abort()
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

    assertCondition(abortErr !== null, 'Abort test unexpectedly resolved instead of rejecting')
    assertCondition(abortErr.name === 'AbortError', `Expected AbortError, got ${abortErr.name}: ${abortErr.message}`)
    const killedPids = Array.isArray(abortErr.killedPids) ? abortErr.killedPids : []
    assertCondition(killedPids.length >= 2, `Expected >=2 killed PIDs (Chrome + FFmpeg), got ${JSON.stringify(killedPids)}`)
    const alivePids = killedPids.filter(pid => !isPidDead(pid))
    assertCondition(alivePids.length === 0, `Leaked alive PIDs after abort: ${JSON.stringify(alivePids)}`)
    const tempDirStillExists = abortErr.tempDir ? await pathExists(abortErr.tempDir) : false
    assertCondition(!tempDirStillExists, `Abort tempDir was not removed: ${abortErr.tempDir}`)
    const sceneCacheEntries = await readdir(join(abortCacheDir, 'scenes')).catch(() => [])
    const partialEntries = sceneCacheEntries.filter(name => /tmp|partial/i.test(name))
    assertCondition(partialEntries.length === 0, `Corrupt partial files left in cacheDir/scenes: ${JSON.stringify(partialEntries)}`)
    const outExists = await pathExists(join(abortOutDir, 'video.mp4'))
    assertCondition(!outExists, 'Partial output video.mp4 should not exist after abort')

    results.abortSafety = {
      ok: true,
      abortedAtFrame,
      errorName: abortErr.name,
      killedPids,
      alivePids,
      tempDirRemoved: !tempDirStillExists,
      sceneCacheEntries,
      partialEntries,
      outputExists: outExists,
    }

    // Check 5: Exact 1-frame visual offset at fps=24 (frameIdx=13 vs 0.500s) must NOT false-fail
    const oneFrameLag = evaluateSyncAlignment({
      expectedMarkerTimesSec: [0.5],
      detectedAudioMarkersSec: [0.5],
      visualOnsetFrames: [13],
      fps: 24,
    })
    assertCondition(oneFrameLag.ok, `Exact 1-frame visual offset falsely failed: ${oneFrameLag.errors.join('; ')}`)
    assertCondition(
      oneFrameLag.maxAvSyncFrames === 1 && oneFrameLag.maxVisualToExpectedFrames === 1,
      `Expected exact 1.0 frame error for frameIdx=13 vs 0.5s, got ${JSON.stringify(oneFrameLag)}`,
    )
    const twoFrameLag = evaluateSyncAlignment({
      expectedMarkerTimesSec: [0.5],
      detectedAudioMarkersSec: [0.5],
      visualOnsetFrames: [14],
      fps: 24,
    })
    assertCondition(!twoFrameLag.ok, '2-frame visual offset should fail sync check')
    results.syncRoundingBoundary = {
      ok: true,
      oneFrameLag,
      twoFrameLag,
    }

    // Check 6: Relative cacheDir and outDir must work cleanly with FFmpeg concat.txt
    const relCacheDir = relative(process.cwd(), canvasCacheDir)
    const relOutDir = relative(process.cwd(), join(workRoot, 'out-canvas-relative'))
    const relRender = await renderDesktopVideo({
      project: baseProject,
      engine: 'canvas',
      cacheDir: relCacheDir,
      outDir: relOutDir,
    })
    assertCondition(
      arraysEqual(relRender.cacheHits, ['s01_hook', 's02_evidence', 's03_outro']),
      `Relative-path cacheHits mismatch: ${JSON.stringify(relRender.cacheHits)}`,
    )
    const relVerify = await verifyOutputVideo({
      mp4Path: relRender.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers10s,
      fps: 24,
    })
    assertCondition(relVerify.ok, `Relative-path verify failed: ${relVerify.errors.join('; ')}`)
    results.relativePathRender = {
      ok: true,
      relCacheDir,
      relOutDir,
      render: relRender,
      verify: relVerify,
    }

    results.ok = true
  } catch (err) {
    results.ok = false
    results.errors.push(err?.message || String(err))
  } finally {
    await removeDirWithRetry(workRoot)
  }

  return results
}

const isMainModule = process.argv[1]
  ? import.meta.url === pathToFileURL(resolve(process.argv[1])).href
  : false

if (isMainModule && process.argv.includes('--self-check')) {
  runDesktopSelfCheck()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2))
      if (!report.ok) {
        process.exitCode = 1
      }
    })
    .catch((err) => {
      console.error(JSON.stringify({ ok: false, errors: [err?.message || String(err)] }, null, 2))
      process.exitCode = 1
    })
}
