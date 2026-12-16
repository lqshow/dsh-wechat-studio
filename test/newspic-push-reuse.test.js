// 作品推送收尾：复用素材必须来自本账号回执；素材过期时作品也要走「清回执 + 前端自动全量补传」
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

async function setup({ expired = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-reuse-'))
  const newspicStore = new NewspicStore(root)
  await updateSettings(root, { mp: { appId: 'wx1234567890abcdef', appSecret: '0123456789abcdef0123456789abcdef' } })
  let uploads = 0
  let adds = 0
  const fetchImpl = async url => {
    const u = String(url)
    const ok = body => ({ ok: true, status: 200, json: async () => body })
    if (u.includes('cgi-bin/token')) return ok({ access_token: 't', expires_in: 7200 })
    if (u.includes('material/add_material')) { uploads++; return ok({ media_id: `img_${uploads}`, url: `https://mmbiz.qpic.cn/${uploads}` }) }
    // 素材过期：复用 img_1 的草稿写入（更新与新建）都回 40007
    const invalid = ok({ errcode: 40007, errmsg: 'invalid media_id' })
    if (u.includes('draft/add')) return expired && adds++ > 0 ? invalid : ok({ media_id: 'draft_1' })
    if (u.includes('draft/update')) return expired ? invalid : ok({ errcode: 0, errmsg: 'ok' })
    throw new Error(`unexpected url: ${u}`)
  }
  const handler = createHandler(mockCtx(), { store: new Store(root), newspicStore, fetchImpl })
  const work = await newspicStore.create({ title: '复用' })
  await newspicStore.saveRun(work.id, {
    expectedRev: work.rev,
    run: { id: 'run_1', payload: { title: '复用', body: '正文', tags: [], cards: [{ id: 'p1', html: '<div>ok</div>' }] } },
  })
  return { handler, newspicStore, workId: work.id }
}

const zipOf = (workId, card) => Buffer.from(createZip([
  { name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify({ workId, runId: 'run_1', title: '复用', content: '正文', cards: [{ label: '01', cardKey: 'k1', ...card }] })) },
  ...(card.file ? [{ name: card.file, data: TINY_PNG }] : []),
]))

async function settled(handler, workId) {
  for (let i = 0; i < 200; i++) {
    const job = (await call(handler, 'GET', `newspic/get?id=${workId}`)).body.pushJob
    if (job && job.status !== 'running') return job
    await new Promise(r => setTimeout(r, 10))
  }
  throw new Error('push job did not settle')
}

async function firstPush(ctx) {
  const started = await call(ctx.handler, 'POST', `wechat/newspic/start?workId=${ctx.workId}`, { zip: zipOf(ctx.workId, { file: 'card-01.png' }) })
  assert.equal(started.status, 200)
  assert.equal((await settled(ctx.handler, ctx.workId)).status, 'succeeded')
  await call(ctx.handler, 'POST', 'wechat/newspic/dismiss', { json: { id: ctx.workId, jobId: started.body.jobId } })
}

const deliveryOf = async ctx => Object.values((await ctx.newspicStore.get(ctx.workId)).deliveries ?? {})[0]

test('a reused media id that is not in this account\'s receipts is refused', async () => {
  const ctx = await setup()
  await firstPush(ctx)
  const forged = await call(ctx.handler, 'POST', `wechat/newspic/start?workId=${ctx.workId}`, { zip: zipOf(ctx.workId, { reuseMediaId: 'img_from_elsewhere' }) })
  assert.equal(forged.status, 400)
  const own = await call(ctx.handler, 'POST', `wechat/newspic/start?workId=${ctx.workId}`, { zip: zipOf(ctx.workId, { reuseMediaId: 'img_1' }) })
  assert.equal(own.status, 200)
  assert.equal((await settled(ctx.handler, ctx.workId)).status, 'succeeded')
})

test('expired reused media on a work flags the job for a full re-upload and drops the stale card receipts', async () => {
  const ctx = await setup({ expired: true })
  await firstPush(ctx)
  assert.equal((await deliveryOf(ctx)).cardReceipts.length, 1)
  await call(ctx.handler, 'POST', `wechat/newspic/start?workId=${ctx.workId}`, { zip: zipOf(ctx.workId, { reuseMediaId: 'img_1' }) })
  const job = await settled(ctx.handler, ctx.workId)
  assert.equal(job.status, 'failed')
  assert.equal(job.reusedMediaExpired, true)
  const delivery = await deliveryOf(ctx)
  assert.deepEqual(delivery.cardReceipts, [])
  assert.equal(delivery.mediaId, 'draft_1', 'the draft itself is still there and can be updated')
})
