// 图片页：作品画布的单页重绘/补绘走 newspic/render（targetPageIds + cardPrompt），只改目标页、按该版本自己的大纲快照合并。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/host.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'
import { computePageFingerprints } from '../src/newspic-diff.js'
import { getCollabPrompt } from '../antigravity/collab.mjs'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })

async function setup() {
  const root = tmp('ws-np-imgpage-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  const calls = []
  let version = 1
  const fakeModel = async (_ctx, req) => {
    calls.push(req)
    if (req.task === 'newspic-plan') {
      return JSON.stringify({ title: 't', pages: [{ kind: 'cover', heading: '封面', body: 'a' }, { kind: 'list', heading: '要点', body: 'b' }, { kind: 'end', heading: '收尾', body: 'c' }] })
    }
    const { page, targetCard } = JSON.parse(req.user)
    return `<xhs-card page="${page}" kind="${targetCard.kind}"><div><h2>${targetCard.heading} v${version}</h2></div></xhs-card>`
  }
  const handler = createHandler(mockCtx(), { store, newspicStore, callModelFn: fakeModel })
  const call = async (path, body) => {
    const raw = Buffer.from(JSON.stringify(body))
    const chunks = []
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      writeHead(s) { res.statusCode = s; res.headersSent = true },
      write(c) { chunks.push(Buffer.from(c)) },
      end(c) { if (c != null) chunks.push(Buffer.from(c)) },
    }
    await handler({
      method: 'POST',
      url: `/wechat-studio/${path}`,
      headers: { 'content-type': 'application/json', 'content-length': String(raw.length) },
      async *[Symbol.asyncIterator]() { yield raw },
    }, res)
    return { status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }
  }
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [] } })
  const planned = await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'direct' })
  await call('newspic/render', { workId: work.id, wait: true })
  const detail = await newspicStore.get(work.id, { includeRuns: true })
  return { root, newspicStore, calls, call, workId: work.id, run: detail.runs[0], outline: planned.body.outline, bump: () => { version += 1 } }
}


const HASH = 'a'.repeat(64)
const URL_ = `/wechat-studio/newspic/assets?hash=${HASH}`
const IMG_HTML = `<div class="img-page"><img src="${URL_}"></div>`

const FIXTURE_OUTLINE = {
  title: 't',
  pages: [
    { id: 'p1', kind: 'cover', heading: '封面', body: 'a', showPageNumber: true },
    { id: 'p2', kind: 'list', heading: '要点', body: 'b', showPageNumber: true },
    { id: 'p3', kind: 'end', heading: '收尾', body: 'c', showPageNumber: true },
  ],
}
// 在改动前的代码上录得
const RECORDED_FINGERPRINTS = { p1: '7f63cc9bc52027b5', p2: '04a1c780f3d393f0', p3: 'dc39d3755664829e' }

async function insertAt(newspicStore, workId, run, index, page, card) {
  const next = structuredClone(run)
  next.outlineSnapshot.pages.splice(index, 0, page)
  next.payload.cards.splice(index, 0, card)
  const work = await newspicStore.get(workId)
  await newspicStore.saveRun(workId, { expectedRev: work.rev, allowUnchecked: true, run: next })
  return next
}
const imgPage = { id: 'img1', kind: 'list', heading: '', body: '', imagePage: { hash: HASH, url: URL_ } }
const imgCard = { id: 'img1', heading: '', lines: [], imageUrl: URL_, html: IMG_HTML }

test('无图片页时指纹与改动前一致', () => {
  assert.deepEqual(computePageFingerprints(FIXTURE_OUTLINE), RECORDED_FINGERPRINTS)
})

test('换图改变图片页指纹', () => {
  const mk = hash => computePageFingerprints({ pages: [{ ...imgPage, imagePage: { hash, url: URL_ } }] }).img1
  assert.notEqual(mk('a'.repeat(64)), mk('b'.repeat(64)))
})

test('插入图片页后重画 p1，图片页与顺序都保留', async () => {
  const { newspicStore, calls, call, workId, run, bump } = await setup()
  await insertAt(newspicStore, workId, run, 1, imgPage, imgCard)
  bump()
  const before = calls.length
  const res = await call('newspic/render', { workId, runId: run.id, targetPageIds: ['p1'], wait: true })
  assert.equal(res.status, 200)
  const redraw = calls.slice(before)
  assert.equal(redraw.length, 1)
  assert.ok(redraw.every(c => !/img1/.test(c.user)))
  const got = (await newspicStore.get(workId, { includeRuns: true })).runs[0]
  assert.deepEqual(got.payload.cards.map(c => c.id), ['p1', 'img1', 'p2', 'p3'])
  assert.deepEqual(got.outlineSnapshot.pages.map(p => p.id), ['p1', 'img1', 'p2', 'p3'])
  assert.equal(got.payload.cards[1].html, IMG_HTML)
  assert.match(got.payload.cards[0].html, /v2/)
})

test('点名重画图片页返回 400「图片页不需要 AI 出图」', async () => {
  const { newspicStore, call, workId, run } = await setup()
  await insertAt(newspicStore, workId, run, 1, imgPage, imgCard)
  const res = await call('newspic/render', { workId, runId: run.id, targetPageIds: ['img1'], wait: true })
  assert.equal(res.status, 400)
  assert.match(JSON.stringify(res.body), /图片页不需要 AI 出图/)
})

test('没有 HTML 的占位卡片视为缺失，newspic/retry 会出这一页', async () => {
  const { newspicStore, calls, call, workId, run } = await setup()
  const next = await insertAt(newspicStore, workId, run, 1, imgPage, imgCard)
  await insertAt(newspicStore, workId, next, 3, { id: 'n1', kind: 'list', body: '新页' }, { id: 'n1', lines: [], html: '' })
  const before = calls.length
  const res = await call('newspic/retry', { workId, wait: true })
  assert.equal(res.status, 200)
  const redraw = calls.slice(before)
  assert.equal(redraw.length, 1)
  assert.equal(JSON.parse(redraw[0].user).page, 4)
  const got = (await newspicStore.get(workId, { includeRuns: true })).runs[0]
  assert.ok(got.payload.cards.find(c => c.id === 'n1').html)
  assert.equal(got.payload.cards.find(c => c.id === 'img1').html, IMG_HTML)
})

test('协作队列排除图片页', async () => {
  const { newspicStore, root, workId, run } = await setup()
  await insertAt(newspicStore, workId, run, 1, imgPage, imgCard)
  const out = await getCollabPrompt({ store: new Store(root), root, task: 'newspic_card', params: { workId, runId: run.id, pageIds: ['p1', 'img1', 'p2'] } })
  assert.equal(out.params.pageId, 'p1')
  assert.deepEqual(out.params.queue, ['p2'])
})
