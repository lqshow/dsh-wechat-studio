// Chrome 扩展页入口（studio.html / sidepanel.html 共用）：IndexedDB VFS + 页内引擎 + 完整 React 工作台。
// bundledFiles（经 ./default-vfs.js 装进默认 VFS）由 Task 8 的 scripts/build-chrome.mjs 以虚拟模块提供：default export { [absPath]: string | Uint8Array }，
// 键为 /bundled/skills/** 与 /bundled/package.json。
import { vfs } from './default-vfs.js' // first: src/host.js needs the bundled files while it loads
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Studio } from '../client/app.jsx'
import { createPermissionRetry } from '../client/chrome-model-dialog-model.js'
import { setApiBase, setApiTransport, setHostBridge, setHostKind } from '../client/runtime.js'
import { downloadBlob, refresh, setState, toast, useStudio } from '../client/state.js'
import css from '../client/styles.css'
import { exportWorkspaceBackup, inspectWorkspaceBackup, restoreWorkspaceBackup } from '../src/backup.js'
import { createCloudApi } from '../src/cloud-api.js'
import { readSettings } from '../src/settings.js'
import { createChromeEngine } from './engine.js'
import { createChromeFetch } from './fetch-adapter.js'
import {
  connectChromeGDrive,
  createChromeGDriveTokenPersister,
  disconnectChromeGDrive,
  getChromeGDriveAccessToken,
} from './gdrive-auth.js'
import { transformLayoutHtmlForChrome } from './layout-csp.js'
import { IMAGE_RESULT_ORIGINS } from './manifest.js'
import { prepareMediaDownload, resolveMediaDownloadUrl } from './media-proxy.js'
import { hasOriginPermission, originPatternFor, requestOriginPermission } from './permissions.js'
import { CHROME_PROVIDER_PRESETS, createProviderStore } from './providers.js'
import { hasAnyActiveJobLeaseSync, holdsActiveJobLease } from './shims/job-lease.js'
import { openStudioTab } from './studio-tab.js'
import { waitForServiceWorkerReady } from './sw-ready.js'

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : ''
const surface = /sidepanel\.html$/.test(location.pathname) || new URLSearchParams(location.search).get('surface') === 'sidepanel' ? 'sidepanel' : 'tab'
const bytesOf = async file => new Uint8Array(await file.arrayBuffer())

