// A 机渲染中，作品文件同步到 B 机：B 机启动对账不能把它标成中断，也不能写回 error 污染 A 机
import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore } from '../src/newspic-store.js'
import { reconcileInterruptedWorkJobs, startRenderJob } from '../src/newspic-jobs.js'

const outline = { rev: 1, title: 't', publishCopy: 'c', tags: [], pages: [
  { id: 'p1', kind: 'cover', heading: '封面', body: 'a', assetIds: [] },
  { id: 'p2', kind: 'end', heading: '收尾', body: 'b', assetIds: [] },
] }

test('A 机渲染中的作品同步到 B 机：B 机对账不误标中断，作品文件不带任务状态', async () => {
  const rootA = mkdtempSync(join(tmpdir(), 'ws-np-sync-a-'))
  const rootB = mkdtempSync(join(tmpdir(), 'ws-np-sync-b-'))
  const storeA = new NewspicStore(rootA)
  const work = await storeA.create({ title: 't', outline })
  let release
  const gate = new Promise(r => { release = r })
  let firstDone = false
  const renderPage = async ({ page }) => {
    if (firstDone) await gate
    firstDone = true
    return { id: page.id, kind: page.kind, heading: page.heading, html: `<div>${page.heading}</div>` }
  }
  const started = await startRenderJob({ root: rootA, newspicStore: storeA, workId: work.id, renderPage, concurrency: 1, background: true })
  assert.equal(started.status, 'running')
  for (let i = 0; i < 100 && !(await storeA.get(work.id)).activeRunId; i++) await new Promise(r => setTimeout(r, 5))

  // 同步只搬 newspic/works/<id>，本机 .jobs 与租约不出机
  const rel = join('newspic', 'works', work.id)
  const onDisk = JSON.parse(readFileSync(join(rootA, rel, 'work.json'), 'utf8'))
  assert.equal(onDisk.jobs, undefined)
  assert.notEqual(onDisk.status, 'error')
  cpSync(join(rootA, rel), join(rootB, rel), { recursive: true })

  const storeB = new NewspicStore(rootB)
  await storeB.rebuildIndex()
  assert.equal((await reconcileInterruptedWorkJobs({ root: rootB, newspicStore: storeB })).interruptedCount, 0)
  const onB = await storeB.get(work.id)
  assert.notEqual(onB.status, 'error')
  assert.notEqual(onB.status, 'generating')
  assert.deepEqual(onB.jobs, {})

  release()
  for (let i = 0; i < 200 && (await storeA.readJob(work.id))?.status === 'running'; i++) await new Promise(r => setTimeout(r, 5))
  assert.equal((await storeA.readJob(work.id)).status, 'completed')
  assert.equal((await storeA.get(work.id)).status, 'editing')
})

test('旧版写进 work.json 的 running 任务同步过来：不显示生成中，也不被对账标中断', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-sync-legacy-'))
  const store = new NewspicStore(root)
  const work = await store.create({ title: 't', outline })
  const file = join(root, 'newspic', 'works', work.id, 'work.json')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...raw, status: 'generating', jobs: { active: { id: 'j1', status: 'running', pages: {} } } }))
  const fresh = new NewspicStore(root)
  assert.equal((await reconcileInterruptedWorkJobs({ root, newspicStore: fresh })).interruptedCount, 0)
  const got = await fresh.get(work.id)
  assert.equal(got.status, 'awaiting-review')
  assert.deepEqual(got.jobs, {})
})
