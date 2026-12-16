// 独立贴图数据丢失类缺陷回归：文章投影归属、素材护图白名单、冲突副本回执、整套重生成不覆盖旧版本。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planThreeWayMerge } from '../src/cloud-merge.js'
import { sanitizeXhsCardHtml } from '../src/derive-shared.js'
import { startRenderJob } from '../src/newspic-jobs.js'
import { migrateArticleLegacyXhs } from '../src/newspic-migrate.js'
import {
  copyNewspicWork,
  createNewspicWork,
  deleteNewspicRun,
  resolveMigratedWorkForArticle,
} from '../src/newspic-service.js'
import { NewspicStore } from '../src/newspic-store.js'
import { buildConflictWorkCopy } from '../src/newspic-sync.js'
import { Store } from '../src/store.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const HASH = 'a'.repeat(64)

async function seedMigratedArticle(root) {
  const store = new Store(root)
  const ns = new NewspicStore(root)
  const runs = [
    { id: 'xr_1', payload: { title: '旧图卡', body: '正文', cards: [{ id: 'c1', html: '<div>v1</div>' }] } },
    { id: 'xr_2', payload: { title: '旧图卡', body: '正文', cards: [{ id: 'c1', html: '<div>v2</div>' }] } },
  ]
  await store.update(s => {
    s.articles.push({
      id: 'art_1',
      title: '母稿',
      blocks: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      derivatives: { xhs: structuredClone(runs[1]) },
      xhsRuns: structuredClone(runs),
    })
  })
  const article = (await store.read()).articles.find(a => a.id === 'art_1')
  const migrated = await migrateArticleLegacyXhs({ root, newspicStore: ns, article })
  return { store, ns, work: migrated.work }
}

test('P0-6: 复制迁移作品不继承迁移标记，副本删版本不得改写母稿旧图卡', async () => {
  const root = tmp('ws-np-loss-copy-')
  const { store, ns, work } = await seedMigratedArticle(root)
  assert.equal(work.source.migratedFromLegacy, true)

  const { work: copy, runs } = await copyNewspicWork({ newspicStore: ns, store, workId: work.id })
  assert.equal(copy.source.kind, 'article')
  assert.equal(copy.source.id, 'art_1')
  assert.equal(Object.hasOwn(copy.source, 'migratedFromLegacy'), false)

  // 即使副本仍带迁移标记（旧数据/冲突副本），也必须按 legacyMap 归属拒绝投影
  await ns.save(copy.id, { allowUnchecked: true, mutate(d) { d.source.migratedFromLegacy = true } })
  await deleteNewspicRun({ newspicStore: ns, store, workId: copy.id, allowUnchecked: true, runId: runs[0].id })

  const article = (await store.read()).articles.find(a => a.id === 'art_1')
  assert.deepEqual(article.xhsRuns.map(r => r.id), ['xr_1', 'xr_2'])
  assert.equal(article.derivatives.xhs.id, 'xr_2')
})

test('P0-6: 迁移后作品是唯一数据源，原始迁移作品删版本也不再回写母稿', async () => {
  const root = tmp('ws-np-loss-owner-')
  const { store, ns, work } = await seedMigratedArticle(root)
  await deleteNewspicRun({ newspicStore: ns, store, workId: work.id, allowUnchecked: true, runId: 'xr_1' })
  const article = (await store.read()).articles.find(a => a.id === 'art_1')
  assert.deepEqual(article.xhsRuns.map(r => r.id), ['xr_1', 'xr_2'])
  assert.deepEqual((await ns.get(work.id)).runSummaries.map(r => r.id), ['xr_2'])
})

test('P0-6: 外部创建作品不能自称迁移作品', async () => {
  const root = tmp('ws-np-loss-create-')
  const { store, ns } = await seedMigratedArticle(root)
  const { work } = await createNewspicWork({
    newspicStore: ns,
    store,
    title: '伪造',
    source: { kind: 'article', id: 'art_1', migratedFromLegacy: true },
  })
  assert.equal(work.source.id, 'art_1')
  assert.equal(Object.hasOwn(work.source, 'migratedFromLegacy'), false)
})

test('P0-6: 旧文章接口只解析到 legacyMap 登记的迁移作品，忽略不匹配的 workId', async () => {
  const root = tmp('ws-np-loss-resolve-')
  const { store, ns, work } = await seedMigratedArticle(root)
  const other = await ns.create({ title: '无关作品' })
  assert.equal(await resolveMigratedWorkForArticle({ store, newspicStore: ns, articleId: 'art_1', workId: other.id }), null)
  assert.equal((await resolveMigratedWorkForArticle({ store, newspicStore: ns, articleId: 'art_1', workId: work.id })).id, work.id)
  assert.equal((await resolveMigratedWorkForArticle({ store, newspicStore: ns, articleId: 'art_1' })).id, work.id)
  assert.equal(await resolveMigratedWorkForArticle({ store, newspicStore: ns, articleId: 'art_none' }), null)
})

