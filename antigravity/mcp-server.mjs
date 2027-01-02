#!/usr/bin/env node
// 公众号成稿台 · Antigravity MCP Server + MCP App 入口
// 零外部运行时依赖：仅使用 Node 内置模块并直接复用 ../src/，装上即可启动，不影响 DSH 运行时。
//
// 暴露能力：
// 1. 模型 + App 可见工具：
//    - open_studio       打开「公众号成稿台」可视化工作台（注册 aux_pane 与 global 入口）
// 2. 仅 App 可见工具（visibility: ["app"]）：
//    - studio_bootstrap  返回当前进程随机端口媒体基址、版本与数据目录
//    - studio_api        内存直通 createHandler()，承载工作台全部 JSON 读写请求
// 3. MCP 资源（text/html;profile=mcp-app）：
//    - ui://wechat-studio/studio.html  打包好的单文件 React 工作台界面，附精确 CSP 白名单
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { clearXhsCollabJob } from '../src/derive.js'
import { createHandler } from '../src/host.js'
import { PREP_EMPTY } from '../src/prep.js'
import { readSettings } from '../src/settings.js'
import { dshHome, JsonStore, Store } from '../src/store.js'
import { isWechatImageUrl } from '../src/wechat-image-url.js'
import {
  clearAntigravityLlmConfig,
  createAntigravityHostContext,
  publicAntigravityLlmState,
  saveAntigravityAgyModel,
  saveAntigravityLlmConfig,
  setAntigravityLlmMode,
} from './llm-config.mjs'
import { createAgyRunner } from './agy-runner.mjs'
import {
  applyCollabResult,
  COLLAB_TASKS,
  getCollabPrompt,
  readCollabStyleResult,
  stageCollabReferenceImages,
  stageCollabStyleRequest,
  validateCollabStagedRequest,
} from './collab.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const STUDIO_URI = 'ui://wechat-studio/studio.html'
const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const VALID_MODULES = new Set(['paper', 'newspic', 'prep', 'images', 'schedule', 'insights', 'skills'])
const WECHAT_CSP_DOMAINS = Object.freeze([
  'https://qpic.cn',
  'https://*.qpic.cn',
  'https://qlogo.cn',
  'https://*.qlogo.cn',
])

