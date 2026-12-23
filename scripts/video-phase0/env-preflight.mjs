import { execFile, spawn } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { findFfmpeg, findHeadlessBrowser } from '../../src/xhs-cli-export.js'

const execFileAsync = promisify(execFile)

export const PHASE0_THRESHOLDS = Object.freeze({
  browserTreePeakRssMb10s: 1500,
  browserTreePeakRssMb90s: 2500,
  ffmpegPeakRssMb10s: 512,
  ffmpegPeakRssMb90s: 768,
  webcodecsMaxQueueBacklog: 16,
  consecutive5xHeapDeltaMb: 64,
  consecutive5xBrowserRssDeltaMb: 250,
  avSyncMaxErrorFrames: 1,
})

const STRICT_MV3_CSP = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"

const FFPROBE_CANDIDATES = [
  '/opt/homebrew/bin/ffprobe',
  '/usr/local/bin/ffprobe',
  '/usr/bin/ffprobe',
]

const CHROME_FOR_TESTING_PATHS = [
  '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  join(homedir(), 'Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
]

const CHROMIUM_PATHS = [
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  join(homedir(), 'Applications/Chromium.app/Contents/MacOS/Chromium'),
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
]

const EDGE_PATHS = [
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/microsoft-edge',
  '/usr/bin/microsoft-edge-stable',
]

const BRAVE_PATHS = [
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/brave-browser',
]

const BRANDED_CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
]

const CACHE_EXECUTABLE_NAMES = new Set([
  'Google Chrome for Testing',
  'Chromium',
  'chrome',
  'chrome-headless-shell',
])

const SKIP_DIRS = new Set(['Frameworks', 'Resources', 'Helpers', 'Libraries', 'locales', 'MEIPreload', 'WidevineCdm'])

function parsePsRows(psStdout) {
  const rssByPid = new Map()
  const childrenByPpid = new Map()
  const lines = String(psStdout || '').split(/\r?\n/)
  for (const line of lines) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line)
    if (!match) continue
    const pid = Number(match[1])
    const ppid = Number(match[2])
    const rssKb = Number(match[3])
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(ppid) || !Number.isFinite(rssKb)) {
      continue
    }
    rssByPid.set(pid, rssKb)
    let children = childrenByPpid.get(ppid)
    if (!children) {
      children = []
      childrenByPpid.set(ppid, children)
    }
    children.push(pid)
  }
  return { rssByPid, childrenByPpid }
}

function collectPidTrees(psStdout, rootPids) {
  const { rssByPid, childrenByPpid } = parsePsRows(psStdout)
  const visited = new Set()
  const stack = []
  for (const rootPid of rootPids) {
    if (Number.isInteger(rootPid) && rootPid > 0 && rssByPid.has(rootPid) && !visited.has(rootPid)) {
      visited.add(rootPid)
      stack.push(rootPid)
    }
  }
  let totalRssKb = 0
  while (stack.length > 0) {
    const current = stack.pop()
    totalRssKb += rssByPid.get(current) || 0
    const children = childrenByPpid.get(current)
    if (!children) continue
    for (const childPid of children) {
      if (!visited.has(childPid) && rssByPid.has(childPid)) {
        visited.add(childPid)
        stack.push(childPid)
      }
    }
  }
  return {
    pids: [...visited],
    totalRssMb: totalRssKb / 1024,
  }
}

export function parsePsTreeOutput(psStdout, rootPid) {
  if (!Number.isInteger(rootPid) || rootPid <= 0) {
    return { pids: [], totalRssMb: 0 }
  }
  return collectPidTrees(psStdout, [rootPid])
}

async function readPsSnapshot() {
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,rss='], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 5000,
    })
    return stdout
  } catch {
    return ''
  }
}

export async function samplePidTreeRssMb(rootPid) {
  if (!Number.isInteger(rootPid) || rootPid <= 0) {
    return { pids: [], totalRssMb: 0 }
  }
  const stdout = await readPsSnapshot()
  if (!stdout) return { pids: [], totalRssMb: 0 }
  return parsePsTreeOutput(stdout, rootPid)
}

