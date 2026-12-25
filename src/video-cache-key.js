import { createHash } from 'node:crypto'

function compareCodeUnits(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Deterministically serializes arbitrary JS values with code-unit sorted keys
 * (locale-independent across Object keys, Map keys, and Set entries).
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
    const entries = [...value.entries()]
      .map(([k, v]) => [canonicalStringify(k), canonicalStringify(v)])
      .sort(([ak, av], [bk, bv]) => compareCodeUnits(ak, bk) || compareCodeUnits(av, bv))
    return `[${entries.map(([k, v]) => `[${k},${v}]`).join(',')}]`
  }
  if (value instanceof Set) {
    const items = [...value].map(item => canonicalStringify(item)).sort(compareCodeUnits)
    return `[${items.join(',')}]`
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort(compareCodeUnits)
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

/**
 * Recursively removes global timeline placement fields (`computedStartSec`, `computedEndSec`)
 * from nested objects, arrays, Maps, and Sets so moving a scene on the global timeline
 * never invalidates its clean-scene cache key.
 */
function stripGlobalTiming(value, active = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date || value instanceof RegExp || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return value
  }
  if (active.has(value)) return null
  active.add(value)
  try {
    if (Array.isArray(value)) {
      return value.map(item => stripGlobalTiming(item, active))
    }
    if (value instanceof Map) {
      const copy = new Map()
      for (const [k, v] of value.entries()) {
        copy.set(stripGlobalTiming(k, active), stripGlobalTiming(v, active))
      }
      return copy
    }
    if (value instanceof Set) {
      const copy = new Set()
      for (const item of value) {
        copy.add(stripGlobalTiming(item, active))
      }
      return copy
    }
    const copy = {}
    for (const key of Object.keys(value)) {
      if (key === 'computedStartSec' || key === 'computedEndSec') continue
      copy[key] = stripGlobalTiming(value[key], active)
    }
    return copy
  } finally {
    active.delete(value)
  }
}

function collectAssetIdsFromContainer(container, targetSet) {
  if (!container || typeof container !== 'object') return
  if (typeof container.assetId === 'string' && container.assetId.length > 0) {
    targetSet.add(container.assetId)
  }
  if (typeof container.mediaRef === 'string' && container.mediaRef.length > 0) {
    targetSet.add(container.mediaRef)
  }
  if (Array.isArray(container.assetIds)) {
    for (const id of container.assetIds) {
      if (typeof id === 'string' && id.length > 0) targetSet.add(id)
    }
  }
}

function computeReferencedAssetsHash(scene, context = {}) {
  const precomputed = context.referencedAssetsHash ?? scene.referencedAssetsHash
  if (typeof precomputed === 'string' && precomputed.length > 0) {
    return precomputed
  }

  const assetIds = new Set()
  collectAssetIdsFromContainer(scene, assetIds)
  collectAssetIdsFromContainer(scene.visualProps, assetIds)
  collectAssetIdsFromContainer(scene.props, assetIds)

  if (Array.isArray(scene.assets)) {
    for (const item of scene.assets) {
      if (typeof item === 'string' && item.length > 0) assetIds.add(item)
      else if (item && typeof item.id === 'string') assetIds.add(item.id)
    }
  } else if (scene.assets && typeof scene.assets === 'object') {
    for (const id of Object.keys(scene.assets)) assetIds.add(id)
  }

  const assetPool = context.assets ?? context.project?.assets ?? {}
  const resolved = [...assetIds].sort(compareCodeUnits).map(id => [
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
  const stylePackId = context.stylePackId ?? context.project?.stylePackId

  return {
    tokens: mergedTokens,
    ...(context.visualStyleTokens !== undefined && !asStyleObject(context.visualStyleTokens)
      ? { visualStyleTokens: context.visualStyleTokens }
      : {}),
    ...(stylePackId !== undefined ? { stylePackId } : {}),
    metric: context.project?.metric ?? null,
    progressArc: context.project?.progressArc ?? null,
  }
}

/**
 * Computes the level-1 scene clean cache key (SHA-256 hex), explicitly excluding
 * global timeline placement (`computedStartSec` / `computedEndSec`, top-level or nested)
 * and subtitle-only text (`subtitle`, `subtitles`, `lines[].text`).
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
        ...(scene.props !== undefined ? { props: stripGlobalTiming(scene.props) } : {}),
      }

  const localCuePoints = Array.isArray(scene.localCuePoints)
    ? stripGlobalTiming(scene.localCuePoints)
    : []
  const lineCueStarts = Array.isArray(scene.lines) && scene.lines.length > 0
    ? scene.lines.map(l => (Number.isFinite(Number(l?.startLocalSec)) ? Number(l.startLocalSec) : null))
    : null

  const payload = {
    rendererVersion: context.rendererVersion ?? scene.rendererVersion ?? 'unknown',
    templateId: scene.templateId ?? 'default',
    templateVersion: scene.templateVersion ?? '1',
    visualProps,
    localDuration: scene.localDuration,
    localCuePoints,
    ...(lineCueStarts ? { lineCueStarts } : {}),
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
 * Prepared for Phase 1C global composite cache.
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
      ...(Array.isArray(scene.lines) ? { lines: scene.lines } : {}),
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
      localCuePoints: Array.isArray(scene.localCuePoints) ? stripGlobalTiming(scene.localCuePoints) : [],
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
      ...(Array.isArray(scene.lines)
        ? {
            lines: scene.lines.map(line => ({
              id: line?.id ?? null,
              text: line?.text ?? '',
              highlight: line?.highlight ?? null,
              startLocalSec: line?.startLocalSec ?? null,
              endLocalSec: line?.endLocalSec ?? null,
            })),
          }
        : {}),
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
      ...(Array.isArray(scene.lines)
        ? {
            lines: scene.lines.map(line => ({
              id: line?.id ?? null,
              ttsText: line?.ttsText ?? null,
              pauseBeforeSec: line?.pauseBeforeSec ?? 0,
              audioHash: line?.audioHash ?? null,
              audioPath: line?.audioPath ?? null,
              durationSec: line?.durationSec ?? 0,
            })),
          }
        : {}),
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
 * between `prevProject` and `nextProject`. Prepared for Phase 1C global composite cache.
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
