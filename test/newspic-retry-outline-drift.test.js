// 首轮失败后大纲又改了（增页/删页），或者本机没有任务记录（作品从其他设备同步来）：补绘仍要能把这一版补齐，不能卡在 400 或 partial
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore } from '../src/newspic-store.js'
import { assertWorkDeliverable, retryFailedPages, startRenderJob } from '../src/newspic-jobs.js'

const page = (id, kind = 'list') => ({ id, kind, heading: id, body: `内容${id}`, assetIds: [] })
const outlineOf = ids => ({ rev: 1, title: 't', publishCopy: 'c', tags: [], pages: ids.map(id => page(id)) })

async function setup(failing) {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-retry-drift-'))
  const store = new NewspicStore(root)
  const work = await store.create({ title: 't', outline: outlineOf(['p1', 'p2']) })
  const fail = new Set(failing)
  const renderPage = async ({ page: p }) => {
    if (fail.has(p.id)) throw new Error('限流')
    return { id: p.id, kind: p.kind, heading: p.heading, html: `<div>${p.heading}</div>` }
  }
  const first = await startRenderJob({ root, newspicStore: store, workId: work.id, renderPage })
  assert.equal(first.status, 'partial')
  fail.clear()
  const setOutline = async ids => {
    const cur = await store.get(work.id)
    await store.save(work.id, { expectedRev: cur.rev, patch: { outline: outlineOf(ids) } })
  }
  const retry = () => retryFailedPages({ root, newspicStore: store, workId: work.id, renderPage })
  const deliverable = async () => assertWorkDeliverable(await store.get(work.id, { includeRuns: true }))
  return { root, store, workId: work.id, setOutline, retry, deliverable }
}

test('整版都失败后删掉一页再补绘：不因旧任务里的页已不在大纲而 400', async () => {
  const t = await setup(['p1', 'p2'])
  await t.setOutline(['p1'])
  const res = await t.retry()
  assert.equal(res.status, 'completed')
  assert.equal(await t.deliverable(), true)
})

test('整版都失败后新增一页再补绘：一次补齐，不停在 partial', async () => {
  const t = await setup(['p1', 'p2'])
  await t.setOutline(['p1', 'p2', 'p3'])
  const res = await t.retry()
  assert.equal(res.status, 'completed')
  const detail = await t.store.get(t.workId, { includeRuns: true })
  assert.deepEqual(detail.runs.at(-1).payload.cards.map(c => c.id), ['p1', 'p2', 'p3'])
  assert.equal(await t.deliverable(), true)
})

test('同步来的半成品（本机无任务记录）在大纲新增页后补绘：按版本快照补齐缺页，不 400', async () => {
  const t = await setup(['p2'])
  await t.setOutline(['p1', 'p2', 'p3'])
  rmSync(t.store.jobFile(t.workId))
  rmSync(`${t.store.jobFile(t.workId)}.bak`, { force: true })
  assert.equal(await t.store.readJob(t.workId), null)
  const res = await t.retry()
  assert.equal(res.status, 'completed')
  const detail = await t.store.get(t.workId, { includeRuns: true })
  assert.deepEqual(detail.runs.at(-1).payload.cards.map(c => c.id), ['p1', 'p2'])
  assert.equal(await t.deliverable(), true)
})
