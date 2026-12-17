import test from 'node:test'
import assert from 'node:assert/strict'
import { formatElapsed, plannerSummary, generatingView, heldPlanExit, KIND_LABELS } from '../client/newspic-generating-model.js'

const T0 = 1_000_000
const states = v => v.slots.map(s => s.state)
const pages6 = ['cover', 'list', 'steps', 'compare', 'quote', 'end'].map((kind, i) => ({ id: `p${i + 1}`, kind, heading: `H${i + 1}` }))
const card = id => ({ id, html: '<div/>' })

test('formatElapsed', () => {
  assert.equal(formatElapsed(0), '0:00')
  assert.equal(formatElapsed(84), '1:24')
  assert.equal(formatElapsed(600), '10:00')
})

test('plannerSummary', () => {
  assert.deepEqual(
    plannerSummary({ prompt: '用 @番茄工作法 讲三点', pageCount: 'auto', refs: [{}, {}], brandId: 'b1' }, '暖调杂志'),
    { quote: '用 番茄工作法 讲三点', chips: ['暖调杂志', '页数 AI 决定', '末页署名', '2 份素材'] },
  )
  const long = plannerSummary({ prompt: 'a'.repeat(81) })
  assert.equal(long.quote.length, 81)
  assert.ok(long.quote.endsWith('…'))
  assert.equal(plannerSummary({ prompt: '', refs: [{}, {}, {}] }).quote, '根据 3 份素材策划')
  assert.deepEqual(plannerSummary({ pageCount: 6 }).chips, ['自动风格', '6 页'])
})

test('策划中：空白页与用时', () => {
  const job = { phase: 'planning', status: 'running', startedAt: T0 }
  let v = generatingView({ work: { input: { pageCount: 'auto' }, jobs: { active: job } }, nowMs: T0 + 17000 })
  assert.equal(v.stage, 'plan')
  assert.equal(v.slots.length, 4)
  assert.ok(v.slots.every(s => s.state === 'blank'))
  assert.equal(v.elapsedSec, 17)
  v = generatingView({ work: { input: { pageCount: 6 }, jobs: { active: job } }, nowMs: T0 })
  assert.equal(v.slots.length, 6)
})

test('出图中', () => {
  const job = {
    phase: 'rendering', status: 'running', runId: 'r1', startedAt: T0, planStartedAt: T0 - 30000,
    pages: { p1: { state: 'ready' }, p2: { state: 'ready' }, p3: { state: 'ready' }, p4: { state: 'pending' }, p5: { state: 'pending' }, p6: { state: 'pending' } },
  }
  const work = { outline: { pages: pages6 }, jobs: { active: job } }
  const runs = [{ id: 'r1', payload: JSON.stringify({ cards: [card('p1'), card('p2'), card('p3')] }) }]
  const v = generatingView({ work, runs, nowMs: T0 + 10000 })
  assert.equal(v.stage, 'draw')
  assert.deepEqual(states(v), ['done', 'done', 'done', 'drawing', 'drawing', 'queued'])
  assert.equal(v.doneCount, 3)
  assert.equal(v.total, 6)
  assert.equal(v.slots[1].kindLabel, KIND_LABELS.list)
  assert.equal(v.slots[0].card.id, 'p1')
  assert.equal(v.elapsedSec, 40)
})

test('图片页恒完成', () => {
  const pages = [{ id: 'p1', kind: 'cover' }, { id: 'p2', imagePage: { hash: 'h', url: 'u' } }]
  const job = { phase: 'rendering', status: 'running', runId: 'r1', startedAt: T0, pages: { p1: { state: 'pending' }, p2: { state: 'pending' } } }
  const v = generatingView({ work: { outline: { pages }, jobs: { active: job } }, nowMs: T0 })
  assert.deepEqual(states(v), ['drawing', 'done'])
})

test('部分失败', () => {
  const job = {
    phase: 'rendering', status: 'partial', runId: 'r1', startedAt: T0, finishedAt: T0 + 5000,
    pages: { p1: { state: 'ready' }, p2: { state: 'ready' }, p3: { state: 'ready' }, p4: { state: 'failed', error: '模型超时' }, p5: { state: 'ready' }, p6: { state: 'ready' } },
  }
  const runs = [{ id: 'r1', payload: { cards: pages6.filter(p => p.id !== 'p4').map(p => card(p.id)) } }]
  const v = generatingView({ work: { outline: { pages: pages6 }, jobs: { active: job } }, runs, nowMs: T0 + 99999 })
  assert.equal(v.stage, 'fail')
  assert.equal(v.failedCount, 1)
  assert.equal(v.slots[3].state, 'failed')
  assert.equal(v.slots[3].error, '模型超时')
})

