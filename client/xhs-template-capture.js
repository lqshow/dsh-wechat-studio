import { contentFingerprint } from '../src/content-fingerprint.js'
import {
  freezeRun,
  recordVersion,
  resolveXhsRunForCapture,
  xhsDraftRevisionSignature,
} from './derive-draft-model.js'
import { DEFAULT_XHS_TWEAKS, resolveXhsThemeVars } from './xhs-card-html.js'

export { freezeRun, resolveXhsRunForCapture }

function nextOperationId() {
  if (globalThis.crypto?.randomUUID) return `op_${globalThis.crypto.randomUUID()}`
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function computeCaptureThemeKey({ deckStyle = 'tech', tweaks = null, palette = null } = {}) {
  const mergedTweaks = { ...DEFAULT_XHS_TWEAKS, ...(tweaks || {}) }
  const vars = resolveXhsThemeVars({ deckStyle, palette: palette || {}, tweaks: mergedTweaks })
  return contentFingerprint(JSON.stringify({
    deckStyle,
    preset: mergedTweaks.preset,
    vars,
  }))
}

export function buildCaptureMeasurementCacheKey({
  articleId = '',
  runId = '',
  revisionToken = '',
  fontEpoch = '',
  themeKey = '',
  referenceIndex = null,
} = {}) {
  return JSON.stringify([
    String(articleId ?? ''),
    String(runId ?? ''),
    String(revisionToken ?? ''),
    String(fontEpoch ?? ''),
    String(themeKey ?? ''),
    Number.isInteger(referenceIndex) ? referenceIndex : -1,
  ])
}

export function freezeXhsTemplateCapture({
  articleId = '',
  runId = '',
  xhsRuns = [],
  activeRecord = null,
  deriveDrafts = null,
  styleSource = null,
  palette = null,
  fontEpoch = '',
  operationId = '',
} = {}) {
  if (!articleId) throw new Error('缺少目标文章 ID')
  const { run, runId: resolvedRunId, draftEntry, dirty } = resolveXhsRunForCapture({
    articleId,
    runId,
    xhsRuns,
    activeRecord,
    deriveDrafts,
  })
  const payload = freezeRun(run, draftEntry)
  const frozenPalette = palette ? structuredClone(palette) : null
  const referenceIndex = (
    styleSource
    && styleSource.articleId === articleId
    && styleSource.run === resolvedRunId
    && Number.isInteger(styleSource.index)
    && styleSource.index >= 0
    && styleSource.index < (payload.cards?.length ?? 0)
  )
    ? styleSource.index
    : null
  const revisionToken = `${recordVersion(run)}:${xhsDraftRevisionSignature(payload)}`
  const themeKey = computeCaptureThemeKey({
    deckStyle: payload.deckStyle || 'tech',
    tweaks: payload.tweaks || null,
    palette: frozenPalette,
  })
  const resolvedOperationId = String(operationId || '').trim() || nextOperationId()
  const cacheKey = buildCaptureMeasurementCacheKey({
    articleId,
    runId: resolvedRunId,
    revisionToken,
    fontEpoch,
    themeKey,
    referenceIndex,
  })
  return {
    operationId: resolvedOperationId,
    articleId: String(articleId),
    runId: resolvedRunId,
    dirty,
    payload,
    palette: frozenPalette,
    referenceIndex,
    revisionToken,
    fontEpoch: String(fontEpoch ?? ''),
    themeKey,
    cacheKey,
  }
}

export function applyAsyncCaptureResult(capturesMap = {}, update = {}) {
  const base = capturesMap && typeof capturesMap === 'object' ? capturesMap : {}
  const articleId = String(update.articleId ?? '')
  const runId = String(update.runId ?? '')
  const operationId = String(update.operationId ?? '')
  if (!articleId || !runId || !operationId) return base
  const slotKey = `${articleId}:${runId}`
  const existing = base[slotKey]
  if (existing?.inFlight && existing.operationId && existing.operationId !== operationId) {
    return base
  }
  return {
    ...base,
    [slotKey]: {
      ...(existing || {}),
      ...structuredClone(update),
      articleId,
      runId,
      operationId,
    },
  }
}
