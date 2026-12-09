// IndexedDB-backed virtual filesystem exposing the subset of node:fs/promises that src/ uses.
import { Buffer } from 'buffer'
import { dirname, resolve } from './shims/path.js'

const DB_NAME = 'wechat-studio-vfs'
const STORE = 'entries'
const TEXT = new TextEncoder()

function fsError(code, syscall, path) {
  return Object.assign(new Error(`${code}: ${syscall} '${path}'`), { code, syscall, path, errno: code })
}

export function createMemoryIdbBackend() {
  const map = new Map()
  return {
    async get(path) { return map.get(path) },
    async put(entry) { map.set(entry.path, entry) },
    async del(path) { map.delete(path) },
    async list(prefix) { return [...map.values()].filter(e => e.path.startsWith(prefix)) },
    async clear() { map.clear() },
  }
}

export function createIdbBackend(indexedDB = globalThis.indexedDB) {
  let dbPromise
  const db = () => dbPromise ??= new Promise((ok, fail) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'path' })
    req.onsuccess = () => ok(req.result)
    req.onerror = () => fail(req.error)
  })
  const run = async (mode, fn) => {
    const store = (await db()).transaction(STORE, mode).objectStore(STORE)
    return new Promise((ok, fail) => {
      const req = fn(store)
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
  }
  return {
    get: path => run('readonly', s => s.get(path)),
    put: entry => run('readwrite', s => s.put(entry)),
    del: path => run('readwrite', s => s.delete(path)),
    list: async prefix => (await run('readonly', s => s.getAll())).filter(e => e.path.startsWith(prefix)),
    clear: () => run('readwrite', s => s.clear()),
  }
}

function makeStats(entry) {
  const dir = entry.kind === 'dir'
  return {
    ino: entry.ino, size: dir ? 0 : entry.size, mtimeMs: entry.mtimeMs, ctimeMs: entry.mtimeMs, mode: dir ? 0o40755 : 0o100644,
    isFile: () => !dir, isDirectory: () => dir, isSymbolicLink: () => false,
  }
}

const isUnder = (path, root) => path === root || path.startsWith(`${root}/`)

export function createVfs({ backend = createIdbBackend(), bundledFiles = {}, locks, channel, rootDir = '/' } = {}) {
  const tmp = createMemoryIdbBackend()
  const bundled = new Map(Object.entries(bundledFiles).map(([p, data], i) => {
    const bytes = typeof data === 'string' ? TEXT.encode(data) : data
    return [p, { path: p, kind: 'file', data: bytes, size: bytes.length, mtimeMs: 0, ino: i + 1 }]
  }))
  const bundledLayer = { get: async p => bundled.get(p), list: async prefix => [...bundled.values()].filter(e => e.path.startsWith(prefix)) }
  const layerOf = p => (isUnder(p, '/tmp') ? tmp : backend)
  const abs = p => resolve(rootDir, String(p))
  const readOnly = p => bundled.has(p) || [...bundled.keys()].some(k => k.startsWith(`${p}/`))
  const guard = (p, syscall) => { if (readOnly(p)) throw fsError('EACCES', syscall, p) }

  let lastIno = 0
  const nextIno = () => (lastIno = Math.max(lastIno + 1, Date.now() * 1000))
  const queues = new Map()
  const listeners = new Set()
  const ch = channel === undefined ? (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('wechat-studio-sync')) : channel
  ch?.unref?.()
  ch?.addEventListener('message', ev => listeners.forEach(fn => fn(ev.data)))

  const getEntry = async p => bundled.get(p) ?? await layerOf(p).get(p)
  const descendants = async p => (await Promise.all([backend, tmp, bundledLayer].map(l => l.list(`${p.replace(/\/$/, '')}/`)))).flat()
  async function statEntry(p, syscall) {
    const entry = await getEntry(p)
    if (entry) return entry
    if (p === '/' || (await descendants(p)).length) return { kind: 'dir', ino: 0, mtimeMs: 0, size: 0 }
    throw fsError('ENOENT', syscall, p)
  }
  const put = async (p, entry) => {
    await layerOf(p).put({ path: p, ino: nextIno(), mtimeMs: Date.now(), ...entry })
    vfs.notifyChange({ path: p })
  }
  const del = async p => { await layerOf(p).del(p); vfs.notifyChange({ path: p }) }

  const vfs = {
    async init() {},
    async readFile(path, options) {
      const p = abs(path)
      const entry = await statEntry(p, 'open')
      if (entry.kind === 'dir') throw fsError('EISDIR', 'read', p)
      const buf = Buffer.from(entry.data)
      const enc = typeof options === 'string' ? options : options?.encoding
      return enc ? buf.toString(enc) : buf
    },
    async writeFile(path, data, options) {
      const p = abs(path)
      guard(p, 'open')
      if ((await getEntry(p))?.kind === 'dir') throw fsError('EISDIR', 'open', p)
      const enc = typeof options === 'string' ? options : options?.encoding
      const bytes = typeof data === 'string' ? Uint8Array.from(Buffer.from(data, enc)) : Uint8Array.from(data)
      await put(p, { kind: 'file', data: bytes, size: bytes.length })
    },
    async mkdir(path, options) {
      const p = abs(path)
      guard(p, 'mkdir')
      const existing = await getEntry(p) ?? ((await descendants(p)).length ? { kind: 'dir' } : null)
      if (existing) {
        if (options?.recursive && existing.kind === 'dir') return undefined
        throw fsError('EEXIST', 'mkdir', p)
      }
      await put(p, { kind: 'dir', size: 0 })
      return options?.recursive ? p : undefined
    },
    async readdir(path, options) {
      const p = abs(path)
      if ((await statEntry(p, 'scandir')).kind !== 'dir') throw fsError('ENOTDIR', 'scandir', p)
      const prefix = `${p.replace(/\/$/, '')}/`
      const children = new Map()
      for (const e of await descendants(p)) {
        const rest = e.path.slice(prefix.length)
        const name = rest.split('/')[0]
        if (name && (rest !== name || !children.has(name))) children.set(name, rest === name ? e.kind : 'dir')
      }
      const names = [...children.keys()].sort()
      if (!options?.withFileTypes) return names
      return names.map(name => ({
        name, parentPath: p, path: p,
        isFile: () => children.get(name) === 'file', isDirectory: () => children.get(name) === 'dir', isSymbolicLink: () => false,
      }))
    },
    async stat(path) { return makeStats(await statEntry(abs(path), 'stat')) },
    async lstat(path) { return makeStats(await statEntry(abs(path), 'lstat')) },
    async realpath(path) { const p = abs(path); await statEntry(p, 'realpath'); return p },
    async access(path) { await statEntry(abs(path), 'access') },
    async rename(from, to) {
      const src = abs(from)
      const dst = abs(to)
      guard(src, 'rename'); guard(dst, 'rename')
      const entry = await getEntry(src)
      const moved = entry ? [entry] : []
      if (!entry || entry.kind === 'dir') moved.push(...await descendants(src))
      if (!moved.length) throw fsError('ENOENT', 'rename', src)
      for (const e of moved) {
        await del(e.path)
        await layerOf(dst).put({ ...e, path: dst + e.path.slice(src.length) })
      }
      vfs.notifyChange({ path: dst })
    },
    async unlink(path) {
      const p = abs(path)
      guard(p, 'unlink')
      const entry = await getEntry(p)
      if (!entry) throw fsError('ENOENT', 'unlink', p)
      if (entry.kind === 'dir') throw fsError('EISDIR', 'unlink', p)
      await del(p)
    },
    async rm(path, options) {
      const p = abs(path)
      guard(p, 'rm')
      const entry = await getEntry(p)
      const kids = await descendants(p)
      if (!entry && !kids.length) {
        if (options?.force) return
        throw fsError('ENOENT', 'rm', p)
      }
      if ((entry?.kind === 'dir' || kids.length) && !options?.recursive) throw fsError('EISDIR', 'rm', p)
      for (const e of [...kids, ...(entry ? [entry] : [])]) await del(e.path)
    },
    async copyFile(from, to, mode = 0) {
      const dst = abs(to)
      const src = await statEntry(abs(from), 'copyfile')
      if (mode & 1 && await getEntry(dst)) throw fsError('EEXIST', 'copyfile', dst)
      await vfs.writeFile(dst, src.data)
    },
    async open(path, flags = 'r') {
      const p = abs(path)
      if (flags.includes('x') && (await getEntry(p))) throw fsError('EEXIST', 'open', p)
      if (/[wxa]/.test(flags)) await vfs.writeFile(p, flags.includes('a') && await getEntry(p) ? await vfs.readFile(p) : '')
      else await statEntry(p, 'open')
      return {
        readFile: options => vfs.readFile(p, options),
        writeFile: data => vfs.writeFile(p, data),
        sync: async () => {},
        close: async () => {},
      }
    },
    async mkdtemp(prefix) {
      const p = abs(`${prefix}${Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(3))).toString('hex')}`)
      await vfs.mkdir(p, { recursive: true })
      return p
    },
    async listFiles(prefix = '/') {
      const entries = (await descendants(abs(prefix))).filter(e => e.kind === 'file')
      return entries.map(e => e.path).sort()
    },
    withLock(key, fn) {
      const name = `wechat-studio:${key}`
      const l = locks ?? globalThis.navigator?.locks
      if (l) return l.request(name, fn)
      const next = (queues.get(name) ?? Promise.resolve()).then(fn)
      queues.set(name, next.catch(() => {}))
      return next
    },
    notifyChange(detail) { ch?.postMessage(detail ?? {}) },
    subscribeChanges(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    async resetWorkspace() {
      await Promise.all([backend.clear(), tmp.clear()])
      vfs.notifyChange({ reset: true })
    },
  }
  return vfs
}

let defaultVfs
export const getDefaultVfs = () => defaultVfs ??= createVfs()
export const setDefaultVfs = vfs => { defaultVfs = vfs }
