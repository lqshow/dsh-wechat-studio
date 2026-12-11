// Chrome extension Google Drive OAuth integration:
// - mode 'official': chrome.identity.getAuthToken({ interactive, scopes: [drive.file] })
// - mode 'custom': chrome.identity.launchWebAuthFlow + PKCE + refresh_token
import { CLOUD_ERROR_CODES, CloudError } from '../src/cloud-backend.js'
import { readSyncConfig, writeSyncConfig } from '../src/cloud-config.js'
import {
  GDRIVE_SCOPE,
  buildGDriveAuthUrl,
  createGDriveBackend,
  createPkcePair,
  exchangeGDriveCode,
  fetchGDriveUserProfile,
  refreshGDriveToken,
} from '../src/cloud-gdrive.js'

const REFRESH_SKEW_MS = 60_000
const MISSING_OFFICIAL_CLIENT_MSG =
  '当前扩展构建未内置官方 Google OAuth Client ID，请展开下方「高级选项：自定义 OAuth Client ID」填写自建客户端 ID（或使用官方商店构建版）。'

const tokenCache = new Map()
const inflightRefresh = new Map()

function cacheKeyOf(gd) {
  return `${gd?.mode || 'official'}:${gd?.customClientId || ''}:${gd?.accountSub || ''}`
}

function extractAuthToken(res) {
  if (typeof res === 'string') return res.trim()
  if (res && typeof res === 'object' && typeof res.token === 'string') return res.token.trim()
  return ''
}

function hasOfficialClientId(manifest) {
  const id = String(manifest?.oauth2?.client_id ?? '').trim()
  return Boolean(id && !id.startsWith('REPLACE_'))
}

/**
 * Connect Google Drive in Chrome MV3 via `chrome.identity.getAuthToken` (official)
 * or `chrome.identity.launchWebAuthFlow` with PKCE (custom Client ID).
 */
export async function connectChromeGDrive({
  mode = 'official',
  customClientId = '',
  customClientSecret = '',
  rootFolderName = 'WeChat Studio Sync',
  identityApi = globalThis.chrome?.identity,
  manifest = globalThis.chrome?.runtime?.getManifest?.(),
  fetchImpl = fetch,
} = {}) {
  const cleanCustomId = String(customClientId ?? '').trim()
  const cleanCustomSecret = String(customClientSecret ?? '').trim()
  const resolvedMode = mode === 'custom' || cleanCustomId ? 'custom' : 'official'

  if (!identityApi) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '当前浏览器环境不支持 chrome.identity 授权。', 400)
  }

  let gdriveConfig
  if (resolvedMode === 'custom') {
    if (!cleanCustomId) {
      throw Object.assign(new Error('请填写自定义 Google OAuth Client ID。'), { status: 400 })
    }
    if (typeof identityApi.launchWebAuthFlow !== 'function' || typeof identityApi.getRedirectURL !== 'function') {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '当前浏览器不支持 launchWebAuthFlow 自定义 OAuth 流程。', 400)
    }
    const redirectUri = identityApi.getRedirectURL('oauth2')
    const pkce = await createPkcePair()
    const authUrl = buildGDriveAuthUrl({
      clientId: cleanCustomId,
      redirectUri,
      codeChallenge: pkce.codeChallenge,
      state: pkce.state,
      scope: GDRIVE_SCOPE,
    })

    let redirectedUrl
    try {
      redirectedUrl = await identityApi.launchWebAuthFlow({ url: authUrl, interactive: true })
    } catch (err) {
      throw new CloudError(
        CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
        `Google Drive 授权未完成或已取消：${err?.message || '请重试'}`,
        401,
      )
    }
    if (!redirectedUrl) {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google Drive 授权已取消。', 401)
    }

    const callbackUrl = new URL(redirectedUrl)
    const oauthErr = callbackUrl.searchParams.get('error')
    if (oauthErr) {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, `Google 拒绝或取消授权（${oauthErr}）。`, 401)
    }
    const code = callbackUrl.searchParams.get('code') || ''
    const state = callbackUrl.searchParams.get('state') || ''
    if (!code || state !== pkce.state) {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google Drive 授权回调校验失败（state 不匹配）。', 401)
    }

    const tokens = await exchangeGDriveCode({
      code,
      clientId: cleanCustomId,
      clientSecret: cleanCustomSecret,
      redirectUri,
      codeVerifier: pkce.codeVerifier,
    }, fetchImpl)

    const profile = await fetchGDriveUserProfile(tokens.accessToken, fetchImpl)
    const backend = await createGDriveBackend({
      getAccessToken: async () => tokens.accessToken,
      rootFolderName,
    }, fetchImpl)

    gdriveConfig = {
      mode: 'custom',
      customClientId: cleanCustomId,
      customClientSecret: cleanCustomSecret,
      accountEmail: profile.emailAddress,
      accountSub: profile.accountSub,
      rootFolderId: backend.rootFolderId,
      rootFolderName,
      refreshToken: tokens.refreshToken,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
    }
    tokenCache.set(cacheKeyOf(gdriveConfig), {
      accessToken: tokens.accessToken,
      expiresAt: tokens.accessTokenExpiresAt,
      refreshToken: tokens.refreshToken,
    })
  } else {
    if (!hasOfficialClientId(manifest)) {
      throw Object.assign(new Error(MISSING_OFFICIAL_CLIENT_MSG), { status: 400 })
    }
    if (typeof identityApi.getAuthToken !== 'function') {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '当前扩展缺少 identity.getAuthToken 权限。', 403)
    }

    let token = ''
    try {
      token = extractAuthToken(await identityApi.getAuthToken({ interactive: true, scopes: [GDRIVE_SCOPE] }))
    } catch (err) {
      throw new CloudError(
        CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
        `Google Drive 授权失败或已取消：${err?.message || '请重试'}`,
        401,
      )
    }
    if (!token) {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '未能获取 Google Drive 访问令牌。', 401)
    }

    const profile = await fetchGDriveUserProfile(token, fetchImpl)
    const backend = await createGDriveBackend({
      getAccessToken: async () => token,
      rootFolderName,
    }, fetchImpl)

    gdriveConfig = {
      mode: 'official',
      customClientId: '',
      customClientSecret: '',
      accountEmail: profile.emailAddress,
      accountSub: profile.accountSub,
      rootFolderId: backend.rootFolderId,
      rootFolderName,
      refreshToken: '',
      accessToken: '',
      accessTokenExpiresAt: 0,
    }
    tokenCache.set(cacheKeyOf(gdriveConfig), { accessToken: token, expiresAt: Date.now() + 3000_000 })
  }

  return {
    backendKind: 'gdrive',
    gdrive: gdriveConfig,
  }
}

