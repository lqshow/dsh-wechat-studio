// 页面条：真实缩略页、选中页的操作胶囊、缝隙插页、末尾加页卡、页数提示，以及拖动让位的纯计算。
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
        import { NewspicPageStrip, dragOverIndex, dragShift } from './client/newspic-page-strip.jsx'
        export const render = props => renderToStaticMarkup(React.createElement(NewspicPageStrip, props))
        export { dragOverIndex, dragShift }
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
  return (await import(pathToFileURL(file).href)).default
}

const card = id => ({ id, heading: id.toUpperCase(), html: '<div/>' })
const props = over => ({
  cards: [card('a'), card('b')],
  pages: [{ id: 'a', kind: 'list' }, { id: 'b', kind: 'list' }],
  selectedIndex: 1, staleIds: [], locked: false, placeholderOf: () => null,
  onSelect() {}, onMove() {}, onDelete() {}, onAddLibrary() {}, onAddUpload() {}, onAddAi() {},
  ...over,
})

test('选中页的操作胶囊：前移 / 后移 / 删除，边界页对应按钮禁用；锁定时不出现', async () => {
  const { render } = await loadStrip()
  const html = render(props())
  assert.equal(html.match(/aria-label="第 2 页的操作"/g)?.length, 1)
  assert.ok(!html.includes('第 1 页的操作'))
  assert.match(html, /<button[^>]*aria-label="前移"(?![^>]*disabled)/)
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="后移"|<button[^>]*aria-label="后移"[^>]*disabled=""/)
  assert.match(html, /aria-label="删除这一页"/)
  const locked = render(props({ locked: true }))
  assert.ok(!locked.includes('页的操作'))
  assert.ok(!locked.includes('插在第'))
})

test('只剩 1 页时删除禁用', async () => {
  const { render } = await loadStrip()
  const html = render(props({ cards: [card('a')], pages: [{ id: 'a' }], selectedIndex: 0 }))
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="删除这一页"|<button[^>]*aria-label="删除这一页"[^>]*disabled=""/)
})

test('缩略页：用传入的真实渲染、页码两位数、图片页用图、出图中有占位', async () => {
  const { render } = await loadStrip()
  const html = render(props({
    cards: [card('a'), card('b'), { id: 'c', html: '' }],
    pages: [{ id: 'a' }, { id: 'b', imagePage: { hash: 'h', url: '/x.png' } }, { id: 'c' }],
    renderThumb: index => `THUMB-${index}`,
    placeholderOf: id => (id === 'c' ? 'drawing' : null),
  }))
  assert.match(html, /THUMB-0/)
  assert.ok(!html.includes('THUMB-1'), '图片页不走页面渲染')
  assert.match(html, /<img[^>]*x\.png/)
  assert.match(html, />01</)
  assert.match(html, />03</)
  assert.match(html, /出图中/)
})

test('两页之间各有一个插页入口，末尾有加页卡', async () => {
  const { render } = await loadStrip()
  const html = render(props({ cards: [card('a'), card('b'), card('c')], pages: [] }))
  assert.match(html, /aria-label="插在第 1、2 页之间"/)
  assert.match(html, /aria-label="插在第 2、3 页之间"/)
  assert.equal(html.match(/aria-label="插在第 \d、\d 页之间"/g)?.length, 2)
  assert.match(html, /加一页/)
})

test('页数接近上限才显示「N / 20 页」，满了加页卡禁用', async () => {
  const { render } = await loadStrip()
  const many = n => Array.from({ length: n }, (_, i) => card(`p${i}`))
  assert.ok(!render(props({ cards: many(4), selectedIndex: 0 })).includes('/ 20 页'))
  assert.match(render(props({ cards: many(18), selectedIndex: 0 })), /18<\/b> \/ 20 页/)
  assert.match(render(props({ cards: many(20), selectedIndex: 0 })), /class="ws-np-add-card"[^>]*disabled=""|disabled=""[^>]*class="ws-np-add-card"/)
})

test('位置变了的页有标记', async () => {
  const { render } = await loadStrip()
  const html = render(props({ staleIds: ['a'] }))
  assert.match(html, /第 1 页[^"]*，位置变了/)
  assert.match(html, /is-stale/)
})

test('拖动：按位移算落点并夹在两端；其他页按落点让位', async () => {
  const { dragOverIndex, dragShift } = await loadStrip()
  assert.equal(dragOverIndex(0, 140, 66, 4), 2)
  assert.equal(dragOverIndex(0, 999, 66, 4), 3)
  assert.equal(dragOverIndex(2, -999, 66, 4), 0)
  assert.equal(dragOverIndex(1, 20, 66, 4), 1)
  // 0 拖到 2：1、2 左移一格，3 不动
  assert.deepEqual([1, 2, 3].map(i => dragShift(i, 0, 2, 66)), [-66, -66, 0])
  // 3 拖到 1：1、2 右移一格，0 不动
  assert.deepEqual([0, 1, 2].map(i => dragShift(i, 3, 1, 66)), [0, 66, 66])
})
