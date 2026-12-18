// Global fetch adapter for extension pages: permission-aware external requests, and redirect: 'manual'
// emulated as 'follow' plus a public-host check on the final URL. Chromium extension code cannot see
// intermediate manual redirect hops, so per-hop checks remain the caller's/Host's responsibility.
import { createPermissionAwareFetch, externalUrl, hasOriginPermission } from './permissions.js'
import { isIP } from './shims/net.js'

// Same rules as src/wechat.js assertPublicHttpUrl.
function isPrivateAddress(host) {
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    return a >= 224
  }
  const lower = host.toLowerCase()
  if (lower === '::' || lower === '::1') return true
  if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true
  if (/^fe[89ab]/.test(lower)) return true
  if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7))
  return false
}

function assertPublicHttpUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('图片地址无效')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('图片地址必须是 http(s) 链接')
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) throw new Error('图片地址缺少主机名')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('图片地址不允许指向内网')
  }
  if (isIP(host) && isPrivateAddress(host)) throw new Error('图片地址不允许指向内网')
  return parsed
}

export function createChromeFetch(nativeFetch, permsApi, { responseUrl = res => res.url, redirected = res => res.redirected } = {}) {
  const guarded = createPermissionAwareFetch(nativeFetch, permsApi)
  return async (input, init) => {
    if (!externalUrl(input)) return nativeFetch(input, init)
    const method = String(init?.method ?? input?.method ?? 'GET').toUpperCase()
    if (init?.redirect !== 'manual' || (method !== 'GET' && method !== 'HEAD')) return guarded(input, init)
    let res
    try {
      res = await guarded(input, { ...init, redirect: 'follow' })
    } catch (err) {
      // Start origin is granted but the request still failed: if it redirects, the hop target (which the browser
      // hides) lacks permission, so asking for the start origin again would loop. Ask for all https hosts instead.
      if (!(err instanceof TypeError) || !await hasOriginPermission(externalUrl(input), permsApi)) throw err
      const probe = await nativeFetch(input, { ...init, redirect: 'manual' }).catch(() => null)
      if (probe?.type !== 'opaqueredirect') throw err
      throw Object.assign(new Error('图片地址跳转到了其他域名，需要授权访问 https://*/* 才能继续，请点击「授权访问该域名并重试」。'), {
        code: 'HOST_PERMISSION_REQUIRED', origin: 'https://*/*', status: 403,
      })
    }
    if (redirected(res)) assertPublicHttpUrl(responseUrl(res))
    return res
  }
}
