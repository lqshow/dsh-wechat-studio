import test from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { IDBFactory } from 'fake-indexeddb'
import { createIdbBackend, createMemoryIdbBackend, createVfs } from '../chrome/vfs.js'
import * as fsShim from '../chrome/shims/fs.js'
import { createHash, randomBytes, randomUUID } from '../chrome/shims/crypto.js'
import { deflateSync, inflateSync } from '../chrome/shims/zlib.js'
import { isIP } from '../chrome/shims/net.js'
import * as posixPath from '../chrome/shims/path.js'

const BACKENDS = {
  memory: () => createMemoryIdbBackend(),
  indexeddb: () => createIdbBackend(new IDBFactory()), // exercises the real production IndexedDB code path
}

for (const [backendName, makeBackend] of Object.entries(BACKENDS)) test(`chrome VFS [${backendName}]: CRUD, atomic rename, fileSig changes, bundled readonly mount, and error codes`, async () => {
  const vfs = createVfs({
    backend: makeBackend(),
    bundledFiles: { '/bundled/skills/writer.md': '# writer' },
  })
  await vfs.init()

  await assert.rejects(() => vfs.readFile('/workspace/missing.json', 'utf8'), err => err.code === 'ENOENT')
  assert.equal(await vfs.readFile('/bundled/skills/writer.md', 'utf8'), '# writer')
  await assert.rejects(() => vfs.writeFile('/bundled/skills/writer.md', 'x'), err => err.code === 'EACCES')

  await vfs.mkdir('/workspace/articles/a1', { recursive: true })
  await vfs.writeFile('/workspace/articles/a1/article.json.tmp', '{"v":1}')
  const s1 = await vfs.stat('/workspace/articles/a1/article.json.tmp')
  await vfs.rename('/workspace/articles/a1/article.json.tmp', '/workspace/articles/a1/article.json')
  assert.equal(await vfs.readFile('/workspace/articles/a1/article.json', 'utf8'), '{"v":1}')
  await vfs.writeFile('/workspace/articles/a1/article.json', '{"v":2}')
  const s2 = await vfs.stat('/workspace/articles/a1/article.json')
  assert.notEqual(`${s1.ino}:${s1.mtimeMs}:${s1.size}`, `${s2.ino}:${s2.mtimeMs}:${s2.size}`)

  const entries = await vfs.readdir('/workspace/articles', { withFileTypes: true })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].name, 'a1')
  assert.equal(entries[0].isDirectory(), true)

  await vfs.rm('/workspace/articles/a1', { recursive: true, force: true })
  await assert.rejects(() => vfs.stat('/workspace/articles/a1'), err => err.code === 'ENOENT')
})

test('chrome VFS: navigator.locks serialization and BroadcastChannel invalidation across two instances', async () => {
  const sharedBackend = createMemoryIdbBackend()
  const listeners = new Set()
  const makeChannel = () => ({
    postMessage: msg => listeners.forEach(fn => fn({ data: msg })),
    addEventListener: (_e, fn) => listeners.add(fn),
    removeEventListener: (_e, fn) => listeners.delete(fn),
  })
  const order = []
  let chain = Promise.resolve()
  const locks = {
    request: (_name, fn) => {
      const next = chain.then(() => fn())
      chain = next.catch(() => {})
      return next
    },
  }
  const vfsA = createVfs({ backend: sharedBackend, locks, channel: makeChannel() })
  const vfsB = createVfs({ backend: sharedBackend, locks, channel: makeChannel() })
  await Promise.all([vfsA.init(), vfsB.init()])

  let notified = 0
  vfsB.subscribeChanges(() => { notified += 1 })
  await Promise.all([
    vfsA.withLock('index', async () => {
      order.push('a-start')
      await new Promise(r => setTimeout(r, 15))
      await vfsA.writeFile('/workspace/index.json', '{"from":"A"}')
      vfsA.notifyChange({ path: '/workspace/index.json' })
      order.push('a-end')
    }),
    vfsB.withLock('index', async () => {
      order.push('b-start')
      const cur = await vfsB.readFile('/workspace/index.json', 'utf8')
      order.push(`b-saw:${cur}`)
    }),
  ])
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-saw:{"from":"A"}'])
  assert.ok(notified >= 1)
})

test('chrome shims: crypto hashes, zlib sync roundtrip, net.isIP, and POSIX path', () => {
  assert.match(randomUUID(), /^[0-9a-f-]{36}$/i)
  assert.equal(randomBytes(16).length, 16)
  assert.equal(createHash('sha1').update('hello').digest('hex'), 'aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d')
  assert.equal(createHash('sha256').update('hello').digest('hex'), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
  const compressed = deflateSync(Buffer.from('wechat-studio-png-check'))
  assert.equal(inflateSync(compressed).toString('utf8'), 'wechat-studio-png-check')
  const png = new PNG({ width: 2, height: 2 })
  png.data.fill(255)
  assert.equal(PNG.sync.read(PNG.sync.write(png)).width, 2)
  assert.equal(isIP('127.0.0.1'), 4)
  assert.equal(isIP('::1'), 6)
  assert.equal(isIP('api.weixin.qq.com'), 0)
  assert.equal(posixPath.join('/workspace', 'a', '../b/c.json'), '/workspace/b/c.json')
})

test('chrome fs shim: exports every name src/ statically imports from node:fs', async () => {
  const { readdir, readFile } = await import('node:fs/promises')
  const names = new Set()
  for (const file of await readdir(new URL('../src/', import.meta.url))) {
    if (!file.endsWith('.js') || ['job-lease.js', 'cli.js', 'xhs-cli-export.js'].includes(file)) continue
    const code = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8')
    for (const m of code.matchAll(/import\s*\{([^}]+)\}\s*from\s*'node:fs'/g)) {
      for (const n of m[1].split(',')) names.add(n.trim().split(/\s+as\s+/)[0])
    }
  }
  for (const n of names) assert.ok(n in fsShim, `chrome/shims/fs.js missing export ${n}`)
  assert.throws(() => fsShim.readFileSync('/x'), err => err.code === 'ENOSYS')
})
