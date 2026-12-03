import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  XHS_CARD_KINDS,
  computeDomTopologySignature,
  normalizeCardImageFraming,
  normalizeXhs,
} from '../src/derive-shared.js'
import { XHS_STYLE_KITS, resolveXhsStyleKit } from '../src/xhs-style-kits.js'
import {
  DEFAULT_XHS_TWEAKS,
  XHS_ARTBOARD_CSS,
  XHS_STYLE_PRESETS,
  buildCardStyleText,
  buildImageFramingStyle,
  ensureCardHtml,
  resolveArtboardClassName,
  resolveXhsThemeVars,
  synthesizeCardHtml,
} from '../client/xhs-card-html.js'

test('数据卡按实际指标数撑满每行，四项排成 2×2', () => {
  for (const [count, expectedSpans] of [
    [1, [6]], [2, [3, 3]], [3, [2, 2, 2]], [4, [3, 3, 3, 3]], [5, [2, 2, 2, 3, 3]],
  ]) {
    const html = ensureCardHtml({
      kind: 'metrics',
      lines: Array.from({ length: count }, (_, index) => `${index + 1} 秒 | 响应时间`),
    })
    assert.match(html, /class="cd-col-grid cd-metrics-grid"/)
    assert.deepEqual(
      Array.from(html.matchAll(/grid-column:span (\d+)/g), match => Number(match[1])),
      expectedSpans,
    )
  }
})

