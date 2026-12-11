// DSH / Antigravity half of workspace backup: the vfs shape src/backup.js expects, over a real directory.
// Virtual '/workspace/<rel>' maps to '<root>/<rel>'.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomicReplace } from './fs-json.js'
import { withFileLock } from './store.js'

const WS = '/workspace'
const SYNC_CONFIG_VFS_PATH = `${WS}/.sync-config.json`
const SYNC_CONFIG_LOCK_OPTIONS = { timeoutMs: 30_000, staleMs: 35_000 }
const STAGING = '.restore-staging'
// Stays in place across a swap: per-machine state (see isHostLocal in backup.js) and lock files other processes hold.
const keepInPlace = name => /^\.(?:jobs|restore-|antigravity-|sync-)/.test(name) || name.endsWith('.lock')

export function createDiskVfs(root) {
  const real = p => {
    if (p !== WS && !p.startsWith(`${WS}/`)) throw new Error(`非工作区路径：${p}`)
    return join(root, p.slice(WS.length))
  }
  async function walk(dir, out) {
    const items = await readdir(real(dir), { withFileTypes: true }).catch(err => { if (err.code === 'ENOENT') return []; throw err })
    for (const item of items) {
      const p = `${dir}/${item.name}`
      if (item.isDirectory()) await walk(p, out)
      else if (item.isFile()) out.push(p) // symlinks and specials never travel
    }
    return out
  }
  let queue = Promise.resolve()
  const diskVfs = {
    listFiles: dir => walk(dir, []),
    readFile: p => readFile(real(p)),
    writeFile: (p, data) => {
      if (p === SYNC_CONFIG_VFS_PATH) {
        const target = real(p)
        return withFileLock(`${target}.lock`, () => writeFileAtomicReplace(target, data, { mode: 0o600 }), SYNC_CONFIG_LOCK_OPTIONS)
      }
      return writeFile(real(p), data)
    },
    mkdir: (p, opts) => mkdir(real(p), opts),
    rm: (p, opts) => rm(real(p), opts),
    // One restore at a time in this process; cross-process safety is the store lock taken around the swap.
    withLock(_key, fn) {
      const next = queue.then(() => fn(diskVfs), () => fn(diskVfs))
      queue = next.catch(() => {})
      return next
    },
    // Swap '<root>/.restore-staging' in for the workspace with renames only, under the store lock.
    // Any failure moves everything back; a leftover .restore-old-* dir is never exported or touched again.
    async replaceTree(from, to, { keep } = {}) {
      if (from !== `${WS}/${STAGING}` || to !== WS) throw new Error('replaceTree: 只支持整体替换工作区')
      const staging = join(root, STAGING)
      const old = join(root, `.restore-old-${Date.now()}`)
      await withFileLock(join(root, '.store.lock'), async () => {
        await mkdir(old)
        const movedOut = []
        const movedIn = []
        try {
          for (const name of await readdir(root)) {
            if (keepInPlace(name) || keep?.(name)) continue
            await rename(join(root, name), join(old, name))
            movedOut.push(name)
          }
          for (const name of await readdir(staging)) {
            await rename(join(staging, name), join(root, name))
            movedIn.push(name)
          }
        } catch (err) {
          for (const name of movedIn) await rename(join(root, name), join(staging, name)).catch(() => {})
          for (const name of movedOut) await rename(join(old, name), join(root, name)).catch(() => {})
          throw err // old dir kept: if a move-back failed, it holds the only copy
        }
      })
      await rm(staging, { recursive: true, force: true })
      await rm(old, { recursive: true, force: true })
    },
    notifyChange() {},
  }
  return diskVfs
}
