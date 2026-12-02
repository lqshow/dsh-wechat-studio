// Antigravity CLI (`agy -p`) 官方无头模式执行器：
// - 自动探测本机 `agy` 二进制（含 macOS GUI 启动时常缺失的 ~/.local/bin 等常见路径）
// - 仅通过官方 `--settings` 为当前单次会话放行本插件的 MCP 工具白名单，不修改用户全局配置
// - 实时解析 `--output-format stream-json` 事件，向 MCP App 面板回报阶段进度并支持取消
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { createInterface } from 'node:readline'

const DEFAULT_TIMEOUT_SECONDS = 900
const DEFAULT_IDLE_TIMEOUT_MS = 180_000
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000
const MAX_STORED_JOBS = 20
const DEFAULT_ALLOWED_MCP_RULES = ['mcp(wechat-studio_app/*)', 'mcp(app/*)']

const TOOL_PHASE_LABELS = {
  studio_get_prompt: '正在读取稿件与写作规则…',
  studio_apply_result: '正在将结果写回工作区…',
  studio_apply_edits: '正在更新稿件内容…',
  studio_workspace: '正在读取工作区信息…',
}

function isExecutableFile(filePath, platform = process.platform) {
  if (!filePath || !existsSync(filePath)) return false
  if (platform === 'win32') return true
  try {
    accessSync(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function detectAgyBinary({ env = process.env, home = homedir(), platform = process.platform, checkExecutable = isExecutableFile } = {}) {
  const override = String(env.WECHAT_STUDIO_AGY_BIN ?? '').trim()
  if (override) {
    if (override === 'none' || override === '0' || override === 'false') {
      return { available: false, bin: null }
    }
    return checkExecutable(override, platform)
      ? { available: true, bin: override }
      : { available: false, bin: null }
  }

  const pathMod = platform === 'win32' ? win32 : posix
  const pathDelim = platform === 'win32' ? ';' : ':'
  const names = platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy'] : ['agy']
  const candidates = []
  const pathEnv = String(env.PATH || env.Path || '')
  for (const dir of pathEnv.split(pathDelim).filter(Boolean)) {
    for (const name of names) candidates.push(pathMod.join(dir, name))
  }

  if (platform === 'win32') {
    if (home) {
      candidates.push(pathMod.join(home, '.local', 'bin', 'agy.exe'))
      candidates.push(pathMod.join(home, '.local', 'bin', 'agy.cmd'))
    }
    if (env.LOCALAPPDATA) candidates.push(pathMod.join(env.LOCALAPPDATA, 'Programs', 'agy', 'agy.exe'))
  } else {
    if (home) {
      candidates.push(pathMod.join(home, '.local', 'bin', 'agy'))
      candidates.push(pathMod.join(home, 'bin', 'agy'))
    }
    candidates.push('/opt/homebrew/bin/agy', '/usr/local/bin/agy')
  }

  const seen = new Set()
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    if (checkExecutable(candidate, platform)) {
      return { available: true, bin: candidate }
    }
  }
  return { available: false, bin: null }
}

export function parseAgyModelsOutput(output) {
  const out = []
  const seen = new Set()
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^fetching\b/i.test(line)) continue
    const tab = line.indexOf('\t')
    if (tab <= 0) continue
    const id = line.slice(0, tab).trim()
    const label = line.slice(tab + 1).trim() || id
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({ id, label })
  }
  return out
}

