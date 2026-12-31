import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { renderPage } from '../vendor/layout/layout.js'

const md = '# 标题\n\n正文。'
const studioOptions = { banner: { style: 'none', choices: [], ready: false, warnings: [] }, followCard: false, layoutPreferences: null }
const standalone = renderPage(md, { name: 'a.md' }).html
const embedded = renderPage(md, { name: 'a.md', studioOptions }).html

test('单独页面保留工具条与右栏，不带嵌入类', () => {
  for (const id of ['settings-toggle', 'copy-all', 'review-panel']) assert.ok(standalone.includes(`id="${id}"`), id)
  assert.doesNotMatch(standalone, /<body class="studio-embedded">/)
})

test('带 studioOptions 时直接输出嵌入 body 并暴露 studioLayout', () => {
  assert.match(embedded, /<\/style><\/head><body class="studio-embedded">/)
  assert.match(embedded, /window\.studioLayout=/)
})

test('拼全文只有一处定义，三个出口都调用它', () => {
  assert.equal(embedded.split(`'<section style="margin:0 0 24px">'`).length - 1, 1)
  assert.equal(embedded.match(/function fullHtml\(/g)?.length, 1)
  const calls = body => body.match(/\bfullHtml\(/g)?.length ?? 0
  for (const name of ['async function copyAll', 'async function pushDraft']) {
    const start = embedded.indexOf(name)
    assert.ok(start >= 0, name)
    assert.ok(calls(embedded.slice(start, start + 700)) >= 1, name)
  }
  const bridge = embedded.slice(embedded.indexOf('window.studioLayout='))
  assert.ok(calls(bridge) >= 1)
  assert.ok(calls(embedded) >= 4)
})

test('嵌入模式不读写 lq_layout_panel / lq_layout_style / lq_layout_theme', () => {
  const lines = embedded.split('\n')
  for (const key of ['lq_layout_panel', 'lq_layout_style', 'lq_layout_theme']) {
    const hits = lines.filter(l => l.includes(key))
    assert.ok(hits.length > 0, key)
    for (const l of hits) assert.match(l, /EMBED/, `${key} 的读写没有被 EMBED 判断包住`)
  }
})

test('studioLayout 在 studio-options-ready 派发之前就已定义', () => {
  const bridge = embedded.indexOf('window.studioLayout=')
  const ready = embedded.indexOf('studio-options-ready')
  assert.ok(bridge >= 0 && ready >= 0)
  assert.ok(bridge < ready)
})

test('头像校验与正文图自查兼容 mmecoa.qpic.cn 等微信图床域名并拒绝伪造地址', () => {
  // Chrome 扩展的排版预览运行时 chrome/layout-preview.js 是 vendor/layout/layout.js 内联脚本的移植，两处 contentFor 必须保持一致
  const chromeRuntime = readFileSync(new URL('../chrome/layout-preview.js', import.meta.url), 'utf8')
  const runtimes = [['vendor/layout/layout.js', standalone], ['chrome/layout-preview.js', chromeRuntime]]
  const makeContentFor = (source, val) => {
    const m = source.match(/function contentFor\([^)]*\)\{[\s\S]*?return parts\(esc\(u\)\)\}/)
    assert.ok(m, '未找到 contentFor 实现')
    const G = { value: val }
    const parts = (url) => ({ banner: '', body: url })
    const esc = (s) => s
    return new Function('G', 'parts', 'esc', m[0] + '\nreturn contentFor;')(G, parts, esc)
  }

  for (const good of [
    'https://mmbiz.qpic.cn/mmbiz_png/demo/0',
    'https://mmecoa.qpic.cn/sz_mmecoa_jpg/demo/0',
    'https://wx.qlogo.cn/mmopen/demo/0',
    'https://thirdwx.qlogo.cn/mmopen/demo/0',
  ]) {
    for (const [name, source] of runtimes) {
      const res = makeContentFor(source, good)(null, false)
      assert.ok(res && res.body === good, `${name} 应接受微信图床头像地址: ${good}`)
    }
  }

  for (const bad of [
    'https://evil.com/avatar.png',
    'https://evil.com@mmbiz.qpic.cn/avatar.png',
    'https://mmbiz.qpic.cn.evil.com/avatar.png',
    'https://evilqpic.cn/avatar.png',
    'http://mmecoa.qpic.cn/sz_mmecoa_jpg/demo/0',
  ]) {
    for (const [name, source] of runtimes) {
      const res = makeContentFor(source, bad)(null, false)
      assert.equal(res, null, `${name} 应拒绝非法头像地址: ${bad}`)
    }
  }

  const needMessage = '头像地址需要是公众号素材库或微信图床的 https 链接（如 *.qpic.cn / *.qlogo.cn）'
  for (const [name, source] of runtimes) assert.ok(source.includes(needMessage), `${name} 的头像提示文案应与右栏一致`)

  const page = renderPage('# 标题\n\n![素材库图](https://mmecoa.qpic.cn/sz_mmecoa_jpg/demo/0)\n', { name: 'a.md' })
  assert.doesNotMatch(page.report, /外部图床/)
  const spoofed = renderPage('# 标题\n\n![外站图](https://evil.com/mmbiz.qpic.cn/demo.png)\n', { name: 'a.md' })
  assert.match(spoofed.report, /外部图床/)
})