test('P0-7: 卡片清洗保留独立素材地址与护图标记，仍拒绝非法素材地址', () => {
  const html = sanitizeXhsCardHtml([
    '<div>',
    `<img data-trusted-original="1" data-page-id="p1" data-asset-id="ref_1" src="/wechat-studio/newspic/assets?hash=${HASH}" alt="原图" />`,
    `<img data-fixed-brand="1" data-asset-id="logo" src="/wechat-studio/newspic/assets?hash=${HASH}" />`,
    '<img data-trusted-original="1" src="/wechat-studio/newspic/assets?hash=../../secret" />',
    '<img src="/wechat-studio/other?hash=1" />',
    '</div>',
  ].join(''))
  assert.match(html, new RegExp(`data-trusted-original="1" data-page-id="p1" data-asset-id="ref_1" src="/wechat-studio/newspic/assets\\?hash=${HASH}"`))
  assert.match(html, new RegExp(`data-fixed-brand="1" data-asset-id="logo" src="/wechat-studio/newspic/assets\\?hash=${HASH}"`))
  assert.doesNotMatch(html, /secret|\/wechat-studio\/other/)
  // 非法地址被剥掉 src 后护图标记仍在，导出缺图校验能拦下
  assert.match(html, /<img data-trusted-original="1" \/>/)
})

test('P0-8: 冲突副本保留本机独有推送回执、排期与发布记录，不复制远端已有回执', () => {
  const localWork = {
    schemaVersion: 1,
    id: 'nw_1',
    rev: 5,
    title: '本机版本',
    source: null,
    activeRunId: 'r1',
    runSummaries: [{ id: 'r1' }],
    deliveries: {
      '["nw_1","r1","wx_local"]': { workId: 'nw_1', runId: 'r1', appId: 'wx_local', mediaId: 'm_local', cardReceipts: { c1: 'img_1' } },
      '["nw_1","r1","wx_shared"]': { workId: 'nw_1', runId: 'r1', appId: 'wx_shared', mediaId: 'm_shared' },
    },
    schedules: { 'work:nw_1:r1:wx_local': { workId: 'nw_1', runId: 'r1', appId: 'wx_local', scheduledFor: '2026-12-20T01:00:00.000Z' } },
    publications: [{ id: 'pub_local', workId: 'nw_1', runId: 'r1', appId: 'wx_local', publishedAt: '2026-12-14T01:00:00.000Z' }],
  }
  const remoteWork = {
    schemaVersion: 1,
    id: 'nw_1',
    rev: 5,
    title: '远端版本',
    deliveries: { '["nw_1","r9","wx_shared"]': { mediaId: 'm_shared' } },
    schedules: {},
    publications: [],
  }
  const localRuns = [{ id: 'r1', workId: 'nw_1', wechatNewspic: { mediaId: 'm_local' }, payload: { cards: [] } }]
  let n = 0
  const { work, runs } = buildConflictWorkCopy({
    localWork,
    localRuns,
    remoteWork,
    newWorkId: 'nw_copy',
    newRunId: () => `run_new${++n}`,
  })
  assert.deepEqual(Object.keys(work.deliveries), ['["nw_copy","run_new1","wx_local"]'])
  const kept = work.deliveries['["nw_copy","run_new1","wx_local"]']
  assert.equal(kept.mediaId, 'm_local')
  assert.equal(kept.workId, 'nw_copy')
  assert.deepEqual(kept.cardReceipts, { c1: 'img_1' })
  assert.deepEqual(Object.keys(work.schedules), ['work:nw_copy:run_new1:wx_local'])
  assert.equal(work.publications.length, 1)
  assert.equal(work.publications[0].runId, 'run_new1')
  assert.deepEqual(runs[0].wechatNewspic, { mediaId: 'm_local' })
})

