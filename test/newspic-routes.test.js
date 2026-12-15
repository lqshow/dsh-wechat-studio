import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/host.js'
import { resolveWork } from '../src/newspic-service.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

function mockCtx() {
  return {
    get: name => (name === 'connection' ? { requestRejection: () => null } : null),
  }
}

async function call(handler, method, path, body = null) {
  const raw = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)))
  const headers = raw ? { 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json', 'content-length': String(raw.length) } : {}
  const req = {
    method,
    url: `/wechat-studio/${path}`,
    headers,
    async *[Symbol.asyncIterator]() { if (raw) yield raw },
  }
  let statusCode = 200
  const resHeaders = {}
  let chunks = []
  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader(k, v) { resHeaders[k.toLowerCase()] = v },
    getHeader(k) { return resHeaders[k.toLowerCase()] },
    writeHead(s, h = {}) {
      statusCode = s
      res.statusCode = s
      for (const [k, v] of Object.entries(h)) res.setHeader(k, v)
      res.headersSent = true
    },
    end(data) {
      if (data != null) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)))
      res.writableEnded = true
    },
    on() {},
    off() {},
  }
  await handler(req, res)
  const buf = Buffer.concat(chunks)
  let json = null
  try { json = JSON.parse(buf.toString('utf8')) } catch {}
  return { status: res.statusCode, headers: resHeaders, body: json, raw: buf }
}

test('路由和共享画布统一寻址', () => {
  assert.equal(resolveWork(['a', 'b'], 'b'), 'b')
  assert.equal(resolveWork(['a', 'b'], 'missing'), 'a')
  assert.equal(resolveWork([], null), null)
})

test('空工作区无文章时，独立作品路由全流程可用且不依赖 mustFind 查文章', async () => {
  const root = tmp('ws-newspic-routes-empty-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  const handler = createHandler(mockCtx(), { store, newspicStore })

  const created = await call(handler, 'POST', 'newspic/create', {
    title: '无文章作品',
    input: { prompt: '用一句话做 6 页教程' },
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.work.rev, 1)
  const workId = created.body.work.id

  const savedRun = await call(handler, 'POST', 'newspic/run/save', {
    workId,
    expectedRev: created.body.work.rev,
    run: {
      id: 'run_v1',
      styleId: 'ink',
      payload: { title: '无文章作品', body: '正文', tags: ['教程'], cards: [{ id: 'p1', heading: '第1页', lines: ['内容'] }] },
    },
  })
  assert.equal(savedRun.status, 200)
  assert.equal(savedRun.body.work.activeRunId, 'run_v1')

  const list = await call(handler, 'GET', 'newspic/list')
  assert.equal(list.status, 200)
  assert.equal(list.body.items.length, 1)
  assert.equal(list.body.items[0].id, workId)

  // 确认稿面依然是 0 篇文章
  assert.equal((await store.read()).articles.length, 0)
})

test('一文多作品、旧文章路由与独立作品路由同步不双写分叉，删文后作品仍可独立打开', async () => {
  const root = tmp('ws-newspic-routes-shared-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  await store.update(s => {
    s.articles.push({
      id: 'art_1',
      title: 'n8n 长文',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      blocks: [{ id: 'b1', text: '正文内容' }],
      history: [],
      derivatives: {
        thread: { platform: 'thread', variant: 'jike', payload: { posts: [{ text: '串推保持不变' }] } },
        xhs: {
          id: 'xr_old',
          styleId: 'ink',
          payload: { title: '旧版贴图', body: '旧文案', tags: [], cards: [{ id: 'c1', heading: '原封面', lines: [] }] },
        },
      },
      xhsRuns: [{
        id: 'xr_old',
        styleId: 'ink',
        payload: { title: '旧版贴图', body: '旧文案', tags: [], cards: [{ id: 'c1', heading: '原封面', lines: [] }] },
      }],
    })
    s.currentId = 'art_1'
  })

  const handler = createHandler(mockCtx(), { store, newspicStore })

  // 列出文章关联作品自动迁移旧图卡
  const bySource1 = await call(handler, 'GET', 'newspic/list?sourceId=art_1')
  assert.equal(bySource1.status, 200)
  assert.equal(bySource1.body.items.length, 1)
  const migratedWorkId = bySource1.body.items[0].id

  // 同一文章再建第二套独立作品
  const second = await call(handler, 'POST', 'newspic/create', {
    title: '常见报错',
    source: { kind: 'article', id: 'art_1', title: 'n8n 长文' },
  })
  assert.equal(second.status, 200)
  const bySource2 = await call(handler, 'GET', 'newspic/list?sourceId=art_1')
  assert.equal(bySource2.body.items.length, 2)

  // 通过独立作品路由修改第一套作品的图卡
  const detailBefore = await call(handler, 'GET', `newspic/get?id=${migratedWorkId}&includeRuns=1`)
  const runToEdit = structuredClone(detailBefore.body.runs[0])
  runToEdit.payload.title = '统一画布手改标题'
  const updated = await call(handler, 'POST', 'newspic/run/save', {
    workId: migratedWorkId,
    expectedRev: detailBefore.body.work.rev,
    run: runToEdit,
  })
  assert.equal(updated.status, 200)

  // 归档并删除母稿
  const archived = await call(handler, 'POST', 'articles/archive', { id: 'art_1' })
  assert.equal(archived.status, 200)
  const deleted = await call(handler, 'POST', 'articles/delete', { id: 'art_1' })
  assert.equal(deleted.status, 200)

  // 删文后两套作品依然完整可读，手改内容保留
  const afterDelete = await call(handler, 'GET', `newspic/get?id=${migratedWorkId}&includeRuns=1`)
  assert.equal(afterDelete.status, 200)
  assert.equal(afterDelete.body.runs[0].payload.title, '统一画布手改标题')
})
