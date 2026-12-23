import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { loadSkill, SKILL_NAMES, skillSources } from '../src/ai.js'
import { createArticle } from '../src/article.js'
import { checkLockedFactIntegrity } from '../src/content-rules.js'
import {
  extractArticleImageCandidates,
  generateVideoDirectorDraft,
  materializeDirectorWork,
  parseAndValidateDirectorOutput,
  prepareVideoDirectorPrompt,
} from '../src/video-director.js'
import {
  allocateDurationBudget,
  NARRATIVE_TEMPLATES,
  PHASE1A_BLOCK_TEMPLATES,
} from '../src/video-narrative.js'
import { DEFAULT_SCENE_LOCKS } from '../src/video-work-model.js'
import { VideoWorkStore } from '../src/video-work-store.js'

// 最小合法 1x1 PNG 字节（用于素材固化与删除源文件测试）
const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const SAMPLE_PNG_BYTES = Buffer.from(SAMPLE_PNG_BASE64, 'base64')
const SAMPLE_PNG_SHA256 = createHash('sha256').update(SAMPLE_PNG_BYTES).digest('hex')

test('NARRATIVE_TEMPLATES & allocateDurationBudget: 3 templates and 60s experiment-review budget', () => {
  assert.deepEqual(
    Object.keys(NARRATIVE_TEMPLATES).sort(),
    ['experiment-review', 'opinion-punch', 'tutorial-walkthrough'],
  )

  for (const [id, tpl] of Object.entries(NARRATIVE_TEMPLATES)) {
    assert.equal(tpl.id, id)
    assert.ok(Array.isArray(tpl.beats) && tpl.beats.length >= 4)
    const ratioSum = tpl.beats.reduce((sum, beat) => sum + beat.durationRatio, 0)
    assert.ok(Math.abs(ratioSum - 1) < 1e-6, `${id} ratioSum should be 1, got ${ratioSum}`)
    for (const beat of tpl.beats) {
      assert.ok(Array.isArray(beat.suggestedTemplates) && beat.suggestedTemplates.length > 0)
      for (const blockId of beat.suggestedTemplates) {
        assert.ok(
          PHASE1A_BLOCK_TEMPLATES.includes(blockId),
          `${id}.${beat.role} suggestedTemplate "${blockId}" must be in Phase 1A blocks`,
        )
      }
    }
  }

  const budget = allocateDurationBudget('experiment-review', 60)
  assert.equal(budget.templateId, 'experiment-review')
  assert.equal(budget.beats.length, NARRATIVE_TEMPLATES['experiment-review'].beats.length)

  const durationSum = budget.beats.reduce((sum, beat) => sum + beat.durationSec, 0)
  const charSum = budget.beats.reduce((sum, beat) => sum + beat.charBudget, 0)

  assert.ok(Math.abs(durationSum - 60) <= 0.5, `durationSum=${durationSum} expected 60 ± 0.5`)
  assert.ok(charSum >= 240 && charSum <= 275, `charSum=${charSum} expected in [240, 275]`)

  // 校验其他两个模板与异常输入
  const opinion = allocateDurationBudget('opinion-punch', 45)
  assert.ok(Math.abs(opinion.beats.reduce((s, b) => s + b.durationSec, 0) - 45) <= 0.5)
  const tutorial = allocateDurationBudget('tutorial-walkthrough', 90)
  assert.ok(Math.abs(tutorial.beats.reduce((s, b) => s + b.durationSec, 0) - 90) <= 0.5)

  assert.throws(() => allocateDurationBudget('unknown-template', 60), /叙事模板|template/i)
  assert.throws(() => allocateDurationBudget('experiment-review', 0), /时长|duration/i)
})

test('repurpose-video skill is registered in SKILL_NAMES and loadable via loadSkill/skillSources', async () => {
  assert.ok(SKILL_NAMES.includes('repurpose-video'))
  const content = await loadSkill('repurpose-video')
  assert.ok(content.length > 100)
  assert.match(content, /hook-hero/)
  assert.match(content, /media-focus/)
  assert.match(content, /compare-split/)
  assert.match(content, /quote-outro/)
  const sources = await skillSources()
  assert.ok(sources.some(item => item.name === 'repurpose-video' && item.source === 'bundled'))
})

