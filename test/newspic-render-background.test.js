// P1-7：newspic/render 默认后台跑，请求只等任务建好就返回；进度从任务文件读，失败页可补绘。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/host.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-bg-'))
  const newspicStore = new NewspicStore(root)
  let release
  const gate = new Promise(r => { release = r })
  const fakeModel = async (_ctx, req) => {
    if (req.task === 'newspic-plan') {
      return JSON.stringify({ title: 't', pages: [{ kind: 'cover', heading: '封面', body: 'a' }, { kind: 'end', heading: '收尾', body: 'b' }] })
    }
    await gate
    const { page, targetCard } = JSON.parse(req.user)
    return `<xhs-card page="${page}" kind="${targetCard.kind}"><div><h2>${targetCard.heading}</h2></div></xhs-card>`
  }
  const handler = createHandler(mockCtx(), { store: new Store(root), newspicStore, callModelFn: fakeModel })
  const call = async (path, body) => {
    const raw = Buffer.from(JSON.stringify(body))
    const chunks = []
    const res = {
      statusCode: 200, headersSent: false, setHeader() {},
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
  await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'direct' })
  return { newspicStore, call, workId: work.id, release }
}

const waitFor = async (fn, ms = 3000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await new Promise(r => setTimeout(r, 20))
  }
  return false
}

test('newspic/render 立即返回任务，生成中可读到进度，跑完后作品可编辑', async () => {
  const { newspicStore, call, workId, release } = await setup()
  const res = await call('newspic/render', { workId })
  assert.equal(res.status, 200)
  assert.equal(res.body.status, 'running')
  assert.ok(res.body.jobId)

  const during = await newspicStore.get(workId)
  assert.equal(during.status, 'generating')
  assert.equal(during.jobs.active.totalPages, 2)

  const again = await call('newspic/render', { workId })
  assert.equal(again.status, 409, '同一作品不能并发再起一个任务')

  release()
  assert.ok(await waitFor(async () => (await newspicStore.get(workId)).status === 'editing'))
  const detail = await newspicStore.get(workId, { includeRuns: true })
  assert.equal(detail.jobs.active.status, 'completed')
  assert.deepEqual(detail.runs[0].payload.cards.map(c => c.id), ['p1', 'p2'])
})
