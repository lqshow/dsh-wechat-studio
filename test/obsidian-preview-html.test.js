import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderLayout } from '../src/layout.js'
import { convertNote } from '../obsidian/convert.js'
import { embedPreviewHtml, markLocalImages, previewMarkdown, withLocalImages, withScrollMemory } from '../obsidian/preview-html.js'

test('embedPreviewHtml：开启引擎自带的嵌入模式（隐藏工具栏和设置面板）', async () => {
  const { html } = await renderLayout('# T\n\n正文', {})
  const out = embedPreviewHtml(html)
  assert.match(out, /<body class="studio-embedded">/)
  assert.throws(() => embedPreviewHtml('<html><body>x</body></html>'), /studio-embedded/)
})

test('previewMarkdown：占位地址换成资源地址，括号转义，找不到的保持占位', async () => {
  const n = convertNote('![[图(1).png]]\n\n![[nope.png]]', link => (link === 'nope.png' ? null : { path: link }))
  const md = previewMarkdown(n.markdown, n.images, image => `app://abc/vault/${encodeURI(image.path)}?123`)
  assert.equal(md, '![](app://abc/vault/%E5%9B%BE%281%29.png?123)\n\n![](https://ws-local.invalid/1.img)')
  const { html } = await renderLayout(md, {})
  assert.ok(html.includes('%E5%9B%BE%281%29.png?123'))
})

test('withScrollMemory：注入恢复滚动位置并回报滚动的脚本', async () => {
  const { html } = await renderLayout('# T\n\n正文', {})
  const out = withScrollMemory(embedPreviewHtml(html), 420.7)
  assert.match(out, /c\.scrollTop=420;/)
  assert.match(out, /postMessage\(\{wsPreviewScroll:/)
  assert.ok(out.indexOf('wsPreviewScroll') < out.lastIndexOf('</body>'))
  assert.match(withScrollMemory(html, 'x</script>'), /c\.scrollTop=0;/)
})

test('withLocalImages：单份注入 data URL 并在 </body> 前替换占位图', async () => {
  const { html } = await renderLayout('![](https://ws-local.invalid/0.img)', {})
  const dataUrl = 'data:image/png;base64,AAAA'
  const out = withLocalImages(embedPreviewHtml(html), { 'https://ws-local.invalid/0.img': dataUrl })
  assert.equal(out.split(dataUrl).length - 1, 1)
  assert.match(out, /data-ws-local/)
  assert.ok(out.indexOf(dataUrl) < out.lastIndexOf('</body>'))
  assert.equal(withLocalImages(html, {}), html)
  assert.ok(!withLocalImages(html, { 'https://ws-local.invalid/0.img': '</script>' }).includes('</script>"'))
})

test('markLocalImages：给本机资源图加「需补传」虚线框', async () => {
  const { html } = await renderLayout('![](https://ws-local.invalid/0.img)', {})
  const out = markLocalImages(html)
  assert.match(out, /img\[data-ws-local="1"\],img\[src\^="app:"\]\{outline:/)
  assert.ok(out.indexOf('img[data-ws-local="1"]') < out.indexOf('</head>'))
})
