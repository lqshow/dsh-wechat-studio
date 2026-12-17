import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { UI_SKINS } from '../src/ui-skin-shared.js'
import { DESK_MODULE_TITLES } from '../client/ui-skin.js'

test('each desk has seven distinct plates and preview copies keep local SVG references', async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { mastheadArt } from './client/desk-art.jsx'
        export function render(skin, titles) {
          const Art = mastheadArt[skin]
          return renderToStaticMarkup(<div>{titles.map((title,i) =>
            <section key={i}><Art title={title}/></section>)}</div>)
        }
      `,
      resolveDir: process.cwd(), loader: 'jsx',
    },
    platform: 'node', format: 'esm', bundle: true, write: false,
    alias: { 'react-dom/server': 'react-dom/server.browser' },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const { render } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
  const titles = DESK_MODULE_TITLES
  assert.deepEqual(titles, ['备稿', '稿面', '贴图', '图库', '排期', '复盘', '技能'])
  const print = render('editorial', titles)
  assert.deepEqual([...print.matchAll(/class="ws-print-folio"[^>]*>([^<]+)</g)].map(m => m[1]),
    ['采撷篇', '笔墨篇', '画帖篇', '图鉴篇', '刊行篇', '观澜篇', '器用篇'])
  // 刊头序号跟着侧栏顺序走
  assert.deepEqual([...render('landscape', titles).matchAll(/class="ws-land-caption"[^>]*><b>([^<]+)<\/b>([^<]+)</g)].map(m => m[1] + '·' + m[2]),
    ['壹·采风', '贰·行舟', '叁·画屏', '肆·叠嶂', '伍·望月', '陆·登临', '柒·听松'])
  assert.deepEqual([...render('orbit', titles).matchAll(/class="ws-orbit-caption"[^>]*>([^<]+)<i><\/i>([^<]+)</g)].map(m => m[1] + '·' + m[2]),
    ['01·彗光', '02·星环', '03·棱镜', '04·光阑', '05·月序', '06·日冕', '07·浑仪'])
  for (const skin of UI_SKINS) {
    const figures = new Set()
    for (const title of titles) {
      const art = render(skin, [title])
      assert.match(art, /<svg /)
      assert.doesNotMatch(art, /NaN|undefined|<h1/)
      if (skin === 'landscape') {
        assert.match(art, /class="ws-land-flock"/)
        assert.match(art, /class="ws-land-glints"/)
        assert.equal(art.includes('ws-land-boat'), ['备稿', '稿面'].includes(title))
        assert.equal(art.includes('ws-land-spray'), ['贴图', '图库'].includes(title))
      } else if (skin === 'orbit') {
        assert.match(art, /class="ws-orbit-dial"/)
        const delays = [...art.matchAll(/class="ws-orbit-spark" style="animation-delay:(\d+)ms"/g)]
        assert.equal(delays.length, 4)
        assert.equal(new Set(delays.map(match => match[1])).size, 4)
      } else {
        assert.doesNotMatch(art, /ws-land-|ws-orbit-/)
      }
      figures.add(art.match(/<svg .*?<\/svg>/s)[0])
    }
    assert.equal(figures.size, titles.length, skin)
    const html = render(skin, [...titles, ...titles])
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1])
    assert.equal(new Set(ids).size, ids.length, skin)
    for (const [, section] of html.matchAll(/<section>(.*?)<\/section>/gs)) {
      for (const [, id] of section.matchAll(/url\(#([^)]+)\)/g)) {
        assert.ok(section.includes('id="' + id + '"'), skin + ' ' + id)
      }
    }
  }
})

test('刊头模块顺序与侧栏导航、外观预览同源', () => {
  const app = readFileSync(new URL('../client/app.jsx', import.meta.url), 'utf8')
  const block = app.slice(app.indexOf('const MODULES = ['), app.indexOf(']\n', app.indexOf('const MODULES = [')))
  assert.deepEqual([...block.matchAll(/label: '([^']+)'/g)].map(m => m[1]), DESK_MODULE_TITLES)
  const pane = readFileSync(new URL('../client/appearance-pane.jsx', import.meta.url), 'utf8')
  assert.match(pane, /DESK_MODULE_TITLES/)
  assert.doesNotMatch(pane, /const modules = \[/)
})