test('无任务的 error 作品不抛错', () => {
  const work = { status: 'error', activeRunId: 'r1', outline: { pages: pages6.slice(0, 3) } }
  const runs = [{ id: 'r1', payload: { cards: [card('p1'), card('p2')] } }]
  const v = generatingView({ work, runs, nowMs: T0 })
  assert.equal(v.stage, 'fail')
  assert.deepEqual(states(v), ['done', 'done', 'failed'])
})

test('策划失败与中断', () => {
  const mk = job => generatingView({ work: { input: {}, jobs: { active: job } }, nowMs: T0 })
  let v = mk({ phase: 'planning', status: 'failed', error: 'X', startedAt: T0 })
  assert.equal(v.stage, 'planfail')
  assert.equal(v.error, 'X')
  v = mk({ phase: 'planning', status: 'interrupted', startedAt: T0 })
  assert.equal(v.stage, 'planfail')
  assert.equal(v.error, '策划被中断（应用重启了）')
})

test('local 与用时定格', () => {
  const job = { phase: 'rendering', status: 'completed', runId: 'r1', startedAt: T0, finishedAt: T0 + 60000, pages: { p1: { state: 'ready' }, p2: { state: 'pending' } } }
  const work = { outline: { pages: pages6.slice(0, 2) }, jobs: { active: job } }
  const v = generatingView({ work, nowMs: T0 + 900000, local: 'done' })
  assert.equal(v.stage, 'done')
  assert.ok(v.slots.every(s => s.state === 'done'))
  assert.equal(v.elapsedSec, 60)
  assert.equal(generatingView({ work, nowMs: T0, local: 'cancelled' }).stage, 'cancelled')
})

test('取消的任务用 cancelledAt 定格', () => {
  const job = { phase: 'rendering', status: 'cancelled', runId: 'r1', startedAt: T0, cancelledAt: T0 + 20000, pages: { p1: { state: 'ready' }, p2: { state: 'pending' } } }
  const v = generatingView({ work: { outline: { pages: pages6.slice(0, 2) }, jobs: { active: job } }, nowMs: T0 + 500000 })
  assert.equal(v.stage, 'cancelled')
  assert.equal(v.elapsedSec, 20)
})

test('服务端时间戳是 ISO 字符串：用时照样走', () => {
  const iso = ms => new Date(ms).toISOString()
  const T = Date.parse('2026-12-16T08:00:00.000Z')
  let v = generatingView({ work: { jobs: { active: { phase: 'planning', status: 'running', startedAt: iso(T) } } }, nowMs: T + 17000 })
  assert.equal(v.elapsedSec, 17)
  v = generatingView({ work: { jobs: { active: { phase: 'rendering', status: 'completed', startedAt: iso(T), planStartedAt: iso(T - 30000), finishedAt: iso(T + 54000) } } }, nowMs: T + 999999 })
  assert.equal(v.elapsedSec, 84)
})

test('策划阶段结局：取消不算策划失败；大纲已写就回大纲，取消且无大纲回输入框', () => {
  const plan = (status, outline) => ({ input: {}, ...(outline ? { outline: { pages: pages6.slice(0, 2) } } : {}), jobs: { active: { phase: 'planning', status, startedAt: T0, cancelledAt: T0 + 5000 } } })
  assert.notEqual(generatingView({ work: plan('cancelled'), nowMs: T0 }).stage, 'planfail')
  assert.equal(heldPlanExit(plan('cancelled')), 'composer')
  assert.equal(heldPlanExit(plan('cancelled', true)), 'outline')
  assert.equal(heldPlanExit(plan('interrupted', true)), 'outline')
  assert.equal(heldPlanExit(plan('failed', true)), 'outline')
  assert.equal(heldPlanExit(plan('failed')), null)
  assert.equal(heldPlanExit(plan('running', true)), null)
  assert.equal(heldPlanExit({ outline: { pages: pages6 }, jobs: { active: { phase: 'rendering', status: 'cancelled' } } }), null)
  assert.equal(heldPlanExit({ input: {} }), null)
})

test('已存下的上游原始 JSON 报错：策划失败与单页失败都显示白话', () => {
  const raw = '{"type":"error","error":{"type":"invalid_request_error","message":"output new_sensitive (1027)"}}'
  const plan = generatingView({ work: { input: {}, jobs: { active: { phase: 'planning', status: 'failed', error: raw, startedAt: T0 } } }, nowMs: T0 })
  assert.equal(plan.error, '上游模型内容风控拦截（1027），建议点击重试、微调措辞或切换其他模型')
  const job = { phase: 'rendering', status: 'partial', runId: 'r1', startedAt: T0, pages: { p1: { state: 'ready' }, p2: { state: 'failed', error: `第 2 页设计失败：${raw}` } } }
  const v = generatingView({ work: { outline: { pages: pages6.slice(0, 2) }, jobs: { active: job } }, runs: [{ id: 'r1', payload: { cards: [card('p1')] } }], nowMs: T0 })
  assert.equal(v.slots[1].error, '第 2 页设计失败：上游模型内容风控拦截（1027），建议点击重试、微调措辞或切换其他模型')
})
