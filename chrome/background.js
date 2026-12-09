// MV3 service worker: lifecycle, entry points and the read-only media proxy (spec 5.1/5.2).
import { getDefaultVfs } from './vfs.js'
import { handleMediaRequest, isMediaRoutePath } from './media-proxy.js'

const sw = globalThis
const STORE_ROOT = '/workspace'
const MENU_ID = 'open-sidepanel'

sw.addEventListener?.('install', () => sw.skipWaiting?.())
sw.addEventListener?.('activate', event => event.waitUntil(sw.clients.claim()))

if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
  chrome.action.onClicked.addListener(async () => {
    const url = chrome.runtime.getURL('studio.html')
    const [tab] = await chrome.tabs.query({ url })
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true })
      await chrome.windows.update(tab.windowId, { focused: true })
    } else {
      await chrome.tabs.create({ url })
    }
  })
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({ id: MENU_ID, title: '在侧边栏打开工作台', contexts: ['action'] }, () => void chrome.runtime.lastError)
  })
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_ID && tab?.windowId != null) chrome.sidePanel.open({ windowId: tab.windowId })
  })
}

sw.addEventListener?.('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== sw.location?.origin) return
  const path = url.pathname.replace(/^.*\/wechat-studio\/?/, '')
  if (!url.pathname.includes('/wechat-studio/') || !isMediaRoutePath(path)) return
  event.respondWith((async () => {
    await getDefaultVfs().init()
    const res = await handleMediaRequest(request.url, { storeRoot: STORE_ROOT })
    if (!res) return new Response(null, { status: 404 })
    return new Response(res.body, { status: res.status, headers: res.headers })
  })())
})
