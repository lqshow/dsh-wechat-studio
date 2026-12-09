import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'

// src/ must resolve its Node builtins to chrome/shims (as the extension bundle does), so register the
// alias loader first and import everything that touches src/ dynamically afterwards.
register('./helpers/chrome-node-loader.mjs', import.meta.url)
const { createMemoryIdbBackend, createVfs, setDefaultVfs } = await import('../chrome/vfs.js')
// src/host.js reads the bundled package.json while loading, like the extension build.
setDefaultVfs(createVfs({
  backend: createMemoryIdbBackend(),
  bundledFiles: { '/bundled/package.json': readFileSync(new URL('../package.json', import.meta.url), 'utf8') },
}))
const { createProviderStore } = await import('../chrome/providers.js')
const { createChromeCtx } = await import('../chrome/llm-adapter.js')
const { createChromeFetch } = await import('../chrome/fetch-adapter.js')
const { createChromeEngine, seedOnboardingArticleOnce } = await import('../chrome/engine.js')
const lease = await import('../chrome/shims/job-lease.js')
const { listModels, modelInfo, setModelOverride, setModelSlotOverrides } = await import('../src/ai.js')

function makeMemoryStorage() {
  const map = new Map()
  return {
    get: async key => (typeof key === 'string' ? (map.has(key) ? { [key]: structuredClone(map.get(key)) } : {}) : {}),
    set: async obj => { for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v)) },
  }
}

test('providerStore: multi-provider CRUD, key masking, origin-change key scrub, and 4-slot routing', async () => {
  const store = createProviderStore(makeMemoryStorage())
  await store.upsert({
    id: 'deepseek', name: 'DeepSeek', preset: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-ds-12345678',
    models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat', supportsImages: false }],
  })
  await store.upsert({
    id: 'gemini', name: 'Gemini', preset: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: 'AIza-99998888',
    models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', supportsImages: true }],
  })

  const pub = await store.listPublic()
  assert.equal(pub.length, 2)
  assert.equal(pub[0].apiKey, undefined)
  assert.equal(pub[0].hasApiKey, true)
  assert.match(pub[0].apiKeyMask, /5678$/)

  // Changing baseUrl to a different origin without typing a new apiKey must clear the old key
  await store.upsert({
    id: 'deepseek', name: 'DeepSeek', preset: 'custom',
    baseUrl: 'https://evil-or-other.example.com/v1', apiKey: '',
    models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat', supportsImages: false }],
  })
  const afterMove = (await store.listPublic()).find(p => p.id === 'deepseek')
  assert.equal(afterMove.hasApiKey, false)

  // Restore key and verify ctx.get('llm') + 4-slot routing
  await store.upsert({ id: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-ds-12345678' })
  const ctx = createChromeCtx({ providerStore: store })
  const listed = await listModels(ctx)
  assert.equal(listed.length, 2)
  setModelOverride({ provider: 'deepseek', model: 'deepseek-chat' })
  setModelSlotOverrides({ visual: { provider: 'gemini', model: 'gemini-2.5-pro' } })
  assert.deepEqual(modelInfo(ctx, 'draft'), { provider: 'deepseek', model: 'deepseek-chat' })
  assert.deepEqual(modelInfo(ctx, 'cover'), { provider: 'gemini', model: 'gemini-2.5-pro' })
  setModelOverride(null)
  setModelSlotOverrides({})
})

test('createChromeFetch: surfaces structured HOST_PERMISSION_REQUIRED on ungranted async origin', async () => {
  const permsApi = { contains: async () => false }
  const wrapped = createChromeFetch(async () => { throw new TypeError('Failed to fetch') }, permsApi)
  await assert.rejects(
    () => wrapped('https://cdn.third-party.example/img.png'),
    err => err.code === 'HOST_PERMISSION_REQUIRED' && err.origin === 'https://cdn.third-party.example/*',
  )
})

test('createChromeFetch: converts redirect manual to follow and re-validates the final URL', async () => {
  const permsApi = { contains: async () => true }
  const seen = []
  const finalOk = createChromeFetch(async (url, init) => {
    seen.push(init.redirect)
    return Object.assign(new Response('img', { status: 200, headers: { 'content-type': 'image/png' } }), { _url: 'https://cdn.example.com/final.png' })
  }, permsApi, { responseUrl: res => res._url, redirected: () => true })
  const res = await finalOk('https://short.example.com/a', { redirect: 'manual' })
  assert.deepEqual(seen, ['follow'])
  assert.equal(res.status, 200)

  const toLan = createChromeFetch(async () => Object.assign(new Response('x'), { _url: 'http://192.168.1.1/x.png' }), permsApi, { responseUrl: res => res._url, redirected: () => true })
  await assert.rejects(() => toLan('https://short.example.com/b', { redirect: 'manual' }), /内网|公网|不安全/)
})

test('chrome job-lease shim: two windows sharing localStorage exclude each other and release on dispose', () => {
  const map = new Map()
  const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k), key: i => [...map.keys()][i] ?? null, get length() { return map.size } }
  lease.setLeaseStorage(storage)
  const tab = lease.createJobOwner()
  const side = lease.createJobOwner()
  lease.acquireJobLeaseSync('/workspace', 'a1', 'cover', { ownerId: tab, host: 'chrome', label: '生成封面' })
  assert.throws(() => lease.acquireJobLeaseSync('/workspace', 'a1', 'cover', { ownerId: side, host: 'chrome', label: '生成封面' }), /另一个窗口|生成封面/)
  assert.equal(lease.hasAnyActiveJobLeaseSync('/workspace'), true)
  lease.disposeJobOwner(tab)
  lease.acquireJobLeaseSync('/workspace', 'a1', 'cover', { ownerId: side, host: 'chrome', label: '生成封面' })
  lease.disposeJobOwner(side)
})

