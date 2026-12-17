// P1：Antigravity 零 Key 协作接入贴图：策划与逐页出图走 studio_get_prompt / studio_apply_result，
// 写回复用与有模型时相同的冻结、校验与按页合并。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCollabPrompt, applyCollabResult } from '../antigravity/collab.mjs'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const PLAN = JSON.stringify({
  title: '番茄钟',
  publishCopy: 'x',
  tags: ['效率'],
  pages: [
    { kind: 'cover', heading: '番茄钟', body: '25 分钟' },
    { kind: 'list', heading: '三步', body: '一\n二\n三' },
    { kind: 'end', heading: '收藏', body: '试试' },
  ],
})
const card = (page, mark) => `<xhs-card page="${page}"><div><h2>${mark}</h2></div></xhs-card>`

async function setup(input = { prompt: '番茄工作法', refs: [], kit: 'monocle' }) {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-collab-'))
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  const work = await newspicStore.create({ input })
  const args = { store, root }
  return { store, newspicStore, workId: work.id, args }
}

async function drain(args, first, mark = 'v1') {
  let next = first
  const seen = []
  while (next) {
    seen.push(next.params.pageId)
    const out = await applyCollabResult({ ...args, task: 'newspic_card', params: next.params, result: card(next.page, mark) })
    next = out.done ? null : out.nextCardPrompt
  }
  return seen
}

test('直接生成：策划写回后冻结风格并给出第 1 页提示词，逐页写回成一个完整版本', async () => {
  const { newspicStore, workId, args } = await setup()
  const plan = await getCollabPrompt({ ...args, task: 'newspic_plan', params: { workId, mode: 'direct' } })
  assert.match(plan.user, /番茄工作法/)
  assert.match(plan.applyHint, /newspic_plan/)

  const planned = await applyCollabResult({ ...args, task: 'newspic_plan', params: plan.params, result: PLAN })
  const work = await newspicStore.get(workId)
  assert.deepEqual(work.outline.pages.map(p => p.id), ['p1', 'p2', 'p3'])
  assert.equal(work.outline.kit, 'monocle', '风格由服务端冻结')
  assert.ok(planned.nextCardPrompt, '直接生成要接着给第 1 页提示词')
  assert.equal(planned.nextCardPrompt.page, 1)

  const seen = await drain(args, planned.nextCardPrompt)
  assert.deepEqual(seen, ['p1', 'p2', 'p3'])
  const detail = await newspicStore.get(workId, { includeRuns: true })
  assert.equal(detail.runs.length, 1)
  assert.deepEqual(detail.runs[0].payload.cards.map(c => c.id), ['p1', 'p2', 'p3'])
  assert.equal(detail.status, 'editing')
})

test('先看大纲：策划写回后停在待确认，不给出图提示词', async () => {
  const { newspicStore, workId, args } = await setup()
  const plan = await getCollabPrompt({ ...args, task: 'newspic_plan', params: { workId, mode: 'review' } })
  const out = await applyCollabResult({ ...args, task: 'newspic_plan', params: plan.params, result: PLAN })
  assert.equal(out.done, true)
  assert.equal(out.nextCardPrompt, undefined)
  assert.equal((await newspicStore.get(workId)).status, 'awaiting-review')
})

test('单页重画：只重画指定页，带上单页想法，其余页与版本数不变', async () => {
  const { newspicStore, workId, args } = await setup()
  const plan = await getCollabPrompt({ ...args, task: 'newspic_plan', params: { workId, mode: 'direct' } })
  const planned = await applyCollabResult({ ...args, task: 'newspic_plan', params: plan.params, result: PLAN })
  await drain(args, planned.nextCardPrompt)
  const runId = (await newspicStore.get(workId)).activeRunId

  const redo = await getCollabPrompt({ ...args, task: 'newspic_card', params: { workId, runId, pageIds: ['p2'], cardPrompt: '换成对比表格' } })
  assert.match(redo.system + redo.user, /换成对比表格/)
  assert.deepEqual(await drain(args, redo, 'v2'), ['p2'])
  const cards = (await newspicStore.get(workId, { includeRuns: true })).runs[0].payload.cards
  assert.deepEqual(cards.map(c => /v2/.test(c.html)), [false, true, false])
})

