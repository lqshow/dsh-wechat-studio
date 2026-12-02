// Antigravity 专属直连 API 配置（完全独立于 DSH 的 settings.json.model，零侵入、100% 合规）。
// 未配置自有 API Key 时，不暴露虚假默认模型，由工作台引导走官方 MCP Apps 对话协作模式；
// 配置自有 OpenAI 兼容 API Key 后，面板内直接启用流式写稿/改稿/一稿多发。
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createStandaloneCtx, resolveStandaloneLlmConfig } from '../src/cli-llm.js'

const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1'
const DEFAULT_MODEL = 'deepseek-chat'
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

// 面板默认是免 Key 模式：环境里通用的 OPENAI_API_KEY 没有配套接口地址时，不拿它去猜服务商
function envLlmConfig(env) {
  const cfg = resolveStandaloneLlmConfig(env)
  return cfg.baseIsGuess ? { ...cfg, apiKey: '' } : cfg
}

function trimSlash(url) {
  return String(url ?? '').trim().replace(/\/+$/, '')
}

function validateBaseUrl(raw) {
  const clean = trimSlash(raw)
  if (!clean) throw Object.assign(new Error('请填写模型接口地址（Base URL）。'), { status: 400 })
  let parsed
  try {
    parsed = new URL(clean)
  } catch {
    throw Object.assign(new Error('模型接口地址不是有效的 URL。'), { status: 400 })
  }
  if (parsed.protocol === 'https:') return trimSlash(parsed.toString())
  if (parsed.protocol === 'http:' && LOCAL_HOSTS.has(parsed.hostname)) return trimSlash(parsed.toString())
  throw Object.assign(new Error('模型接口地址必须使用 https://（仅本机调试允许 http://localhost 或 127.0.0.1）。'), { status: 400 })
}

