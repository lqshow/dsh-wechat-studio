// Chrome 扩展宿主的纯视图模型：模型弹窗默认页签、HOST_PERMISSION_REQUIRED 授权提示解析。不依赖 React 与浏览器。

/** 还没有任何服务商配置 Key 时，先停在「服务商与密钥」。 */
export function defaultChromeModelTab(providers) {
  return (providers ?? []).some(p => p?.hasApiKey) ? 'slots' : 'providers'
}

// chrome/permissions.js 的报错文案就是标记：src/ 里有些地方会 new Error(err.message) 重包，丢掉 .code/.origin。
const MARKER_RE = /需要授权访问 (https?:\/\/[^\s/]+\/\*) 才能继续/

/** 从结构化错误或其文案里取出缺失的 origin 匹配模式，取不到返回 null。 */
export function parsePermissionError(err) {
  if (!err) return null
  if (err.code === 'HOST_PERMISSION_REQUIRED' && err.origin) return { origin: String(err.origin) }
  const origin = String(typeof err === 'string' ? err : err.message ?? '').match(MARKER_RE)?.[1]
  return origin ? { origin } : null
}

/**
 * Remembers the latest request that failed for a missing host permission, keyed by its origin.
 * retry(origin) replays it only for that same origin; a later successful write (non-GET) or clear() drops it.
 * Background GET polling does not clear it, so a pending grant survives state refreshes.
 */
export function createPermissionRetry() {
  let pending = null
  return {
    async call(fn, { method = 'GET', replay = fn } = {}) {
      try {
        const out = await fn()
        if (String(method).toUpperCase() !== 'GET') pending = null
        return out
      } catch (err) {
        const hit = parsePermissionError(err)
        if (hit) pending = { origin: hit.origin, fn: replay }
        throw err
      }
    },
    async retry(origin) {
      const hit = pending?.origin === origin ? pending : null
      pending = null
      if (!hit) return false
      await hit.fn()
      return true
    },
    clear() { pending = null },
  }
}
