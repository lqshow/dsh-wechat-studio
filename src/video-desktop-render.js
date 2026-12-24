// Phase 1A 桌面端单镜缓存 CDP + FFmpeg 生产渲染器：
// - 启动即校验 Node >=22.4 与内置 WebSocket（assertDesktopRenderRuntime）
// - 严格通过 VideoWorkStore#resolveAssetPath 解析作品固化素材，绝不读取外部 Markdown 路径
// - 单镜无字幕干净画面按 computeSceneCleanKey 原子缓存至 <cacheDir>/scenes/<cleanKey>.mp4
// - 每次导出都全新重建全局输出：拼接 video_clean.mp4、全新渲染并叠加当前字幕层、按精确时间戳混音输出 video.mp4
// - 全程监控浏览器与 FFmpeg 进程树峰值 RSS，并在 AbortSignal 中止或异常时彻底清理进程树与临时目录
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { computeSceneCleanKey } from './video-cache-key.js'
import { assertDesktopRenderRuntime, createRssMonitor, killProcessTree } from './video-process.js'
import { renderFoleyBedWav } from './video-sfx.js'
import { VIDEO_STAGE_RENDERER_VERSION } from './video-stage-canvas.js'
import {
  DEFAULT_VIDEO_ASPECT_RATIO,
  DEFAULT_VIDEO_STYLE_PACK_ID,
  getVideoDimensions,
  getVideoSafeZone,
  getVideoStylePack,
} from './video-style-packs.js'
import { recomputeWorkTimeline } from './video-timing.js'
import { findFfmpeg, findHeadlessBrowser } from './xhs-cli-export.js'

const execFileAsync = promisify(execFile)
const SRC_DIR = dirname(fileURLToPath(import.meta.url))

const STAGE_FILES = Object.freeze({
  'video-stage-shell.html': join(SRC_DIR, 'video-stage-shell.html'),
  'video-stage-boot.mjs': join(SRC_DIR, 'video-stage-boot.mjs'),
  'video-stage-canvas.js': join(SRC_DIR, 'video-stage-canvas.js'),
  'video-stage-code2video.js': join(SRC_DIR, 'video-stage-code2video.js'),
  'video-style-packs.js': join(SRC_DIR, 'video-style-packs.js'),
})

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
})

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus'])
const AUDIO_SAMPLE_RATE = 48000
const DEFAULT_FPS = 24