export function parseAgyStreamLine(line, current = {}) {
  const trimmed = String(line || '').trim()
  if (!trimmed || !trimmed.startsWith('{')) return null
  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null

  const patch = {}
  if (parsed.conversation_id && !current.conversationId) {
    patch.conversationId = String(parsed.conversation_id)
  }

  if (parsed.event === 'init') {
    const model = String(parsed.init?.model || '').trim()
    if (model) patch.model = model
    patch.phase = current.task === 'xhs'
      ? '阶段 1 / 2 · 已连接 Antigravity，正在启动蓝图策划…'
      : '已连接 Antigravity，正在启动任务…'
    return patch
  }

  if (parsed.event === 'step_update') {
    const step = parsed.step_update || {}
    if (step.step_type === 'user_input' && step.state === 'DONE') {
      patch.phase = current.task === 'xhs'
        ? '阶段 1 / 2 · Antigravity 正在读取稿件并策划版式蓝图…'
        : 'Antigravity 订阅模型正在分析任务…'
      return patch
    }
    if (step.step_type === 'tool') {
      const toolParams = step.tool_info?.parameters || {}
      const toolArgs = toolParams.Arguments || toolParams.arguments || {}
      const mcpToolName = String(toolParams.ToolName || step.tool_name || '').trim()
      const subTask = String(toolArgs?.task || '').trim()
      if (step.state === 'ACTIVE') {
        if (mcpToolName === 'studio_apply_result' && current.task === 'cover') {
          patch.phase = '提示词已生成，正在调用生图接口生成封面…'
        } else if (mcpToolName === 'studio_apply_result' && (subTask === 'cover_style_test' || subTask === 'inline_style_test' || current.task === 'cover_style_test' || current.task === 'inline_style_test')) {
          patch.phase = '分析完成，正在调用生图接口试生成样图…'
        } else if (mcpToolName === 'studio_get_prompt' && subTask === 'xhs_plan') {
          patch.phase = '阶段 1 / 2 · 正在读取稿件与小红书视觉规则…'
        } else if (mcpToolName === 'studio_apply_result' && subTask === 'xhs_plan') {
          patch.phase = '阶段 1 / 2 · 正在落盘版式蓝图与骨架卡…'
        } else if (mcpToolName === 'studio_apply_result' && subTask === 'xhs_card') {
          const cardIdx = Number(toolArgs?.params?.cardIndex)
          patch.phase = Number.isInteger(cardIdx) && cardIdx >= 0
            ? `阶段 2 / 2 · 正在写回第 ${cardIdx + 1} 页卡片…`
            : '阶段 2 / 2 · 正在写回精绘卡片…'
        } else {
          patch.phase = TOOL_PHASE_LABELS[mcpToolName] || '正在调用工作台工具…'
        }
      } else if (step.state === 'DONE') {
        if (mcpToolName === 'studio_apply_result' && subTask === 'xhs_plan') {
          patch.stage2Started = true
          patch.phase = '阶段 2 / 2 · 蓝图已落盘，正在逐页精绘卡片…'
        } else if (mcpToolName === 'studio_apply_result' && subTask === 'xhs_card') {
          const cardIdx = Number(toolArgs?.params?.cardIndex)
          patch.applied = true
          patch.stage2Started = true
          patch.phase = Number.isInteger(cardIdx) && cardIdx >= 0
            ? `阶段 2 / 2 · 第 ${cardIdx + 1} 页已亮起，继续精绘下一页…`
            : '阶段 2 / 2 · 继续精绘下一页…'
        } else if (mcpToolName === 'studio_apply_result' || mcpToolName === 'studio_apply_edits') {
          patch.applied = true
          patch.phase = '已写回工作区，正在收尾…'
        } else if (mcpToolName === 'studio_get_prompt') {
          patch.phase = current.task === 'xhs'
            ? '阶段 1 / 2 · 正在策划整套小红书笔记文案与版式蓝图…'
            : (current.task === 'cover_style_test' || current.task === 'inline_style_test')
              ? '已读取风格模板，订阅模型正在构思样图提示词…'
              : '已读取稿件与规则，订阅模型正在创作…'
        }
      } else if (step.state === 'ERROR') {
        const errMsg = String(step.tool_info?.error?.message || '').trim()
        if (errMsg) patch.lastToolError = errMsg
      }
      return Object.keys(patch).length ? patch : null
    }
    if (step.step_type === 'agent_response' && (step.state === 'ACTIVE' || step.state === 'DONE')) {
      if (current.task === 'xhs') {
        patch.phase = current.stage2Started
          ? '阶段 2 / 2 · Antigravity 订阅模型正在逐页精绘卡片…'
          : '阶段 1 / 2 · Antigravity 订阅模型正在策划版式蓝图…'
      } else {
        patch.phase = current.applied ? '正在整理回复…' : 'Antigravity 订阅模型正在创作中…'
      }
      return patch
    }
  }

  if (parsed.event === 'result') {
    const res = parsed.result || {}
    if (typeof res.duration_seconds === 'number') patch.durationSeconds = Number(res.duration_seconds.toFixed(1))
    if (typeof res.response === 'string' && res.response.trim()) patch.response = res.response.trim()
    if (Array.isArray(res.denied_actions) && res.denied_actions.length) {
      patch.deniedActions = res.denied_actions.map(item => item?.display_name || item?.action).filter(Boolean)
    }
    if (res.status && String(res.status).toUpperCase() !== 'SUCCESS') {
      patch.resultStatus = String(res.status)
    }
    return Object.keys(patch).length ? patch : null
  }

  return Object.keys(patch).length ? patch : null
}

