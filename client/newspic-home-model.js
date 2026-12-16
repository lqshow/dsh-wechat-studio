// 独立贴图工作台首页与导航纯模型（零 node: / DOM 依赖）。

export function homeTarget(module, current) {
  if (module === 'newspic') return 'studio'
  return current ? 'paper' : 'empty'
}

export function resolveStudioReturn(ctx = null) {
  if (!ctx || typeof ctx !== 'object') return { module: 'newspic', filter: null, scrollTop: 0 }
  if (ctx.origin === 'paper') {
    return {
      module: 'paper',
      articleId: ctx.articleId ?? null,
      view: ctx.view ?? 'paper',
    }
  }
  return {
    module: 'newspic',
    filter: ctx.filter ? { ...ctx.filter } : null,
    scrollTop: Number(ctx.scrollTop || 0),
  }
}

export function hasInput({ text = '', refs = [] } = {}) {
  return Boolean(String(text ?? '').trim() || (Array.isArray(refs) && refs.length > 0))
}

export function shouldCollapseComposer({
  scrollTop = 0,
  threshold = 180,
  focused = false,
  dragging = false,
  composing = false,
  hasError = false,
} = {}) {
  if (focused || dragging || composing || hasError) return false
  return Number(scrollTop) > Number(threshold)
}

export function mergeSaveResponse({ currentLocalSeq, responseSeq, currentRev, responseRev }) {
  if (responseSeq < currentLocalSeq) {
    return { applyBody: false, nextRev: Math.max(Number(currentRev || 0), Number(responseRev || 0)) }
  }
  return { applyBody: true, nextRev: Number(responseRev || currentRev || 1) }
}

export function previewIndex(x, n) {
  if (!n || n <= 0) return null
  return Math.max(0, Math.min(n - 1, Math.floor(Number(x) * n)))
}

export function filterAndSortWorks(works, { query = '', sourceKind = 'all', status = 'all', sortBy = 'updatedAt' } = {}) {
  const seen = new Set()
  let list = (Array.isArray(works) ? works : []).filter(item => {
    if (!item?.id || seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
  if (sourceKind && sourceKind !== 'all') {
    if (sourceKind === 'standalone') list = list.filter(item => !item.sourceKind)
    else list = list.filter(item => item.sourceKind === sourceKind)
  }
  if (status && status !== 'all') {
    if (status === 'archived') list = list.filter(item => Boolean(item.archivedAt))
    else list = list.filter(item => !item.archivedAt && item.status === status)
  } else {
    list = list.filter(item => !item.archivedAt)
  }
  const q = String(query ?? '').trim().toLowerCase()
  if (q) {
    list = list.filter(item => (
      String(item.title ?? '').toLowerCase().includes(q)
      || String(item.sourceTitle ?? '').toLowerCase().includes(q)
    ))
  }
  list.sort((a, b) => {
    if (sortBy === 'createdAt') {
      return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')) || a.id.localeCompare(b.id)
    }
    return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.id.localeCompare(b.id)
  })
  return list
}

export function hasRunningWorkJobs(works = []) {
  return (Array.isArray(works) ? works : []).some(w => w?.jobStatus === 'running' || w?.status === 'generating')
}

export function workResumeTarget(work) {
  if (!work) return 'composer'
  const pageJob = work.jobs?.active?.status === 'running' && Array.isArray(work.jobs.active.targetPageIds)
  if (pageJob && (work.activeRunId || work.runCount)) return 'canvas'
  if (work.jobStatus === 'running' || work.status === 'generating') return 'progress'
  if (work.status === 'awaiting-review') return 'outline'
  if ((work.runCount ?? 0) > 0 || work.activeRunId) return 'canvas'
  return 'composer'
}

// 跳文章前记下的草稿能否接回输入框：只接仍是草稿、未归档的
export function restorableDraft(work) {
  return work?.status === 'draft' && !work?.archivedAt
}
