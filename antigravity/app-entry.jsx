// Antigravity MCP App 前端入口：复用完整 React 工作台（client/app.jsx + client/styles.css），
// JSON 接口走 studio_api（tools/call 内存直通），二进制上传与图片预览走本机随机 Token 桥接服务。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'
import { Studio } from '../client/app.jsx'
import { apiUrl, setApiBase, setApiTransport, setHostBridge, setHostKind } from '../client/runtime.js'
import { act, copyText, refresh, setState, toast } from '../client/state.js'
import css from '../client/styles.css'
import { rewritePreviewFields } from './rewrite.mjs'

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0'
const VALID_MODULES = new Set(['paper', 'prep', 'schedule', 'insights', 'skills'])

function applyHostTheme(hostContext) {
  if (!hostContext) return
  if (hostContext.theme) applyDocumentTheme(hostContext.theme)
  if (hostContext.styles?.variables) applyHostStyleVariables(hostContext.styles.variables)
  if (hostContext.styles?.css?.fonts) applyHostFonts(hostContext.styles.css.fonts)

  const isDark = hostContext.theme === 'dark'
  if (isDark) document.body.dataset.dsDarkTheme = 'true'
  else delete document.body.dataset.dsDarkTheme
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

function buildError(body, status) {
  const error = new Error(body?.error || `请求失败（${status}）`)
  error.status = status
  if (body?.code) error.code = body.code
  if (body?.activeJobId) error.activeJobId = body.activeJobId
  return error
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
      if (!res.ok) throw buildError(body, res.status)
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
    if (!payload.ok) throw buildError(payload.body, payload.status || 500)
    return rewritePreviewFields(path, payload.body, basePrefix)
  }
}

function AntigravityShell({ app }) {
  const [bootError, setBootError] = React.useState(null)
  const [ready, setReady] = React.useState(false)
  const [legacyNotice, setLegacyNotice] = React.useState(null)
  const pendingLaunchRef = React.useRef(null)

  React.useEffect(() => {
    let active = true
    let isReady = false
    let assetBase = 'wechat-studio/'

    const applyLaunchTarget = async target => {
      if (!target || typeof target !== 'object') return
      if (VALID_MODULES.has(target.module)) {
        setState({ module: target.module })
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

        setHostKind('antigravity')
        setHostBridge({
          canSendMessage: () => Boolean(hostCaps?.message),
          async sendMessage(text, { target = 'current' } = {}) {
            const content = String(text ?? '').trim()
            if (!content) return { sent: false, copied: false }
            if (hostCaps?.message) {
              try {
                const res = await app.sendMessage({
                  role: 'user',
                  content: [{ type: 'text', text: content }],
                  ...(target === 'new' ? { _meta: { 'com.google.antigravity/message': { target: 'new' } } } : {}),
                })
                if (!res?.isError) {
                  toast(target === 'new' ? '已在新 Antigravity 对话中发起，将由你当前账户模型执行' : '已发送到当前 Antigravity 对话，将由你当前账户模型执行')
                  return { sent: true, copied: false }
                }
              } catch {
                // 回退复制到剪贴板，保证全屏/受限视图也能顺畅协作
              }
            }
            const copied = await copyText(content, '全屏视图不绑定对话，已复制协作指令，请粘贴到任意 Antigravity 对话中发送')
            return { sent: false, copied }
          },
          loadLlmConfig: () => callLlmConfig({ action: 'get' }),
          saveLlmConfig: patch => callLlmConfig({ action: 'set', ...patch }),
          clearLlmConfig: () => callLlmConfig({ action: 'clear' }),
        })

        const bootRes = await app.callServerTool({ name: 'studio_bootstrap', arguments: {} })
        if (!active) return
        const boot = parseToolPayload(bootRes)
        if (!boot?.previewBaseUrl) throw new Error('未能初始化工作台本地媒体桥接地址')
        if (Array.isArray(boot.legacyIsolatedData) && boot.legacyIsolatedData.length > 0) {
          setLegacyNotice(boot.legacyIsolatedData)
        }
        assetBase = `${String(boot.previewBaseUrl).replace(/\/+$/, '')}/wechat-studio/`
        setApiBase(assetBase)
        setApiTransport(createAntigravityTransport(app, () => assetBase))
        isReady = true
        setReady(true)

        await refresh()
        if (pendingLaunchRef.current) {
          const target = pendingLaunchRef.current
          pendingLaunchRef.current = null
          await applyLaunchTarget(target)
        }
      } catch (err) {
        if (active) setBootError(err?.message || String(err))
      }
    })()

    return () => { active = false }
  }, [app])

  // 在隔离 iframe 中拦截外链，改用 MCP Apps host openLink 在系统浏览器打开
  const onLinkClick = React.useCallback(event => {
    const anchor = event.target?.closest?.('a[href]')
    if (!anchor) return
    const href = anchor.getAttribute('href') || ''
    if (!/^https?:\/\//i.test(href)) return
    if (anchor.hasAttribute('download')) return
    event.preventDefault()
    void app.openLink({ url: href }).catch(() => {})
  }, [app])

  return (
    <div className="ws-root ws-antigravity" onClick={onLinkClick}>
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
