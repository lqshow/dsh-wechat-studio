// 同一作品推送草稿与渲染互斥：推送途中不能再起渲染（按页重绘会改写正在推送的版本），渲染途中也不能推送。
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

function gate() {
  let open = null
  let promise = Promise.resolve()
  return {
    close() { promise = new Promise(r => { open = r }) },
    open() { open?.() },
    wait: () => promise,
  }
}

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-lock-'))
  const newspicStore = new NewspicStore(root)
  await updateSettings(root, { mp: { appId: 'wx1234567890abcdef', appSecret: '0123456789abcdef0123456789abcdef' } })
  const renderGate = gate()
  const pushGate = gate()
  const fakeModel = async (_ctx, req) => {
    if (req.task === 'newspic-plan') {
      return JSON.stringify({ title: 't', pages: [{ kind: 'cover', heading: '封面', body: 'a' }, { kind: 'end', heading: '收尾', body: 'b' }] })
    }
    await renderGate.wait()
    const { page, targetCard } = JSON.parse(req.user)
    return `<xhs-card page="${page}" kind="${targetCard.kind}"><div><h2>${targetCard.heading}</h2></div></xhs-card>`
  }
  const fetchImpl = async url => {
    const u = String(url)
    if (u.includes('cgi-bin/token')) return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 7200 }) }
    if (u.includes('material/add_material')) return { ok: true, status: 200, json: async () => ({ media_id: 'img_1', url: 'https://mmbiz.qpic.cn/1' }) }
    if (u.includes('draft/add')) { await pushGate.wait(); return { ok: true, status: 200, json: async () => ({ media_id: 'draft_1' }) } }
    throw new Error(`unexpected url: ${u}`)
  }
  const handler = createHandler(mockCtx(), { store: new Store(root), newspicStore, callModelFn: fakeModel, fetchImpl })
  const call = async (method, path, { json = null, zip = null } = {}) => {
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
  const work = await newspicStore.create({ input: { prompt: '番茄工作法', refs: [] } })
  await call('POST', 'newspic/plan', { json: { workId: work.id, expectedRev: work.rev, mode: 'direct' } })
  const rendered = await call('POST', 'newspic/render', { json: { workId: work.id, wait: true } })
  assert.equal(rendered.body.status, 'completed')
  const zip = Buffer.from(createZip([
    { name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify({ workId: work.id, runId: rendered.body.runId, title: 't', content: 'c', cards: [{ file: 'card-01.png', label: '01', cardKey: 'k1' }] })) },
    { name: 'card-01.png', data: TINY_PNG },
  ]))
  return { call, workId: work.id, zip, renderGate, pushGate }
}

async function waitPushSettled(call, workId) {
  for (let i = 0; i < 200; i++) {
    const job = (await call('GET', `newspic/get?id=${workId}`)).body.pushJob
    if (job && job.status !== 'running') return job
    await new Promise(r => setTimeout(r, 10))
  }
  throw new Error('push did not settle')
}

test('推送进行中：整套重新生成和按页重绘都返回 409，推送结束后可以渲染', async () => {
  const { call, workId, zip, pushGate } = await setup()
  pushGate.close()
  const pushed = await call('POST', `wechat/newspic/start?workId=${workId}`, { zip })
  assert.equal(pushed.status, 200)

  const full = await call('POST', 'newspic/render', { json: { workId } })
  assert.equal(full.status, 409)
  assert.match(full.body.error, /推送公众号贴图/)
  const pageId = (await call('GET', `newspic/get?id=${workId}`)).body.work.outline.pages[0].id
  const redraw = await call('POST', 'newspic/render', { json: { workId, targetPageIds: [pageId], wait: true } })
  assert.equal(redraw.status, 409)

  pushGate.open()
  assert.equal((await waitPushSettled(call, workId)).status, 'succeeded')
  const after = await call('POST', 'newspic/render', { json: { workId, wait: true } })
  assert.equal(after.status, 200)
})

test('渲染进行中：推送返回 409', async () => {
  const { call, workId, zip, renderGate } = await setup()
  renderGate.close()
  const started = await call('POST', 'newspic/render', { json: { workId } })
  assert.equal(started.body.status, 'running')
  const pushed = await call('POST', `wechat/newspic/start?workId=${workId}`, { zip })
  assert.equal(pushed.status, 409)
  renderGate.open()
})