function delay(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

function roundTo(value, digits = 3) {
  const factor = 10 ** digits
  const rounded = Math.round(Number(value) * factor) / factor
  return Object.is(rounded, -0) ? 0 : rounded
}

function formatExportTimestamp(date = new Date()) {
  const pad2 = n => String(n).padStart(2, '0')
  const pad3 = n => String(n).padStart(3, '0')
  return [
    date.getFullYear(),
    pad2(date.getMonth() + 1),
    pad2(date.getDate()),
    '-',
    pad2(date.getHours()),
    pad2(date.getMinutes()),
    pad2(date.getSeconds()),
    '-',
    pad3(date.getMilliseconds()),
  ].join('')
}

function createAbortError(message = 'Desktop video render aborted', metadata = {}) {
  const err = new Error(message)
  err.name = 'AbortError'
  err.killedPids = metadata.killedPids ?? []
  err.tempDir = metadata.tempDir ?? null
  return err
}

function isAbortError(err) {
  return err?.name === 'AbortError'
}

async function fileExistsNonEmpty(filePath) {
  if (!filePath || typeof filePath !== 'string') return false
  try {
    const info = await stat(filePath)
    return info.isFile() && info.size > 0
  } catch {
    return false
  }
}

async function removeDirWithRetry(dirPath) {
  if (!dirPath) return
  for (let i = 0; i < 6; i += 1) {
    try {
      await rm(dirPath, { recursive: true, force: true })
      return
    } catch {
      await delay(150)
    }
  }
}

async function atomicMoveFile(srcPath, destPath) {
  await mkdir(dirname(destPath), { recursive: true })
  try {
    await rename(srcPath, destPath)
    return
  } catch (err) {
    if (err?.code !== 'EXDEV') throw err
  }
  const stagedDest = join(
    dirname(destPath),
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`,
  )
  try {
    await copyFile(srcPath, stagedDest)
    await rename(stagedDest, destPath)
  } finally {
    await rm(stagedDest, { force: true }).catch(() => {})
    await rm(srcPath, { force: true }).catch(() => {})
  }
}

async function collectDescendantPids(rootPid) {
  if (!Number.isInteger(rootPid) || rootPid <= 0) return []
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid='], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 5000,
    })
    const childrenByPpid = new Map()
    const knownPids = new Set()
    for (const line of String(stdout || '').split(/\r?\n/)) {
      const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
      if (!match) continue
      const pid = Number(match[1])
      const ppid = Number(match[2])
      if (!Number.isInteger(pid) || pid <= 0) continue
      knownPids.add(pid)
      let children = childrenByPpid.get(ppid)
      if (!children) {
        children = []
        childrenByPpid.set(ppid, children)
      }
      children.push(pid)
    }
    const visited = new Set()
    if (!knownPids.has(rootPid)) return []
    const stack = [rootPid]
    visited.add(rootPid)
    while (stack.length > 0) {
      const current = stack.pop()
      const children = childrenByPpid.get(current)
      if (!children) continue
      for (const childPid of children) {
        if (!visited.has(childPid) && knownPids.has(childPid)) {
          visited.add(childPid)
          stack.push(childPid)
        }
      }
    }
    visited.delete(process.pid)
    return [...visited]
  } catch {
    return []
  }
}

async function killProcessTreeTracked(child, spawnState, killedPidSet) {
  if (!child || spawnState?.error || !Number.isInteger(child.pid) || child.pid <= 0) return
  const pidsBefore = await collectDescendantPids(child.pid)
  if (child.pid !== process.pid && (pidsBefore.length > 0 || (child.exitCode === null && child.signalCode === null))) {
    killedPidSet.add(child.pid)
  }
  for (const pid of pidsBefore) {
    killedPidSet.add(pid)
  }
  await killProcessTree(child, spawnState).catch(() => {})
}

function escapeConcatFilePath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/'/g, "'\\''")
}

function addAssetIdsFromContainer(container, targetSet) {
  if (!container || typeof container !== 'object') return
  for (const key of ['mediaRef', 'assetId']) {
    const val = container[key]
    if (typeof val === 'string' && val.trim().length > 0) {
      targetSet.add(val.trim())
    }
  }
  if (Array.isArray(container.assetIds)) {
    for (const id of container.assetIds) {
      if (typeof id === 'string' && id.trim().length > 0) {
        targetSet.add(id.trim())
      }
    }
  }
}

/**
 * 收集单个镜头引用的全部素材 ID（含 props.mediaRef / assetId / assetIds 及关联 facts[].assetIds）。
 */
export function collectSceneAssetIds(scene, factsById = new Map()) {
  const ids = new Set()
  if (!scene || typeof scene !== 'object') return []
  addAssetIdsFromContainer(scene, ids)
  addAssetIdsFromContainer(scene.props, ids)
  addAssetIdsFromContainer(scene.visualProps, ids)

  if (Array.isArray(scene.factIds)) {
    for (const factId of scene.factIds) {
      const fact = factsById.get(factId)
      if (!fact || !Array.isArray(fact.assetIds)) continue
      for (const assetId of fact.assetIds) {
        if (typeof assetId === 'string' && assetId.trim().length > 0) {
          ids.add(assetId.trim())
        }
      }
    }
  }
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

function isAudioAsset(entry, absPath) {
  if (entry?.kind === 'audio') return true
  return AUDIO_EXTENSIONS.has(extname(absPath || '').toLowerCase())
}

async function resolveWorkAssets(work, targetScenes, store, { includeAllFacts = true } = {}) {
  const factsById = new Map()
  if (Array.isArray(work.facts)) {
    for (const fact of work.facts) {
      if (fact && typeof fact.id === 'string' && fact.id) {
        factsById.set(fact.id, fact)
      }
    }
  }

  const allReferencedIds = new Set()
  const sceneAssetIdsMap = new Map()

  for (const scene of targetScenes) {
    const ids = collectSceneAssetIds(scene, factsById)
    sceneAssetIdsMap.set(scene.id, ids)
    for (const id of ids) allReferencedIds.add(id)
  }

  if (includeAllFacts && Array.isArray(work.facts)) {
    for (const fact of work.facts) {
      if (!Array.isArray(fact?.assetIds)) continue
      for (const assetId of fact.assetIds) {
        if (typeof assetId === 'string' && assetId.trim().length > 0) {
          allReferencedIds.add(assetId.trim())
        }
      }
    }
  }

  const assetRecords = new Map()
  for (const assetId of [...allReferencedIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const { absPath, entry } = await store.resolveAssetPath(work.workId, assetId)
    const bytes = await readFile(absPath)
    const contentSha256 = createHash('sha256').update(bytes).digest('hex')
    assetRecords.set(assetId, {
      assetId,
      absPath,
      entry,
      contentSha256,
      isImage: !isAudioAsset(entry, absPath),
    })
  }

  const sceneReferencedHashes = new Map()
  for (const scene of targetScenes) {
    const ids = sceneAssetIdsMap.get(scene.id) ?? []
    const pairs = ids.map(id => [id, assetRecords.get(id)?.contentSha256 ?? null])
    const hash = createHash('sha256').update(JSON.stringify(pairs)).digest('hex')
    sceneReferencedHashes.set(scene.id, hash)
  }

  return {
    assetRecords,
    sceneReferencedHashes,
  }
}

function getSceneFrameCount(scene, fps) {
  const rawDuration = Number(scene?.localDuration)
  const safeDuration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0
  const lastLineEnd = Array.isArray(scene?.lines) && scene.lines.length > 0
    ? Math.max(0, ...scene.lines.map(line => (Number.isFinite(Number(line?.endLocalSec)) ? Number(line.endLocalSec) : 0)))
    : 0
  return Math.max(1, Math.round(safeDuration * fps), Math.ceil(lastLineEnd * fps - 1e-6))
}

/**
 * 规划全片（或单镜）的全局字幕叠加时间窗。每条记录对应一次全新的透明字幕 PNG 渲染。
 */
export function planSubtitleOverlays(plannedScenes) {
  const overlays = []
  for (const item of plannedScenes) {
    const { scene, globalStartSec, videoDurationSec } = item
    if (scene?.templateId === 'broll-sizzle') continue
    const sceneEndGlobal = roundTo(globalStartSec + videoDurationSec, 6)

    if (Array.isArray(scene?.lines) && scene.lines.length > 0) {
      const validLines = scene.lines.filter(line => typeof line?.text === 'string' && line.text.trim().length > 0)
      if (validLines.length === 0) continue

      const hasTiming = validLines.some(line => (
        (Number.isFinite(Number(line.endLocalSec)) && Number(line.endLocalSec) > Number(line.startLocalSec || 0))
        || (Number.isFinite(Number(line.durationSec)) && Number(line.durationSec) > 0)
      ))

      if (hasTiming) {
        let cursor = 0
        for (const line of validLines) {
          const rawStart = Number(line.startLocalSec)
          const rawEnd = Number(line.endLocalSec)
          const dur = Number.isFinite(Number(line.durationSec)) ? Math.max(0, Number(line.durationSec)) : 0
          const startLocal = Number.isFinite(rawStart) && rawEnd > rawStart
            ? rawStart
            : cursor + (Number.isFinite(Number(line.pauseBeforeSec)) ? Math.max(0, Number(line.pauseBeforeSec)) : 0)
          const endLocal = Number.isFinite(rawEnd) && rawEnd > startLocal ? rawEnd : startLocal + dur
          cursor = endLocal
          if (endLocal <= startLocal) continue

          const globalStart = roundTo(globalStartSec + startLocal, 6)
          const globalEnd = roundTo(Math.min(sceneEndGlobal, globalStartSec + endLocal), 6)
          if (globalEnd <= globalStart) continue

          overlays.push({
            sceneId: scene.id,
            lineId: line.id || null,
            sampleLocalT: roundTo((startLocal + endLocal) / 2, 6),
            globalStart,
            globalEnd,
            text: line.text.trim(),
          })
        }
        continue
      }

      // 草稿无定时模式：与 video-stage-canvas.js 保持一致的字符比例切分
      const totalChars = validLines.reduce((sum, l) => sum + Math.max(1, l.text.trim().length), 0)
      let cursor = 0
      for (let i = 0; i < validLines.length; i += 1) {
        const line = validLines[i]
        const span = videoDurationSec * (Math.max(1, line.text.trim().length) / totalChars)
        const startLocal = cursor
        const endLocal = i === validLines.length - 1 ? videoDurationSec : cursor + span
        cursor = endLocal
        if (endLocal <= startLocal) continue

        overlays.push({
          sceneId: scene.id,
          lineId: line.id || null,
          sampleLocalT: roundTo((startLocal + endLocal) / 2, 6),
          globalStart: roundTo(globalStartSec + startLocal, 6),
          globalEnd: roundTo(Math.min(sceneEndGlobal, globalStartSec + endLocal), 6),
          text: line.text.trim(),
        })
      }
      continue
    }

    if (typeof scene?.subtitle === 'string' && scene.subtitle.trim()) {
      overlays.push({
        sceneId: scene.id,
        lineId: null,
        sampleLocalT: 0,
        globalStart: globalStartSec,
        globalEnd: sceneEndGlobal,
        text: scene.subtitle.trim(),
      })
    }
  }

  return overlays
}

async function resolveAudioFilePath(rawPath, store, workId) {
  const cleaned = String(rawPath ?? '').trim()
  if (!cleaned) {
    throw new Error('音频路径不能为空')
  }
  let targetPath
  if (isAbsolute(cleaned)) {
    targetPath = resolve(cleaned)
  } else {
    const workRoot = resolve(store.workDir(workId))
    targetPath = resolve(workRoot, cleaned)
    if (targetPath !== workRoot && !targetPath.startsWith(`${workRoot}${sep}`)) {
      throw new Error(`非法相对音频路径（越界）：${cleaned}`)
    }
  }
  if (!await fileExistsNonEmpty(targetPath)) {
    throw new Error(`音频文件不存在或为空：${targetPath}`)
  }
  return targetPath
}

/**
 * 解析全片音频片段及其在全局视频时间轴上的精确放置时间（秒）。
 * 优先级：非 TTS audioClips（真人录音/导入音频）> 镜头每句 line.audioPath > TTS audioClips 回退。
 * 每个镜头的音频原点严格锚定到拼接后视频帧边界 globalStartSec，杜绝跨镜累计漂移。
 */
export async function planAudioPlacements(plannedScenes, work, store) {
  const placements = []
  const nonTtsClipBySceneId = new Map()
  const ttsClipBySceneId = new Map()
  if (Array.isArray(work.audioClips)) {
    for (const clip of work.audioClips) {
      if (!clip || typeof clip.sceneId !== 'string' || !clip.sceneId) continue
      const isNonTts = Boolean(clip.source && clip.source !== 'tts')
      if (isNonTts) {
        if (!nonTtsClipBySceneId.has(clip.sceneId)) {
          nonTtsClipBySceneId.set(clip.sceneId, clip)
        }
      } else if (!ttsClipBySceneId.has(clip.sceneId)) {
        ttsClipBySceneId.set(clip.sceneId, clip)
      }
    }
  }

  async function appendClipPlacements(sceneClip, sceneId, globalStartSec) {
    if (!sceneClip) return false
    let added = false
    if (typeof sceneClip.assetId === 'string' && sceneClip.assetId.trim()) {
      const { absPath } = await store.resolveAssetPath(work.workId, sceneClip.assetId.trim())
      placements.push({
        sceneId,
        lineId: null,
        audioPath: absPath,
        globalStartSec,
      })
      added = true
    } else if (typeof sceneClip.audioPath === 'string' && sceneClip.audioPath.trim()) {
      const audioPath = await resolveAudioFilePath(sceneClip.audioPath, store, work.workId)
      placements.push({
        sceneId,
        lineId: null,
        audioPath,
        globalStartSec,
      })
      added = true
    } else if (Array.isArray(sceneClip.segments)) {
      for (const seg of sceneClip.segments) {
        if (!seg?.audioPath) continue
        const audioPath = await resolveAudioFilePath(seg.audioPath, store, work.workId)
        const startLocal = Number.isFinite(Number(seg.start)) ? Math.max(0, Number(seg.start)) : 0
        placements.push({
          sceneId,
          lineId: seg.lineId || null,
          audioPath,
          globalStartSec: roundTo(globalStartSec + startLocal, 6),
        })
        added = true
      }
    }
    return added
  }

  for (const item of plannedScenes) {
    const { scene, globalStartSec } = item

    // 1. 非 TTS 音频（真人录音/外部导入）严格优先于可能残留的旧 line.audioPath
    const nonTtsClip = nonTtsClipBySceneId.get(scene.id)
    if (nonTtsClip) {
      await appendClipPlacements(nonTtsClip, scene.id, globalStartSec)
      continue
    }

    // 2. 逐句 TTS 音频路径
    const lines = Array.isArray(scene?.lines) ? scene.lines : []
    let addedForScene = false

    for (const line of lines) {
      if (!line?.audioPath) continue
      const audioPath = await resolveAudioFilePath(line.audioPath, store, work.workId)
      const startLocal = Number.isFinite(Number(line.startLocalSec)) ? Math.max(0, Number(line.startLocalSec)) : 0
      placements.push({
        sceneId: scene.id,
        lineId: line.id || null,
        audioPath,
        globalStartSec: roundTo(globalStartSec + startLocal, 6),
      })
      addedForScene = true
    }

    if (addedForScene) continue

    // 3. 回退到 TTS audioClips 片段记录
    const ttsClip = ttsClipBySceneId.get(scene.id)
    if (ttsClip) {
      await appendClipPlacements(ttsClip, scene.id, globalStartSec)
    }
  }

  return placements
}

function startStageServer(assetRecords) {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer(async (req, res) => {
      try {
        const rawUrl = new URL(req.url || '/', 'http://127.0.0.1')
        const pathname = decodeURIComponent(rawUrl.pathname)
        if (pathname === '/favicon.ico') {
          res.writeHead(204)
          res.end()
          return
        }

        let filePath = null
        if (pathname === '/' || pathname === '/video-stage-shell.html') {
          filePath = STAGE_FILES['video-stage-shell.html']
        } else if (pathname.startsWith('/__work_assets__/')) {
          const assetId = pathname.slice('/__work_assets__/'.length)
          const record = assetRecords.get(assetId)
          if (record && record.isImage) {
            filePath = record.absPath
          }
        } else {
          const key = pathname.replace(/^\/+/, '')
          if (Object.hasOwn(STAGE_FILES, key)) {
            filePath = STAGE_FILES[key]
          }
        }

        if (!filePath) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Not found')
          return
        }

        const content = await readFile(filePath)
        const mimeType = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream'
        res.writeHead(200, {
          'Content-Type': mimeType,
          'Cache-Control': 'no-store',
        })
        res.end(content)
      } catch (err) {
        if (err?.code === 'ENOENT' || err?.code === 'EISDIR') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Not found')
          return
        }
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(err?.message || 'Internal server error')
      }
    })
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolvePromise({
        server,
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      })
    })
  })
}

async function closeServer(server) {
  if (!server) return
  server.closeAllConnections?.()
  await new Promise(resolvePromise => {
    server.close(() => resolvePromise())
  })
}

async function fetchJson(url, timeoutMs = 2000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function waitForDevToolsPort(child, profileDir, stderrRef, spawnState, signal, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw createAbortError()
    if (spawnState.error) {
      throw new Error(`Browser failed to start: ${spawnState.error.message || String(spawnState.error)}`)
    }
    const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderrRef.text)
    if (match) return Number(match[1])
    try {
      const content = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')
      const port = Number(content.split(/\r?\n/)[0]?.trim())
      if (Number.isInteger(port) && port > 0) return port
    } catch {
      // DevToolsActivePort not written yet
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Browser exited early (${child.exitCode ?? child.signalCode}): ${stderrRef.text.trim()}`)
    }
    await delay(100)
  }
  throw new Error(`Timed out waiting for DevTools port after ${timeoutMs}ms`)
}

