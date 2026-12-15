// P0-5：作品画布的单页重绘/补绘走 newspic/render（targetPageIds + cardPrompt），只改目标页、按该版本自己的大纲快照合并。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/host.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })

async function setup() {
  const root = tmp('ws-np-redraw-')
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
  return { newspicStore, calls, call, workId: work.id, run: detail.runs[0], outline: planned.body.outline, bump: () => { version += 1 } }
}

test('单页重绘：只重画目标页，单页想法进入提示词，其余页与版本数不变', async () => {
  const { newspicStore, calls, call, workId, run, bump } = await setup()
  bump()
  const before = calls.length
  const res = await call('newspic/render', { workId, runId: run.id, targetPageIds: ['p2'], cardPrompt: '换成对比表格', wait: true })
  assert.equal(res.status, 200)
  assert.equal(res.body.status, 'completed')
  const redraw = calls.slice(before)
  assert.equal(redraw.length, 1)
  assert.match(redraw[0].system + redraw[0].user, /换成对比表格/)

  const detail = await newspicStore.get(workId, { includeRuns: true })
  assert.equal(detail.runs.length, 1)
  const cards = detail.runs[0].payload.cards
  assert.deepEqual(cards.map(c => c.id), ['p1', 'p2', 'p3'])
  assert.match(cards[0].html, /v1/)
  assert.match(cards[1].html, /v2/)
  assert.match(cards[2].html, /v1/)
  assert.ok(cards.every(c => Array.isArray(c.lines)), '画布文案面板依赖 lines')
})

test('在旧版本上重绘：按该版本自己的大纲快照合并，不因当前大纲已改而丢页', async () => {
  const { newspicStore, call, workId, run, outline } = await setup()
  const latest = await newspicStore.get(workId)
  // 当前大纲删掉了第 3 页
  await call('newspic/outline/revise', { workId, expectedRev: latest.rev, outline: { ...outline, pages: outline.pages.slice(0, 2) } })
  const res = await call('newspic/render', { workId, runId: run.id, targetPageIds: ['p1'], wait: true })
  assert.equal(res.status, 200)
  const cards = (await newspicStore.get(workId, { includeRuns: true })).runs[0].payload.cards
  assert.deepEqual(cards.map(c => c.id), ['p1', 'p2', 'p3'])
})

test('重绘不存在的页：400，不调模型', async () => {
  const { calls, call, workId, run } = await setup()
  const before = calls.length
  const res = await call('newspic/render', { workId, runId: run.id, targetPageIds: ['p9'], wait: true })
  assert.equal(res.status, 400)
  assert.equal(calls.length, before)
})
