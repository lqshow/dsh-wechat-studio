import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NEWSPIC_SCHEMA_VERSION,
  copyWork,
  createWork,
  isValidWorkId,
  workKey,
} from '../src/newspic-model.js'
import {
  deriveDraftKey,
  deriveWorkDraftKey,
  hasUnsavedWorkDraft,
  migrateLegacyDeriveDraft,
  resolveWorkDraftEntry,
} from '../client/derive-draft-model.js'

test('拆开作品、版本和来源', () => {
  assert.notEqual(workKey('w1', 'v1'), workKey('w2', 'v1'))
  assert.notEqual(workKey('w1', 'v1'), workKey('w1', 'v2'))
  assert.equal(workKey('w1', 'v1'), workKey('w1', 'v1'))
  assert.equal(isValidWorkId('nw_abc123'), true)
  assert.equal(isValidWorkId('../bad'), false)
  assert.equal(isValidWorkId(''), false)
})

test('createWork 服务端传入 ID 与时间，初始 rev 为 1，来源可空', () => {
  const work = createWork({
    id: 'nw_1',
    now: '2026-12-15T10:00:00.000Z',
    title: '一句话贴图',
    input: { prompt: '做一套 6 页教程' },
  })
  assert.equal(work.schemaVersion, NEWSPIC_SCHEMA_VERSION)
  assert.equal(work.id, 'nw_1')
  assert.equal(work.rev, 1)
  assert.equal(work.createdAt, '2026-12-15T10:00:00.000Z')
  assert.equal(work.updatedAt, '2026-12-15T10:00:00.000Z')
  assert.equal(work.source, null)
  assert.equal(work.activeRunId, null)
  assert.deepEqual(work.runSummaries, [])
  assert.deepEqual(work.deliveries, {})
  assert.equal(work.jobs, undefined) // 任务状态在本机 .jobs，不进 work.json
  assert.deepEqual(work.schedules, {})
  assert.deepEqual(work.publications, [])
  assert.equal(work.archivedAt, null)

  assert.throws(() => createWork({ id: '', now: '2026-12-15T10:00:00.000Z' }))
  assert.throws(() => createWork({ id: '../evil', now: '2026-12-15T10:00:00.000Z' }))
})

test('同源不同作品、同作品不同版本、不同入口同版本键隔离与共享', () => {
  const source = { kind: 'article', id: 'art_1', title: 'n8n 教程', snapshotHash: 'h1' }
  const w1 = createWork({ id: 'nw_a', now: '2026-12-15T10:00:00.000Z', title: '新手入门', source })
  const w2 = createWork({ id: 'nw_b', now: '2026-12-15T10:01:00.000Z', title: '常见报错', source })

  assert.equal(w1.source.id, w2.source.id)
  assert.notEqual(w1.id, w2.id)
  assert.notEqual(deriveWorkDraftKey(w1.id, 'r1'), deriveWorkDraftKey(w2.id, 'r1'))
  assert.notEqual(deriveWorkDraftKey(w1.id, 'r1'), deriveWorkDraftKey(w1.id, 'r2'))

  // 稿面、作品库、一稿多发小红书入口都使用同一个 workId + runId 键
  const fromPaper = deriveWorkDraftKey(w1.id, 'r1')
  const fromStudio = deriveWorkDraftKey(w1.id, 'r1')
  const fromDeriveXhs = deriveWorkDraftKey(w1.id, 'r1')
  assert.equal(fromPaper, fromStudio)
  assert.equal(fromStudio, fromDeriveXhs)
})

