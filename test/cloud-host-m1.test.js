import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createMemoryIdbBackend, createVfs } from '../chrome/vfs.js'
import { createProviderStore } from '../chrome/providers.js'
import { createArticle } from '../src/article.js'
import { CLOUD_ERROR_CODES, CloudError, createMemoryBackend } from '../src/cloud-backend.js'
import { createCloudApi } from '../src/cloud-api.js'
import { createHandler, route } from '../src/host.js'
import { acquireJobLeaseSync, createJobOwner, disposeJobOwner } from '../src/job-lease.js'
import { PREP_EMPTY } from '../src/prep.js'
import { updateSettings } from '../src/settings.js'
import { JsonStore, Store } from '../src/store.js'

function setupHost(t, { hostLabel = 'dsh', createCloudBackend, pipeline } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ws-cloud-host-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new Store(root)
  const prepStore = new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY })
  const insightsStore = new JsonStore(root, { file: 'insights.json', empty: { v: 1 } })
  const deps = {
    ctx: { get: () => null },
    store,
    prepStore,
    insightsStore,
    pipeline: pipeline ?? { job: () => null, jobs: new Map() },
    hostLabel,
    createCloudBackend,
  }

  async function request(path, { method, body } = {}) {
    const reqMethod = method ?? (body !== undefined ? 'POST' : 'GET')
    const req = {
      url: `/wechat-studio/${path}`,
      method: reqMethod,
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      },
    }
    let ended
    const res = {
      statusCode: 200,
      headers: {},
      headersSent: false,
      setHeader(name, value) { this.headers[name.toLowerCase()] = value },
      end(value) {
        this.headersSent = true
        const ct = this.headers['content-type'] ?? ''
        ended = ct.startsWith('application/json') ? JSON.parse(String(value ?? 'null')) : value
      },
    }
    await route(deps, req, res)
    return { status: res.statusCode, headers: res.headers, body: ended }
  }

  return { root, store, prepStore, insightsStore, deps, request }
}

function makeMemoryStorage() {
  const map = new Map()
  return {
    get: async key => (map.has(key) ? { [key]: structuredClone(map.get(key)) } : {}),
    set: async obj => { for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v)) },
  }
}

