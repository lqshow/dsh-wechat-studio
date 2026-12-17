// 图库选择层：加一页时说清插在哪；加载中给 3:4 空纸位；配图模式不出位置条。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

async function loadPicker() {
  const built = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { LibraryPickerView } from './client/library-picker.jsx'
        export const render = props => renderToStaticMarkup(React.createElement(LibraryPickerView, props))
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
  const file = join(mkdtempSync(join(tmpdir(), 'ws-libpick-')), 'picker.cjs')
  writeFileSync(file, built.outputFiles[0].text)
  return (await import(pathToFileURL(file).href)).default.render
}

const noop = () => {}

test('加一页：标题、插入位置、加载中的空纸位', async () => {
  const render = await loadPicker()
  const html = render({ open: true, mode: 'insert', pageIndex: 1, pageCount: 3, onPick: noop, onClose: noop })
  assert.match(html, /从图库选一页/)
  assert.match(html, /插在 <strong>第 2 页<\/strong> 后面，成为新的第 3 页/)
  assert.equal((html.match(/class="is-new"/g) || []).length, 1)
  assert.equal((html.match(/ws-libpick-leaf is-ghost/g) || []).length, 10)
  assert.match(html, /正在打开图库/)
})

test('配图模式：说放进第几页，不出位置条；关闭时不渲染', async () => {
  const render = await loadPicker()
  const html = render({ open: true, mode: 'card', pageIndex: 0, pageCount: 3, onPick: noop, onClose: noop })
  assert.match(html, /从图库选图/)
  assert.match(html, /选中的图会放进第 1 页/)
  assert.doesNotMatch(html, /ws-libpick-where/)
  assert.equal(render({ open: false, onPick: noop, onClose: noop }), '')
})

test('有图：3:4 写直接放入，其余标比例写放入前裁切；没图给空状态', async () => {
  const render = await loadPicker()
  const library = { items: [
    { ref: { kind: 'asset', assetId: 'a' }, title: '封面', url: '/a.png', width: 1080, height: 1440, createdAt: '2' },
    { ref: { kind: 'asset', assetId: 'b' }, title: '', url: '/b.png', width: 1080, height: 1080, createdAt: '1' },
  ] }
  const html = render({ open: true, mode: 'insert', pageIndex: 0, pageCount: 1, library, onPick: noop, onClose: noop })
  assert.match(html, /图库 · 2 张/)
  assert.match(html, /3:4 · 直接放入/)
  assert.match(html, /1:1 · 放入前裁切/)
  assert.match(html, /未命名素材/)
  const empty = render({ open: true, mode: 'insert', library: { items: [] }, onPick: noop, onClose: noop })
  assert.match(empty, /图库还是空的/)
})