function summarizeJob(job) {
  return {
    id: job.id,
    status: job.status,
    label: job.label,
    task: job.task,
    articleId: job.articleId,
    model: job.model || '',
    phase: job.phase || '',
    applied: Boolean(job.applied),
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt || null,
    durationSeconds: job.durationSeconds ?? null,
    response: job.response || '',
    error: job.error || '',
  }
}

export function createAgyRunner({
  dataDir,
  env = process.env,
  spawnImpl = spawn,
  execFileImpl = execFile,
  detectImpl = detectAgyBinary,
  getDefaultModel = () => '',
  onJobEnd = null,
  allowedMcpRules = DEFAULT_ALLOWED_MCP_RULES,
  timeoutSeconds = DEFAULT_TIMEOUT_SECONDS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
} = {}) {
  const jobs = new Map()
  let modelsCache = { at: 0, bin: '', models: [] }

  function detect() {
    return detectImpl({ env })
  }

  function pruneOldJobs() {
    if (jobs.size <= MAX_STORED_JOBS) return
    const finished = [...jobs.values()]
      .filter(j => j.status !== 'running')
      .sort((a, b) => (a.finishedAt || a.updatedAt) - (b.finishedAt || b.updatedAt))
    while (jobs.size > MAX_STORED_JOBS && finished.length) {
      const oldest = finished.shift()
      jobs.delete(oldest.id)
    }
  }

  async function listModels({ force = false } = {}) {
    const info = detect()
    if (!info.available || !info.bin) {
      return { available: false, models: [] }
    }
    if (!force && modelsCache.bin === info.bin && Date.now() - modelsCache.at < MODEL_CACHE_TTL_MS && modelsCache.models.length) {
      return { available: true, models: modelsCache.models }
    }
    const output = await new Promise((resolve, reject) => {
      execFileImpl(
        info.bin,
        ['models'],
        {
          env: { ...env },
          timeout: 15000,
          maxBuffer: 1024 * 1024,
        },
        (err, stdout, stderr) => {
          if (err) {
            const detail = String(stderr || stdout || err.message || '').trim()
            return reject(new Error(detail ? `读取 agy 可用模型失败：${detail.slice(0, 200)}` : '读取 agy 可用模型失败'))
          }
          resolve(String(stdout || ''))
        },
      )
    })
    const models = parseAgyModelsOutput(output)
    modelsCache = { at: Date.now(), bin: info.bin, models }
    return { available: true, models }
  }

  function startJob({ prompt, label = 'Antigravity 后台任务', task = null, articleId = '', model = '' } = {}) {
    const cleanPrompt = String(prompt ?? '').trim()
    if (!cleanPrompt) {
      throw Object.assign(new Error('缺少要执行的任务提示词'), { status: 400 })
    }
    const info = detect()
    if (!info.available || !info.bin) {
      throw Object.assign(new Error('未检测到本机 agy CLI，已自动回退到协作指令模式。'), {
        status: 400,
        code: 'AGY_UNAVAILABLE',
      })
    }

    const cleanTask = typeof task === 'string' && task ? task : null
    const cleanArticleId = typeof articleId === 'string' ? articleId : ''
    for (const existing of jobs.values()) {
      if (existing.status === 'running' && existing.task === cleanTask && existing.articleId === cleanArticleId) {
        // 连点同一请求复用任务；不同请求（另一段、另一页、另一句意见）不能悄悄并进旧任务
        if (existing.prompt === cleanPrompt) return summarizeJob(existing)
        throw Object.assign(new Error(`「${existing.label}」还在执行，请等它完成或先取消后再试。`), {
          status: 409,
          code: 'AGY_JOB_BUSY',
        })
      }
    }

    const chosenModel = String(model || getDefaultModel?.() || '').trim()
    const settingsPayload = JSON.stringify({
      permissions: {
        allow: Array.isArray(allowedMcpRules) && allowedMcpRules.length ? allowedMcpRules : DEFAULT_ALLOWED_MCP_RULES,
      },
    })
    const args = [
      '-p', cleanPrompt,
      '--disable-slash-commands',
      '--output-format', 'stream-json',
      '--settings', settingsPayload,
      '--print-timeout', `${timeoutSeconds}s`,
    ]
    if (chosenModel) args.push('--model', chosenModel)

    const childEnv = {
      ...env,
      ...(dataDir ? { WECHAT_STUDIO_DATA_DIR: dataDir } : {}),
    }

    let spawnCwd = process.cwd()
    if (dataDir) {
      const scratchCwd = join(dataDir, '.agy-cwd')
      try {
        mkdirSync(scratchCwd, { recursive: true })
        spawnCwd = scratchCwd
      } catch {
        spawnCwd = dataDir
      }
    }

    const child = spawnImpl(info.bin, args, {
      cwd: spawnCwd,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const now = Date.now()
    const job = {
      id: randomUUID(),
      status: 'running',
      label: String(label || 'Antigravity 后台任务'),
      prompt: cleanPrompt,
      task: cleanTask,
      articleId: cleanArticleId,
      model: chosenModel,
      phase: cleanTask === 'xhs'
        ? '阶段 1 / 2 · 正在启动 Antigravity 订阅模型…'
        : '正在启动 Antigravity 订阅模型…',
      applied: false,
      cancelled: false,
      idleTimedOut: false,
      conversationId: '',
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      durationSeconds: null,
      response: '',
      error: '',
      lastToolError: '',
      deniedActions: [],
      resultStatus: '',
      stderr: '',
      child,
      killTimer: null,
      idleTimer: null,
    }
    jobs.set(job.id, job)
    pruneOldJobs()

    const armIdleWatchdog = () => {
      clearTimeout(job.idleTimer)
      if (!idleTimeoutMs || idleTimeoutMs <= 0 || job.status !== 'running') return
      job.idleTimer = setTimeout(() => {
        if (job.status !== 'running') return
        job.idleTimedOut = true
        job.phase = '响应超时'
        job.updatedAt = Date.now()
        try { job.child?.kill('SIGTERM') } catch {}
        job.killTimer = setTimeout(() => {
          try { job.child?.kill('SIGKILL') } catch {}
        }, 3000)
        job.killTimer.unref?.()
      }, idleTimeoutMs)
      job.idleTimer.unref?.()
    }
    armIdleWatchdog()

    if (child.stdout) {
      const rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
      rl.on('line', line => {
        armIdleWatchdog()
        const patch = parseAgyStreamLine(line, job)
        if (!patch) return
        Object.assign(job, patch)
        job.updatedAt = Date.now()
      })
    }

    if (child.stderr) {
      child.stderr.on('data', chunk => {
        const text = String(chunk || '')
        job.stderr = `${job.stderr}${text}`.slice(-3000)
      })
    }

    child.on('error', err => {
      clearTimeout(job.idleTimer)
      job.idleTimer = null
      if (job.status !== 'running') return
      job.status = 'failed'
      job.finishedAt = Date.now()
      job.updatedAt = job.finishedAt
      job.phase = '启动失败'
      job.error = `启动 agy 失败：${err?.message || String(err)}`
      onJobEnd?.(summarizeJob(job))
    })

    child.on('close', (code, signal) => {
      clearTimeout(job.killTimer)
      clearTimeout(job.idleTimer)
      job.killTimer = null
      job.idleTimer = null
      job.child = null
      if (job.status !== 'running') return
      const doneAt = Date.now()
      job.finishedAt = doneAt
      job.updatedAt = doneAt
      if (job.durationSeconds == null) {
        job.durationSeconds = Number(((doneAt - job.startedAt) / 1000).toFixed(1))
      }

      if (job.cancelled) {
        job.status = 'cancelled'
        job.phase = '已取消'
        onJobEnd?.(summarizeJob(job))
        return
      }

      if (job.idleTimedOut) {
        job.status = 'failed'
        job.phase = '响应超时'
        job.error = `Antigravity 超过 ${Math.round(idleTimeoutMs / 1000)} 秒无响应（可尝试在右上角切换为速度更快的 Gemini Hydrogen / Claude Sonnet 模型后重试）。`
        onJobEnd?.(summarizeJob(job))
        return
      }

      const stderrSummary = job.stderr
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(s => s && !/^warning:/i.test(s))
        .slice(-3)
        .join(' ')

      if (code === 0 && !job.resultStatus) {
        if (job.deniedActions.length && !job.applied) {
          job.status = 'failed'
          job.phase = '权限未放行'
          job.error = job.lastToolError || `Antigravity 无头模式缺少工具权限（${job.deniedActions.join('、')}），请确认已安装并启用 wechat-studio 插件。`
          onJobEnd?.(summarizeJob(job))
          return
        }
        job.status = 'succeeded'
        job.phase = job.applied ? '已完成并写回工作区' : '已完成'
        onJobEnd?.(summarizeJob(job))
        return
      }

      job.status = 'failed'
      job.phase = '执行失败'
      job.error = job.lastToolError
        || stderrSummary
        || (signal ? `agy 进程异常中止（${signal}）` : `agy 退出异常（exit ${code}）`)
      onJobEnd?.(summarizeJob(job))
    })

    return summarizeJob(job)
  }

  function getJob(jobId) {
    const job = jobs.get(String(jobId || ''))
    return job ? summarizeJob(job) : null
  }

  function listJobs() {
    return [...jobs.values()].map(summarizeJob)
  }

  function cancelJob(jobId) {
    const job = jobs.get(String(jobId || ''))
    if (!job) return null
    if (job.status !== 'running') return summarizeJob(job)
    job.cancelled = true
    job.phase = '正在取消…'
    job.updatedAt = Date.now()
    if (job.child) {
      try {
        job.child.kill('SIGTERM')
      } catch {}
      job.killTimer = setTimeout(() => {
        try {
          job.child?.kill('SIGKILL')
        } catch {}
      }, 3000)
      job.killTimer.unref?.()
    }
    return summarizeJob(job)
  }

  function dispose() {
    for (const job of jobs.values()) {
      clearTimeout(job.killTimer)
      clearTimeout(job.idleTimer)
      job.killTimer = null
      job.idleTimer = null
      if (job.status === 'running' && job.child) {
        job.cancelled = true
        try {
          job.child.kill('SIGTERM')
        } catch {}
      }
    }
  }

  return {
    detect,
    listModels,
    startJob,
    getJob,
    listJobs,
    cancelJob,
    dispose,
  }
}