function extractCspOrigin(raw, { httpsOnly = false } = {}) {
  const value = String(raw ?? '').trim()
  if (!value || !URL.canParse(value)) return null
  const parsed = new URL(value)
  if (httpsOnly ? parsed.protocol !== 'https:' : (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return null
  }
  if (parsed.username || parsed.password) return null
  // 微信图床与头像的 https 域名已由 WECHAT_CSP_DOMAINS 静态放行，无需再追加单个子域
  if (parsed.protocol === 'https:' && isWechatImageUrl(parsed.href)) return null
  return parsed.origin
}

const TOOL_DEFINITIONS = [
  {
    name: 'open_studio',
    title: '公众号成稿台',
    description: '打开「公众号成稿台」可视化工作台：管理备稿纸条与选题袋、写稿与按段改稿、朱雀质检、公众号排版预览、SVG 动画卡、封面与插图、一稿多发（小红书/即刻/X）、排期与数据复盘。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        module: {
          type: 'string',
          enum: ['paper', 'newspic', 'prep', 'images', 'schedule', 'insights', 'skills'],
          description: '可选初始模块：paper（稿面，默认）、newspic（贴图）、prep（备稿）、images（图库）、schedule（排期）、insights（复盘）、skills（风格与技能）',
        },
        articleId: {
          type: 'string',
          description: '可选：直接打开指定 ID 的稿件',
        },
        workId: {
          type: 'string',
          description: '可选：直接打开指定 ID 的独立贴图作品',
        },
      },
    },
    _meta: {
      ui: { resourceUri: STUDIO_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '公众号成稿台' },
          { type: 'global', title: '公众号成稿台' },
        ],
      },
    },
  },
  {
    name: 'studio_workspace',
    title: '获取公众号成稿台工作区与 CLI 路径',
    description: '返回当前 Antigravity 面板实际使用的数据目录（dataDir）与内置 CLI 路径（cliPath）。在 Antigravity 中调用内置 CLI 前先调用本工具，并始终传入 --data-dir "<dataDir>"，确保 CLI 与面板共享同一工作区而不误写 DSH 默认目录。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: 'studio_get_prompt',
    title: '获取公众号成稿台协作任务提示词',
    description: '零额外 Key 协作核心工具：读取目标稿件、写作/排版/封面/插图/动画卡片/小红书技能规范与输出格式要求，供当前 Antigravity 对话模型直接生成内容（支持 draft / chat / titles / banner / subtitles / fix_block / fix_all / cover / cover_image / inline_diagrams / svg_card / thread / xhs / xhs_redesign_card），生成后再调用 studio_apply_result 写回工作区。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['task'],
      properties: {
        task: { type: 'string', enum: COLLAB_TASKS },
        articleId: { type: 'string', description: '目标稿件 ID（draft 外建议传入，省略时默认当前稿件）' },
        workId: { type: 'string', description: '可选：独立贴图作品 ID（newspic_plan / newspic_card 也可放在 params.workId）' },
        params: {
          type: 'object',
          description: '任务参数：如 designPrompt、variant(jike/x)、cardIndex、cardPrompt、blockId、message、style、brief 等',
        },
      },
    },
  },
  {
    name: 'studio_apply_result',
    title: '写回公众号成稿台协作生成结果',
    description: '零额外 Key 协作写回工具：将 Antigravity 对话模型按 studio_get_prompt 生成的结果（封面提示词并自动触发已配生图 Key 出图、本地封面图片裁切入库、正文插图建议、SMIL 动画卡片候选、小红书卡片画布、单页重设计、串推、标题候选、开头横幅、英文副标题、去 AI 味、对话改稿或新稿件）校验后直接写回共享工作区，画布与稿面会自动同步更新。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['task', 'result'],
      properties: {
        task: { type: 'string', enum: COLLAB_TASKS },
        articleId: { type: 'string', description: '目标稿件 ID（draft 外建议传入）' },
        workId: { type: 'string', description: '可选：独立贴图作品 ID（newspic_plan / newspic_card 也可放在 params.workId）' },
        result: { description: '模型生成的结构化 JSON 对象、Markdown 正文或标记字符串' },
        params: {
          type: 'object',
          description: '附加参数：如 designPrompt、variant、cardIndex、cardPrompt、baseCardHash、blockId、expectedText、message、style 等',
        },
      },
    },
  },
  {
    name: 'studio_apply_edits',
    title: '写回公众号成稿台稿件改动',
    description: '在 Antigravity 对话协作完成写稿或改稿后，安全写回工作区（复用乐观锁与跨进程任务保护）：可新建稿件（action: "new"）、改写单个段落（action: "update_block"）或更新标题（action: "pick_title"）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['new', 'update_block', 'pick_title'] },
        articleId: { type: 'string', description: '目标稿件 ID（update_block / pick_title 必填）' },
        blockId: { type: 'string', description: '目标段落 ID（update_block 必填）' },
        text: { type: 'string', description: '新段落正文或新标题（update_block / pick_title 必填且不能为空）' },
        expectedText: { type: 'string', description: '修改前段落原文（可选，传入后自动开启冲突检测）' },
        markdown: { type: 'string', description: '新建稿件时的完整 Markdown（action: "new" 必填）' },
      },
    },
  },
  {
    name: 'studio_bootstrap',
    title: 'Bootstrap WeChat Studio App',
    description: 'Internal UI-only tool for the WeChat Studio MCP App. Do NOT call directly from chat or CLI; use open_studio instead.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'studio_llm_config',
    title: 'Manage Antigravity LLM and agy CLI configuration',
    description: 'Internal UI-only tool for managing optional user-supplied direct API key and Antigravity subscription CLI model selection inside the Studio panel. Do NOT call directly from chat or CLI.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['get', 'set', 'clear', 'set_agy_model', 'set_mode', 'list_agy_models'] },
        baseUrl: { type: 'string' },
        model: { type: 'string' },
        apiKey: { type: 'string' },
        agyModel: { type: 'string' },
        mode: { type: 'string', enum: ['subscription', 'direct'] },
        force: { type: 'boolean' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'studio_agy_run',
    title: 'Run official Antigravity CLI headless task',
    description: 'Internal UI-only tool that launches unmodified `agy -p` headless turns for Studio tasks when agy CLI is installed locally. Do NOT call directly from chat or CLI.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['start', 'status', 'cancel'] },
        jobId: { type: 'string' },
        prompt: { type: 'string' },
        label: { type: 'string' },
        task: { type: 'string' },
        articleId: { type: 'string' },
        workId: { type: 'string' },
        model: { type: 'string' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'studio_api',
    title: 'WeChat Studio Internal API',
    description: 'Internal UI-only tool for the WeChat Studio MCP App. Do NOT call directly from chat or CLI; use open_studio instead.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        method: { type: 'string', enum: ['GET', 'POST', 'PATCH'] },
        path: { type: 'string' },
        body: {},
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
]

class MemoryResponse extends EventEmitter {
  constructor() {
    super()
    this.statusCode = 200
    this.headersSent = false
    this._headers = new Map()
    this._chunks = []
    this._ended = false
    this.done = new Promise(resolve => { this._resolve = resolve })
  }

  setHeader(name, value) {
    this._headers.set(String(name).toLowerCase(), value)
  }

  getHeader(name) {
    return this._headers.get(String(name).toLowerCase())
  }

  removeHeader(name) {
    this._headers.delete(String(name).toLowerCase())
  }

  writeHead(status, headers = {}) {
    this.statusCode = status
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined) this.setHeader(key, value)
    }
    this.headersSent = true
    return this
  }

  write(chunk) {
    this.headersSent = true
    if (chunk !== undefined && chunk !== null) {
      this._chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
    }
    return true
  }

  end(chunk) {
    if (this._ended) return this
    if (chunk !== undefined && chunk !== null) this.write(chunk)
    this.headersSent = true
    this._ended = true
    this.emit('finish')
    this._resolve({
      status: this.statusCode,
      headers: Object.fromEntries(this._headers),
      buffer: Buffer.concat(this._chunks),
    })
    return this
  }
}