test('GET/POST /wechat-studio/cloud/config masks secrets, enforces private confirmation & bucket isolation, and preserves/reuses secrets', async t => {
  const seenConfigs = []
  const mem = createMemoryBackend('mem:cfg')
  const { root, request } = setupHost(t, {
    createCloudBackend: config => {
      seenConfigs.push(structuredClone(config))
      return mem
    },
  })

  await updateSettings(root, {
    imageHost: 'r2',
    r2: {
      accountId: 'a'.repeat(32),
      accessKeyId: 'img-ak-1',
      secretAccessKey: 'img-secret-super-sensitive',
      bucket: 'public-img-bucket',
      publicBaseUrl: 'https://img.example.com',
    },
  })

  const initial = await request('cloud/config')
  assert.equal(initial.status, 200)
  assert.equal(initial.body.backendKind, null)
  assert.equal(initial.body.r2.hasSecretAccessKey, false)
  assert.equal(initial.body.r2.secretAccessKey, undefined)
  assert.equal(initial.body.imageHostR2.available, true)
  assert.equal(initial.body.imageHostR2.bucket, 'public-img-bucket')
  assert.equal(JSON.stringify(initial.body).includes('img-secret-super-sensitive'), false)

  // Missing privateConfirmed -> 400
  const unconfirmed = await request('cloud/config', {
    body: {
      backendKind: 'r2',
      r2: {
        accountId: 'b'.repeat(32),
        accessKeyId: 'sync-ak',
        secretAccessKey: 'sync-secret-987654321',
        bucket: 'private-sync-bucket',
        privateConfirmed: false,
      },
    },
  })
  assert.equal(unconfirmed.status, 400)
  assert.match(unconfirmed.body.error, /私有/)

  // Same bucket as public image host -> 400
  const sameBucket = await request('cloud/config', {
    body: {
      backendKind: 'r2',
      r2: {
        accountId: 'b'.repeat(32),
        accessKeyId: 'sync-ak',
        secretAccessKey: 'sync-secret-987654321',
        bucket: 'public-img-bucket',
        privateConfirmed: true,
      },
    },
  })
  assert.equal(sameBucket.status, 400)
  assert.match(sameBucket.body.error, /公网图床/)

  // Unsupported M1 backendKind 'gdrive' -> 400
  const gdriveRes = await request('cloud/config', { body: { backendKind: 'gdrive' } })
  assert.equal(gdriveRes.status, 400)

  // Save valid R2 config -> response must mask secretAccessKey
  const saved = await request('cloud/config', {
    body: {
      backendKind: 'r2',
      r2: {
        accountId: 'b'.repeat(32),
        accessKeyId: 'sync-ak',
        secretAccessKey: 'sync-secret-987654321',
        bucket: 'private-sync-bucket',
        prefix: 'studio-sync',
        privateConfirmed: true,
      },
    },
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.backendKind, 'r2')
  assert.equal(saved.body.r2.hasSecretAccessKey, true)
  assert.equal(saved.body.r2.secretAccessKey, undefined)
  assert.match(saved.body.r2.secretAccessKeyMask, /4321$/)
  assert.equal(JSON.stringify(saved.body).includes('sync-secret-987654321'), false)

  const afterSave = await request('cloud/config')
  assert.equal(afterSave.status, 200)
  assert.equal(afterSave.body.r2.secretAccessKey, undefined)
  assert.equal(afterSave.body.r2.hasSecretAccessKey, true)
  assert.equal(JSON.stringify(afterSave.body).includes('sync-secret-987654321'), false)

  // Blank secretAccessKey with same accountId + accessKeyId preserves stored secret
  const updatedPrefix = await request('cloud/config', {
    body: {
      backendKind: 'r2',
      r2: {
        accountId: 'b'.repeat(32),
        accessKeyId: 'sync-ak',
        secretAccessKey: '',
        bucket: 'private-sync-bucket',
        prefix: 'studio-sync-v2',
        privateConfirmed: true,
      },
    },
  })
  assert.equal(updatedPrefix.status, 200)
  assert.equal(updatedPrefix.body.r2.prefix, 'studio-sync-v2')

  const testRes = await request('cloud/test', { body: {} })
  assert.equal(testRes.status, 200)
  assert.equal(testRes.body.ok, true)
  assert.equal(seenConfigs.at(-1).r2.secretAccessKey, 'sync-secret-987654321')

  // Changing accessKeyId with blank secretAccessKey must NOT reuse old secret
  const changedKeyId = await request('cloud/config', {
    body: {
      backendKind: 'r2',
      r2: {
        accountId: 'b'.repeat(32),
        accessKeyId: 'sync-ak-new',
        secretAccessKey: '',
        bucket: 'private-sync-bucket',
        privateConfirmed: true,
      },
    },
  })
  assert.equal(changedKeyId.status, 400)

  // Reuse image host R2 credentials server-side -> copies secret without exposing it, still enforces different bucket
  const reusedSameBucket = await request('cloud/config', {
    body: {
      backendKind: 'r2',
      reuseImageR2Credentials: true,
      r2: { bucket: 'public-img-bucket', privateConfirmed: true },
    },
  })
  assert.equal(reusedSameBucket.status, 400)

  const reusedOk = await request('cloud/config', {
    body: {
      backendKind: 'r2',
      reuseImageR2Credentials: true,
      r2: { bucket: 'private-sync-2', privateConfirmed: true },
    },
  })
  assert.equal(reusedOk.status, 200)
  assert.equal(reusedOk.body.r2.accountId, 'a'.repeat(32))
  assert.equal(reusedOk.body.r2.accessKeyId, 'img-ak-1')
  assert.equal(JSON.stringify(reusedOk.body).includes('img-secret-super-sensitive'), false)

  await request('cloud/test', { body: {} })
  assert.equal(seenConfigs.at(-1).r2.secretAccessKey, 'img-secret-super-sensitive')
})

test('desktop cloud snapshot routes: create, list, inspect, restore (preserving .sync-config & local secrets), busy 409, and delete', async t => {
  const mem = createMemoryBackend('mem:snap-host')
  const { root, store, request } = setupHost(t, {
    hostLabel: 'dsh',
    createCloudBackend: () => mem,
  })

  // Unconfigured snapshots list returns empty configured=false
  const unconf = await request('cloud/snapshots')
  assert.equal(unconf.status, 200)
  assert.equal(unconf.body.configured, false)
  assert.deepEqual(unconf.body.snapshots, [])

  await request('cloud/config', {
    body: {
      backendKind: 'r2',
      r2: {
        accountId: 'c'.repeat(32),
        accessKeyId: 'ak-1',
        secretAccessKey: 'sk-1',
        bucket: 'sync-bucket',
        privateConfirmed: true,
      },
    },
  })

  await updateSettings(root, { zhuqueKey: 'zq-orig', brand: { author: '原作者' } })
  const article = createArticle({ id: 'art_1', markdown: '# 原始标题\n\n第一段正文。' })
  await store.update(state => {
    state.articles.push(article)
    state.currentId = article.id
  })

  const created = await request('cloud/snapshot/create', { body: {} })
  assert.equal(created.status, 200)
  assert.ok(created.body.snapshot.key.startsWith('snapshots/'))
  assert.equal(created.body.snapshot.host, 'dsh')

  const list = await request('cloud/snapshots')
  assert.equal(list.status, 200)
  assert.equal(list.body.configured, true)
  assert.equal(list.body.snapshots.length, 1)
  assert.equal(list.body.snapshots[0].key, created.body.snapshot.key)

  const inspected = await request('cloud/snapshot/inspect', { body: { key: created.body.snapshot.key } })
  assert.equal(inspected.status, 200)
  assert.equal(inspected.body.host, 'dsh')
  assert.equal(inspected.body.includesSecrets, false)
  assert.deepEqual(inspected.body.secretLabels, [])

  // Mutate workspace and local secrets after snapshot
  await store.update(state => {
    state.articles[0].title = '改坏的标题'
    state.articles[0].blocks[0].text = '改坏的正文'
  })
  await updateSettings(root, { zhuqueKey: 'zq-local-keep', brand: { author: '临时作者' } })

  // Busy job lease blocks snapshot create & restore with 409
  const owner = createJobOwner()
  acquireJobLeaseSync(root, 'art_1', 'cover', { ownerId: owner, host: 'dsh', label: '生成封面' })
  try {
    const busyCreate = await request('cloud/snapshot/create', { body: {} })
    assert.equal(busyCreate.status, 409)
    const busyRestore = await request('cloud/snapshot/restore', { body: { key: created.body.snapshot.key } })
    assert.equal(busyRestore.status, 409)
  } finally {
    disposeJobOwner(owner)
  }

  // Restore snapshot -> workspace restored, store cache cleared, .sync-config.json & local zhuqueKey kept
  const restored = await request('cloud/snapshot/restore', { body: { key: created.body.snapshot.key } })
  assert.equal(restored.status, 200)
  assert.ok(restored.body.restoredFiles >= 2)
  assert.equal(restored.body.restoredSecrets, false)

  const stateAfter = await request('state')
  assert.equal(stateAfter.status, 200)
  assert.equal(stateAfter.body.current.title, '原始标题')
  assert.equal(stateAfter.body.current.blocks[0].text, '第一段正文。')

  const settingsAfter = JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))
  assert.equal(settingsAfter.brand.author, '原作者')
  assert.equal(settingsAfter.zhuque.key, 'zq-local-keep')

  const syncConfigAfter = JSON.parse(readFileSync(join(root, '.sync-config.json'), 'utf8'))
  assert.equal(syncConfigAfter.r2.bucket, 'sync-bucket')

  // Delete snapshot
  const deleted = await request('cloud/snapshot/delete', { body: { key: created.body.snapshot.key } })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.deleted, true)
  const listAfterDel = await request('cloud/snapshots')
  assert.deepEqual(listAfterDel.body.snapshots, [])
})