test('prepareVideoDirectorPrompt injects writing style, sponsored rules, block IDs, and real image candidate IDs', () => {
  const article = createArticle({
    id: 'art_demo_01',
    markdown: [
      '# 实测新工具 10 次后的真实结论',
      '',
      '我在个人 M4 Mac 上用默认参数实测了 10 次，其中 7 次成功，3 次在长上下文里卡住。',
      '',
      '![实测成功率截图](./shots/result.png)',
      '',
      '比起盲目吹捧，先把适用边界讲清楚更有用。',
    ].join('\n'),
  })

  const images = extractArticleImageCandidates({
    article,
    baseDir: '/tmp/fake-article-dir',
  })
  assert.equal(images.length, 1)
  assert.equal(images[0].id, 'img_01')
  assert.equal(images[0].alt, '实测成功率截图')
  assert.equal(images[0].sourceType, 'local-file')
  assert.equal(images[0].absPath, '/tmp/fake-article-dir/shots/result.png')

  const writingStyle = {
    active: true,
    profile: {
      name: '直爽工程实测风',
      summary: '像跟同事复盘踩坑，短句直接给结论',
      voice: ['口语直白、不端着', '先讲真实翻车点再讲亮点'],
      rhythm: ['开头 3 秒直抛实测数字'],
      phrases: ['说白了', '实测下来'],
      taboos: ['赋能', '闭环', '降维打击'],
      excerpts: ['说白了，这东西好不好用，跑十遍就知道了。'],
    },
  }

  const sponsoredBrief = {
    partner: '极光云算力',
    sellingPoints: '按秒计费，冷启动 3 秒',
    mustInclude: ['极光云算力', '新用户首月 5 折'],
    taboo: ['全网最低价', '永久免费'],
  }

  const prompt = prepareVideoDirectorPrompt({
    article,
    images,
    writingStyle,
    sponsoredBrief,
    narrativeTemplateId: 'experiment-review',
    targetDurationSec: 60,
    aspectRatio: '3:4',
    angleHint: '突出 10 次实测里的 3 次翻车条件',
  })

  assert.ok(typeof prompt.system === 'string' && prompt.system.length > 0)
  assert.ok(typeof prompt.user === 'string' && prompt.user.length > 0)
  assert.ok(prompt.extractedBlocks.length >= 2)
  assert.equal(prompt.availableImages.length, 1)

  const combined = `${prompt.system}\n${prompt.user}`
  // 个人写作风格注入
  assert.ok(combined.includes('直爽工程实测风'))
  assert.ok(combined.includes('说白了'))
  assert.ok(combined.includes('降维打击'))
  // 商单必带与禁忌红线注入
  assert.ok(combined.includes('极光云算力'))
  assert.ok(combined.includes('新用户首月 5 折'))
  assert.ok(combined.includes('全网最低价'))
  assert.ok(combined.includes('永久免费'))
  // 原文 block IDs 注入
  for (const block of prompt.extractedBlocks) {
    assert.ok(prompt.user.includes(block.id), `user prompt missing block id ${block.id}`)
  }
  // 真实图片候选 ID 注入
  assert.ok(prompt.user.includes('img_01'))
  assert.ok(prompt.user.includes('实测成功率截图'))
  assert.ok(combined.includes('突出 10 次实测里的 3 次翻车条件'))
})

