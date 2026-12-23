// 独立视频作品（VideoWork）领域模型（零 node: / DOM 依赖，供服务端、CLI、Chrome 与客户端共用）。

export const VIDEO_WORK_SCHEMA_VERSION = 1
export const VIDEO_WORK_ID_RE = /^vid_[a-z0-9]{8,32}$/
export const VIDEO_ASSET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
export const VIDEO_ASSET_EXT_RE = /^[a-z0-9]{1,10}$/
export const VIDEO_ASSET_MAX_BYTES = 24 * 1024 * 1024

export const DEFAULT_SCENE_LOCKS = Object.freeze({
  script: false,
  audio: false,
  visual: false,
  assets: false,
  timing: false,
})

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function shortHex(len = 12) {
  return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, len)
}

export function isValidVideoWorkId(workId) {
  return typeof workId === 'string' && VIDEO_WORK_ID_RE.test(workId)
}

export function assertValidVideoWorkId(workId) {
  if (!isValidVideoWorkId(workId)) {
    throw bad(`非法视频作品 ID：${workId}`, 400)
  }
  return workId
}

export function assertValidVideoAssetId(assetId) {
  if (typeof assetId !== 'string' || !VIDEO_ASSET_ID_RE.test(assetId)) {
    throw bad(`非法素材 ID：${assetId}`, 400)
  }
  return assetId
}

export function normalizeVideoAssetExt(ext) {
  const cleaned = typeof ext === 'string' ? ext.trim().replace(/^\.+/, '').toLowerCase() : ''
  if (!cleaned || !VIDEO_ASSET_EXT_RE.test(cleaned)) {
    throw bad(`非法素材扩展名：${ext}`, 400)
  }
  return cleaned
}

export function generateVideoWorkId() {
  return `vid_${shortHex(12)}`
}

export function createVideoFact(input = {}) {
  const raw = input && typeof input === 'object' ? input : {}
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `fact_${shortHex(8)}`,
    claim: typeof raw.claim === 'string' ? raw.claim : '',
    scopeCondition: typeof raw.scopeCondition === 'string' ? raw.scopeCondition : '',
    sourceBlockId: raw.sourceBlockId ?? null,
    sourceBlockHash: raw.sourceBlockHash ?? null,
    sourceQuote: typeof raw.sourceQuote === 'string' ? raw.sourceQuote : '',
    assetIds: Array.isArray(raw.assetIds) ? raw.assetIds.map(String) : [],
    locked: Boolean(raw.locked),
  }
}

export function createVideoLine(input = {}) {
  const raw = input && typeof input === 'object' ? input : {}
  const numOrZero = v => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0)
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `line_${shortHex(8)}`,
    text: typeof raw.text === 'string' ? raw.text : '',
    ttsText: typeof raw.ttsText === 'string' ? raw.ttsText : null,
    highlight: raw.highlight ?? null,
    pauseBeforeSec: numOrZero(raw.pauseBeforeSec),
    audioHash: typeof raw.audioHash === 'string' ? raw.audioHash : null,
    audioPath: typeof raw.audioPath === 'string' ? raw.audioPath : null,
    durationSec: numOrZero(raw.durationSec),
    startLocalSec: numOrZero(raw.startLocalSec),
    endLocalSec: numOrZero(raw.endLocalSec),
  }
}

export function createVideoScene(input = {}) {
  const raw = input && typeof input === 'object' ? input : {}
  const rawLocks = raw.locks && typeof raw.locks === 'object' ? raw.locks : {}
  const numOrZero = v => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0)
  const tailPadSec = raw.tailPadSec !== undefined && raw.tailPadSec !== null && Number.isFinite(Number(raw.tailPadSec))
    ? Math.max(0, Number(raw.tailPadSec))
    : 0.35
  const visualDurationSec = raw.visualDurationSec !== undefined && raw.visualDurationSec !== null && Number.isFinite(Number(raw.visualDurationSec))
    ? Math.max(0, Number(raw.visualDurationSec))
    : null
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `scene_${shortHex(8)}`,
    templateId: typeof raw.templateId === 'string' ? raw.templateId : '',
    templateVersion: typeof raw.templateVersion === 'string' && raw.templateVersion ? raw.templateVersion : '1.0',
    role: typeof raw.role === 'string' ? raw.role : '',
    factIds: Array.isArray(raw.factIds) ? raw.factIds.map(String) : [],
    headline: typeof raw.headline === 'string' ? raw.headline : '',
    props: raw.props && typeof raw.props === 'object' && !Array.isArray(raw.props) ? structuredClone(raw.props) : {},
    lines: Array.isArray(raw.lines) ? raw.lines.map(createVideoLine) : [],
    tailPadSec,
    visualDurationSec,
    localDuration: numOrZero(raw.localDuration),
    localCuePoints: Array.isArray(raw.localCuePoints) ? structuredClone(raw.localCuePoints) : [],
    computedStartSec: numOrZero(raw.computedStartSec),
    computedEndSec: numOrZero(raw.computedEndSec),
    locks: {
      script: Boolean(rawLocks.script),
      audio: Boolean(rawLocks.audio),
      visual: Boolean(rawLocks.visual),
      assets: Boolean(rawLocks.assets),
      timing: Boolean(rawLocks.timing),
    },
  }
}

