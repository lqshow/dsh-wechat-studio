import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildWeek } from '../client/schedule-week-model.js'
import { NewspicStore } from '../src/newspic-store.js'
import {
  clearWorkSchedule,
  markWorkPublished,
  planWorkAccountPush,
  publishState,
  recordWorkDelivery,
  scheduleKey,
  setWorkSchedule,
  targetKey,
} from '../src/newspic-delivery.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

test('按作品、版本和账号保留推送历史：A→B→A 隔离、纯文案零上传、单页改只传一张、失败保留上次回执', async () => {
  assert.notEqual(targetKey('w', 'r', 'a'), targetKey('w', 'r', 'b'))
  assert.throws(() => targetKey('w', 'r', ''))

  const root = tmp('ws-newspic-delivery-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '多账号贴图' })
  const run = {
    id: 'run_1',
    payload: {
      title: '多账号贴图',
      body: '发布正文',
      cards: [{ id: 'p1', heading: '第1页' }, { id: 'p2', heading: '第2页' }],
    },
  }
  const saved = await store.saveRun(work.id, { expectedRev: work.rev, run })

  // 1. 账号 A 首推
  const planA1 = planWorkAccountPush({
    work: saved.work,
    runId: 'run_1',
    appId: 'wx_A',
    cardHashes: { p1: 'h1', p2: 'h2' },
    contentHash: 'c1',
  })
  assert.equal(planA1.mode, 'create')
  assert.deepEqual(planA1.uploadPageIds, ['p1', 'p2'])

  const afterA = await recordWorkDelivery({
    newspicStore: store,
    workId: work.id,
    expectedRev: saved.work.rev,
    runId: 'run_1',
    appId: 'wx_A',
    mediaId: 'draft_A_1',
    cardReceipts: { p1: { hash: 'h1', mediaId: 'img_A_1' }, p2: { hash: 'h2', mediaId: 'img_A_2' } },
    contentHash: 'c1',
    status: 'succeeded',
  })

  // 2. 切账号 B 推送：绝不复用 A 的草稿或素材
  const planB = planWorkAccountPush({
    work: afterA,
    runId: 'run_1',
    appId: 'wx_B',
    cardHashes: { p1: 'h1', p2: 'h2' },
    contentHash: 'c1',
  })
  assert.equal(planB.mode, 'create')
  assert.equal(planB.existingMediaId, null)
  assert.deepEqual(planB.uploadPageIds, ['p1', 'p2'])

  const afterB = await recordWorkDelivery({
    newspicStore: store,
    workId: work.id,
    expectedRev: afterA.rev,
    runId: 'run_1',
    appId: 'wx_B',
    mediaId: 'draft_B_1',
    cardReceipts: { p1: { hash: 'h1', mediaId: 'img_B_1' }, p2: { hash: 'h2', mediaId: 'img_B_2' } },
    contentHash: 'c1',
    status: 'succeeded',
  })

  // 3. 切回账号 A：纯文案修改 -> 零上传原地更新；单页改 p2 -> 只传 p2
  const planATextOnly = planWorkAccountPush({
    work: afterB,
    runId: 'run_1',
    appId: 'wx_A',
    cardHashes: { p1: 'h1', p2: 'h2' },
    contentHash: 'c2',
  })
  assert.equal(planATextOnly.mode, 'update')
  assert.equal(planATextOnly.existingMediaId, 'draft_A_1')
  assert.deepEqual(planATextOnly.uploadPageIds, [])

  const planAPartial = planWorkAccountPush({
    work: afterB,
    runId: 'run_1',
    appId: 'wx_A',
    cardHashes: { p1: 'h1', p2: 'h2_edited' },
    contentHash: 'c2',
  })
  assert.deepEqual(planAPartial.uploadPageIds, ['p2'])

  // 4. 失败保留上一次成功回执
  const afterFail = await recordWorkDelivery({
    newspicStore: store,
    workId: work.id,
    expectedRev: afterB.rev,
    runId: 'run_1',
    appId: 'wx_A',
    status: 'failed',
    error: '微信接口超时',
  })
  assert.equal(afterFail.deliveries[targetKey(work.id, 'run_1', 'wx_A')].mediaId, 'draft_A_1')
  assert.equal(afterFail.deliveries[targetKey(work.id, 'run_1', 'wx_A')].lastError, '微信接口超时')
})

test('排期与发布分开保存：到期不标发布，未来时间禁标发布，已发布快照不可变且再推走新草稿', async () => {
  assert.equal(publishState({ scheduledFor: '2026-01-01', mediaId: 'm' }), 'draft')
  assert.equal(publishState({ publishedAt: '2026-02-01' }), 'published')
  assert.equal(publishState({}), 'unsubmitted')

  const root = tmp('ws-newspic-schedule-')
  const store = new NewspicStore(root)
  const work = await store.create({ title: '排期贴图' })
  const saved = await store.saveRun(work.id, {
    expectedRev: work.rev,
    run: { id: 'run_1', payload: { title: '排期贴图', body: '正文', cards: [{ id: 'p1', heading: '第1页' }] } },
  })

  const scheduled = await setWorkSchedule({
    newspicStore: store,
    workId: work.id,
    expectedRev: saved.work.rev,
    runId: 'run_1',
    appId: 'wx_A',
    at: '2026-12-20T09:00:00.000Z',
  })
  assert.equal(scheduled.schedules[scheduleKey(work.id, 'run_1', 'wx_A')].scheduledFor, '2026-12-20T09:00:00.000Z')
  assert.equal(scheduled.publications.length, 0)

  // 未来时间不可标为已发布
  await assert.rejects(
    () => markWorkPublished({
      newspicStore: store,
      workId: work.id,
      expectedRev: scheduled.rev,
      runId: 'run_1',
      appId: 'wx_A',
      at: '2099-01-01T00:00:00.000Z',
      nowMs: Date.parse('2026-12-15T12:00:00.000Z'),
    }),
    /未来/,
  )

  // 确认发布保存不可变快照
  const published = await markWorkPublished({
    newspicStore: store,
    workId: work.id,
    expectedRev: scheduled.rev,
    runId: 'run_1',
    appId: 'wx_A',
    at: '2026-12-15T10:00:00.000Z',
    nowMs: Date.parse('2026-12-15T12:00:00.000Z'),
  })
  assert.equal(published.publications.length, 1)
  assert.equal(published.publications[0].snapshot.title, '排期贴图')

  // 已发布版本再次推送默认走新草稿，不覆盖原记录
  const repushPlan = planWorkAccountPush({
    work: published,
    runId: 'run_1',
    appId: 'wx_A',
    cardHashes: { p1: 'h1' },
    contentHash: 'c1',
  })
  assert.equal(repushPlan.mode, 'create')
  assert.equal(repushPlan.existingMediaId, null)

  // 日历模型同屏支持长文和贴图（相同 ID 不同类型不冲突）
  const week = buildWeek({
    articles: [
      { id: 'same_id', entryType: 'article', title: '长文', scheduledFor: '2026-12-16T09:00:00.000Z' },
      { id: 'same_id', entryKey: 'work:same_id:run_1:wx_A', entryType: 'newspic', title: '贴图', scheduledFor: '2026-12-16T10:00:00.000Z' },
    ],
    placeholders: [],
    weekKey: '2026-12-14',
    now: Date.parse('2026-12-15T00:00:00.000Z'),
  })
  const wed = week.days.find(d => d.key === '2026-12-16')
  assert.equal(wed.entries.length, 2)
  assert.deepEqual(wed.entries.map(e => e.draft.entryType), ['article', 'newspic'])

  const cleared = await clearWorkSchedule({
    newspicStore: store,
    workId: work.id,
    expectedRev: published.rev,
    runId: 'run_1',
    appId: 'wx_A',
  })
  assert.equal(cleared.schedules[scheduleKey(work.id, 'run_1', 'wx_A')], undefined)
})