test('补绘：不指定页时只排缺页', async () => {
  const { newspicStore, workId, args } = await setup()
  const plan = await getCollabPrompt({ ...args, task: 'newspic_plan', params: { workId, mode: 'direct' } })
  const planned = await applyCollabResult({ ...args, task: 'newspic_plan', params: plan.params, result: PLAN })
  // 只画完第 1 页就中断
  await applyCollabResult({ ...args, task: 'newspic_card', params: planned.nextCardPrompt.params, result: card(1, 'v1') })
  const runId = (await newspicStore.get(workId)).activeRunId

  const repair = await getCollabPrompt({ ...args, task: 'newspic_card', params: { workId, runId } })
  assert.deepEqual(await drain(args, repair), ['p2', 'p3'])
  assert.equal((await newspicStore.get(workId)).status, 'editing')
})

test('写回不合法的卡片：报错且不写坏版本', async () => {
  const { workId, args } = await setup()
  const plan = await getCollabPrompt({ ...args, task: 'newspic_plan', params: { workId, mode: 'direct' } })
  await assert.rejects(
    applyCollabResult({ ...args, task: 'newspic_plan', params: plan.params, result: '不是 JSON' }),
    err => err.status === 502,
  )
  const ok = await applyCollabResult({ ...args, task: 'newspic_plan', params: plan.params, result: PLAN })
  await assert.rejects(
    applyCollabResult({ ...args, task: 'newspic_card', params: ok.nextCardPrompt.params, result: '没有卡片' }),
    err => err.status === 502,
  )
})

test('前端：Antigravity 未配模型时，贴图策划、重画、补绘都发协作任务而不是直连接口', async t => {
  const { getApiTransport, getHostBridge, getHostKind, setApiTransport, setHostBridge, setHostKind } = await import('../client/runtime.js')
  const { planNewspicWorkAction, renderNewspicWorkAction, retryNewspicWorkAction, setState, stopCollabWatch } = await import('../client/state.js')
  const prev = { kind: getHostKind(), bridge: getHostBridge(), transport: getApiTransport() }
  t.after(() => {
    stopCollabWatch({ cancelJob: false })
    setHostKind(prev.kind)
    setHostBridge(prev.bridge)
    setApiTransport(prev.transport)
    setState({ data: null, collabWatch: null, toast: null, activeWorkId: null, activeWork: null })
  })
  const sent = []
  const direct = []
  setHostKind('antigravity')
  setHostBridge({ canSendMessage: () => true, sendMessage: async prompt => { sent.push(prompt); return { sent: true } } })
  setApiTransport(async path => { direct.push(path); return {} })
  setState({ collabWatch: null, data: { model: null, articles: [] }, activeWorkId: 'w1', activeWork: { id: 'w1', activeRunId: 'run_a' } })

  assert.deepEqual(await planNewspicWorkAction({ workId: 'w1', expectedRev: 1, mode: 'direct' }), { collab: true })
  stopCollabWatch({ cancelJob: false })
  assert.deepEqual(await renderNewspicWorkAction({ workId: 'w1', runId: 'run_a', targetPageIds: ['p2'], cardPrompt: '换成表格' }), { collab: true })
  stopCollabWatch({ cancelJob: false })
  assert.deepEqual(await retryNewspicWorkAction({ workId: 'w1' }), { collab: true })

  assert.equal(sent.length, 3)
  assert.match(sent[0], /"task":"newspic_plan".*"workId":"w1".*"mode":"direct"/)
  assert.match(sent[1], /"task":"newspic_card".*"runId":"run_a".*"pageIds":\["p2"\].*"cardPrompt":"换成表格"/)
  assert.match(sent[2], /"task":"newspic_card".*"workId":"w1".*"runId":"run_a"/)
  assert.ok(!direct.some(p => /newspic\/(plan|render|retry)/.test(p)), `不应直连：${direct.join(',')}`)
})

test('换个风格：零 Key 整套重新生成带新风格，新的一套按新风格出图，旧的一套不变', async () => {
  const { newspicStore, workId, args } = await setup()
  const plan = await getCollabPrompt({ ...args, task: 'newspic_plan', params: { workId, mode: 'direct' } })
  const planned = await applyCollabResult({ ...args, task: 'newspic_plan', params: plan.params, result: PLAN })
  await drain(args, planned.nextCardPrompt)
  const firstRunId = (await newspicStore.get(workId)).activeRunId

  const first = await getCollabPrompt({ ...args, task: 'newspic_card', params: { workId, style: { kit: 'vinyl' } } })
  assert.match(first.system + first.user, /黑胶/)
  assert.equal(first.params.style, undefined, '后续页不再重复换风格')
  await drain(args, first, 'v2')
  const detail = await newspicStore.get(workId, { includeRuns: true })
  assert.equal(detail.runs.length, 2)
  assert.equal(detail.runs.find(r => r.id === firstRunId).outlineSnapshot.kit, 'monocle')
  assert.equal(detail.runs.find(r => r.id !== firstRunId).outlineSnapshot.kit, 'vinyl')
})
