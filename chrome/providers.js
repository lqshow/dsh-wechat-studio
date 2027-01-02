// BYOK text-model providers (OpenAI-compatible), stored in chrome.storage.local apart from the VFS workspace.
const STORAGE_KEY = 'ws_llm_providers_v1'
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

const model = (id, supportsImages = false) => ({ id, name: id, supportsImages })
export const CHROME_PROVIDER_PRESETS = [
  { preset: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', models: [model('deepseek-chat'), model('deepseek-reasoner')] },
  { preset: 'gemini', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', models: [model('gemini-2.5-pro', true), model('gemini-2.5-flash', true)] },
  { preset: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', models: [] },
  { preset: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', models: [model('gpt-4o', true), model('gpt-4o-mini', true)] },
  { preset: 'minimax', name: 'MiniMax', baseUrl: 'https://api.minimaxi.com/v1', models: [model('MiniMax-M4', true), model('MiniMax-M3.1-Flash', true), model('MiniMax-M3', true)] },
  { preset: 'moonshot', name: 'Kimi（Moonshot）', baseUrl: 'https://api.moonshot.cn/v1', models: [model('moonshot-v1-32k')] },
  { preset: 'zhipu', name: '智谱（GLM）', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', models: [model('glm-4-plus'), model('glm-4v-plus', true)] },
  { preset: 'dashscope', name: '通义千问（DashScope）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: [model('qwen-plus'), model('qwen-vl-plus', true)] },
  { preset: 'aiapi-network', name: 'AI API (aiapi.network)', baseUrl: 'https://api.aiapi.network/v1', models: [model('glm-5.3-flash'), model('gpt-6.1-terra')] },
  { preset: 'custom', name: '自定义 OpenAI 兼容服务商', baseUrl: '', models: [] },
]

const VISION_RE = /vision|-vl|4o|4v|gemini|claude/i
const badRequest = message => Object.assign(new Error(message), { status: 400 })

export function cleanBaseUrl(raw) {
  let url
  try {
    url = new URL(String(raw ?? '').trim())
  } catch {
    throw badRequest('模型接口地址不是有效的 URL。')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw badRequest('模型接口地址必须使用 https://（仅本机调试允许 http://localhost 或 127.0.0.1）。')
  }
  return url.href.replace(/\/+$/, '')
}

const originOf = url => { try { return new URL(url).origin } catch { return '' } }
const maskKey = key => (key.length > 8 ? `${key.slice(0, 3)}••••${key.slice(-4)}` : '••••')
const scrub = (text, key) => {
  let out = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (key) out = out.split(key).join('[已隐藏]')
  return out.replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]').slice(0, 300)
}

function toPublic({ apiKey, ...rest }) {
  return { ...rest, hasApiKey: Boolean(apiKey), apiKeyMask: apiKey ? maskKey(apiKey) : '' }
}

/**
 * Shallow-merge `patch` onto `prev`. An empty or omitted apiKey keeps the stored key unless the merged
 * baseUrl moved to another origin (never send provider A's key to B); `apiKey: null` clears it.
 */
function merge(prev, patch) {
  const next = { enabled: true, models: [], ...prev, ...patch }
  next.id = String(next.id || `${next.preset || 'custom'}-${globalThis.crypto.randomUUID().slice(0, 8)}`)
  next.baseUrl = cleanBaseUrl(next.baseUrl)
  const typed = typeof patch.apiKey === 'string' ? patch.apiKey.trim() : ''
  const keep = patch.apiKey !== null && prev?.apiKey && originOf(prev.baseUrl) === originOf(next.baseUrl)
  next.apiKey = typed || (keep ? prev.apiKey : '')
  return next
}

export function createProviderStore(storageArea = globalThis.chrome?.storage?.local, locks = globalThis.navigator?.locks) {
  let queue = Promise.resolve()
  const load = async () => (await storageArea.get(STORAGE_KEY))[STORAGE_KEY]?.providers ?? []
  const mutate = fn => {
    const run = async () => {
      const providers = await load()
      const result = await fn(providers)
      await storageArea.set({ [STORAGE_KEY]: { version: 1, providers } })
      return result
    }
    // Tab and side panel each have their own store: the read-modify-write must hold a cross-window lock.
    const locked = locks ? () => locks.request('wechat-studio:providers', run) : run
    const next = queue.then(locked, locked)
    queue = next.catch(() => {})
    return next
  }
  const upsertInto = (providers, patch) => {
    const i = providers.findIndex(p => p.id === patch.id)
    const next = merge(i >= 0 ? providers[i] : null, patch)
    if (i >= 0) providers[i] = next
    else providers.push(next)
    return next
  }
  const resolve = async idOrDraft => {
    const providers = await load()
    if (typeof idOrDraft === 'string') {
      const found = providers.find(p => p.id === idOrDraft)
      if (!found) throw Object.assign(new Error('没有这个模型服务商。'), { status: 404 })
      return found
    }
    return merge(providers.find(p => p.id === idOrDraft?.id) ?? null, idOrDraft ?? {})
  }
  const call = async (provider, path, init, fetchImpl) => {
    if (!provider.apiKey) throw badRequest('请先填写 API Key。')
    let res
    try {
      res = await fetchImpl(`${provider.baseUrl}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
        signal: AbortSignal.timeout(20_000),
      })
    } catch (err) {
      if (err?.code) throw err
      throw new Error(`连不上模型接口：${scrub(err?.message ?? err, provider.apiKey)}`)
    }
    const raw = await res.text().catch(() => '')
    let data = null
    try { data = JSON.parse(raw) } catch {}
    if (!res.ok) {
      const detail = scrub(data?.error?.message || data?.message || raw, provider.apiKey)
      throw Object.assign(new Error(`模型接口报错（HTTP ${res.status}）${detail ? `：${detail}` : ''}`), { status: 400 })
    }
    return data
  }

  const checkRecord = r => { cleanBaseUrl(r?.baseUrl) }

  return {
    checkRecord,
    list: load,
    listPublic: async () => (await load()).map(toPublic),
    upsert: patch => mutate(providers => toPublic(upsertInto(providers, patch ?? {}))),
    remove: id => mutate(providers => {
      const i = providers.findIndex(p => p.id === id)
      if (i >= 0) providers.splice(i, 1)
      return i >= 0
    }),
    async fetchModels(idOrDraft, fetchImpl = globalThis.fetch) {
      const data = await call(await resolve(idOrDraft), '/models', { method: 'GET' }, fetchImpl)
      return (Array.isArray(data?.data) ? data.data : [])
        .filter(m => typeof m?.id === 'string' && m.id)
        .map(m => ({ id: m.id, name: m.name || m.id, supportsImages: VISION_RE.test(m.id) }))
    },
    async testConnection(idOrDraft, fetchImpl = globalThis.fetch) {
      const provider = await resolve(idOrDraft)
      const modelId = idOrDraft?.model || provider.models?.[0]?.id
      if (!modelId) throw badRequest('请先添加至少一个模型。')
      await call(provider, '/chat/completions', {
        method: 'POST',
        body: JSON.stringify({ model: modelId, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }),
      }, fetchImpl)
      return { ok: true, model: modelId }
    },
    exportSanitized: async () => (await load()).map(({ apiKey, ...rest }) => rest),
    exportFull: load,
    importProviders: (records, { mode = 'merge-sanitized' } = {}) => mutate(providers => {
      for (const record of Array.isArray(records) ? records : []) {
        if (!record || typeof record !== 'object') continue
        const { apiKey, ...rest } = record
        upsertInto(providers, mode === 'merge-full' ? record : rest)
      }
      return providers.length
    }),
    applySyncedProviders: (mergedSanitized, removedIds = []) => mutate(providers => {
      const removed = new Set(Array.isArray(removedIds) ? removedIds : [])
      if (removed.size) {
        for (let i = providers.length - 1; i >= 0; i--) {
          if (removed.has(providers[i].id)) providers.splice(i, 1)
        }
      }
      for (const record of Array.isArray(mergedSanitized) ? mergedSanitized : []) {
        if (!record || typeof record !== 'object') continue
        checkRecord(record)
        const { apiKey, ...rest } = record
        upsertInto(providers, rest)
      }
      return providers.length
    }),
  }
}