async function boot() {
  const nativeFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = createChromeFetch(nativeFetch, chrome.permissions)

  const providerStore = createProviderStore(chrome.storage.local)
  const engine = createChromeEngine({
    vfs, providerStore, fetchImpl: nativeFetch, permsApi: chrome.permissions,
    transformLayoutHtml: html => transformLayoutHtmlForChrome(html, { scriptSrc: chrome.runtime.getURL('layout-preview.js') }),
  })

  // 记住最近一次因未授权域名失败的请求（按 origin），授权同一 origin 后由「授权访问该域名并重试」重放
  const permissionRetry = createPermissionRetry()
  const transport = (path, options = {}) => permissionRetry.call(() => engine.transport(path, options), {
    method: options.method,
    replay: () => engine.transport(path, { ...options, signal: undefined }),
  })

  const { providers } = engine.hostBridge
  let restoring = 0 // drives the beforeunload prompt while a backup restore runs
  const ensureR2Permission = async (accountId, { interactive = false } = {}) => {
    const clean = String(accountId ?? '').trim()
    if (!clean) return true
    const url = `https://${clean}.r2.cloudflarestorage.com/`
    const origin = originPatternFor(url)
    if (!origin) return true
    if (await hasOriginPermission(url, chrome.permissions)) return true
    if (interactive) {
      let granted = false
      try {
        granted = await requestOriginPermission(url, chrome.permissions)
      } catch {
        granted = false
      }
      if (granted) return true
    }
    throw Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
      code: 'HOST_PERMISSION_REQUIRED',
      origin,
      status: 403,
    })
  }
  const gdrivePersister = createChromeGDriveTokenPersister({ vfs })
  const cloudApi = createCloudApi({
    vfs: gdrivePersister.wrappedVfs,
    readSettings: () => readSettings('/workspace'),
    host: 'chrome',
    version: APP_VERSION,
    deviceName: 'Chrome 扩展',
    providerStore,
    isBusy: () => hasAnyActiveJobLeaseSync('/workspace'),
    fetchImpl: globalThis.fetch,
    ensurePermission: ensureR2Permission,
    getGDriveAccessToken: (config, opts) => getChromeGDriveAccessToken({
      config,
      forceRefresh: Boolean(opts?.forceRefresh),
      interactive: Boolean(opts?.interactive),
      fetchImpl: opts?.fetchImpl || globalThis.fetch,
      onTokenRefreshed: tokens => gdrivePersister.onTokenRefreshed(config, tokens),
    }),
    onConnectGDrive: (payload, { existing, fetchImpl }) => {
      const prevGd = existing?.gdrive ?? {}
      const wantCustom = payload?.mode === 'custom' || (typeof payload?.customClientId === 'string' && payload.customClientId.trim())
      const customClientId = wantCustom ? String(payload?.customClientId ?? prevGd.customClientId ?? '').trim() : ''
      const typedSecret = typeof payload?.customClientSecret === 'string' ? payload.customClientSecret.trim() : ''
      const customClientSecret = customClientId
        ? (typedSecret || (prevGd.customClientId === customClientId ? String(prevGd.customClientSecret ?? '').trim() : ''))
        : ''
      return connectChromeGDrive({
        mode: wantCustom ? 'custom' : 'official',
        customClientId,
        customClientSecret,
        rootFolderName: payload?.rootFolderName || prevGd.rootFolderName || 'WeChat Studio Sync',
        fetchImpl,
      })
    },
    onDisconnectGDrive: config => disconnectChromeGDrive({ config }),
    onRestored: async () => {
      await engine.invalidateCaches({ restored: true })
      await engine.ctx.refresh()
    },
  })
  setHostKind('chrome')
  setApiBase('wechat-studio/')
  setApiTransport(transport)
  setHostBridge({
    surface,
    openFullTab: () => openStudioTab(),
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
    requestIdentityPermission() {
      return chrome.permissions?.request
        ? chrome.permissions.request({ permissions: ['identity'] })
        : Promise.resolve(Boolean(chrome.identity))
    },
    retryDeniedRequest: origin => permissionRetry.retry(origin),
    clearDeniedRequest: () => permissionRetry.clear(),
    exportBackup: ({ includeSecrets = false } = {}) => exportWorkspaceBackup({ vfs, providerStore, includeSecrets, version: APP_VERSION, host: 'chrome' }),
    inspectBackup: async file => inspectWorkspaceBackup(await bytesOf(file), { providerStore }),
    async restoreBackup(file, { allowSecrets = false } = {}) {
      restoring += 1
      try {
        const out = await restoreWorkspaceBackup(await bytesOf(file), { vfs, providerStore, allowSecrets, isBusy: () => hasAnyActiveJobLeaseSync('/workspace') }) // broadcasts to other windows
        await engine.invalidateCaches({ restored: true })
        await engine.ctx.refresh()
        return out
      } finally {
        restoring -= 1
      }
    },
    getStorageEstimate: () => navigator.storage.estimate(),
    cloud: {
      getConfig: () => cloudApi.getConfig(),
      saveConfig: payload => cloudApi.saveConfig(payload),
      connectGDrive: payload => cloudApi.connectGDrive(payload),
      disconnectGDrive: () => cloudApi.disconnectGDrive(),
      testConnection: (payload, opts) => cloudApi.testConnection(payload, opts),
      check: opts => cloudApi.checkUpdates(opts),
      sync: (payload, opts) => cloudApi.sync(payload, opts),
      recover: (payload, opts) => cloudApi.recover(payload, opts),
      gc: (payload, opts) => cloudApi.gc(payload, opts),
      repair: (payload, opts) => cloudApi.repair(payload, opts),
      syncSecrets: (payload, opts) => cloudApi.syncSecrets(payload, opts),
      resetSecrets: (payload, opts) => cloudApi.resetSecrets(payload, opts),
      listSnapshots: () => cloudApi.listSnapshots(),
      createSnapshot: opts => cloudApi.createSnapshot(opts),
      inspectSnapshot: (payload, opts) => cloudApi.inspectSnapshot(payload, opts),
      async restoreSnapshot(payload, opts) {
        restoring += 1
        try {
          return await cloudApi.restoreSnapshot(payload, opts)
        } finally {
          restoring -= 1
        }
      },
      deleteSnapshot: (payload, opts) => cloudApi.deleteSnapshot(payload, opts),
    },
  })

  // 另一个窗口（标签页 / 侧边栏）改了工作区或服务商：丢掉本页缓存并刷新
  let syncTimer
  const syncSoon = () => {
    clearTimeout(syncTimer)
    syncTimer = setTimeout(() => void refresh(), 150)
  }
  vfs.subscribeChanges(detail => { engine.invalidateCaches(detail); syncSoon() })
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ws_llm_providers_v1) void engine.ctx.refresh().then(syncSoon, () => {})
  })
  addEventListener('beforeunload', event => {
    if (!restoring && !holdsActiveJobLease()) return
    event.preventDefault()
    event.returnValue = restoring ? '正在恢复备份，关闭后本次恢复会中止' : '有任务正在生成，关闭后会中断'
  })
  // Chrome 扩展下 <a href="wechat-studio/..." download> 会绕过 Service Worker 导致下载失败，统一在捕获阶段拦截并转成页内 VFS + Blob 下载（避免被局部 stopPropagation 阻断）。
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const anchor = event.target?.closest?.('a[download][href]')
    if (!anchor) return
    const targetUrl = resolveMediaDownloadUrl(anchor.href, location.href)
    if (!targetUrl) return
    event.preventDefault()
    const explicitFilename = anchor.getAttribute('download') || ''
    void prepareMediaDownload(targetUrl, { storeRoot: '/workspace', explicitFilename })
      .then(({ bytes, contentType, filename }) => downloadBlob(new Blob([bytes], { type: contentType }), filename))
      .catch(err => toast(err?.message || '下载失败', true))
  }, true)

  await waitForServiceWorkerReady(navigator.serviceWorker, { timeoutMs: 1500 })
  const targetModule = new URLSearchParams(location.search).get('module') || ''
  const seeded = await engine.seedOnboarding(chrome.storage.local, { skipIfTargetModule: targetModule }).catch(err => {
    console.warn('示例稿初始化失败', err)
    return false
  })
  if (seeded && !targetModule) {
    setState({ module: 'paper', paperHome: false, view: 'paper', editing: null })
  }
}

function Shell() {
  const uiSkin = useStudio(s => s.uiSkinPreview ?? s.uiSkin)
  const uiPalette = useStudio(s => s.uiPalettePreview ?? s.uiPalette)
  const [state, setBoot] = React.useState({ ready: false, error: null })
  React.useEffect(() => {
    boot().then(() => { setBoot({ ready: true, error: null }); void refresh() }, err => setBoot({ ready: false, error: err?.message || String(err) }))
  }, [])
  return (
    <div className={`ws-root ws-chrome${surface === 'sidepanel' ? ' ws-chrome-sidepanel' : ''}`} data-ui-skin={uiSkin} data-ui-palette={uiPalette}>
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
