// 仅改写已知的纯预览资源地址，严禁修改稿件正文（blocks/markdown/text）、备稿文本或可持久化内容，
// 防止将临时 127.0.0.1 随机端口/Token 地址污染回持久化数据。

const PREVIEW_URL_KEYS = new Set(['previewUrl', 'styleReferenceUrl'])
const PREVIEW_HTML_PATH_RE = /^(?:layout|svg-cards\/preview)(?:\?|$)/
const PREP_ASSET_UPLOAD_PATH_RE = /^prep\/assets(?:\?|$)/

function toAssetUrl(value, basePrefix) {
  if (typeof value !== 'string') return value
  if (value.startsWith('wechat-studio/')) return basePrefix + value.slice('wechat-studio/'.length)
  if (value.startsWith('/wechat-studio/')) return basePrefix + value.slice('/wechat-studio/'.length)
  return value
}

function rewritePreviewUrlKeys(value, basePrefix) {
  if (value === null || value === undefined || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(item => rewritePreviewUrlKeys(item, basePrefix))
  let changed = false
  const out = {}
  for (const [key, val] of Object.entries(value)) {
    let next = val
    if (PREVIEW_URL_KEYS.has(key) && typeof val === 'string') {
      next = toAssetUrl(val, basePrefix)
    } else if (val && typeof val === 'object') {
      next = rewritePreviewUrlKeys(val, basePrefix)
    }
    if (next !== val) changed = true
    out[key] = next
  }
  return changed ? out : value
}

export function rewritePreviewFields(requestPath, payload, basePrefix) {
  if (!basePrefix || payload === null || payload === undefined || typeof payload !== 'object') {
    return payload
  }
  const cleanPath = String(requestPath ?? '').replace(/^\/?wechat-studio\//, '').replace(/^\/+/, '')
  let next = rewritePreviewUrlKeys(payload, basePrefix)

  if (PREP_ASSET_UPLOAD_PATH_RE.test(cleanPath) && typeof next.url === 'string') {
    const rewrittenUrl = toAssetUrl(next.url, basePrefix)
    if (rewrittenUrl !== next.url) next = { ...next, url: rewrittenUrl }
  }

  if (PREVIEW_HTML_PATH_RE.test(cleanPath) && typeof next.html === 'string' && next.html.includes('wechat-studio/')) {
    const rewrittenHtml = next.html.replace(/(src|href)=(['"])\/?wechat-studio\//g, `$1=$2${basePrefix}`)
    if (rewrittenHtml !== next.html) next = { ...next, html: rewrittenHtml }
  }

  return next
}

export function buildTransportError(body, status) {
  const error = new Error(body?.error || `请求失败（${status}）`)
  error.status = status
  if (body?.code) error.code = body.code
  if (body?.activeJobId) error.activeJobId = body.activeJobId
  if (Array.isArray(body?.affectedPaths)) error.affectedPaths = body.affectedPaths
  return error
}
