// 一稿多发 · 小红书已移到贴图：整块居中，给作品封面扇面、标题、页数和打开入口。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

async function loadView() {
  const built = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { XhsMovedNoticeView } from './client/xhs-moved-notice.jsx'
        export const render = props => renderToStaticMarkup(React.createElement(XhsMovedNoticeView, props))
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
  const file = join(mkdtempSync(join(tmpdir(), 'ws-xhsmoved-')), 'view.cjs')
  writeFileSync(file, built.outputFiles[0].text)
  return (await import(pathToFileURL(file).href)).default.render
}

const noop = () => {}

test('加载中：三张空纸位，按钮可点', async () => {
  const render = await loadView()
  const html = render({ loading: true, onOpen: noop })
  assert.equal((html.match(/ws-xhs-moved-sheet/g) || []).length, 3)
  assert.match(html, /is-loading/)
  assert.match(html, /在贴图中打开/)
})

test('有作品：标题、页数、最多 3 张页面预览', async () => {
  const render = await loadView()
  const payload = { title: 'T', cards: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, heading: `第${i}页`, html: '<div>x</div>' })) }
  const html = render({ work: { title: '番茄工作法三问', updatedAt: '' }, payload, onOpen: noop })
  assert.match(html, /番茄工作法三问/)
  assert.match(html, /5 页/)
  assert.equal((html.match(/ws-xhs-moved-sheet/g) || []).length, 3)
  assert.doesNotMatch(html, /is-loading/)
})

test('作品找不到：说明并仍给打开入口', async () => {
  const render = await loadView()
  const html = render({ missing: true, onOpen: noop })
  assert.match(html, /找不到/)
  assert.match(html, /去贴图作品库/)
})

test('一稿多发用新组件，不再用左侧窄卡片', () => {
  const src = readFileSync(new URL('../client/derive.jsx', import.meta.url), 'utf8')
  assert.match(src, /<XhsMovedNotice workId=\{article\.xhsWorkId\} brand=\{brand\} \/>/)
  assert.doesNotMatch(src, /function MigratedXhsNotice/)
})
