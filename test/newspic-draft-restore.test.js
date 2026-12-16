import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { restorableDraft, shouldRestore } from '../client/newspic-home-model.js'

const home = readFileSync(new URL('../client/newspic-home.jsx', import.meta.url), 'utf8')
const state = readFileSync(new URL('../client/state.js', import.meta.url), 'utf8')

test('restorableDraft：只接回未归档的草稿', () => {
  assert.equal(restorableDraft({ status: 'draft' }), true)
  assert.equal(restorableDraft({ status: 'generating' }), false)
  assert.equal(restorableDraft({ status: 'draft', archivedAt: '2026-12-16T00:00:00Z' }), false)
  assert.equal(restorableDraft(null), false)
})

test('state 记着草稿 id，且有不改路由的取详情函数', () => {
  assert.match(state, /newspicComposerDraftId: null/)
  assert.match(state, /export async function fetchNewspicWorkDetail/)
})

test('首页：点稿面胶囊先存再跳，失败给 toast；接回走非路由取详情', () => {
  assert.match(home, /await flushSave\([^)]*\)[\s\S]{0,300}openArticleInPaper\(/)
  assert.match(home, /这篇文章打不开了/)
  assert.match(home, /fetchNewspicWorkDetail\(/)
  assert.match(home, /restorableDraft\(/)
  assert.match(home, /newspicComposerDraftId/)
})

test('shouldRestore：别的作品开着、已有草稿或输入不空、没有记录都不接回', () => {
  const base = { savedId: 'w1', activeWorkId: null, draftId: null, hasInput: false }
  assert.equal(shouldRestore(base), true)
  assert.equal(shouldRestore({ ...base, activeWorkId: 'w1' }), true)
  assert.equal(shouldRestore({ ...base, activeWorkId: 'w2' }), false)
  assert.equal(shouldRestore({ ...base, draftId: 'w3' }), false)
  assert.equal(shouldRestore({ ...base, hasInput: true }), false)
  assert.equal(shouldRestore({ ...base, savedId: null }), false)
  assert.equal(shouldRestore(), false)
})

test('首页：挂载与取回后都用 shouldRestore 判断；存草稿失败 toast 原错误；跳文章前同步写草稿 id', () => {
  assert.ok((home.match(/shouldRestore\(/g) || []).length >= 1)
  assert.match(home, /lastSaveErrorRef\.current[\s\S]{0,80}true\)/)
  assert.match(home, /setState\(\{ newspicComposerDraftId: draftIdRef\.current \}\)\s*\n\s*const opened = await openArticleInPaper\(/)
})
