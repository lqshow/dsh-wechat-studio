import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore, nextRev, summarizeWork } from '../src/newspic-store.js'
import { JsonStore } from '../src/store.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

test('作品读写与并发冲突', () => {
  assert.throws(() => nextRev({ rev: 3 }, 2), { status: 409 })
  assert.equal(nextRev({ rev: 3 }, 3), 4)
})

test('分片落盘：work.json 与 runs/<runId>.json 分离，列表只返回摘要不含 HTML', async () => {
  const root = tmp('ws-newspic-store-')
  const store = new NewspicStore(root)

  const created = await store.create({
    title: '第一套贴图',
    input: { prompt: '做 6 页教程' },
    source: { kind: 'article', id: 'art_1', title: '长文标题' },
  })
  assert.equal(created.rev, 1)
  assert.ok(existsSync(join(root, 'newspic', 'works', created.id, 'work.json')))
  assert.ok(existsSync(join(root, 'newspic', 'index.json')))

  const run = {
    id: 'run_1',
    styleId: 'ink',
    styleLabel: '青绿山水',
    createdAt: '2026-12-15T10:00:00.000Z',
    payload: {
      title: '第一套贴图',
      cards: [{ id: 'p1', heading: '封面', html: '<div class="huge-html">大段卡片 HTML</div>' }],
    },
  }
  const saved = await store.saveRun(created.id, {
    expectedRev: created.rev,
    run,
    setActive: true,
  })
  assert.equal(saved.work.rev, 2)
  assert.equal(saved.work.activeRunId, 'run_1')
  assert.ok(existsSync(join(root, 'newspic', 'works', created.id, 'runs', 'run_1.json')))

  // work.json 不含重型卡片 HTML
  const rawWork = readFileSync(join(root, 'newspic', 'works', created.id, 'work.json'), 'utf8')
  assert.doesNotMatch(rawWork, /huge-html/)

  // 列表摘要也不含完整 HTML
  const { items } = await store.list()
  assert.equal(items.length, 1)
  assert.equal(items[0].id, created.id)
  assert.equal(items[0].cardCount, 1)
  assert.doesNotMatch(JSON.stringify(items), /huge-html/)

  // 详情按需加载版本 HTML
  const detail = await store.get(created.id, { includeRuns: true })
  assert.equal(detail.runs.length, 1)
  assert.match(detail.runs[0].payload.cards[0].html, /huge-html/)
})

test('拒绝路径穿越、空 ID 和未知 schema', async () => {
  const root = tmp('ws-newspic-bad-')
  const store = new NewspicStore(root)

  await assert.rejects(() => store.get('../outside'), { status: 400 })
  await assert.rejects(() => store.get(''), { status: 400 })
  await assert.rejects(() => store.create({ id: '../evil', title: 'bad' }), { status: 400 })

  const created = await store.create({ title: '正常作品' })
  const workFile = join(root, 'newspic', 'works', created.id, 'work.json')
  const raw = JSON.parse(readFileSync(workFile, 'utf8'))
  raw.schemaVersion = 999
  writeFileSync(workFile, JSON.stringify(raw))
  store.reset()
  await assert.rejects(() => store.get(created.id), /schema/i)
})

test('双实例提交同一 rev：一个成功、一个 409 冲突并带最新摘要', async () => {
  const root = tmp('ws-newspic-race-')
  const a = new NewspicStore(root)
  const b = new NewspicStore(root)

  const created = await a.create({ title: '原标题' })
  const [resA, resB] = await Promise.allSettled([
    a.save(created.id, { expectedRev: 1, patch: { title: 'A 改的' } }),
    b.save(created.id, { expectedRev: 1, patch: { title: 'B 改的' } }),
  ])

  const fulfilled = [resA, resB].filter(r => r.status === 'fulfilled')
  const rejected = [resA, resB].filter(r => r.status === 'rejected')
  assert.equal(fulfilled.length, 1)
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason.status, 409)
  assert.equal(rejected[0].reason.latest.rev, 2)
})

