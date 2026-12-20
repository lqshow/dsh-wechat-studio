// Antigravity MCP App 前端入口：复用完整 React 工作台（client/app.jsx + client/styles.css），
// JSON 接口走 studio_api（tools/call 内存直通），二进制上传与图片预览走本机随机 Token 桥接服务。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'
import { Studio } from '../client/app.jsx'
import { apiUrl, setApiBase, setApiTransport, setHostBridge, setHostKind } from '../client/runtime.js'
import { act, copyText, openNewspicWork, refresh, seedOnboarding, setState, syncArticleChanges, toast, useStudio } from '../client/state.js'
import css from '../client/styles.css'
import { createAntigravityDownloader } from './download.mjs'
import { buildTransportError, rewritePreviewFields } from './rewrite.mjs'

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0'
const VALID_MODULES = new Set(['paper', 'prep', 'newspic', 'images', 'schedule', 'insights', 'skills'])

function applyHostTheme(hostContext) {
  if (!hostContext) return
  if (hostContext.theme) applyDocumentTheme(hostContext.theme)
  if (hostContext.styles?.variables) applyHostStyleVariables(hostContext.styles.variables)
  if (hostContext.styles?.css?.fonts) applyHostFonts(hostContext.styles.css.fonts)

  const isDark = hostContext.theme === 'dark'
  if (isDark) document.body.dataset.dsDarkTheme = 'true'
  else delete document.body.dataset.dsDarkTheme
}

function toMcpImageBlocks(images) {
  if (!Array.isArray(images) || !images.length) return []
  const out = []
  for (const item of images) {
    const raw = typeof item === 'string' ? item.trim() : ''
    const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(raw)
    if (!match) continue
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
    out.push({ type: 'image', mimeType, data: match[2] })
  }
  return out
}

function isBinaryBody(body) {
  if (!body) return false
  if (typeof Blob !== 'undefined' && body instanceof Blob) return true
  if (typeof ArrayBuffer !== 'undefined' && (body instanceof ArrayBuffer || ArrayBuffer.isView(body))) return true
  if (typeof FormData !== 'undefined' && body instanceof FormData) return true
  return false
}

function parseToolPayload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent
  const text = result?.content?.find(item => item?.type === 'text')?.text
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function createAntigravityTransport(app, getAssetBase) {
  return async function transport(path, options = {}) {
    const method = String(options.method || 'GET').toUpperCase()
    const basePrefix = getAssetBase()

    // 二进制上传（PDF 报告 / 图片 / XLS / DOCX）走本机随机 Token 桥接服务，绕过 JSON-RPC 体积限制
    if (isBinaryBody(options.body)) {
      const res = await fetch(apiUrl(path), options)
      let body = null
      try {
        body = await res.json()
      } catch {
        // 非 JSON 响应按状态码报错
      }
      if (!res.ok) throw buildTransportError(body, res.status)
      return rewritePreviewFields(path, body, basePrefix)
    }

    let parsedBody
    if ((method === 'POST' || method === 'PATCH') && options.body !== undefined) {
      if (typeof options.body === 'string') {
        try {
          parsedBody = JSON.parse(options.body)
        } catch {
          parsedBody = options.body
        }
      } else {
        parsedBody = options.body
      }
    }

    const toolRes = await app.callServerTool({
      name: 'studio_api',
      arguments: {
        method,
        path,
        ...(parsedBody !== undefined ? { body: parsedBody } : {}),
      },
    })
    if (toolRes?.isError) {
      const msg = toolRes.content?.find(item => item?.type === 'text')?.text || '工具调用失败'
      throw new Error(msg)
    }
    const payload = parseToolPayload(toolRes)
    if (!payload || typeof payload !== 'object') {
      throw new Error('后端返回格式异常')
    }
    if (!payload.ok) throw buildTransportError(payload.body, payload.status || 500)
    return rewritePreviewFields(path, payload.body, basePrefix)
  }
}

