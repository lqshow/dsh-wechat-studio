// 品牌二维码：固定边长 + 白色静区，钉在画板右下角；该页提示词要求模型给它让出位置
import test from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeXhsCardHtml } from '../src/derive-shared.js'
import { buildNewspicCardPrompt } from '../src/derive.js'
import { createDefaultPageRenderer } from '../src/newspic-jobs.js'

const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })
const QR = 'c'.repeat(64)
const outline = {
  title: 't',
  pages: [
    { id: 'p1', kind: 'cover', heading: '封面', body: 'a', assetIds: [] },
    { id: 'p2', kind: 'end', heading: '收尾', body: 'b', assetIds: [] },
  ],
  brandSnapshot: {
    name: '品牌',
    elements: [
      { id: 'qr', kind: 'qrcode', hash: QR, scope: 'last' },
      { id: 'logo', kind: 'logo', hash: 'd'.repeat(64), scope: 'all' },
    ],
  },
}
const work = { id: 'nw_t', title: '', input: { prompt: 'x', refs: [] } }

async function render(index) {
  const renderPage = createDefaultPageRenderer({
    ctx: mockCtx(),
    callModelFn: async () => `<xhs-card page="${index + 1}" kind="x"><div class="root" style="position:relative"><h1>页</h1></div></xhs-card>`,
  })
  return renderPage({ work, outline, page: outline.pages[index], index, total: 2 })
}

test('二维码：固定 200px 边长、24px 白色静区、等比不裁切，挂在画板右下角而不是模型容器里', async () => {
  const card = await render(1)
  const m = card.html.match(/<figure class="ws-fixed-brand" data-kind="qrcode"[^>]*style="([^"]+)"[^>]*>\s*<img([^>]*)>/)
  assert.ok(m, card.html)
  const [, figStyle, imgAttrs] = m
  for (const rule of ['position:absolute', 'right:48px', 'bottom:48px', 'width:248px', 'height:248px', 'padding:24px', 'background:#fff', 'box-sizing:border-box']) {
    assert.ok(figStyle.includes(rule), `缺 ${rule}：${figStyle}`)
  }
  assert.match(imgAttrs, /width:200px/)
  assert.match(imgAttrs, /height:200px/)
  assert.match(imgAttrs, /object-fit:contain/)
  // 在模型根容器之外：模型容器自己是定位元素时，二维码也按画板定位
  const rootClose = card.html.indexOf('</div>')
  assert.ok(card.html.indexOf('data-kind="qrcode"') > rootClose, card.html)
  // Logo 仍按原方式放进模型容器
  assert.ok(card.html.indexOf('data-kind="logo"') < card.html.lastIndexOf('</div>'))
})

test('二维码样式经保存时的清洗后仍保留', async () => {
  const card = await render(1)
  const cleaned = sanitizeXhsCardHtml(card.html)
  assert.match(cleaned, /<figure class="ws-fixed-brand"[^>]*style="[^"]*position:\s*absolute[^"]*padding:\s*24px/)
  assert.match(cleaned, /object-fit:\s*contain/)
})

test('只有放二维码的那一页，提示词要求模型空出右下角', async () => {
  const last = JSON.stringify(await buildNewspicCardPrompt({ work, outline, index: 1 }))
  const first = JSON.stringify(await buildNewspicCardPrompt({ work, outline, index: 0 }))
  assert.match(last, /右下角.*260/)
  assert.doesNotMatch(first, /右下角.*260/)
})
