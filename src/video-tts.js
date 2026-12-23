// MiniMax t2a_v2 配音适配器、按句 SHA-256 原子缓存、配音前成本预估与真实音长探测。
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { writeFileAtomicReplace } from './fs-json.js'
import { DEFAULT_VIDEO_TTS, readSettings, resolveVideoTtsConfig } from './settings.js'
import { getWorkTotalDurationSec, recomputeWorkTimeline } from './video-timing.js'
import { findFfmpeg } from './xhs-cli-export.js'

const execFileAsync = promisify(execFile)

export const DEFAULT_MINIMAX_TTS_URL = 'https://api.minimaxi.com/v1/t2a_v2'

const FFPROBE_CANDIDATES = [
  '/opt/homebrew/bin/ffprobe',
  '/usr/local/bin/ffprobe',
  '/usr/bin/ffprobe',
]
const EVEN_HEX_RE = /^[0-9a-fA-F]+$/

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function makeAbortError(signal) {
  if (signal?.reason instanceof Error && signal.reason.name === 'AbortError') {
    return signal.reason
  }
  const err = new Error('配音任务已取消')
  err.name = 'AbortError'
  return err
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw makeAbortError(signal)
}

function roundMs(value) {
  const n = Math.round(Number(value) * 1000) / 1000
  return Object.is(n, -0) ? 0 : n
}

function normalizeSpeed(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_VIDEO_TTS.minimaxSpeed
  return Math.round(n * 100) / 100
}

function normalizeTtsConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    provider: String(src.provider ?? DEFAULT_VIDEO_TTS.provider).trim().toLowerCase() || DEFAULT_VIDEO_TTS.provider,
    apiKey: typeof src.apiKey === 'string' ? src.apiKey.trim() : '',
    groupId: typeof src.groupId === 'string' ? src.groupId.trim() : '',
    model: typeof src.model === 'string' && src.model.trim() ? src.model.trim() : DEFAULT_VIDEO_TTS.minimaxModel,
    voiceId: typeof src.voiceId === 'string' ? src.voiceId.trim() : '',
    speed: normalizeSpeed(src.speed ?? DEFAULT_VIDEO_TTS.minimaxSpeed),
    baseUrl: typeof src.baseUrl === 'string' && src.baseUrl.trim() ? src.baseUrl.trim() : DEFAULT_MINIMAX_TTS_URL,
  }
}

async function resolveEffectiveTtsConfig({ ttsConfig = null, root = null, env = process.env } = {}) {
  if (ttsConfig && typeof ttsConfig === 'object') {
    return normalizeTtsConfig(ttsConfig)
  }
  if (root) {
    const settings = await readSettings(root)
    return normalizeTtsConfig(resolveVideoTtsConfig(settings, env))
  }
  return normalizeTtsConfig(resolveVideoTtsConfig({}, env))
}

async function isNonEmptyFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false
  try {
    const info = await stat(filePath)
    return info.isFile() && info.size > 0
  } catch {
    return false
  }
}

async function isExecutable(filePath) {
  if (!filePath) return false
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

export async function findFfprobe(env = process.env) {
  const explicit = String(env?.FFPROBE_PATH || '').trim()
  if (explicit && await isExecutable(explicit)) return explicit

  const ffmpegPath = await findFfmpeg(env)
  if (ffmpegPath) {
    const binName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
    const sibling = join(dirname(ffmpegPath), binName)
    if (await isExecutable(sibling)) return sibling
  }

  for (const candidate of FFPROBE_CANDIDATES) {
    if (await isExecutable(candidate)) return candidate
  }
  return 'ffprobe'
}

export async function probeAudioDurationSec(filePath, { env = process.env, signal } = {}) {
  throwIfAborted(signal)
  const ffprobePath = await findFfprobe(env)
  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ],
    { signal, timeout: 15_000 },
  )
  const parsed = Number.parseFloat(String(stdout ?? '').trim())
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw bad(`ffprobe 无法解析音频时长：${filePath}`, 500)
  }
  return roundMs(parsed)
}

/**
 * 提取单句用于 TTS 合成的朗读文本：优先使用 ttsText（纠音文本），否则回退到字幕 text。
 */
