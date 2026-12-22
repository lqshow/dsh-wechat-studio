import test from 'node:test'
import assert from 'node:assert/strict'
import { createArticle, parseImageWidth, parseMarkdownImage, snapImageWidth, updateMarkdownImageWidth } from '../src/article.js'
import { toPortableMarkdown } from '../src/derive-markdown.js'
import {
  IMAGE_FRAME_STYLE_IDS,
  normalizeImageFrame,
  parseImageFrameAlt,
  renderImageFrameHtml,
  renderTabImageHtml,
  renderWindowImageHtml,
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
  assert.deepEqual(IMAGE_FRAME_STYLE_IDS, ['default', 'tab', 'window'])
  assert.equal(normalizeImageFrame('TAB'), 'tab')
  assert.equal(normalizeImageFrame('WINDOW'), 'window')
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

  // 有标与无标模式均默认满宽，图片铺满卡片内容区
  for (const html of [dual, plain]) {
    assert.match(html, /data-image-frame="tab" style="margin:26px 0;text-align:center;"/)
    assert.match(html, /display:inline-block;width:100%;max-width:100%;text-align:left;vertical-align:top;box-sizing:border-box;/)
    assert.match(html, /display:block;width:100%;max-width:100%;height:auto;margin:0 auto;vertical-align:top;border-radius:7px;/)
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

test('renderWindowImageHtml 支持极简视窗风格、暖纸与暗夜配色及图注吸收', () => {
  const html = renderWindowImageHtml({ src: 'a.png', alt: 'HappyWan | 内测', theme: { st: 'neo', main: '#C9643E' } })
  assert.match(html, /data-image-frame="window"/)
  assert.match(html, /viewBox="0 0 36 8"/)
  assert.match(html, /HappyWan/)
  assert.match(html, /内测/)
  assert.match(renderWindowImageHtml({ src: 'b.png', alt: 'HappyWan', theme: { st: 'muse' } }), /#F4F1EA/)
  assert.match(renderWindowImageHtml({ src: 'c.png', alt: 'HappyWan', theme: { st: 'dark' } }), /#161B23/)
  assert.match(renderWindowImageHtml({ src: 'd.png', alt: 'HappyWan', theme: { st: 'noir' } }), /#C8B08A/)
  assert.equal(renderImageFrameHtml({ frame: 'default', src: 'a.png' }), '')

  const frag = renderFragment('# T\n\n![HappyWan | 内测](a.png)\n\n![image](b.png)\n\nHappyWan\n', { outro: 'false', style: 'neo', theme: 'orange', imageFrame: 'window' })
  assert.equal((frag.html.match(/data-image-frame="window"/g) || []).length, 2)
  assert.equal(frag.issues.filter(x => x.includes('SVG')).length, 0)

  const page = renderPage('# T\n\n![HappyWan | 内测](a.png)\n', { outro: 'false', imageFrame: 'window' })
  assert.match(page.html, /data-image-frame=\\"window\\"/)
})

test('极简视窗顶栏紧凑，短标题单行，长说明保留在图下，原图等比显示', () => {
  const note = '这段说明需要完整保留在配图下方，避免被收窄后的单行标题栏截断。'
  for (const st of ['neo', 'muse', 'dark', 'noir']) {
    for (const alt of ['', '封面', 'LibTV Arena | 模型竞技场', '实测 | ' + note]) {
      const html = renderWindowImageHtml({ src: 'demo.png', alt, theme: { st } })
      const [bar, image] = html.split('<img ')
      assert.match(bar, /align-items:center;gap:8px;padding:4px 10px;/)
      assert.match(bar, /width="30" height="7"/)
      assert.match(bar, /padding:1px 8px;/)
      assert.match(bar, /font-size:12px;line-height:1\.3;/)
      assert.match(bar, /white-space:nowrap;overflow:hidden;text-overflow:ellipsis/)
      assert.match(image, /max-width:100%;height:auto;/)
      if (alt.includes(note)) {
        assert.ok(!bar.includes(note))
        assert.ok(image.includes(note))
      }
    }
  }
})

test('图片宽度语法解析、更新与全配图框（default / window / tab）及外发 Markdown 导出', () => {
  assert.equal(parseImageWidth(''), null)
  assert.equal(parseImageWidth('long'), null)
  assert.equal(parseImageWidth('w=60'), 60)
  assert.equal(parseImageWidth('w=65%'), 65)
  assert.equal(parseImageWidth('w=10'), 25)
  assert.equal(parseImageWidth('w=100'), null)

  // 拖拽吸附：靠近常用档位（50/65/80/100 ±3%）优先吸附，其余按 5% 步进
  assert.equal(snapImageWidth(48), 50)
  assert.equal(snapImageWidth(52.5), 50)
  assert.equal(snapImageWidth(63), 65)
  assert.equal(snapImageWidth(78), 80)
  assert.equal(snapImageWidth(97.5), 100)
  assert.equal(snapImageWidth(72), 70)
  assert.equal(snapImageWidth(15), 25)
  assert.equal(snapImageWidth(0), 25)
  assert.equal(snapImageWidth(-10), 25)
  assert.equal(snapImageWidth(Number.NaN), 100)

  const base = '![导出菜单](https://img.example.com/menu.png)'
  const sized = updateMarkdownImageWidth(base, 60)
  assert.equal(sized, '![导出菜单](https://img.example.com/menu.png "w=60")')
  assert.equal(parseMarkdownImage(sized).width, 60)
  assert.equal(updateMarkdownImageWidth(sized, 80), '![导出菜单](https://img.example.com/menu.png "w=80")')
  assert.equal(updateMarkdownImageWidth(sized, 100), base)
  assert.equal(updateMarkdownImageWidth('![带空格](<https://img.example.com/a b.png>)', 50), '![带空格](<https://img.example.com/a b.png> "w=50")')

  // default / window / tab 三种配图框均按百分比居中缩放外层卡片或图片
  const defaultFrag = renderFragment(`# T\n\n${sized}\n`, { outro: 'false', style: 'neo', theme: 'orange', imageFrame: 'default' })
  assert.match(defaultFrag.html, /<img src="https:\/\/img\.example\.com\/menu\.png" style="display:inline-block;width:60%;max-width:100%;/)

  const windowFrag = renderFragment(`# T\n\n${sized}\n`, { outro: 'false', style: 'neo', theme: 'orange', imageFrame: 'window' })
  assert.match(windowFrag.html, /display:inline-block;width:60%;max-width:100%;text-align:left;/)
  assert.match(windowFrag.html, /<img src="https:\/\/img\.example\.com\/menu\.png" style="display:block;width:100%;max-width:100%;/)

  const tabFrag = renderFragment(`# T\n\n${sized}\n`, { outro: 'false', style: 'neo', theme: 'orange', imageFrame: 'tab' })
  assert.match(tabFrag.html, /display:inline-block;width:60%;max-width:100%;text-align:left;/)
  assert.match(tabFrag.html, /<img src="https:\/\/img\.example\.com\/menu\.png" style="display:block;width:100%;max-width:100%;/)

  // 外发通用 Markdown 时自动去掉内部 w=60 宽度标记
  const article = createArticle({ markdown: `# 测试\n\n${sized}` })
  const exported = toPortableMarkdown(article, { target: 'blog' })
  assert.ok(exported.markdown.includes(base))
  assert.ok(!exported.markdown.includes('w=60'))
})

test('小图在 window / tab 下默认满宽，从 50% 切回 100% 后不按原图宽度收缩', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"></svg>'
  const original = `![](data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')})`
  const half = updateMarkdownImageWidth(original, 50)
  const restored = updateMarkdownImageWidth(half, 100)
  assert.equal(restored, original)
  for (const imageFrame of ['window', 'tab']) {
    for (const [markdown, width] of [[original, 100], [half, 50], [restored, 100]]) {
      const { html } = renderFragment(`# T\n\n${markdown}\n`, { outro: 'false', imageFrame })
      assert.ok(html.includes(`data-image-frame="${imageFrame}"`))
      assert.ok(html.includes(`display:inline-block;width:${width}%;max-width:100%;text-align:left;`))
      assert.match(html, /<img src="data:image\/svg\+xml;base64,[^"]+" style="display:block;width:100%;max-width:100%;height:auto;/)
    }
  }
})
