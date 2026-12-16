// In-page engine: runs src/host.js createHandler in memory over the VFS, behind client/state.js's transport.
import { createHandler } from '../src/host.js'
import { reconcileInterruptedWorkJobs } from '../src/newspic-jobs.js'
import { NewspicStore } from '../src/newspic-store.js'
import { PREP_EMPTY } from '../src/prep.js'
import { JsonStore, Store } from '../src/store.js'
import { createChromeFetch } from './fetch-adapter.js'
import { createChromeCtx } from './llm-adapter.js'
import { CHROME_PROVIDER_PRESETS } from './providers.js'
import { readActiveJobLeaseSync } from './shims/job-lease.js'
import { setDefaultVfs } from './vfs.js'

const ROOT = '/workspace'
const ONBOARDED_KEY = 'ws_onboarded_v1'
const NO_MODEL_MESSAGE = '请先在「AI 模型 → 服务商与密钥」里添加服务商和 API Key'
const SRC_NO_MODEL_MESSAGE = '当前没有可用模型，请先在 DeepSeek Harness 里配置好模型'
const SAMPLE_ARTICLE = {
  title: '欢迎使用公众号成稿台（示例稿）',
  titles: false,
  markdown: [
    '# 欢迎使用公众号成稿台（示例稿）',
    '这是一篇示例稿，不用填任何 API Key 就能先体验排版与复制。',
    '## 先试试这几步',
    '- 在「排版」里切换几套公众号主题，看看手机预览效果',
    '- 点「一键复制」，粘贴进公众号编辑器',
    '- 试试生成小红书卡片',
    '> 好内容值得好排版。',
    '## 接下来',
    '在模型设置里添加一个文本模型服务商，就能开始写稿、改稿。删掉这篇示例稿后不会再自动生成。',
  ].join('\n\n'),
}

async function bodyChunks(body) {
  if (body == null) return []
  if (typeof body === 'string') return [new TextEncoder().encode(body)]
  if (body instanceof ArrayBuffer) return [new Uint8Array(body)]
  if (ArrayBuffer.isView(body)) return [new Uint8Array(body.buffer, body.byteOffset, body.byteLength)]
  if (typeof body.arrayBuffer === 'function') return [new Uint8Array(await body.arrayBuffer())] // Blob / File
  throw new TypeError('不支持的请求体类型')
}

function createResponse() {
  const closeListeners = new Set()
  const res = {
    body: null,
    statusCode: 200, headers: {}, headersSent: false, writableEnded: false,
    setHeader(name, value) { res.headers[name.toLowerCase()] = value },
    getHeader: name => res.headers[name.toLowerCase()],
    writeHead(status, headers = {}) {
      res.statusCode = status
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
      res.headersSent = true
      return res
    },
    end(data) {
      if (res.writableEnded) return res
      res.body = data ?? null
      res.headersSent = res.writableEnded = true
      res.close()
      return res
    },
    on(event, fn) { if (event === 'close') closeListeners.add(fn); return res },
    off(event, fn) { closeListeners.delete(fn); return res },
    close() { for (const fn of [...closeListeners]) fn() },
    text: () => (typeof res.body === 'string' ? res.body : new TextDecoder().decode(res.body ?? new Uint8Array())),
  }
  return res
}

// Persisted "running" cover runs / "generating" diagrams with no live lease were cut off by a page close.
async function markInterruptedJobs(store) {
  const orphaned = (article, scope) => !readActiveJobLeaseSync(store.root, article.id, scope)
  const fix = article => {
    let changed = false
    if (orphaned(article, 'cover')) {
      for (const run of article.coverRuns ?? []) if (run.status === 'running') { run.status = 'interrupted'; changed = true }
    }
    if (orphaned(article, 'diagram')) {
      for (const d of article.inlineDiagrams ?? []) if (d.status === 'generating') { d.status = 'interrupted'; changed = true }
    }
    return changed
  }
  const { articles } = await store.read()
  if (articles.some(a => fix(structuredClone(a)))) await store.update(state => { state.articles.forEach(fix) })
}