test('createHandler rejects chrome host on /wechat-studio/cloud/* and maps CloudError status', async t => {
  const root = mkdtempSync(join(tmpdir(), 'ws-cloud-handler-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const authCtx = {
    get: name => (name === 'connection' ? { requestRejection: () => undefined } : null),
  }
  const chromeHandler = createHandler(authCtx, { store: new Store(root), hostLabel: 'chrome' })
  let chromeResBody = null
  const chromeRes = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    end(v) { chromeResBody = JSON.parse(String(v)) },
  }
  await chromeHandler(
    { method: 'GET', url: '/wechat-studio/cloud/config', headers: {}, async *[Symbol.asyncIterator]() {} },
    chromeRes,
  )
  assert.equal(chromeRes.statusCode, 404)
  assert.ok(chromeResBody.error)

  const failingBackend = {
    ...createMemoryBackend('mem:err'),
    async test() {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'bad creds', 401)
    },
  }
  const dshHandler = createHandler(authCtx, {
    store: new Store(root),
    hostLabel: 'antigravity',
    createCloudBackend: () => failingBackend,
  })
  const dshRes = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    end(v) { dshRes.body = JSON.parse(String(v)) },
  }
  await dshHandler(
    {
      method: 'POST',
      url: '/wechat-studio/cloud/test',
      headers: { 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(JSON.stringify({
          backendKind: 'r2',
          r2: { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'priv', privateConfirmed: true },
        }))
      },
    },
    dshRes,
  )
  assert.equal(dshRes.statusCode, 401)
  assert.equal(dshRes.body.code, 'CLOUD_AUTH_ERROR')
})

