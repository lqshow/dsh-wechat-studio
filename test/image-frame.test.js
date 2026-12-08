import test from 'node:test'
import assert from 'node:assert/strict'
import {
  IMAGE_FRAME_STYLE_IDS,
  normalizeImageFrame,
  parseImageFrameAlt,
  renderTabImageHtml,
} from '../src/image-frame.js'
import { renderFragment, renderPage } from '../vendor/layout/layout.js'

test('parseImageFrameAlt 正确区分双层竖线、短标、长解读与无图注', () => {
  assert.deepEqual(parseImageFrameAlt('libtv | 并发 9 个视频节点'), {
    isPlain: false,
    label: 'libtv',
    note: '并发 9 个视频节点',
  })
  assert.deepEqual(parseImageFrameAlt('libtv｜全角分隔也支持'), {
    isPlain: false,
    label: 'libtv',
    note: '全角分隔也支持',
  })
  assert.deepEqual(parseImageFrameAlt('小某书整套卡片预览图'), {
    isPlain: false,
    label: '小某书整套卡片预览图',
    note: '',
  })
  assert.deepEqual(parseImageFrameAlt('这是一段超过十二个字的完整实测结论说明文字'), {
    isPlain: false,
    label: '',
    note: '这是一段超过十二个字的完整实测结论说明文字',
  })
  assert.deepEqual(parseImageFrameAlt('image'), { isPlain: true, label: '', note: '' })
  assert.deepEqual(parseImageFrameAlt(''), { isPlain: true, label: '', note: '' })
})

test('renderTabImageHtml 在亮色、暗夜和无图注模式下输出合规内联 HTML', () => {
  assert.deepEqual(IMAGE_FRAME_STYLE_IDS, ['default', 'tab'])
  assert.equal(normalizeImageFrame('TAB'), 'tab')
  assert.equal(normalizeImageFrame('invalid', 'default'), 'default')

  const dual = renderTabImageHtml({
    src: 'https://example.com/a.png',
    alt: 'libtv | 并发 9 个视频节点',
    theme: { st: 'neo', main: '#C9643E' },
  })
  assert.match(dual, /data-image-frame="tab"/)
  assert.match(dual, /border-top:2\.5px solid #C9643E/)
  assert.match(dual, />libtv<\/span>/)
  assert.doesNotMatch(dual, />01<\/span>/)
  assert.match(dual, /并发 9 个视频节点/)

  const dark = renderTabImageHtml({
    src: 'https://example.com/b.png',
    alt: 'libtv',
    theme: { st: 'dark', main: '#F59E0B' },
  })
  assert.match(dark, /background:#1C212B/)
  assert.match(dark, /border-top:2\.5px solid #F59E0B/)

  const plain = renderTabImageHtml({
    src: 'https://example.com/c.png',
    alt: 'image',
    theme: { st: 'neo', main: '#C9643E' },
  })
  assert.match(plain, /data-image-frame="tab"/)
  assert.doesNotMatch(plain, /border-top:2\.5px/)

  // 有标与无标模式均使用居中外层 + inline-block 自适应收缩卡片，图片不强撑 width:100% 且自带居中
  for (const html of [dual, plain]) {
    assert.match(html, /data-image-frame="tab" style="margin:26px 0;text-align:center;"/)
    assert.match(html, /display:inline-block;max-width:100%;text-align:left;vertical-align:top;box-sizing:border-box;/)
    assert.match(html, /display:block;max-width:100%;height:auto;margin:0 auto;vertical-align:top;border-radius:7px;/)
    assert.doesNotMatch(html, /<img[^>]*[;"]width:100%/)
  }
})

test('renderFragment 在 tab 模式下无短标图片不显示空凸耳，有短标时按语法渲染凸耳与右侧解读', () => {
  const md = '# 标题\n\n![image](https://example.com/1.png)\n\n左边跟 AI 对话，右边是素材、预览和时间线，导出在右上角\n'
  const frag = renderFragment(md, { outro: 'false', style: 'neo', theme: 'orange', imageFrame: 'tab' })
  assert.match(frag.html, /data-image-frame="tab"/)
  assert.doesNotMatch(frag.html, /border-top:2\.5px/)
  assert.match(frag.html, /左边跟 AI 对话，右边是素材、预览和时间线，导出在右上角/)
})

test('renderPage / renderFragment 默认不改变既有图片黄金输出，显式开启 imageFrame=tab 时不自动加编号', () => {
  const md = '# 标题\n\n![libtv | 第一张实测图](https://example.com/1.png)\n\n![小某书整套卡片预览图](https://example.com/2.png)\n'
  const def = renderPage(md, { outro: 'false' })
  assert.doesNotMatch(def.html, /data-image-frame="tab"/)

  const withTab = renderPage(md, { outro: 'false', imageFrame: 'tab' })
  assert.match(withTab.html, /data-image-frame=\\"tab\\"/)
  assert.match(withTab.html, />libtv<\\\/span>/)
  assert.match(withTab.html, />小某书整套卡片预览图<\\\/span>/)
  assert.doesNotMatch(withTab.html, />01<\\\/span>/)

  const frag = renderFragment(md, { outro: 'false', style: 'neo', theme: 'blue', imageFrame: 'tab' })
  assert.match(frag.html, /data-image-frame="tab"/)
  assert.match(frag.html, /border-top:2\.5px solid #2952B6/)
  assert.match(frag.html, />libtv<\/span>/)
  assert.match(frag.html, /第一张实测图/)
})