export async function invokeHandler(handler, { method = 'GET', path = '', body } = {}) {
  const normalizedMethod = String(method || 'GET').toUpperCase()
  if (normalizedMethod !== 'GET' && normalizedMethod !== 'POST' && normalizedMethod !== 'PATCH') {
    throw new Error(`不支持的请求方法：${normalizedMethod}`)
  }
  const cleanPath = String(path || '').replace(/^\/?wechat-studio\//, '').replace(/^\/+/, '')
  if (!cleanPath || cleanPath.includes('\0')) {
    throw new Error('缺少有效的接口路径')
  }
  const hasBody = (normalizedMethod === 'POST' || normalizedMethod === 'PATCH') && body !== undefined
  const payload = hasBody
    ? Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
    : Buffer.alloc(0)
  const req = Readable.from(payload.length ? [payload] : [])
  req.method = normalizedMethod
  req.url = `/wechat-studio/${cleanPath}`
  req.headers = {
    host: '127.0.0.1',
    ...(hasBody ? { 'content-type': 'application/json; charset=utf-8', 'content-length': String(payload.length) } : {}),
  }
  req.socket = { encrypted: false }

  const res = new MemoryResponse()
  await handler(req, res)
  const out = await res.done
  const contentType = String(out.headers['content-type'] || '')
  let parsed = null
  if (contentType.includes('application/json')) {
    try {
      parsed = JSON.parse(out.buffer.toString('utf8'))
    } catch {
      parsed = null
    }
  } else if (out.buffer.length) {
    parsed = { text: out.buffer.toString('utf8') }
  }
  return {
    status: out.status,
    ok: out.status >= 200 && out.status < 300,
    body: parsed,
  }
}

const MAX_DOWNLOAD_BYTES = 128 * 1024 * 1024

function truncateUtf8(str, maxBytes) {
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str
  let out = ''
  let used = 0
  for (const ch of str) {
    const size = Buffer.byteLength(ch, 'utf8')
    if (used + size > maxBytes) break
    out += ch
    used += size
  }
  return out
}

export function sanitizeDownloadFilename(rawName, fallback = 'wechat-studio-export') {
  const parts = String(rawName ?? '').split(/[/\\]/).filter(Boolean)
  let base = parts.length ? parts[parts.length - 1] : ''
  base = base
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
    .trim()
  if (!base || base === '.' || base === '..') return fallback
  const extRaw = extname(base)
  const ext = extRaw && extRaw.length <= 16 && extRaw !== base ? extRaw : ''
  const rawStem = ext ? base.slice(0, base.length - ext.length).trim() : base
  const stem = truncateUtf8(rawStem || fallback, 180).trim() || fallback
  return `${stem}${ext}`
}

export function resolveDownloadsDir({ downloadsDir, env = process.env } = {}) {
  const explicit = normalizeDirCandidate(downloadsDir) || normalizeDirCandidate(env.WECHAT_STUDIO_DOWNLOADS_DIR)
  if (explicit) return resolve(explicit)
  return join(homedir(), 'Downloads')
}

function formatDisplayPath(filePath) {
  const home = resolve(homedir())
  const resolved = resolve(filePath)
  if (resolved === home) return '~'
  if (resolved.startsWith(`${home}${sep}`)) return `~${resolved.slice(home.length)}`
  return resolved
}

export async function saveDownloadBuffer(buffer, rawFilename, { downloadsDir } = {}) {
  const dir = resolve(downloadsDir || resolveDownloadsDir())
  mkdirSync(dir, { recursive: true })
  const safeName = sanitizeDownloadFilename(rawFilename)
  const extRaw = extname(safeName)
  const ext = extRaw && extRaw.length <= 16 && extRaw !== safeName ? extRaw : ''
  const stem = ext ? safeName.slice(0, safeName.length - ext.length) : safeName

  for (let i = 0; i <= 999; i += 1) {
    const candidateName = i === 0 ? `${stem}${ext}` : `${stem} (${i})${ext}`
    const candidatePath = resolve(dir, candidateName)
    if (dirname(candidatePath) !== dir) throw new Error('非法文件名')
    try {
      await writeFile(candidatePath, buffer, { flag: 'wx' })
      return {
        filename: candidateName,
        path: candidatePath,
        displayPath: formatDisplayPath(candidatePath),
        bytes: buffer.length,
      }
    } catch (err) {
      if (err?.code === 'EEXIST') continue
      throw err
    }
  }
  const fallbackName = `${stem}-${Date.now()}${ext}`
  const fallbackPath = resolve(dir, fallbackName)
  if (dirname(fallbackPath) !== dir) throw new Error('非法文件名')
  await writeFile(fallbackPath, buffer, { flag: 'wx' })
  return {
    filename: fallbackName,
    path: fallbackPath,
    displayPath: formatDisplayPath(fallbackPath),
    bytes: buffer.length,
  }
}

async function readRawRequestBody(req, maxBytes = MAX_DOWNLOAD_BYTES) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      const err = new Error(`导出文件过大（超过 ${Math.round(maxBytes / (1024 * 1024))}MB）`)
      err.status = 413
      throw err
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

export async function startBridgeServer(getHandler, { downloadsDir } = {}) {
  const token = randomBytes(12).toString('hex')
  const prefix = `/${token}`
  const resolvedDownloadsDir = downloadsDir ? resolve(downloadsDir) : null
  const server = createServer((req, res) => {
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-methods', 'GET, HEAD, POST, PATCH, OPTIONS')
    res.setHeader('access-control-allow-headers', 'content-type')
    res.setHeader('access-control-expose-headers', 'content-disposition')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      return res.end()
    }
    const rawUrl = req.url || '/'
    let parsed
    try {
      parsed = new URL(rawUrl, 'http://127.0.0.1')
    } catch {
      // 畸形地址（如 `//`）会让 URL 构造抛错，不拦住会拖垮整个 MCP 进程
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify({ error: 'bad request' }))
    }
    if (!parsed.pathname.startsWith(`${prefix}/wechat-studio/`)) {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify({ error: 'not found' }))
    }
    const innerPath = parsed.pathname.slice(prefix.length)
    if (req.method === 'POST' && innerPath === '/wechat-studio/antigravity/save-download') {
      Promise.resolve()
        .then(async () => {
          const filename = parsed.searchParams.get('filename') || ''
          const body = await readRawRequestBody(req, MAX_DOWNLOAD_BYTES)
          const saved = await saveDownloadBuffer(body, filename, {
            downloadsDir: resolvedDownloadsDir || resolveDownloadsDir(),
          })
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, ...saved }))
        })
        .catch(err => {
          if (res.headersSent) return res.end()
          res.writeHead(err?.status || 500, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: err?.message || '保存下载文件失败' }))
        })
      return
    }
    req.url = `${innerPath}${parsed.search}`
    const handler = typeof getHandler === 'function' ? getHandler() : getHandler
    Promise.resolve(handler(req, res)).catch(err => {
      if (res.headersSent) return res.end()
      res.writeHead(err?.status || 500, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: err?.message || '内部错误' }))
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const { port } = server.address()
  const origin = `http://127.0.0.1:${port}`
  return {
    server,
    origin,
    baseUrl: `${origin}${prefix}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

function readStudioHtml(overridePath) {
  const htmlPath = overridePath || process.env.WECHAT_STUDIO_APP_HTML || join(ROOT, 'antigravity', 'studio-app.html')
  if (!existsSync(htmlPath)) {
    throw new Error(`Studio app bundle missing at ${htmlPath}. Run: npm run build:antigravity`)
  }
  return readFileSync(htmlPath, 'utf8')
}

function parseCliDataDir(argv = []) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--data-dir' && argv[i + 1]) return argv[i + 1]
    if (argv[i]?.startsWith('--data-dir=')) return argv[i].slice('--data-dir='.length)
  }
  return ''
}

function normalizeDirCandidate(value) {
  const clean = String(value ?? '').trim()
  if (!clean || clean === '${PLUGIN_DATA}') return ''
  return clean
}

export function resolveAntigravityDataDir({ dataDir, cliDataDir, env = process.env } = {}) {
  return (
    normalizeDirCandidate(dataDir) ||
    normalizeDirCandidate(env.WECHAT_STUDIO_DATA_DIR) ||
    normalizeDirCandidate(cliDataDir) ||
    join(dshHome(), 'wechat-studio')
  )
}

export function detectLegacyIsolatedData(activeDataDir, env = process.env) {
  const activeResolved = resolve(activeDataDir)
  const candidates = [
    normalizeDirCandidate(env.PLUGIN_DATA),
    join(dshHome(), 'wechat-studio-antigravity'),
  ].filter(Boolean)

  const seen = new Set([activeResolved])
  const found = []
  for (const dir of candidates) {
    const resolvedDir = resolve(dir)
    if (seen.has(resolvedDir)) continue
    seen.add(resolvedDir)
    if (!existsSync(resolvedDir)) continue

    let articles = 0
    try {
      const articlesDir = join(resolvedDir, 'articles')
      if (existsSync(articlesDir)) {
        for (const name of readdirSync(articlesDir)) {
          if (existsSync(join(articlesDir, name, 'article.json'))) articles += 1
        }
      }
    } catch {}

    let notes = 0
    let bags = 0
    try {
      const prepFile = join(resolvedDir, 'prep.json')
      if (existsSync(prepFile)) {
        const prep = JSON.parse(readFileSync(prepFile, 'utf8'))
        notes = Array.isArray(prep?.notes) ? prep.notes.length : 0
        bags = Array.isArray(prep?.bags) ? prep.bags.length : 0
      }
    } catch {}

    if (articles > 0 || notes > 0 || bags > 0) {
      found.push({ dir: resolvedDir, articles, notes, bags })
    }
  }
  return found
}

function resolveSelectedArticleId(state, selectionFile) {
  if (selectionFile) {
    try {
      const saved = JSON.parse(readFileSync(selectionFile, 'utf8'))
      const selectedId = typeof saved?.currentId === 'string' && saved.currentId.trim() ? saved.currentId.trim() : ''
      if (selectedId && Array.isArray(state?.articles) && state.articles.some(a => a.id === selectedId && !a.archivedAt)) {
        return selectedId
      }
    } catch {}
  }
  return state?.currentId ?? null
}

function toMcpImageContent(dataUrls) {
  if (!Array.isArray(dataUrls) || !dataUrls.length) return []
  const out = []
  for (const item of dataUrls) {
    const raw = typeof item === 'string' ? item.trim() : ''
    const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(raw)
    if (!match) continue
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
    out.push({ type: 'image', mimeType, data: match[2] })
  }
  return out
}

export async function createMcpRuntime({ dataDir, cliDataDir, downloadsDir, fetchImpl, appHtmlPath, agyRunnerOptions, env = process.env } = {}) {
  const resolvedDataDir = resolveAntigravityDataDir({ dataDir, cliDataDir, env })
  const resolvedDownloadsDir = resolveDownloadsDir({ downloadsDir, env })
  const pluginDataDir = normalizeDirCandidate(env.PLUGIN_DATA)
  const selectionFile = pluginDataDir
    ? join(pluginDataDir, 'antigravity-selection.json')
    : join(resolvedDataDir, '.antigravity-selection.json')
  const llmConfigFile = pluginDataDir
    ? join(pluginDataDir, 'antigravity-llm.json')
    : join(resolvedDataDir, '.antigravity-llm.json')
  const store = new Store(resolvedDataDir)
  const prepStore = new JsonStore(store.root, { file: 'prep.json', empty: PREP_EMPTY })
  const ctx = createAntigravityHostContext({ configFile: llmConfigFile, env, fetchImpl })
  const pendingCleanups = new Set()
  const scheduleXhsCleanup = articleId => {
    if (!articleId) return Promise.resolve()
    const task = clearXhsCollabJob(store, articleId).finally(() => pendingCleanups.delete(task))
    pendingCleanups.add(task)
    return task
  }
  const agyRunner = createAgyRunner({
    dataDir: store.root,
    env,
    getDefaultModel: () => publicAntigravityLlmState(llmConfigFile, env).agyModel || '',
    onJobEnd: job => {
      if (job?.task === 'xhs' && job?.articleId) {
        void scheduleXhsCleanup(job.articleId)
      }
    },
    ...(agyRunnerOptions || {}),
  })
  let handler = null
  const getHandler = () => {
    if (!handler) {
      handler = createHandler(ctx, {
        store,
        prepStore,
        fetchImpl,
        isolateSelection: true,
        selectionFile,
        isolateModel: true,
        hostLabel: 'antigravity',
        saveDownload: (buffer, filename) => saveDownloadBuffer(buffer, filename, { downloadsDir: resolvedDownloadsDir }),
      })
    }
    return handler
  }
  const bridge = await startBridgeServer(getHandler, { downloadsDir: resolvedDownloadsDir })
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

  // 放行本地桥接、Cloudinary、微信图床/头像，以及用户配置的 R2、参考图与头像来源，才能在沙箱面板内正常预览图片
  const studioResourceMeta = async () => {
    const settings = await readSettings(store.root).catch(() => null)
    const extraOrigins = [
      extractCspOrigin(settings?.r2?.publicBaseUrl),
      extractCspOrigin(settings?.portraitUrl, { httpsOnly: true }),
      extractCspOrigin(settings?.mp?.headImg, { httpsOnly: true }),
    ].filter(Boolean)
    return {
      ui: {
        prefersBorder: false,
        csp: {
          resourceDomains: [
            ...new Set([
              bridge.origin,
              'https://res.cloudinary.com',
              ...WECHAT_CSP_DOMAINS,
              ...extraOrigins,
            ]),
          ],
          connectDomains: [bridge.origin],
          frameDomains: [bridge.origin],
        },
      },
    }
  }

  async function callTool(name, args = {}) {
    if (name === 'open_studio') {
      const module = VALID_MODULES.has(args.module) ? args.module : undefined
      const articleId = typeof args.articleId === 'string' && args.articleId.trim() ? args.articleId.trim() : undefined
      const workId = typeof args.workId === 'string' && args.workId.trim() ? args.workId.trim() : undefined
      const [state, prep] = await Promise.all([store.read(), prepStore.read()])
      const articles = Array.isArray(state?.articles) ? state.articles : []
      const bags = Array.isArray(prep?.bags) ? prep.bags.filter(b => b.status === 'active') : []
      const notes = Array.isArray(prep?.notes) ? prep.notes : []
      const legacyIsolatedData = detectLegacyIsolatedData(store.root, env)
      const legacyNote = legacyIsolatedData.length
        ? `\n提示：检测到历史独立目录中仍有数据（${legacyIsolatedData.map(item => `${item.dir}：${item.articles} 篇稿件、${item.notes} 条纸条、${item.bags} 个选题袋`).join('；')}），当前已默认共享 ${store.root}，如需查看旧目录可设置 WECHAT_STUDIO_DATA_DIR。`
        : ''
      const summary = `已打开「公众号成稿台」工作台（稿件 ${articles.length} 篇，活跃选题袋 ${bags.length} 个，备稿纸条 ${notes.length} 条；当前数据目录：${store.root}）。${legacyNote}`
      const structuredContent = {
        ...(module ? { module } : {}),
        ...(articleId ? { articleId } : {}),
        ...(workId ? { workId } : {}),
      }
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent,
      }
    }

    if (name === 'studio_workspace') {
      const cliPath = join(ROOT, 'bin', 'wechat-studio.js')
      const legacyIsolatedData = detectLegacyIsolatedData(store.root, env)
      const payload = {
        dataDir: store.root,
        cliPath,
        commandPrefix: `node ${JSON.stringify(cliPath)} --data-dir ${JSON.stringify(store.root)}`,
        ...(legacyIsolatedData.length ? { legacyIsolatedData } : {}),
      }
      return {
        content: [{
          type: 'text',
          text: `Antigravity 公众号成稿台工作区目录：${store.root}\n内置 CLI：${cliPath}\n调用示例：node ${JSON.stringify(cliPath)} prep list --data-dir ${JSON.stringify(store.root)} --json`,
        }],
        structuredContent: payload,
      }
    }

    if (name === 'studio_get_prompt') {
      const data = await getCollabPrompt({
        store,
        prepStore,
        root: store.root,
        skillsDir: join(store.root, 'skills'),
        task: args.task,
        articleId: args.articleId,
        params: { ...(args.params || {}), ...(args.workId ? { workId: args.workId } : {}) },
        resolveArticleId: state => resolveSelectedArticleId(state, selectionFile),
      })
      const header = [
        `任务：${data.task}`,
        data.articleId ? `稿件：《${data.articleTitle || '未命名'}》（${data.articleId}）` : '',
        data.applyHint ? `写回指引：${data.applyHint}` : '',
      ].filter(Boolean).join('\n')
      const imageBlocks = toMcpImageContent(data.referenceImages)
      const { referenceImages: _omitImages, ...structured } = data
      return {
        content: [
          { type: 'text', text: `${header}\n\n=== SYSTEM ===\n${data.system}\n\n=== USER ===\n${data.user}` },
          ...imageBlocks,
        ],
        structuredContent: structured,
      }
    }

    if (name === 'studio_apply_result') {
      const data = await applyCollabResult({
        store,
        prepStore,
        root: store.root,
        invokeHandler,
        getHandler,
        task: args.task,
        articleId: args.articleId,
        result: args.result,
        params: { ...(args.params || {}), ...(args.workId ? { workId: args.workId } : {}) },
        resolveArticleId: state => resolveSelectedArticleId(state, selectionFile),
        fetchImpl,
      })
      if (data?.nextCardPrompt) {
        const nextPrompt = data.nextCardPrompt
        const nextImages = toMcpImageContent(nextPrompt.referenceImages)
        const { referenceImages: _omitNextImgs, ...cleanNext } = nextPrompt
        const structured = { ...data, nextCardPrompt: cleanNext }
        const text = [
          data.summary || '已写回公众号成稿台工作区。',
          '',
          `=== 阶段 2 · 第 ${nextPrompt.page} / ${nextPrompt.totalCards} 页精绘提示词 ===`,
          nextPrompt.applyHint ? `写回指引：${nextPrompt.applyHint}` : '',
          '',
          '=== SYSTEM ===',
          nextPrompt.system,
          '',
          '=== USER ===',
          nextPrompt.user,
        ].filter(line => line !== undefined).join('\n')
        return {
          content: [{ type: 'text', text }, ...nextImages],
          structuredContent: structured,
        }
      }
      return {
        content: [{ type: 'text', text: data.summary || '已写回公众号成稿台工作区。' }],
        structuredContent: data,
      }
    }

    if (name === 'studio_apply_edits') {
      const action = args.action
      let result
      if (action === 'new') {
        const markdown = String(args.markdown ?? '').trim()
        if (!markdown) throw new Error('action="new" 需要提供非空 markdown')
        result = await invokeHandler(getHandler(), {
          method: 'POST',
          path: 'articles/new',
          body: { markdown, titles: false },
        })
      } else if (action === 'update_block') {
        if (!args.articleId || !args.blockId) throw new Error('action="update_block" 需要 articleId 与 blockId')
        if (typeof args.text !== 'string' || !args.text.trim()) {
          throw new Error('action="update_block" 需要提供非空字符串 text（为防误删，不支持空文本删段）')
        }
        result = await invokeHandler(getHandler(), {
          method: 'POST',
          path: 'block/update',
          body: {
            id: args.articleId,
            blockId: args.blockId,
            text: args.text,
            ...(typeof args.expectedText === 'string' ? { expectedText: args.expectedText } : {}),
          },
        })
      } else if (action === 'pick_title') {
        if (!args.articleId || !String(args.text ?? '').trim()) throw new Error('action="pick_title" 需要 articleId 与 text')
        result = await invokeHandler(getHandler(), {
          method: 'POST',
          path: 'title/pick',
          body: { id: args.articleId, text: String(args.text).trim() },
        })
      } else {
        throw new Error(`不支持的 action：${action}`)
      }
      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: result.body?.error || `写回失败（${result.status}）` }],
          structuredContent: result,
        }
      }
      const cur = action === 'new'
        ? result.body?.current
        : (result.body?.articles?.find(item => item.id === args.articleId) || result.body?.current)
      const msg = action === 'new'
        ? `已写入新稿件《${cur?.title || '未命名'}》（ID：${cur?.id || ''}），在公众号成稿台面板刷新即可查看。`
        : `已更新稿件《${cur?.title || args.articleId}》，在公众号成稿台面板刷新即可查看。`
      return {
        content: [{ type: 'text', text: msg }],
        structuredContent: { ok: true, articleId: cur?.id || args.articleId, title: cur?.title || '' },
      }
    }

    if (name === 'studio_llm_config') {
      const action = args.action
      if (action === 'list_agy_models') {
        const llm = publicAntigravityLlmState(llmConfigFile, env)
        const list = await agyRunner.listModels({ force: Boolean(args.force) })
        const payload = { ...list, agyModel: llm.agyModel || '' }
        return {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          structuredContent: payload,
        }
      }
      let state
      if (action === 'get') state = publicAntigravityLlmState(llmConfigFile, env)
      else if (action === 'set') state = saveAntigravityLlmConfig(llmConfigFile, args, env)
      else if (action === 'clear') state = clearAntigravityLlmConfig(llmConfigFile, env)
      else if (action === 'set_agy_model') state = saveAntigravityAgyModel(llmConfigFile, args.agyModel || '', env)
      else if (action === 'set_mode') state = setAntigravityLlmMode(llmConfigFile, args.mode, env)
      else throw new Error(`未知 action：${action}`)
      const agy = agyRunner.detect()
      const enriched = { ...state, agyAvailable: Boolean(agy.available) }
      return {
        content: [{ type: 'text', text: JSON.stringify(enriched) }],
        structuredContent: enriched,
      }
    }

    if (name === 'studio_agy_run') {
      const action = args.action
      let job = null
      if (action === 'start') {
        job = agyRunner.startJob({
          prompt: args.prompt,
          label: args.label,
          task: args.task,
          articleId: args.articleId,
          workId: args.workId,
          model: args.model,
        })
      } else if (action === 'status') {
        job = agyRunner.getJob(args.jobId)
        if (!job) throw new Error('未找到对应的后台任务')
      } else if (action === 'cancel') {
        job = agyRunner.cancelJob(args.jobId)
        if (!job) throw new Error('未找到对应的后台任务')
        if (job.task === 'xhs' && job.articleId) {
          await scheduleXhsCleanup(job.articleId)
        }
      } else {
        throw new Error(`未知 action：${action}`)
      }
      const payload = { job }
      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        structuredContent: payload,
      }
    }

    if (name === 'studio_bootstrap') {
      const legacyIsolatedData = detectLegacyIsolatedData(store.root, env)
      const llm = publicAntigravityLlmState(llmConfigFile, env)
      const agy = agyRunner.detect()
      const payload = {
        previewBaseUrl: bridge.baseUrl,
        version: pkg.version,
        dataDir: store.root,
        legacyIsolatedData,
        llm,
        agy: {
          available: Boolean(agy.available),
          model: llm.agyModel || '',
        },
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        structuredContent: payload,
      }
    }

    if (name === 'studio_api') {
      const cleanPath = String(args.path || '').replace(/^\/?wechat-studio\//, '').replace(/^\/+/, '')
      const method = String(args.method || 'GET').toUpperCase()
      if (method === 'POST' && cleanPath === 'collab/refs') {
        const staged = stageCollabReferenceImages(store.root, args.body?.referenceImages, {
          maxCount: args.body?.maxCount,
        })
        const result = { status: 200, ok: true, body: staged }
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        }
      }
      if (method === 'POST' && cleanPath === 'collab/style-request') {
        try {
          const body = args.body || {}
          await validateCollabStagedRequest({
            store,
            prepStore,
            root: store.root,
            kind: body.kind,
            payload: body.payload || {},
          })
          const staged = stageCollabStyleRequest(store.root, body)
          const result = { status: 200, ok: true, body: staged }
          return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
          }
        } catch (err) {
          const result = { status: err?.status || 400, ok: false, body: { error: err?.message || '暂存协作请求失败' } }
          return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
          }
        }
      }
      if (method === 'GET' && cleanPath.startsWith('collab/style-result')) {
        const parsedQuery = new URL(`http://127.0.0.1/${cleanPath}`).searchParams
        const out = readCollabStyleResult(store.root, parsedQuery.get('requestId') || '')
        const result = { status: 200, ok: true, body: out }
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        }
      }
      const result = await invokeHandler(getHandler(), {
        method,
        path: args.path,
        body: args.body,
      })
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
      }
    }

    throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 })
  }

  async function handleRequest(msg) {
    const { method, params = {} } = msg
    if (method === 'initialize') {
      const clientVer = params.protocolVersion
      const protocolVersion = SUPPORTED_VERSIONS.includes(clientVer) ? clientVer : SUPPORTED_VERSIONS[0]
      return {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          resources: { listChanged: false },
        },
        serverInfo: { name: 'wechat-studio', version: pkg.version },
      }
    }
    if (method === 'ping') return {}
    if (method === 'tools/list') return { tools: TOOL_DEFINITIONS }
    if (method === 'tools/call') {
      try {
        return await callTool(params.name, params.arguments || {})
      } catch (err) {
        if (err && typeof err.code === 'number') throw err
        return {
          isError: true,
          content: [{ type: 'text', text: err?.message || String(err) }],
        }
      }
    }
    if (method === 'resources/list') {
      return {
        resources: [
          {
            uri: STUDIO_URI,
            name: 'wechat-studio-app',
            title: '公众号成稿台',
            description: '公众号成稿台交互式工作台（MCP App）',
            mimeType: 'text/html;profile=mcp-app',
            _meta: await studioResourceMeta(),
          },
        ],
      }
    }
    if (method === 'resources/read') {
      if (params.uri !== STUDIO_URI) {
        throw Object.assign(new Error(`Resource not found: ${params.uri}`), { code: -32002 })
      }
      return {
        contents: [
          {
            uri: STUDIO_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: readStudioHtml(appHtmlPath),
            _meta: await studioResourceMeta(),
          },
        ],
      }
    }
    if (method === 'prompts/list') return { prompts: [] }
    throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 })
  }

  return {
    bridge,
    store,
    prepStore,
    handleRequest,
    close: async () => {
      agyRunner.dispose()
      if (pendingCleanups.size) {
        await Promise.allSettled([...pendingCleanups])
      }
      handler?.dispose?.()
      await bridge.close()
    },
  }
}

