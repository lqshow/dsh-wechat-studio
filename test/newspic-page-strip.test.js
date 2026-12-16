// 页面条：选中缩略页上有可见的「⋯」入口（不只靠右键）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

async function loadStrip() {
  const built = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { NewspicPageStrip } from './client/newspic-page-strip.jsx'
        export const render = props => renderToStaticMarkup(React.createElement(NewspicPageStrip, props))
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
  const file = join(mkdtempSync(join(tmpdir(), 'ws-np-strip-')), 'strip.cjs')
  writeFileSync(file, built.outputFiles[0].text)
  return (await import(pathToFileURL(file).href)).default.render
}

const props = over => ({
  cards: [{ id: 'a', heading: 'A', html: '<div/>' }, { id: 'b', heading: 'B', html: '<div/>' }],
  pages: [{ id: 'a', kind: 'list' }, { id: 'b', kind: 'list' }],
  selectedIndex: 1, staleIds: [], locked: false, placeholderOf: () => null,
  onSelect() {}, onMove() {}, onDelete() {}, onAddLibrary() {}, onAddUpload() {}, onAddAi() {},
  ...over,
})

test('选中页显示「⋯」页面操作按钮，锁定时不显示', async () => {
  const render = await loadStrip()
  const html = render(props())
  assert.equal(html.match(/aria-label="第 2 页的操作"/g)?.length, 1)
  assert.ok(!html.includes('第 1 页的操作'))
  assert.ok(!render(props({ locked: true })).includes('页的操作'))
})