export function createRssMonitor(getRootPids, intervalMs = 250) {
  const safeInterval = Math.max(25, Number(intervalMs) || 250)
  let peakMb = 0
  let lastMb = 0
  let samples = 0
  let stopped = false
  let inFlight = null

  async function takeSample({ ignoreEmptyAfterSamples = false } = {}) {
    let rawRoots = []
    try {
      const value = getRootPids?.()
      rawRoots = Array.isArray(value) ? value : []
    } catch {
      rawRoots = []
    }
    const validRoots = [...new Set(rawRoots.filter(pid => Number.isInteger(pid) && pid > 0))]
    if (validRoots.length === 0) {
      if (!ignoreEmptyAfterSamples || samples === 0) {
        samples += 1
        lastMb = 0
      }
      return
    }
    const stdout = await readPsSnapshot()
    const result = stdout ? collectPidTrees(stdout, validRoots) : { pids: [], totalRssMb: 0 }
    if (ignoreEmptyAfterSamples && samples > 0 && result.pids.length === 0) {
      return
    }
    samples += 1
    lastMb = result.totalRssMb
    if (result.totalRssMb > peakMb) {
      peakMb = result.totalRssMb
    }
  }

  function scheduleTick(ignoreEmptyAfterSamples = false) {
    if (inFlight) return inFlight
    inFlight = takeSample({ ignoreEmptyAfterSamples }).finally(() => {
      inFlight = null
    })
    return inFlight
  }

  scheduleTick(false)
  const timer = setInterval(() => {
    if (stopped) return
    scheduleTick(true)
  }, safeInterval)
  timer.unref?.()

  return {
    async stop() {
      stopped = true
      clearInterval(timer)
      if (inFlight) {
        await inFlight
      }
      await takeSample({ ignoreEmptyAfterSamples: true })
      return { peakMb, lastMb, samples }
    },
  }
}

export function evaluateThresholds(metrics = {}, thresholds = PHASE0_THRESHOLDS) {
  const results = []
  for (const [metric, limit] of Object.entries(thresholds)) {
    const value = metrics?.[metric]
    let status = 'SKIPPED'
    if (typeof value === 'number' && Number.isFinite(value) && typeof limit === 'number' && Number.isFinite(limit)) {
      status = value <= limit ? 'PASS' : 'FAIL'
    }
    results.push({
      metric,
      value: value ?? null,
      limit,
      status,
    })
  }
  return results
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

async function getToolVersion(binPath, args = ['-version']) {
  if (!binPath) return null
  try {
    const { stdout, stderr } = await execFileAsync(binPath, args, {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    })
    const firstLine = `${stdout || ''}\n${stderr || ''}`
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean)
    return firstLine || 'unknown'
  } catch {
    return 'unknown'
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

async function scanCacheExecutables(rootDir, { maxDepth = 5 } = {}) {
  const found = []
  async function walk(dir, depth) {
    if (depth > maxDepth) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        await walk(fullPath, depth + 1)
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        if (!CACHE_EXECUTABLE_NAMES.has(entry.name)) continue
        // Skip chromium headless shell when searching for extension-capable browsers,
        // because chrome-headless-shell does not load MV3 extensions.
        if (entry.name === 'chrome-headless-shell') continue
        if (await isExecutableFile(fullPath)) {
          found.push(fullPath)
        }
      }
    }
  }
  await walk(rootDir, 0)
  return found
}

function classifyBrowserKind(browserPath, version = '', explicitHint = null) {
  const lowerPath = String(browserPath || '').toLowerCase()
  const lowerVersion = String(version || '').toLowerCase()
  if (lowerPath.includes('google chrome for testing') || lowerVersion.includes('chrome for testing')) {
    return 'chrome-for-testing'
  }
  if (lowerPath.includes('ms-playwright')) {
    return 'playwright-chromium'
  }
  if (lowerPath.includes('puppeteer/chrome')) {
    return 'chrome-for-testing'
  }
  if (lowerPath.includes('microsoft edge') || lowerPath.includes('microsoft-edge')) {
    return 'edge'
  }
  if (lowerPath.includes('brave browser') || lowerPath.includes('brave-browser')) {
    return 'brave'
  }
  if (lowerPath.includes('chromium')) {
    return 'chromium'
  }
  if (explicitHint) return explicitHint
  return 'chrome'
}

