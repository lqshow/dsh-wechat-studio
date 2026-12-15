// Browser stand-in for src/cloud-gdrive-oauth.js: the Chrome extension uses chrome.identity instead of Node loopback HTTP.
import {
  GDRIVE_AUTH_URL,
  GDRIVE_SCOPE,
  GDRIVE_TOKEN_URL,
  buildGDriveAuthUrl,
  createPkcePair,
  exchangeGDriveCode,
  fetchGDriveUserProfile,
  refreshGDriveToken,
} from '../../src/cloud-gdrive.js'

export {
  GDRIVE_AUTH_URL,
  GDRIVE_SCOPE,
  GDRIVE_TOKEN_URL,
  buildGDriveAuthUrl,
  createPkcePair,
  exchangeGDriveCode,
  fetchGDriveUserProfile,
  refreshGDriveToken,
}

export const OFFICIAL_GDRIVE_DESKTOP_CLIENT_ID = ''
export const OFFICIAL_GDRIVE_DESKTOP_CLIENT_SECRET = ''

const unsupported = async () => {
  throw Object.assign(new Error('浏览器扩展环境请使用 chrome.identity 完成 Google Drive 授权。'), { status: 400 })
}

export const resolveDesktopGDriveClient = () => ({ mode: 'official', clientId: '', clientSecret: '' })
export const disposeDesktopGDriveOAuth = async () => {}
export const startDesktopGDriveOAuth = unsupported
export const ensureDesktopGDriveAccessToken = unsupported
