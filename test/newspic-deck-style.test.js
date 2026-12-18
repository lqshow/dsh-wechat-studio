// 独立贴图的整套风格：版本 payload、策划视觉方向、单页提示词与画布兜底都要带上风格配色，
// 不能退回 tech + 工作区紫色（青绿山水被染成紫灰网格的问题）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildNewspicCardPrompt, newspicDeckStyle } from '../src/derive.js'
import { createDefaultPageRenderer } from '../src/newspic-jobs.js'
import { applyOutlineRevision, buildOutlinePrompt, validateAndNormalizeOutline } from '../src/newspic-plan.js'
import { buildXhsRenderOptions } from '../client/xhs-card-html.js'
import { resolveXhsDesignPromptOption } from '../src/xhs-style-kits.js'

const pages = [
  { id: 'p1', kind: 'cover', heading: '番茄钟', body: '25 分钟专注', layoutArchetype: 'scroll-hero', designIntent: '整幅山水长卷开篇' },
  { id: 'p2', kind: 'list', heading: '三步', body: '定时\n专注\n休息', layoutArchetype: 'numbered-rows' },
  { id: 'p3', kind: 'end', heading: '收藏', body: '试试看' },
]
const outlineOf = extra => ({ title: '番茄钟', pages, kit: null, templateSnapshot: null, ...extra })

test('newspicDeckStyle：内置风格带风格包默认配色和推荐 deckStyle', () => {
  const shanshui = newspicDeckStyle(outlineOf({ kit: 'shanshui' }))
  assert.equal(shanshui.mode, 'kit')
  assert.equal(shanshui.kitId, 'shanshui')
  assert.equal(shanshui.styleId, 'shanshui')
  assert.equal(shanshui.deckStyle, 'editorial')
  assert.equal(shanshui.tweaks.preset, 'emerald')
  assert.notEqual(shanshui.tweaks.decor, 'silk-dots')
  assert.match(shanshui.designPrompt, /青绿/)

  const vinyl = newspicDeckStyle(outlineOf({ kit: 'vinyl' }))
  assert.equal(vinyl.deckStyle, 'bold')
  assert.equal(vinyl.tweaks.preset, 'bold')
  assert.equal(vinyl.tweaks.decor, 'none')

  assert.equal(newspicDeckStyle(outlineOf({ kit: 'alpine' })).deckStyle, 'bold')
  const monocle = newspicDeckStyle(outlineOf({ kit: 'monocle' }))
  assert.equal(monocle.deckStyle, 'editorial')
  assert.equal(monocle.tweaks.preset, 'editorial')
  assert.equal(newspicDeckStyle(outlineOf({ kit: 'manual' })).deckStyle, 'tech')
})

test('newspicDeckStyle：内置风格的默认配色压过策划给的配色，视觉方向原样带上', () => {
  const art = { genre: '东方山水', endMood: 'light' }
  const style = newspicDeckStyle(outlineOf({ kit: 'shanshui', deckStyle: 'tech', tweaks: { preset: 'rose' }, artDirection: art }))
  assert.equal(style.tweaks.preset, 'emerald')
  assert.equal(style.deckStyle, 'editorial')
  assert.deepEqual(style.artDirection, art)
})

test('newspicDeckStyle：智能匹配用策划产出的 deckStyle / 配色 / 视觉方向，缺省不退回 tech', () => {
  const planned = newspicDeckStyle(outlineOf({ deckStyle: 'bold', tweaks: { preset: 'rose' }, artDirection: { genre: '潮流' } }))
  assert.equal(planned.mode, 'auto')
  assert.equal(planned.kitId, null)
  assert.equal(planned.deckStyle, 'bold')
  assert.equal(planned.tweaks.preset, 'rose')
  assert.equal(planned.artDirection.genre, '潮流')

  const legacy = newspicDeckStyle(outlineOf())
  assert.equal(legacy.deckStyle, 'editorial')
  assert.equal(legacy.designPrompt, '')
})

