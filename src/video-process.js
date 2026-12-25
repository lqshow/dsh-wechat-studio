import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * Minimum Node.js version required for desktop headless video rendering
 * (CDP WebSocket client relies on built-in global WebSocket stabilized in Node >=22.4).
 * Non-video features remain supported on Node >=20.
 */
export const MIN_DESKTOP_RENDER_NODE = Object.freeze([22, 4, 0])

function parseNodeVersionTriplet(raw) {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(raw ?? '').trim())
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)]
}

function isVersionAtLeast(actual, minimum) {
  if (!actual) return false
  for (let i = 0; i < 3; i += 1) {
    if (actual[i] > minimum[i]) return true
    if (actual[i] < minimum[i]) return false
  }
  return true
}

/**
 * Verifies that the current Node.js runtime meets the desktop video render
 * requirements (`Node >=22.4` and global `WebSocket`). Throws an actionable
 * error when unsatisfied while leaving all non-video features on Node >=20.
 */
export function assertDesktopRenderRuntime({
  nodeVersion = process.versions.node,
  hasWebSocket = typeof globalThis.WebSocket === 'function',
} = {}) {
  const parsed = parseNodeVersionTriplet(nodeVersion)
  const versionOk = isVersionAtLeast(parsed, MIN_DESKTOP_RENDER_NODE)
  const wsOk = Boolean(hasWebSocket)

  if (versionOk && wsOk) return

  const requiredLabel = `${MIN_DESKTOP_RENDER_NODE[0]}.${MIN_DESKTOP_RENDER_NODE[1]}`
  const detectedLabel = String(nodeVersion || 'unknown')
  const reasons = []
  if (!versionOk) {
    reasons.push(`detected Node.js ${detectedLabel} (requires Node >=${requiredLabel})`)
  }
  if (!wsOk) {
    reasons.push('global WebSocket API is unavailable')
  }

  const err = new Error(
    `Desktop video rendering requires Node >=${requiredLabel} with built-in global WebSocket: ${reasons.join('; ')}. `
    + `Upgrade Node.js to >=${requiredLabel}.0 (or ensure WebSocket is not disabled). Non-video features continue to work on Node >=20.`,
  )
  err.code = 'ERR_VIDEO_RENDER_RUNTIME'
  throw err
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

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

export async function samplePidTreeRssMb(rootPid, { readPs = readPsSnapshot } = {}) {
  if (!Number.isInteger(rootPid) || rootPid <= 0) {
    return { pids: [], totalRssMb: 0 }
  }
  const stdout = await readPs()
  if (!stdout) return { pids: [], totalRssMb: 0 }
  return parsePsTreeOutput(stdout, rootPid)
}

export function createRssMonitor(getRootPids, intervalMs = 250, { readPs = readPsSnapshot } = {}) {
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
    const stdout = await readPs()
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

function isPidAlive(pid, killFn) {
  try {
    killFn(pid, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

function waitForChildExit(child, timeoutMs, sleepFn) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true)
  }
  let onExit = null
  let timer = null
  const exitPromise = new Promise(resolve => {
    onExit = () => resolve(true)
    child.once('exit', onExit)
  })
  const timeoutPromise = sleepFn === delay
    ? new Promise(resolve => {
        timer = setTimeout(() => resolve(false), timeoutMs)
        timer.unref?.()
      })
    : Promise.resolve(sleepFn(timeoutMs)).then(() => false)
  return Promise.race([
    exitPromise,
    timeoutPromise,
  ]).finally(() => {
    if (timer !== null) clearTimeout(timer)
    if (onExit) child.off?.('exit', onExit)
  })
}

/**
 * Gracefully terminates a spawned child and its entire process tree (SIGTERM -> SIGKILL).
 * On POSIX (`platform !== 'win32'`), always signals the process group `-child.pid` even
 * when `rootExited === true` so reparented/detached grandchildren are never orphaned.
 */
export async function killProcessTree(child, spawnState = null, {
  readPs = readPsSnapshot,
  killPid,
  killImpl,
  listPidsImpl = null,
  sleepImpl = delay,
  platform = process.platform,
  termTimeoutMs = 2000,
  killTimeoutMs = 1500,
} = {}) {
  if (!child || spawnState?.error || !Number.isInteger(child.pid) || child.pid <= 0 || child.pid === process.pid) return

  const killFn = killImpl ?? killPid ?? process.kill.bind(process)
  const rootExited = child.exitCode !== null || child.signalCode !== null
  const trackedPids = new Set()

  async function collectCurrentTree() {
    let pids = []
    if (typeof listPidsImpl === 'function') {
      const listed = await listPidsImpl(child.pid)
      pids = Array.isArray(listed) ? listed.filter(pid => Number.isInteger(pid) && pid > 0) : []
    } else {
      const stdout = await readPs()
      if (stdout) {
        pids = collectPidTrees(stdout, [child.pid]).pids
      }
    }
    for (const pid of pids) {
      if (pid !== process.pid && pid !== child.pid) {
        trackedPids.add(pid)
      }
    }
    return [...trackedPids].reverse()
  }

  function signalTree(signal, descendantPids) {
    let pgroupSignaled = false
    if (platform !== 'win32') {
      try {
        killFn(-child.pid, signal)
        pgroupSignaled = true
      } catch (err) {
        if (err?.code === 'EPERM') {
          pgroupSignaled = true
        }
      }
    }
    for (const pid of descendantPids) {
      if (pid === process.pid) continue
      try {
        killFn(pid, signal)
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
    return { pgroupSignaled }
  }

  const initialDescendants = await collectCurrentTree()
  if (rootExited && initialDescendants.length === 0 && platform === 'win32') return

  const { pgroupSignaled } = signalTree('SIGTERM', initialDescendants)

  if (rootExited && initialDescendants.length === 0 && !pgroupSignaled) {
    return
  }

  if (child.exitCode === null && child.signalCode === null) {
    await waitForChildExit(child, termTimeoutMs, sleepImpl)
  } else {
    const pgroupAliveNow = platform !== 'win32' && isPidAlive(-child.pid, killFn)
    const descendantsAliveNow = initialDescendants.some(pid => isPidAlive(pid, killFn))
    if (pgroupAliveNow || descendantsAliveNow) {
      await sleepImpl(termTimeoutMs)
    }
  }

  const remainingDescendants = await collectCurrentTree()
  const anyDescendantAlive = remainingDescendants.some(pid => isPidAlive(pid, killFn))
  const pgroupStillAlive = platform !== 'win32' && isPidAlive(-child.pid, killFn)
  const rootStillAlive = child.exitCode === null && child.signalCode === null

  if (rootStillAlive || anyDescendantAlive || pgroupStillAlive) {
    signalTree('SIGKILL', remainingDescendants)
    if (child.exitCode === null && child.signalCode === null) {
      await waitForChildExit(child, killTimeoutMs, sleepImpl)
    }
  }
}