export function getSpokenLineText(line) {
  const tts = typeof line?.ttsText === 'string' ? line.ttsText.trim() : ''
  if (tts) return tts
  return typeof line?.text === 'string' ? line.text.trim() : ''
}

export function ttsCacheFilePath(cacheDir, hash) {
  if (!cacheDir || typeof cacheDir !== 'string') {
    throw bad('缺少有效的 TTS 缓存目录 cacheDir', 400)
  }
  return join(cacheDir, 'tts', `${hash}.mp3`)
}

/**
 * 计算单句 TTS 的确定性 SHA-256 缓存键。
 * 仅依赖发声参数与朗读文本（ttsText），与展示字幕 text 及全局时间轴位置完全解耦。
 */
export function computeTtsLineHash({ provider, model, voiceId, speed, ttsText } = {}) {
  const payload = {
    provider: String(provider ?? DEFAULT_VIDEO_TTS.provider).trim().toLowerCase() || DEFAULT_VIDEO_TTS.provider,
    model: String(model ?? DEFAULT_VIDEO_TTS.minimaxModel).trim() || DEFAULT_VIDEO_TTS.minimaxModel,
    voiceId: String(voiceId ?? '').trim(),
    speed: normalizeSpeed(speed),
    ttsText: String(ttsText ?? '').trim(),
  }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

function buildMiniMaxRequestUrl(baseUrl, groupId) {
  const url = new URL(baseUrl || DEFAULT_MINIMAX_TTS_URL)
  if (groupId) url.searchParams.set('GroupId', groupId)
  return url.toString()
}

function decodeMiniMaxAudioHex(hex) {
  if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !EVEN_HEX_RE.test(hex)) {
    throw bad('MiniMax TTS 返回了非法或空的 hex 音频数据', 502)
  }
  const buf = Buffer.from(hex, 'hex')
  if (buf.length === 0) {
    throw bad('MiniMax TTS 解码后音频字节为空', 502)
  }
  return buf
}

async function synthesizeMiniMaxLine({ ttsText, ttsConfig, fetchImpl, signal }) {
  throwIfAborted(signal)
  if (ttsConfig.provider !== 'minimax') {
    throw bad(`暂不支持的 TTS 提供方：${ttsConfig.provider}`, 400)
  }
  if (!ttsConfig.apiKey) {
    throw bad('缺少 MiniMax TTS API Key，请在设置中配置 videoTts.minimaxKey 或 minimaxKey', 400)
  }
  if (!ttsConfig.voiceId) {
    throw bad('缺少 MiniMax 音色 voice_id，请在设置中配置 videoTts.minimaxVoiceId', 400)
  }

  const url = buildMiniMaxRequestUrl(ttsConfig.baseUrl, ttsConfig.groupId)
  const requestBody = {
    model: ttsConfig.model,
    text: ttsText,
    stream: false,
    voice_setting: {
      voice_id: ttsConfig.voiceId,
      speed: ttsConfig.speed,
      vol: 1.0,
      pitch: 0,
    },
    audio_setting: {
      sample_rate: 32000,
      bitrate: 128000,
      format: 'mp3',
      channel: 1,
    },
  }

  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ttsConfig.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
    signal,
  })

  if (!response?.ok) {
    const errText = typeof response?.text === 'function' ? await response.text().catch(() => '') : ''
    throw bad(
      `MiniMax TTS 请求失败（HTTP ${response?.status ?? 'unknown'}）：${String(errText).slice(0, 300)}`,
      502,
    )
  }

  const payload = await response.json()
  const statusCode = payload?.base_resp?.status_code
  if (typeof statusCode === 'number' && statusCode !== 0) {
    const statusMsg = payload?.base_resp?.status_msg || 'unknown error'
    throw bad(`MiniMax TTS 返回错误（${statusCode}）：${statusMsg}`, 502)
  }

  return decodeMiniMaxAudioHex(payload?.data?.audio)
}

async function lineHasPreservedLockedAudio(scene, line) {
  if (!scene?.locks?.audio) return false
  const hasDuration = Number.isFinite(Number(line?.durationSec)) && Number(line.durationSec) > 0
  if (hasDuration) return true
  return await isNonEmptyFile(line?.audioPath)
}

