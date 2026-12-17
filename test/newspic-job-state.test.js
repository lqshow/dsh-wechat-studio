// 渲染任务状态拆出 work.json：本机专属、不抖动修订号、不随同步漂移到其他设备。
import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isHostLocal } from '../src/backup.js'
import { NewspicStore } from '../src/newspic-store.js'
import {
  assertWorkDeliverable,
  reconcileInterruptedWorkJobs,
  retryFailedPages,
  startRenderJob,
} from '../src/newspic-jobs.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const outline = () => ({
  rev: 1,
  title: '任务拆分',
  pages: [
    { id: 'p1', kind: 'cover', heading: '一', body: 'a', assetIds: [] },
    { id: 'p2', kind: 'list', heading: '二', body: 'b', assetIds: [] },
  ],
})
const card = page => ({ id: page.id, heading: page.heading, html: `<div>${page.id}</div>` })
const readDiskWork = (root, id) => JSON.parse(readFileSync(join(root, 'newspic', 'works', id, 'work.json'), 'utf8'))

function gatedRender() {
  let release
  let entered
  const gate = new Promise(r => { release = r })
  const started = new Promise(r => { entered = r })
  const renderPage = async ({ page }) => {
    if (page.id === 'p1') { entered(); await gate }
    return card(page)
  }
  return { renderPage, release: () => release(), started }
}

