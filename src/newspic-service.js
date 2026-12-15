// 独立贴图统一作品服务：收敛作品读写、文章关联、旧数据按需迁移、版本选择与共享画布适配。
import { readNewspicAsset, storeNewspicAsset } from './newspic-assets.js'
import {
  buildOutlineCandidateFromRun,
  legacyKey,
  migrateAllLegacyArticles,
  migrateArticleLegacyXhs,
} from './newspic-migrate.js'
import { NewspicStore } from './newspic-store.js'

export const resolveWork = (ids, last) => (
  Array.isArray(ids) && ids.includes(last) ? last : (Array.isArray(ids) ? (ids[0] ?? null) : null)
)

export function sortWorksStable(items) {
  return [...(items ?? [])].sort((a, b) => (
    String(b?.updatedAt ?? '').localeCompare(String(a?.updatedAt ?? ''))
    || String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
  ))
}

export function canDeliver({ pages = [] } = {}) {
  return Array.isArray(pages) && pages.length > 0 && pages.every(p => p?.state === 'ready')
}

export function getNewspicStore(deps) {
  if (deps?.newspicStore) return deps.newspicStore
  if (deps?.store?.root) return new NewspicStore(deps.store.root)
  if (deps?.root) return new NewspicStore(deps.root)
  throw Object.assign(new Error('缺少作品存储实例'), { status: 500 })
}

export async function listWorks({ store, newspicStore, ...filters } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  if (store) {
    const state = await store.read()
    if (filters.sourceId) {
      const article = state.articles.find(a => a.id === filters.sourceId)
      if (article) await migrateArticleLegacyXhs({ root: store.root, newspicStore: ns, article }).catch(() => {})
    } else {
      await migrateAllLegacyArticles({ root: store.root, newspicStore: ns, articles: state.articles }).catch(() => {})
    }
  }
  return ns.list(filters)
}

export async function getWork({ newspicStore, store, workId, includeRuns = false, runId = null } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const detail = await ns.get(workId, { includeRuns, runId })
  const { runs, run, ...work } = detail
  return {
    work,
    ...(includeRuns ? { runs: runs ?? [] } : {}),
    ...(runId ? { run: run ?? null } : {}),
  }
}

export async function resolveMigratedWorkForArticle({ store, newspicStore, articleId, workId = null } = {}) {
  if (!store || !articleId) return null
  const ns = newspicStore ?? new NewspicStore(store.root)
  if (workId) {
    try {
      return await ns.get(workId, { includeRuns: true })
    } catch {
      return null
    }
  }
  const idx = await ns.readIndex()
  const mapped = idx?.legacyMap?.[legacyKey(articleId)]
  if (!mapped?.workId) return null
  try {
    return await ns.get(mapped.workId, { includeRuns: true })
  } catch {
    return null
  }
}

export async function syncRunToArticleProjection({ store, work, run, runs = null } = {}) {
  if (!store || work?.source?.kind !== 'article' || !work?.source?.id) return
  const articleId = work.source.id
  const state = await store.read()
  if (!state.articles.some(a => a.id === articleId)) return
  // 仅当文章仍是该迁移作品的原始映射源时更新兼容投影，避免多作品互盖
  await store.update(s => {
    const target = s.articles.find(a => a.id === articleId)
    if (!target) return
    if (Array.isArray(runs)) {
      target.xhsRuns = structuredClone(runs)
      const active = runs.find(r => r.id === work.activeRunId) ?? runs.at(-1) ?? null
      target.derivatives ||= {}
      if (active) target.derivatives.xhs = structuredClone(active)
      else delete target.derivatives.xhs
      return
    }
    if (run) {
      target.xhsRuns ||= []
      const idx = target.xhsRuns.findIndex(r => r.id === run.id)
      if (idx >= 0) target.xhsRuns[idx] = structuredClone(run)
      else target.xhsRuns.push(structuredClone(run))
      if (work.activeRunId === run.id) {
        target.derivatives ||= {}
        target.derivatives.xhs = structuredClone(run)
      }
    }
  })
}

export async function createNewspicWork({ newspicStore, store, title = '', source = null, input = null, outline = null } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.create({ title, source, input, outline })
  return { work }
}

export async function saveNewspicWork({ newspicStore, store, workId, expectedRev, patch } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.save(workId, { expectedRev, patch })
  return { work }
}

export async function saveNewspicRun({ newspicStore, store, workId, expectedRev, allowUnchecked = false, run, setActive = true } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const res = await ns.saveRun(workId, { expectedRev, allowUnchecked, run, setActive })
  if (res.work.source?.migratedFromLegacy) {
    await syncRunToArticleProjection({ store, work: res.work, run: res.run }).catch(err => {
      console.warn('[wechat-studio] syncRunToArticleProjection failed:', err?.message)
    })
  }
  return res
}

export async function selectNewspicRun({ newspicStore, store, workId, expectedRev, allowUnchecked = false, runId } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const loadedRun = await ns.getRun(workId, runId)
  if (!loadedRun) throw Object.assign(new Error(`版本不存在：${runId}`), { status: 404 })
  const work = await ns.save(workId, { expectedRev, allowUnchecked, patch: { activeRunId: runId } })
  if (work.source?.migratedFromLegacy) {
    await syncRunToArticleProjection({ store, work, run: loadedRun }).catch(err => {
      console.warn('[wechat-studio] syncRunToArticleProjection failed:', err?.message)
    })
  }
  return { work, run: loadedRun }
}

export async function deleteNewspicRun({ newspicStore, store, workId, expectedRev, allowUnchecked = false, runId } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.deleteRun(workId, { expectedRev, allowUnchecked, runId })
  if (work.source?.migratedFromLegacy) {
    const detail = await ns.get(workId, { includeRuns: true })
    await syncRunToArticleProjection({ store, work, runs: detail.runs }).catch(err => {
      console.warn('[wechat-studio] syncRunToArticleProjection failed:', err?.message)
    })
  }
  return { work }
}

export async function archiveNewspicWork({ newspicStore, store, workId, expectedRev } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.archive(workId, { expectedRev })
  return { work }
}

export async function restoreNewspicWork({ newspicStore, store, workId, expectedRev } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.restore(workId, { expectedRev })
  return { work }
}

export async function copyNewspicWork({ newspicStore, store, workId, title } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  return ns.copy(workId, { title })
}

export async function deleteNewspicWork({ newspicStore, store, workId } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  await ns.remove(workId)
  return { ok: true, id: workId }
}

export async function uploadNewspicAsset({ store, root, buffer, filename, declaredMime } = {}) {
  const dataRoot = root ?? store.root
  return storeNewspicAsset(dataRoot, buffer, { filename, declaredMime })
}

export async function loadNewspicAsset({ store, root, hash } = {}) {
  const dataRoot = root ?? store.root
  return readNewspicAsset(dataRoot, hash)
}

export async function buildLegacyOutlineCandidate({ newspicStore, store, workId, runId = null } = {}) {
  const ns = newspicStore ?? new NewspicStore(store.root)
  const work = await ns.get(workId)
  const targetRunId = runId || work.activeRunId || work.runSummaries?.at(-1)?.id
  if (!targetRunId) throw Object.assign(new Error('该作品还没有可用版本，无法反推大纲'), { status: 404 })
  const run = await ns.getRun(workId, targetRunId)
  if (!run) throw Object.assign(new Error('找不到目标版本'), { status: 404 })
  return { candidate: buildOutlineCandidateFromRun(run), runId: targetRunId }
}