function collectNonTtsClipSceneIds(work) {
  const clips = Array.isArray(work?.audioClips) ? work.audioClips : []
  const ids = new Set()
  for (const clip of clips) {
    if (clip && clip.source && clip.source !== 'tts' && typeof clip.sceneId === 'string' && clip.sceneId) {
      ids.add(clip.sceneId)
    }
  }
  return ids
}

/**
 * 付费 TTS 合成前成本预估（纯本地哈希与缓存探测，不发任何网络请求）。
 */
export async function estimateTtsCost(work, { cacheDir, ttsConfig = null, root = null, env = process.env } = {}) {
  if (!work || typeof work !== 'object') {
    throw bad('缺少有效的视频作品对象 work', 400)
  }
  const config = await resolveEffectiveTtsConfig({ ttsConfig, root, env })
  const scenes = Array.isArray(work.scenes) ? work.scenes : []
  const nonTtsSceneIds = collectNonTtsClipSceneIds(work)

  let totalLines = 0
  let totalChars = 0
  let cachedLines = 0
  let uncachedLines = 0
  let uncachedChars = 0
  const seenUncachedHashes = new Set()

  for (const scene of scenes) {
    const lines = Array.isArray(scene?.lines) ? scene.lines : []
    const isNonTtsScene = nonTtsSceneIds.has(scene?.id)
    for (const line of lines) {
      const spokenText = getSpokenLineText(line)
      if (!spokenText) continue

      totalLines += 1
      totalChars += spokenText.length

      if (isNonTtsScene || await lineHasPreservedLockedAudio(scene, line)) {
        cachedLines += 1
        continue
      }

      const hash = computeTtsLineHash({
        provider: config.provider,
        model: config.model,
        voiceId: config.voiceId,
        speed: config.speed,
        ttsText: spokenText,
      })

      const inDiskCache = cacheDir ? await isNonEmptyFile(ttsCacheFilePath(cacheDir, hash)) : false
      if (inDiskCache || seenUncachedHashes.has(hash)) {
        cachedLines += 1
      } else {
        seenUncachedHashes.add(hash)
        uncachedLines += 1
        uncachedChars += spokenText.length
      }
    }
  }

  return {
    totalLines,
    totalChars,
    cachedLines,
    uncachedLines,
    uncachedChars,
  }
}

function buildWorkAudioClips(timedWork) {
  const existingClips = Array.isArray(timedWork.audioClips) ? timedWork.audioClips : []
  const sceneIds = new Set(timedWork.scenes.map(scene => scene.id))

  // 保留非 TTS 音频（如真人录音 / 导入音频）
  const preservedClips = existingClips.filter(
    clip => clip && clip.source !== 'tts' && sceneIds.has(clip.sceneId),
  )
  const nonTtsSceneIds = new Set(preservedClips.map(clip => clip.sceneId))
  const existingTtsBySceneId = new Map()
  for (const clip of existingClips) {
    if (clip && clip.source === 'tts' && sceneIds.has(clip.sceneId) && !existingTtsBySceneId.has(clip.sceneId)) {
      existingTtsBySceneId.set(clip.sceneId, clip)
    }
  }

  const clips = [...preservedClips]
  for (const scene of timedWork.scenes) {
    if (nonTtsSceneIds.has(scene.id)) continue
    const lines = Array.isArray(scene.lines) ? scene.lines : []
    const existingLockedTtsClip = scene?.locks?.audio ? existingTtsBySceneId.get(scene.id) ?? null : null
    const existingSegByLineId = new Map(
      Array.isArray(existingLockedTtsClip?.segments)
        ? existingLockedTtsClip.segments.map(seg => [seg.lineId, seg])
        : [],
    )

    const segments = lines
      .filter(line => Boolean(line.audioPath) || Number(line.durationSec) > 0 || existingSegByLineId.has(line.id))
      .map(line => {
        const prevSeg = existingSegByLineId.get(line.id)
        return {
          ...(prevSeg ? structuredClone(prevSeg) : {}),
          lineId: line.id,
          start: line.startLocalSec,
          end: line.endLocalSec,
          audioHash: line.audioHash ?? prevSeg?.audioHash ?? null,
          audioPath: line.audioPath ?? prevSeg?.audioPath ?? null,
          stale: Boolean(prevSeg?.stale),
        }
      })
    if (segments.length === 0) continue

    const clipDuration = roundMs(
      segments.reduce((sum, seg) => sum + Math.max(0, Number(seg.end) - Number(seg.start)), 0),
    )
    clips.push({
      ...(existingLockedTtsClip ? structuredClone(existingLockedTtsClip) : {}),
      id: existingLockedTtsClip?.id || `clip_tts_${scene.id}`,
      sceneId: scene.id,
      source: 'tts',
      assetId: existingLockedTtsClip?.assetId ?? null,
      durationSec: clipDuration,
      pinned: Boolean(existingLockedTtsClip?.pinned),
      segments,
    })
  }

  return clips
}