async function waitForPageTarget(port, targetUrlPrefix, child, spawnState, signal, timeoutMs = 10000) {
  const listUrl = `http://127.0.0.1:${port}/json/list`
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw createAbortError()
    if (spawnState.error) throw spawnState.error
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Browser exited while waiting for target (${child.exitCode ?? child.signalCode})`)
    }
    const targets = await fetchJson(listUrl, 2000)
    if (Array.isArray(targets)) {
      const target = targets.find(
        item => item?.type === 'page'
          && typeof item?.url === 'string'
          && item.url.startsWith(targetUrlPrefix)
          && item.webSocketDebuggerUrl,
      )
      if (target) return target
    }
    await delay(100)
  }
  throw new Error(`Timed out waiting for page target matching ${targetUrlPrefix}`)
}

async function connectCdp(wsUrl, timeoutMs = 10000) {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Global WebSocket API is unavailable in this Node.js runtime')
  }
  const ws = new globalThis.WebSocket(wsUrl)
  const pending = new Map()
  let nextId = 1
  let closed = false

  await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new Error(`Timed out connecting to CDP WebSocket after ${timeoutMs}ms`))
    }, timeoutMs)
    ws.addEventListener('open', () => {
      clearTimeout(timer)
      resolvePromise()
    }, { once: true })
    ws.addEventListener('error', (err) => {
      clearTimeout(timer)
      rejectPromise(new Error(err?.message || 'CDP WebSocket connection failed'))
    }, { once: true })
  })

  function rejectAll(err) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(err)
    }
    pending.clear()
  }

  ws.addEventListener('message', (event) => {
    let msg
    try {
      msg = JSON.parse(String(event.data))
    } catch {
      return
    }
    if (!msg.id || !pending.has(msg.id)) return
    const entry = pending.get(msg.id)
    pending.delete(msg.id)
    clearTimeout(entry.timer)
    if (msg.error) {
      entry.reject(new Error(msg.error.message || 'CDP command error'))
      return
    }
    entry.resolve(msg.result)
  })

  ws.addEventListener('close', () => {
    closed = true
    rejectAll(new Error('CDP WebSocket closed'))
  })

  ws.addEventListener('error', (err) => {
    rejectAll(new Error(err?.message || 'CDP WebSocket error'))
  })

  function send(method, params = {}, cmdTimeoutMs = 30000) {
    if (closed) return Promise.reject(new Error('CDP WebSocket is closed'))
    const id = nextId++
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        rejectPromise(new Error(`CDP ${method} timed out after ${cmdTimeoutMs}ms`))
      }, cmdTimeoutMs)
      pending.set(id, { resolve: resolvePromise, reject: rejectPromise, timer })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async function evaluate(expression, cmdTimeoutMs = 30000) {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, cmdTimeoutMs)
    if (result?.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description
        || result.exceptionDetails.text
        || 'JavaScript evaluation error'
      throw new Error(detail)
    }
    return result?.result?.value
  }

  function close() {
    if (closed) return
    closed = true
    rejectAll(new Error('CDP WebSocket closed by renderer'))
    try {
      ws.close()
    } catch {
      // Ignore close errors
    }
  }

  return { send, evaluate, close }
}

function decodePngDataUrl(dataUrl) {
  const prefix = 'data:image/png;base64,'
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) {
    throw new Error(`Expected PNG data URL, got: ${String(dataUrl).slice(0, 64)}`)
  }
  return Buffer.from(dataUrl.slice(prefix.length), 'base64')
}

async function writeWithBackpressure(stream, buffer, signal) {
  if (signal?.aborted) throw createAbortError()
  if (stream.write(buffer)) return
  await new Promise((resolvePromise, rejectPromise) => {
    const onDrain = () => {
      cleanup()
      resolvePromise()
    }
    const onError = (err) => {
      cleanup()
      rejectPromise(err)
    }
    const onClose = () => {
      cleanup()
      rejectPromise(new Error('FFmpeg stdin closed unexpectedly'))
    }
    const onAbort = () => {
      cleanup()
      rejectPromise(createAbortError())
    }
    const cleanup = () => {
      stream.off('drain', onDrain)
      stream.off('error', onError)
      stream.off('close', onClose)
      signal?.removeEventListener('abort', onAbort)
    }
    stream.once('drain', onDrain)
    stream.once('error', onError)
    stream.once('close', onClose)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function waitForChildClose(child, spawnState, stderrRef, label) {
  if (spawnState.error) {
    throw new Error(`${label} failed to start: ${spawnState.error.message || String(spawnState.error)}`)
  }
  if (child.exitCode === null && child.signalCode === null) {
    await new Promise((resolvePromise) => {
      const cleanup = () => {
        child.off('close', onClose)
        child.off('error', onError)
      }
      const onClose = () => {
        cleanup()
        resolvePromise()
      }
      const onError = (err) => {
        if (!spawnState.error) spawnState.error = err
        cleanup()
        resolvePromise()
      }
      child.once('close', onClose)
      child.once('error', onError)
    })
  }
  if (spawnState.error) {
    throw new Error(`${label} failed: ${spawnState.error.message || String(spawnState.error)}`)
  }
  if (child.exitCode !== 0) {
    const detail = stderrRef.text.trim()
    throw new Error(`${label} exited with code ${child.exitCode ?? child.signalCode}${detail ? `: ${detail}` : ''}`)
  }
}

async function runFfmpegCommand(ffmpegPath, args, {
  label = 'FFmpeg',
  activeChildren,
  activePids,
  killedPids,
  signal,
} = {}) {
  if (signal?.aborted) throw createAbortError()
  const spawnState = { error: null }
  const stderrRef = { text: '' }
  const child = spawn(ffmpegPath, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: process.platform !== 'win32',
  })
  const entry = { child, spawnState }
  activeChildren?.add(entry)
  if (Number.isInteger(child.pid) && child.pid > 0) activePids?.add(child.pid)

  child.on('error', (err) => {
    spawnState.error = err
    activeChildren?.delete(entry)
    if (child.pid) activePids?.delete(child.pid)
  })
  child.stderr.on('data', (chunk) => {
    stderrRef.text = (stderrRef.text + chunk.toString('utf8')).slice(-8192)
  })
  child.once('close', () => {
    activeChildren?.delete(entry)
    if (child.pid) activePids?.delete(child.pid)
  })

  try {
    await waitForChildClose(child, spawnState, stderrRef, label)
  } catch (err) {
    if (signal?.aborted) {
      await killProcessTreeTracked(child, spawnState, killedPids)
      throw createAbortError()
    }
    throw err
  }
}

async function buildGlobalAudioWav({
  ffmpegPath,
  placements,
  totalDurationSec,
  outWavPath,
  tempDir,
  ffCtx,
  applyLimiter = false,
}) {
  const safeDuration = Math.max(0.05, roundTo(totalDurationSec, 6))
  const validPlacements = placements.filter(p => p.globalStartSec < safeDuration - 1e-4)

  if (validPlacements.length === 0) {
    await runFfmpegCommand(
      ffmpegPath,
      [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'lavfi',
        '-i', `anullsrc=channel_layout=stereo:sample_rate=${AUDIO_SAMPLE_RATE}`,
        '-t', String(safeDuration),
        '-acodec', 'pcm_s16le',
        '-ar', String(AUDIO_SAMPLE_RATE),
        '-ac', '2',
        outWavPath,
      ],
      { ...ffCtx, label: 'FFmpeg silent global audio' },
    )
    return
  }

  const inputArgs = [
    '-f', 'lavfi',
    '-i', `anullsrc=channel_layout=stereo:sample_rate=${AUDIO_SAMPLE_RATE}`,
  ]
  const filterLines = [
    `[0:a]atrim=duration=${safeDuration},asetpts=PTS-STARTPTS[base]`,
  ]
  const mixInputs = ['[base]']

  for (let i = 0; i < validPlacements.length; i += 1) {
    const p = validPlacements[i]
    inputArgs.push('-i', p.audioPath)
    const inputIdx = i + 1
    const maxDur = Math.max(0.01, roundTo(safeDuration - p.globalStartSec, 6))
    const delaySamples = Math.max(0, Math.round(p.globalStartSec * AUDIO_SAMPLE_RATE))
    const chain = [
      `[${inputIdx}:a]aresample=${AUDIO_SAMPLE_RATE}`,
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
      `atrim=0:${maxDur}`,
      'asetpts=PTS-STARTPTS',
    ]
    if (delaySamples > 0) {
      chain.push(`adelay=${delaySamples}S|${delaySamples}S`)
    }
    filterLines.push(`${chain.join(',')}[a${inputIdx}]`)
    mixInputs.push(`[a${inputIdx}]`)
  }

  const limiterClause = applyLimiter && validPlacements.length > 1
    ? ',alimiter=limit=0.89:attack=5:release=60:level=false'
    : ''
  filterLines.push(
    `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,atrim=0:${safeDuration},asetpts=PTS-STARTPTS${limiterClause}[aout]`,
  )

  const filterScriptPath = join(tempDir, 'audio-filter.txt')
  await writeFile(filterScriptPath, `${filterLines.join(';\n')}\n`, 'utf8')

  await runFfmpegCommand(
    ffmpegPath,
    [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      ...inputArgs,
      '-filter_complex_script', filterScriptPath,
      '-map', '[aout]',
      '-acodec', 'pcm_s16le',
      '-ar', String(AUDIO_SAMPLE_RATE),
      '-ac', '2',
      outWavPath,
    ],
    { ...ffCtx, label: 'FFmpeg global audio assembly' },
  )
}

/**
 * 构建注入浏览器舞台的干净作品载荷：显式清除外部传入的 work.assets，
 * 确保舞台只使用经 store.resolveAssetPath 校验后的 loopback 资产 URL。
 */
export function buildStageWorkPayload(timedWork, { width, height, fps, aspectRatio, stylePackId } = {}) {
  return {
    ...timedWork,
    assets: undefined,
    width,
    height,
    fps,
    aspectRatio,
    stylePackId,
  }
}

function computeSubtitleBandRect(width, height, aspectRatio) {
  const safeZone = getVideoSafeZone(aspectRatio)
  const unit = Math.min(width, height) / 1080
  const safeBottomY = Math.floor(height * (1 - safeZone.bottom))
  const bandY = Math.max(0, safeBottomY - Math.ceil(240 * unit))
  const bandBottom = Math.min(height, safeBottomY + Math.ceil(16 * unit))
  return {
    x: 0,
    y: bandY,
    w: width,
    h: Math.max(2, bandBottom - bandY),
  }
}

/**
 * 构建 O(1) 单轨 FFmpeg ffconcat 字幕流清单（含空白透明帧填补静默间隙），
 * 无论 6 句还是 60 句，FFmpeg 仅实例化 1 个 overlay 滤镜节点，内存恒定 O(1)。
 */
export function buildSubtitleConcatManifest(renderedSubtitles, blankPngPath, totalDurationSec) {
  const safeTotal = Math.max(0.05, roundTo(totalDurationSec, 6))
  const sorted = [...renderedSubtitles].sort((a, b) => a.globalStart - b.globalStart)
  const segments = []
  let cursor = 0

  for (const sub of sorted) {
    const segStart = roundTo(Math.max(cursor, Number(sub.globalStart) || 0), 6)
    const segEnd = roundTo(Math.min(safeTotal, Number(sub.globalEnd) || 0), 6)
    if (segEnd <= segStart + 1e-4) continue

    if (segStart > cursor + 1e-4) {
      segments.push({
        file: blankPngPath,
        duration: roundTo(segStart - cursor, 6),
      })
    }
    segments.push({
      file: sub.pngPath,
      duration: roundTo(segEnd - segStart, 6),
    })
    cursor = segEnd
  }

  if (cursor < safeTotal - 1e-4) {
    segments.push({
      file: blankPngPath,
      duration: roundTo(safeTotal - cursor, 6),
    })
  }

  const lines = ['ffconcat version 1.0']
  for (const seg of segments) {
    lines.push(`file '${escapeConcatFilePath(resolve(seg.file))}'`)
    lines.push(`duration ${seg.duration}`)
  }
  // 末尾追加空白透明帧，确保最后一条 duration 被 concat demuxer 精确遵循且不残留过期字幕
  lines.push(`file '${escapeConcatFilePath(resolve(blankPngPath))}'`)
  return `${lines.join('\n')}\n`
}

/**
 * 桌面端单镜缓存 CDP + FFmpeg 生产渲染入口。
 */
export async function renderVideoWorkDesktop({
  work,
  store,
  outDir = null,
  onlySceneId = null,
  showSubtitles = true,
  showSyncMarker = false,
  enableFoley = true,
  signal = null,
  browserPath = null,
  ffmpegPath = null,
  onProgress = null,
} = {}) {
  assertDesktopRenderRuntime()

  if (signal?.aborted) {
    throw createAbortError('Desktop video render aborted before start', { killedPids: [], tempDir: null })
  }
  if (!work || typeof work !== 'object' || !work.workId) {
    throw new TypeError('work must be a valid VideoWork object with workId')
  }
  if (!Array.isArray(work.scenes) || work.scenes.length === 0) {
    throw new TypeError('work.scenes must be a non-empty array')
  }
  if (
    !store
    || typeof store.resolveAssetPath !== 'function'
    || typeof store.cacheDirFor !== 'function'
    || typeof store.exportsDirFor !== 'function'
  ) {
    throw new TypeError('store must be a valid VideoWorkStore instance')
  }

  const resolvedFfmpeg = ffmpegPath || await findFfmpeg()
  if (!resolvedFfmpeg) {
    throw new Error('No local FFmpeg binary found')
  }

  const timedWork = recomputeWorkTimeline(work)
  const aspectRatio = typeof timedWork.aspectRatio === 'string' && timedWork.aspectRatio.trim()
    ? timedWork.aspectRatio.trim()
    : DEFAULT_VIDEO_ASPECT_RATIO
  const dims = getVideoDimensions(aspectRatio)
  const width = Number.isFinite(Number(timedWork.width)) && Number(timedWork.width) > 0
    ? Math.round(Number(timedWork.width))
    : dims.width
  const height = Number.isFinite(Number(timedWork.height)) && Number(timedWork.height) > 0
    ? Math.round(Number(timedWork.height))
    : dims.height
  const fps = Number.isFinite(Number(timedWork.fps)) && Number(timedWork.fps) > 0
    ? Math.round(Number(timedWork.fps))
    : DEFAULT_FPS
  const stylePackId = timedWork.stylePackId || DEFAULT_VIDEO_STYLE_PACK_ID
  const stylePack = getVideoStylePack(stylePackId)

  let targetScenes = timedWork.scenes
  if (onlySceneId !== null && onlySceneId !== undefined && String(onlySceneId).trim() !== '') {
    const requestedId = String(onlySceneId).trim()
    const matched = timedWork.scenes.find(scene => scene.id === requestedId)
    if (!matched) {
      throw new Error(`Unknown onlySceneId: "${requestedId}"`)
    }
    targetScenes = [matched]
  }

  // 严格通过 VideoWorkStore#resolveAssetPath 解析全部素材，任一缺失立即失败
  const { assetRecords, sceneReferencedHashes } = await resolveWorkAssets(
    timedWork,
    targetScenes,
    store,
    { includeAllFacts: !onlySceneId },
  )

  const resolvedCacheDir = resolve(store.cacheDirFor(timedWork.workId))
  const resolvedOutDir = resolve(outDir || join(store.exportsDirFor(timedWork.workId), formatExportTimestamp()))
  const scenesDir = join(resolvedCacheDir, 'scenes')
  await mkdir(scenesDir, { recursive: true })
  await mkdir(resolvedOutDir, { recursive: true })

  // 调试同步块模式使用独立 rendererVersion 标识，防止污染正式无字幕干净镜头缓存
  const baseRendererVersion = VIDEO_STAGE_RENDERER_VERSION
  const effectiveRendererVersion = showSyncMarker
    ? `${baseRendererVersion}+sync-marker`
    : baseRendererVersion
  const fontFingerprint = timedWork.fontFingerprint || `${process.platform}-storm-retro-v1`

  const cacheHits = []
  const cacheMisses = []
  const sceneKeys = {}
  const sceneMp4Paths = []
  const plannedScenes = []
  let totalFrames = 0

  for (const scene of targetScenes) {
    const frameCount = getSceneFrameCount(scene, fps)
    const globalStartSec = roundTo(totalFrames / fps, 6)
    const videoDurationSec = roundTo(frameCount / fps, 6)
    const usesTitleFallback = (!scene.headline && !scene.props?.headline)
      || (scene.templateId === 'quote-outro' && !scene.props?.authorNote)
    const usesAngleFallback = scene.templateId === 'hook-hero'
      && scene.props?.metric === undefined
      && scene.props?.accentFigure === undefined
    const usesCtaFallback = scene.templateId === 'quote-outro' && !scene.props?.cta

    const cleanKey = computeSceneCleanKey(scene, {
      rendererVersion: effectiveRendererVersion,
      project: timedWork,
      width,
      height,
      fps,
      stylePackId,
      visualStyleTokens: {
        stylePack,
        aspectRatio,
        sceneRole: scene.role || '',
        ...(usesTitleFallback ? { fallbackTitle: timedWork.title || '' } : {}),
        ...(usesAngleFallback ? { fallbackAngle: timedWork.brief?.angle || '' } : {}),
        ...(usesCtaFallback ? { fallbackCta: timedWork.brief?.cta || '' } : {}),
      },
      fontFingerprint,
      referencedAssetsHash: sceneReferencedHashes.get(scene.id),
    })

    const finalSceneMp4 = join(scenesDir, `${cleanKey}.mp4`)
    const isHit = await fileExistsNonEmpty(finalSceneMp4)
    sceneKeys[scene.id] = cleanKey
    sceneMp4Paths.push(finalSceneMp4)
    plannedScenes.push({
      scene,
      cleanKey,
      finalSceneMp4,
      frameCount,
      globalStartSec,
      videoDurationSec,
      isHit,
    })
    totalFrames += frameCount
    if (isHit) cacheHits.push(scene.id)
    else cacheMisses.push(scene.id)
  }

  const totalDurationSec = roundTo(totalFrames / fps, 6)
  const subtitlePlans = showSubtitles ? planSubtitleOverlays(plannedScenes) : []
  const audioPlacements = await planAudioPlacements(plannedScenes, timedWork, store)

  const needsBrowser = cacheMisses.length > 0 || subtitlePlans.length > 0
  let resolvedBrowser = null
  if (needsBrowser) {
    resolvedBrowser = browserPath || await findHeadlessBrowser()
    if (!resolvedBrowser) {
      throw new Error('No local headless Chrome / Chromium / Edge browser found')
    }
  }

  const overallStartMs = performance.now()
  const tempDir = await mkdtemp(join(resolvedCacheDir, '.render-tmp-'))
  const profileDir = join(tempDir, 'chrome-profile')
  await mkdir(profileDir, { recursive: true })

  const killedPidSet = new Set()
  const activeFfmpegChildren = new Set()
  const activeFfmpegPids = new Set()
  let chromeChild = null
  const chromeSpawnState = { error: null }
  const chromeStderr = { text: '' }
  let server = null
  let cdp = null
  let browserRssMonitor = null
  let ffmpegRssMonitor = null
  let abortCleanupPromise = null

  async function runAbortCleanup() {
    if (abortCleanupPromise) return abortCleanupPromise
    abortCleanupPromise = (async () => {
      cdp?.close()
      const ffmpegEntries = [...activeFfmpegChildren]
      await Promise.all([
        killProcessTreeTracked(chromeChild, chromeSpawnState, killedPidSet),
        ...ffmpegEntries.map(entry => killProcessTreeTracked(entry.child, entry.spawnState, killedPidSet)),
      ])
      await closeServer(server).catch(() => {})
      await removeDirWithRetry(tempDir)
    })()
    return abortCleanupPromise
  }

  function handleAbort() {
    runAbortCleanup().catch(() => {})
  }

  signal?.addEventListener('abort', handleAbort, { once: true })

  let renderedFrames = 0
  let renderMs = 0
  let muxMs = 0
  let browserTreePeakRssMb = 0
  let ffmpegPeakRssMb = 0
  const renderedSubtitles = []
  let subtitleBand = computeSubtitleBandRect(width, height, aspectRatio)
  let blankSubtitlePngPath = null

  try {
    ffmpegRssMonitor = createRssMonitor(() => [...activeFfmpegPids], 100)
    browserRssMonitor = createRssMonitor(() => (chromeChild?.pid ? [chromeChild.pid] : []), 200)

    const renderPhaseStart = performance.now()

    if (needsBrowser) {
      const stageServer = await startStageServer(assetRecords)
      server = stageServer.server
      if (signal?.aborted) throw createAbortError()

      const targetUrl = `${stageServer.baseUrl}/video-stage-shell.html`
      const chromeArgs = [
        '--remote-debugging-port=0',
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--use-mock-keychain',
        '--password-store=basic',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-dev-shm-usage',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        `--window-size=${width},${height}`,
        `--user-data-dir=${profileDir}`,
        targetUrl,
      ]

      if (signal?.aborted) throw createAbortError()

      chromeChild = spawn(resolvedBrowser, chromeArgs, {
        stdio: ['ignore', 'ignore', 'pipe'],
        detached: process.platform !== 'win32',
      })
      chromeChild.on('error', (err) => {
        chromeSpawnState.error = err
      })
      chromeChild.stderr.on('data', (chunk) => {
        chromeStderr.text = (chromeStderr.text + chunk.toString('utf8')).slice(-8192)
      })

      const port = await waitForDevToolsPort(chromeChild, profileDir, chromeStderr, chromeSpawnState, signal, 10000)
      const target = await waitForPageTarget(
        port,
        `${stageServer.baseUrl}/video-stage-shell.html`,
        chromeChild,
        chromeSpawnState,
        signal,
        10000,
      )
      if (signal?.aborted) throw createAbortError()

      cdp = await connectCdp(target.webSocketDebuggerUrl, 10000)
      if (signal?.aborted) throw createAbortError()
      await cdp.send('Runtime.enable')
      await cdp.send('Page.enable')
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      })

      const bootDeadline = Date.now() + 10000
      let hasBootPromise = false
      while (Date.now() < bootDeadline) {
        if (signal?.aborted) throw createAbortError()
        hasBootPromise = await cdp.evaluate('Boolean(window.__videoStudioBootReady)')
        if (hasBootPromise) break
        await delay(50)
      }
      if (!hasBootPromise) {
        throw new Error('video-stage-shell.html did not expose window.__videoStudioBootReady')
      }

      await cdp.evaluate('window.__videoStudioBootReady.then(() => true)', 15000)

      const stageWork = buildStageWorkPayload(timedWork, {
        width,
        height,
        fps,
        aspectRatio,
        stylePackId,
      })
      const resolvedAssetUrls = {}
      if (cacheMisses.length > 0) {
        for (const [assetId, record] of assetRecords.entries()) {
          if (record.isImage) {
            resolvedAssetUrls[assetId] = `${stageServer.baseUrl}/__work_assets__/${encodeURIComponent(assetId)}`
          }
        }
      }

      const stageWorkJson = JSON.stringify(stageWork)
      const assetUrlsJson = JSON.stringify(resolvedAssetUrls)
      await cdp.evaluate(`window.__videoStudioStage.init(${stageWorkJson}, ${assetUrlsJson})`, 30000)

      // 1. 渲染所有未命中的干净单镜（showSubtitles: false）并原子写入缓存
      for (const item of plannedScenes) {
        if (item.isHit) continue
        if (signal?.aborted) throw createAbortError()

        const partialSceneMp4 = join(tempDir, `${item.scene.id}-${item.cleanKey.slice(0, 12)}.partial.mp4`)
        const ffArgs = [
          '-y',
          '-hide_banner',
          '-loglevel', 'error',
          '-f', 'image2pipe',
          '-vcodec', 'png',
          '-framerate', String(fps),
          '-i', 'pipe:0',
          '-frames:v', String(item.frameCount),
          '-c:v', 'libx264',
          '-threads', '4',
          '-preset', 'veryfast',
          '-crf', '18',
          '-bf', '0',
          '-g', String(fps),
          '-pix_fmt', 'yuv420p',
          '-fps_mode', 'cfr',
          '-r', String(fps),
          '-video_track_timescale', '90000',
          '-an',
          '-movflags', '+faststart',
          partialSceneMp4,
        ]

        const ffSpawnState = { error: null }
        const ffStderr = { text: '' }
        const ffChild = spawn(resolvedFfmpeg, ffArgs, {
          stdio: ['pipe', 'ignore', 'pipe'],
          detached: process.platform !== 'win32',
        })
        const ffEntry = { child: ffChild, spawnState: ffSpawnState }
        activeFfmpegChildren.add(ffEntry)
        if (Number.isInteger(ffChild.pid) && ffChild.pid > 0) activeFfmpegPids.add(ffChild.pid)

        ffChild.on('error', (err) => {
          ffSpawnState.error = err
          activeFfmpegChildren.delete(ffEntry)
          if (ffChild.pid) activeFfmpegPids.delete(ffChild.pid)
        })
        ffChild.stdin.on('error', () => {
          // Handled via exit/abort paths
        })
        ffChild.stderr.on('data', (chunk) => {
          ffStderr.text = (ffStderr.text + chunk.toString('utf8')).slice(-8192)
        })
        ffChild.once('close', () => {
          activeFfmpegChildren.delete(ffEntry)
          if (ffChild.pid) activeFfmpegPids.delete(ffChild.pid)
        })

        const sceneIdJson = JSON.stringify(item.scene.id)
        const syncMarkerFlag = showSyncMarker ? 'true' : 'false'
        try {
          for (let frameIdx = 0; frameIdx < item.frameCount; frameIdx += 1) {
            if (signal?.aborted) throw createAbortError()
            const localT = frameIdx / fps
            const dataUrl = await cdp.evaluate(`(() => {
              const res = window.__videoStudioStage.renderSceneAt(${sceneIdJson}, ${localT}, {
                showSubtitles: false,
                showSyncMarker: ${syncMarkerFlag},
                subtitlesOnly: false,
              });
              const canvasEl = document.getElementById('video-stage-canvas');
              if (${syncMarkerFlag} && !res?.syncMarkerOn) {
                const ctx2d = canvasEl.getContext('2d');
                ctx2d.fillStyle = '#000000';
                ctx2d.fillRect(canvasEl.width - 40, 0, 40, 40);
              }
              return canvasEl.toDataURL('image/png');
            })()`, 30000)
            const pngBuffer = decodePngDataUrl(dataUrl)
            if (signal?.aborted) throw createAbortError()
            await writeWithBackpressure(ffChild.stdin, pngBuffer, signal)
            renderedFrames += 1
            onProgress?.({
              phase: 'scene',
              sceneId: item.scene.id,
              frameIdx,
              sceneFrameCount: item.frameCount,
              renderedFrames,
              totalFrames,
            })
          }

          ffChild.stdin.end()
          await waitForChildClose(ffChild, ffSpawnState, ffStderr, `FFmpeg clean scene encode (${item.scene.id})`)
          if (signal?.aborted) throw createAbortError()
          await atomicMoveFile(partialSceneMp4, item.finalSceneMp4)
        } catch (err) {
          await killProcessTreeTracked(ffChild, ffSpawnState, killedPidSet)
          await rm(partialSceneMp4, { force: true }).catch(() => {})
          throw err
        }
      }

      // 2. 每次导出全新渲染统一尺寸字幕带 RGBA PNG（绝不复用过期字幕层，配合单轨 ffconcat 实现 O(1) overlay）
      async function captureSubtitlesInBand(band) {
        renderedSubtitles.length = 0
        for (let i = 0; i < subtitlePlans.length; i += 1) {
          if (signal?.aborted) throw createAbortError()
          const sub = subtitlePlans[i]
          const sceneIdJson = JSON.stringify(sub.sceneId)
          const subCapture = await cdp.evaluate(`(() => {
            const info = window.__videoStudioStage.renderSubtitleAt(${sceneIdJson}, ${sub.sampleLocalT});
            if (!info || !info.activeSubtitle) return null;
            const src = document.getElementById('video-stage-canvas');
            const b = info.subtitleBounds;
            const bx = ${band.x}, by = ${band.y}, bw = ${band.w}, bh = ${band.h};
            const isFullCanvas = bx === 0 && by === 0 && bw === src.width && bh === src.height;
            if (!isFullCanvas && b && Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.width) && Number.isFinite(b.height)) {
              const pad = 8;
              if (
                b.x - pad < bx
                || b.y - pad < by
                || b.x + b.width + pad > bx + bw
                || b.y + b.height + pad > by + bh
              ) {
                return { overflow: true };
              }
            }
            if (isFullCanvas) {
              return { overflow: false, dataUrl: src.toDataURL('image/png') };
            }
            const crop = document.createElement('canvas');
            crop.width = bw;
            crop.height = bh;
            crop.getContext('2d').drawImage(src, bx, by, bw, bh, 0, 0, bw, bh);
            return { overflow: false, dataUrl: crop.toDataURL('image/png') };
          })()`, 30000)
          if (!subCapture) continue
          if (subCapture.overflow) return false
          if (!subCapture.dataUrl) continue
          const pngBuffer = decodePngDataUrl(subCapture.dataUrl)
          const pngPath = join(tempDir, `sub-${String(i).padStart(4, '0')}.png`)
          await writeFile(pngPath, pngBuffer)
          renderedSubtitles.push({
            ...sub,
            pngPath,
          })
          onProgress?.({
            phase: 'subtitle',
            sceneId: sub.sceneId,
            subtitleIndex: i,
            subtitleTotal: subtitlePlans.length,
            renderedFrames,
            totalFrames,
          })
        }
        return true
      }

      if (subtitlePlans.length > 0) {
        const fitOk = await captureSubtitlesInBand(subtitleBand)
        if (!fitOk) {
          subtitleBand = { x: 0, y: 0, w: width, h: height }
          await captureSubtitlesInBand(subtitleBand)
        }
        if (renderedSubtitles.length > 0) {
          if (signal?.aborted) throw createAbortError()
          const blankDataUrl = await cdp.evaluate(`(() => {
            const blank = document.createElement('canvas');
            blank.width = ${subtitleBand.w};
            blank.height = ${subtitleBand.h};
            return blank.toDataURL('image/png');
          })()`, 15000)
          blankSubtitlePngPath = join(tempDir, 'sub-blank.png')
          await writeFile(blankSubtitlePngPath, decodePngDataUrl(blankDataUrl))
        }
      }

      const cspViolations = await cdp.evaluate('window.__videoStudioCspViolations || []', 5000)
      if (Array.isArray(cspViolations) && cspViolations.length > 0) {
        throw new Error(`Stage reported ${cspViolations.length} CSP violation(s): ${JSON.stringify(cspViolations[0])}`)
      }

      // 浏览器任务全部完成，先停采样并释放 Chrome 内存再进入 FFmpeg 全局合成
      const browserRss = await browserRssMonitor.stop()
      browserRssMonitor = null
      browserTreePeakRssMb = roundTo(browserRss.peakMb, 2)
      cdp.close()
      cdp = null
      await killProcessTreeTracked(chromeChild, chromeSpawnState, killedPidSet)
      chromeChild = null
      await closeServer(server).catch(() => {})
      server = null
    }

    renderMs = Math.round(performance.now() - renderPhaseStart)
    if (signal?.aborted) throw createAbortError()

    // 3. 全新重建全局输出：全局音轨 + video_clean.mp4 + 全新字幕叠加 video.mp4
    const muxPhaseStart = performance.now()
    const ffCtx = {
      activeChildren: activeFfmpegChildren,
      activePids: activeFfmpegPids,
      killedPids: killedPidSet,
      signal,
    }

    const effectiveEnableFoley = enableFoley !== false && !showSyncMarker
    const globalAudioPlacements = [...audioPlacements]
    if (effectiveEnableFoley) {
      const foleyBed = renderFoleyBedWav({
        totalDurationSec,
        scenes: plannedScenes.map(p => ({
          ...p.scene,
          computedStartSec: p.globalStartSec,
          computedEndSec: roundTo(p.globalStartSec + p.videoDurationSec, 6),
          localDuration: p.videoDurationSec,
        })),
        explicitCues: Array.isArray(timedWork?.sfxCues) ? timedWork.sfxCues : [],
      })
      if (foleyBed.sizzleWindowCount > 0 || foleyBed.sfxEventCount > 0) {
        const foleyWavPath = join(tempDir, 'foley-bed.wav')
        await writeFile(foleyWavPath, foleyBed.wavBytes)
        globalAudioPlacements.push({
          sceneId: '__foley_bed__',
          lineId: null,
          audioPath: foleyWavPath,
          globalStartSec: 0,
        })
      }
    }

    const globalAudioWavPath = join(tempDir, 'global-audio.wav')
    await buildGlobalAudioWav({
      ffmpegPath: resolvedFfmpeg,
      placements: globalAudioPlacements,
      totalDurationSec,
      outWavPath: globalAudioWavPath,
      tempDir,
      ffCtx,
      applyLimiter: effectiveEnableFoley,
    })

    if (signal?.aborted) throw createAbortError()

    const concatListPath = join(tempDir, 'concat.txt')
    const concatText = `${sceneMp4Paths.map(p => `file '${escapeConcatFilePath(resolve(p))}'`).join('\n')}\n`
    await writeFile(concatListPath, concatText, 'utf8')

    const partialCleanMp4 = join(tempDir, 'video_clean.partial.mp4')
    const finalCleanMp4 = join(resolvedOutDir, 'video_clean.mp4')

    await runFfmpegCommand(
      resolvedFfmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'concat',
        '-safe', '0',
        '-i', concatListPath,
        '-i', globalAudioWavPath,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-ar', String(AUDIO_SAMPLE_RATE),
        '-ac', '2',
        '-b:a', '192k',
        '-movflags', '+faststart',
        partialCleanMp4,
      ],
      { ...ffCtx, label: 'FFmpeg global clean concat+audio mux' },
    )

    if (signal?.aborted) throw createAbortError()

    const partialOutMp4 = join(tempDir, 'video.partial.mp4')
    const finalOutMp4 = join(resolvedOutDir, 'video.mp4')

    if (showSubtitles && renderedSubtitles.length > 0 && blankSubtitlePngPath) {
      const subtitleConcatPath = join(tempDir, 'subtitle-concat.txt')
      const manifestText = buildSubtitleConcatManifest(
        renderedSubtitles,
        blankSubtitlePngPath,
        totalDurationSec,
      )
      await writeFile(subtitleConcatPath, manifestText, 'utf8')

      await runFfmpegCommand(
        resolvedFfmpeg,
        [
          '-y',
          '-hide_banner',
          '-loglevel', 'error',
          '-i', partialCleanMp4,
          '-f', 'concat',
          '-safe', '0',
          '-i', subtitleConcatPath,
          '-filter_complex_threads', '2',
          '-filter_complex', `[0:v][1:v]overlay=${subtitleBand.x}:${subtitleBand.y}:eof_action=pass:shortest=0,format=yuv420p[vout]`,
          '-map', '[vout]',
          '-map', '0:a:0',
          '-frames:v', String(totalFrames),
          '-c:v', 'libx264',
          '-threads', '4',
          '-preset', 'veryfast',
          '-crf', '18',
          '-bf', '0',
          '-g', String(fps),
          '-pix_fmt', 'yuv420p',
          '-fps_mode', 'cfr',
          '-r', String(fps),
          '-video_track_timescale', '90000',
          '-c:a', 'copy',
          '-movflags', '+faststart',
          partialOutMp4,
        ],
        { ...ffCtx, label: 'FFmpeg fresh subtitle burn-in' },
      )
    } else {
      await copyFile(partialCleanMp4, partialOutMp4)
    }

    if (signal?.aborted) throw createAbortError()

    await atomicMoveFile(partialCleanMp4, finalCleanMp4)
    await atomicMoveFile(partialOutMp4, finalOutMp4)

    muxMs = Math.round(performance.now() - muxPhaseStart)

    if (browserRssMonitor) {
      const browserRss = await browserRssMonitor.stop()
      browserRssMonitor = null
      browserTreePeakRssMb = roundTo(browserRss.peakMb, 2)
    }
    const ffmpegRss = await ffmpegRssMonitor.stop()
    ffmpegRssMonitor = null
    ffmpegPeakRssMb = roundTo(ffmpegRss.peakMb, 2)

    return {
      ok: true,
      workId: timedWork.workId,
      rendererVersion: baseRendererVersion,
      mp4Path: finalOutMp4,
      cleanMp4Path: finalCleanMp4,
      width,
      height,
      fps,
      durationSec: roundTo(totalDurationSec, 3),
      frameCount: totalFrames,
      renderedFrames,
      cacheHits,
      cacheMisses,
      cacheHitCount: cacheHits.length,
      cacheMissCount: cacheMisses.length,
      sceneKeys,
      sceneMp4Paths,
      subtitleOverlayCount: renderedSubtitles.length,
      renderMs,
      muxMs,
      elapsedMs: Math.round(performance.now() - overallStartMs),
      browserTreePeakRssMb,
      ffmpegPeakRssMb,
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      await runAbortCleanup()
      if (browserRssMonitor) {
        await browserRssMonitor.stop().catch(() => {})
        browserRssMonitor = null
      }
      if (ffmpegRssMonitor) {
        await ffmpegRssMonitor.stop().catch(() => {})
        ffmpegRssMonitor = null
      }
      throw createAbortError('Desktop video render aborted', {
        killedPids: [...killedPidSet],
        tempDir,
      })
    }
    throw err
  } finally {
    signal?.removeEventListener('abort', handleAbort)
    if (browserRssMonitor) await browserRssMonitor.stop().catch(() => {})
    if (ffmpegRssMonitor) await ffmpegRssMonitor.stop().catch(() => {})
    if (abortCleanupPromise) {
      await abortCleanupPromise.catch(() => {})
    }
    cdp?.close()
    await Promise.all([
      killProcessTreeTracked(chromeChild, chromeSpawnState, killedPidSet),
      ...[...activeFfmpegChildren].map(entry => killProcessTreeTracked(entry.child, entry.spawnState, killedPidSet)),
    ])
    await closeServer(server).catch(() => {})
    await removeDirWithRetry(tempDir)
  }
}
