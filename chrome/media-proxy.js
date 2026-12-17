// Read-only media proxy: serves the binary GET routes of src/host.js from the VFS-backed Store.
// Mirrors host.js `route()` (status codes, headers, query validation) using only exported src/ readers.
import { Store, JsonStore } from '../src/store.js'
import { PREP_EMPTY, readPrepAsset } from '../src/prep.js'
import { coverDownloadName, readCover } from '../src/cover.js'
import { coverRuns } from '../src/duplicate-article.js'
import { readInlineAsset } from '../src/inline-assets.js'
import { readCustomStylePreview, readDraftPreview, resolveCoverStyle } from '../src/custom-cover-styles.js'
import { readCustomInlineStylePreview, readCustomInlineStyleReference, readInlineDraftPreview } from '../src/custom-inline-styles.js'
import { assertAssetId, findAsset, LIBRARY_MIME, libraryStoreFor, readLibraryFile } from '../src/image-library.js'
import { PREVIEW_SVG_CSP, readPersonalTemplatePreview } from '../src/xhs-personal-templates.js'
import { readNewspicAsset } from '../src/newspic-assets.js'
import { fetchWechatImage } from '../src/wechat-image-proxy.js'

export const MEDIA_ROUTE_PATHS = Object.freeze([
  'prep/assets', 'cover/image', 'inline-diagrams/image',
  'cover-styles/preview', 'cover-styles/draft-preview',
  'inline-styles/preview', 'inline-styles/style-ref', 'inline-styles/draft-preview',
  'library/file',
  'xhs-templates/preview', 'newspic/assets', 'wechat-image',
])

const PREP_ASSET_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const NOSNIFF = { 'x-content-type-options': 'nosniff' }
const IMMUTABLE = 'private, max-age=31536000, immutable'
const NO_STORE = 'private, no-store'
const enc = new TextEncoder()

export const isMediaRoutePath = path => MEDIA_ROUTE_PATHS.includes(path)

const failure = (status, message) => ({
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: enc.encode(JSON.stringify({ error: message })),
})
const bytes = b => new Uint8Array(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength ?? b.length)
const ok = (buffer, headers) => ({ status: 200, headers, body: bytes(buffer) })

/** host.js mustFind: explicit id, else the current article. */
function mustFind(state, id) {
  const article = state.articles.find(a => a.id === (id ?? state.currentId))
  if (!article) throw Object.assign(new Error('文章不存在'), { status: 404 })
  return article
}

/** Extract the route path after `/wechat-studio/` exactly like host.js. */
const routePath = url => url.pathname.replace(/^.*\/wechat-studio\/?/, '')

async function imageStyleRoute(read, param, fallbackMsg, url, root) {
  try {
    const { buffer, contentType } = await read(root, url.searchParams.get(param))
    return ok(buffer, { 'content-type': contentType, 'cache-control': NO_STORE })
  } catch (err) {
    return failure(err.status || 404, err.message || fallbackMsg)
  }
}

/**
 * Handle one same-origin media GET. Returns null when the URL is not a media route.
 * @returns {Promise<{status:number, headers:Record<string,string>, body:Uint8Array}|null>}
 */