test('生成过程中客户端按原修订号保存不再 409，任务写回不推进修订号', async () => {
  const root = tmp('ws-np-jobstate-rev-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: 't', outline: outline() })
  const g = gatedRender()
  const job = startRenderJob({ root, newspicStore: store, workId: work.id, renderPage: g.renderPage, concurrency: 1 })
  await g.started

  const live = await store.get(work.id)
  assert.equal(live.status, 'generating')
  assert.equal(live.jobs.active.status, 'running')
  const listed = (await store.list()).items.find(i => i.id === work.id)
  assert.equal(listed.jobStatus, 'running')
  assert.equal(listed.status, 'generating')

  const edited = await store.save(work.id, { expectedRev: work.rev, patch: { title: '改名' } })
  g.release()
  const outcome = await job
  assert.equal(outcome.status, 'completed')
  // 任务收尾后，客户端拿着自己最后一次保存的修订号继续编辑仍成立
  await store.save(work.id, { expectedRev: edited.rev, patch: { title: '再改' } })
})

test('任务状态只落在本机 .jobs 下，work.json 与索引不含任务字段', async () => {
  const root = tmp('ws-np-jobstate-local-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: 't', outline: outline() })
  await startRenderJob({ root, newspicStore: store, workId: work.id, renderPage: async ({ page }) => card(page) })

  const disk = readDiskWork(root, work.id)
  assert.equal(disk.jobs, undefined)
  assert.equal(disk.status, 'editing')
  const idx = JSON.parse(readFileSync(join(root, 'newspic', 'index.json'), 'utf8'))
  assert.equal(idx.items[work.id].jobStatus, undefined)
  assert.ok(existsSync(join(root, '.jobs', 'newspic-works', `${work.id}.json`)))
  assert.equal(isHostLocal(`.jobs/newspic-works/${work.id}.json`), true)
  assert.equal((await store.get(work.id)).jobs.active.status, 'completed')
})

test('同步到另一台设备的作品不会被误判为中断；本机孤儿任务照常标记中断', async () => {
  const rootA = tmp('ws-np-jobstate-a-')
  const storeA = new NewspicStore(rootA)
  const work = await storeA.create({ title: 't', outline: outline() })
  const g = gatedRender()
  const job = startRenderJob({ root: rootA, newspicStore: storeA, workId: work.id, renderPage: g.renderPage, concurrency: 1 })
  await g.started

  // 设备 B 只拿到同步的 newspic/ 目录（.jobs 为本机专属不随同步）
  const rootB = tmp('ws-np-jobstate-b-')
  cpSync(join(rootA, 'newspic'), join(rootB, 'newspic'), { recursive: true })
  const storeB = new NewspicStore(rootB)
  assert.equal((await reconcileInterruptedWorkJobs({ root: rootB, newspicStore: storeB })).interruptedCount, 0)
  assert.notEqual((await storeB.get(work.id)).status, 'error')

  g.release()
  await job
})

test('无租约的本机 running 任务被标记中断且作品落为 error 状态', async () => {
  const root = tmp('ws-np-jobstate-orphan-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: 't', outline: outline() })
  await store.updateJob(work.id, () => ({
    id: 'orphan', runId: 'run_x', status: 'running', cancelled: false,
    pages: { p1: { state: 'ready' }, p2: { state: 'pending' } }, completedPages: 1, totalPages: 2,
  }))
  assert.equal((await reconcileInterruptedWorkJobs({ root, newspicStore: store })).interruptedCount, 1)
  const after = await store.get(work.id)
  assert.equal(after.jobs.active.status, 'interrupted')
  assert.equal(after.status, 'error')
  assert.equal(readDiskWork(root, work.id).status, 'error')
})

test('正在生成的版本拒绝客户端整版覆盖与删除', async () => {
  const root = tmp('ws-np-jobstate-guard-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: 't', outline: outline() })
  const g = gatedRender()
  const job = startRenderJob({ root, newspicStore: store, workId: work.id, renderPage: g.renderPage, concurrency: 1 })
  await g.started
  const { runId } = (await store.get(work.id)).jobs.active
  const latest = await store.get(work.id)
  await assert.rejects(
    () => store.saveRun(work.id, { expectedRev: latest.rev, run: { id: runId, payload: { cards: [] } } }),
    { status: 409, code: 'NEWSPIC_RUN_GENERATING' },
  )
  await assert.rejects(
    () => store.deleteRun(work.id, { expectedRev: latest.rev, runId }),
    { status: 409, code: 'NEWSPIC_RUN_GENERATING' },
  )
  g.release()
  await job
})

test('设备 B 没有任务文件：部分失败作品仍禁止交付，补绘按版本缺页推导', async () => {
  const rootA = tmp('ws-np-jobstate-partial-a-')
  const storeA = new NewspicStore(rootA)
  const work = await storeA.create({ title: 't', outline: outline() })
  const first = await startRenderJob({
    root: rootA,
    newspicStore: storeA,
    workId: work.id,
    renderPage: async ({ page }) => { if (page.id === 'p2') throw new Error('超时'); return card(page) },
  })
  assert.equal(first.status, 'partial')

  const rootB = tmp('ws-np-jobstate-partial-b-')
  cpSync(join(rootA, 'newspic'), join(rootB, 'newspic'), { recursive: true })
  const storeB = new NewspicStore(rootB)
  const detailB = await storeB.get(work.id, { includeRuns: true })
  assert.equal(detailB.status, 'error')
  assert.throws(() => assertWorkDeliverable(detailB), { status: 409, code: 'WORK_INCOMPLETE' })

  const called = []
  const retried = await retryFailedPages({
    root: rootB,
    newspicStore: storeB,
    workId: work.id,
    renderPage: async ({ page }) => { called.push(page.id); return card(page) },
  })
  assert.equal(retried.status, 'completed')
  assert.deepEqual(called, ['p2'])
  const done = await storeB.get(work.id, { includeRuns: true })
  assert.equal(done.status, 'editing')
  assert.equal(assertWorkDeliverable(done), true)
})

test('删掉出图失败的 AI 新页后作品可交付，无目标补绘同时收尾任务', async () => {
  const root = tmp('ws-np-jobstate-drop-failed-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: 't', outline: outline() })
  const first = await startRenderJob({ root, newspicStore: store, workId: work.id, renderPage: async ({ page }) => card(page) })
  assert.equal(first.status, 'completed')

  // 画布加一页 AI 新页（占位卡无 HTML），只出这一页且失败
  const run = await store.getRun(work.id, first.runId)
  run.outlineSnapshot.pages.push({ id: 'p3', kind: 'list', heading: '', body: 'new', assetIds: [] })
  run.payload.cards.push({ id: 'p3', heading: '', lines: [], html: '' })
  await store.saveRun(work.id, { expectedRev: (await store.get(work.id)).rev, run })
  const failed = await startRenderJob({
    root, newspicStore: store, workId: work.id, runId: first.runId, targetPageIds: ['p3'],
    renderPage: async () => { throw new Error('超时') },
  })
  assert.equal(failed.status, 'partial')
  assert.equal((await store.get(work.id)).status, 'error')

  // 用户删掉这页
  const run2 = await store.getRun(work.id, first.runId)
  run2.outlineSnapshot.pages = run2.outlineSnapshot.pages.filter(p => p.id !== 'p3')
  run2.payload.cards = run2.payload.cards.filter(c => c.id !== 'p3')
  await store.saveRun(work.id, { expectedRev: (await store.get(work.id)).rev, run: run2 })
  assert.equal(assertWorkDeliverable(await store.get(work.id, { includeRuns: true })), true)

  const called = []
  const retried = await retryFailedPages({
    root, newspicStore: store, workId: work.id,
    renderPage: async ({ page }) => { called.push(page.id); return card(page) },
  })
  assert.equal(retried.status, 'completed')
  assert.deepEqual(called, [])
  const done = await store.get(work.id, { includeRuns: true })
  assert.equal(done.status, 'editing')
  assert.equal(done.jobs.active.status, 'completed')
  assert.equal(assertWorkDeliverable(done), true)
})