/**
 * Resolve or single-flight refresh a Chrome Google Drive access token.
 */
export async function getChromeGDriveAccessToken({
  config,
  forceRefresh = false,
  interactive = false,
  identityApi = globalThis.chrome?.identity,
  manifest = globalThis.chrome?.runtime?.getManifest?.(),
  fetchImpl = fetch,
  onTokenRefreshed = null,
} = {}) {
  const gd = config?.gdrive
  if (!gd) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '请先连接 Google Drive 账号。', 401)
  }
  const key = cacheKeyOf(gd)
  const cached = tokenCache.get(key)

  if (gd.mode === 'custom') {
    const now = Date.now()
    if (!forceRefresh && cached?.accessToken && Number(cached.expiresAt || 0) - REFRESH_SKEW_MS > now) {
      return cached.accessToken
    }
    if (!forceRefresh && gd.accessToken && Number(gd.accessTokenExpiresAt || 0) - REFRESH_SKEW_MS > now) {
      tokenCache.set(key, {
        accessToken: gd.accessToken,
        expiresAt: gd.accessTokenExpiresAt,
        refreshToken: gd.refreshToken,
      })
      return gd.accessToken
    }
    const refreshToken = cached?.refreshToken || gd.refreshToken
    if (!refreshToken || !gd.customClientId) {
      throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google Drive 刷新凭证缺失，请重新连接账号。', 401)
    }

    let flight = inflightRefresh.get(key)
    if (!flight) {
      flight = refreshGDriveToken({
        clientId: gd.customClientId,
        clientSecret: gd.customClientSecret || '',
        refreshToken,
      }, fetchImpl)
        .then(async tokens => {
          const nextRefresh = tokens.refreshToken || refreshToken
          tokenCache.set(key, {
            accessToken: tokens.accessToken,
            expiresAt: tokens.accessTokenExpiresAt,
            refreshToken: nextRefresh,
          })
          await Promise.resolve(onTokenRefreshed?.({
            accessToken: tokens.accessToken,
            accessTokenExpiresAt: tokens.accessTokenExpiresAt,
            ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
          })).catch(() => {})
          return tokens.accessToken
        })
        .finally(() => {
          if (inflightRefresh.get(key) === flight) inflightRefresh.delete(key)
        })
      inflightRefresh.set(key, flight)
    }
    return flight
  }

  // Official Chrome Identity mode
  if (!hasOfficialClientId(manifest)) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, MISSING_OFFICIAL_CLIENT_MSG, 401)
  }
  if (typeof identityApi?.getAuthToken !== 'function') {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, '当前扩展缺少 chrome.identity 授权能力。', 401)
  }

  if (!forceRefresh && cached?.accessToken && Number(cached.expiresAt || 0) - REFRESH_SKEW_MS > Date.now()) {
    return cached.accessToken
  }

  let flight = inflightRefresh.get(key)
  if (!flight) {
    flight = (async () => {
      if (forceRefresh && cached?.accessToken && typeof identityApi.removeCachedAuthToken === 'function') {
        await identityApi.removeCachedAuthToken({ token: cached.accessToken }).catch(() => {})
        tokenCache.delete(key)
      }
      let token = ''
      try {
        token = extractAuthToken(await identityApi.getAuthToken({
          interactive: Boolean(interactive),
          scopes: [GDRIVE_SCOPE],
        }))
      } catch (err) {
        throw new CloudError(
          CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
          `Google Drive 登录凭证已失效或尚未授权：${err?.message || '请重新连接'}`,
          401,
        )
      }
      if (!token) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'Google Drive 登录凭证为空，请重新连接。', 401)
      }
      tokenCache.set(key, { accessToken: token, expiresAt: Date.now() + 3000_000 })
      return token
    })().finally(() => {
      if (inflightRefresh.get(key) === flight) inflightRefresh.delete(key)
    })
    inflightRefresh.set(key, flight)
  }
  return flight
}

