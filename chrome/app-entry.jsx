// Chrome 扩展页入口（studio.html / sidepanel.html 共用）：IndexedDB VFS + 页内引擎 + 完整 React 工作台。
// bundledFiles 由 Task 8 的 scripts/build-chrome.mjs 以虚拟模块提供：default export { [absPath]: string | Uint8Array }，
// 键为 /bundled/skills/** 与 /bundled/package.json。
import React from 'react'
import { createRoot } from 'react-dom/client'
import bundledFiles from 'virtual:chrome-bundled-files'
import { Studio } from '../client/app.jsx'
import { parsePermissionError } from '../client/chrome-model-dialog-model.js'
import { setApiBase, setApiTransport, setHostBridge, setHostKind } from '../client/runtime.js'
import { refresh, useStudio } from '../client/state.js'
import css from '../client/styles.css'
import { exportWorkspaceBackup, inspectWorkspaceBackup, restoreWorkspaceBackup } from './backup.js'
import { createChromeEngine } from './engine.js'
import { createChromeFetch } from './fetch-adapter.js'
import { transformLayoutHtmlForChrome } from './layout-csp.js'
import { IMAGE_RESULT_ORIGINS } from './manifest.js'
import { originPatternFor } from './permissions.js'
import { CHROME_PROVIDER_PRESETS, createProviderStore } from './providers.js'
import { holdsActiveJobLease } from './shims/job-lease.js'
import { waitForServiceWorkerReady } from './sw-ready.js'
import { createIdbBackend, createVfs } from './vfs.js'

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : ''
const surface = /sidepanel\.html$/.test(location.pathname) || new URLSearchParams(location.search).get('surface') === 'sidepanel' ? 'sidepanel' : 'tab'
const bytesOf = async file => new Uint8Array(await file.arrayBuffer())

async function boot() {
  const nativeFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = createChromeFetch(nativeFetch, chrome.permissions)

  const vfs = createVfs({ backend: createIdbBackend(indexedDB, IDBKeyRange), bundledFiles })
  const providerStore = createProviderStore(chrome.storage.local)
  const engine = createChromeEngine({
    vfs, providerStore, fetchImpl: nativeFetch, permsApi: chrome.permissions,
    transformLayoutHtml: html => transformLayoutHtmlForChrome(html, { scriptSrc: chrome.runtime.getURL('layout-preview.js') }),
  })

  // 记住最近一次因未授权域名失败的请求，授权后由「授权访问该域名并重试」重放
  let lastDenied = null
  const transport = async (path, options = {}) => {
    try {
      return await engine.transport(path, options)
    } catch (err) {
      if (parsePermissionError(err)) lastDenied = () => engine.transport(path, { ...options, signal: undefined })
      throw err
    }
  }

  const { providers } = engine.hostBridge
  setHostKind('chrome')
  setApiBase('wechat-studio/')
  setApiTransport(transport)
  setHostBridge({
    surface,
    async openFullTab() {
      const url = chrome.runtime.getURL('studio.html')
      const [tab] = await chrome.tabs.query({ url })
      if (!tab) return void chrome.tabs.create({ url })
      await chrome.tabs.update(tab.id, { active: true })
      await chrome.windows.update(tab.windowId, { focused: true })
    },
    presets: CHROME_PROVIDER_PRESETS,
    imageResultOrigins: IMAGE_RESULT_ORIGINS,
    listProviders: providers.list,
    saveProvider: providers.upsert,
    deleteProvider: providers.remove,
    fetchProviderModels: providers.fetchModels,
    testProvider: providers.testConnection,
    // 接受 origin 匹配模式或完整 URL；必须在点击回调里同步调用（chrome.permissions.request 需要用户手势）
    requestHostPermission(target) {
      const origins = [].concat(target).map(t => (/\/\*$/.test(t) ? t : originPatternFor(t))).filter(Boolean)
      return origins.length ? chrome.permissions.request({ origins }) : Promise.resolve(true)
    },
    async retryLastRequest() {
      const retry = lastDenied
      lastDenied = null
      if (retry) await retry()
    },
    exportBackup: ({ includeSecrets = false } = {}) => exportWorkspaceBackup({ vfs, providerStore, includeSecrets, version: APP_VERSION }),
    inspectBackup: async file => inspectWorkspaceBackup(await bytesOf(file)),
    async restoreBackup(file, { allowSecrets = false } = {}) {
      const out = await restoreWorkspaceBackup(await bytesOf(file), { vfs, providerStore, allowSecrets }) // broadcasts to other windows
      engine.invalidateCaches()
      await engine.ctx.refresh()
      return out
    },
    getStorageEstimate: () => navigator.storage.estimate(),
  })

  // 另一个窗口（标签页 / 侧边栏）改了工作区或服务商：丢掉本页缓存并刷新
  let syncTimer
  const syncSoon = () => {
    clearTimeout(syncTimer)
    syncTimer = setTimeout(() => void refresh(), 150)
  }
  vfs.subscribeChanges(() => { engine.invalidateCaches(); syncSoon() })
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ws_llm_providers_v1) void engine.ctx.refresh().then(syncSoon, () => {})
  })
  addEventListener('beforeunload', event => {
    if (!holdsActiveJobLease()) return
    event.preventDefault()
    event.returnValue = '有任务正在生成，关闭后会中断'
  })

  await waitForServiceWorkerReady(navigator.serviceWorker, { timeoutMs: 1500 })
  await engine.seedOnboarding(chrome.storage.local).catch(err => console.warn('示例稿初始化失败', err))
}

function Shell() {
  const uiSkin = useStudio(s => s.uiSkin)
  const [state, setBoot] = React.useState({ ready: false, error: null })
  React.useEffect(() => {
    boot().then(() => { setBoot({ ready: true, error: null }); void refresh() }, err => setBoot({ ready: false, error: err?.message || String(err) }))
  }, [])
  return (
    <div className={`ws-root ws-chrome${surface === 'sidepanel' ? ' ws-chrome-sidepanel' : ''}`} data-ui-skin={uiSkin}>
      <style>{css}</style>
      {state.ready ? <Studio /> : (
        <div className="ws-center">
          {state.error ? <p className="ws-muted">工作台启动失败：{state.error}</p> : <span className="ws-shimmer">正在打开公众号成稿台…</span>}
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Shell />)
