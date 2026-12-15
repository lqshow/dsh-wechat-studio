// 独立贴图策划与持久化大纲校验（双模式共用同一份大纲）。
import { buildNewspicPromptChannels, pageAssets } from './newspic-input.js'

export const OUTLINE_LIMITS = Object.freeze({
  minAutoPages: 5,
  maxAutoPages: 8,
  minPages: 1,
  maxPages: 20,
})

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

export function afterPlan(mode) {
  if (!['direct', 'review'].includes(mode)) throw bad('未知生成方式', 400)
  return mode === 'direct' ? 'render' : 'awaiting-review'
}

export function canonicalizePage(page, index = 0) {
  const id = String(page?.id ?? '').trim()
  if (!id) throw bad(`第 ${index + 1} 页缺少稳定页 ID`, 400)
  return {
    id,
    kind: String(page?.kind || (index === 0 ? 'cover' : 'list')).trim(),
    heading: String(page?.heading ?? '').trim(),
    body: String(page?.body ?? '').trim(),
    emphasis: String(page?.emphasis ?? '').trim(),
    assetIds: Array.isArray(page?.assetIds) ? [...page.assetIds] : [],
    designIntent: String(page?.designIntent ?? '').trim(),
    locked: Boolean(page?.locked),
    showPageNumber: Boolean(page?.showPageNumber),
    dependsOnPosition: Boolean(page?.dependsOnPosition),
    crossPageDeps: Array.isArray(page?.crossPageDeps) ? page.crossPageDeps.map(String) : [],
  }
}

export function validateAndNormalizeOutline(raw, {
  allowedAssetIds = null,
  minPages = OUTLINE_LIMITS.minPages,
  maxPages = OUTLINE_LIMITS.maxPages,
} = {}) {
  if (!raw || typeof raw !== 'object') throw bad('策划结果格式无效', 400)
  const rawPages = Array.isArray(raw.pages) ? raw.pages : []
  if (rawPages.length < minPages || rawPages.length > maxPages) {
    throw bad(`页数超出允许范围（${rawPages.length}，允许 ${minPages}–${maxPages} 页）`, 400)
  }
  const seen = new Set()
  const pages = rawPages.map((p, idx) => {
    const clean = canonicalizePage(p, idx)
    if (seen.has(clean.id)) {
      throw bad(`大纲包含重复页 ID：${clean.id}`, 400)
    }
    seen.add(clean.id)
    if (!clean.heading && !clean.body) {
      throw bad(`第 ${idx + 1} 页缺少标题和正文`, 400)
    }
    if (allowedAssetIds) {
      clean.assetIds = pageAssets(clean.assetIds, allowedAssetIds)
    }
    return clean
  })

  return {
    rev: Number(raw.rev || 1),
    title: String(raw.title ?? '').trim() || pages[0].heading || '未命名贴图',
    audience: String(raw.audience ?? '').trim(),
    goal: String(raw.goal ?? '').trim(),
    tone: String(raw.tone ?? '').trim(),
    publishCopy: String(raw.publishCopy ?? '').trim(),
    tags: Array.isArray(raw.tags) ? raw.tags.map(t => String(t).trim()).filter(Boolean) : [],
    pages,
    templateId: raw.templateId ?? null,
    templateRevision: raw.templateRevision ?? null,
    templateSnapshot: raw.templateSnapshot ? structuredClone(raw.templateSnapshot) : null,
    brandId: raw.brandId ?? null,
    brandSnapshot: raw.brandSnapshot ? structuredClone(raw.brandSnapshot) : null,
    confirmedAt: raw.confirmedAt ?? null,
    requestId: raw.requestId ?? null,
  }
}

export function assertLocks(before = [], after = []) {
  const beforeList = Array.isArray(before) ? before : []
  const afterList = Array.isArray(after) ? after : []
  const conflicts = []
  beforeList.forEach((page, index) => {
    if (!page?.locked) return
    const target = afterList[index]
    if (!target || target.id !== page.id) {
      conflicts.push({ id: page.id, reason: '位置发生移动或被删除/合并' })
      return
    }
    const cleanBefore = canonicalizePage(page, index)
    const cleanAfter = canonicalizePage(target, index)
    if (JSON.stringify(cleanBefore) !== JSON.stringify(cleanAfter)) {
      conflicts.push({ id: page.id, reason: '锁定页文案、素材或设计意图发生变更' })
    }
  })
  if (conflicts.length > 0) {
    throw bad(`锁定页发生变更（${conflicts.map(c => c.id).join('、')}），请先解锁后再修改`, 409, {
      code: 'OUTLINE_LOCK_CONFLICT',
      conflicts,
    })
  }
}

export function applyOutlineRevision({ currentOutline, nextOutline, now = new Date().toISOString() } = {}) {
  const prevPages = currentOutline?.pages ?? []
  const cleanNext = validateAndNormalizeOutline(nextOutline)
  assertLocks(prevPages, cleanNext.pages)
  cleanNext.rev = Number(currentOutline?.rev || 0) + 1
  return {
    outline: cleanNext,
    undoSnapshot: currentOutline ? structuredClone(currentOutline) : null,
    updatedAt: now,
  }
}

export function undoOutlineRevision({ currentOutline, undoSnapshot } = {}) {
  if (!undoSnapshot) throw bad('没有可撤销的大纲修改记录', 409)
  return {
    outline: structuredClone(undoSnapshot),
    redoSnapshot: currentOutline ? structuredClone(currentOutline) : null,
  }
}

