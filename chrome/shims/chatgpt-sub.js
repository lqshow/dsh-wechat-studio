// Browser stand-in for src/chatgpt-sub.js: the extension cannot host the local OAuth callback.
import { CHATGPT_SUB_MODEL } from '../../src/cover-options.js'

export const CODEX_AUTH = 'https://auth.openai.com/oauth/authorize'
export const CODEX_TOKEN = 'https://auth.openai.com/oauth/token'
export const CODEX_SCOPE = 'openid profile email offline_access api.connectors.read api.connectors.invoke'
export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
export const CODEX_REDIRECT_URI = 'http://localhost:1455/auth/callback'
export const CODEX_IMAGE_URL = 'https://chatgpt.com/backend-api/codex/images/generations'
export const CODEX_IMAGE_EDIT_URL = 'https://chatgpt.com/backend-api/codex/images/edits'
export const CODEX_IMAGE_MODEL = CHATGPT_SUB_MODEL
export const CHATGPT_SUB_AUTH_FILE = 'chatgpt-sub-auth.json'

const unsupported = async () => {
  throw Object.assign(new Error('浏览器扩展暂不支持本地 OAuth 回调，请改用 API Key 渠道。'), { status: 400 })
}

export const createPkce = () => { throw Object.assign(new Error('浏览器扩展暂不支持本地 OAuth 回调，请改用 API Key 渠道。'), { status: 400 }) }
export const buildCodexAuthorizeUrl = createPkce
export const decodeJwtPayload = () => null
export const extractChatGPTAccountId = () => ''
export const extractEmailFromToken = () => ''
export function redactChatGPTSubSecrets(text, _blob = null, extraSecrets = []) {
  if (typeof text !== 'string') return ''
  let out = text.replace(/\s+/g, ' ').trim()
  for (const secret of extraSecrets) if (typeof secret === 'string' && secret) out = out.split(secret).join('[已隐藏]')
  return out.replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]')
}
export const codexIdentityHeaders = blob => ({
  authorization: `Bearer ${blob.accessToken}`,
  'chatgpt-account-id': blob.accountId,
  originator: 'codex_cli_rs',
  'content-type': 'application/json',
  accept: 'application/json',
})
export const readChatGPTSubBlob = async () => null
export const readChatGPTSubStatus = async () => ({ available: false, loggedIn: false, email: '' })
export const saveChatGPTSubBlob = unsupported
export const logoutChatGPTSub = async () => {}
export const disposeChatGPTSubLogin = async () => {}
export const beginChatGPTSubLogin = unsupported
export const ensureFreshChatGPTSubAuth = unsupported
export const testChatGPTSubConnection = unsupported
