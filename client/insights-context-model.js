// 稿面侧栏「本篇带着什么」卡片的纯函数模型：从复盘视图里挑出和当前稿件有关的尝试、结论和同题材开头。
import { compareArticle } from './article-score.js'

export const CONTEXT_LESSON_LIMIT = 3
export const CONTEXT_SEED_PREFIX = '按复盘里记下的改法调整本篇：'

const list = value => (Array.isArray(value) ? value : [])
const text = value => (typeof value === 'string' ? value.trim() : '')
// compareArticle 对缺 daily、缺 importedAt 的明细会抛错，先过滤。
const comparable = item => Boolean(item) && typeof item === 'object' && Array.isArray(item.daily) && typeof item.importedAt === 'string'

/**
 * @param {{ draftId?: string, insights?: object | null }} input
 * @returns {null | {
 *   attempts: Array<{ id: string, action: string, sourceKey: string, sourceTitle: string }>,
 *   lessons: Array<{ id: string, action: string, result: 'repeat' | 'stop', sourceKey: string, sourceTitle: string }>,
 *   opening: null | { topic: string, title: string, reads: number, text: string },
 * }}
 */
export function buildDraftContext({ draftId, insights = null } = {}) {
  if (!draftId) return null
  const details = list(insights?.details)
  const experiments = list(insights?.experiments).filter(item => item && typeof item === 'object' && text(item.action))
  const titleOf = key => text(details.find(item => item?.key === key)?.title)
  const pick = item => ({ id: item.id, action: text(item.action), sourceKey: item.sourceKey, sourceTitle: titleOf(item.sourceKey) })

  const attemptRows = experiments.filter(item => item.draftId === draftId && !item.result)
  const lessonRows = ['repeat', 'stop'].flatMap(result => experiments.filter(item => item.draftId !== draftId && item.result === result))
  const attempts = attemptRows.map(pick)
  const lessons = lessonRows.slice(0, CONTEXT_LESSON_LIMIT).map(item => ({ ...pick(item), result: item.result }))
  if (!attempts.length && !lessons.length) return null

  return { attempts, lessons, opening: findOpening(attemptRows, details, draftId) }
}

function findOpening(attemptRows, details, draftId) {
  const pool = details.filter(comparable)
  for (const row of attemptRows) {
    const source = pool.find(item => item.key === row.sourceKey)
    if (!source?.topic) continue
    const { current, peers } = compareArticle(source, pool, 7)
    const candidates = [...(current ? [{ item: source, score: current }] : []), ...peers]
      .filter(({ item }) => item.draftId !== draftId && text(item.draftContext?.opening))
    let best = null
    for (const candidate of candidates) if (!best || candidate.score.reads > best.score.reads) best = candidate
    if (best) return { topic: source.topic, title: best.item.title, reads: best.score.reads, text: text(best.item.draftContext.opening) }
  }
  return null
}
