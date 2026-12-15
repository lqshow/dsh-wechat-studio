// P1：作品不会卡在「生成中」；渲染任务与最小重绘共用一套页指纹，且计入模板、品牌与风格。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startRenderJob } from '../src/newspic-jobs.js'
import { computePageFingerprints } from '../src/newspic-diff.js'
import { planWorkOutline } from '../src/newspic-plan.js'
import { NewspicStore } from '../src/newspic-store.js'

const planner = async () => ({
  title: 't',
  pages: [{ id: 'p1', kind: 'cover', heading: '封面', body: 'a' }, { id: 'p2', kind: 'end', heading: '收尾', body: 'b' }],
})
const renderPage = async ({ page }) => ({ id: page.id, kind: page.kind, heading: page.heading, body: page.body, lines: [], html: `<div>${page.id}</div>` })

async function planned(mode = 'direct') {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-status-'))
  const newspicStore = new NewspicStore(root)
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [] } })
  await planWorkOutline({ newspicStore, workId: work.id, mode, callPlanner: planner })
  return { root, newspicStore, workId: work.id }
}

test('直接生成：渲染没跑起来时作品不显示生成中，可从大纲重新开始', async () => {
  const { root, newspicStore, workId } = await planned('direct')
  await assert.rejects(startRenderJob({ root, newspicStore, workId, renderPage: null }), err => err.status === 503)
  const work = await newspicStore.get(workId)
  assert.notEqual(work.status, 'generating')
  assert.equal(work.status, 'awaiting-review')
  const summary = (await newspicStore.list()).items.find(w => w.id === workId)
  assert.notEqual(summary.status, 'generating')
})

test('旧数据里残留的生成中、但本机没有任务在跑：读取时按真实情况呈现', async () => {
  const { root, newspicStore, workId } = await planned('direct')
  await startRenderJob({ root, newspicStore, workId, renderPage })
  await newspicStore.save(workId, { keepRev: true, mutate(d) { d.status = 'generating' } })
  assert.equal((await newspicStore.get(workId)).status, 'editing')
  assert.equal((await newspicStore.list()).items.find(w => w.id === workId).status, 'editing')
})

test('渲染任务的页指纹与最小重绘同源，并记录在版本上', async () => {
  const { root, newspicStore, workId } = await planned('direct')
  await startRenderJob({ root, newspicStore, workId, renderPage })
  const detail = await newspicStore.get(workId, { includeRuns: true })
  const expected = computePageFingerprints(detail.outline)
  assert.deepEqual(detail.runs[0].pageFingerprints, expected)
  assert.deepEqual(
    Object.fromEntries(Object.entries(detail.jobs.active.pages).map(([id, p]) => [id, p.hash])),
    expected,
  )
})

test('页指纹计入模板、品牌与风格', async () => {
  const base = { pages: [{ id: 'p1', kind: 'cover', heading: 'h', body: 'b' }] }
  const fp = o => computePageFingerprints(o).p1
  assert.notEqual(fp(base), fp({ ...base, kit: 'monocle' }))
  assert.notEqual(fp(base), fp({ ...base, templateSnapshot: { id: 't1', revision: 2 } }))
  assert.notEqual(fp(base), fp({ ...base, brandSnapshot: { id: 'b1', primaryColor: '#123456', elements: [] } }))
})

test('渲染途中改了大纲：改动页的旧结果不写回，标为失败待补绘；未改的页照常写回', async () => {
  const { root, newspicStore, workId } = await planned('direct')
  const slowRender = async args => {
    if (args.page.id === 'p2') {
      await newspicStore.save(workId, {
        allowUnchecked: true,
        mutate(d) { d.outline.pages[1].heading = '用户刚改的标题' },
      })
    }
    return renderPage(args)
  }
  const out = await startRenderJob({ root, newspicStore, workId, renderPage: slowRender, concurrency: 1 })
  assert.equal(out.status, 'partial')
  assert.deepEqual(out.failedPageIds, ['p2'])
  const detail = await newspicStore.get(workId, { includeRuns: true })
  assert.deepEqual(detail.runs[0].payload.cards.map(c => c.id), ['p1'])
  assert.match(detail.jobs.active.pages.p2.error, /大纲/)
})
