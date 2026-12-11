// ctx for src/host.js inside the extension page: BYOK providers behind the ctx.get('llm') contract.
import { createStandaloneCtx } from '../src/cli-llm.js'

export function createChromeCtx({ providerStore, fetchImpl } = {}) {
  let ready = []
  const refresh = async () => (ready = (await providerStore.list()).filter(p => p.enabled !== false && p.apiKey))
  void refresh().catch(() => {})
  const find = async id => (await refresh()).find(p => p.id === id)

  const llm = {
    listProviders: async () => (await refresh()).map(p => ({ id: p.id, name: p.name || p.id })),
    listModels: async id => ((await find(id))?.models ?? []).map(m => ({
      id: m.id, name: m.name || m.id, inputModalities: m.supportsImages ? ['text', 'image'] : ['text'],
    })),
    async prepareCall(options = {}, signal, cb) {
      const provider = await find(options.provider)
      if (!provider) throw Object.assign(new Error('这个模型服务商不存在、已停用或还没填 API Key，请在模型设置里检查。'), { status: 400 })
      const { apiKey, baseUrl } = provider
      return createStandaloneCtx({ apiKey, baseUrl, model: options.model, fetchImpl }).get('llm').prepareCall(options, signal, cb)
    },
  }
  // Synchronous by contract: answers from the last refreshed provider list.
  const agentDefaultModel = {
    currentSelection() {
      const provider = ready.find(p => p.models?.length)
      return provider ? { provider: provider.id, model: provider.models[0].id } : null
    },
  }
  const services = { llm, agentDefaultModel, connection: { admit: () => ({ peer: { principal: { kind: 'owner' } } }) }, logger: console }
  return { get: name => services[name] ?? null, refresh }
}
