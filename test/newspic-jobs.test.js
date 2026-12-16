import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore } from '../src/newspic-store.js'
import { acquireJobLeaseSync, readActiveJobLeaseSync } from '../src/job-lease.js'
import {
  NEWSPIC_JOB_SCOPE,
  assertWorkDeliverable,
  canApply,
  cancelRenderJob,
  failRenderJob,
  reconcileInterruptedWorkJobs,
  retryFailedPages,
  startRenderJob,
} from '../src/newspic-jobs.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

function sampleOutline() {
  return {
    rev: 1,
    title: '渐进渲染测试',
    publishCopy: '测试发布文案',
    tags: ['测试'],
    pages: [
      { id: 'p1', kind: 'cover', heading: '第1页', body: '内容1', assetIds: [] },
      { id: 'p2', kind: 'list', heading: '第2页', body: '内容2', assetIds: [] },
      { id: 'p3', kind: 'summary', heading: '第3页', body: '内容3', assetIds: [] },
    ],
  }
}

test('后台渐进设计、取消和补绘：canApply 严格核对取消态、jobId 与页输入摘要', () => {
  assert.equal(canApply({ id: 'n', hash: 'b' }, { id: 'n', hash: 'a' }), false)
  assert.equal(canApply({ id: 'n', hash: 'a', cancelled: true }, { id: 'n', hash: 'a' }), false)
  assert.equal(canApply({ id: 'n', hash: 'a', cancelled: false }, { id: 'n', hash: 'a' }), true)
})

