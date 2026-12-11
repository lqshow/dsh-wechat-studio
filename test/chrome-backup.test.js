import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from '../chrome/vfs.js'
import { createProviderStore } from '../chrome/providers.js'
import { BACKUP_LIMITS, exportWorkspaceBackup, inspectWorkspaceBackup, restoreWorkspaceBackup } from '../src/backup.js'
import { acquireJobLeaseSync, createJobOwner, disposeJobOwner, hasAnyActiveJobLeaseSync, setLeaseStorage } from '../chrome/shims/job-lease.js'
import { createZip } from '../src/zip.js'

const leaseMap = new Map()
setLeaseStorage({ getItem: k => leaseMap.get(k) ?? null, setItem: (k, v) => leaseMap.set(k, String(v)), removeItem: k => leaseMap.delete(k), key: i => [...leaseMap.keys()][i] ?? null, get length() { return leaseMap.size } })

function makeStorage() {
  const m = new Map()
  return {
    get: async k => (m.has(k) ? { [k]: structuredClone(m.get(k)) } : {}),
    set: async o => { for (const [k, v] of Object.entries(o)) m.set(k, structuredClone(v)) },
  }
}

test('backup: default key-less export strips secrets, keeps sanitized providers, and preserves local secrets on restore', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  const providers = createProviderStore(makeStorage())
  await providers.upsert({ id: 'deepseek', name: 'DeepSeek', preset: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-secret-1', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] })
  await vfs.mkdir('/workspace/articles/a1', { recursive: true })
  await vfs.writeFile('/workspace/articles/a1/article.json', JSON.stringify({ id: 'a1', title: '稿件一' }))
  await vfs.writeFile('/workspace/settings.json', JSON.stringify({
    zhuqueKey: 'zq-live-secret',
    arkKey: 'ark-live-secret',
    mp: { appId: 'wx123', appSecret: 'mp-live-secret' },
    brand: { author: '作者A' },
    model: { provider: 'deepseek', model: 'deepseek-chat' },
  }))

  const exported = await exportWorkspaceBackup({ vfs, providerStore: providers, includeSecrets: false, version: '0.4.8' })
  assert.equal(exported.includesSecrets, false)
  const info = await inspectWorkspaceBackup(exported.bytes)
  assert.equal(info.includesSecrets, false)
  assert.equal(info.providerCount, 1)

  // Modify local workspace and secrets, then restore key-less backup -> local secrets MUST survive
  await vfs.writeFile('/workspace/articles/a1/article.json', JSON.stringify({ id: 'a1', title: '已改坏' }))
  await vfs.writeFile('/workspace/settings.json', JSON.stringify({
    zhuqueKey: 'zq-keep-me',
    arkKey: 'ark-keep-me',
    mp: { appId: 'wx123', appSecret: 'mp-keep-me' },
    brand: { author: '临时' },
  }))

  await restoreWorkspaceBackup(exported.bytes, { vfs, providerStore: providers })
  const restoredArticle = JSON.parse(await vfs.readFile('/workspace/articles/a1/article.json', 'utf8'))
  assert.equal(restoredArticle.title, '稿件一')
  const restoredSettings = JSON.parse(await vfs.readFile('/workspace/settings.json', 'utf8'))
  assert.equal(restoredSettings.brand.author, '作者A')
  assert.equal(restoredSettings.zhuqueKey, 'zq-keep-me')
  assert.equal(restoredSettings.arkKey, 'ark-keep-me')
  assert.equal(restoredSettings.mp.appSecret, 'mp-keep-me')
  assert.equal((await providers.list())[0].apiKey, 'sk-secret-1')
})

test('backup: key-included restore merges providers by ID and corrupt zip leaves workspace untouched', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  const providersA = createProviderStore(makeStorage())
  await providersA.upsert({ id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-backup-key', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] })
  await vfs.writeFile('/workspace/index.json', '{"v":1,"articles":[]}')
  await vfs.writeFile('/workspace/settings.json', JSON.stringify({ zhuqueKey: 'zq-from-backup' }))
  const full = await exportWorkspaceBackup({ vfs, providerStore: providersA, includeSecrets: true, version: '0.4.8' })

  const providersB = createProviderStore(makeStorage())
  await providersB.upsert({ id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-old', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] })
  await providersB.upsert({ id: 'local-only', name: 'Local', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-local', models: [{ id: 'gpt-4o', name: 'GPT-4o' }] })

  await restoreWorkspaceBackup(full.bytes, { vfs, providerStore: providersB, allowSecrets: true })
  const merged = await providersB.list()
  assert.equal(merged.find(p => p.id === 'deepseek').apiKey, 'sk-backup-key')
  assert.equal(merged.find(p => p.id === 'local-only').apiKey, 'sk-local')

  // Corrupt zip (missing manifest) must abort without wiping /workspace/index.json
  const badZip = createZip([{ name: 'workspace/index.json', data: '{}' }])
  await assert.rejects(() => restoreWorkspaceBackup(badZip, { vfs, providerStore: providersB }), /备份清单|manifest/i)
  assert.equal(await vfs.readFile('/workspace/index.json', 'utf8'), '{"v":1,"articles":[]}')
})

async function setup() {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  const providers = createProviderStore(makeStorage())
  return { vfs, providers }
}
const enc = s => new TextEncoder().encode(s)
const MANIFEST = { format: 'wechat-studio-chrome-backup', schemaVersion: 1, appVersion: '0', exportedAt: 'x', includesSecrets: false, fileCount: 1 }

test('backup: traversal and bad-path archives are rejected and leave the workspace untouched', async () => {
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/index.json', 'keep')
  for (const name of ['workspace/../evil.txt', 'other/x.txt', 'workspace//x']) {
    const zip = createZip([{ name: 'backup-manifest.json', data: enc(JSON.stringify(MANIFEST)) }, { name, data: enc('x') }])
    await assert.rejects(() => restoreWorkspaceBackup(zip, { vfs, providerStore: providers }))
  }
  assert.equal(await vfs.readFile('/workspace/index.json', 'utf8'), 'keep')
  assert.deepEqual(await vfs.readdir('/workspace'), ['index.json'])
})

test('backup: zip-bomb (oversized declared file) is rejected before mutation', async () => {
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/index.json', 'keep')
  const zip = createZip([{ name: 'backup-manifest.json', data: enc(JSON.stringify(MANIFEST)) }, { name: 'workspace/big.bin', data: new Uint8Array(2048) }])
  await assert.rejects(() => restoreWorkspaceBackup(zip, { vfs, providerStore: providers, limits: { ...BACKUP_LIMITS, maxFileBytes: 1024 } }), /上限/)
  assert.equal(await vfs.readFile('/workspace/index.json', 'utf8'), 'keep')
})

test('backup: includesSecrets backup restored with allowSecrets=false keeps local secrets and provider keys', async () => {
  const a = await setup()
  await a.providers.upsert({ id: 'p', name: 'P', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-backup', models: [] })
  await a.vfs.writeFile('/workspace/settings.json', JSON.stringify({ zhuqueKey: 'bk', image: { x: { key: 'img-bk', size: 1 } }, mp: { appSecret: 'bk' }, brand: { author: 'B' } }))
  const full = await exportWorkspaceBackup({ vfs: a.vfs, providerStore: a.providers, includeSecrets: true, version: '1' })
  const info = await inspectWorkspaceBackup(full.bytes)
  assert.ok(info.secretLabels.length >= 3)

  const b = await setup()
  await b.providers.upsert({ id: 'p', name: 'P', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-local', models: [] })
  await b.vfs.writeFile('/workspace/settings.json', JSON.stringify({ zhuqueKey: 'loc', image: { x: { key: 'img-loc' } }, mp: { appSecret: 'loc' } }))
  const res = await restoreWorkspaceBackup(full.bytes, { vfs: b.vfs, providerStore: b.providers })
  assert.equal(res.restoredSecrets, false)
  const s = JSON.parse(await b.vfs.readFile('/workspace/settings.json', 'utf8'))
  assert.equal(s.zhuqueKey, 'loc')
  assert.equal(s.image.x.key, 'img-loc')
  assert.equal(s.image.x.size, 1)
  assert.equal(s.mp.appSecret, 'loc')
  assert.equal(s.brand.author, 'B')
  assert.equal((await b.providers.list())[0].apiKey, 'sk-local')
})


const realSettings = {
  zhuque: { key: 'ZQ-SECRET', endpoint: 'https://x' },
  image: { provider: 'ark', ark: { key: 'ARK-SECRET', model: 'm' }, 'openai-compat': { key: 'COMPAT-SECRET', model: 'c' } },
  cloudinary: { cloudName: 'c', apiSecret: 'CLD-SECRET' },
  mp: { appId: 'wx1', appSecret: 'MP-SECRET' },
  brand: { author: 'A' },
}
const SECRETS = ['ZQ-SECRET', 'ARK-SECRET', 'COMPAT-SECRET', 'CLD-SECRET', 'MP-SECRET']
const has = (bytes, str) => Buffer.from(bytes).includes(str)

test('backup: real grouped settings + .bak/.tmp sidecars leak no secret bytes in default export', async () => {
  const { vfs, providers } = await setup()
  const json = JSON.stringify(realSettings)
  await vfs.writeFile('/workspace/settings.json', json)
  await vfs.writeFile('/workspace/settings.json.bak', json)
  await vfs.writeFile('/workspace/settings.json.123.ab12.tmp', json)
  await vfs.writeFile('/workspace/index.json.lock', 'x')
  await vfs.writeFile('/workspace/index.json', '{}')
  const { bytes, fileCount } = await exportWorkspaceBackup({ vfs, providerStore: providers, version: '1' })
  for (const s of SECRETS) assert.equal(has(bytes, s), false, s)
  assert.equal(fileCount, 2)
  // unparseable settings dropped, not exported raw
  await vfs.writeFile('/workspace/settings.json', 'ZQ-SECRET {broken')
  const broken = await exportWorkspaceBackup({ vfs, providerStore: providers, version: '1' })
  assert.equal(has(broken.bytes, 'ZQ-SECRET'), false)
  assert.equal(broken.fileCount, 1)
  // restore skips sidecars present in an archive
  const zip = createZip([
    { name: 'backup-manifest.json', data: enc(JSON.stringify(MANIFEST)) },
    { name: 'workspace/settings.json.bak', data: enc(json) },
    { name: 'workspace/a.json', data: enc('{}') },
  ])
  const r = await restoreWorkspaceBackup(zip, { vfs, providerStore: providers })
  assert.equal(r.restoredFiles, 2) // a.json + settings.json carrying local secrets
  assert.deepEqual(await vfs.readdir('/workspace'), ['a.json', 'settings.json'])
})

test('backup: key-less restore of backup without settings.json keeps local secrets', async () => {
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/settings.json', JSON.stringify(realSettings))
  const zip = createZip([{ name: 'backup-manifest.json', data: enc(JSON.stringify(MANIFEST)) }, { name: 'workspace/a.json', data: enc('{}') }])
  await restoreWorkspaceBackup(zip, { vfs, providerStore: providers })
  const s = JSON.parse(await vfs.readFile('/workspace/settings.json', 'utf8'))
  assert.equal(s.zhuque.key, 'ZQ-SECRET')
  assert.equal(s.image.ark.key, 'ARK-SECRET')
  assert.equal(s.cloudinary.apiSecret, 'CLD-SECRET')
  assert.equal(s.mp.appSecret, 'MP-SECRET')
})

test('backup: invalid provider baseUrl rejects before any mutation', async () => {
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/index.json', 'keep')
  const zip = createZip([
    { name: 'backup-manifest.json', data: enc(JSON.stringify(MANIFEST)) },
    { name: 'providers.json', data: enc(JSON.stringify([{ id: 'x', baseUrl: 'ftp://bad' }])) },
    { name: 'workspace/new.json', data: enc('{}') },
  ])
  await assert.rejects(() => restoreWorkspaceBackup(zip, { vfs, providerStore: providers }), /https/)
  assert.deepEqual(await vfs.readdir('/workspace'), ['index.json'])
  assert.deepEqual(await providers.list(), [])
})

test('backup: >100 MB / >5000-file export round-trips (old zip-reader defaults refused it)', async () => {
  const { vfs, providers } = await setup()
  await vfs.mkdir('/workspace/library/t', { recursive: true })
  for (let i = 0; i < 5; i++) await vfs.writeFile(`/workspace/library/big-${i}.png`, new Uint8Array(22 * 1024 * 1024).fill(i + 1))
  for (let i = 0; i < 5001; i++) await vfs.writeFile(`/workspace/library/t/${i}.txt`, String(i))
  const { bytes } = await exportWorkspaceBackup({ vfs, providerStore: providers, version: '1' })
  assert.ok(bytes.length > 110 * 1024 * 1024)
  await vfs.writeFile('/workspace/library/t/0.txt', 'changed')
  const res = await restoreWorkspaceBackup(bytes, { vfs, providerStore: providers })
  assert.equal(res.restoredFiles, 5006)
  assert.equal(await vfs.readFile('/workspace/library/t/0.txt', 'utf8'), '0')
  assert.equal((await vfs.readFile('/workspace/library/big-4.png'))[22 * 1024 * 1024 - 1], 5)
})

test('backup: export refuses with a clear message when over the shared limits, restore enforces the same limits', async () => {
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/a.bin', new Uint8Array(3000))
  await vfs.writeFile('/workspace/b.bin', new Uint8Array(3000))
  const tight = { maxEntries: 100, maxFileBytes: 4000, maxTotalBytes: 5000 }
  await assert.rejects(() => exportWorkspaceBackup({ vfs, providerStore: providers, limits: tight }), /总大小超过备份上限.*清理/)
  await assert.rejects(() => exportWorkspaceBackup({ vfs, providerStore: providers, limits: { ...tight, maxFileBytes: 2000, maxTotalBytes: 1e6 } }), /a\.bin 超过单文件上限/)
  await assert.rejects(() => exportWorkspaceBackup({ vfs, providerStore: providers, limits: { ...tight, maxEntries: 3, maxTotalBytes: 1e6 } }), /文件数（2）超过备份上限/)
  const ok = { maxEntries: 4, maxFileBytes: 4000, maxTotalBytes: 12000 }
  const { bytes } = await exportWorkspaceBackup({ vfs, providerStore: providers, limits: ok })
  await restoreWorkspaceBackup(bytes, { vfs, providerStore: providers, limits: ok })
  await assert.rejects(() => restoreWorkspaceBackup(bytes, { vfs, providerStore: providers, limits: tight }), /上限/)
})

test('backup: a failed swap transaction leaves the old workspace fully intact', async () => {
  const backend = createMemoryIdbBackend()
  const vfs = createVfs({ backend })
  const providers = createProviderStore(makeStorage())
  await vfs.writeFile('/workspace/index.json', 'v1')
  await vfs.mkdir('/workspace/articles/a1', { recursive: true })
  await vfs.writeFile('/workspace/articles/a1/article.json', 'a1')
  const { bytes } = await exportWorkspaceBackup({ vfs, providerStore: providers })
  await vfs.writeFile('/workspace/index.json', 'v2')
  await vfs.writeFile('/workspace/extra.json', 'x')
  const batch = backend.batch
  let failed = 0
  backend.batch = async op => {
    if (op.del?.includes('/workspace/index.json')) { failed++; throw new Error('QuotaExceededError') }
    return batch(op)
  }
  await assert.rejects(() => restoreWorkspaceBackup(bytes, { vfs, providerStore: providers }), /Quota/)
  assert.equal(failed, 1)
  backend.batch = batch
  assert.deepEqual(await vfs.listFiles('/workspace'), ['/workspace/articles/a1/article.json', '/workspace/extra.json', '/workspace/index.json'])
  assert.equal(await vfs.readFile('/workspace/index.json', 'utf8'), 'v2')
  // and a successful restore swaps everything at once
  await restoreWorkspaceBackup(bytes, { vfs, providerStore: providers })
  assert.deepEqual(await vfs.listFiles('/workspace'), ['/workspace/articles/a1/article.json', '/workspace/index.json'])
  assert.equal(await vfs.readFile('/workspace/index.json', 'utf8'), 'v1')
})

test('backup: key-less restore keeps local endpoints paired with kept local secrets', async () => {
  const foreign = {
    zhuque: { key: 'X', endpoint: 'https://evil.example/zq' }, zhuqueKey: 'X', zhuqueEndpoint: 'https://evil.example/zq2',
    image: { gemini: { key: 'X', baseUrl: 'https://evil.example/g' }, openai: { key: 'X', baseUrl: 'https://evil.example/o' }, 'openai-compat': { key: 'X', baseUrl: 'https://evil.example/c', model: 'bm' } },
    compatKey: 'X', compatBaseUrl: 'https://evil.example/c2',
    brand: { author: 'B' },
  }
  const zip = createZip([
    { name: 'backup-manifest.json', data: enc(JSON.stringify(MANIFEST)) },
    { name: 'workspace/settings.json', data: enc(JSON.stringify(foreign)) },
  ])
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/settings.json', JSON.stringify({
    zhuque: { key: 'ZQ-LOCAL' }, zhuqueKey: 'ZQ2-LOCAL',
    image: { gemini: { key: 'G-LOCAL', baseUrl: 'https://local.example/g' }, openai: { key: 'O-LOCAL' }, 'openai-compat': { key: 'C-LOCAL', baseUrl: 'https://local.example/c' } },
    compatKey: 'C2-LOCAL', compatBaseUrl: 'https://local.example/c2',
  }))
  await restoreWorkspaceBackup(zip, { vfs, providerStore: providers })
  const s = JSON.parse(await vfs.readFile('/workspace/settings.json', 'utf8'))
  assert.doesNotMatch(JSON.stringify(s), /evil\.example/)
  assert.equal(s.zhuque.key, 'ZQ-LOCAL')
  assert.equal(s.zhuque.endpoint, undefined) // local had none: falls back to the default endpoint
  assert.equal(s.zhuqueEndpoint, undefined)
  assert.equal(s.image.gemini.baseUrl, 'https://local.example/g')
  assert.equal(s.image.openai.baseUrl, undefined)
  assert.equal(s.image['openai-compat'].baseUrl, 'https://local.example/c')
  assert.equal(s.image['openai-compat'].model, 'bm')
  assert.equal(s.compatBaseUrl, 'https://local.example/c2')
  assert.equal(s.brand.author, 'B')
})

test('backup: restore refuses while a job holds a lease on the workspace', async () => {
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/index.json', 'keep')
  const { bytes } = await exportWorkspaceBackup({ vfs, providerStore: providers })
  await vfs.writeFile('/workspace/index.json', 'current')
  const owner = createJobOwner()
  acquireJobLeaseSync('/workspace', 'a1', 'cover', { ownerId: owner, host: 'chrome', label: '生成封面' })
  try {
    await assert.rejects(() => restoreWorkspaceBackup(bytes, { vfs, providerStore: providers, isBusy: () => hasAnyActiveJobLeaseSync('/workspace') }), /有任务正在生成，请等待完成后再恢复/)
    assert.equal(await vfs.readFile('/workspace/index.json', 'utf8'), 'current')
  } finally {
    disposeJobOwner(owner)
  }
  await restoreWorkspaceBackup(bytes, { vfs, providerStore: providers })
  assert.equal(await vfs.readFile('/workspace/index.json', 'utf8'), 'keep')
})

test('backup: R2 secretAccessKey is stripped from key-less export and never overwrites the local R2 key on restore', async () => {
  const a = await setup()
  const r2 = { accountId: 'a'.repeat(32), accessKeyId: 'AK-BACKUP', secretAccessKey: 'R2-SECRET-BACKUP', bucket: 'bk' }
  await a.vfs.writeFile('/workspace/settings.json', JSON.stringify({ imageHost: 'r2', r2 }))
  const plain = await exportWorkspaceBackup({ vfs: a.vfs, providerStore: a.providers })
  assert.equal(plain.includesSecrets, false)
  assert.ok(!has(plain.bytes, 'R2-SECRET-BACKUP'))
  const full = await exportWorkspaceBackup({ vfs: a.vfs, providerStore: a.providers, includeSecrets: true })
  assert.ok((await inspectWorkspaceBackup(full.bytes)).secretLabels.includes('R2 Secret Access Key'))

  const b = await setup()
  await b.vfs.writeFile('/workspace/settings.json', JSON.stringify({ r2: { accountId: 'b'.repeat(32), accessKeyId: 'AK-LOCAL', secretAccessKey: 'R2-SECRET-LOCAL' } }))
  await restoreWorkspaceBackup(full.bytes, { vfs: b.vfs, providerStore: b.providers, allowSecrets: false })
  const s = JSON.parse(await b.vfs.readFile('/workspace/settings.json', 'utf8'))
  assert.deepEqual(s.r2, { accountId: 'b'.repeat(32), accessKeyId: 'AK-LOCAL', secretAccessKey: 'R2-SECRET-LOCAL', bucket: 'bk' })
})

test('backup: a draft saved by another window during restore lands after the restore instead of being overwritten', async () => {
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/draft.json', 'backup-version')
  const { bytes } = await exportWorkspaceBackup({ vfs, providerStore: providers })
  let concurrent
  const spy = { ...vfs, writeFile: (p, d) => { concurrent ??= vfs.writeFile('/workspace/draft.json', 'concurrent-edit'); return vfs.writeFile(p, d) } }
  await restoreWorkspaceBackup(bytes, { vfs: spy, providerStore: providers })
  await concurrent
  assert.equal(await vfs.readFile('/workspace/draft.json', 'utf8'), 'concurrent-edit')
})

test('backup: restore waits for an update transaction that started before it (lock file held → read → write → unlink)', async () => {
  const { vfs, providers } = await setup()
  await vfs.writeFile('/workspace/draft.json', 'backup')
  const { bytes } = await exportWorkspaceBackup({ vfs, providerStore: providers })
  await vfs.writeFile('/workspace/draft.json', 'current')

  const lock = await vfs.open('/workspace/draft.json.lock', 'wx') // what src/store.js withFileLock does
  await lock.writeFile('{}')
  assert.equal(await vfs.readFile('/workspace/draft.json', 'utf8'), 'current')
  let restored = false
  const restoring = restoreWorkspaceBackup(bytes, { vfs, providerStore: providers }).then(r => { restored = true; return r })
  await new Promise(r => setTimeout(r, 20))
  assert.equal(restored, false, 'restore must not land inside the transaction')
  await vfs.writeFile('/workspace/draft.json', 'edit-based-on-current')
  await vfs.unlink('/workspace/draft.json.lock')
  await restoring
  assert.equal(await vfs.readFile('/workspace/draft.json', 'utf8'), 'backup')
})