test('落盘失败时重置缓存并重读，旧内容完整可恢复', async () => {
  const root = tmp('ws-newspic-fail-')
  const js = new JsonStore(root, { file: 'nested/sample.json', empty: { v: 1, title: 'init' } })
  await js.update(s => { s.title = 'saved' })
  await assert.rejects(
    js.update(s => {
      s.title = 'mutated-before-throw'
      throw Object.assign(new Error('模拟失败'), { status: 500 })
    }),
    /模拟失败/,
  )
  const after = await js.read()
  assert.equal(after.title, 'saved')
})

test('损坏作品文件显示恢复信息，禁止以空对象覆盖；删除索引后可重建', async () => {
  const root = tmp('ws-newspic-corrupt-')
  const store = new NewspicStore(root)
  const w1 = await store.create({ title: '好作品' })
  const w2 = await store.create({ title: '待损坏作品' })

  const badFile = join(root, 'newspic', 'works', w2.id, 'work.json')
  writeFileSync(badFile, '{broken-json')
  rmSync(join(root, 'newspic', 'index.json'), { force: true })

  const reopened = new NewspicStore(root)
  await assert.rejects(() => reopened.get(w2.id), /损坏/)
  assert.ok(readdirSync(join(root, 'newspic', 'works', w2.id)).some(f => f.startsWith('work.json.corrupt-')))

  const rebuilt = await reopened.rebuildIndex()
  assert.equal(rebuilt.items.length, 1)
  assert.equal(rebuilt.items[0].id, w1.id)
  assert.ok(rebuilt.problems.length >= 1)
})

test('archive/restore/copy 与摘要生成行为正确', async () => {
  const root = tmp('ws-newspic-ops-')
  const store = new NewspicStore(root)
  const w = await store.create({ title: '运营案例', source: { kind: 'article', id: 'a1' } })

  const archived = await store.archive(w.id, { expectedRev: w.rev })
  assert.ok(archived.archivedAt)
  assert.equal((await store.list()).items.length, 0)
  assert.equal((await store.list({ includeArchived: true })).items.length, 1)

  const restored = await store.restore(w.id, { expectedRev: archived.rev })
  assert.equal(restored.archivedAt, null)
  assert.equal((await store.list()).items.length, 1)

  const copied = await store.copy(w.id)
  assert.notEqual(copied.work.id, w.id)
  assert.equal(copied.work.rev, 1)
  assert.equal(copied.work.archivedAt, null)
  assert.equal((await store.list()).items.length, 2)

  const summary = summarizeWork(copied.work)
  assert.equal(summary.id, copied.work.id)
  assert.equal(summary.sourceId, 'a1')
})

test('标题：没手动改过的独立作品生成后换成 AI 标题；改过的、来自稿面的保持原名', async () => {
  const store = new NewspicStore(tmp('ws-newspic-title-'))
  const run = id => ({ id, createdAt: '2026-12-17T10:00:00.000Z', payload: { title: 'AI 起的标题', cards: [{ id: 'p1', heading: '封面', html: '<div/>' }] } })

  const auto = await store.create({ title: '看 番茄工作法', input: { prompt: '看 @番茄工作法' } })
  const autoSaved = await store.saveRun(auto.id, { expectedRev: auto.rev, run: run('r1') })
  assert.equal(autoSaved.work.title, 'AI 起的标题')

  const named = await store.create({ title: '草稿名', input: { prompt: 'x' } })
  const renamed = await store.save(named.id, { expectedRev: named.rev, patch: { title: '我的名字', titleEdited: true } })
  assert.equal(renamed.titleEdited, true)
  const namedSaved = await store.saveRun(named.id, { expectedRev: renamed.rev, run: run('r1') })
  assert.equal(namedSaved.work.title, '我的名字')

  const sourced = await store.create({ title: '长文标题', source: { kind: 'article', id: 'art_1', title: '长文标题' } })
  const sourcedSaved = await store.saveRun(sourced.id, { expectedRev: sourced.rev, run: run('r1') })
  assert.equal(sourcedSaved.work.title, '长文标题')
})