export async function handleMediaRequest(urlString, { storeRoot = '/workspace', fetchImpl = globalThis.fetch } = {}) {
  const url = new URL(urlString)
  const path = routePath(url)
  if (!isMediaRoutePath(path)) return null
  const store = new Store(storeRoot)
  const root = store.root
  const q = url.searchParams

  switch (path) {
    case 'prep/assets':
      try {
        const assetId = (q.get('id') ?? '').trim().toLowerCase()
        let ext = (q.get('ext') ?? '').trim().toLowerCase()
        if (!ext && PREP_ASSET_UUID_RE.test(assetId)) {
          const prep = await new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY }).read()
          const matched = (prep.notes ?? []).find(n => n?.image?.assetId?.toLowerCase() === assetId)
          if (matched?.image?.ext) ext = String(matched.image.ext).toLowerCase()
        }
        const { buffer, mimeType } = await readPrepAsset(root, assetId, ext)
        return ok(buffer, { 'content-type': mimeType, 'cache-control': IMMUTABLE, ...NOSNIFF })
      } catch (err) {
        return failure(err.status || 404, err.message || '备稿图片不存在。')
      }
    case 'wechat-image':
      try {
        const { buffer, mime } = await fetchWechatImage(q.get('url') ?? '', fetchImpl)
        return ok(buffer, { 'content-type': mime, 'cache-control': 'private, max-age=86400', ...NOSNIFF })
      } catch (err) {
        return failure(err.status || 502, err.message || '读取公众号图片失败。')
      }
    case 'cover-styles/preview':
      return imageStyleRoute(readCustomStylePreview, 'id', '预览图不存在。', url, root)
    case 'cover-styles/draft-preview':
      return imageStyleRoute(readDraftPreview, 'token', '试生成样图不存在。', url, root)
    case 'inline-styles/preview':
      return imageStyleRoute(readCustomInlineStylePreview, 'id', '预览图不存在。', url, root)
    case 'inline-styles/style-ref':
      return imageStyleRoute(readCustomInlineStyleReference, 'id', '风格参考图不存在。', url, root)
    case 'inline-styles/draft-preview':
      return imageStyleRoute(readInlineDraftPreview, 'token', '试生成样图不存在。', url, root)
    case 'library/file':
      try {
        const id = String(q.get('id') ?? '').toLowerCase()
        assertAssetId(id)
        const asset = findAsset(await libraryStoreFor(store).read(), id)
        const buffer = await readLibraryFile(root, asset.id, asset.format)
        const headers = { 'content-type': LIBRARY_MIME[asset.format], 'cache-control': IMMUTABLE, ...NOSNIFF }
        if (q.has('download')) {
          headers['content-disposition'] = `attachment; filename="library-${asset.id.slice(0, 8)}.${asset.format === 'jpeg' ? 'jpg' : 'png'}"`
        }
        return ok(buffer, headers)
      } catch (err) {
        return failure(err.status || 500, err.message)
      }
    case 'xhs-templates/preview':
      try {
        const result = await readPersonalTemplatePreview(root, q.get('id') ?? '', q.get('role') ?? '')
        if (!result) return failure(404, '个人模板样张不存在。')
        return ok(enc.encode(result.svg), {
          'content-type': result.contentType || 'image/svg+xml; charset=utf-8',
          'cache-control': NO_STORE,
          ...NOSNIFF,
          'content-security-policy': PREVIEW_SVG_CSP,
        })
      } catch (err) {
        return failure(err.status || 404, err.message || '个人模板样张读取失败。')
      }
    case 'newspic/assets':
      try {
        const hash = String(q.get('hash') ?? '').trim().toLowerCase()
        const asset = await readNewspicAsset(root, hash)
        return ok(asset.buffer, { 'content-type': asset.mimeType, 'cache-control': IMMUTABLE, ...NOSNIFF })
      } catch (err) {
        return failure(err.status || 404, err.message || '素材文件不存在')
      }
  }

  // inline-diagrams/image and cover/image resolve the article first (host.js mustFind -> 404 on miss).
  let article
  try {
    article = mustFind(await store.read(), q.get('id'))
  } catch (err) {
    return failure(err.status || 500, err.message)
  }
  if (path === 'inline-diagrams/image') {
    if (article.archivedAt) return failure(409, '归档稿件不能读取插图。')
    try {
      const asset = q.get('asset')
      const diagramId = q.get('diagram') ?? article.inlineDiagrams?.find(item => item.assetId === asset || item.history?.some(h => h?.assetId === asset))?.id
      const image = await readInlineAsset(root, article, diagramId, asset)
      const diagram = article.inlineDiagrams?.find(item => item.id === diagramId)
      const headers = { 'content-type': 'image/png', 'cache-control': IMMUTABLE }
      if (q.has('download')) {
        const title = String(diagram?.title ?? '正文插图').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || '正文插图'
        const filename = encodeURIComponent(`${title}.png`).replace(/'/g, '%27')
        headers['content-disposition'] = `attachment; filename="inline-diagram.png"; filename*=UTF-8''${filename}`
      }
      return ok(image, headers)
    } catch (err) {
      return failure(err.status || 404, err.message || '插图文件不存在')
    }
  }
  // cover/image
  const id = q.get('asset')
  const run = coverRuns(article).find(r => r.images.some(image => image.id === id))
  if (!run) return failure(404, '未找到封面')
  const format = run.format ?? 'png'
  let image
  try {
    image = await readCover(root, id, format)
  } catch {
    return failure(404, '封面文件不存在')
  }
  const headers = { 'content-type': `image/${format}`, 'cache-control': NO_STORE }
  if (q.has('download')) {
    const liveStyle = await resolveCoverStyle(root, run.style)
    const filename = coverDownloadName(article, run, id, liveStyle?.name ?? '')
    const encoded = encodeURIComponent(filename).replace(/'/g, '%27')
    headers['content-disposition'] = `attachment; filename="cover.${format}"; filename*=UTF-8''${encoded}`
  }
  return ok(image, headers)
}

export function parseContentDispositionFilename(header) {
  const raw = String(header ?? '')
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(raw)
  if (star) {
    try { return decodeURIComponent(star[1].trim().replace(/^"(.*)"$/, '$1')) } catch {}
  }
  const plain = /filename\s*=\s*"([^"\r\n]+)"|filename\s*=\s*([^;\r\n]+)/i.exec(raw)
  return (plain?.[1] ?? plain?.[2] ?? '').trim()
}

export function resolveMediaDownloadUrl(href, pageOrigin) {
  if (!href || !pageOrigin) return null
  let url, base
  try {
    base = new URL(pageOrigin)
    url = new URL(href, base)
  } catch { return null }
  if (url.protocol !== base.protocol || url.host !== base.host || !url.pathname.includes('/wechat-studio/')) return null
  return isMediaRoutePath(routePath(url)) ? url.href : null
}

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
}

export async function prepareMediaDownload(urlString, { storeRoot = '/workspace', explicitFilename = '' } = {}) {
  const res = await handleMediaRequest(urlString, { storeRoot })
  if (!res) throw new Error('未找到可下载的文件。')
  if (res.status !== 200) {
    let message = `下载失败（HTTP ${res.status}）`
    try {
      const parsed = JSON.parse(new TextDecoder().decode(res.body))
      if (parsed?.error) message = parsed.error
    } catch {}
    throw new Error(message)
  }
  const contentType = res.headers['content-type'] || 'application/octet-stream'
  const ext = MIME_EXT[contentType.split(';')[0].trim().toLowerCase()]
  const filename = String(explicitFilename ?? '').trim()
    || parseContentDispositionFilename(res.headers['content-disposition'])
    || (ext ? `download.${ext}` : 'download')
  return { bytes: res.body, contentType, filename }
}
