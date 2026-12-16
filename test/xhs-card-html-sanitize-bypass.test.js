// 卡片 HTML 白名单清洗的绕过回归：标签名后用 / 分隔属性、非常规标签名、删除非法标签后前后文字拼出新标签。
// 清洗结果不得残留任何未经白名单重写的标签（事件属性、javascript: 等只会出现在未重写的标签里）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeXhsCardHtml } from '../src/derive-shared.js'

const PAYLOADS = [
  '<img/src=x/onerror=alert(1)>',
  '<img/src="x"/onerror=alert(1)>',
  '<svg/onload=alert(1)>',
  '<div/onclick=alert(1)>x</div>',
  '<details/open/ontoggle=alert(1)>',
  '<img.x onerror=alert(1)>',
  '<a:b onclick=alert(1)>x</a:b>',
  '<im<x>g src=x onerror=alert(1)>',
  '<im<x>g/src=x/onerror=alert(1)>',
  '<i<b>mg src=x onerror=alert(1)>',
  '<img src=x onerror=alert(1)',
  '<img src=x onerror=alert(1)//',
  '<img src=x onerror=alert(1)>',
  '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
]

// 一个标签一旦出现事件属性、javascript: 或非白名单写法，就说明它没被重写
const DANGEROUS = /<[a-zA-Z][^>]*?(?:[\s/"']on[a-z]+\s*=|javascript:)/i

for (const payload of PAYLOADS) {
  test(`清洗后不残留可执行标签：${payload}`, () => {
    const out = sanitizeXhsCardHtml(`<div class="cd-main">${payload}</div>`)
    assert.doesNotMatch(out, DANGEROUS, out)
    // 文本里的 < 一律转义，所以每个 < 都必须开启一个白名单重写过的标签（标签名后只能是空格、/> 或 >）
    for (const m of out.matchAll(/<\/?([^\s/>]*)/g)) {
      assert.match(m[1], /^[a-z][a-zA-Z0-9]*$/, `未重写的标签起始：${out}`)
    }
  })
}

test('正常卡片 HTML 清洗结果不变，且清洗是幂等的', () => {
  const html = '<div class="cd-main"><h2 class="cd-title">标题 a &lt; b</h2><img src="/wechat-studio/newspic/assets?hash=' + 'a'.repeat(64) + '" alt="图" /><svg viewBox="0 0 10 10"><rect x="1" y="1" width="8" height="8" fill="#fff" /></svg><p>一行</p></div>'
  const once = sanitizeXhsCardHtml(html)
  assert.equal(sanitizeXhsCardHtml(once), once)
  assert.match(once, /<h2 class="cd-title">标题 a &lt; b<\/h2>/)
  assert.match(once, /<rect /)
})

test('文本里的 < 转义为 &lt;，不会被浏览器当成标签', () => {
  assert.equal(sanitizeXhsCardHtml('<p>1 < 2</p>'), '<p>1 &lt; 2</p>')
})

test('受控原图的 fit 只允许 contain / cover，其余一律回落 contain（防 style 注入）', async () => {
  const { resolveTrustedOriginalSlot } = await import('../src/newspic-input.js')
  const slot = fit => resolveTrustedOriginalSlot({ pageId: 'p1', assetId: 'a1', boundRefs: [{ id: 'a1', hash: 'f'.repeat(64), crop: { fit } }] }).fit
  assert.equal(slot('cover'), 'cover')
  assert.equal(slot('contain'), 'contain')
  assert.equal(slot('contain;background:url(https://evil.example/x)'), 'contain')
  assert.equal(slot(undefined), 'contain')
})
