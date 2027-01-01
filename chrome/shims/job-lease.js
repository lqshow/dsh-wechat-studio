// Browser stand-in for src/job-lease.js: the same synchronous API, backed by localStorage so the
// studio tab and the side panel (same extension origin) see and exclude each other's jobs.
const HEARTBEAT_MS = 15_000
// Another page's lease stays live this long after its last heartbeat (src/job-lease.js REMOTE_HOST_TTL_MS):
// background tabs throttle timers, and pagehide already releases leases of closed pages.
const REMOTE_TTL_MS = 90_000
const PREFIX = 'ws-lease:'
const ID_SAFE_RE = /^[A-Za-z0-9_.:-]{1,120}$/
const PAGE_ID = globalThis.crypto.randomUUID()

let storage = null
const liveOwners = new Set()
const ownedKeys = new Map() // key -> { ownerId, jobId, timer }

function memoryStorage() {
  const map = new Map()
  return {
    getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k),
    key: i => [...map.keys()][i] ?? null, get length() { return map.size },
  }
}

export function setLeaseStorage(next) { storage = next }
const leaseStorage = () => storage ??= globalThis.localStorage ?? memoryStorage()

function leaseKey(storeRoot, articleId, scope) {
  const safeId = String(articleId ?? '').replace(/[^A-Za-z0-9_-]/g, '_')
  const safeScope = String(scope ?? '').replace(/[^A-Za-z0-9_.-]/g, '_')
  if (!safeId || !safeScope || !ID_SAFE_RE.test(safeId) || !ID_SAFE_RE.test(safeScope)) {
    throw new Error(`非法的任务租约标识：${articleId}/${scope}`)
  }
  return `${PREFIX}${storeRoot}:${safeId}:${safeScope}`
}

function readRecord(key) {
  try {
    return JSON.parse(leaseStorage().getItem(key))
  } catch {
    return null
  }
}

function isLeaseLive(record) {
  if (!record || typeof record !== 'object' || !record.ownerId) return false
  if (record.pageId === PAGE_ID) return liveOwners.has(record.ownerId)
  return Date.now() - Number(record.heartbeatAt || 0) <= REMOTE_TTL_MS
}

function readOrReclaim(key) {
  const raw = leaseStorage().getItem(key)
  if (raw === null) return null
  const record = readRecord(key)
  if (isLeaseLive(record)) return record
  // Re-check right before removing so a lease another page just wrote is never deleted.
  if (leaseStorage().getItem(key) === raw) leaseStorage().removeItem(key)
  return null
}

function release(key, ownerId, jobId) {
  const entry = ownedKeys.get(key)
  if (entry?.ownerId === ownerId && entry.jobId === jobId) {
    clearInterval(entry.timer)
    ownedKeys.delete(key)
  }
  const current = readRecord(key)
  if (current?.pageId === PAGE_ID && current.ownerId === ownerId && current.jobId === jobId) leaseStorage().removeItem(key)
}

export function createJobOwner() {
  const ownerId = globalThis.crypto.randomUUID()
  liveOwners.add(ownerId)
  return ownerId
}

export function disposeJobOwner(ownerId) {
  if (!ownerId) return
  liveOwners.delete(ownerId)
  for (const [key, entry] of ownedKeys) if (entry.ownerId === ownerId) release(key, entry.ownerId, entry.jobId)
}

globalThis.addEventListener?.('pagehide', () => {
  for (const [key, entry] of ownedKeys) release(key, entry.ownerId, entry.jobId)
})

/** Whether this page currently holds a live job lease (drives the beforeunload prompt). Not part of src/job-lease.js. */
export const holdsActiveJobLease = () => ownedKeys.size > 0

export function readActiveJobLeaseSync(storeRoot, articleId, scope, excludeOwnerId = null) {
  if (!storeRoot || !articleId || !scope) return null
  const record = readOrReclaim(leaseKey(storeRoot, articleId, scope))
  if (!record) return null
  if (excludeOwnerId && record.ownerId === excludeOwnerId) return null
  return record
}

export function hasAnyActiveJobLeaseSync(storeRoot) {
  if (!storeRoot) return false
  const s = leaseStorage()
  const prefix = `${PREFIX}${storeRoot}:`
  const keys = Array.from({ length: s.length }, (_, i) => s.key(i)).filter(k => k?.startsWith(prefix))
  return keys.some(key => readOrReclaim(key))
}

export function busyLeaseMessage(lease, fallbackLabel = '后台任务') {
  const label = lease?.label || fallbackLabel
  const hostName = lease?.host === 'antigravity' ? 'Antigravity' : lease?.host === 'dsh' ? 'DSH' : '另一个窗口'
  const subject = lease?.scope === 'newspic-work' ? '这份贴图作品' : lease?.scope === 'image-recovery' ? '这张图片' : '这篇稿件'
  return `${subject}正在 ${hostName} 执行「${label}」，请等待完成后再试。`
}

export function acquireJobLeaseSync(storeRoot, articleId, scope, {
  ownerId = null,
  host = 'dsh',
  label = '后台任务',
  kind = scope,
  jobId = globalThis.crypto.randomUUID(),
  heartbeatMs = HEARTBEAT_MS,
} = {}) {
  const key = leaseKey(storeRoot, articleId, scope)
  const effectiveOwner = ownerId || createJobOwner()
  const intervalMs = Math.max(50, Number(heartbeatMs) || HEARTBEAT_MS)
  const busy = active => Object.assign(new Error(busyLeaseMessage(active, label)), {
    status: 409, code: 'CROSS_HOST_JOB_BUSY', activeLease: active,
  })
  const active = readOrReclaim(key)
  if (active) throw busy(active)
  const record = {
    articleId, scope, kind, jobId, label, host,
    ownerId: effectiveOwner, pageId: PAGE_ID,
    startedAt: new Date().toISOString(), heartbeatAt: Date.now(),
  }
  leaseStorage().setItem(key, JSON.stringify(record))
  // Check-then-set is atomic here: Chrome runs every page of one extension (tab, side panel) in one renderer process
  // (process-per-site), so this synchronous block cannot interleave with another page's. The read-back only guards
  // against that assumption breaking; the sync API (src/job-lease.js) rules out Web Locks without an async rewrite.
  const written = readRecord(key)
  if (written?.ownerId !== effectiveOwner || written.jobId !== jobId) throw busy(written)

  const timer = setInterval(() => {
    const current = readRecord(key)
    if (current?.ownerId !== effectiveOwner || current.jobId !== jobId) return
    record.heartbeatAt = Date.now()
    leaseStorage().setItem(key, JSON.stringify(record))
  }, intervalMs)
  timer.unref?.()
  ownedKeys.set(key, { ownerId: effectiveOwner, jobId, timer })

  let released = false
  return {
    lease: record,
    release() {
      if (released) return
      released = true
      clearInterval(timer)
      release(key, effectiveOwner, jobId)
    },
  }
}