test('parseAndValidateDirectorOutput resolves sourceBlockHash/sourceQuote, strips hallucinated assets, clamps unknown templates, and locks numeric facts', () => {
  const block1Text = '我在个人环境默认参数下实测了 10 次，其中 7 次成功，3 次超时。'
  const block2Text = '这套工具的界面交互比上一代顺手不少，学习成本不高。'
  const blocks = [
    { id: 'b_01', text: block1Text },
    { id: 'b_02', text: block2Text },
  ]
  const images = [
    { id: 'img_01', alt: '实测统计图', sourceType: 'local-file', sourceOrigin: './stats.png', absPath: '/tmp/stats.png' },
  ]

  const rawModelOutput = [
    '```json',
    JSON.stringify({
      brief: {
        audience: '想尝试 AI 编程工具的开发者',
        objective: '看清真实能力边界',
        angle: '实测 10 次的真实翻车记录',
        narrativeTemplateId: 'experiment-review',
        targetDurationSec: 60,
        mustKeepFacts: ['fact_01', 'fact_ghost'],
        mustUseAssets: ['img_01', 'img_99'],
        forbiddenClaims: ['不要泛化为行业 70% 成功率'],
        cta: '评论区聊聊你的实测体验',
      },
      facts: [
        {
          id: 'fact_01',
          claim: '作者本次实测 10 次，其中 7 次成功',
          scopeCondition: '个人环境默认参数 10 次样本',
          sourceBlockId: 'b_01',
          sourceQuote: '实测了 10 次，其中 7 次成功',
          assetIds: ['img_01', 'img_fake_88'],
          locked: false,
        },
        {
          id: 'fact_02',
          claim: '界面交互比上一代更顺手',
          scopeCondition: '作者主观上手体验',
          sourceBlockId: 'b_02',
          sourceQuote: '这是一段模型编造的原话，原文根本没有',
          assetIds: ['img_nonexistent'],
          locked: false,
        },
      ],
      scenes: [
        {
          id: 's01',
          templateId: 'hook-hero',
          role: 'hook',
          factIds: ['fact_01', 'fact_ghost'],
          headline: '我实测 10 次，成功 7 次',
          props: { kicker: '实测复盘', mediaRef: 'img_hallucinated' },
          lines: [
            { id: 'l1', text: '我这次实测了 10 次，其中 7 次成功', ttsText: null, pauseBeforeSec: 0 },
          ],
        },
        {
          id: 's02',
          templateId: 'metric-bars',
          role: 'evidence',
          factIds: ['fact_01'],
          headline: '实测 10 次里 7 次成功细节',
          props: { mediaRef: 'img_01', caption: '个人环境默认参数实测' },
          lines: [
            { id: 'l2', text: '在默认参数下跑了 10 次，7 次顺利出结果', ttsText: null, pauseBeforeSec: 0.2 },
          ],
        },
        {
          id: 's03',
          templateId: 'hologram-3d-spin',
          role: 'conclusion',
          factIds: ['fact_02'],
          headline: '顺手但得看场景',
          props: { quote: '界面交互顺手，但先看清适用边界' },
          lines: [
            { id: 'l3', text: '界面确实顺手，但别把它当万能工具', ttsText: null, pauseBeforeSec: 0 },
          ],
        },
      ],
    }),
    '```',
  ].join('\n')

  const parsed = parseAndValidateDirectorOutput(rawModelOutput, {
    blocks,
    images,
    narrativeTemplateId: 'experiment-review',
    targetDurationSec: 60,
  })

  const expectedHash1 = createHash('sha256').update(block1Text, 'utf8').digest('hex')
  const expectedHash2 = createHash('sha256').update(block2Text, 'utf8').digest('hex')

  // Fact 1: 真实 block hash、保留原文子串 quote、剔除虚构 assetId、数字事实强制 locked=true
  const f1 = parsed.facts.find(f => f.id === 'fact_01')
  assert.ok(f1)
  assert.equal(f1.sourceBlockId, 'b_01')
  assert.equal(f1.sourceBlockHash, expectedHash1)
  assert.equal(f1.sourceQuote, '实测了 10 次，其中 7 次成功')
  assert.deepEqual(f1.assetIds, ['img_01'])
  assert.equal(f1.locked, true)

  // Fact 2: 编造的 sourceQuote 被回退为真实段落文本、无有效素材、非数字事实保持 locked=false
  const f2 = parsed.facts.find(f => f.id === 'fact_02')
  assert.ok(f2)
  assert.equal(f2.sourceBlockId, 'b_02')
  assert.equal(f2.sourceBlockHash, expectedHash2)
  assert.equal(f2.sourceQuote, block2Text)
  assert.deepEqual(f2.assetIds, [])
  assert.equal(f2.locked, false)

  // Brief 中无效的 fact / asset ID 被剔除
  assert.deepEqual(parsed.brief.mustKeepFacts, ['fact_01'])
  assert.deepEqual(parsed.brief.mustUseAssets, ['img_01'])

  // Scenes: 未知/Phase 2 模板被拒绝并收敛到 Phase 1A 4 类核心积木；幻觉 mediaRef 被清除；默认 locks 补齐
  for (const scene of parsed.scenes) {
    assert.ok(
      PHASE1A_BLOCK_TEMPLATES.includes(scene.templateId),
      `scene ${scene.id} templateId "${scene.templateId}" must be in Phase 1A blocks`,
    )
    assert.deepEqual(scene.locks, DEFAULT_SCENE_LOCKS)
  }
  assert.equal(parsed.scenes[0].props.mediaRef, undefined)
  assert.deepEqual(parsed.scenes[0].factIds, ['fact_01'])
  assert.equal(parsed.scenes[1].templateId, 'media-focus')
  assert.equal(parsed.scenes[1].props.mediaRef, 'img_01')
  assert.equal(parsed.scenes[2].templateId, 'quote-outro')

  // referencedImageIds 仅包含真实存在的被引用图片
  assert.deepEqual(parsed.referencedImageIds, ['img_01'])

  // warnings 审计记录了剔除的幻觉素材与被拒绝的模板 ID
  assert.ok(parsed.warnings.some(w => w.includes('img_fake_88')))
  assert.ok(parsed.warnings.some(w => w.includes('img_hallucinated')))
  assert.ok(parsed.warnings.some(w => w.includes('metric-bars')))
  assert.ok(parsed.warnings.some(w => w.includes('hologram-3d-spin')))

  // 与 Task 2 checkLockedFactIntegrity 兼容无缝通过
  const integrityIssues = checkLockedFactIntegrity(parsed.facts, parsed.scenes)
  assert.deepEqual(integrityIssues, [])
})

