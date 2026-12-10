// Focus the existing studio tab or open one. runtime.getContexts (Chrome 116+) needs no `tabs` permission,
// unlike tabs.query({ url }), which silently matches nothing without it.
export async function openStudioTab(api = globalThis.chrome) {
  const url = api.runtime.getURL('studio.html')
  const [ctx] = await api.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] })
  if (!ctx || ctx.tabId == null || ctx.tabId < 0) return void await api.tabs.create({ url })
  await api.tabs.update(ctx.tabId, { active: true })
  await api.windows.update(ctx.windowId, { focused: true })
}
