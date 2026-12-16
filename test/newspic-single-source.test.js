// 文章的小红书卡片迁移成贴图作品后，作品是唯一数据源：
// 旧文章接口不再写卡片（409 引导去贴图），作品的改动也不再回写文章。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArticle } from '../src/article.js'
import { runCli } from '../src/cli.js'
import { createHandler } from '../src/host.js'
import { migrateArticleLegacyXhs } from '../src/newspic-migrate.js'
import { saveNewspicRun } from '../src/newspic-service.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })
const card = h => ({ id: 'c1', kind: 'cover', heading: h, lines: ['x'], html: `<div>${h}</div>` })
const run = (id, h) => ({ id, styleId: 'ink', createdAt: '2026-12-01T00:00:00.000Z', payload: { title: h, body: 'b', tags: [], cards: [card(h)] } })

async function call(handler, method, path, body = null) {
  const raw = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0)
  const chunks = []
  const res = {
    statusCode: 200, headersSent: false, writableEnded: false,
    setHeader() {}, getHeader() {}, on() {}, off() {},
    writeHead(s) { res.statusCode = s; res.headersSent = true },
    write(c) { chunks.push(Buffer.from(c)) },
    end(d) { if (d != null) chunks.push(Buffer.from(String(d))); res.writableEnded = true },
  }
  await handler({
    method,
    url: `/wechat-studio/${path}`,
    headers: raw.length ? { 'content-type': 'application/json', 'content-length': String(raw.length) } : {},
    async *[Symbol.asyncIterator]() { if (raw.length) yield raw },
  }, res)
  const text = Buffer.concat(chunks).toString('utf8')
  return { status: res.statusCode, body: text ? JSON.parse(text) : null }
}

async function setup({ migrate = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'np-single-'))
  const store = new Store(root)
  const ns = new NewspicStore(root)
  const article = { ...createArticle({ markdown: '# 母稿\n\n第一段充足正文。\n\n第二段充足正文。\n' }), xhsRuns: [run('xr_1', '一版'), run('xr_2', '二版')] }
  await store.update(s => { s.articles.push(article); s.currentId = article.id })
  const work = migrate ? (await migrateArticleLegacyXhs({ root, newspicStore: ns, article })).work : null
  const handler = createHandler(mockCtx(), { store, newspicStore: ns })
  return { root, store, ns, article, work, handler }
}

const articleRuns = async store => (await store.read()).articles[0].xhsRuns.map(r => `${r.id}:${r.payload.title}`)

test('legacy article card routes refuse to write a migrated article and point to the work', async () => {
  const { store, ns, article, work, handler } = await setup()
  const before = await articleRuns(store)
  const workBefore = await ns.get(work.id)
  const attempts = [
    ['derive/generate', { id: article.id, platform: 'xhs' }],
    ['derive/update', { id: article.id, platform: 'xhs', runId: 'xr_1', payload: run('xr_1', '改了').payload }],
    ['derive/redesign-card', { id: article.id, cardIndex: 0, runId: 'xr_1' }],
    ['derive/xhs/select', { id: article.id, runId: 'xr_1' }],
    ['derive/xhs/delete-run', { id: article.id, runId: 'xr_1' }],
    ['derive/delete', { id: article.id, platform: 'xhs' }],
  ]
  for (const [path, body] of attempts) {
    const res = await call(handler, 'POST', path, body)
    assert.equal(res.status, 409, `${path}: ${JSON.stringify(res.body)}`)
    assert.equal(res.body.code, 'XHS_MIGRATED_TO_WORK', path)
  }
  assert.deepEqual(await articleRuns(store), before)
  assert.equal((await ns.get(work.id)).rev, workBefore.rev)
})

test('editing the migrated work no longer writes back into the article', async () => {
  const { store, ns, work } = await setup()
  const before = await articleRuns(store)
  await saveNewspicRun({ newspicStore: ns, store, workId: work.id, allowUnchecked: true, run: run('xr_3', '三版'), setActive: true })
  assert.deepEqual(await articleRuns(store), before)
})

test('the app state tells the article page which work holds its cards', async () => {
  const migrated = await setup()
  assert.equal((await call(migrated.handler, 'GET', 'state')).body.current.xhsWorkId, migrated.work.id)
  const plain = await setup({ migrate: false })
  assert.equal((await call(plain.handler, 'GET', 'state')).body.current.xhsWorkId, null)
})

test('once the migrated work is deleted, the article can make cards again', async () => {
  const { store, ns, article, work, handler } = await setup()
  await ns.remove(work.id)
  assert.equal((await call(handler, 'GET', 'state')).body.current.xhsWorkId, null)
  const res = await call(handler, 'POST', 'derive/xhs/select', { id: article.id, runId: 'xr_1' })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.ok(await store.read())
})

test('CLI `derive xhs use <articleId>` on a migrated article switches the work version', async () => {
  const { root, ns, article, work } = await setup()
  let out = ''
  const io = { stdout: { write: s => { out += s } }, stderr: { write: () => {} }, env: {}, fetchImpl: async () => { throw new Error('no fetch') } }
  assert.equal(await runCli(['derive', 'xhs', 'use', article.id, 'xr_1', '--data-dir', root, '--json'], io), 0, out)
  assert.equal((await ns.get(work.id)).activeRunId, 'xr_1')
})

test('CLI push refuses a migrated article instead of pushing its frozen old cards', async () => {
  const { root, article } = await setup()
  let out = ''
  const io = { stdout: { write: s => { out += s } }, stderr: { write: () => {} }, env: {}, fetchImpl: async () => { throw new Error('no fetch') } }
  assert.notEqual(await runCli(['derive', 'xhs', 'push', article.id, '--data-dir', root, '--dry-run', '--json'], io), 0)
  assert.match(out, /贴图/)
})
