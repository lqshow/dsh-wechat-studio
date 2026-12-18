// 微信公众号官方图床：正文插图走 /cgi-bin/media/uploadimg，GIF 走永久素材。
import { fetchAccessToken, fetchRemoteImage, isWechatImageUrl, uploadContentImageBuffer } from './wechat.js'

const MAX_LOCAL_IMAGE = 10 * 1024 * 1024
const TOKEN_TTL_MS = 7000 * 1000
let tokenCache = null

const fail = (message, status = 502) => Object.assign(new Error(message), { status })

function assertConfig(config) {
  if (!config?.appId || !config?.appSecret) {
    throw fail('请先在「公众号凭证」里保存 AppID 与 AppSecret，再使用公众号图床。', 400)
  }
}

async function getToken(config, fetchImpl) {
  const key = `${config.appId}\u0000${config.appSecret}`
  if (tokenCache?.key === key && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.token
  const token = await fetchAccessToken(config.appId, config.appSecret, fetchImpl)
  if (!token) throw fail('微信没有返回 access_token，请检查公众号凭证。')
  tokenCache = { key, token, expiresAt: Date.now() + TOKEN_TTL_MS }
  return token
}

async function uploadBuffer(buffer, config, fetchImpl) {
  assertConfig(config)
  let token = await getToken(config, fetchImpl)
  try {
    return await uploadContentImageBuffer(token, buffer, fetchImpl)
  } catch (error) {
    if (![40001, 40014, 42001].includes(error?.errcode)) throw error
    tokenCache = null
    token = await getToken(config, fetchImpl)
    return await uploadContentImageBuffer(token, buffer, fetchImpl)
  }
}

function ensureImageUrl(raw) {
  const value = String(raw ?? '').trim()
  if (!isWechatImageUrl(value)) throw fail('微信没有返回可用的图片地址，请稍后重试。')
  const url = new URL(value)
  if (url.protocol === 'http:') url.protocol = 'https:'
  return url.href
}

export async function uploadInlineImage(image, config, _ids, fetchImpl = fetch) {
  assertConfig(config)
  if (!Buffer.isBuffer(image) || !image.length) throw fail('本机插图文件为空，请重新生成后再试。', 400)
  return ensureImageUrl(await uploadBuffer(image, config, fetchImpl))
}

export async function uploadLocalImage(image, config, fetchImpl = fetch) {
  assertConfig(config)
  if (!Buffer.isBuffer(image) || !image.length) throw fail('本地图片为空，请重新选择文件后再试。', 400)
  if (image.length > MAX_LOCAL_IMAGE) throw fail('本地图片不能超过 10 MB。', 400)
  return ensureImageUrl(await uploadBuffer(image, config, fetchImpl))
}

export async function transferFeishuImages(urls, config, progress, fetchImpl = fetch) {
  assertConfig(config)
  let next = 0
  const failures = []
  async function worker() {
    while (next < urls.length) {
      const index = next++
      const url = urls[index]
      let result
      try {
        const buffer = await fetchRemoteImage(url, fetchImpl)
        result = ensureImageUrl(await uploadBuffer(buffer, config, fetchImpl))
      } catch (error) {
        failures.push({ index, detail: error?.message || '上传公众号图床失败' })
      }
      progress(url, result)
    }
  }
  await Promise.all(Array.from({ length: Math.min(urls.length, 2) }, worker))
  const first = failures.sort((a, b) => a.index - b.index)[0]
  return first ? `第 ${first.index + 1} 张飞书图片转存失败：${first.detail}` : null
}