export async function discoverExtensionBrowsers(env = process.env) {
  const home = env?.HOME || homedir()
  const puppeteerRoots = [
    env?.PUPPETEER_CACHE_DIR ? join(env.PUPPETEER_CACHE_DIR, 'chrome') : null,
    join(home, '.cache/puppeteer/chrome'),
    join(home, 'Library/Caches/puppeteer/chrome'),
  ].filter(Boolean)

  const playwrightRoots = [
    env?.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== '0'
      ? env.PLAYWRIGHT_BROWSERS_PATH
      : null,
    join(home, 'Library/Caches/ms-playwright'),
    join(home, '.cache/ms-playwright'),
  ].filter(Boolean)

  const candidates = []
  const explicit = String(env?.WECHAT_STUDIO_EXT_CHROME || '').trim()
  if (explicit) {
    candidates.push({ path: explicit, hint: null })
  }

  for (const root of puppeteerRoots) {
    for (const p of await scanCacheExecutables(root, { maxDepth: 5 })) {
      candidates.push({ path: p, hint: 'chrome-for-testing' })
    }
  }

  for (const root of playwrightRoots) {
    let entries = []
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      continue
    }
    const chromiumDirs = entries
      .filter(entry => entry.isDirectory() && /^chromium-\d+/i.test(entry.name))
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
    for (const entry of chromiumDirs) {
      for (const p of await scanCacheExecutables(join(root, entry.name), { maxDepth: 5 })) {
        candidates.push({ path: p, hint: 'playwright-chromium' })
      }
    }
  }

  for (const p of CHROME_FOR_TESTING_PATHS) candidates.push({ path: p, hint: 'chrome-for-testing' })
  const rodRoots = [join(home, '.cache/rod/browser')]
  for (const root of rodRoots) {
    for (const p of await scanCacheExecutables(root, { maxDepth: 5 })) {
      candidates.push({ path: p, hint: 'chromium' })
    }
  }
  for (const p of CHROMIUM_PATHS) candidates.push({ path: p, hint: 'chromium' })
  for (const p of EDGE_PATHS) candidates.push({ path: p, hint: 'edge' })
  for (const p of BRAVE_PATHS) candidates.push({ path: p, hint: 'brave' })
  for (const p of BRANDED_CHROME_PATHS) candidates.push({ path: p, hint: 'chrome' })

  const seen = new Set()
  const results = []
  for (const candidate of candidates) {
    if (!await isExecutableFile(candidate.path)) continue
    let canonical = resolve(candidate.path)
    try {
      canonical = await realpath(candidate.path)
    } catch {
      // Keep resolved path
    }
    if (seen.has(canonical)) continue
    seen.add(canonical)
    const version = await getToolVersion(candidate.path, ['--version'])
    const kind = classifyBrowserKind(candidate.path, version, candidate.hint)
    results.push({ path: candidate.path, kind, version })
  }
  return results
}

function delay(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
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

async function evaluateCdpExpression(wsUrl, expression, timeoutMs = 5000) {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Global WebSocket API is unavailable in this Node.js runtime')
  }
  return await new Promise((resolvePromise, rejectPromise) => {
    const ws = new globalThis.WebSocket(wsUrl)
    let settled = false
    const timer = setTimeout(() => {
      finish(() => rejectPromise(new Error(`CDP Runtime.evaluate timed out after ${timeoutMs}ms`)))
    }, timeoutMs)

    function finish(fn) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {
        // Ignore close errors
      }
      fn()
    }

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: {
          expression,
          returnByValue: true,
          awaitPromise: true,
        },
      }))
    })

    ws.addEventListener('message', event => {
      try {
        const msg = JSON.parse(String(event.data))
        if (msg.id !== 1) return
        if (msg.error) {
          finish(() => rejectPromise(new Error(msg.error.message || 'CDP error')))
          return
        }
        if (msg.result?.exceptionDetails) {
          finish(() => rejectPromise(new Error(msg.result.exceptionDetails.text || 'JS exception in probe page')))
          return
        }
        finish(() => resolvePromise(msg.result?.result?.value))
      } catch (err) {
        finish(() => rejectPromise(err))
      }
    })

    ws.addEventListener('error', err => {
      finish(() => rejectPromise(new Error(err?.message || 'CDP WebSocket error')))
    })

    ws.addEventListener('close', () => {
      if (!settled) {
        finish(() => rejectPromise(new Error('CDP WebSocket closed before response')))
      }
    })
  })
}

