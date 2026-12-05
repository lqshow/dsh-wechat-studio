// 稿面首页「今日台」的纯函数模型：把排期、质检、备稿、复盘四处的待办收成一个有序列表。
import { dayKey } from '../src/schedule-time.js'
import { articleWindow } from './article-score.js'
import { draftFamilyKey, isDraftReady } from './draft-home-model.js'

export const TODAY_LIMIT = 6

/** 把不需要先发请求的动作转成 setState 补丁；bag、quality 由组件另行处理，返回 null。 */
export function todayJump(action) {
  if (action?.type === 'schedule') return { module: 'schedule', scheduleLocateId: action.draftId ?? null }
  if (action?.type === 'insights') return { module: 'insights', insightsOpen: null }
  if (action?.type === 'insights-detail') {
    return { module: 'insights', insightsOpen: { key: action.key, section: 'score', experiment: action.experimentId ?? null } }
  }
  return null
}

const DAY_MS = 86400000
const BAG_WINDOW_DAYS = 3
const DATA_MIN_DAYS = 7
const DATA_MAX_DAYS = 30
const pad = value => String(value).padStart(2, '0')
const time = value => (value ? Date.parse(value) : Number.NaN)
const week = detail => (Array.isArray(detail?.daily) ? articleWindow(detail, 7) : null)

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
 * 汇总今日台条目。优先级：过点 → 今日要发 → 备稿临期 → 标红 → 就绪未排期 → 待导数据 → 尝试待结论。
 * 复盘视图为空或缺字段时，只是没有后两类。
 * @param {{ articles?: Array<object>, placeholders?: Array<object>, insights?: object | null, now?: number }} input
 * @returns {Array<{ id: string, kind: string, label: string, title: string, note: string, time?: string, action: object }>}
 */
function collectToday({ articles, placeholders, insights = null, now = Date.now() } = {}, { individualReady = false } = {}) {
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
    all.push({ id: `today:${draft.id}`, kind: 'today', label: '今日要发', title: draft.title, time: `${pad(date.getHours())}:${pad(date.getMinutes())}`, note: `今天 ${pad(date.getHours())}:${pad(date.getMinutes())} 发`, action: { type: 'schedule', draftId: draft.id } })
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
  if (individualReady) {
    for (const draft of ready) {
      all.push({ id: `ready:${draft.id}`, kind: 'ready', label: '就绪未排期', title: draft.title, note: '还没排期', action: { type: 'schedule', draftId: draft.id } })
    }
  } else if (ready.length) {
    all.push({ id: 'ready', kind: 'ready', label: '就绪未排期', title: ready.length === 1 ? ready[0].title : `${ready.length} 篇已就绪`, note: '还没排期', action: { type: 'schedule' } })
  }

  const rows = Array.isArray(insights?.articles) ? insights.articles : []
  const details = Array.isArray(insights?.details) ? insights.details : []
  const experiments = Array.isArray(insights?.experiments) ? insights.experiments : []

  // 只催趋势表里认得的稿件：标题没对上时用户无从补齐，宁可漏报。
  const known = new Set(rows.map(row => row?.articleId).filter(Boolean))
  const detailed = new Set(details.map(item => item?.draftId).filter(Boolean))
  const stale = active
    .map(draft => ({ draft, at: time(draft.publishedAt) }))
    .filter(({ draft, at }) => Number.isFinite(at) && now - at >= DATA_MIN_DAYS * DAY_MS && now - at <= DATA_MAX_DAYS * DAY_MS
      && known.has(draft.id) && !detailed.has(draft.id))
    .sort((a, b) => a.at - b.at)
  for (const { draft } of stale) {
    all.push({ id: `needs-data:${draft.id}`, kind: 'needs-data', label: '待导数据', title: draft.title, note: '发布满 7 天，还没导入单篇明细', action: { type: 'insights' } })
  }

  // 新稿明细的挑选规则与 client/insights.jsx 的 ExperimentCard 保持一致。
  for (const item of experiments) {
    if (!item || item.result || !item.draftId) continue
    const source = details.find(row => row?.key === item.sourceKey)
    if (!source || !week(source)) continue
    const next = details.some(row => row?.draftId === item.draftId && row.key !== source.key
      && (!source.publishedAt || row.publishedAt >= source.publishedAt) && week(row))
    if (!next) continue
    all.push({ id: `experiment:${item.id}`, kind: 'experiment', label: '尝试待结论', title: item.action, note: '新稿数据齐了，可以下结论', action: { type: 'insights-detail', key: source.key, experimentId: item.id } })
  }

  return all
}

export function buildToday(input) {
  const all = collectToday(input)
  return { items: all.slice(0, TODAY_LIMIT), total: all.length }
}

const PROOF_BUCKETS = [
  ['overdue', 'warn', '篇过了发出时间，等你确认'],
  ['today', 'calm', '篇今天要发'],
  ['review', 'warn', '篇标红待处理'],
  ['bag-due', 'warn', '份备稿临期'],
  ['ready', 'calm', '篇就绪未排期'],
  ['needs-data', 'calm', '篇待导数据'],
  ['experiment', 'calm', '项尝试待结论'],
]

export function summarizeTodayProof(input) {
  const all = collectToday(input, { individualReady: true })
  const groups = []
  const buckets = []
  for (const [id, tone, text] of PROOF_BUCKETS) {
    const entries = all.filter(item => item.kind === id)
    if (!entries.length) continue
    const families = new Map()
    const items = []
    for (const entry of entries) {
      const name = id === 'overdue' ? draftFamilyKey(entry.title) : ''
      const family = families.get(name)
      if (family) {
        family.copies.push(entry)
        family.copyCount += 1
      } else if (name) {
        const item = { ...entry, copies: [], copyCount: 0 }
        families.set(name, item)
        items.push(item)
      } else {
        items.push(entry)
      }
    }
    groups.push({ id, label: entries[0].label, items })
    buckets.push({ id, tone, count: entries.length, text })
  }
  return { total: all.length, buckets: buckets.slice(0, 3), groups }
}

/** 首页大字那句话，分两半；rest 可能为空字符串。 */
export function todayHeadline({ items = [], total = 0 } = {}) {
  const first = items[0]
  const rest = total > 1 ? `还有 ${total - 1} 件事等你处理。` : '其余都已就绪。'
  if (first?.kind === 'overdue') return { lead: '有一篇已经过了发出时间，', rest }
  if (first?.kind === 'today') return { lead: `今天 ${first.time} 有一篇要发，`, rest }
  if (total > 0) return { lead: `有 ${total} 件事等你处理。`, rest: '' }
  return { lead: '今天没有要赶的事。', rest: '' }
}

/** 条目前小圆点的样式。 */
export function todayTone(kind) {
  if (kind === 'overdue' || kind === 'today') return 'ink'
  if (kind === 'review' || kind === 'bag-due') return 'bad'
  return 'hollow'
}
