import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportWorkspaceBackup, restoreWorkspaceBackup } from '../src/backup.js'
import { createDiskVfs } from '../src/backup-disk.js'
import { buildInsights } from '../src/insights.js'
import { storeNewspicAsset } from '../src/newspic-assets.js'
import {
  listAllWorkPublications,
  markWorkPublished,
  planWorkAccountPush,
  recordWorkDelivery,
  setWorkSchedule,
} from '../src/newspic-delivery.js'
import { computePageFingerprints, planIncrementalRedraw } from '../src/newspic-diff.js'
import { buildNewspicPromptChannels, inlineNewspicAssetsInHtml } from '../src/newspic-input.js'
import { assertWorkDeliverable, retryFailedPages, startRenderJob } from '../src/newspic-jobs.js'
import { applyOutlineRevision, planWorkOutline } from '../src/newspic-plan.js'
import { canDeliver } from '../src/newspic-service.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)

test('跨阶段恢复与宿主交付：服务端完整性门禁', () => {
  assert.equal(canDeliver({ pages: [] }), false)
  assert.equal(canDeliver({ pages: [{ state: 'ready' }, { state: 'failed' }] }), false)
  assert.equal(canDeliver({ pages: [{ state: 'ready' }, { state: 'ready' }] }), true)
})

