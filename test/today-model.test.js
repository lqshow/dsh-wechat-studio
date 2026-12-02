import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildToday, TODAY_LIMIT } from '../client/today-model.js'

const now = new Date(2026, 11, 2, 10, 0).getTime() // 本地 2026-12-02 10:00
const at = (d, h = 20) => new Date(2026, 11, d, h, 0).toISOString()
const ready = { done: 5, total: 5 }
const half = { done: 2, total: 5 }
const draft = (id, extra = {}) => ({ id, title: `稿 ${id}`, readiness: half, review: 0, archivedAt: null, scheduledFor: null, publishedAt: null, ...extra })

test('过点与今日排期按时间升序排在最前', () => {
  const { items } = buildToday({ now, articles: [
    draft('t', { scheduledFor: at(2, 20) }),
    draft('o2', { scheduledFor: at(1, 20) }),
    draft('o1', { scheduledFor: at(1, 8) }),
    draft('later', { scheduledFor: at(3, 20) }),
  ] })
  assert.deepEqual(items.map(i => i.id), ['overdue:o1', 'overdue:o2', 'today:t'])
  assert.deepEqual(items.map(i => i.label), ['过点待确认', '过点待确认', '今日要发'])
  assert.equal(items[0].note, '已过点，等你确认是否发出')
  assert.equal(items[2].note, '今天 20:00 发')
  assert.deepEqual(items[0].action, { type: 'schedule', draftId: 'o1' })
})

test('标红按段数降序，就绪未排期合并成一条', () => {
  const { items } = buildToday({ now, articles: [
    draft('r1', { review: 2 }), draft('r2', { review: 5 }),
    draft('g1', { readiness: ready }), draft('g2', { readiness: ready }),
    draft('g3', { readiness: ready, scheduledFor: at(9) }),
  ] })
  assert.deepEqual(items.map(i => i.id), ['review:r2', 'review:r1', 'ready'])
  assert.deepEqual(items.map(i => i.label), ['标红待处理', '标红待处理', '就绪未排期'])
  assert.equal(items[0].note, '5 段标红待处理')
  assert.deepEqual(items[0].action, { type: 'quality', draftId: 'r2' })
  assert.equal(items[2].title, '2 篇已就绪')
  assert.equal(items[2].note, '还没排期')
  assert.deepEqual(items[2].action, { type: 'schedule' })
})

test('只有一篇就绪时标题用稿件标题', () => {
  const { items } = buildToday({ now, articles: [draft('g1', { readiness: ready })] })
  assert.equal(items[0].title, '稿 g1')
})

test('备稿占位：三天内与已过期才提醒，商单带前缀', () => {
  const bag = (id, targetDate, type = 'topic') => ({ id, title: `袋 ${id}`, type, targetDate })
  const { items } = buildToday({ now, articles: [], placeholders: [
    bag('far', '2026-12-06'), bag('soon', '2026-12-05', 'sponsored'), bag('today', '2026-12-02'), bag('late', '2026-11-30'),
  ] })
  assert.deepEqual(items.map(i => i.id), ['bag-due:late', 'bag-due:today', 'bag-due:soon'])
  assert.equal(items[0].label, '备稿临期')
  assert.equal(items[0].note, '目标日已过 2 天')
  assert.equal(items[1].note, '目标日就是今天')
  assert.equal(items[2].note, '商单 · 还有 3 天到目标日')
  assert.deepEqual(items[2].action, { type: 'bag', bagId: 'soon' })
})

test('归档、已发布、坏日期都不产生条目，也不抛错', () => {
  const { items, total } = buildToday({ now, insights: null, articles: [
    draft('a', { archivedAt: at(1), scheduledFor: at(1), review: 3 }),
    draft('p', { publishedAt: at(1), scheduledFor: at(1), review: 3 }),
    draft('bad', { scheduledFor: 'not-a-date' }),
  ], placeholders: [{ id: 'x', title: 'x', type: 'topic', targetDate: 'oops' }] })
  assert.deepEqual(items, [])
  assert.equal(total, 0)
})

test('超过上限时截断并保留总数', () => {
  const articles = Array.from({ length: 9 }, (_, i) => draft(`o${i}`, { scheduledFor: at(1, i + 1) }))
  const { items, total } = buildToday({ now, articles })
  assert.equal(TODAY_LIMIT, 6)
  assert.equal(items.length, 6)
  assert.equal(total, 9)
})

test('缺省参数可用', () => {
  assert.deepEqual(buildToday({}), { items: [], total: 0 })
})
