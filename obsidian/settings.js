// 插件设置（spec 5.6）。密钥优先存 Obsidian 的 app.secretStorage（1.11.4+），
// 缺这个接口时退回插件 data.json 的 secrets 字段，设置页会醒目提示它随 vault 同步。
import { STYLES, THEMES } from '../src/layout.js'

const UPLOAD_CACHE_LIMIT = 500
const COLOPHON_HISTORY_LIMIT = 400

export const DEFAULT_SETTINGS = {
  style: 'std',
  theme: 'orange',
  color: '',
  brand: { author: '', slogan: '' },
  cloudinary: { cloudName: '', apiKey: '', apiSecret: '' },
  mp: { appId: '', appSecret: '', author: '' },
  uploadCache: {},
  colophonHistory: {},
  secrets: {},
}

export const SECRET_IDS = {
  'cloudinary.apiSecret': 'wechat-studio-cloudinary-secret',
  'mp.appSecret': 'wechat-studio-mp-secret',
}

const str = v => (typeof v === 'string' ? v : '')
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const strings = (shape, raw) => Object.fromEntries(Object.keys(shape).map(k => [k, str(obj(raw)[k])]))
const stringMap = raw => Object.fromEntries(Object.entries(obj(raw)).filter(([, v]) => typeof v === 'string'))

function normalizeColophonHistory(raw) {
  const entries = []
  for (const [path, val] of Object.entries(obj(raw))) {
    if (!path || !val || typeof val !== 'object') continue
    const first = Number(val.firstPushedAt)
    const last = Number(val.lastPushedAt)
    const rounds = Math.max(1, Math.floor(Number(val.rounds) || 1))
    if (!Number.isFinite(first) || !Number.isFinite(last)) continue
    entries.push([path, { firstPushedAt: first, lastPushedAt: last, rounds }])
  }
  entries.sort((a, b) => a[1].lastPushedAt - b[1].lastPushedAt)
  return Object.fromEntries(entries.slice(-COLOPHON_HISTORY_LIMIT))
}

export function normalizeSettings(raw) {
  const r = obj(raw)
  return {
    style: STYLES.includes(r.style) ? r.style : DEFAULT_SETTINGS.style,
    theme: THEMES.includes(r.theme) || r.theme === 'custom' ? r.theme : DEFAULT_SETTINGS.theme,
    color: str(r.color),
    brand: strings(DEFAULT_SETTINGS.brand, r.brand),
    cloudinary: strings(DEFAULT_SETTINGS.cloudinary, r.cloudinary),
    mp: strings(DEFAULT_SETTINGS.mp, r.mp),
    uploadCache: Object.fromEntries(Object.entries(stringMap(r.uploadCache)).slice(-UPLOAD_CACHE_LIMIT)),
    colophonHistory: normalizeColophonHistory(r.colophonHistory),
    secrets: stringMap(r.secrets),
  }
}

const filled = (...values) => values.every(v => typeof v === 'string' && v.trim())
export const hasCloudinary = s => filled(s?.cloudinary?.cloudName, s?.cloudinary?.apiKey, s?.cloudinary?.apiSecret)
export const hasMp = s => filled(s?.mp?.appId, s?.mp?.appSecret)

/** 写进 data.json 的版本：内存里的明文密钥字段去掉（它们在 secret store 里）。 */
export function toPersisted(settings) {
  return {
    ...settings,
    cloudinary: { ...settings.cloudinary, apiSecret: '' },
    mp: { ...settings.mp, appSecret: '' },
  }
}

/**
 * @param {{secretStorage?: {getSecret(id: string): string|null, setSecret(id: string, v: string): void}}} app
 * @param {{settings: object, saveSettings?: () => Promise<void>}} plugin
 */
export function createSecretStore(app, plugin) {
  const storage = app?.secretStorage
  if (storage) {
    return {
      kind: 'keychain',
      get: async key => storage.getSecret(SECRET_IDS[key]) ?? '',
      set: async (key, value) => storage.setSecret(SECRET_IDS[key], value),
    }
  }
  return {
    kind: 'data',
    get: async key => plugin.settings.secrets[key] ?? '',
    set: async (key, value) => {
      plugin.settings.secrets[key] = value
      await plugin.saveSettings()
    },
  }
}