test('materializeDirectorWork copies referenced local PNG into video_works/<id>/assets/ and stays resolvable after source PNG deletion (Review Focus #3)', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'ws-director-store-'))
  const articleDir = await mkdtemp(join(tmpdir(), 'ws-director-article-'))
  try {
    const sourcePngPath = join(articleDir, 'bench-shot.png')
    await writeFile(sourcePngPath, SAMPLE_PNG_BYTES)

    const markdownText = [
      '# 实测本地缓存渲染耗时',
      '',
      '在我的笔记本上实测了 10 次，平均耗时从 12 秒降到了 4 秒。',
      '',
      '![实测耗时对比](./bench-shot.png)',
    ].join('\n')

    const article = createArticle({ id: 'art_local_png', markdown: markdownText })
    const images = extractArticleImageCandidates({
      article,
      markdownText,
      baseDir: articleDir,
    })
    assert.equal(images.length, 1)
    assert.equal(images[0].id, 'img_01')
    assert.equal(images[0].absPath, sourcePngPath)

    const rawDirectorJson = JSON.stringify({
      brief: {
        audience: '创作者',
        objective: '展示缓存加速实测',
        angle: '单镜缓存让重绘从 12 秒降到 4 秒',
        narrativeTemplateId: 'experiment-review',
        targetDurationSec: 45,
        mustKeepFacts: ['fact_01'],
        mustUseAssets: ['img_01'],
        forbiddenClaims: [],
        cta: '收藏备用',
      },
      facts: [
        {
          id: 'fact_01',
          claim: '本机实测 10 次，平均耗时从 12 秒降到 4 秒',
          scopeCondition: '作者个人笔记本 10 次样本',
          sourceBlockId: article.blocks[0].id,
          sourceQuote: '在我的笔记本上实测了 10 次，平均耗时从 12 秒降到了 4 秒。',
          assetIds: ['img_01'],
        },
      ],
      scenes: [
        {
          id: 's01',
          templateId: 'hook-hero',
          role: 'hook',
          factIds: ['fact_01'],
          headline: '本机实测 10 次：12 秒降到 4 秒',
          props: { kicker: '实测加速' },
          lines: [{ id: 'l1', text: '我在笔记本上实测 10 次，耗时从 12 秒降到 4 秒' }],
        },
        {
          id: 's02',
          templateId: 'media-focus',
          role: 'evidence',
          factIds: ['fact_01'],
          headline: '单镜缓存实测对比图',
          props: { mediaRef: 'img_01', caption: '实测耗时对比' },
          lines: [{ id: 'l2', text: '看这张实测图，10 次测试从 12 秒缩到 4 秒' }],
        },
      ],
    })

    const parsed = parseAndValidateDirectorOutput(rawDirectorJson, {
      blocks: article.blocks,
      images,
      narrativeTemplateId: 'experiment-review',
      targetDurationSec: 45,
    })

    const store = new VideoWorkStore(workspaceRoot)
    const work = await materializeDirectorWork({
      store,
      workInit: {
        title: article.title,
        sourceRef: { kind: 'article', id: article.id },
        aspectRatio: '3:4',
      },
      parsed,
      images,
    })

    // 校验 assetManifest.original[] 写入精确 SHA-256 与来源信息
    assert.equal(work.assetManifest.original.length, 1)
    const manifestEntry = work.assetManifest.original[0]
    assert.equal(manifestEntry.sha256, SAMPLE_PNG_SHA256)
    assert.equal(manifestEntry.bytes, SAMPLE_PNG_BYTES.byteLength)
    assert.match(manifestEntry.relPath, /^assets\/.+\.png$/)
    assert.equal(manifestEntry.sourceType, 'local-file')

    // 校验 facts[].assetIds 与 scenes[].props.mediaRef 均已改写为持久化素材 ID
    const persistedAssetId = manifestEntry.id
    assert.deepEqual(work.facts[0].assetIds, [persistedAssetId])
    assert.equal(work.scenes[1].props.mediaRef, persistedAssetId)
    assert.deepEqual(work.brief.mustUseAssets, [persistedAssetId])

    // 关键断言（Review Focus #3）：彻底删除原始 PNG 后，作品内固化素材依然可解析且字节完整！
    await rm(sourcePngPath, { force: true })

    const resolved = await store.resolveAssetPath(work.workId, work.scenes[1].props.mediaRef)
    assert.ok(resolved.absPath.startsWith(store.assetsDir(work.workId)))
    assert.equal(resolved.entry.sha256, SAMPLE_PNG_SHA256)
    const persistedBytes = await readFile(resolved.absPath)
    assert.deepEqual(persistedBytes, SAMPLE_PNG_BYTES)
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true })
    await rm(articleDir, { recursive: true, force: true })
  }
})

