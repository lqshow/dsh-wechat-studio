// P1-8：独立作品推送公众号草稿时，作品详情要带上推送任务进度，画布才能显示「推送中 / 成功 / 失败」。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createZip } from '../src/zip.js'
import { createHandler } from '../src/host.js'
import { NewspicStore } from '../src/newspic-store.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })

async function call(handler, method, path, { json = null, zip = null } = {}) {
  const raw = zip ?? Buffer.from(json ? JSON.stringify(json) : '')
  const chunks = []
  const res = {
    statusCode: 200, headersSent: false, setHeader() {},
    writeHead(s) { res.statusCode = s; res.headersSent = true },
    write(c) { chunks.push(Buffer.from(c)) },
    end(c) { if (c != null) chunks.push(Buffer.from(c)) },
  }
  await handler({
    method,
    url: `/wechat-studio/${path}`,
    headers: { 'content-type': zip ? 'application/zip' : 'application/json', 'content-length': String(raw.length) },
    async *[Symbol.asyncIterator]() { if (raw.length) yield raw },
  }, res)
  const text = Buffer.concat(chunks).toString('utf8')
  return { status: res.statusCode, body: text ? JSON.parse(text) : null }
}

async function setup({ failDraft = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-pushfb-'))
  const newspicStore = new NewspicStore(root)
  await updateSettings(root, { mp: { appId: 'wx1234567890abcdef', appSecret: '0123456789abcdef0123456789abcdef' } })
  let release
  const gate = new Promise(r => { release = r })
  const fetchImpl = async url => {
    const u = String(url)
    if (u.includes('cgi-bin/token')) return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 7200 }) }
    if (u.includes('material/add_material')) return { ok: true, status: 200, json: async () => ({ media_id: 'img_1', url: 'https://mmbiz.qpic.cn/1' }) }
    if (u.includes('draft/add')) {
      await gate
      return failDraft
        ? { ok: true, status: 200, json: async () => ({ errcode: 45009, errmsg: 'reach max api daily quota limit' }) }
        : { ok: true, status: 200, json: async () => ({ media_id: 'draft_1' }) }
    }
    throw new Error(`unexpected url: ${u}`)
  }
  const handler = createHandler(mockCtx(), { store: new Store(root), newspicStore, fetchImpl })
  const work = await newspicStore.create({ title: '推送反馈' })
  await newspicStore.saveRun(work.id, {
    expectedRev: work.rev,
    run: { id: 'run_1', payload: { title: '推送反馈', body: '正文', tags: [], cards: [{ id: 'p1', html: '<div>ok</div>' }] } },
  })
  const zip = Buffer.from(createZip([
    { name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify({ workId: work.id, runId: 'run_1', title: '推送反馈', content: '正文', cards: [{ file: 'card-01.png', label: '01', cardKey: 'k1' }] })) },
    { name: 'card-01.png', data: TINY_PNG },
  ]))
  return { handler, workId: work.id, zip, release }
}

async function pushJobOf(handler, workId) {
  return (await call(handler, 'GET', `newspic/get?id=${workId}`)).body.pushJob
}

async function waitSettled(handler, workId) {
  for (let i = 0; i < 100; i++) {
    const job = await pushJobOf(handler, workId)
    if (job && job.status !== 'running') return job
    await new Promise(r => setTimeout(r, 10))
  }
  throw new Error('push job did not settle')
}

test('推送中作品详情带 pushJob=running，成功后带 mediaId', async () => {
  const { handler, workId, zip, release } = await setup()
  assert.equal(await pushJobOf(handler, workId), null)
  const started = await call(handler, 'POST', `wechat/newspic/start?workId=${workId}`, { zip })
  assert.equal(started.status, 200)
  const running = await pushJobOf(handler, workId)
  assert.equal(running?.status, 'running')
  assert.equal(running?.id, started.body.jobId)
  release()
  const done = await waitSettled(handler, workId)
  assert.equal(done.status, 'succeeded')
  assert.equal(done.mediaId, 'draft_1')
})

test('推送失败时作品详情带 pushJob=failed 和错误信息；dismiss 后清掉', async () => {
  const { handler, workId, zip, release } = await setup({ failDraft: true })
  await call(handler, 'POST', `wechat/newspic/start?workId=${workId}`, { zip })
  release()
  const failed = await waitSettled(handler, workId)
  assert.equal(failed.status, 'failed')
  assert.ok(failed.error)
  await call(handler, 'POST', 'wechat/newspic/dismiss', { json: { id: workId, jobId: failed.id } })
  assert.equal(await pushJobOf(handler, workId), null)
})
