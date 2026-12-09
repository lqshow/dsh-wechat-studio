import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { renderPage } from '../vendor/layout/layout.js'
import { transformLayoutHtmlForChrome } from '../chrome/layout-csp.js'

const render = () => renderPage('# 测试标题\n\n第一段正文内容。\n\n## 小节\n\n第二段正文。', {
  style: 'neo',
  theme: 'blue',
  studioOptions: { banner: { style: 'none', choices: [{ id: 'none', name: '无' }], ready: false }, followCard: false },
}).html

test('transformLayoutHtmlForChrome: strips all executable inline scripts and on* attributes while preserving D payload', () => {
  const out = transformLayoutHtmlForChrome(render())

  // Must contain JSON data block and external script src
  const dataMatch = out.match(/<script id="ws-layout-data" type="application\/json">([\s\S]*?)<\/script>/)
  assert.ok(dataMatch, 'missing ws-layout-data JSON block')
  const parsed = JSON.parse(dataMatch[1])
  assert.equal(parsed.default_style, 'neo')
  assert.equal(parsed.default_theme, 'blue')
  assert.ok(parsed.styles?.neo)
  assert.match(out, /<script src="layout-preview\.js"><\/script>/)

  // Must have zero executable inline scripts and zero inline on* event handlers
  const withoutJson = out.replace(/<script id="ws-layout-data" type="application\/json">[\s\S]*?<\/script>/g, '')
    .replace(/<script src="layout-preview\.js"><\/script>/g, '')
  assert.doesNotMatch(withoutJson, /<script\b/i)
  assert.doesNotMatch(withoutJson, /\son[a-z]+\s*=/i)
  assert.match(out, /data-ws-action="copy-all"/)
  assert.match(out, /data-ws-action="close-manual"/)
})

test('transformLayoutHtmlForChrome: every action handled by the runtime is present; runtime parses', () => {
  const out = transformLayoutHtmlForChrome(render(), { scriptSrc: 'x.js' })
  assert.match(out, /<script src="x\.js"><\/script>/)
  const runtime = readFileSync(new URL('../chrome/layout-preview.js', import.meta.url), 'utf8')
  const handled = [...runtime.matchAll(/a==='([a-z-]+)'/g)].map(m => m[1])
  assert.deepEqual(handled.sort(), ['close-manual', 'copy-all', 'copy-md', 'copy-part'])
  for (const a of handled) assert.ok(out.includes(`data-ws-action="${a}"`), a)
  assert.match(out, /data-ws-arg="banner"/)
  assert.match(out, /data-ws-arg="body"/)
  assert.doesNotThrow(() => new vm.Script(runtime))
  assert.doesNotMatch(runtime, /onclick="|\beval\(|new Function/)
})

test('transformLayoutHtmlForChrome: payload cannot break out of its script block', () => {
  const out = transformLayoutHtmlForChrome(render().replace('"default_style":', '"x":"</script><!-- ","default_style":'))
  const m = out.match(/<script id="ws-layout-data" type="application\/json">([\s\S]*?)<\/script>/)
  assert.equal(JSON.parse(m[1]).x, '</script><!-- ')
})

test('transformLayoutHtmlForChrome: throws when vendor shape changes', () => {
  assert.throws(() => transformLayoutHtmlForChrome('<html><body></body></html>'), /layout-csp/)
  assert.throws(() => transformLayoutHtmlForChrome(render().replace('copyMd(this)', 'copyMd2(this)')), /layout-csp/)
})

test('transformLayoutHtmlForChrome: article text that looks like a handler does not throw; real leftover handlers still do', () => {
  const html = renderPage('# 标题 onload = x\n\n正文 onclick="alert(1)" 与 <img src=x onerror=alert(1)>', {
    style: 'neo', theme: 'blue',
    studioOptions: { banner: { style: 'none', choices: [{ id: 'none', name: '无' }], ready: false }, followCard: false },
  }).html
  const out = transformLayoutHtmlForChrome(html)
  assert.match(out, /onload = x/)
  assert.throws(() => transformLayoutHtmlForChrome(render().replace('<body', '<body onload=go()')), /on\* handler/)
  assert.throws(() => transformLayoutHtmlForChrome(render().replace('<body', '<body data-x="a" onload="go()"')), /on\* handler/)
})
