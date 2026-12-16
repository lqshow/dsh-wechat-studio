// 作品列表规模：已迁移的旧文章不再每次列表都加锁重走迁移；内部全量查询与首页列表不在 100/500 处悄悄截断
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore } from '../src/newspic-store.js'
import { migrateAllLegacyArticles } from '../src/newspic-migrate.js'
import { listAllWorkPublications, markWorkPublished } from '../src/newspic-delivery.js'

const legacyArticle = id => ({
  id,
  title: `旧文章${id}`,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
  blocks: [],
  derivatives: { xhs: { id: `xr_${id}`, styleId: 'ink', createdAt: '2026-12-02T00:00:00.000Z', payload: { title: 't', body: 'b', tags: [], cards: [{ id: 'c1', kind: 'cover', heading: 'h', html: '<div>h</div>' }] } } },
  xhsRuns: [],
})

// 往索引里塞 n 条更新时间更晚的作品摘要，让真实作品排到第 n+1 位
async function padIndex(ns, n) {
  await ns.list()
  await ns.indexStore.update(index => {
    for (let i = 0; i < n; i++) {
      const id = `w_pad${String(i).padStart(4, '0')}`
      index.items[id] = { id, title: id, status: 'draft', updatedAt: '2099-01-01T00:00:00.000Z', createdAt: '2099-01-01T00:00:00.000Z' }
    }
    return index
  })
}

test('已迁移的旧文章：再次列表时不再逐篇加锁读作品', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-scale-mig-'))
  const ns = new NewspicStore(root)
  const articles = ['a1', 'a2', 'a3'].map(legacyArticle)
  assert.equal((await migrateAllLegacyArticles({ root, newspicStore: ns, articles })).migratedCount, 3)
  let gets = 0
  const get = ns.get.bind(ns)
  ns.get = async (...args) => { gets += 1; return get(...args) }
  const again = await migrateAllLegacyArticles({ root, newspicStore: ns, articles })
  assert.equal(again.migratedCount, 0)
  assert.equal(gets, 0)
})

test('作品超过 500 个：发表记录汇总不漏掉排在后面的作品', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-scale-pub-'))
  const ns = new NewspicStore(root)
  await migrateAllLegacyArticles({ root, newspicStore: ns, articles: [legacyArticle('a1')] })
  const work = await ns.get((await ns.list()).items[0].id)
  await markWorkPublished({ newspicStore: ns, workId: work.id, expectedRev: work.rev, runId: work.activeRunId, appId: 'wx_a', at: '2026-12-01T00:00:00.000Z' })
  assert.equal((await listAllWorkPublications(ns)).length, 1)
  await padIndex(ns, 520)
  const pubs = await listAllWorkPublications(ns)
  assert.ok(pubs.some(p => p.workId === work.id), '最早的作品的发表记录被截掉了')
})

test('首页作品列表：超过单页上限时分页拉全', async t => {
  const { getApiTransport, setApiTransport } = await import('../client/runtime.js')
  const { loadNewspicWorks, getState, setState } = await import('../client/state.js')
  const prev = getApiTransport()
  t.after(() => { setApiTransport(prev); setState({ newspicWorks: [], newspicTotal: 0 }) })
  const all = Array.from({ length: 650 }, (_, i) => ({ id: `w${i}` }))
  setApiTransport(async path => {
    const q = new URL(path, 'http://x/').searchParams
    const offset = Number(q.get('offset') || 0)
    const limit = Math.min(500, Number(q.get('limit') || 100))
    return { items: all.slice(offset, offset + limit), total: all.length }
  })
  await loadNewspicWorks({ includeArchived: true })
  assert.equal(getState().newspicWorks.length, 650)
  assert.equal(new Set(getState().newspicWorks.map(w => w.id)).size, 650)
})
