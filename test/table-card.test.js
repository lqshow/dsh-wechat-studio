import assert from 'node:assert/strict'
import { test } from 'node:test'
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
