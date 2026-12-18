// 客户端运行时适配层：默认保持 DSH 相对路径 `wechat-studio/` 与原生 fetch 行为完全不变；
// 在 Antigravity MCP App 等独立宿主中可注入自定义 API 基址、请求传输层与合规对话协作桥接。
import { wechatImageProxyPath } from '../src/wechat-image-url.js'

const DEFAULT_API_BASE = 'wechat-studio/'
let apiBase = DEFAULT_API_BASE
let apiTransport = null
let hostKind = 'dsh'
let hostBridge = null

export function setApiBase(prefix) {
  const clean = String(prefix ?? '').trim()
  apiBase = clean ? (clean.endsWith('/') ? clean : `${clean}/`) : DEFAULT_API_BASE
}

export function getApiBase() {
  return apiBase
}

export function apiUrl(path) {
  const raw = String(path ?? '')
  if (!raw) return apiBase
  if (/^(?:https?:|data:|blob:)/i.test(raw)) return raw
  const normalized = raw.replace(/^\/?wechat-studio\//, '').replace(/^\/+/, '')
  return apiBase + normalized
}

/** Same-origin URL for fetching a WeChat CDN image. Non-WeChat URLs keep their existing apiUrl form. */
export function wechatImageFetchUrl(src) {
  return apiUrl(wechatImageProxyPath(src) ?? src)
}

export function normalizeApiUrl(url) {
  const raw = String(url ?? '')
  if (!raw || apiBase === DEFAULT_API_BASE) return raw
  if (raw.startsWith(apiBase)) return DEFAULT_API_BASE + raw.slice(apiBase.length)
  return raw
}

export function resolveHtmlAssetUrls(html) {
  if (typeof html !== 'string' || !html || apiBase === DEFAULT_API_BASE) return html
  if (!html.includes('wechat-studio/')) return html
  return html.replace(/(src|href)=(['"])\/?wechat-studio\//g, `$1=$2${apiBase}`)
}

export function normalizeHtmlAssetUrls(html) {
  if (typeof html !== 'string' || !html || apiBase === DEFAULT_API_BASE) return html
  if (!html.includes(apiBase)) return html
  const escaped = apiBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return html.replace(new RegExp(`(src|href)=(['"])${escaped}`, 'g'), `$1=$2${DEFAULT_API_BASE}`)
}

export function setApiTransport(fn) {
  apiTransport = typeof fn === 'function' ? fn : null
}

export function getApiTransport() {
  return apiTransport
}

export function setHostKind(kind) {
  hostKind = kind === 'antigravity' || kind === 'chrome' ? kind : 'dsh'
}

export function getHostKind() {
  return hostKind
}

export function setHostBridge(bridge) {
  hostBridge = bridge && typeof bridge === 'object' ? bridge : null
}

export function getHostBridge() {
  return hostBridge
}