test('xhs-card-html.js 纯函数且不依赖 node:* 或 DOM 全局对象', async () => {
  const src = await readFile(new URL('../client/xhs-card-html.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
  assert.doesNotMatch(src, /\b(?:document|window)\./)
  assert.ok(XHS_STYLE_PRESETS.some(p => p.id === 'claude'))
  assert.ok(XHS_ARTBOARD_CSS.includes('.xhs-artboard'))
  assert.ok(XHS_ARTBOARD_CSS.includes('.cd-table-card'))
})

test('resolveXhsThemeVars 支持预设切换与自定义 tweaks 覆盖', () => {
  const claudeVars = resolveXhsThemeVars({ tweaks: { preset: 'claude', scale: 1.1, density: 0.95, radius: 24 } })
  assert.equal(claudeVars['--xhs-accent'], '#6D3BF2')
  assert.equal(claudeVars['--xhs-scale'], '1.1')
  assert.equal(claudeVars['--xhs-density'], '0.95')
  assert.equal(claudeVars['--xhs-radius'], '24px')

  const customVars = resolveXhsThemeVars({
    tweaks: { ...DEFAULT_XHS_TWEAKS, accent: '#123456', surface: '#FAFAFA' },
  })
  assert.equal(customVars['--xhs-accent'], '#123456')
  assert.equal(customVars['--xhs-bg'], '#FAFAFA')
})

test('synthesizeCardHtml 为全部 8 种版式生成纵向自适应、高密度的 Claude Design HTML', () => {
  const samples = {
    cover: {
      kind: 'cover',
      badge: '实测复盘',
      heading: '中国版 OpenRouter 火了',
      accent: '1个入口，统一调度',
      lines: ['我拿它管了 N 个 AI 项目 | 零复制粘贴'],
      tags: ['自定义路由', '自带 Key', '按项目预算'],
    },
    compare: {
      kind: 'compare',
      badge: '痛点对比',
      heading: '你是在写代码还是当翻译',
      lines: [
        '以前 | 复制对话摘要，手动整理文件，再用人话解释一遍',
        '以前 | review 完再切回来，把意见复制过去再解释',
        '现在 | 在对话框输入 @，直接引用对方的历史对话',
        '现在 | 换个 Agent，前面的上下文一点没丢',
      ],
      callout: '中间真的没有一次复制粘贴',
    },
    steps: {
      kind: 'steps',
      badge: '原始记录',
      heading: '每一条请求，都有记录',
      lines: [
        '一个入口，调好几家模型 | DeepSeek、MiniMax、Kimi 共用一个 Key',
        '同一个模型，路由到不同服务商 | 自动分配高可用节点',
        '结果、花费、速度逐条可查 | 后台日志一目了然',
      ],
    },
    metrics: {
      kind: 'metrics',
      badge: '先看稳不稳',
      heading: '首字快不快，吐字快不快',
      lines: [
        '1.1 s | 首 Token 延迟 | 约 1 秒出第一个字',
        '141.6 tok/s | 生成速度 | 每秒吐的 Token 数',
        '0 次 | 重试次数 | 一次就成功',
      ],
    },
    grid: {
      kind: 'grid',
      badge: '按项目管钱',
      heading: '一个项目，一份预算',
      lines: [
        '配图工具 | 独立限额与密钥隔离',
        '写作插件 | 自动统计本周消耗',
        '客服项目 | 达到上限自动预警',
        '默认项目 | 兜底路由不中断',
      ],
    },
    list: {
      kind: 'list',
      badge: '钱花在哪',
      heading: '按项目、按 Key，一眼看清',
      lines: [
        '价格公开 | 路由策略可以自己选',
        '明细可查 | 每个项目的花费拆得明明白白',
      ],
    },
    quote: {
      kind: 'quote',
      badge: '真实痛点',
      heading: '说到心坎里的一句',
      lines: ['你写代码的时间，可能还没给 Agent 当翻译的时间多。'],
    },
    end: {
      kind: 'end',
      badge: '抄作业清单',
      heading: '四句话直接拿走用',
      lines: ['先收藏 | 用得上再回来翻这套流程'],
    },
  }

  for (const kind of XHS_CARD_KINDS) {
    const html = synthesizeCardHtml(samples[kind], { index: 0, total: 8, author: '懒人笔记' })
    assert.ok(html.includes('cd-header'), `${kind} 应包含 cd-header`)
    assert.ok(html.includes('cd-main'), `${kind} 应包含 cd-main 纵向自适应主区`)
    assert.doesNotMatch(html, /<script/i)
  }

  // 10 套纯配色主题（与版式正交：切换配色仅改 CSS 变量，不改变卡片 DOM 结构）
  assert.deepEqual(
    XHS_STYLE_PRESETS.map(p => p.id),
    ['claude', 'editorial', 'tech', 'emerald', 'bold', 'ink', 'cream', 'rose', 'matcha', 'theme'],
  )
  const coverClaude = synthesizeCardHtml(samples.cover, { index: 0, total: 7, tweaks: { preset: 'claude' } })
  const coverEditorial = synthesizeCardHtml(samples.cover, { index: 0, total: 7, tweaks: { preset: 'editorial' } })
  const coverBold = synthesizeCardHtml(samples.cover, { index: 0, total: 7, tweaks: { preset: 'bold' } })
  assert.equal(coverClaude, coverEditorial)
  assert.equal(coverClaude, coverBold)

  // 8 种卡型的兜底合成具备互不相同的 DOM 拓扑结构
  const innerKinds = ['compare', 'steps', 'metrics', 'grid', 'list', 'quote']
  const innerSigs = new Set(innerKinds.map((kind, i) => computeDomTopologySignature(
    synthesizeCardHtml(samples[kind], { index: i + 1, total: 8, author: '懒人笔记' }),
  )))
  assert.ok(innerSigs.size >= 5, `不同卡型应产出多样化拓扑结构，实际仅 ${innerSigs.size} 种`)

  // buildCardStyleText 合并基础样式 + 经过作用域隔离的 customCss 与 pageCss
  const mergedCss = buildCardStyleText({
    customCss: 'body { display: none !important; } .hero-card { border: 2px solid var(--xhs-accent); } @import url("https://evil.test/x.css");',
    pageCss: '.page-badge { background: var(--xhs-tint); }',
  })
  assert.ok(mergedCss.includes('.xhs-artboard .hero-card'))
  assert.ok(mergedCss.includes('.xhs-artboard .page-badge'))
  assert.doesNotMatch(mergedCss, /(?:^|[}\n;]\s*)body\s*\{|@import|evil\.test/i)

  // compare 应包含「以前」对比表与「现在」深色横幅 + Bento 网格
  const compareHtml = synthesizeCardHtml(samples.compare, { index: 1, total: 7 })
  assert.ok(compareHtml.includes('cd-table'))
  assert.ok(compareHtml.includes('cd-dark-panel'))
  assert.ok(compareHtml.includes('cd-bento'))

  // ensureCardHtml 优先保留合法的自定义 html，并过滤危险脚本
  const custom = ensureCardHtml({
    ...samples.cover,
    html: '<div class="cd-header"><h1 onclick="alert(1)">自定义画布</h1><script>evil()</script></div>',
  })
  assert.ok(custom.includes('自定义画布'))
  assert.doesNotMatch(custom, /onclick|<script/i)

  // 插图构图与位置微调（往左拉露右侧人物 posX=85、缩放、平移、完整不裁切 contain）
  const framing = normalizeCardImageFraming({ fit: 'cover', posX: 85, posY: 40, zoom: 115, panX: -36, panY: 12 })
  assert.deepEqual(framing, { fit: 'cover', posX: 85, posY: 40, zoom: 115, panX: -36, panY: 12 })
  const styleStr = buildImageFramingStyle(framing)
  assert.ok(styleStr.includes('object-fit:cover'))
  assert.ok(styleStr.includes('object-position:85% 40%'))
  assert.ok(styleStr.includes('translate(-36px, 12px) scale(1.15)'))

  const coverWithFramedImg = synthesizeCardHtml({
    ...samples.cover,
    imageUrl: 'https://cdn.example.com/hero.png',
    imageFraming: framing,
  }, { index: 0, total: 6 })
  assert.ok(coverWithFramedImg.includes('data-img-pos-x="85"'))
  assert.ok(coverWithFramedImg.includes('object-position:85% 40%'))

  // normalizeXhs 保留卡片的 imageFraming、html 与 artDirection
  const normalized = normalizeXhs({
    title: '插图位置微调测试',
    body: '这是一段满一百字的小红书正文测试内容，用于验证卡片插图的左右构图焦点偏移、缩放与平移参数在保存时能够完整保留。'.repeat(2),
    tags: ['插图微调', '构图控制', '小红书'],
    artDirection: {
      genre: '编辑部杂志深度复盘',
      visualLanguage: '大衬线标题 + 开放式细线分割，拒绝方框套方框',
      rhythm: '封面 → 开放式步骤 → 金句 → 浅色尾页',
      endMood: 'light',
    },
    cards: [
      { ...samples.cover, imageUrl: 'https://cdn.example.com/hero.png', imageFraming: framing },
      samples.compare,
      samples.steps,
      samples.metrics,
      samples.end,
    ],
  }, { strictCardLength: false })
  assert.deepEqual(normalized.cards[0].imageFraming, framing)
  assert.deepEqual(normalized.artDirection, {
    genre: '编辑部杂志深度复盘',
    visualLanguage: '大衬线标题 + 开放式细线分割，拒绝方框套方框',
    rhythm: '封面 → 开放式步骤 → 金句 → 浅色尾页',
    endMood: 'light',
  })

  // 尾页画布不再强制套用暗黑 .is-dark-artboard，且兜底模板不含假仪表盘水词
  assert.equal(resolveArtboardClassName({ kind: 'end' }), 'xhs-artboard')
  const gridHtml = synthesizeCardHtml(samples.grid, { index: 2, total: 7 })
  assert.doesNotMatch(gridHtml, /高内聚模块设计|100% 就绪|ACTIVE/)

  // 9 套内置视觉 Design Kit 原语全部就绪且可准确匹配
  assert.equal(XHS_STYLE_KITS.length, 9)
  assert.equal(resolveXhsStyleKit('像《纽约客》特稿混搭早期苹果印刷广告')?.id, 'newyorker')
  assert.equal(resolveXhsStyleKit('瑞士海报网格 × 编辑部荧光笔批注')?.id, 'swiss')
  assert.equal(resolveXhsStyleKit('像《Monocle》或《知日》编辑部专题')?.id, 'monocle')
  assert.equal(resolveXhsStyleKit('工业工具说明书风')?.id, 'manual')
  assert.equal(resolveXhsStyleKit('手账备课本风')?.id, 'notebook')
  assert.equal(resolveXhsStyleKit('独立黑胶唱片封套 × 东京潮流 Zine 拼贴风格')?.id, 'vinyl')
  assert.equal(resolveXhsStyleKit('瑞士山岳海报')?.id, 'alpine')
  for (const cls of ['.alpine-landscape', '.ny-masthead', '.ny-dropcap', '.hl-mark', '.sw-anchor', '.mo-giant-num', '.ind-io-bar', '.nb-paper', '.vn-wm', '.vn-sticker', '.vn-ribbon', '.vn-polaroid']) {
    assert.ok(XHS_ARTBOARD_CSS.includes(cls), `XHS_ARTBOARD_CSS 应内置原语类 ${cls}`)
  }
})

test('alpine 专用兜底合成器保留全部 8 种卡型（p1-* 至 p8-*）且完全随主题变量联动', () => {
  const expectedPrefix = {
    cover: 'p1-scene',
    list: 'p2-head',
    steps: 'p3-head',
    metrics: 'p4-wrap',
    quote: 'p5-wrap',
    grid: 'p6-wrap',
    end: 'p7-wrap',
    compare: 'p8-cmp',
  }
  const designPrompt = '瑞士山岳海报，复古山岳铁路风格'
  for (const [kind, cls] of Object.entries(expectedPrefix)) {
    const html = synthesizeCardHtml({
      kind,
      badge: `第 1 站`,
      heading: `${kind} 标题`,
      accent: '20 → 14 秒',
      lines: ['第一项：说明内容一', '第二项：说明内容二', '第三项：说明内容三'],
      callout: '结论收束',
      tags: ['实测', '复盘'],
    }, { index: 0, total: 8, designPrompt })
    assert.ok(html.includes('ap-layout'), `${kind} 兜底应保留 ap-layout`)
    assert.ok(html.includes(cls), `${kind} 兜底应保留专属类名 ${cls}`)
    assert.doesNotMatch(html, /rgba\(13,\s*38,\s*80|rgba\(244,\s*238,\s*223/, `${kind} 兜底不应残留硬编码色值`)
  }

  // compare 页头应横向左右排布，alpine 变量应绑定 --xhs-* 且不同主题计算色不同
  assert.match(XHS_ARTBOARD_CSS, /\.p8-head\s*\{[^}]*flex-direction:\s*row/)
  assert.match(XHS_ARTBOARD_CSS, /--alpine-sky:\s*var\(--xhs-bg\)/)
  assert.match(XHS_ARTBOARD_CSS, /--alpine-blue:\s*var\(--xhs-dark\)/)
  assert.match(XHS_ARTBOARD_CSS, /--alpine-rail:\s*var\(--xhs-accent\)/)

  const techVars = resolveXhsThemeVars({ deckStyle: 'tech', tweaks: { preset: 'tech' } })
  const editorialVars = resolveXhsThemeVars({ deckStyle: 'editorial', tweaks: { preset: 'editorial' } })
  const boldVars = resolveXhsThemeVars({ deckStyle: 'bold', tweaks: { preset: 'bold' } })
  assert.notEqual(techVars['--xhs-accent'], boldVars['--xhs-accent'])
  assert.notEqual(editorialVars['--xhs-bg'], techVars['--xhs-bg'])
})

test('全部内置风格兜底合成均保留对应风格原语、区分不同卡型并支持 artDirection 与图片裁切保留', () => {
  const cases = [
    { prompt: '手账备课本风：笔记线条质感、圈画重点批注', marker: 'nb-paper' },
    { prompt: '独立黑胶唱片封套 × 东京潮流 Zine 拼贴风格', marker: 'vn-sticker' },
    { prompt: '像《纽约客》特稿混搭早期苹果印刷广告', marker: 'ny-masthead' },
    { prompt: '像《Monocle》或《知日》编辑部专题', marker: 'mo-issue-bar' },
    { prompt: '瑞士海报网格 × 编辑部荧光笔批注', marker: 'sw-heavy-rule' },
    { prompt: '工业工具说明书风：巨型步骤编号', marker: 'ind-tag' },
  ]
  const kinds = ['cover', 'steps', 'list', 'grid', 'compare', 'metrics', 'quote', 'end']
  for (const { prompt, marker } of cases) {
    const byKind = {}
    for (const kind of kinds) {
      const html = synthesizeCardHtml({
        kind,
        badge: '实测 01',
        heading: '测试标题',
        accent: '20 → 14 秒',
        lines: ['第一项：说明一', '第二项：说明二', '第三项：说明三'],
        callout: '底部结语',
        tags: ['实测'],
      }, { index: 1, total: 8, designPrompt: prompt })
      assert.ok(html.includes(marker), `${prompt} (${kind}) 兜底应包含 ${marker}`)
      assert.doesNotMatch(html, /CORE WORKFLOW/, `${prompt} (${kind}) 不应退回通用打底模板`)
      byKind[kind] = html
    }
    // 确保不同卡型在重排时保留独立版式结构，不会全部压成同一种列表
    assert.notEqual(byKind.compare, byKind.list, `${prompt} compare 与 list 应有独立版式`)
    assert.notEqual(byKind.metrics, byKind.list, `${prompt} metrics 与 list 应有独立版式`)
    assert.notEqual(byKind.quote, byKind.list, `${prompt} quote 与 list 应有独立版式`)
    assert.notEqual(byKind.grid, byKind.list, `${prompt} grid 与 list 应有独立版式`)
  }

  // 自由发挥（designPrompt 为空）但 artDirection 命中内置风格时，同样走风格化兜底并保留图片裁切参数
  const fromArtDir = synthesizeCardHtml({
    kind: 'list',
    heading: '自由发挥手账',
    lines: ['要点一：内容'],
    imageUrl: 'https://example.com/shot.png',
    imageFraming: { fit: 'cover', posX: 30, posY: 70, zoom: 135, panX: 12, panY: -8 },
  }, {
    index: 1,
    total: 6,
    designPrompt: '',
    artDirection: { genre: '红笔手账备课本', visualLanguage: '横线笔记线条与微倾便签' },
  })
  assert.ok(fromArtDir.includes('nb-paper'))
  assert.ok(fromArtDir.includes('data-img-zoom="135"'))
})