test('newspicDeckStyle：个人模板以模板的 deckStyle、配色与共享样式为准', () => {
  const templateSnapshot = { id: 'xpt_1', name: '青禾', spec: { deckStyle: 'bold', tweaks: { preset: 'ink' }, sharedCss: '.tpl-a{color:red}' } }
  const style = newspicDeckStyle(outlineOf({ templateSnapshot, deckStyle: 'tech', tweaks: { preset: 'rose' } }))
  assert.equal(style.mode, 'personal')
  assert.equal(style.kitId, null)
  assert.equal(style.deckStyle, 'bold')
  assert.equal(style.tweaks.preset, 'ink')
  assert.match(style.customCss, /tpl-a/)
})

test('画布兜底：旧的内置风格版本没存配色，也按风格包补回，不染成工作区紫色', () => {
  const dp = resolveXhsDesignPromptOption('shanshui').designPrompt
  const opts = buildXhsRenderOptions({ mode: 'kit', designPrompt: dp })
  assert.equal(opts.tweaks.preset, 'emerald')
  assert.equal(opts.deckStyle, 'editorial')
  const saved = buildXhsRenderOptions({ mode: 'kit', designPrompt: dp, deckStyle: 'bold', tweaks: { preset: 'rose' } })
  assert.equal(saved.tweaks.preset, 'rose', '已存的配色不被覆盖')
  assert.equal(saved.deckStyle, 'bold')
  assert.equal(buildXhsRenderOptions({}).deckStyle, 'tech', '没有风格信息时保持原有默认')
})

test('策划提示词：内置风格告知风格基调；智能匹配要求按题材定视觉方向；都要每页 layoutArchetype', () => {
  const kitPrompt = buildOutlinePrompt({ work: { input: { kit: 'shanshui', style: 'shanshui' } }, channels: {} })
  assert.match(kitPrompt.system, /青绿山水/)
  assert.match(kitPrompt.system, /artDirection/)
  assert.match(kitPrompt.system, /layoutArchetype/)
  const autoPrompt = buildOutlinePrompt({ work: { input: { style: 'auto' } }, channels: {} })
  assert.match(autoPrompt.system, /deckStyle/)
  assert.match(autoPrompt.system, /tweaks/)
  assert.match(autoPrompt.system, /按.*题材/)
})

test('大纲清洗：保留并白名单校验 deckStyle / tweaks / artDirection / layoutArchetype，兼容旧大纲', () => {
  const clean = validateAndNormalizeOutline({
    title: 'x',
    deckStyle: 'editorial',
    tweaks: { preset: 'emerald', accent: 'red;}', evil: 1 },
    artDirection: { genre: '山水', visualLanguage: '留白', continuity: '宋体', rhythm: '起承转合', endMood: 'light', extra: 'x' },
    pages: [{ id: 'p1', kind: 'cover', heading: 'a', layoutArchetype: 'scroll-hero' }],
  })
  assert.equal(clean.deckStyle, 'editorial')
  assert.deepEqual(clean.tweaks, { preset: 'emerald' })
  assert.deepEqual(clean.artDirection, { genre: '山水', visualLanguage: '留白', continuity: '宋体', rhythm: '起承转合', endMood: 'light' })
  assert.equal(clean.pages[0].layoutArchetype, 'scroll-hero')

  const bad = validateAndNormalizeOutline({ title: 'x', deckStyle: 'neon', tweaks: 'x', artDirection: 3, pages: [{ id: 'p1', heading: 'a', layoutArchetype: 42 }] })
  assert.equal(bad.deckStyle, null)
  assert.equal(bad.tweaks, null)
  assert.equal(bad.artDirection, null)
  assert.equal(bad.pages[0].layoutArchetype, '')

  const legacy = validateAndNormalizeOutline({ title: 'x', pages: [{ id: 'p1', heading: 'a' }] })
  assert.equal(legacy.deckStyle, null)
})