test('generateVideoDirectorDraft wires loadSkill, callModel, and parseAndValidateDirectorOutput cleanly', async () => {
  const article = createArticle({
    id: 'art_gen_01',
    markdown: '# 为什么别迷信跑分\n\n我这次自己测了 5 个真实工作流，只有 2 个提速明显。',
  })

  let capturedRequest = null
  const mockCallModel = async (_ctx, req) => {
    capturedRequest = req
    return JSON.stringify({
      brief: {
        audience: '理性 AI 工具用户',
        objective: '打破跑分滤镜',
        angle: '5 个真实工作流只有 2 个提速',
        narrativeTemplateId: 'opinion-punch',
        targetDurationSec: 45,
        mustKeepFacts: ['fact_01'],
        mustUseAssets: [],
        forbiddenClaims: [],
        cta: '你测过哪些真实提速场景？',
      },
      facts: [
        {
          id: 'fact_01',
          claim: '本次实测 5 个工作流，只有 2 个提速明显',
          scopeCondition: '作者个人 5 个工作流样本',
          sourceBlockId: article.blocks[0].id,
          sourceQuote: '我这次自己测了 5 个真实工作流，只有 2 个提速明显。',
          assetIds: [],
        },
      ],
      scenes: [
        {
          id: 's01',
          templateId: 'hook-hero',
          role: 'hook',
          factIds: ['fact_01'],
          headline: '5 个工作流只有 2 个真提速',
          props: { kicker: '反常识实测' },
          lines: [{ id: 'l1', text: '别只看跑分，我测了 5 个工作流，只有 2 个真提速' }],
        },
      ],
    })
  }

  const draft = await generateVideoDirectorDraft({}, {
    article,
    narrativeTemplateId: 'opinion-punch',
    targetDurationSec: 45,
    aspectRatio: '3:4',
    callModelImpl: mockCallModel,
  })

  assert.ok(capturedRequest)
  assert.equal(capturedRequest.task, 'derive-video')
  assert.match(capturedRequest.system, /反公关|冷开场|hook-hero/)
  assert.equal(draft.brief.narrativeTemplateId, 'opinion-punch')
  assert.equal(draft.facts.length, 1)
  assert.equal(draft.facts[0].locked, true)
  assert.equal(draft.scenes.length, 1)
  assert.equal(draft.scenes[0].templateId, 'hook-hero')
})

