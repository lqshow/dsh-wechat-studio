import assert from 'node:assert/strict'
import test from 'node:test'
import { buildDraftContext, CONTEXT_LESSON_LIMIT, CONTEXT_SEED_PREFIX } from '../client/insights-context-model.js'

// 一份有完整发表后 7 天数据的明细，每天阅读 reads。
function detail(key, { draftId = null, topic = '', reads = 100, opening = `${key} 的开头`, publishedAt = '2026-11-01', days = 7 } = {}) {
  const daily = Array.from({ length: days }, (_, index) => {
    const date = new Date(`${publishedAt}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + index)
    return { channel: '全部', date: date.toISOString().slice(0, 10), reads, shares: 1 }
  })
  return { key, title: `标题 ${key}`, articleKey: `row-${key}`, draftId, topic, publishedAt, importedAt: `2026-11-20T00:00:0${key.length}Z`, daily, draftContext: opening ? { opening } : null }
}
const attempt = (id, sourceKey, draftId, result = null, action = `改法 ${id}`) => ({ id, sourceKey, action, draftId, result })

test('没有稿件、没有复盘、没有相关条目时返回 null', () => {
  assert.equal(buildDraftContext(), null)
  assert.equal(buildDraftContext({ draftId: 'a1' }), null)
  assert.equal(buildDraftContext({ draftId: 'a1', insights: { details: [], experiments: [] } }), null)
  assert.equal(buildDraftContext({ insights: { experiments: [attempt('e1', 'src', 'a1')] } }), null)
  // 只有「继续观察」的结论、或别的稿件的未结论尝试，都不算。
  assert.equal(buildDraftContext({ draftId: 'a1', insights: { experiments: [attempt('e1', 'src', 'a2', 'observe'), attempt('e2', 'src', 'a2')] } }), null)
})

test('这篇要试：只取关联本稿且未下结论的尝试，保持原顺序', () => {
  const insights = {
    details: [detail('src')],
    experiments: [attempt('e1', 'src', 'a1'), attempt('e2', 'src', 'a2'), attempt('e3', 'gone', 'a1'), attempt('e4', 'src', 'a1', null, '  ')],
  }
  const result = buildDraftContext({ draftId: 'a1', insights })
  assert.deepEqual(result.attempts, [
    { id: 'e1', action: '改法 e1', sourceKey: 'src', sourceTitle: '标题 src' },
    { id: 'e3', action: '改法 e3', sourceKey: 'gone', sourceTitle: '' },
  ])
  assert.deepEqual(result.lessons, [])
  assert.equal(result.opening, null)
})

test('之前的结论：值得再试排在到此为止前，最多 3 条，不含本稿和继续观察', () => {
  const insights = {
    details: [detail('src')],
    experiments: [
      attempt('s1', 'src', 'b1', 'stop'), attempt('r1', 'src', 'b2', 'repeat'), attempt('o1', 'src', 'b3', 'observe'),
      attempt('r2', 'src', 'b4', 'repeat'), attempt('mine', 'src', 'a1', 'repeat'), attempt('s2', 'src', 'b5', 'stop'), attempt('r3', 'gone', null, 'repeat'),
    ],
  }
  const result = buildDraftContext({ draftId: 'a1', insights })
  assert.equal(CONTEXT_LESSON_LIMIT, 3)
  assert.deepEqual(result.lessons.map(item => item.id), ['r1', 'r2', 'r3'])
  assert.deepEqual(result.lessons[0], { id: 'r1', action: '改法 r1', result: 'repeat', sourceKey: 'src', sourceTitle: '标题 src' })
  assert.equal(result.lessons[2].sourceTitle, '')
  assert.deepEqual(result.attempts, [])
  assert.equal(result.opening, null)
})

test('同题材开头：取同题材里 7 天阅读最高、有开头、不是本稿的一篇', () => {
  const insights = {
    details: [
      detail('src', { topic: '实测', reads: 100 }),
      detail('best', { topic: '实测', reads: 300 }),
      detail('self', { topic: '实测', reads: 900, draftId: 'a1' }),
      detail('noopen', { topic: '实测', reads: 800, opening: '' }),
      detail('short', { topic: '实测', reads: 700, days: 3 }),
      detail('other', { topic: '教程', reads: 999 }),
    ],
    experiments: [attempt('e1', 'src', 'a1')],
  }
  assert.deepEqual(buildDraftContext({ draftId: 'a1', insights }).opening, { topic: '实测', title: '标题 best', reads: 2100, text: 'best 的开头' })
  // 同题材只有来源自己时，用来源自己的开头。
  insights.details = [detail('src', { topic: '实测', reads: 100 })]
  assert.deepEqual(buildDraftContext({ draftId: 'a1', insights }).opening, { topic: '实测', title: '标题 src', reads: 700, text: 'src 的开头' })
})

test('同题材开头：第一条尝试的来源没有题材时，用下一条尝试的来源', () => {
  const insights = {
    details: [detail('plain'), detail('tagged', { topic: '实测', reads: 50 })],
    experiments: [attempt('e1', 'plain', 'a1'), attempt('e2', 'tagged', 'a1')],
  }
  assert.equal(buildDraftContext({ draftId: 'a1', insights }).opening.title, '标题 tagged')
})

test('残缺数据：缺字段的明细和空条目不抛错', () => {
  const insights = {
    details: [null, { key: 'src', title: '标题 src', topic: '实测' }, { key: 'nodate', topic: '实测', daily: [] }, detail('ok', { topic: '实测' })],
    experiments: [null, { id: 'e1', sourceKey: 'src', draftId: 'a1' }, attempt('e2', 'src', 'a1'), attempt('e3', 'ok', 'a1')],
  }
  const result = buildDraftContext({ draftId: 'a1', insights })
  assert.deepEqual(result.attempts.map(item => item.id), ['e2', 'e3'])
  assert.equal(result.attempts[0].sourceTitle, '标题 src')
  assert.equal(result.opening.title, '标题 ok')
  assert.equal(buildDraftContext({ draftId: 'a1', insights: { details: 'x', experiments: {} } }), null)
})

test('填入对话框的前缀文案固定', () => {
  assert.equal(CONTEXT_SEED_PREFIX, '按复盘里记下的改法调整本篇：')
})
