import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  createHistory,
  filterAndSortWorks,
  hasInput,
  normalizeWorkTitle,
  hasRunningWorkJobs,
  homeTarget,
  mergeSaveResponse,
  previewIndex,
  recordHistory,
  redoHistory,
  undoHistory,
  resolveStudioReturn,
  shouldCollapseComposer,
  workResumeTarget,
} from '../client/newspic-home-model.js'

test('允许空工作区进入贴图', () => {
  assert.equal(homeTarget('newspic', null), 'studio')
  assert.equal(homeTarget('newspic', { id: 'a1' }), 'studio')
  assert.equal(homeTarget('paper', null), 'empty')
  assert.equal(homeTarget('paper', { id: 'a1' }), 'paper')
})

test('从贴图返回作品库或稿面恢复对应位置与筛选', () => {
  const fromGallery = resolveStudioReturn({ origin: 'newspic-gallery', filter: { query: 'n8n', status: 'editing' }, scrollTop: 320 })
  assert.equal(fromGallery.module, 'newspic')
  assert.equal(fromGallery.filter.query, 'n8n')
  assert.equal(fromGallery.scrollTop, 320)

  const fromPaper = resolveStudioReturn({ origin: 'paper', articleId: 'a1', view: 'paper' })
  assert.equal(fromPaper.module, 'paper')
  assert.equal(fromPaper.articleId, 'a1')
})

test('输入自动保存和快捷收展：空白不建作品，焦点/拖放/中文输入法中不折叠，延迟回包不覆写新输入', () => {
  assert.equal(hasInput({ text: '  ', refs: [] }), false)
  assert.equal(hasInput({ text: '', refs: ['r'] }), true)
  assert.equal(hasInput({ text: '做一套教程', refs: [] }), true)

  assert.equal(shouldCollapseComposer({ scrollTop: 240 }), true)
  assert.equal(shouldCollapseComposer({ scrollTop: 240, focused: true }), false)
  assert.equal(shouldCollapseComposer({ scrollTop: 240, composing: true }), false)
  assert.equal(shouldCollapseComposer({ scrollTop: 240, dragging: true }), false)
  assert.equal(shouldCollapseComposer({ scrollTop: 240, hasError: true }), false)

  const stale = mergeSaveResponse({ currentLocalSeq: 3, responseSeq: 2, currentRev: 4, responseRev: 5 })
  assert.equal(stale.applyBody, false)
  assert.equal(stale.nextRev, 5)
  const fresh = mergeSaveResponse({ currentLocalSeq: 3, responseSeq: 3, currentRev: 4, responseRev: 5 })
  assert.equal(fresh.applyBody, true)
  assert.equal(fresh.nextRev, 5)
})