function AntigravityShell({ app }) {
  const uiSkin = useStudio(s => s.uiSkinPreview ?? s.uiSkin)
  const uiPalette = useStudio(s => s.uiPalettePreview ?? s.uiPalette)
  const [bootError, setBootError] = React.useState(null)
  const [ready, setReady] = React.useState(false)
  const [legacyNotice, setLegacyNotice] = React.useState(null)
  const pendingLaunchRef = React.useRef(null)
  const downloaderRef = React.useRef(null)

  React.useEffect(() => {
    let active = true
    let isReady = false
    let assetBase = 'wechat-studio/'
    let revision
    let syncing = false
    let syncTimer

    const syncWhenVisible = async () => {
      clearTimeout(syncTimer)
      if (!active || !isReady || document.hidden || syncing) return
      syncing = true
      try {
        revision = await syncArticleChanges(revision, () => active && !document.hidden)
      } catch {
        // 临时断线保留当前画面和版本，下次继续检查。
      } finally {
        syncing = false
        if (active && !document.hidden) syncTimer = setTimeout(syncWhenVisible, 2500)
      }
    }

    const applyLaunchTarget = async target => {
      if (!target || typeof target !== 'object') return
      if (VALID_MODULES.has(target.module)) {
        setState({ module: target.module })
      }
      if (typeof target.workId === 'string' && target.workId.trim()) {
        try {
          await openNewspicWork(target.workId.trim(), { includeRuns: true })
          setState({ module: 'newspic' })
          return
        } catch {}
      }
      if (typeof target.articleId === 'string' && target.articleId.trim()) {
        const ok = await act('articles/select', { id: target.articleId.trim() })
        if (ok) setState({ module: 'paper', paperHome: false, editing: null })
      }
    }

    app.onhostcontextchanged = ctx => applyHostTheme(ctx)
    app.ontoolresult = result => {
      const data = parseToolPayload(result)
      if (!data) return
      if (isReady) void applyLaunchTarget(data)
      else pendingLaunchRef.current = data
    }

    ;(async () => {
      try {
        await app.connect()
        if (!active) return
        applyHostTheme(app.getHostContext())
        const hostCaps = app.getHostCapabilities?.() || {}

        const callLlmConfig = async args => {
          const res = await app.callServerTool({ name: 'studio_llm_config', arguments: args })
          if (res?.isError) {
            const msg = res.content?.find(item => item?.type === 'text')?.text || '保存模型配置失败'
            throw new Error(msg)
          }
          return parseToolPayload(res)
        }

        const callAgyRun = async args => {
          const res = await app.callServerTool({ name: 'studio_agy_run', arguments: args })
          if (res?.isError) {
            const msg = res.content?.find(item => item?.type === 'text')?.text || '调用 Antigravity 后台执行失败'
            throw new Error(msg)
          }
          return parseToolPayload(res)
        }

        const agyState = { available: false, model: '' }
        const downloader = createAntigravityDownloader({
          app,
          hostCaps,
          getApiUrl: apiUrl,
        })
        downloaderRef.current = downloader

        setHostKind('antigravity')
        setHostBridge({
          canSendMessage: () => Boolean(hostCaps?.message),
          canRunHeadless: () => Boolean(agyState.available),
          getAgyModel: () => agyState.model,
          downloadBlob: (blob, filename) => downloader.downloadBlob(blob, filename),
          downloadUrl: (url, filename) => downloader.downloadUrl(url, filename),
          async openExternalUrl(url) {
            if (!hostCaps?.openLinks) throw new Error('当前宿主不支持直接打开外部浏览器链接。')
            const result = await app.openLink({ url })
            if (result?.isError) throw new Error('宿主拒绝或未能打开外部浏览器链接。')
          },
          async sendMessage(text, { target = 'current', images = [] } = {}) {
            const content = String(text ?? '').trim()
            if (!content) return { sent: false, copied: false }
            if (hostCaps?.message) {
              const imageBlocks = toMcpImageBlocks(images)
              const meta = target === 'new' ? { _meta: { 'com.google.antigravity/message': { target: 'new' } } } : {}
              try {
                const res = await app.sendMessage({
                  role: 'user',
                  content: [{ type: 'text', text: content }, ...imageBlocks],
                  ...meta,
                })
                if (!res?.isError) {
                  toast(target === 'new' ? '已在新 Antigravity 对话中发起，将由你当前账户模型执行' : '已发送到当前 Antigravity 对话，将由你当前账户模型执行')
                  return { sent: true, copied: false }
                }
              } catch {
                // 若宿主不支持在 sendMessage 中附带图片块，回退为纯文本（参考图仍会通过 studio_get_prompt 传给模型）
              }
              if (imageBlocks.length) {
                try {
                  const res = await app.sendMessage({
                    role: 'user',
                    content: [{ type: 'text', text: content }],
                    ...meta,
                  })
                  if (!res?.isError) {
                    toast(target === 'new' ? '已在新 Antigravity 对话中发起，将由你当前账户模型执行' : '已发送到当前 Antigravity 对话，将由你当前账户模型执行')
                    return { sent: true, copied: false }
                  }
                } catch {
                  // 继续回退到剪贴板
                }
              }
            }
            const copied = await copyText(content, '全屏视图不绑定对话，已复制协作指令，请粘贴到任意 Antigravity 对话中发送')
            return { sent: false, copied }
          },
          startHeadlessJob: async payload => {
            const out = await callAgyRun({ action: 'start', ...payload })
            return out?.job || null
          },
          getHeadlessJob: async jobId => {
            const out = await callAgyRun({ action: 'status', jobId })
            return out?.job || null
          },
          cancelHeadlessJob: async jobId => {
            const out = await callAgyRun({ action: 'cancel', jobId })
            return out?.job || null
          },
          loadLlmConfig: async () => {
            const data = await callLlmConfig({ action: 'get' })
            if (data) {
              if (typeof data.agyAvailable === 'boolean') agyState.available = data.agyAvailable
              if (typeof data.agyModel === 'string') agyState.model = data.agyModel
            }
            return data
          },
          saveLlmConfig: patch => callLlmConfig({ action: 'set', ...patch }),
          setLlmMode: async mode => {
            const data = await callLlmConfig({ action: 'set_mode', mode })
            if (data) {
              if (typeof data.agyAvailable === 'boolean') agyState.available = data.agyAvailable
              if (typeof data.agyModel === 'string') agyState.model = data.agyModel
            }
            return data
          },
          clearLlmConfig: () => callLlmConfig({ action: 'clear' }),
          saveAgyModel: async agyModel => {
            const data = await callLlmConfig({ action: 'set_agy_model', agyModel: String(agyModel ?? '').trim() })
            if (data) {
              if (typeof data.agyAvailable === 'boolean') agyState.available = data.agyAvailable
              agyState.model = String(data.agyModel || '')
            }
            return data
          },
          listAgyModels: async ({ force = false } = {}) => {
            const data = await callLlmConfig({ action: 'list_agy_models', force })
            if (data && typeof data.available === 'boolean') agyState.available = data.available
            return data
          },
        })

        const bootRes = await app.callServerTool({ name: 'studio_bootstrap', arguments: {} })
        if (!active) return
        const boot = parseToolPayload(bootRes)
        if (!boot?.previewBaseUrl) throw new Error('未能初始化工作台本地媒体桥接地址')
        agyState.available = Boolean(boot.agy?.available)
        agyState.model = String(boot.agy?.model || '')
        if (Array.isArray(boot.legacyIsolatedData) && boot.legacyIsolatedData.length > 0) {
          setLegacyNotice(boot.legacyIsolatedData)
        }
        assetBase = `${String(boot.previewBaseUrl).replace(/\/+$/, '')}/wechat-studio/`
        setApiBase(assetBase)
        setApiTransport(createAntigravityTransport(app, () => assetBase))
        const initialTarget = pendingLaunchRef.current
        const skipIfTargetModule = initialTarget?.workId ? 'newspic' : (initialTarget?.module || '')
        const onboarded = await seedOnboarding({ skipIfTargetModule })
        if (!active) return
        if (onboarded.seeded && !initialTarget?.module && !initialTarget?.articleId && !initialTarget?.workId) {
          setState({ module: 'paper', paperHome: false, view: 'paper', editing: null })
        }
        isReady = true
        setReady(true)

        try {
          revision = await syncArticleChanges(revision, () => active)
        } catch {
          await refresh()
        }
        if (pendingLaunchRef.current) {
          const target = pendingLaunchRef.current
          pendingLaunchRef.current = null
          await applyLaunchTarget(target)
        }
        if (active) {
          document.addEventListener('visibilitychange', syncWhenVisible)
          void syncWhenVisible()
        }
      } catch (err) {
        if (active) setBootError(err?.message || String(err))
      }
    })()

    return () => {
      active = false
      clearTimeout(syncTimer)
      document.removeEventListener('visibilitychange', syncWhenVisible)
    }
  }, [app])

  // 在隔离 iframe 中拦截外链与下载链接：
  // - 带 download 属性的链接走 Antigravity 下载通道（优先 ui/download-file，兜底写入 ~/Downloads）
  // - 普通外链改用 MCP Apps host openLink 在系统浏览器打开
  const onLinkClick = React.useCallback(event => {
    const anchor = event.target?.closest?.('a[href]')
    if (!anchor) return
    const href = anchor.getAttribute('href') || ''
    if (anchor.hasAttribute('download')) {
      if (!/^(https?:|blob:|data:)/i.test(href)) return
      const downloader = downloaderRef.current
      if (!downloader) return
      event.preventDefault()
      const explicitName = anchor.getAttribute('download') || ''
      void downloader.downloadUrl(href, explicitName).then(saved => {
        if (saved?.displayPath) toast(`已保存到 ${saved.displayPath}`)
        else if (saved?.cancelled) toast('已取消保存')
        else if (saved?.filename) toast(`已导出 ${saved.filename}`)
      }).catch(err => {
        toast(err?.message || '下载失败', true)
      })
      return
    }
    if (!/^https?:\/\//i.test(href)) return
    event.preventDefault()
    void app.openLink({ url: href }).catch(() => {})
  }, [app])

  return (
    <div className="ws-root ws-antigravity" data-ui-skin={uiSkin} data-ui-palette={uiPalette} onClick={onLinkClick}>
      <style>{css}</style>
      {bootError ? (
        <div className="ws-center">
          <p className="ws-muted">工作台启动失败：{bootError}</p>
        </div>
      ) : ready ? (
        <>
          <Studio />
          {legacyNotice?.length ? (
            <div
              role="status"
              style={{
                position: 'fixed',
                right: 16,
                bottom: 16,
                zIndex: 50,
                maxWidth: 440,
                padding: '10px 12px',
                borderRadius: 'var(--r-md, 10px)',
                border: '1px solid var(--line)',
                background: 'var(--card)',
                color: 'var(--ink)',
                boxShadow: 'var(--shadow-pop)',
                fontSize: 12,
                lineHeight: '18px',
                display: 'flex',
                gap: 10,
                alignItems: 'flex-start',
              }}
            >
              <div style={{ flex: 1 }}>
                <strong>检测到历史独立目录数据</strong>
                <div className="ws-muted" style={{ marginTop: 2 }}>
                  当前已默认与 DSH 共享工作区。旧目录中另有：
                  {legacyNotice.map(item => `${item.dir}（${item.articles} 篇稿件、${item.notes} 条纸条、${item.bags} 个选题袋）`).join('；')}。
                  如需访问旧目录，可设置环境变量 <code>WECHAT_STUDIO_DATA_DIR</code>。
                </div>
              </div>
              <button type="button" className="ws-icon-btn" aria-label="关闭提示" onClick={() => setLegacyNotice(null)}>×</button>
            </div>
          ) : null}
        </>
      ) : (
        <div className="ws-center">
          <span className="ws-shimmer">正在连接公众号成稿台…</span>
        </div>
      )}
    </div>
  )
}

const app = new App({ name: '公众号成稿台', version: APP_VERSION }, {})
const rootEl = document.getElementById('root')
if (rootEl) {
  createRoot(rootEl).render(<AntigravityShell app={app} />)
}
