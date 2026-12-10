// 复制到公众号与推送草稿箱：三档本机图片处理（spec 5.4）。
// 第 1 档（配了 Cloudinary）：复制前上传本机图并替换地址；第 2 档（配了公众号）：推草稿时经
// createVaultFetch 让 rewriteContentImages 直接读 vault 字节；第 3 档：照常复制，列出会缺的图。
import { createHash } from 'node:crypto'
import { renderWechatHtml } from '../src/layout.js'
import { detectImageFormat, uploadLocalImage } from '../src/cloudinary.js'
import { pushWechatDraft } from '../src/wechat.js'
import { toArticle } from './meta.js'
import { createVaultFetch } from './request-adapter.js'

const REASON_LOCAL = '本机图片，需要在公众号后台手动补传'
const REASON_MISSING = '在 vault 里找不到这张图'

const indexOf = image => Number.parseInt(image.url.split('/').pop(), 10)
const hasCloudinary = c => Boolean(c?.cloudName?.trim() && c.apiKey?.trim() && c.apiSecret?.trim())
// 占位地址按带引号的完整属性值替换：/1 不会误改 /10
const replaceSrc = (html, from, to) => html.split(`"${from}"`).join(`"${to}"`)

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }
function htmlToText(html) {
  return html
    .replace(/<(?:br|\/p|\/section|\/h\d|\/li)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ENTITIES[e])
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const render = async (markdown, prefs, brand) =>
  (await renderWechatHtml(markdown, { style: prefs.style, theme: prefs.theme, color: prefs.color ?? undefined, brand })).html

export function imageSummary(images) {
  return {
    local: images.filter(i => i.kind === 'local'),
    missing: images.filter(i => i.kind === 'missing'),
    remote: images.filter(i => i.kind === 'remote'),
  }
}

/**
 * @param {{markdown: string, images: object[], prefs: object, brand?: object, settings: object,
 *   readLocal: (index: number) => Promise<{bytes: Uint8Array, mime: string} | null>, fetchImpl: typeof fetch,
 *   cache: Record<string, string>}} args cache 为 settings.uploadCache（内容哈希 → 图床地址），会被就地写入
 */
export async function prepareCopy({ markdown, images, prefs, brand, settings, readLocal, fetchImpl, cache }) {
  let html = await render(markdown, prefs, brand)
  const { local, missing } = imageSummary(images)
  const unresolved = []
  if (hasCloudinary(settings?.cloudinary)) {
    for (const image of local) {
      try {
        const file = await readLocal(indexOf(image))
        if (!file) throw new Error(REASON_MISSING)
        const buffer = Buffer.from(file.bytes)
        const hash = createHash('sha256').update(buffer).digest('hex')
        cache[hash] ??= await uploadLocalImage(buffer, settings.cloudinary, fetchImpl)
        html = replaceSrc(html, image.url, cache[hash])
      } catch (err) {
        unresolved.push({ link: image.link, reason: err.message })
      }
    }
  } else {
    for (const image of local) unresolved.push({ link: image.link, reason: REASON_LOCAL })
  }
  for (const image of missing) unresolved.push({ link: image.link, reason: REASON_MISSING })
  return { html, text: htmlToText(html), unresolved }
}

/** 封面字节 → pushWechatDraft 的 cover 参数；不是 PNG/JPG 就退回占位图并给警告。 */
export function coverFrom(bytes) {
  if (!bytes) return { cover: null, warnings: [] }
  const buffer = Buffer.from(bytes)
  const format = detectImageFormat(buffer)
  if (format?.ext === 'png' || format?.ext === 'jpg') return { cover: { buffer, format: format.ext === 'jpg' ? 'jpeg' : 'png' }, warnings: [] }
  return { cover: null, warnings: ['封面只支持 PNG/JPG，已用占位图'] }
}

export async function pushDraft({ markdown, images, prefs, brand, settings, title, frontmatter, cover, readLocal, fetchImpl }) {
  const html = await render(markdown, prefs, brand)
  const result = await pushWechatDraft({
    article: toArticle({ title, frontmatter, markdown }),
    html,
    settings: { mp: settings.mp },
    cover,
    fetchImpl: createVaultFetch(fetchImpl, readLocal),
  })
  const missing = imageSummary(images).missing.map(i => `找不到图片 ${i.link}，草稿里这张图是空的。`)
  return { mediaId: result.mediaId, warnings: [...result.warnings, ...missing] }
}
