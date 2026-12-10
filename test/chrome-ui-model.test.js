import test from 'node:test'
import assert from 'node:assert/strict'
import { getHostKind, setHostKind } from '../client/runtime.js'
import { modelLabel } from '../client/paper-model.js'
import { defaultChromeModelTab, parseJobPermissionError, parsePermissionError, settingsEndpointUrls } from '../client/chrome-model-dialog-model.js'
import { waitForServiceWorkerReady } from '../chrome/sw-ready.js'
import { createPermissionAwareFetch } from '../chrome/permissions.js'

test('client/runtime.js supports chrome hostKind while keeping dsh default', () => {
  assert.equal(getHostKind(), 'dsh')
  setHostKind('chrome')
  assert.equal(getHostKind(), 'chrome')
  setHostKind('antigravity')
  assert.equal(getHostKind(), 'antigravity')
  setHostKind('unknown')
  assert.equal(getHostKind(), 'dsh')
})

test('chrome UI view-model: unconfigured model pill, default tab, and HOST_PERMISSION_REQUIRED extraction', () => {
  const pill = modelLabel({ model: null, modelOk: null, modelError: null }, { kind: 'chrome' })
  assert.equal(pill.warn, true)
  assert.doesNotMatch(pill.warnText, /DeepSeek Harness|Antigravity/i)

  assert.equal(defaultChromeModelTab([]), 'providers')
  assert.equal(defaultChromeModelTab([{ id: 'deepseek', hasApiKey: true }]), 'slots')

  const parsed = parsePermissionError({ code: 'HOST_PERMISSION_REQUIRED', origin: 'https://cdn.example.com/*' })
  assert.equal(parsed.origin, 'https://cdn.example.com/*')
  assert.equal(parsePermissionError(new Error('other')), null)
})

test('parsePermissionError: recovers the origin from a rewrapped message (code dropped by src/wechat.js)', async () => {
  const fetchFails = createPermissionAwareFetch(async () => { throw new TypeError('Failed to fetch') }, { contains: async () => false })
  const original = await fetchFails('https://cdn.example.com/a.png').catch(err => err)
  assert.equal(original.code, 'HOST_PERMISSION_REQUIRED')
  assert.equal(original.origin, 'https://cdn.example.com/*')
  const rewrapped = new Error(original.message) // what src/wechat.js fetchRemoteImage does
  assert.equal(parsePermissionError(rewrapped)?.origin, 'https://cdn.example.com/*')
  assert.equal(parsePermissionError(`推送失败：${original.message}`)?.origin, 'https://cdn.example.com/*')
  assert.equal(parsePermissionError(null), null)
})

test('waitForServiceWorkerReady: resolves on controllerchange and falls back cleanly on timeout', async () => {
  const listeners = new Set()
  const sw = {
    controller: null,
    ready: Promise.resolve({}),
    addEventListener: (_e, fn) => listeners.add(fn),
    removeEventListener: (_e, fn) => listeners.delete(fn),
  }
  const p = waitForServiceWorkerReady(sw, { timeoutMs: 200 })
  sw.controller = {}
  listeners.forEach(fn => fn())
  assert.equal(await p, true)

  const timedOut = await waitForServiceWorkerReady({ controller: null, ready: new Promise(() => {}), addEventListener() {}, removeEventListener() {} }, { timeoutMs: 15 })
  assert.equal(timedOut, false)
})

test('holdsActiveJobLease: true only while this page holds a lease (beforeunload prompt gate)', async () => {
  const { acquireJobLeaseSync, holdsActiveJobLease } = await import('../chrome/shims/job-lease.js')
  assert.equal(holdsActiveJobLease(), false)
  const { release } = acquireJobLeaseSync('/workspace', 'a1', 'cover', { host: 'chrome', heartbeatMs: 60_000 })
  assert.equal(holdsActiveJobLease(), true)
  release()
  assert.equal(holdsActiveJobLease(), false)
})

test('createPermissionRetry: replays only the denied request, only for its origin, and drops it when superseded or dismissed', async () => {
  const { createPermissionRetry } = await import('../client/chrome-model-dialog-model.js')
  const denied = origin => Object.assign(new Error(`需要授权访问 ${origin} 才能继续`), { code: 'HOST_PERMISSION_REQUIRED', origin })
  const r = createPermissionRetry()
  let replays = 0
  const fail = () => r.call(async () => { throw denied('https://a.example.com/*') }, { method: 'POST', replay: async () => { replays++ } })

  await assert.rejects(fail())
  assert.equal(await r.retry('https://b.example.com/*'), false) // other origin: no replay, and pending is dropped
  assert.equal(await r.retry('https://a.example.com/*'), false)
  assert.equal(replays, 0)

  await assert.rejects(fail())
  await r.call(async () => 'state') // background GET poll does not clear it
  assert.equal(await r.retry('https://a.example.com/*'), true)
  assert.equal(await r.retry('https://a.example.com/*'), false) // replayed once only
  assert.equal(replays, 1)

  await assert.rejects(fail())
  await r.call(async () => 'ok', { method: 'POST' }) // a later successful write supersedes it
  assert.equal(await r.retry('https://a.example.com/*'), false)

  await assert.rejects(fail())
  r.clear() // banner dismissed
  assert.equal(await r.retry('https://a.example.com/*'), false)

  await assert.rejects(r.call(async () => { throw new Error('other') }, { method: 'POST' }))
  assert.equal(await r.retry('https://a.example.com/*'), false)
  assert.equal(replays, 1)
})

test('parseJobPermissionError: finds the grant marker in background cover / inline-diagram / imageImport errors', () => {
  const marker = '需要授权访问 https://img.example.com/* 才能继续，请点击「授权访问该域名并重试」。'
  assert.equal(parseJobPermissionError({ coverError: `第 1 张：${marker}` })?.origin, 'https://img.example.com/*')
  assert.equal(parseJobPermissionError({ inlineDiagramMessage: { error: true, text: marker } })?.origin, 'https://img.example.com/*')
  assert.equal(parseJobPermissionError({ imageImport: { error: `第 1 张飞书图片转存失败：${marker}` } })?.origin, 'https://img.example.com/*')
  assert.equal(parseJobPermissionError({ inlineDiagramMessage: { error: false, text: marker } }), null)
  assert.equal(parseJobPermissionError({ coverError: '封面生成超时，请重试。' }), null)
  assert.equal(parseJobPermissionError(null), null)
})

test('settingsEndpointUrls: collects custom zhuque endpoint, image baseUrls, and R2 origins for the save-click permission request', () => {
  const settings = { zhuqueEndpoint: 'https://zq.default.example/api', geminiBaseUrl: 'https://g.saved.example/v1beta', openaiBaseUrl: '', compatBaseUrl: 'https://c.saved.example/v1' }
  assert.deepEqual(settingsEndpointUrls(settings, { zhuqueEndpoint: '', compatBaseUrl: 'https://c.new.example/v1' }), ['https://g.saved.example/v1beta', 'https://c.new.example/v1'])
  assert.deepEqual(settingsEndpointUrls(settings, { zhuqueEndpoint: 'https://zq.mine.example/x', geminiBaseUrl: '' , compatBaseUrl: '' }), ['https://zq.mine.example/x'])
  assert.deepEqual(
    settingsEndpointUrls({ imageHost: 'r2', r2: { accountId: 'acc123', publicBaseUrl: 'https://cdn.example.com' } }, {}),
    ['https://acc123.r2.cloudflarestorage.com/', 'https://cdn.example.com'],
  )
})
