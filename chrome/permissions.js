// chrome.permissions helpers for optional host access (https://*/* plus local http debugging hosts).
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])
const permissions = permsApi => permsApi ?? globalThis.chrome?.permissions

export function originPatternFor(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol === 'https:') return `https://${u.hostname}/*`
  if (u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname)) return `http://${u.hostname}/*`
  return null
}

/** Absolute http(s) URL of a request that leaves the extension origin, else null (same-origin / chrome-extension:). */
export function externalUrl(input) {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url
  let u
  try {
    u = new URL(raw, globalThis.location?.href)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  return u.origin === globalThis.location?.origin ? null : u.href
}

export async function hasOriginPermission(url, permsApi) {
  const origin = originPatternFor(url)
  return Boolean(origin && await permissions(permsApi)?.contains({ origins: [origin] }))
}

export async function requestOriginsPermission(urls, permsApi) {
  const origins = [...new Set(urls.map(originPatternFor).filter(Boolean))]
  if (!origins.length) return true
  return Boolean(await permissions(permsApi)?.request({ origins }))
}

export const requestOriginPermission = (url, permsApi) => requestOriginsPermission([url], permsApi)

export function createPermissionAwareFetch(baseFetch, permsApi) {
  return async (input, init) => {
    try {
      return await baseFetch(input, init)
    } catch (err) {
      const url = externalUrl(input)
      const origin = url && originPatternFor(url)
      if (!(err instanceof TypeError) || !origin || await hasOriginPermission(url, permsApi)) throw err
      throw Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
        code: 'HOST_PERMISSION_REQUIRED', origin, status: 403,
      })
    }
  }
}
