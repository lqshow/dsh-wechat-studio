// 位置过期页标记：页码 / 首末位角色 / 品牌 last 范围变化后，AI 页需要重画；保存时校验卡片与大纲一致。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computePageFingerprints, positionStalePageIds } from '../src/newspic-diff.js'
import { NewspicStore } from '../src/newspic-store.js'
import { getWork, saveNewspicRun } from '../src/newspic-service.js'

const page = (id, extra = {}) => ({ id, kind: 'list', heading: id, body: id, showPageNumber: true, ...extra })
const cards = ids => ids.map(id => ({ id, html: `<xhs-card>${id}</xhs-card>` }))
const makeRun = (pages, extra = {}) => {
  const outline = { pages }
  return {
    id: 'run_a',
    outlineSnapshot: outline,
    pageFingerprints: computePageFingerprints(outline),
    payload: { cards: cards(pages.map(p => p.id)) },
    ...extra,
  }
}
const withPages = (run, pages, extra = {}) => ({
  ...run,
  outlineSnapshot: { ...run.outlineSnapshot, pages },
  payload: { cards: cards(pages.map(p => p.id)) },
  ...extra,
})

test('末页移到首位后，页码变化的页全部被标记', () => {
  const [p1, p2, p3] = [page('p1'), page('p2'), page('p3')]
  const run = makeRun([p1, p2, p3])
  assert.deepEqual(positionStalePageIds(run), [])
  assert.deepEqual(positionStalePageIds(withPages(run, [p3, p1, p2])).sort(), ['p1', 'p2', 'p3'])
})

test('图片页、无存储指纹的页、无 HTML 的页不标记', () => {
  const [p1, p2, p3] = [page('p1'), page('p2'), page('p3')]
  const img = page('img', { imagePage: { hash: 'h', url: '/u' } })
  const run = makeRun([p1, p2, p3])
  const moved = withPages(run, [img, p1, p2, p3])
  assert.deepEqual(positionStalePageIds(moved).sort(), ['p1', 'p2', 'p3'])
  assert.ok(!positionStalePageIds(moved).includes('img'))
  const noFp = { ...moved, pageFingerprints: { p1: run.pageFingerprints.p1 } }
  assert.deepEqual(positionStalePageIds(noFp), ['p1'])
  const noHtml = { ...moved, payload: { cards: [{ id: 'p1', html: 'x' }, { id: 'p2' }, { id: 'p3', html: '' }] } }
  assert.deepEqual(positionStalePageIds(noHtml), ['p1'])
  assert.deepEqual(positionStalePageIds({}), [])
})

test('末尾插入图片页后，原末页因品牌 last 变化被标记', () => {
  const brandSnapshot = { id: 'b', elements: [{ id: 'logo', scope: 'last' }] }
  const pages = [page('p1', { showPageNumber: false }), page('p2', { showPageNumber: false }), page('p3', { showPageNumber: false })]
  const outline = { pages, brandSnapshot }
  const run = { id: 'run_a', outlineSnapshot: outline, pageFingerprints: computePageFingerprints(outline), payload: { cards: cards(['p1', 'p2', 'p3']) } }
  const img = page('img', { imagePage: { hash: 'h', url: '/u' } })
  const next = { ...run, outlineSnapshot: { ...outline, pages: [...pages, img] } }
  assert.deepEqual(positionStalePageIds(next), ['p3'])
})

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-stale-'))
  const newspicStore = new NewspicStore(root)
  const work = await newspicStore.create({ input: { prompt: 'x', refs: [] } })
  return { root, newspicStore, work }
}

test('run/save 响应与 getWork 带 stalePageIds，落盘文件不含该字段', async () => {
  const { root, newspicStore, work } = await setup()
  const [p1, p2, p3] = [page('p1'), page('p2'), page('p3')]
  const base = makeRun([p1, p2, p3])
  const run = { ...withPages(base, [p3, p1, p2]), stalePageIds: ['junk'] }
  const saved = await saveNewspicRun({ newspicStore, workId: work.id, expectedRev: work.rev, run })
  assert.deepEqual([...saved.run.stalePageIds].sort(), ['p1', 'p2', 'p3'])
  const onDisk = JSON.parse(readFileSync(join(root, 'newspic', 'works', work.id, 'runs', 'run_a.json'), 'utf8'))
  assert.equal('stalePageIds' in onDisk, false)
  const detail = await getWork({ newspicStore, workId: work.id, includeRuns: true })
  assert.deepEqual([...detail.runs[0].stalePageIds].sort(), ['p1', 'p2', 'p3'])
})

test('run/save 校验：未知卡片 id 与乱序返回 400，缺卡片允许', async () => {
  const { newspicStore, work } = await setup()
  const pages = [page('p1'), page('p2'), page('p3')]
  const base = makeRun(pages)
  const unknown = { ...base, payload: { cards: cards(['p1', 'zz']) } }
  await assert.rejects(saveNewspicRun({ newspicStore, workId: work.id, expectedRev: work.rev, run: unknown }), e => e.status === 400 && e.message === '版本页面与大纲不一致')
  const reordered = { ...base, payload: { cards: cards(['p2', 'p1', 'p3']) } }
  await assert.rejects(saveNewspicRun({ newspicStore, workId: work.id, expectedRev: work.rev, run: reordered }), e => e.status === 400)
  const missing = { ...base, payload: { cards: cards(['p1', 'p3']) } }
  const ok = await saveNewspicRun({ newspicStore, workId: work.id, expectedRev: work.rev, run: missing })
  assert.equal(ok.run.id, 'run_a')
})