test('P0-8: 云同步冲突时把远端 work 传给冲突副本，本机独有 mediaId 不丢失', async () => {
  const workPath = 'newspic/works/nw_1/work.json'
  const runPath = 'newspic/works/nw_1/runs/r1.json'
  const baseWork = { schemaVersion: 1, id: 'nw_1', rev: 1, title: '原作品', deliveries: {} }
  const localWork = {
    ...baseWork,
    rev: 3,
    title: '本机',
    activeRunId: 'r1',
    runSummaries: [{ id: 'r1' }],
    deliveries: { '["nw_1","r1","wx1"]': { workId: 'nw_1', runId: 'r1', appId: 'wx1', mediaId: 'm_local' } },
  }
  const remoteWork = { ...baseWork, rev: 2, title: '远端' }
  const run = { id: 'r1', workId: 'nw_1', payload: { cards: [] } }
  const plan = await planThreeWayMerge({
    baseFiles: { [workPath]: { sha256: '1'.repeat(64), size: 1 } },
    localFiles: { [workPath]: { sha256: '2'.repeat(64), size: 1 }, [runPath]: { sha256: '4'.repeat(64), size: 1 } },
    remoteFiles: { [workPath]: { sha256: '3'.repeat(64), size: 1 } },
    readBaseJson: async () => baseWork,
    readLocalJson: async p => (p === runPath ? run : localWork),
    readRemoteJson: async () => remoteWork,
    deviceShortId: 'mac1',
    deviceName: 'Mac',
    newId: () => 'nw_conflict_copy',
  })
  const conflict = plan.pendingConflicts.find(c => c.kind === 'newspic-work')
  assert.ok(conflict)
  const kept = Object.values(conflict.conflictWork.deliveries)
  assert.equal(kept.length, 1)
  assert.equal(kept[0].mediaId, 'm_local')
  assert.equal(kept[0].workId, conflict.conflictWork.id)
})

test('P0-4: 整套重新生成新建版本，不覆盖已有（含手改）版本；按页重绘仍在原版本上合并', async () => {
  const root = tmp('ws-np-loss-render-')
  const ns = new NewspicStore(root)
  const created = await ns.create({
    title: '作品',
    outline: {
      title: '作品',
      pages: [
        { id: 'p1', kind: 'cover', heading: '封面', body: '一' },
        { id: 'p2', kind: 'list', heading: '二', body: '二' },
      ],
    },
  })
  const handEdited = await ns.saveRun(created.id, {
    expectedRev: created.rev,
    run: { id: 'run_hand', payload: { title: '作品', cards: [{ id: 'p1', html: '<div>手改封面</div>' }, { id: 'p2', html: '<div>手改二</div>' }] } },
  })
  assert.equal(handEdited.work.activeRunId, 'run_hand')

  const renderPage = async ({ page }) => ({ id: page.id, html: `<div>新${page.id}</div>` })
  const full = await startRenderJob({ root, newspicStore: ns, workId: created.id, renderPage, concurrency: 2 })
  assert.equal(full.status, 'completed')
  assert.notEqual(full.runId, 'run_hand')

  const oldRun = await ns.getRun(created.id, 'run_hand')
  assert.deepEqual(oldRun.payload.cards.map(c => c.html), ['<div>手改封面</div>', '<div>手改二</div>'])
  const newRun = await ns.getRun(created.id, full.runId)
  assert.deepEqual(newRun.payload.cards.map(c => c.html), ['<div>新p1</div>', '<div>新p2</div>'])
  const work = await ns.get(created.id)
  assert.equal(work.activeRunId, full.runId)
  assert.deepEqual(work.runSummaries.map(r => r.id).sort(), [full.runId, 'run_hand'].sort())

  // 按页重绘：只替换目标页，同一版本上的其他页保留
  const single = await startRenderJob({
    root,
    newspicStore: ns,
    workId: created.id,
    targetPageIds: ['p2'],
    renderPage: async ({ page }) => ({ id: page.id, html: `<div>重绘${page.id}</div>` }),
  })
  assert.equal(single.runId, full.runId)
  const merged = await ns.getRun(created.id, full.runId)
  assert.deepEqual(merged.payload.cards.map(c => c.html), ['<div>新p1</div>', '<div>重绘p2</div>'])
})

test('P0-4: 逐页写回在作品锁内读取最新版本，保留同一版本上的并发修改', async () => {
  const root = tmp('ws-np-loss-lockread-')
  const ns = new NewspicStore(root)
  const work = await ns.create({ title: '作品' })
  const first = await ns.saveRun(work.id, {
    expectedRev: work.rev,
    run: { id: 'run_1', payload: { cards: [{ id: 'p1', html: 'a' }, { id: 'p2', html: 'b' }] } },
  })
  // 模拟锁外读取之后发生的并发修改
  await ns.saveRun(work.id, {
    expectedRev: first.work.rev,
    run: { id: 'run_1', payload: { cards: [{ id: 'p1', html: 'a' }, { id: 'p2', html: '用户手改' }] } },
  })
  let seen = null
  await ns.saveRunAndMutateWork(work.id, {
    allowUnchecked: true,
    runId: 'run_1',
    run: current => {
      seen = current
      const next = structuredClone(current)
      next.payload.cards[0] = { id: 'p1', html: '渲染结果' }
      return next
    },
  })
  assert.equal(seen.payload.cards[1].html, '用户手改')
  const saved = await ns.getRun(work.id, 'run_1')
  assert.deepEqual(saved.payload.cards.map(c => c.html), ['渲染结果', '用户手改'])
  await assert.rejects(
    ns.saveRunAndMutateWork(work.id, { allowUnchecked: true, run: () => ({}) }),
    /必须指定版本 ID/,
  )
})
