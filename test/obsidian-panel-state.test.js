import assert from 'node:assert/strict'
import { test } from 'node:test'
import { errorState, panelState, prefsEditable, snapshotAction } from '../obsidian/panel-state.js'

test('panelState：非 Markdown 或无文件 → unsupported', () => {
  for (const file of [null, { path: 'a.pdf', extension: 'pdf' }, { path: 'x.canvas', extension: 'canvas' }]) {
    assert.deepEqual(panelState({ file, source: '正文' }), { mode: 'unsupported', message: '请打开一篇 Markdown 笔记' })
  }
})

test('panelState：空笔记或只有 frontmatter → empty', () => {
  const file = { path: 'a.md', extension: 'md' }
  for (const source of ['', '   \n', '---\na: 1\n---\n', '---\na: 1\n---\n%%注释%%\n']) {
    assert.deepEqual(panelState({ file, source }), { mode: 'empty', message: '这篇笔记还没有正文' }, JSON.stringify(source))
  }
})

test('panelState：有正文 → ready', () => {
  assert.deepEqual(panelState({ file: { path: 'a.md', extension: 'md' }, source: '正文' }), { mode: 'ready' })
})

test('snapshotAction：动作期间切换笔记，仍作用于发起时的文件', async () => {
  const fileA = { path: 'A.md' }
  const fileB = { path: 'B.md' }
  const workspace = { active: fileA, getActiveFile() { return this.active } }
  const written = []
  const processFrontMatter = async (file, fn) => { written.push(file); fn({}) }

  const result = await snapshotAction(workspace.getActiveFile(), async file => {
    await new Promise(r => setTimeout(r, 10))
    workspace.active = fileB
    await processFrontMatter(file, () => {})
    return file
  })
  assert.equal(result, fileA)
  assert.deepEqual(written, [fileA])
})

test('snapshotAction：没有文件时不执行', async () => {
  let ran = false
  assert.equal(await snapshotAction(null, async () => { ran = true }), undefined)
  assert.equal(ran, false)
})

test('prefsEditable：只有 ready 的 Markdown 笔记能改版式', () => {
  const md = { path: 'a.md', extension: 'md' }
  assert.equal(prefsEditable({ mode: 'ready' }, md), true)
  assert.equal(prefsEditable({ mode: 'ready' }, { path: 'a.pdf', extension: 'pdf' }), false)
  assert.equal(prefsEditable({ mode: 'empty' }, md), false)
  assert.equal(prefsEditable(undefined, md), false)
  assert.equal(prefsEditable({ mode: 'ready' }, null), false)
})

test('errorState：渲染失败变成面板提示', () => {
  assert.deepEqual(errorState(new Error('boom')), { mode: 'error', message: '预览出错：boom' })
  assert.deepEqual(errorState('x'), { mode: 'error', message: '预览出错：x' })
})
