import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyDefine, installChromeNodeLoader } from './helpers/chrome-node-loader.mjs'

// src/ must resolve its Node builtins to chrome/shims (as the extension bundle does), so install the
// alias loader first and import everything that touches src/ dynamically afterwards.
await installChromeNodeLoader()
// Give the lease shim a window-like pagehide target, as in an extension page.
const pageEvents = new EventTarget()
globalThis.addEventListener = pageEvents.addEventListener.bind(pageEvents)
const { createMemoryIdbBackend, createVfs, setDefaultVfs } = await import('../chrome/vfs.js')
// src/host.js reads the bundled package.json while loading, like the extension build.
setDefaultVfs(createVfs({
  backend: createMemoryIdbBackend(),
  bundledFiles: { '/bundled/package.json': readFileSync(new URL('../package.json', import.meta.url), 'utf8') },
}))
const { CHROME_PROVIDER_PRESETS, createProviderStore } = await import('../chrome/providers.js')
const { createChromeCtx } = await import('../chrome/llm-adapter.js')
const { createChromeFetch } = await import('../chrome/fetch-adapter.js')
const { createChromeEngine, seedOnboardingArticleOnce } = await import('../chrome/engine.js')
const lease = await import('../chrome/shims/job-lease.js')
const { COVER_SKILL_DIR, listModels, loadSkill, modelInfo, setModelOverride, setModelSlotOverrides } = await import('../src/ai.js')
delete globalThis.addEventListener
const { join, dirname } = await import('../chrome/shims/path.js')
const { fileURLToPath } = await import('../chrome/shims/url.js')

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

test('providerStore: the AI API preset calls its own address and never receives another provider key', async () => {
  const preset = CHROME_PROVIDER_PRESETS.find(p => p.preset === 'aiapi-network')
  const store = createProviderStore(makeMemoryStorage())
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push({ url, authorization: init.headers.authorization, model: JSON.parse(init.body).model })
    return new Response('{}', { status: 200 })
  }
  await store.upsert({ ...preset, id: 'aiapi', apiKey: 'test-aiapi-key' })
  await store.testConnection('aiapi', fetchImpl)
  assert.deepEqual(seen, [{
    url: 'https://api.aiapi.network/v1/chat/completions',
    authorization: 'Bearer test-aiapi-key',
    model: 'glm-5.3-flash',
  }])

  await store.upsert({ id: 'deepseek', preset: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'test-deepseek-key' })
  await assert.rejects(() => store.testConnection({ ...preset, id: 'deepseek' }, fetchImpl), /请先填写 API Key/)
  assert.equal(seen.length, 1)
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
  // articles/new started a background titles job; let it settle before later tests swap the default VFS.
  while ((await engine.transport('state')).current?.job) await new Promise(resolve => setTimeout(resolve, 5))
})

function leaseStorage() {
  const map = new Map()
  return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k), key: i => [...map.keys()][i] ?? null, get length() { return map.size } }
}

test('chrome job-lease shim: reclaims another page\'s stale lease but keeps a recently heartbeating one', () => {
  const storage = leaseStorage()
  lease.setLeaseStorage(storage)
  const forge = (articleId, ageMs) => storage.setItem(`ws-lease:/workspace:${articleId}:cover`, JSON.stringify({
    articleId, scope: 'cover', jobId: `job-${articleId}`, label: '生成封面', host: 'chrome',
    ownerId: 'other-owner', pageId: 'other-page', heartbeatAt: Date.now() - ageMs,
  }))
  forge('stale', 100_000)
  assert.equal(lease.readActiveJobLeaseSync('/workspace', 'stale', 'cover'), null)
  assert.equal(storage.getItem('ws-lease:/workspace:stale:cover'), null)

  forge('fresh', 30_000) // a throttled background tab can miss several heartbeats
  assert.equal(lease.readActiveJobLeaseSync('/workspace', 'fresh', 'cover')?.ownerId, 'other-owner')
  const owner = lease.createJobOwner()
  assert.throws(() => lease.acquireJobLeaseSync('/workspace', 'fresh', 'cover', { ownerId: owner, host: 'chrome', label: '生成封面' }), /另一个窗口/)
  lease.disposeJobOwner(owner)
})

test('chrome job-lease shim: pagehide releases this page\'s leases', () => {
  const storage = leaseStorage()
  lease.setLeaseStorage(storage)
  const owner = lease.createJobOwner()
  lease.acquireJobLeaseSync('/workspace', 'a2', 'cover', { ownerId: owner, host: 'chrome', label: '生成封面' })
  assert.equal(storage.length, 1)
  pageEvents.dispatchEvent(new Event('pagehide'))
  assert.equal(storage.length, 0)
  lease.disposeJobOwner(owner)
})