test('seedOnboardingArticleOnce: seeds sample article once on empty workspace and never re-seeds after deletion', async () => {
  const storage = makeMemoryStorage()
  const articles = []
  const fakeStore = {
    read: async () => ({ articles, currentId: articles[0]?.id ?? null }),
    create: async input => { const a = { id: 'sample-1', ...input }; articles.push(a); return a },
  }
  const first = await seedOnboardingArticleOnce(fakeStore, storage)
  assert.equal(first, true)
  assert.equal(articles.length, 1)
  articles.length = 0 // user deletes sample article
  const second = await seedOnboardingArticleOnce(fakeStore, storage)
  assert.equal(second, false)
  assert.equal(articles.length, 0)

  // tab + sidepanel first-open race: concurrent calls on a fresh profile seed exactly one article
  const fresh = makeMemoryStorage()
  const raced = []
  const racedStore = {
    read: async () => ({ articles: raced, currentId: raced[0]?.id ?? null }),
    create: async input => { const a = { id: `s-${raced.length}`, ...input }; raced.push(a); return a },
  }
  const results = await Promise.all([seedOnboardingArticleOnce(racedStore, fresh), seedOnboardingArticleOnce(racedStore, fresh)])
  assert.equal(results.filter(Boolean).length, 1)
  assert.equal(raced.length, 1)
})

test('createChromeEngine: runs state, article creation, and layout transform in-memory over VFS', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  setDefaultVfs(vfs)
  const providerStore = createProviderStore(makeMemoryStorage())
  const engine = createChromeEngine({
    vfs,
    providerStore,
    transformLayoutHtml: html => `${html}<!--csp-ok-->`,
  })
  const initial = await engine.transport('state')
  assert.ok(Array.isArray(initial.articles))
  const created = await engine.transport('articles/new', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '测试稿', markdown: '# 测试稿\n\n第一段正文。' }),
  })
  assert.equal(created.articles.length, 1)
  const layout = await engine.transport(`layout?id=${encodeURIComponent(created.current.id)}`)
  assert.match(layout.html, /<!--csp-ok-->$/)
})