export async function planWorkOutline({
  newspicStore,
  workId,
  expectedRev,
  mode = 'direct',
  requestId = null,
  callPlanner,
  sourceText = '',
  now = new Date().toISOString(),
} = {}) {
  const nextState = afterPlan(mode)
  const current = await newspicStore.get(workId)

  // 双击幂等：同 requestId 已完成策划则直接复用，绝不重复扣费调模型
  if (requestId && current.outline?.requestId === requestId) {
    return {
      work: current,
      outline: current.outline,
      nextState: current.status === 'awaiting-review' ? 'awaiting-review' : nextState,
      reused: true,
    }
  }

  const refs = current.input?.refs ?? []
  const channels = buildNewspicPromptChannels({
    prompt: current.input?.prompt ?? '',
    refs,
    sourceText,
  })
  if (!channels.userRequest && !channels.facts.length && !channels.originals.length && !channels.sourceText) {
    throw bad('请先输入创作想法或添加有效素材后再生成', 400)
  }
  if (typeof callPlanner !== 'function') {
    throw bad('当前环境未配置策划模型执行器', 503)
  }

  // 在文件锁外执行耗时的模型策划请求
  const rawOutline = await callPlanner({ work: current, channels, mode })
  const allowedAssetIds = new Set(refs.map(r => r.id).filter(Boolean))
  const outline = validateAndNormalizeOutline(
    { ...rawOutline, requestId: requestId || null },
    { allowedAssetIds },
  )
  outline.rev = Number(current.outline?.rev || 0) + 1
  if (mode === 'direct') {
    outline.confirmedAt = now
  }

  const nextWorkStatus = nextState === 'render' ? 'generating' : 'awaiting-review'
  const saved = await newspicStore.save(workId, {
    expectedRev: expectedRev ?? current.rev,
    mutate(draft) {
      draft.title = draft.title || outline.title
      draft.outlineUndo = draft.outline ? structuredClone(draft.outline) : null
      draft.outline = outline
      draft.status = nextWorkStatus
    },
    now,
  })

  return {
    work: saved,
    outline,
    nextState,
    reused: false,
    warnings: channels.warnings,
  }
}

/**
 * 默认大纲策划执行器：当宿主配置了 LLM 时优先走模型策划，无模型时退回基于输入通道的结构化本地策划，确保路由可用且不 503。
 */
export function createDefaultOutlinePlanner({ ctx = null, askFn = null } = {}) {
  return async function defaultOutlinePlanner({ work, channels }) {
    const prompt = String(channels?.userRequest || '').trim()
    const rawFacts = [
      ...(channels?.facts ?? []).map(f => `${f.name ? `${f.name}：` : ''}${f.text}`),
      ...(channels?.sourceText ? [channels.sourceText] : []),
    ].filter(Boolean)

    if (typeof askFn === 'function') {
      const llmRes = await askFn({ work, channels, ctx })
      if (llmRes && Array.isArray(llmRes.pages) && llmRes.pages.length) return llmRes
    }

    const title = (work?.title || prompt.split(/[。\n！？]/)[0] || '未命名贴图').trim().slice(0, 28) || '未命名贴图'
    const requestedCount = Number(work?.input?.pageCount)
    const targetCount = Number.isInteger(requestedCount) && requestedCount >= OUTLINE_LIMITS.minPages && requestedCount <= OUTLINE_LIMITS.maxPages
      ? requestedCount
      : Math.max(3, Math.min(OUTLINE_LIMITS.maxAutoPages, rawFacts.length + 2))

    const originals = Array.isArray(channels?.originals) ? channels.originals : []
    const pages = []
    pages.push({
      id: 'p1',
      kind: 'cover',
      heading: title,
      body: prompt || rawFacts[0]?.slice(0, 120) || title,
      emphasis: title.slice(0, 16),
      assetIds: originals[0]?.id ? [originals[0].id] : [],
      designIntent: '封面清晰呈现主题标题与视觉主焦点',
      locked: false,
      showPageNumber: false,
      dependsOnPosition: true,
    })

    const middleCount = Math.max(1, targetCount - 2)
    for (let i = 0; i < middleCount; i++) {
      const factText = rawFacts[i] || prompt || `核心要点 ${i + 1}`
      const orig = originals[i + 1]
      pages.push({
        id: `p${i + 2}`,
        kind: 'list',
        heading: `要点 ${i + 1}`,
        body: factText.slice(0, 260),
        emphasis: '',
        assetIds: orig?.id ? [orig.id] : [],
        designIntent: '信息层级分明，保留留白呼吸感',
        locked: false,
        showPageNumber: true,
        dependsOnPosition: false,
      })
    }

    if (targetCount >= 2) {
      pages.push({
        id: `p${pages.length + 1}`,
        kind: 'end',
        heading: '总结与行动建议',
        body: prompt ? `围绕「${title}」整理的可直接复盘清单。` : '收藏备用，欢迎交流你的实践反馈。',
        emphasis: '',
        assetIds: [],
        designIntent: '收尾留白简洁，预留品牌或行动引导位',
        locked: false,
        showPageNumber: true,
        dependsOnPosition: true,
      })
    }

    return {
      title,
      audience: '',
      goal: '',
      tone: '',
      publishCopy: prompt || rawFacts[0]?.slice(0, 200) || title,
      tags: ['公众号贴图', '图文笔记'],
      pages,
    }
  }
}
