import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cardMarkdown, formatSelection, insertFormats } from '../client/editor-format.js'
import { blockKind, createArticle, isCheckable, plainOf } from '../src/article.js'
import { toPortableMarkdown } from '../src/derive-markdown.js'
import { plainMd, renderFragment } from '../vendor/layout/layout.js'
import {
  TABLE_CARD_STYLES,
  TABLE_CARD_STYLE_IDS,
  TABLE_LIMITS,
  isTableDirectiveLine,
  parseTableDirective,
  isTableCardText,
  parseTableCardBlock,
  isModalEditableTable,
  formatTableCardMarkdown,
  parsePastedTable,
  tryImportClipboardTable,
  resolveEffectiveTableStyle,
  renderTableCardHtml,
} from '../src/table-card.js'

const TOK = { main: '#0A0B01', soft: '#0A0B02', tint: '#0A0B03', line: '#0A0B04', mark: '#0A0B05' }

test('TABLE_CARD_STYLES 按预期顺序导出 6 套皮肤与 TABLE_LIMITS', () => {
  assert.deepEqual(TABLE_CARD_STYLE_IDS, ['warm', 'editorial', 'atelier', 'compare', 'noir', 'ledger'])
  assert.equal(TABLE_CARD_STYLES.length, 6)
  assert.equal(TABLE_CARD_STYLES[0].isDefault, true)
  assert.deepEqual(TABLE_LIMITS, { minCols: 2, maxCols: 12, minRows: 1, maxRows: 60, maxCaption: 80, maxNote: 160 })
})

test('parseTableCardBlock 解析纯标准 GFM 表格与对齐方式', () => {
  const md = [
    '| 项目 | 模型与规格 | 实测消耗 |',
    '| :--- | :---: | ---: |',
    '| 客厅 F1 | Seedance 2.6 | **272 Tapies** |',
    '| 外婆横测 | HappyWan Prime | **540 Tapies** |',
  ].join('\n')

  assert.equal(isTableCardText(md), true)
  const parsed = parseTableCardBlock(md)
  assert.ok(parsed)
  assert.equal(parsed.style, '')
  assert.equal(parsed.explicitStyle, false)
  assert.equal(parsed.caption, '')
  assert.equal(parsed.note, '')
  assert.equal(parsed.emphasisCol, -1)
  assert.equal(parsed.hasTotal, false)
  assert.deepEqual(parsed.headers, ['项目', '模型与规格', '实测消耗'])
  assert.deepEqual(parsed.alignments, ['left', 'center', 'right'])
  assert.equal(parsed.rows.length, 2)
  assert.deepEqual(parsed.rows[0], ['客厅 F1', 'Seedance 2.6', '**272 Tapies**'])
})

test('parseTableCardBlock 解析带单行指令与转义竖线的表格并支持无损往返', () => {
  const directive = '<!-- table style=compare caption="模型横评 · \\"实测\\"" note="单位：Tapies" em=3 total=true -->'
  assert.equal(isTableDirectiveLine(directive), true)
  const dir = parseTableDirective(directive)
  assert.equal(dir.style, 'compare')
  assert.equal(dir.explicitStyle, true)
  assert.equal(dir.caption, '模型横评 · "实测"')
  assert.equal(dir.note, '单位：Tapies')
  assert.equal(dir.emphasisCol, 2)
  assert.equal(dir.hasTotal, true)

  const md = [
    directive,
    '| 维度 | 方案 A | 方案 B |',
    '| :--- | :---: | ---: |',
    '| 支持格式 | 480p \\| 720p | **1080p** ==胜出== |',
    '| 合计 | 374 | **245** |',
  ].join('\n')

  assert.equal(isTableCardText(md), true)
  const parsed = parseTableCardBlock(md)
  assert.ok(parsed)
  assert.equal(parsed.style, 'compare')
  assert.equal(parsed.explicitStyle, true)
  assert.equal(parsed.emphasisCol, 2)
  assert.equal(parsed.hasTotal, true)
  assert.equal(parsed.rows[0][1], '480p | 720p')

  const serialized = formatTableCardMarkdown(parsed, { explicitStyle: true })
  const reparsed = parseTableCardBlock(serialized)
  assert.deepEqual(reparsed, parsed)
})