test('改大纲：策划产出的视觉方向保留，客户端改不掉', () => {
  const current = validateAndNormalizeOutline({ title: 'x', deckStyle: 'bold', tweaks: { preset: 'rose' }, artDirection: { genre: '潮流' }, pages: [{ id: 'p1', heading: 'a' }] })
  const { outline } = applyOutlineRevision({ currentOutline: current, nextOutline: { ...current, deckStyle: 'tech', tweaks: null, artDirection: null, pages: [{ id: 'p1', heading: 'b' }] } })
  assert.equal(outline.deckStyle, 'bold')
  assert.equal(outline.tweaks.preset, 'rose')
  assert.equal(outline.artDirection.genre, '潮流')
  assert.equal(outline.pages[0].heading, 'b')
})

test('单页提示词：青绿山水 / 山岳海报 / 黑胶带上风格原语、视觉方向、要点行与页型', async () => {
  const art = { genre: '东方山水', continuity: '松烟宋体', endMood: 'light' }
  const shanshui = await buildNewspicCardPrompt({ work: { input: { prompt: '番茄工作法' } }, outline: outlineOf({ kit: 'shanshui', artDirection: art }), index: 1 })
  assert.match(shanshui.system, /青绿山水/)
  const user = JSON.parse(shanshui.user)
  assert.deepEqual(user.artDirection, art)
  assert.deepEqual(user.targetCard.lines, ['定时', '专注', '休息'])
  assert.equal(user.siblingCards[0].layoutArchetype, 'scroll-hero')
  assert.equal(user.siblingCards[2].layoutArchetype, 'end')

  const alpine = await buildNewspicCardPrompt({ work: { input: {} }, outline: outlineOf({ kit: 'alpine' }), index: 0 })
  assert.ok(JSON.parse(alpine.user).alpineReference, '山岳海报要带参考结构')
  const vinyl = await buildNewspicCardPrompt({ work: { input: {} }, outline: outlineOf({ kit: 'vinyl' }), index: 0 })
  assert.match(vinyl.system, /vn-sleeve/)
})

const HASH = 'a'.repeat(64)
const workWithOriginal = { input: { prompt: 'x', refs: [{ id: 'r1', hash: HASH, roles: ['original'], originalName: '截图' }] } }
const outlineWithOriginal = outlineOf({ pages: [{ ...pages[0], assetIds: ['r1'] }, pages[1], pages[2]] })

test('单页提示词：这一页绑了原图时告诉模型要留图位', async () => {
  const prompt = await buildNewspicCardPrompt({ work: workWithOriginal, outline: outlineWithOriginal, index: 0 })
  assert.match(prompt.system, /ws-original-slot/)
  const plain = await buildNewspicCardPrompt({ work: workWithOriginal, outline: outlineWithOriginal, index: 1 })
  assert.doesNotMatch(plain.system, /ws-original-slot/)
})

test('出图：原图放进模型留的图位；没留图位才追加到末尾', async () => {
  const render = html => createDefaultPageRenderer({ callModelFn: async () => `<xhs-card page="1" kind="cover">${html}</xhs-card>` })
  const slotted = await render('<div class="a"><h1>番茄钟</h1><figure class="ws-original-slot"></figure><p>尾</p></div>')({ work: workWithOriginal, outline: outlineWithOriginal, page: outlineWithOriginal.pages[0], index: 0 })
  assert.match(slotted.html, /<h1>番茄钟<\/h1><figure class="ws-trusted-original">.*<\/figure><p>尾<\/p>/)
  assert.doesNotMatch(slotted.html, /ws-original-slot/)
  const fallback = await render('<div class="a"><h1>番茄钟</h1></div>')({ work: workWithOriginal, outline: outlineWithOriginal, page: outlineWithOriginal.pages[0], index: 0 })
  assert.match(fallback.html, /<h1>番茄钟<\/h1><figure class="ws-trusted-original">/)
})