test('端到端验收：空工作区无文章创建 → 素材隔离 → 先看大纲重启恢复 → 锁页 → 单页补绘 → 多账号推送 → 排期发布 → 复盘消歧 → 备份恢复', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-newspic-e2e-'))
  const restoredRoot = mkdtempSync(join(tmpdir(), 'ws-newspic-e2e-restore-'))
  const articleStore = new Store(root)
  const store = new NewspicStore(root)

  // 1. 上传操作截图（original）与参考海报（style），风格海报文字不得串入事实
  const shot = await storeNewspicAsset(root, TINY_PNG, { filename: 'step2.png' })
  const stylePoster = await storeNewspicAsset(root, TINY_PNG, { filename: 'poster.png' })
  const work = await store.create({
    title: 'AI 工作流实战',
    input: {
      prompt: '参考海报风格，第 2 页原样展示操作截图',
      refs: [
        { id: 'shot_2', hash: shot.hash, originalName: 'step2.png', roles: ['content', 'original'], extractedText: '配置 Webhook URL' },
        { id: 'style_1', hash: stylePoster.hash, originalName: 'poster.png', roles: ['style'], extractedText: '限时优惠 19.9 元' },
      ],
    },
  })
  const channels = buildNewspicPromptChannels({ prompt: work.input.prompt, refs: work.input.refs })
  assert.doesNotMatch(JSON.stringify(channels.facts), /19\.9/)

  // 2. 先看大纲模式策划一次，模拟重启后大纲与暂停态仍存在
  let planCalls = 0
  const planned = await planWorkOutline({
    newspicStore: store,
    workId: work.id,
    expectedRev: work.rev,
    mode: 'review',
    requestId: 'req_e2e',
    callPlanner: async () => {
      planCalls += 1
      return {
        title: 'AI 工作流实战',
        publishCopy: '3 张图掌握 AI 工作流',
        tags: ['AI', '工作流'],
        pages: [
          { id: 'p1', kind: 'cover', heading: 'AI 工作流实战', body: '三步搭建自动流', assetIds: [], locked: false },
          { id: 'p2', kind: 'steps', heading: '配置 Webhook', body: '见原图操作截图', assetIds: ['shot_2'], locked: true },
          { id: 'p3', kind: 'summary', heading: '总结与复盘', body: '收藏防走丢', assetIds: [], locked: false },
        ],
      }
    },
  })
  assert.equal(planCalls, 1)
  assert.equal(planned.nextState, 'awaiting-review')

  // 模拟重启：全新 Store 实例读取仍暂停在 awaiting-review
  const restarted = new NewspicStore(root)
  const reopened = await restarted.get(work.id)
  assert.equal(reopened.status, 'awaiting-review')
  assert.equal(reopened.outline.pages.length, 3)

  // 3. 锁定第 2 页：前置插页被拒绝，仅改第 3 页成功
  const badShift = structuredClone(reopened.outline)
  badShift.pages.unshift({ id: 'p0', kind: 'cover', heading: '插队页', body: 'x', assetIds: [] })
  assert.throws(() => applyOutlineRevision({ currentOutline: reopened.outline, nextOutline: badShift }), /锁定/)

  const editP3 = structuredClone(reopened.outline)
  editP3.pages[2].body = '收藏这 3 页直接照做'
  const revised = applyOutlineRevision({ currentOutline: reopened.outline, nextOutline: editP3 })
  const savedOutlineWork = await restarted.save(work.id, {
    expectedRev: reopened.rev,
    patch: { outline: revised.outline, outlineUndo: revised.undoSnapshot },
  })

  // 4. 渐进渲染：第 3 页首轮失败 -> 拦截交付 -> 仅补绘第 3 页（总渲染调用 3 + 1 = 4 次）
  let renderCalls = 0
  let failP3Once = true
  const renderPage = async ({ page }) => {
    renderCalls += 1
    if (page.id === 'p3' && failP3Once) {
      failP3Once = false
      throw new Error('瞬时限流')
    }
    const imgMarkup = page.id === 'p2'
      ? `<img data-trusted-original="1" data-page-id="p2" data-asset-id="shot_2" src="${shot.url}" />`
      : ''
    return { id: page.id, kind: page.kind, heading: page.heading, html: `<div>${page.heading}${imgMarkup}</div>` }
  }

  const firstRender = await startRenderJob({ root, newspicStore: restarted, workId: work.id, renderPage, concurrency: 2 })
  assert.equal(firstRender.status, 'partial')
  assert.equal(renderCalls, 3)
  const partialDetail = await restarted.get(work.id, { includeRuns: true })
  assert.throws(() => assertWorkDeliverable(partialDetail), /未完成|失败/)

  const retried = await retryFailedPages({ root, newspicStore: restarted, workId: work.id, renderPage, concurrency: 2 })
  assert.equal(retried.status, 'completed')
  assert.equal(renderCalls, 4)

  const readyDetail = await restarted.get(work.id, { includeRuns: true })
  assert.equal(assertWorkDeliverable(readyDetail), true)

  // 5. 纯发布文案修改零重绘
  const fp = computePageFingerprints(savedOutlineWork.outline)
  const copyEdit = { ...savedOutlineWork.outline, publishCopy: '新版发布文案' }
  const diff = planIncrementalRedraw({ prevOutline: savedOutlineWork.outline, nextOutline: copyEdit, prevFingerprints: fp })
  assert.deepEqual(diff.redrawPageIds, [])
  assert.equal(diff.publishCopyChanged, true)

  // 6. 多账号推送 A → B → A（纯文案零上传，改单页只传 1 张）
  const runId = readyDetail.activeRunId
  const afterA = await recordWorkDelivery({
    newspicStore: restarted,
    workId: work.id,
    expectedRev: readyDetail.rev,
    runId,
    appId: 'wx_A',
    mediaId: 'm_A',
    cardReceipts: { p1: { hash: 'h1', mediaId: 'i1' }, p2: { hash: 'h2', mediaId: 'i2' }, p3: { hash: 'h3', mediaId: 'i3' } },
    contentHash: 'c1',
  })
  const afterB = await recordWorkDelivery({
    newspicStore: restarted,
    workId: work.id,
    expectedRev: afterA.rev,
    runId,
    appId: 'wx_B',
    mediaId: 'm_B',
    cardReceipts: { p1: { hash: 'h1', mediaId: 'b1' }, p2: { hash: 'h2', mediaId: 'b2' }, p3: { hash: 'h3', mediaId: 'b3' } },
    contentHash: 'c1',
  })
  const pushATextOnly = planWorkAccountPush({ work: afterB, runId, appId: 'wx_A', cardHashes: { p1: 'h1', p2: 'h2', p3: 'h3' }, contentHash: 'c2' })
  assert.equal(pushATextOnly.mode, 'update')
  assert.deepEqual(pushATextOnly.uploadPageIds, [])
  const pushAOnePage = planWorkAccountPush({ work: afterB, runId, appId: 'wx_A', cardHashes: { p1: 'h1', p2: 'h2', p3: 'h3_new' }, contentHash: 'c2' })
  assert.deepEqual(pushAOnePage.uploadPageIds, ['p3'])

  // 7. 排期与正式发布分离 + 复盘同日同名冲突消歧
  const scheduled = await setWorkSchedule({
    newspicStore: restarted,
    workId: work.id,
    expectedRev: afterB.rev,
    runId,
    appId: 'wx_A',
    at: '2026-12-20T09:00:00.000Z',
  })
  const published = await markWorkPublished({
    newspicStore: restarted,
    workId: work.id,
    expectedRev: scheduled.rev,
    runId,
    appId: 'wx_A',
    at: '2026-12-15T10:00:00.000Z',
    nowMs: Date.parse('2026-12-15T12:00:00.000Z'),
  })
  const workPubs = await listAllWorkPublications(restarted)
  assert.equal(workPubs.length, 1)

  const insights = buildInsights(
    {
      v: 1,
      tendency: {
        window: { from: '2026-12-01', to: '2026-12-15' },
        daily: [{ date: '2026-12-15', reads: 1000 }],
        articles: [{ key: '2026-12-15|AI 工作流实战', title: 'AI 工作流实战', publishedAt: '2026-12-15', reads: 1000, channels: {} }],
      },
      matches: {},
      hooks: {},
      details: [],
      experiments: [],
    },
    [{ id: 'art_same', title: 'AI 工作流实战', publishedAt: '2026-12-15T09:00:00.000Z', blocks: [] }],
    'all',
    { workPublications: workPubs },
  )
  assert.equal(insights.articles[0].matched, false)
  assert.equal(insights.articles[0].ambiguousCandidates.length, 2)

  // 8. 备份并恢复到全新目录：作品、版本、受控原图离线内联导出全部完好，且稿面保持 0 篇文章
  const backup = await exportWorkspaceBackup({ vfs: createDiskVfs(root), version: '0.4.17', host: 'dsh' })
  await restoreWorkspaceBackup(backup.bytes, { vfs: createDiskVfs(restoredRoot) })

  const restoredStore = new NewspicStore(restoredRoot)
  const restoredDetail = await restoredStore.get(work.id, { includeRuns: true })
  const p2Html = restoredDetail.runs[0].payload.cards.find(c => c.id === 'p2').html
  const inlinedHtml = await inlineNewspicAssetsInHtml(p2Html, restoredRoot)
  assert.match(inlinedHtml, /data:image\/png;base64,/)
  assert.equal((await articleStore.read()).articles.length, 0)
  assert.equal(published.publications.length, 1)
})
