import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore } from '../src/newspic-store.js'
import { planWorkOutline } from '../src/newspic-plan.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const rawOutline = () => ({
  title: '策划中止',
  publishCopy: '文案',
  tags: ['t'],
  pages: [{ id: 'p1', kind: 'cover', heading: '封面', body: '内容', assetIds: [], locked: false }],
})

test('planWorkOutline shouldAbort 为真时不写大纲（调模型前）', async () => {
  const store = new NewspicStore(tmp('ws-np-abort1-'))
  const work = await store.create({ title: '', input: { prompt: '做一套图' } })
  let calls = 0
  await assert.rejects(
    planWorkOutline({ newspicStore: store, workId: work.id, callPlanner: async () => { calls += 1; return rawOutline() }, shouldAbort: async () => true }),
    err => err.code === 'NEWSPIC_PLAN_ABORTED' && err.status === 409,
  )
  const after = await store.get(work.id)
  assert.ok(!after.outline)
  assert.equal(after.status, 'draft')
  assert.equal(calls, 0)
})

test('planWorkOutline shouldAbort 在模型返回后才变真：不写盘', async () => {
  const store = new NewspicStore(tmp('ws-np-abort2-'))
  const work = await store.create({ title: '', input: { prompt: '做一套图' } })
  let aborted = false
  let calls = 0
  await assert.rejects(
    planWorkOutline({
      newspicStore: store,
      workId: work.id,
      callPlanner: async () => { calls += 1; aborted = true; return rawOutline() },
      shouldAbort: async () => aborted,
    }),
    err => err.code === 'NEWSPIC_PLAN_ABORTED',
  )
  const after = await store.get(work.id)
  assert.ok(!after.outline)
  assert.equal(after.status, 'draft')
  assert.equal(calls, 1)
})