test('formatTableCardMarkdown 遵循纯 GFM 省略与 explicitStyle=true 显式写出规则，并防注释注入', () => {
  const base = {
    style: 'warm',
    headers: ['项目', '数值'],
    alignments: ['left', 'right'],
    rows: [['A | B', '100']],
    emphasisCol: -1,
    caption: '',
    note: '',
    hasTotal: false,
  }

  // 浅色默认 warm 且无附加元数据 -> 省略指令行，输出纯净 GFM
  const clean = formatTableCardMarkdown(base, { explicitStyle: false, layoutStyle: 'std' })
  assert.doesNotMatch(clean, /^<!-- table/)
  assert.match(clean, /A \\\| B/)

  // 暗色文章显式选 warm -> 必须输出 style=warm
  const explicitWarm = formatTableCardMarkdown(base, { explicitStyle: true, layoutStyle: 'noir' })
  assert.match(explicitWarm, /^<!-- table style=warm -->\n/)

  // 防止 --> 破坏 HTML 注释
  const injected = formatTableCardMarkdown({
    ...base,
    caption: '攻击 --> <script>alert(1)</script>',
    note: '注 --> 结尾',
  })
  assert.doesNotMatch(injected.split('\n')[0], /-->.*-->/)
  const reparsed = parseTableCardBlock(injected)
  assert.ok(reparsed)
  assert.doesNotMatch(reparsed.caption, /-->/)
})

