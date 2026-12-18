// Same-origin image proxy for WeChat CDN images. Browsers on localhost/extension origins cannot
// read mmbiz.qpic.cn via CORS (it only allows a few origins), so canvas export and cropping fetch
// the bytes through the Host (DSH) or Chrome MV3 background instead.
//
// Security: only WeChat CDN hosts are allowed, including every redirect hop. The response is
// sniffed from magic bytes; other content is rejected rather than relayed to the page.
import { detectWechatImageMime, normalizeWechatImageUrl } from './wechat-image-url.js'

const MAX_PROXY_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_REDIRECTS = 3
const TIMEOUT_MS = 30_000
const FETCH_IMAGE_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function fail(message, status = 502) {
  return Object.assign(new Error(message), { status })
}

/**
 * Fetch image bytes from an allow-listed WeChat CDN host.
 * @param {string} url
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ buffer: Uint8Array, mime: string }>}
 */
export async function fetchWechatImage(url, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw fail('当前环境不支持图片代理。', 500)
  let target = normalizeWechatImageUrl(url)
  if (!target) throw fail('只允许读取白名单内的微信公众号图床图片（如 mmbiz.qpic.cn）。', 400)

  let res
  for (let redirects = 0; ; redirects++) {
    try {
      res = await fetchImpl(target, {
        redirect: 'manual',
        headers: {
          // Only advertise formats detectWechatImageMime can verify. In particular, do not
          // send image/avif: qpic negotiates by Accept and may return AVIF, which we reject.
          accept: 'image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5',
          'user-agent': FETCH_IMAGE_UA,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (err) {
      // Chrome can throw HOST_PERMISSION_REQUIRED when the user has not granted access to qpic.
      // Preserve the status/code so the UI can offer its "授权访问该域名并重试" action.
      if (err?.code === 'HOST_PERMISSION_REQUIRED') throw err
      throw fail('下载公众号图片失败，请检查网络后重试。', 502)
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (redirects >= MAX_REDIRECTS) throw fail('公众号图片重定向次数太多。', 502)
      const location = res.headers.get('location')
      if (!location) throw fail('公众号图片重定向缺少目标地址。', 502)
      const next = normalizeWechatImageUrl(new URL(location, target).href)
      if (!next) throw fail('公众号图片重定向到了非微信图床域名。', 502)
      target = next
      continue
    }
    break
  }

  // `redirect: 'manual'` hides the final URL in Chromium extension service workers. The wrapper used
  // by Chrome follows via host permissions instead, so check where the response actually came from.
  // Chrome cannot expose intermediate redirect hops to extension code: only the final URL is
  // rechecked here, while the user-granted host permission covers the chain. The DSH Host path above
  // does enforce the WeChat-only allow-list on every redirect hop.
  const finalUrl = res.url || target
  if (!normalizeWechatImageUrl(finalUrl)) throw fail('公众号图片重定向到了非微信图床域名。', 502)
  if (!res.ok) throw fail(`下载公众号图片失败（HTTP ${res.status}）。`, 502)
  const declared = Number(res.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > MAX_PROXY_IMAGE_BYTES) {
    throw fail('公众号图片超过 10 MB，无法读取。', 413)
  }
  let buffer
  try {
    buffer = new Uint8Array(await res.arrayBuffer())
  } catch {
    throw fail('读取公众号图片数据失败，请稍后重试。', 502)
  }
  if (buffer.length > MAX_PROXY_IMAGE_BYTES) throw fail('公众号图片超过 10 MB，无法读取。', 413)
  if (!buffer.length) throw fail('公众号图床返回了空图片。', 502)
  const mime = detectWechatImageMime(buffer)
  if (!mime) throw fail('公众号图床返回的不是可用的 PNG、JPEG、GIF 或 WebP 图片。', 415)
  return { buffer, mime }
}
