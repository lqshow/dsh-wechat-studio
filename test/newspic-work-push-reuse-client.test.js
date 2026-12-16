import test from 'node:test'
import assert from 'node:assert/strict'
import { computeNewspicCardKey } from '../src/derive-shared.js'
import { planNewspicIncrementalPush, workRunNewspicReceipt } from '../client/xhs-editor-model.js'

const APP = 'wx1234567890abcdef'
const cards = [{ id: 'p1', kind: 'cover', heading: '封面', lines: [], html: '<div>封面</div>' }, { id: 'p2', kind: 'end', heading: '尾页', lines: [], html: '<div>尾页</div>' }]
const keyOf = i => computeNewspicCardKey({ card: cards[i], index: i, total: cards.length, deckStyle: 'tech' })

test('a work run picks up its card receipts from work.deliveries, so unchanged pages are reused', () => {
  const work = {
    id: 'nw_1',
    deliveries: {
      a: { runId: 'run_1', appId: APP, mediaId: 'draft_1', status: 'succeeded', legacy: false, pushedAt: '2026-12-01T00:00:00.000Z', cardReceipts: [{ cardKey: keyOf(0), mediaId: 'img_1' }] },
      b: { runId: 'run_2', appId: APP, mediaId: 'draft_2', status: 'succeeded', legacy: false, pushedAt: '2026-12-02T00:00:00.000Z', cardReceipts: [] },
    },
  }
  const receipt = workRunNewspicReceipt(work, 'run_1')
  assert.equal(receipt.mediaId, 'draft_1')
  const plan = planNewspicIncrementalPush({ cards, run: { id: 'run_1', wechatNewspic: receipt }, mpAppId: APP, deckStyle: 'tech' })
  assert.deepEqual(plan.items.map(i => i.reused), [true, false])
  assert.equal(plan.items[0].saved.mediaId, 'img_1')
})

test('legacy-only receipts are not offered for reuse (the server cannot update them)', () => {
  const work = { id: 'nw_1', deliveries: { a: { runId: 'run_1', appId: null, mediaId: 'old', status: 'succeeded', legacy: true, cardReceipts: {} } } }
  assert.equal(workRunNewspicReceipt(work, 'run_1'), null)
  assert.equal(workRunNewspicReceipt({ id: 'nw_2' }, 'run_1'), null)
})
