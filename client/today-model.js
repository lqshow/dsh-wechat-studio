// 稿面首页「今日台」的纯函数模型：把排期、质检、备稿、复盘四处的待办收成一个有序列表。
import { dayKey } from '../src/schedule-time.js'
import { isDraftReady } from './draft-home-model.js'

export const TODAY_LIMIT = 6

const DAY_MS = 86400000
const BAG_WINDOW_DAYS = 3
const pad = value => String(value).padStart(2, '0')
const time = value => (value ? Date.parse(value) : Number.NaN)

/** 'YYYY-MM-DD' 的本地零点；格式不对或日期不存在时返回 NaN。 */
function localDay(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ''))
  if (!match) return Number.NaN
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return dayKey(date) === match[0] ? date.getTime() : Number.NaN
}

function bagNote(days, sponsored) {
  const text = days < 0 ? `目标日已过 ${-days} 天` : days === 0 ? '目标日就是今天' : `还有 ${days} 天到目标日`
  return sponsored ? `商单 · ${text}` : text
}

/**
 * 汇总今日台条目。优先级：过点 → 今日要发 → 备稿临期 → 标红 → 就绪未排期。
 * @param {{ articles?: Array<object>, placeholders?: Array<object>, insights?: object | null, now?: number }} input
 * @returns {{ items: Array<{ id: string, kind: string, label: string, title: string, note: string, action: object }>, total: number }}
 */
export function buildToday({ articles, placeholders, insights = null, now = Date.now() } = {}) {
  const active = (Array.isArray(articles) ? articles : []).filter(draft => draft && !draft.archivedAt)
  const open = active.filter(draft => !draft.publishedAt)
  const todayKey = dayKey(new Date(now))
  const todayStart = localDay(todayKey)
  const all = []

  const scheduled = open
    .map(draft => ({ draft, at: time(draft.scheduledFor) }))
    .filter(row => Number.isFinite(row.at))
    .sort((a, b) => a.at - b.at)
  for (const { draft, at } of scheduled) {
    if (at >= now) continue
    all.push({ id: `overdue:${draft.id}`, kind: 'overdue', label: '过点待确认', title: draft.title, note: '已过点，等你确认是否发出', action: { type: 'schedule', draftId: draft.id } })
  }
  for (const { draft, at } of scheduled) {
    const date = new Date(at)
    if (at < now || dayKey(date) !== todayKey) continue
    all.push({ id: `today:${draft.id}`, kind: 'today', label: '今日要发', title: draft.title, note: `今天 ${pad(date.getHours())}:${pad(date.getMinutes())} 发`, action: { type: 'schedule', draftId: draft.id } })
  }

  const bags = (Array.isArray(placeholders) ? placeholders : [])
    .map(bag => ({ bag, days: Math.round((localDay(bag?.targetDate) - todayStart) / DAY_MS) }))
    .filter(row => Number.isFinite(row.days) && row.days <= BAG_WINDOW_DAYS)
    .sort((a, b) => a.days - b.days)
  for (const { bag, days } of bags) {
    all.push({ id: `bag-due:${bag.id}`, kind: 'bag-due', label: '备稿临期', title: bag.title, note: bagNote(days, bag.type === 'sponsored'), action: { type: 'bag', bagId: bag.id } })
  }

  const flagged = open.filter(draft => (draft.review ?? 0) > 0).sort((a, b) => b.review - a.review)
  for (const draft of flagged) {
    all.push({ id: `review:${draft.id}`, kind: 'review', label: '标红待处理', title: draft.title, note: `${draft.review} 段标红待处理`, action: { type: 'quality', draftId: draft.id } })
  }

  const ready = open.filter(draft => !draft.scheduledFor && isDraftReady(draft))
  if (ready.length) {
    all.push({ id: 'ready', kind: 'ready', label: '就绪未排期', title: ready.length === 1 ? ready[0].title : `${ready.length} 篇已就绪`, note: '还没排期', action: { type: 'schedule' } })
  }

  return { items: all.slice(0, TODAY_LIMIT), total: all.length }
}