test('乱序兄弟页并发按页合并、单页失败保留成功页且仅补绘失败页', async () => {
  const root = tmp('ws-newspic-jobs-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '测试作品', outline: sampleOutline() })

  const called = []
  let failP2Once = true
  const renderPage = async ({ page }) => {
    called.push(page.id)
    // 刻意让 p3 比 p1 更快完成，验证乱序合并
    if (page.id === 'p1') await new Promise(r => setTimeout(r, 30))
    if (page.id === 'p2' && failP2Once) {
      failP2Once = false
      throw new Error('第2页模型超时')
    }
    return { id: page.id, kind: page.kind, heading: page.heading, html: `<div>${page.heading}</div>` }
  }

  const first = await startRenderJob({
    root,
    newspicStore: store,
    workId: work.id,
    renderPage,
    concurrency: 3,
  })
  assert.equal(first.status, 'partial')
  assert.equal((await store.readJob(work.id)).phase, 'rendering')
  assert.deepEqual(first.failedPageIds, ['p2'])
  assert.deepEqual(called.sort(), ['p1', 'p2', 'p3'])

  // 未完成作品禁止交付
  const midDetail = await store.get(work.id, { includeRuns: true })
  assert.throws(() => assertWorkDeliverable(midDetail.work ?? midDetail), /未完成|失败/)

  // 仅重试失败页：只调用 1 次 p2，绝不重绘 p1/p3
  called.length = 0
  const retried = await retryFailedPages({
    root,
    newspicStore: store,
    workId: work.id,
    renderPage,
  })
  assert.equal(retried.status, 'completed')
  assert.deepEqual(called, ['p2'])

  const doneDetail = await store.get(work.id, { includeRuns: true })
  assert.equal(doneDetail.runs[0].payload.cards.length, 3)
  assert.equal(assertWorkDeliverable(doneDetail), true)
})

test('取消任务后晚到的页面结果被丢弃，断线孤立任务标记为可恢复中断态', async () => {
  const root = tmp('ws-newspic-cancel-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '取消测试', outline: sampleOutline() })

  let releaseSlow
  let enteredP1
  const p1Started = new Promise(resolve => { enteredP1 = resolve })
  const slowGate = new Promise(resolve => { releaseSlow = resolve })
  const jobPromise = startRenderJob({
    root,
    newspicStore: store,
    workId: work.id,
    renderPage: async ({ page }) => {
      if (page.id === 'p1') {
        enteredP1()
        await slowGate
      }
      return { id: page.id, heading: page.heading, html: `<div>晚到_${page.id}</div>` }
    },
    concurrency: 1,
  })

  // 等待真正进入 p1 渲染（此时本机任务文件已落盘）后再取消
  await p1Started
  await cancelRenderJob({ newspicStore: store, workId: work.id })
  releaseSlow()
  const finished = await jobPromise
  assert.equal(finished.status, 'cancelled')

  // 模拟宿主机崩溃遗留的 running 任务（无活跃租约）
  const latest = await store.get(work.id)
  await store.updateJob(work.id, () => ({
    id: 'orphan_job',
    runId: latest.activeRunId || 'run_orphan',
    status: 'running',
    pages: { p1: { state: 'ready' }, p2: { state: 'pending' }, p3: { state: 'pending' } },
    completedPages: 1,
    totalPages: 3,
  }))

  const reconciled = await reconcileInterruptedWorkJobs({ root, newspicStore: store })
  assert.equal(reconciled.interruptedCount, 1)
  const after = await store.get(work.id)
  assert.equal(after.jobs.active.status, 'interrupted')
})

const okRender = async ({ page }) => ({ id: page.id, heading: page.heading, html: `<div>${page.id}</div>` })
const leaseOpts = { ownerId: null, host: 'dsh', label: '生成贴图页面', kind: NEWSPIC_JOB_SCOPE }

test('出图接收既有租约且记 phase 与 planStartedAt', async () => {
  const root = tmp('ws-newspic-lease-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '租约', outline: sampleOutline() })
  const lease = acquireJobLeaseSync(root, work.id, NEWSPIC_JOB_SCOPE, leaseOpts)
  const out = await startRenderJob({ root, newspicStore: store, workId: work.id, renderPage: okRender, lease, planStartedAt: '2026-12-16T00:00:00.000Z' })
  assert.equal(out.status, 'completed')
  const job = await store.readJob(work.id)
  assert.equal(job.id, lease.lease.jobId)
  assert.equal(job.phase, 'rendering')
  assert.equal(job.planStartedAt, '2026-12-16T00:00:00.000Z')
  assert.equal(job.status, 'completed')
  assert.equal(readActiveJobLeaseSync(root, work.id, NEWSPIC_JOB_SCOPE), null)
})

test('交接时任务已被新任务取代则不出图、不改写新任务', async () => {
  const root = tmp('ws-newspic-handoff-stale-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '取代', outline: sampleOutline() })
  const lease = acquireJobLeaseSync(root, work.id, NEWSPIC_JOB_SCOPE, leaseOpts)
  const fresh = { id: 'job-new', phase: 'planning', status: 'running', cancelled: false }
  await store.updateJob(work.id, () => fresh)
  let renders = 0
  const out = await startRenderJob({ root, newspicStore: store, workId: work.id, lease, renderPage: async args => { renders += 1; return okRender(args) } })
  assert.equal(out.status, 'cancelled')
  assert.equal(renders, 0)
  assert.deepEqual(await store.readJob(work.id), fresh)
})

test('交接时任务已取消则不出图', async () => {
  const root = tmp('ws-newspic-handoff-cancel-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '取消', outline: sampleOutline() })
  const lease = acquireJobLeaseSync(root, work.id, NEWSPIC_JOB_SCOPE, leaseOpts)
  await store.updateJob(work.id, () => ({ id: lease.lease.jobId, phase: 'planning', status: 'cancelled', cancelled: true }))
  let renders = 0
  const out = await startRenderJob({ root, newspicStore: store, workId: work.id, lease, renderPage: async args => { renders += 1; return okRender(args) } })
  assert.equal(out.status, 'cancelled')
  assert.equal(renders, 0)
  const job = await store.readJob(work.id)
  assert.equal(job.status, 'cancelled')
  assert.equal(job.phase, 'planning')
  assert.equal(readActiveJobLeaseSync(root, work.id, NEWSPIC_JOB_SCOPE), null)
})

test('策划阶段任务：摘要带 jobPhase，中断不把作品改成 error', async () => {
  const root = tmp('ws-newspic-planning-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '', input: { prompt: '想法' } })
  await store.updateJob(work.id, () => ({ id: 'j1', phase: 'planning', status: 'running' }))
  const item = (await store.list()).items.find(w => w.id === work.id)
  assert.equal(item.jobPhase, 'planning')
  assert.equal(item.status, 'generating')

  await reconcileInterruptedWorkJobs({ root, newspicStore: store })
  const job = await store.readJob(work.id)
  assert.equal(job.status, 'interrupted')
  assert.equal(job.phase, 'planning')
  const raw = await store.get(work.id)
  assert.equal(raw.status, 'draft')
})

test('failRenderJob：策划阶段任务失败只标 interrupted，作品仍是草稿', async () => {
  const root = tmp('ws-newspic-planfail-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '', input: { prompt: '想法' } })
  await store.updateJob(work.id, () => ({ id: 'j2', phase: 'planning', status: 'running' }))
  await failRenderJob({ newspicStore: store, workId: work.id, jobId: 'j2', err: new Error('boom'), now: () => new Date().toISOString() })
  const job = await store.readJob(work.id)
  assert.equal(job.status, 'interrupted')
  assert.equal(job.phase, 'planning')
  assert.equal((await store.get(work.id)).status, 'draft')
})
