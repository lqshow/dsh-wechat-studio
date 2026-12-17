// Shared WeChat CDN URL helpers for Host, Chrome background and the browser client.
// This module is intentionally free of Node builtins so every runtime can import it.

// Keep this list in sync with chrome/manifest.js host_permissions. The Chrome extension needs
// explicit (non-wildcard) host permissions, so accepting a host here that is absent from the
// manifest would produce a proxy URL that only fails later inside the MV3 background worker.
export const WECHAT_IMAGE_HOSTS = Object.freeze([
  'mmbiz.qpic.cn',
  'mmbiz.qlogo.cn',
  'mmecoa.qpic.cn',
  'wx.qlogo.cn',
  'thirdwx.qlogo.cn',
])

function isWechatImageHost(host) {
  return WECHAT_IMAGE_HOSTS.includes(host)
}

/**
 * Normalize a WeChat CDN image URL. Only WECHAT_IMAGE_HOSTS are accepted; protocol-relative URLs
 * are treated as HTTPS and plain HTTP is upgraded to HTTPS so the Chrome extension's exact HTTPS
 * host permissions always match. Returns null for anything else (including userinfo URLs).
 */
export function normalizeWechatImageUrl(value) {
  let raw = String(value ?? '').trim()
  if (!raw) return null
  if (raw.startsWith('//')) raw = `https:${raw}`
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  if (!isWechatImageHost(parsed.hostname.toLowerCase())) return null
  if (parsed.protocol === 'http:') parsed.protocol = 'https:'
  return parsed.href
}

/** True for a WeChat CDN image URL (supports protocol-relative input). */
export function isWechatImageUrl(value) {
  return normalizeWechatImageUrl(value) !== null
}

/** Same-origin Host/background proxy path for a WeChat CDN image, or null for other URLs. */
export function wechatImageProxyPath(value) {
  const normalized = normalizeWechatImageUrl(value)
  if (!normalized) return null
  return `wechat-image?url=${encodeURIComponent(normalized)}`
}

/** Identify the image formats accepted by the proxy from magic bytes (never trust Content-Type). */
export function detectWechatImageMime(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer ?? 0)
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
      bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'image/gif'
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  return ''
}
