import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from '../chrome/vfs.js'
import { createProviderStore } from '../chrome/providers.js'
import { exportWorkspaceBackup, inspectWorkspaceBackup, restoreWorkspaceBackup } from '../chrome/backup.js'
import { createZip } from '../client/zip.js'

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
  const zip = createZip([{ name: 'backup-manifest.json', data: enc(JSON.stringify(MANIFEST)) }, { name: 'workspace/big.bin', data: new Uint8Array(60 * 1024 * 1024) }])
  await assert.rejects(() => restoreWorkspaceBackup(zip, { vfs, providerStore: providers }), /上限/)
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