test('CHROME_DEFINE: bundled skill dirs in src/ai.js and src/writing-style.js (shared by src/insights.js) resolve to /bundled/skills', async () => {
  assert.equal(COVER_SKILL_DIR, '/bundled/skills/linyuebanzi-cover-banner')
  setDefaultVfs(createVfs({ backend: createMemoryIdbBackend(), bundledFiles: { '/bundled/skills/writer.md': '---\nx: 1\n---\n# bundled writer' } }))
  assert.equal(await loadSkill('writer'), '# bundled writer')
  const source = applyDefine(readFileSync(new URL('../src/writing-style.js', import.meta.url), 'utf8'))
  const expr = source.match(/const BUNDLED_SKILLS = (.+)/)[1]
  assert.equal(new Function('join', 'dirname', 'fileURLToPath', `return ${expr}`)(join, dirname, fileURLToPath), '/bundled/skills', 'writing-style.js')
})

async function freshEngine() {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  setDefaultVfs(vfs)
  return createChromeEngine({ vfs, providerStore: createProviderStore(makeMemoryStorage()) })
}

test('createChromeEngine: transport rejects with AbortError like fetch', async () => {
  const engine = await freshEngine()
  await assert.rejects(() => engine.transport('state', { signal: AbortSignal.abort() }), { name: 'AbortError' })
  const controller = new AbortController()
  const pending = engine.transport('state', { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('createChromeEngine: seedOnboarding creates the sample as the current article once', async () => {
  const engine = await freshEngine()
  const storage = makeMemoryStorage()
  assert.equal(await engine.seedOnboarding(storage), true)
  const state = await engine.transport('state')
  assert.equal(state.articles.length, 1)
  assert.equal(state.current.id, state.articles[0].id)
  assert.equal(await engine.seedOnboarding(storage), false)
  assert.equal((await engine.transport('state')).articles.length, 1)
})

test('createChromeEngine: NO_MODEL errors point at the extension model dialog, never DeepSeek Harness', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend(), bundledFiles: { '/bundled/skills/writer.md': '# writer' } })
  setDefaultVfs(vfs)
  const engine = createChromeEngine({ vfs, providerStore: createProviderStore(makeMemoryStorage()) })
  const post = (path, body) => engine.transport(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const created = await post('articles/new', { title: '无模型', markdown: '# 无模型\n\n正文。' })
  while ((await engine.transport('state')).current?.job) await new Promise(resolve => setTimeout(resolve, 5))
  await post('chat', { id: created.current.id, message: '帮我改一下' })
  let state
  while ((state = await engine.transport('state')).current?.job) await new Promise(resolve => setTimeout(resolve, 5))
  const text = JSON.stringify(state)
  assert.doesNotMatch(text, /DeepSeek Harness/)
  assert.match(text, /请先在「AI 模型 → 服务商与密钥」里添加服务商和 API Key/)
})

test('providerStore: two windows (separate stores) adding providers at once keep both', async () => {
  const storage = makeMemoryStorage()
  const tails = new Map()
  const locks = { request: (name, fn) => { const run = (tails.get(name) ?? Promise.resolve()).then(fn); tails.set(name, run.catch(() => {})); return run } }
  const slowGet = { get: async k => { const r = await storage.get(k); await new Promise(res => setTimeout(res, 5)); return r }, set: storage.set }
  const tab = createProviderStore(slowGet, locks)
  const panel = createProviderStore(slowGet, locks)
  await Promise.all([
    tab.upsert({ id: 'A', name: 'A', baseUrl: 'https://a.example/v1', models: [] }),
    panel.upsert({ id: 'B', name: 'B', baseUrl: 'https://b.example/v1', models: [] }),
  ])
  assert.deepEqual((await tab.list()).map(p => p.id).sort(), ['A', 'B'])
})

test('createChromeFetch: granted start origin that redirects to an ungranted host asks for https://*/*, not the start origin', async () => {
  const permsApi = { contains: async ({ origins }) => origins[0] === 'https://short.example.com/*' }
  const native = async (url, init) => {
    if (init.redirect === 'manual') return { type: 'opaqueredirect' }
    throw new TypeError('Failed to fetch')
  }
  await assert.rejects(
    () => createChromeFetch(native, permsApi)('https://short.example.com/a', { redirect: 'manual' }),
    err => err.code === 'HOST_PERMISSION_REQUIRED' && err.origin === 'https://*/*',
  )
  // A plain network failure on a granted origin is not a permission problem.
  const down = async (url, init) => { if (init.redirect === 'manual') return { type: 'basic', status: 502 }; throw new TypeError('Failed to fetch') }
  await assert.rejects(() => createChromeFetch(down, permsApi)('https://short.example.com/a', { redirect: 'manual' }), TypeError)
})
