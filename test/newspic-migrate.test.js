import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore } from '../src/newspic-store.js'
import {
  buildOutlineCandidateFromRun,
  ensureArticleNewspicDetached,
  legacyKey,
  migrateAllLegacyArticles,
  migrateArticleLegacyXhs,
} from '../src/newspic-migrate.js'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

function makeLegacyArticle(id = 'a1', extra = {}) {
  return {
    id,
    title: '老文章标题',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    blocks: [{ id: 'b1', text: '正文第一段' }],
    derivatives: {
      xhs: {
        id: 'xr_2',
        styleId: 'magazine',
        styleLabel: '杂志',
        createdAt: '2026-12-02T00:00:00.000Z',
        editedAt: '2026-12-02T01:00:00.000Z',
        wechatNewspic: { mediaId: 'media_2', appId: 'wx_a', pushedAt: '2026-12-02T02:00:00.000Z' },
        payload: {
          title: '老文章小绿书',
          body: '发布文案',
          tags: ['标签1'],
          cards: [
            { id: 'c1', kind: 'cover', heading: '封面页', lines: ['核心观点'], html: '<div class="card">封面</div>' },
          ],
        },
      },
    },
    xhsRuns: [
      {
        id: 'xr_1',
        styleId: 'ink',
        styleLabel: '山水',
        createdAt: '2026-12-01T10:00:00.000Z',
        payload: {
          title: '第一版',
          body: '文案1',
          tags: [],
          cards: [{ id: 'c0', kind: 'cover', heading: '初版封面', lines: ['亮点'], html: '<div>初版</div>' }],
        },
      },
      {
        id: 'xr_2',
        styleId: 'magazine',
        styleLabel: '杂志',
        createdAt: '2026-12-02T00:00:00.000Z',
        editedAt: '2026-12-02T01:00:00.000Z',
        wechatNewspic: { mediaId: 'media_2', appId: 'wx_a', pushedAt: '2026-12-02T02:00:00.000Z' },
        payload: {
          title: '老文章小绿书',
          body: '发布文案',
          tags: ['标签1'],
          cards: [
            { id: 'c1', kind: 'cover', heading: '封面页', lines: ['核心观点'], html: '<div class="card">封面</div>' },
          ],
        },
      },
    ],
    ...extra,
  }
}

test('旧文章图卡迁移与删除保护', () => {
  assert.equal(legacyKey('a1'), legacyKey('a1'))
  assert.notEqual(legacyKey('a1'), legacyKey('a2'))
})

test('幂等迁移保留多版本、活动版本、手改与已推回执，并收拢卡片本地图片', async () => {
  const root = tmp('ws-newspic-mig-')
  const store = new NewspicStore(root)

  // 写入一个备稿图片供旧卡片引用
  const prepAssetId = '11111111-1111-4111-8111-111111111111'
  mkdirSync(join(root, 'prep-assets'), { recursive: true })
  writeFileSync(join(root, 'prep-assets', `${prepAssetId}.png`), TINY_PNG)

  const article = makeLegacyArticle('a_img')
  article.xhsRuns[1].payload.cards[0].html = `<div class="card"><img src="/wechat-studio/prep/assets?id=${prepAssetId}&ext=png" /></div>`
  article.derivatives.xhs = structuredClone(article.xhsRuns[1])

  const first = await migrateArticleLegacyXhs({ root, newspicStore: store, article })
  assert.equal(first.migrated, true)
  assert.equal(first.work.activeRunId, 'xr_2')
  assert.equal(first.work.runSummaries.length, 2)

  const detail = await store.get(first.work.id, { includeRuns: true })
  assert.equal(detail.runs.length, 2)
  assert.equal(detail.runs[1].editedAt, '2026-12-02T01:00:00.000Z')
  assert.equal(detail.runs[1].wechatNewspic.mediaId, 'media_2')
  assert.match(detail.runs[1].payload.cards[0].html, /\/wechat-studio\/newspic\/assets\?hash=[a-f0-9]{64}/)
  assert.doesNotMatch(detail.runs[1].payload.cards[0].html, /prep\/assets/)

  // 重复迁移返回同一作品，不重复创建
  const second = await migrateArticleLegacyXhs({ root, newspicStore: store, article })
  assert.equal(second.work.id, first.work.id)
  assert.equal((await store.list()).items.length, 1)
})

