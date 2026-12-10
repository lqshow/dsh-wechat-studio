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

/** 后台封面 / 插图 / 飞书图片转存任务把错误写进稿件状态而不是 toast：从这些文案里找授权标记。 */
export function parseJobPermissionError(article) {
  const inline = article?.inlineDiagramMessage
  return parsePermissionError(article?.coverError ?? '')
    ?? (inline?.error ? parsePermissionError(inline.text ?? '') : null)
    ?? parsePermissionError(article?.imageImport?.error ?? '')
}

const SETTINGS_URL_FIELDS = ['zhuqueEndpoint', 'geminiBaseUrl', 'openaiBaseUrl', 'compatBaseUrl']
/** 设置保存时要在点击手势里一并申请授权的自定义地址（朱雀 endpoint、生图 baseUrl、R2 上传与公开域名），patch 优先，其次已保存值。 */
export function settingsEndpointUrls(settings, patch) {
  const urls = SETTINGS_URL_FIELDS.map(f => patch?.[f] ?? settings?.[f])
  if ((patch?.imageHost ?? settings?.imageHost) === 'r2') {
    const accountId = String(patch?.r2?.accountId ?? settings?.r2?.accountId ?? '').trim()
    if (/^[a-z0-9-]+$/i.test(accountId)) urls.push(`https://${accountId}.r2.cloudflarestorage.com/`)
    urls.push(patch?.r2?.publicBaseUrl ?? settings?.r2?.publicBaseUrl)
  }
  return [...new Set(urls.filter(u => typeof u === 'string' && /^https?:\/\//i.test(u.trim())).map(u => u.trim()))]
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