/**
 * Clear cached Google Drive auth tokens in Chrome on disconnect.
 */
export async function disconnectChromeGDrive({
  config,
  identityApi = globalThis.chrome?.identity,
} = {}) {
  const gd = config?.gdrive
  if (!gd) return
  const key = cacheKeyOf(gd)
  const cached = tokenCache.get(key)
  tokenCache.delete(key)
  if (gd.mode !== 'custom' && typeof identityApi?.removeCachedAuthToken === 'function') {
    let token = cached?.accessToken || ''
    if (!token && typeof identityApi.getAuthToken === 'function') {
      token = extractAuthToken(await identityApi.getAuthToken({ interactive: false, scopes: [GDRIVE_SCOPE] }).catch(() => null))
    }
    if (token) {
      await identityApi.removeCachedAuthToken({ token }).catch(() => {})
    }
  }
}

/**
 * Create a VFS lock-safe token persister for Chrome custom OAuth refreshes,
 * deferring `.sync-config.json` writes if invoked while `vfs.withLock` holds `workspace-write`.
 */
export function createChromeGDriveTokenPersister({ vfs } = {}) {
  let lockDepth = 0
  let pendingUpdate = null

  const withConfigLock = fn => (typeof vfs?.withLock === 'function' ? vfs.withLock('sync-config', fn) : fn(vfs))

  const writeTokens = async ({ accountSub, tokens }) => {
    if (!vfs || !tokens?.accessToken) return
    await withConfigLock(async (txVfs = vfs) => {
      const current = await readSyncConfig(txVfs).catch(() => null)
      if (!current || current.backendKind !== 'gdrive' || !current.gdrive) return
      if (accountSub && current.gdrive.accountSub && current.gdrive.accountSub !== accountSub) return
      await writeSyncConfig(txVfs, {
        ...current,
        gdrive: {
          ...current.gdrive,
          accessToken: tokens.accessToken,
          accessTokenExpiresAt: tokens.accessTokenExpiresAt,
          ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
        },
      })
    })
  }

  return {
    wrappedVfs: vfs
      ? {
          ...vfs,
          async withLock(name, fn) {
            lockDepth += 1
            try {
              return await vfs.withLock(name, fn)
            } finally {
              lockDepth -= 1
              if (lockDepth === 0 && pendingUpdate) {
                const next = pendingUpdate
                pendingUpdate = null
                await writeTokens(next).catch(() => {})
              }
            }
          },
        }
      : vfs,
    async onTokenRefreshed(config, tokens) {
      const accountSub = config?.gdrive?.accountSub || ''
      if (lockDepth > 0) {
        const samePendingAccount = !accountSub || !pendingUpdate?.accountSub || accountSub === pendingUpdate.accountSub
        pendingUpdate = {
          accountSub,
          tokens: {
            ...tokens,
            refreshToken: tokens?.refreshToken || (samePendingAccount ? pendingUpdate?.tokens?.refreshToken : '') || '',
          },
        }
        return
      }
      await writeTokens({ accountSub, tokens }).catch(() => {})
    },
  }
}
