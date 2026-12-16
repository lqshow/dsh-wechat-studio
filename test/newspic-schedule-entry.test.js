// P1-11：作品排期要能在排期页改期 / 取消 / 标记已发（走作品接口），排期页渲染作品卡片不能崩，复盘能拿到作品发布记录。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { createHandler } from '../src/host.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'
import { workScheduleRequest } from '../client/schedule-entry.js'

const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })
const APP = 'wx1234567890abcdef'

async function call(handler, method, path, body = null) {
  const raw = Buffer.from(body ? JSON.stringify(body) : '')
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
    headers: { 'content-type': 'application/json', 'content-length': String(raw.length) },
    async *[Symbol.asyncIterator]() { if (raw.length) yield raw },
  }, res)
  const text = Buffer.concat(chunks).toString('utf8')
  return { status: res.statusCode, body: text ? JSON.parse(text) : null }
}

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-sched-'))
  const newspicStore = new NewspicStore(root)
  const handler = createHandler(mockCtx(), { store: new Store(root), newspicStore })
  const work = await newspicStore.create({ title: '排期作品' })
  const saved = await newspicStore.saveRun(work.id, {
    expectedRev: work.rev,
    run: { id: 'run_1', payload: { title: '排期作品', body: '正文', tags: [], cards: [{ id: 'p1', html: '<div>ok</div>' }] } },
  })
  return { handler, work: saved.work }
}

const scheduleRows = async handler => (await call(handler, 'GET', 'state')).body.newspicSchedules

test('排期页里的作品条目：id 不与作品 ID 混用，并带上修订号，按条目即可改期 / 标记已发 / 取消', async () => {
  const { handler, work } = await setup()
  const set = await call(handler, 'POST', 'newspic/schedule/set', { workId: work.id, expectedRev: work.rev, runId: 'run_1', appId: APP, at: '2030-01-02T12:00:00.000Z' })
  assert.equal(set.status, 200)

  let [row] = await scheduleRows(handler)
  assert.notEqual(row.id, work.id)
  assert.equal(row.entryType, 'newspic')
  assert.equal(row.rev, set.body.work.rev)

  const moved = workScheduleRequest('reschedule', row, { at: '2030-01-03T12:00:00.000Z' })
  assert.equal((await call(handler, 'POST', moved.path, moved.body)).status, 200)
  ;[row] = await scheduleRows(handler)
  assert.equal(row.scheduledFor, '2030-01-03T12:00:00.000Z')

  const published = workScheduleRequest('publish', row, { at: '2026-01-01T12:00:00.000Z' })
  assert.equal((await call(handler, 'POST', published.path, published.body)).status, 200)
  ;[row] = await scheduleRows(handler)
  assert.equal(row.publishedAt, '2026-01-01T12:00:00.000Z')

  const cleared = workScheduleRequest('unschedule', row)
  assert.equal((await call(handler, 'POST', cleared.path, cleared.body)).status, 200)
  assert.deepEqual(await scheduleRows(handler), [])
})

test('文章条目不走作品接口', () => {
  assert.equal(workScheduleRequest('reschedule', { id: 'a1', scheduledFor: null }, { at: 'x' }), null)
})

test('排期页渲染未过点的作品条目不崩溃，并标明是贴图、操作齐全', async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { WeekList } from './client/schedule-week.jsx'
        import { buildWeek } from './client/schedule-week-model.js'
        export function render(items, weekKey, now) {
          const week = buildWeek({ articles: items, placeholders: [], weekKey, now })
          const noop = () => {}
          return renderToStaticMarkup(<WeekList week={week} now={now} reads={new Map()} draggingId={null} overDay={null} dropTime="20:00"
            onDayDragOver={noop} onDayDragLeave={noop} onDayDrop={noop} onPickDay={noop} onPublish={noop} onCorrect={noop} onUnpublish={noop}
            onPick={noop} onUnschedule={noop} onOpenPlaceholder={noop} onReschedulePlaceholder={noop} onClearPlaceholder={noop}
            onDragStart={noop} onDragEnd={noop} locateId={null} pulseId={null} pending={null} touch={false} />)
        }
      `,
      resolveDir: process.cwd(), loader: 'jsx',
    },
    platform: 'node', format: 'esm', bundle: true, write: false,
    alias: { 'react-dom/server': 'react-dom/server.browser' },
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  })
  const { render } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
  const now = Date.parse('2030-01-01T00:00:00.000Z')
  const row = { id: 'work:nw_1:run_1:wx1', entryType: 'newspic', workId: 'nw_1', runId: 'run_1', appId: 'wx1', rev: 3, title: '贴图排期', scheduledFor: '2030-01-03T12:00:00.000Z', publishedAt: null, archivedAt: null }
  const html = render([row], '2029-12-31', now)
  assert.match(html, /贴图排期/)
  assert.match(html, /贴图/)
  assert.match(html, /标记已发/)
  assert.match(html, /改期/)
  assert.match(html, /取消排期/)
  assert.doesNotMatch(html, /去排版复制/)

  const published = render([{ ...row, publishedAt: '2030-01-03T12:00:00.000Z' }], '2029-12-31', Date.parse('2030-01-05T00:00:00.000Z'))
  assert.match(published, /已发/)
  // 作品发布记录没有撤销 / 更正接口，不能露出会 404 的按钮
  assert.doesNotMatch(published, /撤销标记|改发表时间/)
})