async function waitForDevToolsPort(child, profileDir, stderrRef, timeoutMs = 8000, spawnState = null) {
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
      throw new Error(`Browser exited early with code ${child.exitCode ?? child.signalCode}`)
    }
    await delay(100)
  }
  throw new Error(`Timed out waiting for DevTools port after ${timeoutMs}ms`)
}

function isPidAlive(pid, killPid) {
  try {
    killPid(pid, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

export async function killProcessTree(child, spawnState = null, {
  readPs = readPsSnapshot,
  killPid = process.kill.bind(process),
  platform = process.platform,
  termTimeoutMs = 2000,
  killTimeoutMs = 1500,
} = {}) {
  if (!child || spawnState?.error || !Number.isInteger(child.pid) || child.pid <= 0) return
  const rootExited = child.exitCode !== null || child.signalCode !== null
  const trackedPids = new Set()

  async function collectCurrentTree() {
    const stdout = await readPs()
    if (!stdout) return []
    const { pids } = collectPidTrees(stdout, [child.pid])
    for (const pid of pids) {
      if (pid !== process.pid && pid !== child.pid) {
        trackedPids.add(pid)
      }
    }
    return [...trackedPids].reverse()
  }

  function signalTree(signal, descendantPids) {
    if (platform !== 'win32') {
      try {
        killPid(-child.pid, signal)
      } catch {
        // Process group may already be gone
      }
    }
    for (const pid of descendantPids) {
      if (pid === process.pid) continue
      try {
        killPid(pid, signal)
      } catch {
        // Descendant may already be gone
      }
    }
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill(signal)
      } catch {
        // Process may already be gone
      }
    }
  }

  const initialDescendants = await collectCurrentTree()
  if (rootExited && initialDescendants.length === 0) return

  signalTree('SIGTERM', initialDescendants)

  if (child.exitCode === null && child.signalCode === null) {
    await Promise.race([
      new Promise(r => child.once('exit', () => r(true))),
      delay(termTimeoutMs).then(() => false),
    ])
  }

  const remainingDescendants = await collectCurrentTree()
  const anyDescendantAlive = remainingDescendants.some(pid => isPidAlive(pid, killPid))
  const rootStillAlive = child.exitCode === null && child.signalCode === null

  if (rootStillAlive || anyDescendantAlive) {
    signalTree('SIGKILL', remainingDescendants)
    if (child.exitCode === null && child.signalCode === null) {
      await Promise.race([
        new Promise(r => child.once('exit', () => r(true))),
        delay(killTimeoutMs),
      ])
    }
  }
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

export async function probeExtensionLoadSupport(browserPath) {
  const version = await getToolVersion(browserPath, ['--version'])
  if (!await isExecutableFile(browserPath)) {
    return {
      supported: false,
      browserPath,
      version,
      extensionId: null,
      probePageLoaded: false,
      reason: 'Browser binary does not exist or is not executable',
    }
  }

  const rootTemp = await mkdtemp(join(tmpdir(), 'wechat-studio-phase0-ext-probe-'))
  const extDir = join(rootTemp, 'ext')
  const profileDir = join(rootTemp, 'profile')
  let child = null
  const spawnState = { error: null }
  const stderrRef = { text: '' }

  try {
    const manifest = {
      manifest_version: 3,
      name: 'Phase 0 Extension Load Probe',
      version: '1.0.0',
      description: 'Minimal MV3 probe verifying --load-extension via CDP',
      content_security_policy: {
        extension_pages: STRICT_MV3_CSP,
      },
      background: {
        service_worker: 'sw.js',
        type: 'module',
      },
    }
    const probeHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase 0 Probe</title>
</head>
<body>
  <div id="probe-status">loading</div>
  <script src="probe.js"></script>
</body>
</html>
`
    const probeJs = [
      'window.__phase0ProbeOk = true;',
      "const el = document.getElementById('probe-status');",
      "if (el) el.textContent = 'ok';",
      '',
    ].join('\n')
    const swJs = [
      'function openProbeTab() {',
      "  chrome.tabs.create({ url: chrome.runtime.getURL('probe.html'), active: true }).catch(() => {});",
      '}',
      'chrome.runtime.onInstalled.addListener(openProbeTab);',
      'chrome.runtime.onStartup.addListener(openProbeTab);',
      '',
    ].join('\n')

    await Promise.all([
      mkdir(extDir, { recursive: true }),
      mkdir(profileDir, { recursive: true }),
    ])
    await Promise.all([
      writeFile(join(extDir, 'manifest.json'), JSON.stringify(manifest, null, 2)),
      writeFile(join(extDir, 'probe.html'), probeHtml),
      writeFile(join(extDir, 'probe.js'), probeJs),
      writeFile(join(extDir, 'sw.js'), swJs),
    ])

    const args = [
      '--headless=new',
      '--enable-extensions',
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      `--user-data-dir=${profileDir}`,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--use-mock-keychain',
      '--password-store=basic',
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-dev-shm-usage',
      'about:blank',
    ]

    child = spawn(browserPath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
    })
    child.on('error', err => {
      spawnState.error = err
    })
    child.stderr.on('data', chunk => {
      stderrRef.text = (stderrRef.text + chunk.toString('utf8')).slice(-8192)
    })

    const port = await waitForDevToolsPort(child, profileDir, stderrRef, 10000, spawnState)
    const listUrl = `http://127.0.0.1:${port}/json/list`
    const deadline = Date.now() + 8000
    let probeExtensionId = null
    let probeTarget = null
    const seenOtherIds = new Set()
    const triedOpeningIds = new Set()
    let seenSwAt = 0

    while (Date.now() < deadline) {
      if (child.exitCode !== null || spawnState.error) break
      const targets = await fetchJson(listUrl, undefined, 2000)
      if (Array.isArray(targets)) {
        for (const target of targets) {
          const url = String(target?.url || '')
          const match = /^chrome-extension:\/\/([a-z]{32})\/(.*)$/.exec(url)
          if (!match) continue
          const [, id, rest] = match
          if (rest === 'probe.html' || rest.startsWith('probe.html?') || rest.startsWith('probe.html#')) {
            probeExtensionId = id
            probeTarget = target
            break
          }
          if (rest === 'sw.js') {
            if (!probeExtensionId) {
              probeExtensionId = id
              seenSwAt = Date.now()
            }
          } else if (id !== probeExtensionId) {
            seenOtherIds.add(id)
          }
        }
        if (probeTarget) break
        if (probeExtensionId && !triedOpeningIds.has(probeExtensionId) && Date.now() - seenSwAt >= 1000) {
          triedOpeningIds.add(probeExtensionId)
          const probeUrl = `chrome-extension://${probeExtensionId}/probe.html`
          await fetchJson(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(probeUrl)}`, { method: 'PUT' }, 2000)
        }
      }
      await delay(150)
    }

    if (!probeExtensionId) {
      const stderrTail = stderrRef.text.trim().split(/\r?\n/).slice(-5).join(' | ')
      const otherNote = seenOtherIds.size > 0
        ? `; ignored unrelated/component extension target(s): ${[...seenOtherIds].join(', ')}`
        : ''
      return {
        supported: false,
        browserPath,
        version,
        extensionId: null,
        probePageLoaded: false,
        reason: `No probe extension target (probe.html or sw.js) appeared in CDP /json/list (browser likely ignored --load-extension)${otherNote}${stderrTail ? `; stderr: ${stderrTail}` : ''}`,
      }
    }

    if (!probeTarget?.webSocketDebuggerUrl) {
      return {
        supported: false,
        browserPath,
        version,
        extensionId: probeExtensionId,
        probePageLoaded: false,
        reason: `Probe extension ${probeExtensionId} registered sw.js, but chrome-extension://${probeExtensionId}/probe.html target never loaded`,
      }
    }

    const evalDeadline = Date.now() + 5000
    let lastEval = null
    let lastEvalErr = null
    while (Date.now() < evalDeadline) {
      try {
        lastEval = await evaluateCdpExpression(
          probeTarget.webSocketDebuggerUrl,
          '({ ok: window.__phase0ProbeOk === true, href: String(location.href || "") })',
          3000,
        )
        if (lastEval?.ok === true && lastEval.href.startsWith(`chrome-extension://${probeExtensionId}/probe.html`)) {
          return {
            supported: true,
            browserPath,
            version,
            extensionId: probeExtensionId,
            probePageLoaded: true,
            reason: `Loaded ${lastEval.href} and verified window.__phase0ProbeOk === true`,
          }
        }
      } catch (err) {
        lastEvalErr = err
      }
      await delay(150)
    }

    return {
      supported: false,
      browserPath,
      version,
      extensionId: probeExtensionId,
      probePageLoaded: false,
      reason: `probe.html opened for ${probeExtensionId} but window.__phase0ProbeOk verification failed (${lastEvalErr?.message || JSON.stringify(lastEval)})`,
    }
  } catch (err) {
    return {
      supported: false,
      browserPath,
      version,
      extensionId: null,
      probePageLoaded: false,
      reason: `Probe error: ${err?.message || String(err)}`,
    }
  } finally {
    await killProcessTree(child, spawnState)
    await removeDirWithRetry(rootTemp)
  }
}

export async function runEnvPreflight(env = process.env) {
  const nodeMajor = Number(String(process.versions?.node || '0').split('.')[0])
  const node = {
    version: process.version,
    execPath: process.execPath,
    ok: Number.isInteger(nodeMajor) && nodeMajor >= 20,
  }

  const ffmpegPath = await findFfmpeg(env)
  const ffmpegVersion = ffmpegPath ? await getToolVersion(ffmpegPath, ['-version']) : null
  const ffprobePath = await findFfprobe(env, ffmpegPath)
  const ffprobeVersion = ffprobePath ? await getToolVersion(ffprobePath, ['-version']) : null

  const desktopBrowserPath = await findHeadlessBrowser(env)
  const desktopBrowserVersion = desktopBrowserPath ? await getToolVersion(desktopBrowserPath, ['--version']) : null

  const extensionBrowsersFound = await discoverExtensionBrowsers(env)
  const extensionProbeResults = []
  let extensionBrowser = null

  for (const candidate of extensionBrowsersFound) {
    const probe = await probeExtensionLoadSupport(candidate.path)
    const entry = {
      ...probe,
      kind: candidate.kind,
    }
    extensionProbeResults.push(entry)
    if (probe.supported && probe.probePageLoaded) {
      extensionBrowser = {
        path: candidate.path,
        kind: candidate.kind,
        version: probe.version,
        extensionId: probe.extensionId,
        probePageLoaded: true,
        reason: probe.reason,
      }
      break
    }
  }

  const blockers = []
  if (!node.ok) blockers.push(`Node.js >=20 required, found ${node.version}`)
  if (!ffmpegPath) blockers.push('FFmpeg binary not found')
  if (!ffprobePath) blockers.push('ffprobe binary not found')
  if (!desktopBrowserPath) blockers.push('Desktop headless browser binary not found')
  if (!extensionBrowser) {
    blockers.push(
      extensionBrowsersFound.length === 0
        ? 'No browser binary found for MV3 --load-extension probe'
        : `No tested browser (${extensionProbeResults.length} tried) verified MV3 --load-extension loading chrome-extension://<id>/probe.html`,
    )
  }

  const desktopReady = Boolean(node.ok && ffmpegPath && ffprobePath && desktopBrowserPath)
  const extensionReady = Boolean(extensionBrowser && extensionBrowser.probePageLoaded)

  return {
    timestamp: new Date().toISOString(),
    platform: {
      os: process.platform,
      arch: process.arch,
    },
    node,
    ffmpeg: {
      path: ffmpegPath,
      version: ffmpegVersion,
      ok: Boolean(ffmpegPath),
    },
    ffprobe: {
      path: ffprobePath,
      version: ffprobeVersion,
      ok: Boolean(ffprobePath),
    },
    desktopBrowser: {
      path: desktopBrowserPath,
      version: desktopBrowserVersion,
      ok: Boolean(desktopBrowserPath),
    },
    extensionBrowsersFound,
    extensionProbeResults,
    extensionBrowser,
    desktopReady,
    extensionReady,
    status: desktopReady && extensionReady ? 'PASS' : 'BLOCKED',
    blockers,
    thresholds: PHASE0_THRESHOLDS,
  }
}

const isMainModule = process.argv[1]
  ? import.meta.url === pathToFileURL(resolve(process.argv[1])).href
  : false

if (isMainModule) {
  const report = await runEnvPreflight(process.env)
  console.log(JSON.stringify(report, null, 2))
  if (process.argv.includes('--strict') && report.status !== 'PASS') {
    process.exitCode = 1
  }
}