export function createChromeEngine({ vfs, providerStore, fetchImpl, permsApi, transformLayoutHtml } = {}) {
  if (vfs) setDefaultVfs(vfs)
  const chromeFetch = createChromeFetch(fetchImpl ?? ((...args) => globalThis.fetch(...args)), permsApi)
  const ctx = createChromeCtx({ providerStore, fetchImpl: chromeFetch })
  const store = new Store(ROOT)
  const prepStore = new JsonStore(ROOT, { file: 'prep.json', empty: PREP_EMPTY })
  const newspicStore = new NewspicStore(ROOT)
  const handler = createHandler(ctx, { store, prepStore, newspicStore, fetchImpl: chromeFetch, hostLabel: 'chrome' })
  const started = Promise.all([
    markInterruptedJobs(store),
    reconcileInterruptedWorkJobs({ root: ROOT, newspicStore }),
  ]).catch(() => {})

  // 同步/恢复后作品索引按作品文件重建（与 DSH 的 onRestored 一致）：合并出的 index.json 可能漏掉留下的作品
  let indexRebuild = Promise.resolve()
  const invalidateCaches = detail => {
    const fullReset = Boolean(detail?.restored || detail?.synced || detail?.reset)
    if (fullReset) handler.resetReview()
    for (const s of [store, prepStore, newspicStore]) {
      if (fullReset) s.reset()
      else if (typeof s.reset === 'function' && !('cache' in s)) s.reset()
      else s.cache = null
    }
    if (fullReset) indexRebuild = indexRebuild.then(() => newspicStore.rebuildIndex()).catch(() => {})
    return indexRebuild
  }
  vfs?.subscribeChanges?.(invalidateCaches)

  async function transport(path, options = {}) {
    await started
    await indexRebuild
    const chunks = await bodyChunks(options.body)
    const headers = Object.fromEntries(new Headers(options.headers ?? {}))
    if (chunks.length) headers['content-length'] = String(chunks[0].byteLength)
    const req = {
      method: (options.method ?? 'GET').toUpperCase(),
      url: `/wechat-studio/${path}`,
      headers,
      async *[Symbol.asyncIterator]() { yield* chunks },
    }
    const res = createResponse()
    // Like fetch: an aborted request rejects with AbortError at once; the handler may finish unseen.
    const { signal } = options
    const abortError = () => new DOMException('Aborted', 'AbortError')
    if (signal?.aborted) throw abortError()
    const aborted = new Promise((_, reject) => signal?.addEventListener('abort', () => {
      res.close()
      reject(abortError())
    }, { once: true }))
    await Promise.race([handler(req, res), aborted])
    let body = null
    try {
      // Background job errors (stored in state) carry the same src/ai.js copy without a code.
      body = JSON.parse(res.text().split(SRC_NO_MODEL_MESSAGE).join(NO_MODEL_MESSAGE))
    } catch {
      // Not JSON: report by status like client/state.js
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      // src/ai.js NO_MODEL copy points at DeepSeek Harness; the extension has its own model dialog (spec 5.7.4).
      const message = body?.code === 'NO_MODEL' ? NO_MODEL_MESSAGE : body?.error
      const error = new Error(message || `请求失败（${res.statusCode}）`)
      error.status = res.statusCode
      if (body?.code) error.code = body.code
      if (body?.activeJobId) error.activeJobId = body.activeJobId
      if (body?.preview) error.preview = body.preview
      throw error
    }
    if (transformLayoutHtml && String(path).split('?')[0] === 'layout' && typeof body?.html === 'string') {
      body.html = await transformLayoutHtml(body.html)
    }
    return body
  }

  const providers = {
    presets: CHROME_PROVIDER_PRESETS,
    list: () => providerStore.listPublic(),
    upsert: patch => providerStore.upsert(patch).finally(ctx.refresh),
    remove: id => providerStore.remove(id).finally(ctx.refresh),
    fetchModels: idOrDraft => providerStore.fetchModels(idOrDraft, chromeFetch),
    testConnection: idOrDraft => providerStore.testConnection(idOrDraft, chromeFetch),
  }
  // Seeds through the real handler, so the sample article also becomes the current one.
  const seedOnboarding = (storageArea, opts = {}) => seedOnboardingArticleOnce({
    read: () => transport('state'),
    create: input => transport('articles/new', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }),
  }, storageArea, opts)
  return { transport, handler, ctx, store, prepStore, newspicStore, invalidateCaches, seedOnboarding, hostBridge: { providers } }
}

let onboardingChain = Promise.resolve()
function withOnboardingLock(fn) {
  const locks = globalThis.navigator?.locks
  if (locks) return locks.request('ws-onboarding', fn)
  const next = onboardingChain.then(fn)
  onboardingChain = next.catch(() => {})
  return next
}

/** Seed the sample article once per profile, only into an empty workspace. `store` needs read() and create(input). */
export function seedOnboardingArticleOnce(store, storageArea = globalThis.chrome?.storage?.local, { skipIfTargetModule = '' } = {}) {
  return withOnboardingLock(async () => {
    if (skipIfTargetModule === 'newspic') return false
    if ((await storageArea.get(ONBOARDED_KEY))[ONBOARDED_KEY]) return false
    const { articles } = await store.read()
    const seed = !articles?.length
    if (seed) await store.create({ ...SAMPLE_ARTICLE })
    await storageArea.set({ [ONBOARDED_KEY]: true })
    return seed
  })
}