test('Task 17b: 个人模板策划通道独立于用户诉求，带构图角色与节奏且允许模板构图相邻沿用；无模板时提示词不变', async () => {
  const { readFile } = await import('node:fs/promises')
  const { compilePersonalTemplateSnapshot } = await import('../src/xhs-template-compile.js')
  const fixture = JSON.parse(await readFile(new URL('./fixtures/xhs-personal-template.json', import.meta.url), 'utf8'))
  const snapshot = compilePersonalTemplateSnapshot({ ...fixture, revision: 1, extraction: { status: 'basic', eligiblePages: 5, totalPages: 6 } })
  const work = { input: { templateId: snapshot.id, prompt: '整理读书笔记' } }
  const channels = { userRequest: '整理读书笔记' }

  const withTpl = buildOutlinePrompt({ work, channels, templateSnapshot: snapshot })
  const user = JSON.parse(withTpl.user)
  assert.equal(user.userRequest, '整理读书笔记')
  assert.ok(user.personalTemplate, '模板通道应作为独立字段')
  assert.ok(user.personalTemplate.layouts.length >= 1)
  assert.ok(user.personalTemplate.layouts.every(l => l.role && l.pattern))
  assert.equal(user.personalTemplate.sharedCss, undefined)
  assert.equal(user.personalTemplate.tweaks, undefined)
  if (fixture.spec.rhythm) assert.equal(user.personalTemplate.rhythm, fixture.spec.rhythm)
  assert.match(withTpl.system, /personalTemplate/)
  assert.doesNotMatch(withTpl.system, /相邻页不重复/)

  const noTpl = buildOutlinePrompt({ work: { input: { style: 'auto' } }, channels })
  assert.equal(JSON.parse(noTpl.user).personalTemplate, undefined)
  assert.match(noTpl.system, /相邻页不重复/)
})

test('Task 17b 衔接: 贴图有原图页向 templatePageGuide 传递 hasImage，且长 pattern 在大纲与相邻沿用校验中不截断', async () => {
  const { readFile } = await import('node:fs/promises')
  const { isIntentionalTemplateRepeat } = await import('../src/derive-shared.js')
  const { canonicalizePage } = await import('../src/newspic-plan.js')
  const { compilePersonalTemplateSnapshot } = await import('../src/xhs-template-compile.js')
  const fixture = JSON.parse(await readFile(new URL('./fixtures/xhs-personal-template.json', import.meta.url), 'utf8'))
  const longPattern = 'interior-header-badge-title-body-body-image-action-footer-meta'
  assert.ok(longPattern.length > 48 && longPattern.length <= 80)

  const snapshot = compilePersonalTemplateSnapshot({
    ...fixture,
    revision: 1,
    extraction: { status: 'basic', eligiblePages: 5, totalPages: 6 },
    spec: {
      ...fixture.spec,
      layouts: [
        {
          role: 'interior',
          pattern: longPattern,
          requiresImage: true,
          regions: [
            { slot: 'title', box: [0.06, 0.1, 0.88, 0.18] },
            { slot: 'image', box: [0.06, 0.32, 0.88, 0.36] },
            { slot: 'body', box: [0.06, 0.72, 0.88, 0.18] },
          ],
        },
      ],
      exemplars: [
        {
          role: 'interior',
          kind: 'list',
          pattern: longPattern,
          requiresImage: true,
          skeletonHtml: '<main class="cd-main"><h1>{{heading}}</h1><div class="cd-slot" data-xhs-slot="image"></div><p>{{item}}</p></main>',
        },
      ],
    },
  })

  const p2 = canonicalizePage({ id: 'p2', kind: 'list', heading: '有图页', body: '内容', assetIds: ['r1'], layoutArchetype: longPattern }, 1)
  const p3 = canonicalizePage({ id: 'p3', kind: 'list', heading: '无图页', body: '内容', assetIds: [], layoutArchetype: longPattern }, 2)
  assert.equal(p2.layoutArchetype, longPattern)
  assert.equal(isIntentionalTemplateRepeat({ card: p3, prevCard: p2, templateSnapshot: snapshot }), true)

  const outline = outlineOf({
    templateId: snapshot.id,
    templateRevision: snapshot.revision,
    templateSnapshot: snapshot,
    pages: [pages[0], p2, p3],
  })
  const withImgPrompt = await buildNewspicCardPrompt({ work: workWithOriginal, outline, index: 1 })
  const withImgGuide = JSON.parse(withImgPrompt.user).templatePageGuide
  assert.equal(withImgGuide.hasImage, true)
  assert.equal(withImgGuide.layouts.length, 1)
  assert.equal(withImgGuide.exemplars.length, 1)

  const noImgPrompt = await buildNewspicCardPrompt({ work: workWithOriginal, outline, index: 2 })
  const noImgGuide = JSON.parse(noImgPrompt.user).templatePageGuide
  assert.equal(noImgGuide.hasImage, false)
  assert.equal(noImgGuide.layouts.length, 0)
})