test('copyWork 深拷贝输入与所选版本，生成新 ID 并清空排期、任务、推送和已发布状态', () => {
  const original = createWork({
    id: 'nw_src',
    now: '2026-12-15T10:00:00.000Z',
    title: '原作品',
    source: { kind: 'article', id: 'art_1', title: '母稿' },
    input: { prompt: '原始需求', refs: [{ id: 'ref_1', roles: ['original'] }] },
  })
  original.rev = 7
  original.activeRunId = 'run_1'
  original.outline = { title: '大纲', pages: [{ id: 'p1', heading: '封面' }] }
  original.runSummaries = [
    { id: 'run_1', styleId: 'ink', cardCount: 2, createdAt: '2026-12-15T10:00:00.000Z' },
  ]
  original.jobs = { active: { id: 'job_1', status: 'running' } }
  original.deliveries = { '["nw_src","run_1","wx1"]': { mediaId: 'm1', pushedAt: '2026-12-15T10:05:00.000Z' } }
  original.schedules = { 'work:nw_src:run_1:wx1': { scheduledFor: '2026-12-20T09:00:00.000Z' } }
  original.publications = [{ id: 'pub_1', runId: 'run_1', publishedAt: '2026-12-15T11:00:00.000Z' }]
  original.archivedAt = '2026-12-15T12:00:00.000Z'

  const runs = [{
    id: 'run_1',
    styleId: 'ink',
    payload: { title: '原作品', cards: [{ id: 'c1', heading: '第一页' }] },
    wechatNewspic: { mediaId: 'm1', appId: 'wx1' },
  }]

  const { work: copied, runs: copiedRuns } = copyWork(original, {
    runs,
    newWorkId: 'nw_copy',
    newRunId: () => 'run_copy_1',
    now: '2026-12-15T13:00:00.000Z',
  })

  assert.equal(copied.id, 'nw_copy')
  assert.equal(copied.rev, 1)
  assert.equal(copied.createdAt, '2026-12-15T13:00:00.000Z')
  assert.equal(copied.activeRunId, 'run_copy_1')
  assert.equal(copied.jobs, undefined)
  assert.deepEqual(copied.deliveries, {})
  assert.deepEqual(copied.schedules, {})
  assert.deepEqual(copied.publications, [])
  assert.equal(copied.archivedAt, null)
  assert.equal(copiedRuns.length, 1)
  assert.equal(copiedRuns[0].id, 'run_copy_1')
  assert.equal(copiedRuns[0].wechatNewspic, undefined)

  // 修改副本不影响原作品
  copied.input.refs[0].roles.push('content')
  copied.outline.pages[0].heading = '改了'
  copiedRuns[0].payload.cards[0].heading = '副本改了'
  assert.deepEqual(original.input.refs[0].roles, ['original'])
  assert.equal(original.outline.pages[0].heading, '封面')
  assert.equal(runs[0].payload.cards[0].heading, '第一页')
})

test('deriveDraftKey 保持兼容，首次读取按映射转移旧小红书草稿到作品键', () => {
  const legacyKey = deriveDraftKey('art_1', 'xhs', 'run_1')
  assert.equal(legacyKey, 'art_1:xhs:run_1')

  const drafts = {
    [legacyKey]: { baseVersion: 'run_1:t1::', payload: { title: '未保存草稿' } },
    'art_1:thread': { baseVersion: 'th_1', payload: { posts: [] } },
  }

  const migrated = migrateLegacyDeriveDraft(drafts, {
    workId: 'nw_1',
    runId: 'run_1',
    legacyArticleId: 'art_1',
  })
  assert.equal(migrated.migrated, true)
  const newKey = deriveWorkDraftKey('nw_1', 'run_1')
  assert.equal(migrated.drafts[newKey].payload.title, '未保存草稿')
  assert.equal(migrated.drafts[legacyKey], undefined)
  assert.ok(migrated.drafts['art_1:thread'])

  const resolved = resolveWorkDraftEntry(migrated.drafts, {
    workId: 'nw_1',
    runId: 'run_1',
    legacyArticleId: 'art_1',
  })
  assert.equal(resolved.entry.payload.title, '未保存草稿')
  assert.equal(hasUnsavedWorkDraft('nw_1', migrated.drafts), true)
  assert.equal(hasUnsavedWorkDraft('nw_2', migrated.drafts), false)

  // 无 runId 的单槽旧草稿也能按映射转移
  const singleSlotDrafts = { 'art_2:xhs': { baseVersion: 'old', payload: { title: '单槽草稿' } } }
  const migratedSingle = migrateLegacyDeriveDraft(singleSlotDrafts, {
    workId: 'nw_2',
    runId: 'run_2',
    legacyArticleId: 'art_2',
  })
  assert.equal(migratedSingle.migrated, true)
  assert.equal(migratedSingle.drafts[deriveWorkDraftKey('nw_2', 'run_2')].payload.title, '单槽草稿')
  assert.equal(migratedSingle.drafts['art_2:xhs'], undefined)
})
