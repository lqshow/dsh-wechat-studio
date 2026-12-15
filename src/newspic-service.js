// 独立贴图统一作品服务：收敛作品读写、文章关联、旧数据按需迁移、版本选择与共享画布适配。
import { toMarkdown } from './article.js'
import { readBriefFile } from './brief-file.js'
import { readNewspicAsset, storeNewspicAsset } from './newspic-assets.js'
import { NEWSPIC_INPUT_LIMITS } from './newspic-input.js'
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
  // 旧文章接口只能镜像到该文章 legacyMap 登记的迁移作品；客户端传入的 workId 仅作一致性校验，绝不放大到任意作品
  const ownerId = await legacyOwnerWorkId(ns, articleId)
  if (!ownerId) return null
  if (workId && workId !== ownerId) return null
  try {
    return await ns.get(ownerId, { includeRuns: true })
  } catch {
    return null
  }
}

async function legacyOwnerWorkId(ns, articleId) {
  const idx = await ns.readIndex()
  return idx?.legacyMap?.[legacyKey(articleId)]?.workId ?? null
}

export async function syncRunToArticleProjection({ store, newspicStore = null, work, run, runs = null } = {}) {
  if (!store || work?.source?.kind !== 'article' || !work?.source?.id) return
  const articleId = work.source.id
  // 仅当该作品是文章 legacyMap 登记的原始迁移作品时才回写兼容投影，副本/冲突副本/伪造 source 一律不得改写文章
  const ns = newspicStore ?? new NewspicStore(store.root)
  if (await legacyOwnerWorkId(ns, articleId) !== work.id) return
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
  // 迁移标记只能由迁移流程写入；外部创建的作品即便声明了文章来源也不得获得文章投影权
  const cleanSource = source && typeof source === 'object' && !Array.isArray(source)
    ? Object.fromEntries(Object.entries(source).filter(([key]) => key !== 'migratedFromLegacy'))
    : null
  const work = await ns.create({ title, source: cleanSource, input, outline })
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
    await syncRunToArticleProjection({ store, newspicStore: ns, work: res.work, run: res.run }).catch(err => {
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
    await syncRunToArticleProjection({ store, newspicStore: ns, work, run: loadedRun }).catch(err => {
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
    await syncRunToArticleProjection({ store, newspicStore: ns, work, runs: detail.runs }).catch(err => {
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

/** 上传素材；文本、PDF、Word 复用备稿的文字提取，提取结果随素材返回，供作品作为事实资料引用。 */
export async function uploadNewspicAsset({ store, root, buffer, filename, declaredMime } = {}) {
  const dataRoot = root ?? store.root
  const saved = await storeNewspicAsset(dataRoot, buffer, { filename, declaredMime })
  if (saved.kind !== 'text' && saved.kind !== 'document') return saved
  const ext = saved.mimeType === 'application/pdf' ? '.pdf'
    : saved.kind === 'document' ? '.docx'
      : saved.mimeType.startsWith('text/markdown') ? '.md' : '.txt'
  try {
    const { text, warning } = await readBriefFile(Buffer.from(buffer), `upload${ext}`)
    return { ...saved, extractedText: text, ...(warning ? { parseWarning: warning } : {}) }
  } catch (err) {
    return { ...saved, parseError: err?.message || '无法提取文字' }
  }
}

/**
 * 策划前补齐素材正文：@ 引用的稿面文章读当前正文，来自文章的作品带上来源文章正文。只用于本次策划，不回写作品。
 */
export async function hydrateNewspicInput({ store, work, sourceText = '' } = {}) {
  const state = store ? await store.read() : null
  const articles = Array.isArray(state?.articles) ? state.articles : []
  const textOf = id => {
    const article = articles.find(a => a.id === id)
    return article ? toMarkdown(article).trim().slice(0, NEWSPIC_INPUT_LIMITS.maxTotalFactChars) : null
  }
  const refs = (work?.input?.refs ?? []).map(ref => {
    if (ref?.kind !== 'article' || ref.extractedText || ref.text) return ref
    const text = textOf(ref.id)
    return text ? { ...ref, extractedText: text } : { ...ref, parseError: '引用的文章已被删除' }
  })
  const fromSource = !sourceText && work?.source?.kind === 'article' && work.source.id ? textOf(work.source.id) : null
  return { refs, sourceText: sourceText || fromSource || '' }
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
