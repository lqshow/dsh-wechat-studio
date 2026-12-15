import test from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { deflateSync as nodeDeflate, inflateSync as nodeInflate } from 'node:zlib'
import { createHash as nodeHash, createHmac as nodeHmac } from 'node:crypto'
import { createIdbBackend, createMemoryIdbBackend, createVfs } from '../chrome/vfs.js'
import * as fsShim from '../chrome/shims/fs.js'
import { createHash, createHmac, randomBytes, randomUUID } from '../chrome/shims/crypto.js'
import { deflateSync, inflateSync } from '../chrome/shims/zlib.js'
import { isIP } from '../chrome/shims/net.js'
import * as posixPath from '../chrome/shims/path.js'
import {
  createPersonalTemplate,
  deletePersonalTemplate,
  listPersonalTemplates,
  readPersonalTemplatePreview,
  resetPersonalTemplateCaches,
} from '../src/xhs-personal-templates.js'
import { renderTemplatePreviews } from '../src/xhs-template-preview.js'

const BACKENDS = {
  memory: () => createMemoryIdbBackend(),
  indexeddb: () => createIdbBackend(new IDBFactory(), IDBKeyRange), // exercises the real production IndexedDB code path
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
  const chains = new Map()
  const locks = { // per-name FIFO, (name, [options], fn) like navigator.locks; every mode treated as exclusive
    request: (name, opts, cb) => {
      const fn = cb ?? opts
      const next = (chains.get(name) ?? Promise.resolve()).then(() => fn())
      chains.set(name, next.catch(() => {}))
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
  const big = Buffer.alloc(100000, 'abc')
  assert.ok(nodeInflate(deflateSync(big)).equals(big))
  assert.ok(inflateSync(nodeDeflate(big)).equals(big))
  const long = 'x'.repeat(1000)
  for (const alg of ['sha1', 'sha256']) {
    assert.equal(createHash(alg).update(long).digest('hex'), nodeHash(alg).update(long).digest('hex'))
    assert.equal(createHash(alg).update('a').update(Buffer.from('b')).digest('base64'), nodeHash(alg).update('ab').digest('base64'))
  }
  assert.equal(isIP('127.0.0.1'), 4)
  assert.equal(isIP('::1'), 6)
  assert.equal(isIP('api.weixin.qq.com'), 0)
  assert.equal(posixPath.join('/workspace', 'a', '../b/c.json'), '/workspace/b/c.json')
})

test('chrome VFS: personal templates persist atomically, deduplicate concurrent captures, and read safe previews', async () => {
  const vfs = mk()
  await vfs.init()
  const root = '/workspace'
  const spec = {
    deckStyle: 'editorial',
    tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif' },
    palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
    layouts: [{
      role: 'interior',
      pattern: 'steps-river',
      regions: [
        { slot: 'title', box: [0.06, 0.1, 0.88, 0.16] },
        { slot: 'body', box: [0.06, 0.3, 0.88, 0.4] },
      ],
    }],
  }
  const previews = renderTemplatePreviews(spec)
  const makeInput = op => ({
    operationId: op,
    onSourceConflict: 'check',
    source: { articleId: 'a1', runId: 'r2' },
    extraction: { eligiblePages: 3, totalPages: 4 },
    spec,
    previews,
  })
  try {
    const [a, b] = await Promise.all([
      createPersonalTemplate(root, makeInput('op_vfs_1'), { fs: vfs }),
      createPersonalTemplate(root, makeInput('op_vfs_2'), { fs: vfs }),
    ])
    assert.deepEqual([a.status, b.status].sort(), [200, 201])
    assert.equal(a.id, b.id)

    const listed = await listPersonalTemplates(root, { fs: vfs })
    assert.equal(listed.templates.length, 1)
    const svgRes = await readPersonalTemplatePreview(root, a.id, 'interior', { fs: vfs })
    assert.match(svgRes.svg, /viewBox="0 0 1080 1440"/)

    const del = await deletePersonalTemplate(root, { id: a.id, expectedRevision: 1 }, { fs: vfs })
    assert.equal(del.deleted, true)
    assert.equal((await listPersonalTemplates(root, { fs: vfs })).templates.length, 0)

    // Windows Node 运行 VFS 测试时可能传入反斜杠拼接路径，应同样规范化到 /workspace 下
    await vfs.mkdir('\\workspace\\win-path-check', { recursive: true })
    await vfs.writeFile('\\workspace\\win-path-check\\ok.txt', 'ok')
    assert.equal(await vfs.readFile('/workspace/win-path-check/ok.txt', 'utf8'), 'ok')
  } finally {
    resetPersonalTemplateCaches(root)
  }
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

const mk = (extra = {}) => createVfs({ backend: createMemoryIdbBackend(), bundledFiles: { '/bundled/skills/writer.md': '# w' }, channel: null, ...extra })
const code = c => err => err.code === c

for (const [name, makeBackend] of Object.entries(BACKENDS)) test(`chrome VFS [${name}]: directory rename is atomic, open wx is exclusive, parent/root semantics`, async () => {
  const vfs = createVfs({ backend: makeBackend(), channel: null })
  await vfs.mkdir('/workspace/a/b', { recursive: true })
  await vfs.writeFile('/workspace/a/b/f.txt', 'hi')
  await vfs.writeFile('/workspace/a/g.txt', 'g')
  await vfs.rename('/workspace/a', '/workspace/z')
  assert.equal(await vfs.readFile('/workspace/z/b/f.txt', 'utf8'), 'hi')
  await assert.rejects(() => vfs.stat('/workspace/a'), code('ENOENT'))
  assert.deepEqual(await vfs.listFiles('/workspace'), ['/workspace/z/b/f.txt', '/workspace/z/g.txt'])
  await vfs.mkdir('/workspace/other')
  await assert.rejects(() => vfs.rename('/workspace/z/g.txt', '/workspace/other/../z/b'), code('EISDIR'))
  await assert.rejects(() => vfs.rename('/workspace/other', '/workspace/z'), code('ENOTEMPTY'))
  await vfs.rm('/workspace/z/b/f.txt')
  assert.equal((await vfs.stat('/workspace/z/b')).isDirectory(), true) // explicit ancestor survives

  const results = await Promise.allSettled([vfs.open('/workspace/l.lock', 'wx'), vfs.open('/workspace/l.lock', 'wx')])
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'EEXIST')
  const h = await vfs.open('/workspace/w.json', 'w', 0o600)
  await h.writeFile('{"a":1}'); await h.sync(); await h.close()
  assert.equal(await vfs.readFile('/workspace/w.json', 'utf8'), '{"a":1}')

  await assert.rejects(() => vfs.writeFile('/workspace/nope/x', 'x'), code('ENOENT'))
  await assert.rejects(() => vfs.mkdir('/workspace/nope/x'), code('ENOENT'))
  await assert.rejects(() => vfs.writeFile('/workspace/w.json/x', 'x'), code('ENOTDIR'))
  await assert.rejects(() => vfs.mkdir('/workspace/w.json/x', { recursive: true }), code('ENOTDIR'))
  await assert.rejects(() => vfs.mkdir('/workspace/z'), code('EEXIST'))
  await assert.rejects(() => vfs.writeFile('/workspace/z', 'x'), code('EISDIR'))
  await assert.rejects(() => vfs.unlink('/workspace/z'), code('EISDIR'))
  await assert.rejects(() => vfs.writeFile('/etc/x', 'x'), code('EACCES'))
  await assert.rejects(() => vfs.writeFile('/workspace/../etc/x', 'x'), code('EACCES'))
})

test('chrome VFS: rename uses a single backend batch and leaves source intact when it fails', async () => {
  const inner = createMemoryIdbBackend()
  let fail = false
  const calls = []
  const backend = { ...inner, async put(e) { calls.push('put'); return inner.put(e) }, async del(p) { calls.push('del'); return inner.del(p) }, async batch(b) { calls.push('batch'); if (fail) throw new Error('boom'); return inner.batch(b) } }
  const vfs = createVfs({ backend, channel: null })
  await vfs.writeFile('/workspace/a.json', 'A')
  calls.length = 0
  await vfs.rename('/workspace/a.json', '/workspace/b.json')
  assert.deepEqual(calls, ['batch'])
  fail = true
  await assert.rejects(() => vfs.rename('/workspace/b.json', '/workspace/c.json'), /boom/)
  assert.equal(await vfs.readFile('/workspace/b.json', 'utf8'), 'A')
  await assert.rejects(() => vfs.stat('/workspace/c.json'), code('ENOENT'))
})

test('chrome VFS: bundled mount is fully read-only; /tmp, copyFile, mkdtemp, unlink', async () => {
  const vfs = mk()
  await assert.rejects(() => vfs.writeFile('/bundled/skills/new.md', 'x'), code('EACCES'))
  await assert.rejects(() => vfs.mkdir('/bundled/skills/sub'), code('EACCES'))
  await assert.rejects(() => vfs.unlink('/bundled/skills/writer.md'), code('EACCES'))
  await assert.rejects(() => vfs.rename('/bundled/skills/writer.md', '/workspace/w.md'), code('EACCES'))
  await vfs.mkdir('/bundled/skills', { recursive: true })
  await vfs.mkdir('/bundled', { recursive: true })
  assert.deepEqual(await vfs.readdir('/bundled/skills'), ['writer.md'])

  const dir = await vfs.mkdtemp('/tmp/ws-')
  assert.ok(dir.startsWith('/tmp/ws-'))
  await vfs.writeFile(`${dir}/t.txt`, 'tmp')
  assert.equal(await vfs.readFile(`${dir}/t.txt`, 'utf8'), 'tmp')
  await vfs.copyFile(`${dir}/t.txt`, '/workspace/copy.txt')
  await assert.rejects(() => vfs.copyFile(`${dir}/t.txt`, '/workspace/copy.txt', 1), code('EEXIST'))
  assert.equal(await vfs.readFile('/workspace/copy.txt', 'utf8'), 'tmp')
  await vfs.unlink('/workspace/copy.txt')
  await assert.rejects(() => vfs.unlink('/workspace/copy.txt'), code('ENOENT'))
  await vfs.resetWorkspace()
  assert.deepEqual(await vfs.listFiles('/'), ['/bundled/skills/writer.md'])
})

for (const [name, makeBackend] of Object.entries(BACKENDS)) test(`chrome VFS [${name}]: replaceTree swaps a nested staging subtree into its parent in one batch`, async () => {
  const inner = makeBackend()
  const calls = []
  const backend = { ...inner, async batch(b) { calls.push(b); return inner.batch(b) } }
  const vfs = createVfs({ backend, channel: null })
  await vfs.mkdir('/workspace/old/d', { recursive: true })
  await vfs.writeFile('/workspace/old/d/x.txt', 'old')
  await vfs.writeFile('/workspace/keep.json', 'old')
  await vfs.mkdir('/workspace/.stage/articles', { recursive: true })
  await vfs.writeFile('/workspace/.stage/articles/a.json', 'new-a')
  await vfs.writeFile('/workspace/.stage/keep.json', 'new')
  calls.length = 0
  await vfs.replaceTree('/workspace/.stage', '/workspace')
  assert.equal(calls.length, 1)
  assert.deepEqual(await vfs.listFiles('/workspace'), ['/workspace/articles/a.json', '/workspace/keep.json'])
  assert.deepEqual(await vfs.readdir('/workspace'), ['articles', 'keep.json'])
  assert.equal(await vfs.readFile('/workspace/keep.json', 'utf8'), 'new')
  await assert.rejects(() => vfs.replaceTree('/workspace', '/workspace/articles'), code('EINVAL'))
  await assert.rejects(() => vfs.replaceTree('/workspace/keep.json', '/workspace/articles'), code('ENOTDIR'))
  await assert.rejects(() => vfs.replaceTree('/tmp/x', '/workspace'), code('EXDEV'))
})

test('chrome shims: createHmac matches node (RFC 4231 + long key + chained update)', () => {
  const key = Buffer.alloc(20, 0x0b)
  assert.equal(createHmac('sha256', key).update('Hi There').digest('hex'), 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7')
  const longKey = Buffer.alloc(131, 0xaa)
  for (const [k, parts] of [[longKey, ['Test Using Larger Than Block-Size Key - ', 'Hash Key First']], ['AWS4secret', ['20261210']], [Buffer.from('x'), [Buffer.from([1, 2, 3])]]]) {
    const ours = createHmac('sha256', k); const theirs = nodeHmac('sha256', k)
    for (const part of parts) { ours.update(part); theirs.update(part) }
    assert.deepEqual(ours.digest(), theirs.digest())
  }
})
