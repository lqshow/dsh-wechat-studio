import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  filterAndSortWorks,
  hasInput,
  hasRunningWorkJobs,
  homeTarget,
  mergeSaveResponse,
  previewIndex,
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