async function runStdio() {
  const runtime = await createMcpRuntime({ cliDataDir: parseCliDataDir(process.argv.slice(2)) })
  const send = obj => process.stdout.write(JSON.stringify(obj) + '\n')
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })

  let closed = false
  const inflight = new Set()
  const shutdown = async ({ waitInflight = false } = {}) => {
    if (closed) return
    closed = true
    if (waitInflight && inflight.size) {
      await Promise.allSettled([...inflight])
    }
    await new Promise(resolve => process.stdout.write('', resolve))
    await runtime.close().catch(() => {})
    process.exit(0)
  }

  rl.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg
    try {
      msg = JSON.parse(trimmed)
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    // JSON-RPC notifications have no id
    if (msg.id === undefined || msg.id === null) return
    const task = (async () => {
      try {
        const result = await runtime.handleRequest(msg)
        send({ jsonrpc: '2.0', id: msg.id, result })
      } catch (err) {
        send({
          jsonrpc: '2.0',
          id: msg.id,
          error: {
            code: typeof err?.code === 'number' ? err.code : -32603,
            message: err?.message || String(err),
          },
        })
      }
    })()
    inflight.add(task)
    task.finally(() => inflight.delete(task))
  })

  rl.on('close', () => { void shutdown({ waitInflight: true }) })
  process.on('SIGINT', () => { void shutdown() })
  process.on('SIGTERM', () => { void shutdown() })
}

function isDirectEntry() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))
  } catch {
    return fileURLToPath(import.meta.url) === resolve(process.argv[1])
  }
}

if (isDirectEntry()) {
  runStdio().catch(err => {
    process.stderr.write(`[wechat-studio mcp] ${err?.stack || err}\n`)
    process.exit(1)
  })
}