test('parseTableCardBlock 不截断超限或单列表格，isModalEditableTable 负责弹窗护栏', () => {
  const headers = Array.from({ length: 14 }, (_, i) => `列${i + 1}`)
  const sep = headers.map(() => '---')
  const rows = Array.from({ length: 65 }, (_, r) => headers.map((_, c) => `R${r}C${c}`))
  const hugeMd = [
    `| ${headers.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...rows.map(r => `| ${r.join(' | ')} |`),
  ].join('\n')

  const parsedHuge = parseTableCardBlock(hugeMd)
  assert.ok(parsedHuge)
  assert.equal(parsedHuge.headers.length, 14)
  assert.equal(parsedHuge.rows.length, 65)
  const checkHuge = isModalEditableTable(parsedHuge)
  assert.equal(checkHuge.ok, false)
  assert.match(checkHuge.reason, /12|60/)

  const singleCol = parseTableCardBlock('| 仅一列 |\n| --- |\n| 数据 |')
  assert.ok(singleCol)
  assert.equal(singleCol.headers.length, 1)
  assert.equal(isModalEditableTable(singleCol).ok, false)

  const headerOnly = parseTableCardBlock('| 甲 | 乙 |\n| --- | --- |')
  assert.ok(headerOnly)
  assert.equal(headerOnly.rows.length, 0)
  assert.equal(isModalEditableTable(headerOnly).ok, false)
})

test('parsePastedTable 支持 HTML 表格、TSV、Markdown 与带引号 CSV，自动推断数值列并校验上限', () => {
  // 1. HTML 表格优先
  const html = '<table><tr><th>项目</th><th>实测消耗</th></tr><tr><td>客厅 F1</td><td>272 Tapies</td></tr><tr><td>全片</td><td>980 Tapies</td></tr></table>'
  const fromHtml = parsePastedTable('ignored plain text', html)
  assert.ok(fromHtml)
  assert.deepEqual(fromHtml.headers, ['项目', '实测消耗'])
  assert.equal(fromHtml.rows.length, 2)
  assert.deepEqual(fromHtml.alignments, ['left', 'right'])
  assert.equal(fromHtml.emphasisCol, 1)

  // 2. TSV
  const tsv = '环节\t说明\t开销\n写稿\tAI 协作\t¥68\n出图\t批量\t¥42'
  const fromTsv = parsePastedTable(tsv)
  assert.ok(fromTsv)
  assert.deepEqual(fromTsv.headers, ['环节', '说明', '开销'])
  assert.equal(fromTsv.alignments[2], 'right')
  assert.equal(fromTsv.emphasisCol, 2)

  // 3. 带引号 CSV
  const csv = '"名称,简称",说明,评分\n"A, B",稳健,9.4 / 10\n"C",一般,7.8 / 10'
  const fromCsv = parsePastedTable(csv)
  assert.ok(fromCsv)
  assert.equal(fromCsv.headers[0], '名称,简称')
  assert.equal(fromCsv.rows[0][0], 'A, B')

  // 4. Markdown 表格
  const md = '| 甲 | 乙 |\n| :---: | ---: |\n| 1 | 2 |'
  const fromMd = parsePastedTable(md)
  assert.ok(fromMd)
  assert.deepEqual(fromMd.alignments, ['center', 'right'])

  // 5. 非表格纯文本返回 null
  assert.equal(parsePastedTable('这只是一段普通的中文段落'), null)

  // 6. 超限抛出友好中文错误
  const tooWide = [
    Array.from({ length: 13 }, (_, i) => `C${i}`).join('\t'),
    Array.from({ length: 13 }, (_, i) => `V${i}`).join('\t'),
  ].join('\n')
  assert.throws(() => parsePastedTable(tooWide), /12/)
})

test('renderTableCardHtml 输出 6 套公众号白名单内联 HTML：无荧光笔加粗、保占位色、暗底适配与安全转义', () => {
  const spec = {
    headers: ['项目', '规格', '消耗'],
    alignments: ['left', 'center', 'right'],
    rows: [
      ['客厅 <script>x</script>', '`720p` ~~旧~~ [文档](https://example.com)', '**272 Tapies** ==胜出=='],
      ['合计', '总计', '**980 Tapies**'],
    ],
    emphasisCol: 2,
    caption: '<b>表题</b>',
    note: '按实测计',
    hasTotal: true,
  }

  for (const style of TABLE_CARD_STYLE_IDS) {
    const links = []
    const html = renderTableCardHtml(
      { ...spec, style, explicitStyle: true },
      { st: 'std', ...TOK },
      { renderLink: (label, url) => { links.push([label, url]); return `<span data-link="1">${label}</span>` } },
    )
    assert.match(html, /border-collapse:separate;border-spacing:0;/, `${style} 必须用 separate 避免微信吞圆角`)
    assert.match(html, /overflow-x:auto;/, `${style} 必须支持移动端横滑`)
    assert.match(html, /text-align:center;/, `${style} 必须保留居中对齐`)
    assert.match(html, /text-align:right;/, `${style} 必须保留右对齐`)
    assert.match(html, /font-variant-numeric:tabular-nums;/, `${style} 数值列需启用等宽数字`)
    assert.doesNotMatch(html, /<script|<b>表题/, `${style} 必须转义 HTML`)
    assert.doesNotMatch(html, /linear-gradient|#0A0B05/, `${style} 单元格加粗不得带正文荧光笔`)
    assert.doesNotMatch(html, /\sclass=|<style/, `${style} 不得含公众号禁用 class/style 标签`)
    assert.match(html, /<strong style="font-weight:700;color:/, `${style} 加粗应为纯色字重`)
    assert.match(html, /<code style="/, `${style} 行内代码应渲染为 code 胶囊`)
    assert.match(html, /胜出<\/span>/, `${style} ==标签== 应渲染为微胶囊`)
    assert.equal(links.length, 1, `${style} 应触发自定义外链渲染器`)
    if (style === 'atelier' || style === 'compare') {
      assert.match(html, /#0A0B01|#0A0B02/, `${style} 必须保留 TOK 占位色以便运行时换肤`)
    }
  }

  // 无显式皮肤自动适配文章明暗
  assert.equal(resolveEffectiveTableStyle({ style: '', explicitStyle: false }, 'std'), 'warm')
  assert.equal(resolveEffectiveTableStyle({ style: '', explicitStyle: false }, 'dark'), 'noir')
  assert.equal(resolveEffectiveTableStyle({ style: '', explicitStyle: false }, 'noir'), 'noir')
  assert.equal(resolveEffectiveTableStyle({ style: 'warm', explicitStyle: true }, 'noir'), 'warm')

  // editorial 在暗色底面切换象牙亮墨而非透明暗字隐身
  const edDark = renderTableCardHtml(
    { ...spec, style: 'editorial', explicitStyle: true },
    { st: 'noir', ...TOK },
  )
  assert.match(edDark, /border-top:2px solid #E8E4DC;/)
  assert.match(edDark, /color:#F3F0EA;/)
})

test('article.js 正确识别带指令的表格块并在 plainOf 中剥离指令行', () => {
  const md = [
    '<!-- table style=editorial caption="实测数据" em=2 -->',
    '| 项目 | 消耗 |',
    '| :--- | ---: |',
    '| 镜 1 | **272 Tapies** |',
  ].join('\n')
  assert.equal(blockKind(md), 'table')
  assert.equal(isCheckable(md), false)
  assert.doesNotMatch(plainOf(md), /<!--\s*table/)
})

test('toPortableMarkdown 剥离表格指令、保留表题表注并降级行内扩展语法', () => {
  const md = [
    '# 标题',
    '',
    '<!-- table style=compare caption="模型横评" note="按中位数统计" em=2 -->',
    '| 指标 | Seedance 2.6 |',
    '| :--- | ---: |',
    '| 综合 | ==胜出== ++稳定++ |',
  ].join('\n')
  const article = createArticle({ markdown: md })
  const exported = toPortableMarkdown(article, { target: 'blog' })
  assert.doesNotMatch(exported.markdown, /<!--\s*table/)
  assert.match(exported.markdown, /\*\*模型横评\*\*/)
  assert.match(exported.markdown, /\| 指标 \| Seedance 2\.6 \|/)
  assert.match(exported.markdown, /\*\*胜出\*\* \*\*稳定\*\*/)
  assert.match(exported.markdown, /> 按中位数统计/)
})

test('layout.js 支持单表指令、列对齐、转义竖线、外链脚注与暗色文章保护', () => {
  const md = [
    '# 测试',
    '',
    '<!-- table style=compare caption="横评" note="单位：Tapies" em=3 -->',
    '| 项目 | 规格 | 消耗 |',
    '| :--- | :---: | ---: |',
    '| 客厅 | 480p \\| 720p [官网](https://factory.ai) | **272 Tapies** |',
    '',
    '<!-- table style=warm -->',
    '| 显式浅卡 | 数值 |',
    '| :--- | ---: |',
    '| 保持白底 | **100** |',
    '',
    '<!-- table style=editorial -->',
    '| 透明三线 | 数值 |',
    '| :--- | ---: |',
    '| 暗底亮墨 | **200** |',
    '',
    '| 默认无指令表 | 数值 |',
    '| :--- | ---: |',
    '| 自动适配 | 300 |',
  ].join('\n')

  // 1. 浅色文章验证指令、对齐、转义竖线与外链脚注
  const stdRes = renderFragment(md, { style: 'std', theme: 'orange', outro: 'false' })
  assert.doesNotMatch(stdRes.html, /<!--\s*table/)
  assert.doesNotMatch(stdRes.html, /\uE000/)
  assert.match(stdRes.html, />480p \| 720p/)
  assert.match(stdRes.html, /text-align:center;/)
  assert.match(stdRes.html, /text-align:right;/)
  assert.match(stdRes.html, /\[1\]<\/sup>/)
  assert.match(stdRes.html, /https:\/\/factory\.ai/)

  // 2. 暗色（dark / noir）文章：无指令表自动 noir、显式 warm 保持白底不被 darkFix/noirFix 破坏、editorial 翻亮墨
  for (const darkStyle of ['dark', 'noir']) {
    const res = renderFragment(md, { style: darkStyle, theme: 'navy', outro: 'false' })
    assert.doesNotMatch(res.html, /\uE000/, `${darkStyle} 不应残留内部哨兵`)
    assert.match(res.html, /background:#FFFFFF;[^>]*>[\s\S]*?显式浅卡/, `${darkStyle} 下显式 warm 应保持纯白卡片底`)
    assert.match(res.html, /border-top:2px solid #E8E4DC;[\s\S]*?透明三线/, `${darkStyle} 下 editorial 应切为象牙亮墨`)
    assert.match(res.html, /background:#14171C;[\s\S]*?默认无指令表/, `${darkStyle} 下无指令表格应默认 noir 皮肤`)
  }

  // 3. plainMd 剥离指令注释
  assert.doesNotMatch(plainMd(md), /<!--\s*table/)
})

test('editor-format：插入菜单包含高级表格，cardMarkdown 与 formatSelection 支持表格往返', () => {
  const mediaGroup = insertFormats.find(g => g.label === '媒体与分隔')
  assert.ok(mediaGroup)
  assert.ok(mediaGroup.items.some(([id, label]) => id === 'table' && label === '高级表格'))

  const formatted = formatSelection('前文', 2, 2, 'table')
  const parsedDefault = parseTableCardBlock(formatted.text.replace(/^前文\n\n/, ''))
  assert.ok(parsedDefault)
  assert.equal(parsedDefault.headers.length, 3)

  const md = cardMarkdown('table', '', {
    style: 'editorial',
    caption: '对比',
    headers: ['项目', '数值'],
    alignments: ['left', 'right'],
    rows: [['A', '**10**']],
    emphasisCol: 1,
  })
  const reparsed = parseTableCardBlock(md)
  assert.equal(reparsed.style, 'editorial')
  assert.equal(reparsed.caption, '对比')
  assert.deepEqual(reparsed.alignments, ['left', 'right'])
})

test('review fix: splitPipeRow 与 layout.js 正确处理末尾反斜杠加分隔符 \\\\| 不误合列', () => {
  const md = [
    '| 路径 | 说明 |',
    '| :--- | :--- |',
    '| C:\\dir\\\\| 正常第二列 |',
  ].join('\n')
  const parsed = parseTableCardBlock(md)
  assert.ok(parsed)
  assert.deepEqual(parsed.rows[0], ['C:\\dir\\', '正常第二列'])

  const roundtrip = formatTableCardMarkdown(parsed)
  assert.deepEqual(parseTableCardBlock(roundtrip).rows[0], ['C:\\dir\\', '正常第二列'])

  const res = renderFragment(md, { style: 'std', theme: 'orange', outro: 'false' })
  assert.match(res.html, />C:\\dir\\<\/td>/)
  assert.match(res.html, />正常第二列<\/td>/)
})

test('review fix: 表题色点直接输出内联 SVG 而非易被微信清除的空 <span></span>', () => {
  const html = renderTableCardHtml(
    {
      style: 'warm',
      caption: '实测一览',
      headers: ['甲', '乙'],
      alignments: ['left', 'right'],
      rows: [['一', '10']],
    },
    { st: 'std', ...TOK },
  )
  assert.doesNotMatch(html, /<span style="[^"]*"><\/span>/)
  assert.match(html, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 6 6" width="6" height="6"/)
})

test('review fix: tryImportClipboardTable 放行单单元格/单行粘贴，仅拦截真正多行列或超限表格', () => {
  // 单单元格 Excel HTML -> shouldIntercept = false，放行给普通输入框
  assert.deepEqual(
    tryImportClipboardTable('单个数值', '<table><tr><td>单个数值</td></tr></table>'),
    { status: 'ignore' },
  )
  // 单行双列 -> shouldIntercept = false
  assert.deepEqual(
    tryImportClipboardTable('一\t二', '<table><tr><td>一</td><td>二</td></tr></table>'),
    { status: 'ignore' },
  )
  // 多行多列 -> status = 'table'
  const ok = tryImportClipboardTable('甲\t乙\n1\t2', '<table><tr><td>甲</td><td>乙</td></tr><tr><td>1</td><td>2</td></tr></table>')
  assert.equal(ok.status, 'table')
  assert.equal(ok.table.headers.length, 2)
  // 超限 13 列 -> status = 'error'
  const tooWide = [
    Array.from({ length: 13 }, (_, i) => `C${i}`).join('\t'),
    Array.from({ length: 13 }, (_, i) => `V${i}`).join('\t'),
  ].join('\n')
  const errRes = tryImportClipboardTable(tooWide, '')
  assert.equal(errRes.status, 'error')
  assert.match(errRes.error, /12/)
})

test('review fix: layout.js 表格外链严格校验 http(s) 与 mp.weixin.qq.com 域名，不输出 javascript: 链接', () => {
  const md = [
    '| 类型 | 链接 |',
    '| :--- | :--- |',
    '| 恶意 | [点我](javascript:alert//mp.weixin.qq.com) |',
    '| 伪装 | [伪装](https://evil.com/?r=mp.weixin.qq.com) |',
    '| 官链 | [文章](https://mp.weixin.qq.com/s/demo123) |',
  ].join('\n')
  const res = renderFragment(md, { style: 'std', theme: 'orange', outro: 'false' })
  assert.doesNotMatch(res.html, /href="javascript:/i)
  assert.doesNotMatch(res.html, /href="https:\/\/evil\.com/)
  assert.match(res.html, /<a href="https:\/\/mp\.weixin\.qq\.com\/s\/demo123"/)
})

test('review fix: toPortableMarkdown 剥离孤立的 <!-- table ... --> 指令行不外泄到博客/知乎导出', () => {
  const md = [
    '# 标题',
    '',
    '<!-- table style=compare caption="孤立指令" -->',
    '',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
  ].join('\n')
  const exported = toPortableMarkdown(createArticle({ markdown: md }), { target: 'blog' })
  assert.doesNotMatch(exported.markdown, /<!--\s*table/)
})

test('regression fix: 表格单元格内联图片 ![alt](url) 正常渲染为 <img> 且不进入参考链接', () => {
  const md = [
    '| 方案 | 截图 |',
    '| --- | --- |',
    '| A | ![界面](https://mmbiz.qpic.cn/demo.png) |',
    '| B | ![带括号\\[1\\]](<https://mmbiz.qpic.cn/demo2.png> "long") |',
  ].join('\n')

  const direct = renderTableCardHtml(parseTableCardBlock(md), { st: 'std', ...TOK })
  assert.match(direct, /<img src="https:\/\/mmbiz\.qpic\.cn\/demo\.png" style="max-width:100%;vertical-align:middle;"\/>/)
  assert.match(direct, /<img src="https:\/\/mmbiz\.qpic\.cn\/demo2\.png" style="max-width:100%;vertical-align:middle;"\/>/)
  assert.doesNotMatch(direct, /!<span/)

  const res = renderFragment(md, { style: 'std', theme: 'orange', outro: 'false' })
  assert.match(res.html, /<img src="https:\/\/mmbiz\.qpic\.cn\/demo\.png"/)
  assert.doesNotMatch(res.html, /参考链接/)
  assert.doesNotMatch(res.html, /\[1\]<\/sup>/)
})

test('regression fix: 直接调用 renderTableCardHtml 同样严格校验微信域名，防参数或子域伪装绕过', () => {
  const spec = {
    style: 'warm',
    headers: ['类型', '链接'],
    alignments: ['left', 'left'],
    rows: [
      ['参数伪装', '[伪装1](https://evil.com/?r=mp.weixin.qq.com)'],
      ['子域伪装', '[伪装2](https://mp.weixin.qq.com.evil.com/)'],
      ['恶意协议', '[伪装3](javascript:alert//mp.weixin.qq.com)'],
      ['正品官链', '[官链](https://mp.weixin.qq.com/s/valid123)'],
    ],
  }
  const html = renderTableCardHtml(spec, { st: 'std', ...TOK })
  assert.doesNotMatch(html, /href="https:\/\/evil\.com/)
  assert.doesNotMatch(html, /href="https:\/\/mp\.weixin\.qq\.com\.evil\.com/)
  assert.doesNotMatch(html, /href="javascript:/i)
  assert.match(html, /<a href="https:\/\/mp\.weixin\.qq\.com\/s\/valid123"/)
})

test('regression fix: 表格单元格兼容旧 <u>下划线</u> 与 ++下划线++ 语法', () => {
  const spec = {
    style: 'warm',
    headers: ['写法', '效果'],
    alignments: ['left', 'left'],
    rows: [
      ['HTML', '<u>旧下划线</u>'],
      ['扩展', '++新下划线++'],
    ],
  }
  const html = renderTableCardHtml(spec, { st: 'std', ...TOK })
  assert.match(html, /border-bottom:1\.5px solid #0A0B01;padding-bottom:1px;">旧下划线<\/span>/)
  assert.match(html, /border-bottom:1\.5px solid #0A0B01;padding-bottom:1px;">新下划线<\/span>/)
  assert.doesNotMatch(html, /&lt;u&gt;/)
})

test('wechat css reset: 显式清零微信默认 table margin、全四边 cell border 与偶数行底色，避免同步后多出上下线和竖线', () => {
  const spec = {
    style: 'warm',
    headers: ['项目', '模型与规格', '实测消耗'],
    alignments: ['left', 'left', 'right'],
    rows: [
      ['客厅 F1 单修镜 4', '1K 图 + Seedance 2.6 首尾帧', '**272 Tapies**'],
      ['橘猫车神前传动画', 'Kling 4.5 Preview （480p / 1080p）', '**374 / 1,496 Tapies**'],
    ],
    emphasisCol: 2,
  }
  const html = renderTableCardHtml(spec, { st: 'std', ...TOK })

  // 1. <table> 必须显式 margin:0;border:none; 覆盖微信默认 table { margin-bottom: 10px }
  assert.match(html, /<table style="[^"]*margin:0;[^"]*border:none;/)
  // 2. <tr> 显式清零微信默认斑马纹/边框
  assert.match(html, /<tr style="border:none;background:transparent;">/)
  // 3. 每个 <th> 必须显式清零上左右三边（避免微信默认 th { border: 1px solid #DDD } 渗出）
  const ths = html.match(/<th style="[^"]*">/g) ?? []
  assert.equal(ths.length, 3)
  for (const th of ths) {
    assert.match(th, /border-top:none;/)
    assert.match(th, /border-left:none;/)
    assert.match(th, /border-right:none;/)
  }
  // 4. 每个 <td> 必须显式声明四边 border，末行显式 border-bottom:none; 且非透明底色
  const tds = html.match(/<td style="[^"]*">/g) ?? []
  assert.equal(tds.length, 6)
  for (const td of tds) {
    assert.match(td, /border-top:none;/)
    assert.match(td, /border-left:none;/)
    assert.match(td, /border-right:none;/)
    assert.match(td, /background:#FFFFFF;/)
  }
  // 末行 3 个 <td> 必须显式 border-bottom:none;（否则微信默认 td { border: 1px solid #DDD } 会多画一条底线）
  for (const td of tds.slice(3)) {
    assert.match(td, /border-bottom:none;/)
  }
})

test('backslash fix: 飞书导出的 \\+ / \\. 转义在稿面渲染、弹窗往返保存与排版输出中均不显示反斜杠也不加倍', () => {
  const md = [
    '| 项目 | 模型与规格 | 实测消耗 |',
    '| :--- | :--- | ---: |',
    '| 客厅 F1 单修镜 4 | 1K 图 \\+ Seedance 2\\.6 首尾帧 | 272 Tapies |',
    '| 橘猫车神前传动画 | Kling 4\\.5 Preview （480p / 1080p） | 374 / 1,496 Tapies |',
  ].join('\n')

  // 1. 直接 renderTableCardHtml（稿面预览 / 弹窗预览 / 直接复制）不显示 \+ 和 \.
  const parsed = parseTableCardBlock(md)
  const directHtml = renderTableCardHtml(parsed, { st: 'std', ...TOK })
  assert.match(directHtml, />1K 图 \+ Seedance 2\.6 首尾帧<\/td>/)
  assert.match(directHtml, />Kling 4\.5 Preview （480p \/ 1080p）<\/td>/)
  assert.doesNotMatch(directHtml, /\\\+|\\\./)

  // 2. 弹窗切皮肤保存（formatTableCardMarkdown）不把 \+ / \. 翻倍成 \\+ / \\.
  const saved = formatTableCardMarkdown({ ...parsed, style: 'editorial' }, { explicitStyle: true })
  assert.doesNotMatch(saved, /\\\\\+|\\\\\./)

  // 3. 保存后再走 layout.js 整篇排版，输出依然干净无反斜杠
  const layoutRes = renderFragment(saved, { style: 'std', theme: 'orange', outro: 'false' })
  assert.match(layoutRes.html, />1K 图 \+ Seedance 2\.6 首尾帧<\/td>/)
  assert.match(layoutRes.html, />Kling 4\.5 Preview （480p \/ 1080p）<\/td>/)
  assert.doesNotMatch(layoutRes.html, /\\\+|\\\./)

  // 4. 随机反斜杠与竖线组合往返不丢字符不串列
  const cases = ['a|b', 'a\\|b', 'a\\\\|b', 'C:\\dir\\', 'C:\\dir\\|end', '2\\.6 \\+ 4\\.5', '||', '\\|\\|']
  for (const val of cases) {
    const out = formatTableCardMarkdown({
      headers: ['甲', '乙'],
      alignments: ['left', 'left'],
      rows: [[val, 'ok']],
    })
    const back = parseTableCardBlock(out)
    assert.deepEqual(back.rows[0], [val, 'ok'], `roundtrip failed for: ${val}`)
  }
})

test('line break fix: 表格单元格支持 <br>/<br/>/<br /> 换行，保护行内代码与属性注入，且按单行宽度计算 nowrap', () => {
  const md = [
    '| 模型 / 功能 | 双旦狂欢价 | 折扣 / 说明 |',
    '| :--- | :--- | :--- |',
    '| HappyWan | 480P：1 积分/秒<br>720P：4 积分/秒<br>1080P：10 积分/秒 | 行业底价 |',
    '| Seedance 2.6 | 720P：12 积分/秒 <br/> 1080P：29 积分/秒 <BR /> 4K：48 积分/秒 | 40% off |',
    '| 语法组合 | **第一行<br>第二行** | 行内代码 `<br>` 与 <br onload="x"> |',
    '| 胶囊嵌套 | ==第一行<br>第二行== | ==Seedance 2\\.6== |',
  ].join('\n')

  const parsed = parseTableCardBlock(md)
  const html = renderTableCardHtml(parsed, { st: 'std', ...TOK })

  // 1. 各类 <br> 变体均渲染为 <br/> 且清理两侧多余空格
  assert.match(html, /480P：1 积分\/秒<br\/>720P：4 积分\/秒<br\/>1080P：10 积分\/秒/)
  assert.match(html, /720P：12 积分\/秒<br\/>1080P：29 积分\/秒<br\/>4K：48 积分\/秒/)
  // 2. 跨行加粗与胶囊内换行/转义均正常还原，不残留内部占位符
  assert.match(html, /<strong style="font-weight:700;color:#141311;">第一行<br\/>第二行<\/strong>/)
  assert.match(html, /white-space:nowrap;">第一行<br\/>第二行<\/span>/)
  assert.match(html, /white-space:nowrap;">Seedance 2\.6<\/span>/)
  assert.doesNotMatch(html, /\x00/)
  // 3. 行内代码里的 `<br>` 与带属性的 `<br onload="x">` 保持转义
  assert.match(html, /<code style="[^"]*">&lt;br&gt;<\/code>/)
  assert.match(html, /&lt;br onload=&quot;x&quot;&gt;/)
  assert.doesNotMatch(html, /<br\s+onload=/i)
  // 4. 短多行价格单元格按最长单行长度判定 nowrap，避免 "10 积 / 分/秒" 折断
  assert.match(html, /white-space:nowrap;">480P：1 积分\/秒<br\/>/)
  assert.match(html, /white-space:nowrap;">720P：12 积分\/秒<br\/>/)

  // 5. 整篇 layout.js 排版同样生效
  const layoutRes = renderFragment(md, { style: 'std', theme: 'orange', outro: 'false' })
  assert.match(layoutRes.html, /480P：1 积分\/秒<br\/>720P：4 积分\/秒<br\/>1080P：10 积分\/秒/)
  assert.doesNotMatch(layoutRes.html, /&lt;br&gt;720P/)

  // 6. 粘贴 HTML 表格保留单元格内 <br> 与多段落换行，同时不因单 <p> 或格式化换行多出 <br>
  const pasted = parsePastedTable('', [
    '<table>',
    '  <tr><th><p>模型</p></th><th>\n  价格\n</th></tr>',
    '  <tr><td><p>HappyWan</p></td><td>480P：1 积分/秒<br>720P：4 积分/秒</td></tr>',
    '  <tr><td>Seedance</td><td><p>720P：12 积分/秒</p><p>1080P：29 积分/秒</p></td></tr>',
    '</table>',
  ].join('\n'))
  assert.ok(pasted)
  assert.deepEqual(pasted.headers, ['模型', '价格'])
  assert.deepEqual(pasted.rows, [
    ['HappyWan', '480P：1 积分/秒<br>720P：4 积分/秒'],
    ['Seedance', '720P：12 积分/秒<br>1080P：29 积分/秒'],
  ])
})
