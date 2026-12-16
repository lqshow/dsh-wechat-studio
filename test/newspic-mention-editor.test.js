// 贴图创作台行内 @ 胶囊编辑器：胶囊视图纯函数 + 编辑区静态壳
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

async function loadEditor() {
  const built = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { NewspicMentionEditor, chipView, mentionsMatch } from './client/newspic-mention-editor.jsx'
        export { chipView, mentionsMatch }
        export const render = props => renderToStaticMarkup(React.createElement(NewspicMentionEditor, props))
      `,
      resolveDir: process.cwd(),
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    loader: { '.css': 'text' },
  })
  const file = join(mkdtempSync(join(tmpdir(), 'ws-np-editor-')), 'editor.cjs')
  writeFileSync(file, built.outputFiles[0].text)
  return (await import(pathToFileURL(file).href)).default
}

const pick = v => ({ clickable: v.clickable, title: v.title, removeLabel: v.removeLabel, icon: v.icon })

test('chipView：稿面可点、其他类型只显示标题、图标按类型', async () => {
  const { chipView } = await loadEditor()
  assert.deepEqual(pick(chipView({ id: 'a1', kind: 'article' }, { label: '番茄工作法' })),
    { clickable: true, title: '点击查看文章：番茄工作法', removeLabel: '移除 番茄工作法', icon: 'article' })
  assert.match(chipView({ id: 'a1', kind: 'article' }, { label: 'x' }).className, /\bws-newspic-chip\b.*\bis-article\b/)
  assert.equal(chipView({ kind: 'article' }, { label: '无 id' }).clickable, false)
  assert.equal(chipView({ kind: 'article' }, { label: '无 id' }).title, '无 id')
  const prep = chipView({ id: 'p', kind: 'prep' }, { label: '备' })
  assert.equal(prep.clickable, false)
  assert.equal(prep.title, '备')
  assert.equal(prep.icon, 'prep')
  assert.equal(chipView({ id: 'i', kind: 'asset', hash: 'h', mimeType: 'image/png' }, { label: '海报' }).icon, 'image')
  assert.equal(chipView({ id: 'l', kind: 'library' }, { label: '图' }).icon, 'image')
  assert.equal(chipView({ id: 't', kind: 'template' }, { label: 'T' }).icon, 'template')
  assert.equal(chipView({ id: 'f', kind: 'asset', mimeType: 'application/pdf' }, { label: 'a.pdf' }).icon, 'file')
  assert.equal(chipView({ id: 'f', kind: 'asset' }, { label: 'a.pdf' }).label, 'a.pdf')
})

test('编辑区静态壳：contenteditable 文本框、带 placeholder、无子节点', async () => {
  const { render } = await loadEditor()
  const html = render({ value: '', refs: [], placeholder: '输入一句想法、粘贴截图，或输入 @ 引用备稿与文章…' })
  assert.match(html, /contenteditable="true"/)
  assert.match(html, /role="textbox"/)
  assert.match(html, /aria-multiline="true"/)
  assert.match(html, /class="ws-newspic-editor"/)
  assert.match(html, /data-placeholder="输入一句想法、粘贴截图，或输入 @ 引用备稿与文章…"/)
  assert.match(html, /<div[^>]*><\/div>/)
})

test('mentionsMatch：DOM 胶囊序列须与纯文本解析出的 mention 一致', async () => {
  const { mentionsMatch } = await loadEditor()
  const refs = [{ id: 'a', kind: 'article', mentionLabel: '标题' }, { id: 'b', kind: 'prep', mentionLabel: 'B' }]
  const A = { refId: 'a', raw: '@标题' }
  const B = { refId: 'b', raw: '@B' }
  assert.equal(mentionsMatch('看 @标题 和 @B ', refs, [A, B]), true)
  assert.equal(mentionsMatch('纯文本', refs, []), true)
  // 胶囊后贴着非空白：文本里已不是 mention，DOM 却还有胶囊
  assert.equal(mentionsMatch('@标题，', refs, [A]), false)
  assert.equal(mentionsMatch('@标题@B', refs, [A, B]), false)
  // 撤销复活的胶囊：refs 里已没有该引用
  assert.equal(mentionsMatch('@B ', refs.slice(0, 1), [B]), false)
  // 手打出了已引用的 @标签（含在末尾、正在继续输入），DOM 里没有胶囊：不算脏，不打断输入
  assert.equal(mentionsMatch('@B ', refs, []), true)
  assert.equal(mentionsMatch('看 @标题', refs, []), true)
  assert.equal(mentionsMatch('@B @标题 ', refs, [A]), true)
  // 顺序不同
  assert.equal(mentionsMatch('@B @标题 ', refs, [A, B]), false)
  // 胶囊比解析出的 mention 多
  assert.equal(mentionsMatch('@标题 ', refs, [A, A]), false)
})