test('Task 17a 来源定位: 支持同作品有效版本、跨作品跳回与从贴图作品跳回旧文章，并屏蔽已删版本', async () => {
  const { hasPersonalTemplateSource, locatePersonalTemplateSource } = await import('../client/newspic-template-model.js')
  const works = [
    { id: 'nw_a', rev: 3, runSummaries: [{ id: 'run_1' }, { id: 'run_2' }] },
    { id: 'nw_b', rev: 1, runSummaries: [{ id: 'run_b1' }] },
  ]
  const articles = [{ id: 'art_1' }, { id: 'art_migrated', xhsWorkId: 'nw_a' }]

  // 同作品：已删版本不展示「查看来源」，存在版本展示
  assert.equal(hasPersonalTemplateSource({ workId: 'nw_a', runId: 'run_deleted' }, {
    isStandaloneWork: true,
    currentId: 'nw_a',
    currentRuns: [{ id: 'run_1' }, { id: 'run_2' }],
    newspicWorks: works,
  }), false)
  assert.equal(hasPersonalTemplateSource({ workId: 'nw_a', runId: 'run_2' }, {
    isStandaloneWork: true,
    currentId: 'nw_a',
    currentRuns: [{ id: 'run_1' }, { id: 'run_2' }],
    newspicWorks: works,
  }), true)

  // 跨作品（在 nw_b 中定位 nw_a 的 run_2）：可定位并切到目标版本
  assert.equal(hasPersonalTemplateSource({ workId: 'nw_a', runId: 'run_2' }, {
    isStandaloneWork: true,
    currentId: 'nw_b',
    currentRuns: [{ id: 'run_b1' }],
    newspicWorks: works,
  }), true)
  const calls = []
  await locatePersonalTemplateSource({ source: { workId: 'nw_a', runId: 'run_2' } }, {
    isStandaloneWork: true,
    currentId: 'nw_b',
    setStudioState: patch => calls.push(['state', patch]),
    openWork: async id => {
      calls.push(['openWork', id])
      return { work: { id, rev: 4, activeRunId: 'run_1' } }
    },
    selectWorkRun: async args => calls.push(['selectWorkRun', args]),
  })
  assert.deepEqual(calls, [
    ['state', { module: 'newspic' }],
    ['openWork', 'nw_a'],
    ['selectWorkRun', { workId: 'nw_a', expectedRev: 4, runId: 'run_2' }],
  ])

  // 在贴图画布中定位未迁移旧文章来源：切回稿面贴图视图并选中对应版本
  const articleCalls = []
  let currentArticle = null
  await locatePersonalTemplateSource({ source: { articleId: 'art_1', runId: 'xr_old' } }, {
    isStandaloneWork: true,
    currentId: 'nw_b',
    allArticles: articles,
    getCurrentArticle: () => currentArticle,
    selectArticle: async ({ id }) => {
      articleCalls.push(['selectArticle', id])
      currentArticle = articles.find(a => a.id === id) || null
      return true
    },
    setStudioState: patch => articleCalls.push(['state', patch]),
    selectArticleXhsRun: async args => articleCalls.push(['selectArticleXhsRun', args]),
  })
  assert.deepEqual(articleCalls, [
    ['selectArticle', 'art_1'],
    ['state', { module: 'paper', paperHome: false, view: 'newspic', editing: null }],
    ['selectArticleXhsRun', { id: 'art_1', runId: 'xr_old' }],
  ])
})
