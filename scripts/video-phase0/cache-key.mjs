import { createHash } from 'node:crypto'

/**
 * Deterministically serializes arbitrary JS values with sorted object keys.
 */
function canonicalStringify(value) {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'null'
    return JSON.stringify(Object.is(value, -0) ? 0 : value)
  }
  if (typeof value === 'string') return JSON.stringify(value)
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalStringify(item)).join(',')}]`
  }
  if (value instanceof Map) {
    const entries = [...value.entries()].sort(([a], [b]) => String(a).localeCompare(String(b)))
    return `[${entries.map(([k, v]) => `[${canonicalStringify(k)},${canonicalStringify(v)}]`).join(',')}]`
  }
  if (value instanceof Set) {
    const items = [...value].map(item => canonicalStringify(item)).sort()
    return `[${items.join(',')}]`
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort()
    const parts = []
    for (const key of keys) {
      const prop = value[key]
      if (prop === undefined || typeof prop === 'function' || typeof prop === 'symbol') continue
      parts.push(`${JSON.stringify(key)}:${canonicalStringify(prop)}`)
    }
    return `{${parts.join(',')}}`
  }
  return 'null'
}

function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex')
}

function stripGlobalTiming(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const copy = { ...value }
  delete copy.computedStartSec
  delete copy.computedEndSec
  return copy
}

function computeReferencedAssetsHash(scene, context = {}) {
  const precomputed = context.referencedAssetsHash ?? scene.referencedAssetsHash
  if (typeof precomputed === 'string' && precomputed.length > 0) {
    return precomputed
  }

  const assetIds = new Set()
  if (typeof scene.assetId === 'string' && scene.assetId.length > 0) {
    assetIds.add(scene.assetId)
  }
  if (Array.isArray(scene.assetIds)) {
    for (const id of scene.assetIds) {
      if (typeof id === 'string' && id.length > 0) assetIds.add(id)
    }
  }
  if (Array.isArray(scene.assets)) {
    for (const item of scene.assets) {
      if (typeof item === 'string' && item.length > 0) assetIds.add(item)
      else if (item && typeof item.id === 'string') assetIds.add(item.id)
    }
  } else if (scene.assets && typeof scene.assets === 'object') {
    for (const id of Object.keys(scene.assets)) assetIds.add(id)
  }

  const assetPool = context.assets ?? context.project?.assets ?? {}
  const resolved = [...assetIds].sort().map(id => [
    id,
    scene.assets && !Array.isArray(scene.assets) && scene.assets[id] !== undefined
      ? scene.assets[id]
      : (assetPool[id] ?? null),
  ])

  return sha256Hex(canonicalStringify(resolved))
}

function asStyleObject(tokens) {
  return tokens && typeof tokens === 'object' && !Array.isArray(tokens) ? tokens : null
}

function resolveVisualStyleTokens(scene, context = {}) {
  const mergedTokens = {
    ...asStyleObject(context.project?.styleTokens),
    ...asStyleObject(context.styleTokens),
    ...asStyleObject(scene.styleTokens),
    ...asStyleObject(context.visualStyleTokens),
  }

  return {
    tokens: mergedTokens,
    ...(context.visualStyleTokens !== undefined && !asStyleObject(context.visualStyleTokens)
      ? { visualStyleTokens: context.visualStyleTokens }
      : {}),
    metric: context.project?.metric ?? null,
    progressArc: context.project?.progressArc ?? null,
  }
}

/**
 * Computes the level-1 scene clean cache key (SHA-256 hex), explicitly excluding
 * global timeline placement (`computedStartSec` / `computedEndSec`) and subtitle text.
 */
export function computeSceneCleanKey(scene, context = {}) {
  if (!scene || typeof scene !== 'object') {
    throw new TypeError('scene must be an object')
  }

  const project = context.project ?? {}
  const visualProps = scene.visualProps !== undefined
    ? stripGlobalTiming(scene.visualProps)
    : {
        headline: scene.headline ?? null,
        assetId: scene.assetId ?? null,
        syncMarkersLocalSec: scene.syncMarkersLocalSec ?? null,
      }

  const payload = {
    rendererVersion: context.rendererVersion ?? scene.rendererVersion ?? 'unknown',
    templateId: scene.templateId ?? 'default',
    templateVersion: scene.templateVersion ?? '1',
    visualProps,
    localDuration: scene.localDuration,
    localCuePoints: Array.isArray(scene.localCuePoints) ? scene.localCuePoints : [],
    width: context.width ?? project.width ?? scene.width ?? null,
    height: context.height ?? project.height ?? scene.height ?? null,
    fps: context.fps ?? project.fps ?? scene.fps ?? null,
    visualStyleTokens: resolveVisualStyleTokens(scene, context),
    fontFingerprint: context.fontFingerprint ?? scene.fontFingerprint ?? project.fontFingerprint ?? 'default',
    referencedAssetsHash: computeReferencedAssetsHash(scene, context),
  }

  return sha256Hex(canonicalStringify(payload))
}

function resolveSceneCleanKey(scene, idx, sceneCleanKeys) {
  if (Array.isArray(sceneCleanKeys)) return sceneCleanKeys[idx] ?? null
  if (sceneCleanKeys instanceof Map) return sceneCleanKeys.get(scene.id) ?? null
  if (sceneCleanKeys && typeof sceneCleanKeys === 'object') return sceneCleanKeys[scene.id] ?? null
  return null
}

/**
 * Computes the level-2 global composite cache key (SHA-256 hex) covering ordered
 * scenes, clean keys, subtitles, audio/voice/bgm configuration, and render dimensions.
 */
export function computeGlobalCompositeKey(project, sceneCleanKeys = []) {
  if (!project || !Array.isArray(project.scenes)) {
    throw new TypeError('project.scenes must be an array')
  }

  let cursorSec = 0
  const orderedScenes = project.scenes.map((scene, idx) => {
    const startSec = scene.computedStartSec ?? Math.round(cursorSec * 1000) / 1000
    cursorSec += scene.localDuration ?? 0
    return {
      id: scene.id,
      cleanKey: resolveSceneCleanKey(scene, idx, sceneCleanKeys),
      localDuration: scene.localDuration,
      computedStartSec: startSec,
      syncMarkersLocalSec: scene.syncMarkersLocalSec ?? null,
      subtitle: scene.subtitle ?? null,
      subtitles: scene.subtitles ?? null,
      voice: scene.voice ?? null,
      audio: scene.audio ?? null,
    }
  })

  const payload = {
    width: project.width ?? null,
    height: project.height ?? null,
    fps: project.fps ?? null,
    durationSec: project.durationSec ?? null,
    totalFrames: project.totalFrames ?? null,
    scenes: orderedScenes,
    subtitles: project.subtitles ?? null,
    voice: project.voice ?? null,
    bgm: project.bgm ?? null,
    audio: project.audio ?? null,
    metric: project.metric ?? null,
    progressArc: project.progressArc ?? null,
    styleTokens: project.styleTokens ?? null,
    fontFingerprint: project.fontFingerprint ?? 'default',
  }

  return sha256Hex(canonicalStringify(payload))
}

function extractTimelineSignature(project) {
  return {
    width: project.width ?? null,
    height: project.height ?? null,
    fps: project.fps ?? null,
    durationSec: project.durationSec ?? null,
    scenes: (project.scenes ?? []).map(scene => ({
      id: scene.id,
      localDuration: scene.localDuration,
      localCuePoints: scene.localCuePoints ?? [],
      syncMarkersLocalSec: scene.syncMarkersLocalSec ?? null,
    })),
  }
}

function extractSubtitlesSignature(project) {
  return {
    subtitles: project.subtitles ?? null,
    scenes: (project.scenes ?? []).map(scene => ({
      id: scene.id,
      subtitle: scene.subtitle ?? null,
      subtitles: scene.subtitles ?? null,
    })),
  }
}

function extractVoiceSignature(project) {
  return {
    voice: project.voice ?? null,
    scenes: (project.scenes ?? []).map(scene => ({
      id: scene.id,
      localDuration: scene.localDuration,
      syncMarkersLocalSec: scene.syncMarkersLocalSec ?? null,
      voice: scene.voice ?? null,
      audio: scene.audio ?? null,
    })),
  }
}

function extractBgmSignature(project) {
  return {
    bgm: project.bgm ?? null,
    audio: project.audio ?? null,
    durationSec: project.durationSec ?? null,
  }
}

/**
 * Plans two-level scene cache reuse/invalidation and global track rebuild flags
 * between `prevProject` and `nextProject`.
 */
export function planInvalidation(prevProject, nextProject, { rendererVersion = 'unknown' } = {}) {
  if (!nextProject || !Array.isArray(nextProject.scenes)) {
    throw new TypeError('nextProject.scenes must be an array')
  }

  if (!prevProject || !Array.isArray(prevProject.scenes)) {
    return {
      invalidatedSceneIds: nextProject.scenes.map(scene => scene.id),
      cachedSceneIds: [],
      rebuildGlobal: {
        subtitles: true,
        voiceConcat: true,
        bgmMix: true,
        finalMux: true,
      },
    }
  }

  const prevKeys = new Map()
  for (const scene of prevProject.scenes) {
    prevKeys.set(scene.id, computeSceneCleanKey(scene, { rendererVersion, project: prevProject }))
  }

  const invalidatedSceneIds = []
  const cachedSceneIds = []

  for (const scene of nextProject.scenes) {
    const nextKey = computeSceneCleanKey(scene, { rendererVersion, project: nextProject })
    if (prevKeys.has(scene.id) && prevKeys.get(scene.id) === nextKey) {
      cachedSceneIds.push(scene.id)
    } else {
      invalidatedSceneIds.push(scene.id)
    }
  }

  const timelineChanged =
    canonicalStringify(extractTimelineSignature(prevProject)) !==
    canonicalStringify(extractTimelineSignature(nextProject))
  const subtitlesChanged =
    canonicalStringify(extractSubtitlesSignature(prevProject)) !==
    canonicalStringify(extractSubtitlesSignature(nextProject))
  const voiceChanged =
    canonicalStringify(extractVoiceSignature(prevProject)) !==
    canonicalStringify(extractVoiceSignature(nextProject))
  const bgmChanged =
    canonicalStringify(extractBgmSignature(prevProject)) !==
    canonicalStringify(extractBgmSignature(nextProject))

  const subtitles = timelineChanged || subtitlesChanged
  const voiceConcat = timelineChanged || voiceChanged
  const bgmMix = timelineChanged || voiceChanged || bgmChanged
  const finalMux = invalidatedSceneIds.length > 0 || subtitles || voiceConcat || bgmMix

  return {
    invalidatedSceneIds,
    cachedSceneIds,
    rebuildGlobal: {
      subtitles,
      voiceConcat,
      bgmMix,
      finalMux,
    },
  }
}