test('映射写入前崩溃后重跑找回同一作品，绝不重复创建', async () => {
  const root = tmp('ws-newspic-crash-')
  const store = new NewspicStore(root)
  const article = makeLegacyArticle('a_crash')

  const crashed = await migrateArticleLegacyXhs({
    root,
    newspicStore: store,
    article,
    stopBeforeMapping: true,
  })
  assert.equal(crashed.committed, false)

  const recovered = await migrateArticleLegacyXhs({ root, newspicStore: store, article })
  assert.equal(recovered.work.id, crashed.work.id)
  assert.equal((await store.list()).items.length, 1)
})

test('归档或删除迁移后的作品不会触发旧数据再次导入', async () => {
  const root = tmp('ws-newspic-tombstone-')
  const store = new NewspicStore(root)
  const article = makeLegacyArticle('a_del')

  const first = await migrateArticleLegacyXhs({ root, newspicStore: store, article })
  await store.archive(first.work.id, { expectedRev: first.work.rev })
  const afterArchive = await migrateArticleLegacyXhs({ root, newspicStore: store, article })
  assert.equal(afterArchive.work.id, first.work.id)
  assert.equal((await store.list({ includeArchived: true })).items.length, 1)

  await store.remove(first.work.id)
  const afterRemove = await migrateArticleLegacyXhs({ root, newspicStore: store, article })
  assert.equal(afterRemove.skippedDeleted, true)
  assert.equal((await store.list({ includeArchived: true })).items.length, 0)
})

test('旧作品无大纲可继续导出，主动返回大纲才构建候选且不改写原卡片', async () => {
  const root = tmp('ws-newspic-outline-cand-')
  const store = new NewspicStore(root)
  const article = makeLegacyArticle('a_legacy')
  const { work } = await migrateArticleLegacyXhs({ root, newspicStore: store, article })
  assert.equal(work.outline, null)

  const detail = await store.get(work.id, { includeRuns: true })
  const candidate = buildOutlineCandidateFromRun(detail.runs[1])
  assert.equal(candidate.title, '老文章小绿书')
  assert.equal(candidate.pages.length, 1)
  assert.equal(candidate.pages[0].heading, '封面页')
  assert.equal(candidate.source, 'reconstructed-from-run')
})

test('删文前校验依赖已独立；首次进作品库可批量幂等迁移所有旧文章图卡', async () => {
  const root = tmp('ws-newspic-detach-')
  const store = new NewspicStore(root)
  const missingImgArticle = makeLegacyArticle('a_missing')
  missingImgArticle.xhsRuns[1].payload.cards[0].html = '<img src="/wechat-studio/prep/assets?id=22222222-2222-4222-8222-222222222222&ext=png" />'
  missingImgArticle.derivatives.xhs = structuredClone(missingImgArticle.xhsRuns[1])

  // 缺失依赖时阻止删文
  await assert.rejects(
    () => ensureArticleNewspicDetached({ root, newspicStore: store, article: missingImgArticle }),
    /素材|依赖/,
  )

  // 正常文章先批量迁移再校验放行
  const goodArticle = makeLegacyArticle('a_good')
  const batch = await migrateAllLegacyArticles({ root, newspicStore: store, articles: [goodArticle] })
  assert.equal(batch.migratedCount, 1)
  const detached = await ensureArticleNewspicDetached({ root, newspicStore: store, article: goodArticle })
  assert.equal(detached.ok, true)
})