test('createCloudApi (Chrome VFS + providerStore + optional permission gate) aligns with desktop cloud routes', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  await vfs.init()
  const providerStore = createProviderStore(makeMemoryStorage())
  await providerStore.upsert({
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-chrome-local',
    models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
  })
  await vfs.writeFile('/workspace/index.json', JSON.stringify({ format: 2, order: ['c1'] }))
  await vfs.mkdir('/workspace/articles/c1', { recursive: true })
  await vfs.writeFile('/workspace/articles/c1/article.json', JSON.stringify({ id: 'c1', title: 'Chrome 原始稿' }))

  const mem = createMemoryBackend('mem:chrome')
  const permissionRequests = []
  let permissionGranted = false
  let refreshed = 0

  const cloud = createCloudApi({
    vfs,
    readSettings: async () => ({ r2: {} }),
    host: 'chrome',
    version: '0.4.9',
    deviceName: 'Chrome 扩展',
    providerStore,
    isBusy: () => false,
    createCloudBackend: () => mem,
    onRestored: async () => { refreshed += 1 },
    ensurePermission: async (accountId, { interactive }) => {
      permissionRequests.push({ accountId, interactive })
      if (!permissionGranted) {
        const origin = `https://${accountId}.r2.cloudflarestorage.com/*`
        throw Object.assign(new Error(`需要授权访问 ${origin} 才能继续`), {
          code: 'HOST_PERMISSION_REQUIRED',
          origin,
          status: 403,
        })
      }
      return true
    },
  })

  await cloud.saveConfig({
    backendKind: 'r2',
    r2: { accountId: 'acc-chrome-1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'chrome-sync', privateConfirmed: true },
  })
  assert.equal(permissionRequests.some(r => r.accountId === 'acc-chrome-1' && r.interactive === true), true)

  // Denied permission surfaces HOST_PERMISSION_REQUIRED cleanly
  await assert.rejects(() => cloud.testConnection({}), err => err.code === 'HOST_PERMISSION_REQUIRED' && err.status === 403)

  permissionGranted = true
  assert.equal((await cloud.testConnection({})).ok, true)

  const created = await cloud.createSnapshot()
  assert.equal(created.snapshot.host, 'chrome')

  await vfs.writeFile('/workspace/articles/c1/article.json', JSON.stringify({ id: 'c1', title: 'Chrome 已修改' }))
  const restored = await cloud.restoreSnapshot({ key: created.snapshot.key })
  assert.equal(restored.restoredSecrets, false)
  assert.equal(refreshed, 1)
  const restoredArticle = JSON.parse(await vfs.readFile('/workspace/articles/c1/article.json', 'utf8'))
  assert.equal(restoredArticle.title, 'Chrome 原始稿')
  assert.equal((await providerStore.list())[0].apiKey, 'sk-chrome-local')
})

test('desktop cloud routes validate HTTP methods, missing keys, and antigravity hostLabel', async t => {
  const mem = createMemoryBackend('mem:edge')
  const { request } = setupHost(t, { hostLabel: 'antigravity', createCloudBackend: () => mem })

  assert.equal((await request('cloud/unknown')).status, 404)
  assert.equal((await request('cloud/test', { method: 'GET' })).status, 405)
  assert.equal((await request('cloud/snapshots', { method: 'POST', body: {} })).status, 405)
  assert.equal((await request('cloud/config', { method: 'PATCH', body: {} })).status, 405)

  await request('cloud/config', {
    body: {
      backendKind: 'r2',
      r2: { accountId: 'd'.repeat(32), accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'agy-sync', privateConfirmed: true },
    },
  })

  for (const endpoint of ['cloud/snapshot/inspect', 'cloud/snapshot/restore', 'cloud/snapshot/delete']) {
    const missing = await request(endpoint, { body: {} })
    assert.equal(missing.status, 400, endpoint)
  }

  const created = await request('cloud/snapshot/create', { body: {} })
  assert.equal(created.status, 200)
  assert.equal(created.body.snapshot.host, 'antigravity')
})