export function createQaWaiver(input = {}) {
  const raw = input && typeof input === 'object' ? input : {}
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `waiv_${shortHex(8)}`,
    ruleId: typeof raw.ruleId === 'string' ? raw.ruleId.trim() : '',
    sceneId: typeof raw.sceneId === 'string' && raw.sceneId.trim() ? raw.sceneId.trim() : null,
    matchedText: typeof raw.matchedText === 'string' ? raw.matchedText : '',
    reason: typeof raw.reason === 'string' ? raw.reason.trim() : '',
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    targetHash: typeof raw.targetHash === 'string' ? raw.targetHash : '',
  }
}

function normalizeAssetManifest(manifest) {
  const raw = manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : {}
  return {
    original: Array.isArray(raw.original) ? structuredClone(raw.original) : [],
    pinnedGenerated: Array.isArray(raw.pinnedGenerated) ? structuredClone(raw.pinnedGenerated) : [],
  }
}

export function createVideoWork({
  workId,
  id,
  title = '',
  sourceRef = null,
  brief = null,
  aspectRatio = '3:4',
  stylePackId = 'storm-retro',
  facts = [],
  audioClips = [],
  assetManifest = null,
  qaWaivers = [],
  scenes = [],
  status = 'draft',
  now = new Date().toISOString(),
} = {}) {
  const explicitId = workId ?? id
  const resolvedWorkId = explicitId !== undefined ? assertValidVideoWorkId(explicitId) : generateVideoWorkId()
  const timestamp = typeof now === 'string' && now ? now : new Date().toISOString()
  return {
    schemaVersion: VIDEO_WORK_SCHEMA_VERSION,
    workId: resolvedWorkId,
    rev: 1,
    title: String(title ?? '').trim(),
    status: typeof status === 'string' && status.trim() ? status.trim() : 'draft',
    sourceRef: sourceRef && typeof sourceRef === 'object' ? structuredClone(sourceRef) : null,
    aspectRatio: typeof aspectRatio === 'string' && aspectRatio.trim() ? aspectRatio.trim() : '3:4',
    stylePackId: typeof stylePackId === 'string' && stylePackId.trim() ? stylePackId.trim() : 'storm-retro',
    brief: brief && typeof brief === 'object' ? structuredClone(brief) : null,
    facts: Array.isArray(facts) ? facts.map(createVideoFact) : [],
    audioClips: Array.isArray(audioClips) ? structuredClone(audioClips) : [],
    assetManifest: normalizeAssetManifest(assetManifest),
    qaWaivers: Array.isArray(qaWaivers) ? qaWaivers.map(createQaWaiver) : [],
    scenes: Array.isArray(scenes) ? scenes.map(createVideoScene) : [],
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

export function validateVideoWork(work) {
  if (!work || typeof work !== 'object' || Array.isArray(work)) {
    throw bad('视频作品数据格式无效', 400)
  }
  if (work.schemaVersion !== VIDEO_WORK_SCHEMA_VERSION) {
    throw bad(`不支持的视频作品 schema 版本：${work.schemaVersion}`, 400)
  }
  assertValidVideoWorkId(work.workId)
  if (typeof work.rev !== 'number' || !Number.isInteger(work.rev) || work.rev < 1) {
    throw bad(`视频作品 ${work.workId} 修订号无效`, 400)
  }
  if (!Array.isArray(work.facts)) throw bad('视频作品缺少 facts 数组', 400)
  if (!Array.isArray(work.audioClips)) throw bad('视频作品缺少 audioClips 数组', 400)
  if (!Array.isArray(work.qaWaivers)) throw bad('视频作品缺少 qaWaivers 数组', 400)
  if (!Array.isArray(work.scenes)) throw bad('视频作品缺少 scenes 数组', 400)
  if (
    !work.assetManifest
    || typeof work.assetManifest !== 'object'
    || Array.isArray(work.assetManifest)
    || !Array.isArray(work.assetManifest.original)
    || !Array.isArray(work.assetManifest.pinnedGenerated)
  ) {
    throw bad('视频作品缺少合法的 assetManifest', 400)
  }
  return work
}

export function summarizeVideoWork(work) {
  if (!work || typeof work !== 'object') return null
  return {
    workId: work.workId,
    rev: work.rev,
    title: work.title || '未命名视频',
    status: work.status || 'draft',
    aspectRatio: work.aspectRatio || '3:4',
    stylePackId: work.stylePackId || 'storm-retro',
    sourceRef: work.sourceRef ? structuredClone(work.sourceRef) : null,
    sceneCount: Array.isArray(work.scenes) ? work.scenes.length : 0,
    factCount: Array.isArray(work.facts) ? work.facts.length : 0,
    waiverCount: Array.isArray(work.qaWaivers) ? work.qaWaivers.length : 0,
    createdAt: work.createdAt ?? null,
    updatedAt: work.updatedAt ?? null,
  }
}
