import test from 'node:test'
import assert from 'node:assert/strict'
import { getHostKind, setHostKind } from '../client/runtime.js'
import { modelLabel } from '../client/paper-model.js'
import { defaultChromeModelTab, parsePermissionError } from '../client/chrome-model-dialog-model.js'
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