test('extractArticleImageCandidates & materializeDirectorWork support image-library UUIDs, data URLs, and reject missing files atomically', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'ws-director-lib-'))
  try {
    const libUuid = '12345678-1234-4123-8123-1234567890ab'
    const libDir = join(workspaceRoot, 'images')
    await import('node:fs/promises').then(fs => fs.mkdir(libDir, { recursive: true }))
    const libPngPath = join(libDir, `${libUuid}.png`)
    await writeFile(libPngPath, SAMPLE_PNG_BYTES)

    const dataUrl = `data:image/png;base64,${SAMPLE_PNG_BASE64}`
    const markdownText = [
      '# 暗房图与内联图测试',
      '',
      '这里展示暗房标注图和内联截图的效果，整体非常直观。',
      '',
      `![暗房标注图](/wechat-studio/library/image?id=${libUuid})`,
      '',
      `![内联截图](${dataUrl})`,
    ].join('\n')

    const images = extractArticleImageCandidates({
      markdownText,
      imageLibraryRoot: workspaceRoot,
    })
    assert.equal(images.length, 2)
    assert.equal(images[0].id, 'img_01')
    assert.equal(images[0].sourceType, 'image-library')
    assert.equal(images[0].absPath, libPngPath)
    assert.equal(images[1].id, 'img_02')
    assert.equal(images[1].sourceType, 'data-url')
    assert.equal(images[1].dataUrl, dataUrl)

    const parsed = parseAndValidateDirectorOutput(JSON.stringify({
      brief: {
        audience: '测试',
        objective: '验证图库与 dataUrl 固化',
        angle: '两类素材均自包含固化',
        narrativeTemplateId: 'tutorial-walkthrough',
        targetDurationSec: 45,
        mustKeepFacts: ['fact_01'],
        mustUseAssets: ['img_01', 'img_02'],
      },
      facts: [
        {
          id: 'fact_01',
          claim: '一般来讲这套流程一定很顺手，不含具体数值',
          scopeCondition: '主观体验',
          sourceBlockId: 'b_01',
          assetIds: ['img_01', 'img_02'],
          locked: false,
        },
      ],
      scenes: [
        {
          id: 's01',
          templateId: 'media-focus',
          role: 'setup',
          factIds: ['fact_01'],
          headline: '图库暗房图演示',
          props: { mediaRef: 'img_01' },
          lines: [{ id: 'l1', text: '先看这张暗房标注图' }],
        },
        {
          id: 's02',
          templateId: 'media-focus',
          role: 'steps',
          factIds: ['fact_01'],
          headline: '内联图演示',
          props: { mediaRef: 'img_02' },
          lines: [{ id: 'l2', text: '再看这张内联截图' }],
        },
      ],
    }), {
      blocks: [{ id: 'b_01', text: '这里展示暗房标注图和内联截图的效果，整体非常直观。' }],
      images,
      narrativeTemplateId: 'tutorial-walkthrough',
      targetDurationSec: 45,
    })

    // 惯用语「一般/一定」不应误判为数字事实
    assert.equal(parsed.facts[0].locked, false)

    const store = new VideoWorkStore(workspaceRoot)
    const work = await materializeDirectorWork({
      store,
      workInit: { title: '图库与内联图作品' },
      parsed,
      images,
    })

    assert.equal(work.assetManifest.original.length, 2)
    await rm(libPngPath, { force: true })
    const res1 = await store.resolveAssetPath(work.workId, work.scenes[0].props.mediaRef)
    const res2 = await store.resolveAssetPath(work.workId, work.scenes[1].props.mediaRef)
    assert.equal(res1.entry.sha256, SAMPLE_PNG_SHA256)
    assert.equal(res2.entry.sha256, SAMPLE_PNG_SHA256)

    // 缺失源文件时，materializeDirectorWork 应原子失败且不遗留空壳作品
    const worksBefore = await store.list()
    await assert.rejects(
      () => materializeDirectorWork({
        store,
        workInit: { title: '缺图作品' },
        parsed: {
          ...parsed,
          referencedImageIds: ['img_missing'],
          scenes: [{ ...parsed.scenes[0], props: { mediaRef: 'img_missing' } }],
        },
        images: [{ id: 'img_missing', alt: '不存在', sourceType: 'local-file', sourceOrigin: './nope.png', absPath: join(workspaceRoot, 'nope.png') }],
      }),
      /无法读取素材文件/,
    )
    const worksAfter = await store.list()
    assert.equal(worksAfter.length, worksBefore.length)
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})
