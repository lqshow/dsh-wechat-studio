import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateArticleLegacyXhs } from '../src/newspic-migrate.js'
import { NewspicStore } from '../src/newspic-store.js'

const run = (id, title) => ({
  id,
  styleId: 'ink',
  createdAt: '2026-12-01T00:00:00.000Z',
  payload: { title, body: 'b', tags: [], cards: [{ id: 'c1', kind: 'cover', heading: title, lines: ['x'], html: `<div>${title}</div>` }] },
})

async function migrate(xhsRuns) {
  const root = mkdtempSync(join(tmpdir(), 'np-runid-'))
  const ns = new NewspicStore(root)
  const article = { id: 'a1', title: 't', createdAt: '2026-12-01T00:00:00.000Z', blocks: [], xhsRuns }
  const { work } = await migrateArticleLegacyXhs({ root, newspicStore: ns, article })
  const detail = await ns.get(work.id, { includeRuns: true })
  return { ns, article, root, detail }
}

test('duplicate legacy run ids keep every version', async () => {
  const { detail } = await migrate([run('xr_1', '第一版'), run('xr_1', '第二版')])
  assert.deepEqual(detail.runs.map(r => r.payload.title).sort(), ['第一版', '第二版'])
  assert.equal(new Set(detail.runs.map(r => r.id)).size, 2)
  assert.ok(detail.runs.some(r => r.id === 'xr_1'), 'the first occurrence keeps its id')
})

test('an invalid legacy run id gets a valid one instead of failing the migration', async () => {
  const { detail, ns, article, root } = await migrate([run('xr 1/../x', '坏 ID'), run('xr_2', '正常')])
  assert.deepEqual(detail.runs.map(r => r.payload.title).sort(), ['坏 ID', '正常'])
  assert.ok(detail.runs.every(r => /^[A-Za-z0-9_-]{1,80}$/.test(r.id)))
  // 幂等：再迁移一次不报错、不重复
  const again = await migrateArticleLegacyXhs({ root, newspicStore: ns, article })
  assert.equal(again.work?.id ?? detail.id, detail.id)
  assert.equal((await ns.get(detail.id, { includeRuns: true })).runs.length, 2)
})