/**
 * 为整部视频作品执行按句 SHA-256 缓存的 MiniMax TTS 合成、精确音长探测与时间轴重算。
 */
export async function synthesizeWorkAudio(
  work,
  {
    cacheDir,
    ttsConfig = null,
    root = null,
    env = process.env,
    fetchImpl = globalThis.fetch,
    probeDurationImpl = null,
    force = false,
    signal,
  } = {},
) {
  throwIfAborted(signal)
  if (!work || typeof work !== 'object' || !Array.isArray(work.scenes)) {
    throw bad('缺少有效的视频作品对象 work', 400)
  }
  if (!cacheDir || typeof cacheDir !== 'string') {
    throw bad('缺少有效的 TTS 缓存目录 cacheDir', 400)
  }
  if (typeof fetchImpl !== 'function') {
    throw bad('缺少可用的 fetch 实现', 500)
  }

  const config = await resolveEffectiveTtsConfig({ ttsConfig, root, env })
  const nextWork = structuredClone(work)
  const nonTtsSceneIds = collectNonTtsClipSceneIds(nextWork)
  const probeDuration = async (filePath, meta) => {
    const raw = probeDurationImpl
      ? await probeDurationImpl(filePath, meta)
      : await probeAudioDurationSec(filePath, { env, signal })
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw bad(`探测到无效音频时长：${raw}`, 500)
    }
    return roundMs(parsed)
  }

  let cacheHits = 0
  let synthesized = 0

  for (const scene of nextWork.scenes) {
    throwIfAborted(signal)
    // 已绑定真人录音 / 导入音频的镜头跳过 AI TTS 合成，保持 lines 与 audioClips 一致
    if (nonTtsSceneIds.has(scene.id)) continue
    const lines = Array.isArray(scene.lines) ? scene.lines : []
    for (const line of lines) {
      throwIfAborted(signal)

      // 绝不隐式突破 locks.audio：force 仅用于绕过未锁定镜头的磁盘 TTS 缓存
      if (await lineHasPreservedLockedAudio(scene, line)) {
        if (!(Number(line.durationSec) > 0) && line.audioPath && await isNonEmptyFile(line.audioPath)) {
          line.durationSec = await probeDuration(line.audioPath, { line, scene, hash: line.audioHash })
        }
        continue
      }

      const spokenText = getSpokenLineText(line)
      if (!spokenText) {
        line.audioHash = null
        line.audioPath = null
        line.durationSec = 0
        continue
      }

      const hash = computeTtsLineHash({
        provider: config.provider,
        model: config.model,
        voiceId: config.voiceId,
        speed: config.speed,
        ttsText: spokenText,
      })
      const cachePath = ttsCacheFilePath(cacheDir, hash)

      const hit = !force && await isNonEmptyFile(cachePath)
      if (hit) {
        cacheHits += 1
      } else {
        const audioBuffer = await synthesizeMiniMaxLine({
          ttsText: spokenText,
          ttsConfig: config,
          fetchImpl,
          signal,
        })
        await writeFileAtomicReplace(cachePath, audioBuffer, { mode: 0o600 })
        synthesized += 1
      }

      const durationSec = await probeDuration(cachePath, { line, scene, hash })
      line.audioHash = hash
      line.audioPath = cachePath
      line.durationSec = durationSec
    }
  }

  const timedWork = recomputeWorkTimeline(nextWork)
  const audioClips = buildWorkAudioClips(timedWork)
  timedWork.audioClips = audioClips
  const totalDurationSec = getWorkTotalDurationSec(timedWork)

  return {
    work: timedWork,
    audioClips,
    stats: {
      cacheHits,
      synthesized,
      totalDurationSec,
    },
  }
}
