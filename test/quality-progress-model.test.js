import assert from 'node:assert/strict'
import { test } from 'node:test'
import { qualityProgress } from '../client/quality-progress-model.js'

const prev = { round: 1, overall: { human: 52, suspect: 40, ai: 8 }, source: 'pdf', flagged: 6 }
const z = extra => ({ round: 2, source: 'pdf', overall: { human: 68, suspect: 30, ai: 2 }, previous: prev, recovered: 4, flagged: 2, ...extra })

test('第一轮、没有 previous 的旧稿，不显示', () => {
  assert.equal(qualityProgress({ round: 1, previous: null, recovered: 0 }), null)
  assert.equal(qualityProgress({ round: 3, overall: { human: 70 } }), null)
  assert.equal(qualityProgress(undefined), null)
})

test('人工占比上升：给数字和那句话', () => {
  const p = qualityProgress(z())
  assert.deepEqual(p, { fromRound: 1, toRound: 2, human: { from: 52, to: 68 }, rising: true, recovered: 4, remaining: 2, line: '这一轮，读起来更像你了。' })
})

test('全部通过：换成通过那句', () => {
  assert.equal(qualityProgress(z({ flagged: 0 })).line, '这一篇，读起来是你自己了。')
})

test('持平或下降：只给数字，不说话', () => {
  const flat = qualityProgress(z({ overall: { human: 52.5 } }))
  assert.equal(flat.rising, false)
  assert.equal(flat.line, '')
  assert.equal(qualityProgress(z({ overall: { human: 40 } })).line, '')
})

test('口径不同或缺占比：不比占比，只报修好几段', () => {
  const p = qualityProgress(z({ source: 'api' }))
  assert.equal(p.human, null)
  assert.equal(p.recovered, 4)
  assert.equal(p.line, '')
  assert.equal(qualityProgress(z({ overall: null })).human, null)
  assert.equal(qualityProgress(z({ source: 'api', recovered: 0 })), null)
})

test('还剩几段按检测那一刻算，事后点保留或一键处理不会变成全部通过', () => {
  const p = qualityProgress(z({ flagged: 2 }))
  assert.equal(p.remaining, 2)
  assert.equal(p.line, '这一轮，读起来更像你了。')
  assert.equal(qualityProgress(z({ flagged: 0 })).line, '这一篇，读起来是你自己了。')
})
