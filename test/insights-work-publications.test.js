// CLI 复盘和稿件复盘也要带上贴图发表记录：与界面同一套绑定，贴图数据不被误认成同名长文
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCli } from '../src/cli.js'
import { listGrowthCandidates } from '../src/article-review.js'
import { INSIGHTS_EMPTY } from '../src/insights.js'
import { markWorkPublished } from '../src/newspic-delivery.js'
import { migrateAllLegacyArticles } from '../src/newspic-migrate.js'
import { NewspicStore } from '../src/newspic-store.js'
import { JsonStore, Store } from '../src/store.js'

const DAY = '2026-12-15'

async function setup({ sameTitleArticle = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ws-ins-work-'))
  const newspicStore = new NewspicStore(dir)
  await migrateAllLegacyArticles({
    root: dir,
    newspicStore,
    articles: [{
      id: 'legacy_1', title: '旧文', createdAt: `${DAY}T00:00:00.000Z`, updatedAt: `${DAY}T00:00:00.000Z`, blocks: [], xhsRuns: [],
      derivatives: { xhs: { id: 'xr_1', styleId: 'ink', createdAt: `${DAY}T00:00:00.000Z`, payload: { title: '贴图专题', body: 'b', tags: [], cards: [{ id: 'c1', kind: 'cover', heading: 'h', html: '<div>h</div>' }] } } },
    }],
  })
  const work = await newspicStore.get((await newspicStore.list()).items[0].id)
  await markWorkPublished({ newspicStore, workId: work.id, expectedRev: work.rev, runId: work.activeRunId, appId: 'wx_a', at: `${DAY}T10:00:00.000Z` })
  const store = new Store(dir)
  if (sameTitleArticle) {
    await store.update(state => { state.articles.push({ id: 'art_1', title: '贴图专题', blocks: [], createdAt: `${DAY}T00:00:00.000Z`, updatedAt: `${DAY}T00:00:00.000Z` }) })
  }
  const insightsStore = new JsonStore(dir, { file: 'insights.json', empty: INSIGHTS_EMPTY })
  await insightsStore.update(state => {
    state.tendency = {
      fileName: 'export.xls', importedAt: `${DAY}T12:00:00.000Z`, window: { from: '2026-12-01', to: DAY },
      daily: [{ date: DAY, reads: 900, shares: 10 }],
      articles: [{ key: `${DAY}|贴图专题`, title: '贴图专题', publishedAt: DAY, reads: 900, channels: {} }],
    }
  })
  return { dir, store, insightsStore, newspicStore, workId: work.id }
}

function makeIo() {
  let out = ''
  return { stdout: { write(s) { out += s } }, stderr: { write() {} }, env: {}, read: () => out }
}

test('CLI insights summary：按贴图发表记录把数据行绑到作品', async () => {
  const { dir, workId } = await setup()
  const io = makeIo()
  assert.equal(await runCli(['insights', 'summary', '--data-dir', dir, '--json'], io), 0)
  const row = JSON.parse(io.read()).summary.articles.find(r => r.title === '贴图专题')
  assert.equal(row.targetType, 'work')
  assert.equal(row.workId, workId)
})

test('稿件复盘候选：同名同日的长文与贴图并存时不把贴图数据误认成长文', async () => {
  const { store, insightsStore, newspicStore } = await setup({ sameTitleArticle: true })
  const { missingReviewArticles } = await listGrowthCandidates({ store, insightsStore, newspicStore })
  const row = missingReviewArticles.find(r => r.title === '贴图专题')
  assert.equal(row.articleId, null)
  assert.equal(row.matched, false)
})