function maskKey(key) {
  const clean = String(key ?? '').trim()
  if (!clean) return ''
  if (clean.length <= 8) return '****'
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`
}

function readSavedConfig(configFile) {
  if (!configFile || !existsSync(configFile)) return null
  try {
    const parsed = JSON.parse(readFileSync(configFile, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    return {
      mode: parsed.mode === 'subscription' || parsed.mode === 'direct' ? parsed.mode : '',
      baseUrl: trimSlash(parsed.baseUrl || ''),
      model: String(parsed.model ?? '').trim(),
      apiKey: String(parsed.apiKey ?? '').trim(),
      agyModel: String(parsed.agyModel ?? '').trim(),
    }
  } catch {
    return null
  }
}

export function resolveAntigravityLlmState(configFile, env = process.env) {
  const saved = readSavedConfig(configFile)
  const envCfg = envLlmConfig(env)
  const savedKey = saved?.apiKey || ''
  const envKey = envCfg.apiKey || ''
  const baseUrl = saved?.baseUrl || envCfg.baseUrl || DEFAULT_BASE_URL
  const model = saved?.model || envCfg.model || DEFAULT_MODEL
  const agyModel = saved?.agyModel || ''

  if (saved?.mode === 'subscription') {
    return {
      configured: false,
      mode: 'subscription',
      source: 'none',
      baseUrl,
      model,
      apiKey: '',
      storedKey: savedKey || envKey,
      agyModel,
      hasSavedKey: Boolean(savedKey),
      hasEnvKey: Boolean(envKey),
    }
  }
  if (savedKey) {
    return {
      configured: true,
      mode: 'direct',
      source: 'saved',
      baseUrl,
      model,
      apiKey: savedKey,
      storedKey: savedKey,
      agyModel,
      hasSavedKey: true,
      hasEnvKey: Boolean(envKey),
    }
  }
  if (envKey) {
    return {
      configured: true,
      mode: 'direct',
      source: 'env',
      baseUrl,
      model,
      apiKey: envKey,
      storedKey: envKey,
      agyModel,
      hasSavedKey: false,
      hasEnvKey: true,
    }
  }
  return {
    configured: false,
    mode: 'subscription',
    source: 'none',
    baseUrl,
    model,
    apiKey: '',
    storedKey: '',
    agyModel,
    hasSavedKey: false,
    hasEnvKey: false,
  }
}

export function publicAntigravityLlmState(configFile, env = process.env) {
  const state = resolveAntigravityLlmState(configFile, env)
  const keyForHint = state.apiKey || state.storedKey || ''
  return {
    configured: state.configured,
    mode: state.mode,
    source: state.source,
    baseUrl: state.baseUrl,
    model: state.model,
    agyModel: state.agyModel,
    hasApiKey: Boolean(keyForHint),
    hasSavedKey: state.hasSavedKey,
    hasEnvKey: state.hasEnvKey,
    apiKeyHint: maskKey(keyForHint),
  }
}

function writeSavedConfig(configFile, data) {
  const dir = dirname(configFile)
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `.antigravity-llm-${process.pid}-${randomUUID()}.tmp`)
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  try {
    renameSync(tmp, configFile)
  } catch (err) {
    try { unlinkSync(tmp) } catch {}
    throw err
  }
}

export function saveAntigravityAgyModel(configFile, agyModel = '', env = process.env) {
  if (!configFile) throw Object.assign(new Error('未指定 Antigravity 模型配置文件路径。'), { status: 500 })
  const prev = readSavedConfig(configFile)
  const envCfg = envLlmConfig(env)
  const cleanAgyModel = String(agyModel ?? '').trim()
  if (cleanAgyModel && !/^[A-Za-z0-9._:/-]{1,120}$/.test(cleanAgyModel)) {
    throw Object.assign(new Error('无效的 Antigravity 模型标识。'), { status: 400 })
  }
  const hasDirect = Boolean(prev?.apiKey)
  if (!hasDirect && !envCfg.apiKey && !cleanAgyModel) {
    if (existsSync(configFile)) {
      try { unlinkSync(configFile) } catch {}
    }
    return publicAntigravityLlmState(configFile, env)
  }
  writeSavedConfig(configFile, {
    mode: 'subscription',
    ...(hasDirect ? { baseUrl: prev.baseUrl, model: prev.model, apiKey: prev.apiKey } : {}),
    ...(cleanAgyModel ? { agyModel: cleanAgyModel } : {}),
  })
  return publicAntigravityLlmState(configFile, env)
}

export function setAntigravityLlmMode(configFile, mode = 'subscription', env = process.env) {
  if (!configFile) throw Object.assign(new Error('未指定 Antigravity 模型配置文件路径。'), { status: 500 })
  const nextMode = mode === 'direct' ? 'direct' : 'subscription'
  const prev = readSavedConfig(configFile)
  const envCfg = envLlmConfig(env)
  const hasDirect = Boolean(prev?.apiKey)
  if (nextMode === 'direct' && !hasDirect && !envCfg.apiKey) {
    throw Object.assign(new Error('尚未保存自有 API Key，请先填写并保存直连配置。'), { status: 400 })
  }
  if (nextMode === 'subscription' && !hasDirect && !envCfg.apiKey && !prev?.agyModel) {
    if (existsSync(configFile)) {
      try { unlinkSync(configFile) } catch {}
    }
    return publicAntigravityLlmState(configFile, env)
  }
  writeSavedConfig(configFile, {
    mode: nextMode,
    ...(hasDirect ? { baseUrl: prev.baseUrl, model: prev.model, apiKey: prev.apiKey } : {}),
    ...(prev?.agyModel ? { agyModel: prev.agyModel } : {}),
  })
  return publicAntigravityLlmState(configFile, env)
}

export function saveAntigravityLlmConfig(configFile, patch = {}, env = process.env) {
  if (!configFile) throw Object.assign(new Error('未指定 Antigravity 模型配置文件路径。'), { status: 500 })
  const prev = readSavedConfig(configFile)
  const envCfg = envLlmConfig(env)
  const baseUrl = validateBaseUrl(patch.baseUrl ?? prev?.baseUrl ?? envCfg.baseUrl ?? DEFAULT_BASE_URL)
  const model = String(patch.model ?? prev?.model ?? envCfg.model ?? DEFAULT_MODEL).trim()
  if (!model) throw Object.assign(new Error('请填写模型名称（例如 deepseek-chat、gpt-4o 或 gemini-2.5-pro）。'), { status: 400 })
  const typedKey = typeof patch.apiKey === 'string' ? patch.apiKey.trim() : ''
  // 已保存的 Key 只属于它保存时的服务商：换了来源必须重新填写，避免把旧 Key 发给另一家
  if (!typedKey && prev?.apiKey && new URL(baseUrl).origin !== new URL(prev.baseUrl || DEFAULT_BASE_URL).origin) {
    throw Object.assign(new Error('接口地址已换成另一家服务商，请重新填写对应的 API Key（旧 Key 不会沿用）。'), { status: 400 })
  }
  const nextKey = typedKey || prev?.apiKey || ''
  if (!nextKey && !envCfg.apiKey) {
    throw Object.assign(new Error('请填写你自己的 API Key，或关闭面板直连、使用 Antigravity 对话协作模式。'), { status: 400 })
  }

  writeSavedConfig(configFile, {
    mode: 'direct',
    baseUrl,
    model,
    apiKey: nextKey,
    ...(prev?.agyModel ? { agyModel: prev.agyModel } : {}),
  })
  return publicAntigravityLlmState(configFile, env)
}

export function clearAntigravityLlmConfig(configFile, env = process.env) {
  if (configFile && existsSync(configFile)) {
    const prev = readSavedConfig(configFile)
    if (prev?.agyModel) {
      writeSavedConfig(configFile, { agyModel: prev.agyModel })
    } else {
      try { unlinkSync(configFile) } catch {}
    }
  }
  return publicAntigravityLlmState(configFile, env)
}

export function createAntigravityHostContext({ configFile, env = process.env, fetchImpl = fetch } = {}) {
  const connection = { requestRejection: () => undefined }
  const currentCtx = () => {
    const state = resolveAntigravityLlmState(configFile, env)
    if (!state.configured) return null
    return createStandaloneCtx({
      apiKey: state.apiKey,
      baseUrl: state.baseUrl,
      model: state.model,
      fetchImpl,
    })
  }
  return {
    get(name) {
      if (name === 'connection') return connection
      if (name === 'hostLabel') return 'antigravity'
      const active = currentCtx()
      if (!active) return null
      return active.get(name)
    },
  }
}