test('作品画廊和后台进度：翻页索引边界、按作品去重、筛选排序与任务轮询控制', () => {
  assert.equal(previewIndex(1, 6), 5)
  assert.equal(previewIndex(0.5, 0), null)
  assert.equal(previewIndex(-0.2, 6), 0)

  const works = [
    { id: 'w1', title: 'n8n 入门', sourceKind: 'article', sourceTitle: 'n8n 长文', status: 'editing', updatedAt: '2026-12-15T10:00:00Z', runCount: 2 },
    { id: 'w1', title: '重复项', sourceKind: 'article', status: 'editing', updatedAt: '2026-12-15T10:00:00Z' },
    { id: 'w2', title: '独立想法', sourceKind: null, status: 'generating', jobStatus: 'running', completedPages: 3, totalPages: 6, updatedAt: '2026-12-15T11:00:00Z' },
    { id: 'w3', title: '已归档', sourceKind: null, status: 'draft', archivedAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T00:00:00Z' },
  ]

  const active = filterAndSortWorks(works)
  assert.deepEqual(active.map(w => w.id), ['w2', 'w1'])
  assert.deepEqual(filterAndSortWorks(works, { sourceKind: 'standalone' }).map(w => w.id), ['w2'])
  assert.deepEqual(filterAndSortWorks(works, { query: '长文' }).map(w => w.id), ['w1'])
  assert.deepEqual(filterAndSortWorks(works, { status: 'archived' }).map(w => w.id), ['w3'])

  assert.equal(hasRunningWorkJobs(works), true)
  assert.equal(hasRunningWorkJobs([works[0]]), false)
  assert.equal(workResumeTarget(works[2]), 'progress')
  assert.equal(workResumeTarget(works[0]), 'canvas')
  assert.equal(workResumeTarget({ status: 'awaiting-review' }), 'outline')
  assert.equal(workResumeTarget({ status: 'draft', runCount: 0 }), 'composer')
  // 按页重绘的任务进行中：已有版本的作品留在画布；整套生成才进进度页
  const pageJob = { status: 'running', targetPageIds: ['p2'] }
  assert.equal(workResumeTarget({ status: 'generating', activeRunId: 'r1', jobs: { active: pageJob } }), 'canvas')
  assert.equal(workResumeTarget({ status: 'generating', activeRunId: null, jobs: { active: pageJob } }), 'progress')
  assert.equal(workResumeTarget({ status: 'generating', activeRunId: 'r1', jobs: { active: { status: 'running', targetPageIds: null } } }), 'progress')
})

test('newspic-home-model.js 零 node: / DOM 依赖', () => {
  const src = readFileSync(new URL('../client/newspic-home-model.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
  assert.doesNotMatch(src, /\b(?:document|window)\b/)
})

test('策划中的作品从作品库打开进入生成中画面', () => {
  assert.equal(workResumeTarget({ status: 'generating', jobStatus: 'running', jobPhase: 'planning', runCount: 0 }), 'progress')
  assert.equal(hasRunningWorkJobs([{ status: 'generating', jobStatus: 'running', jobPhase: 'planning' }]), true)
})

test('创作台历史：连续打字 500ms 内合并，其他改动各占一步，撤销 / 重做带回光标', () => {
  const r0 = [], r1 = [{ id: 'a' }]
  let h = createHistory({ prompt: '', refs: r0, caret: 0 })
  h = recordHistory(h, { prompt: 'a', refs: r0, caret: 1 }, { now: 1000, typing: true })
  h = recordHistory(h, { prompt: 'ab', refs: r0, caret: 2 }, { now: 1400, typing: true })
  assert.equal(h.entries.length, 2)
  h = recordHistory(h, { prompt: 'abc', refs: r0, caret: 3 }, { now: 2000, typing: true })
  assert.equal(h.entries.length, 3)
  // 插胶囊：单独一步，紧跟的打字不并进去
  h = recordHistory(h, { prompt: 'abc@A ', refs: r1, caret: 6 }, { now: 2100 })
  h = recordHistory(h, { prompt: 'abc@A x', refs: r1, caret: 7 }, { now: 2200, typing: true })
  assert.equal(h.entries.length, 5)
  // 没变（同文本同引用数组）不记
  assert.equal(recordHistory(h, { prompt: 'abc@A x', refs: r1, caret: 7 }, { now: 2300 }), h)
  let u = undoHistory(h)
  assert.deepEqual(u.snapshot, { prompt: 'abc@A ', refs: r1, caret: 6 })
  u = undoHistory(u.history)
  assert.deepEqual(u.snapshot, { prompt: 'abc', refs: r0, caret: 3 })
  const back = redoHistory(u.history)
  assert.deepEqual(back.snapshot, { prompt: 'abc@A ', refs: r1, caret: 6 })
  // 撤销后打字：丢掉重做分支，且不和撤销前的打字合并
  const branched = recordHistory(u.history, { prompt: 'abcd', refs: r0, caret: 4 }, { now: 2250, typing: true })
  assert.equal(redoHistory(branched), null)
  assert.deepEqual(undoHistory(branched).snapshot.prompt, 'abc')
  assert.equal(undoHistory(createHistory({ prompt: '', refs: r0, caret: 0 })), null)
})

test('创作台历史：最多留 30 步', () => {
  let h = createHistory({ prompt: '', refs: [], caret: 0 })
  for (let i = 1; i <= 40; i++) h = recordHistory(h, { prompt: String(i), refs: [], caret: 1 }, { now: i * 1000 })
  assert.equal(h.entries.length, 30)
  let steps = 0
  for (let u = undoHistory(h); u; u = undoHistory(u.history)) steps++
  assert.equal(steps, 29)
})

test('normalizeWorkTitle：压空白、去首尾、最多 60 字；全空白为空串', () => {
  assert.equal(normalizeWorkTitle('  番茄   工作法\n三点 '), '番茄 工作法 三点')
  assert.equal(normalizeWorkTitle('   '), '')
  assert.equal(normalizeWorkTitle(null), '')
  assert.equal(normalizeWorkTitle('字'.repeat(70)), '字'.repeat(60))
})

test('画布「换个风格」选项 → 贴图重新生成要带的风格', async () => {
  const { styleChoiceFromGenerate } = await import('../client/newspic-home-model.js')
  const { XHS_DESIGN_STYLE_OPTIONS } = await import('../src/xhs-style-kits.js')
  const vinyl = XHS_DESIGN_STYLE_OPTIONS.find(o => o.id === 'vinyl').designPrompt
  assert.deepEqual(styleChoiceFromGenerate({ mode: 'kit', designPrompt: vinyl }), { kit: 'vinyl' })
  assert.deepEqual(styleChoiceFromGenerate({ mode: 'auto', designPrompt: '深色底' }), { kit: null })
  assert.deepEqual(styleChoiceFromGenerate({ mode: 'personal', templateId: 'xpt_abc', templateRevision: 3 }), { templateId: 'xpt_abc', templateRevision: 3 })
  assert.equal(styleChoiceFromGenerate(undefined), null, '没有选项（如顶部重新生成）就沿用原风格')
  assert.equal(styleChoiceFromGenerate({ mode: 'personal' }), null)
})
