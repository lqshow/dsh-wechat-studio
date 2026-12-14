import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as gifenc from 'gifenc'
import { createArticle } from '../src/article.js'
import { runCli } from '../src/cli.js'
import { Store } from '../src/store.js'
import { placeholderPng } from '../src/wechat.js'
import { exportXhsDeckToDir, findFfmpeg, findHeadlessBrowser } from '../src/xhs-cli-export.js'

function makeIo(extra = {}) {
  let out = ''
  let err = ''
  return {
    stdout: { write(s) { out += String(s) } },
    stderr: { write(s) { err += String(s) } },
    env: {},
    fetchImpl: async () => { throw new Error('unexpected fetch') },
    ...extra,
    read() { return { out, err } },
  }
}

test('CLI derive xhs --options returns full style, theme, and ambient decor catalog', async () => {
  const io = makeIo()
  const code = await runCli(['derive', 'xhs', '--options', '--json'], io)
  assert.equal(code, 0)
  const data = JSON.parse(io.read().out)
  assert.equal(data.ok, true)
  assert.equal(data.styles.length, 11)
  assert.ok(data.styles.some(s => s.id === 'shanshui' && s.label === '青绿山水 · 数字长卷'))
  assert.ok(data.styles.some(s => s.id === 'vinyl'))
  assert.ok(data.styles.some(s => s.id === 'alpine' && s.label === '瑞士山岳海报'))
  assert.equal(data.themes.length, 10)
  assert.equal(data.decors.length, 8)
  assert.equal(data.decorScopes.length, 4)
  assert.ok(Array.isArray(data.interactionFlow) && data.interactionFlow.length >= 2)
})

test('CLI derive xhs without style/design-prompt/ref-image triggers NEEDS_STYLE_CONFIRMATION gate before calling LLM', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-xhs-gate-'))
  try {
    const mdPath = join(dir, 'sample.md')
    await writeFile(mdPath, '# 标题\n\n第一段。\n', 'utf8')
    const io = makeIo()
    const code = await runCli(['derive', 'xhs', mdPath, '--data-dir', dir, '--out-dir', join(dir, 'out'), '--json'], io)
    assert.equal(code, 0)
    const data = JSON.parse(io.read().out)
    assert.equal(data.ok, true)
    assert.equal(data.needsConfirmation, true)
    assert.equal(data.code, 'NEEDS_STYLE_CONFIRMATION')
    assert.equal(data.actionRequired, 'ask_user_3_steps')
    assert.deepEqual(data.missingFields, ['style', 'theme', 'decor'])
    assert.equal(data.requiredQuestions.length, 3)
    assert.deepEqual(data.requiredQuestions.map(q => q.field), ['style', 'theme', 'decor'])
    assert.match(data.requiredQuestions[0].question, /swiss\(/)
    assert.match(data.requiredQuestions[0].question, /newyorker\(/)
    assert.match(data.requiredQuestions[0].question, /vinyl\(/)
    assert.equal(data.options.styles.length, 11)

    // Partial selection (only --style, missing --theme and --decor) is still gated for remaining 2 steps
    const ioPartial = makeIo()
    const codePartial = await runCli(['derive', 'xhs', mdPath, '--data-dir', dir, '--style', 'tech', '--json'], ioPartial)
    assert.equal(codePartial, 0)
    const partial = JSON.parse(ioPartial.read().out)
    assert.equal(partial.needsConfirmation, true)
    assert.deepEqual(partial.missingFields, ['theme', 'decor'])
    assert.deepEqual(partial.requiredQuestions.map(q => q.field), ['theme', 'decor'])
    assert.equal(data.options.themes.length, 10)
    assert.equal(data.options.decors.length, 8)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI derive xhs without API key automatically returns agent_generate bundle and completes via apply', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-xhs-agent-'))
  const outDir = join(dir, 'out')
  try {
    const mdPath = join(dir, 'article.md')
    await writeFile(
      mdPath,
      '# 借用朋友的 Codex\n\n第一段讲双 Agent 接力。\n\n![实测截图](https://example.com/shot-1.png)\n\n第二段讲上下文无缝流转。\n',
      'utf8',
    )

    // Step 1: With style chosen but no WECHAT_STUDIO_API_KEY, CLI returns agent_generate bundle (exit 0)
    const io1 = makeIo({ env: {} })
    const code1 = await runCli([
      'derive', 'xhs', mdPath,
      '--data-dir', dir,
      '--style', 'monocle',
      '--theme', 'editorial',
      '--decor', 'silk-dots',
      '--decor-scope', 'smart',
      '--out-dir', outDir,
      '--json',
    ], io1)
    assert.equal(code1, 0)
    const bundle = JSON.parse(io1.read().out)
    assert.equal(bundle.ok, true)
    assert.equal(bundle.mode, 'agent_generate')
    assert.equal(bundle.code, 'AGENT_GENERATE_REQUIRED')
    assert.equal(bundle.styleKit?.id, 'monocle')
    assert.match(bundle.styleKit?.guidance || '', /\.mo-giant-num/)
    assert.equal(bundle.articleImages.length, 1)
    assert.equal(bundle.articleImages[0].url, 'https://example.com/shot-1.png')
    assert.match(bundle.applyCommand, /derive xhs apply/)

    const scrollIo = makeIo({ env: {} })
    assert.equal(await runCli(['derive', 'xhs', mdPath, '--data-dir', dir, '--style', 'shanshui', '--theme', 'ink', '--decor', 'auto', '--json'], scrollIo), 0)
    assert.match(JSON.parse(scrollIo.read().out).htmlDesignContract, /数字长卷模板自动绘制/)

    const alpineIo = makeIo({ env: {} })
    assert.equal(await runCli([
      'derive', 'xhs', mdPath, '--data-dir', dir, '--style', 'alpine',
      '--theme', 'tech', '--decor', 'auto', '--json',
    ], alpineIo), 0)
    const alpine = JSON.parse(alpineIo.read().out)
    assert.equal(alpine.mode, 'agent_generate')
    assert.match(alpine.alpineReference.layouts.compare.html, /ap-pair/)
    assert.match(alpine.alpineReference.layouts.steps.html, /<img/)
    assert.doesNotMatch(alpine.alpineReference.noImage.steps.html, /<img/)
    assert.match(alpine.alpineReference.noImage.steps.html, /p3-head/)
    assert.match(alpine.alpineReference.noImage.steps.html, /p3-stations/)
    assert.doesNotMatch(alpine.alpineReference.noImage.list.html, /<img/)

    // Step 2: External agent writes deck.json using its own model and calls derive xhs apply
    const deckPath = join(dir, 'deck.json')
    await writeFile(deckPath, JSON.stringify({
      title: '借用朋友的 Codex 实测',
      body: '把两个 Agent 放进同一个 Room 之后，上下文无缝流动，再也不用人工来回粘贴复制，写代码和 Review 效率直接翻倍。',
      tags: ['AI编程', 'Codex', '效率工具'],
      deckStyle: 'editorial',
      cards: [
        {
          kind: 'cover',
          heading: 'Codex 额度借我，项目它全知道',
          subheading: '双 Agent 接力实测',
          lines: ['上下文自动流动'],
          html: '<div class="cd-main"><div class="mo-giant-num">01</div><h1 class="cd-title">Codex 额度借我</h1></div>',
        },
        {
          kind: 'steps',
          heading: '三步跑通协作',
          lines: ['进入同一 Room', '直接接手上下文', '原地 Review'],
          html: '<div class="cd-main"><h2 class="cd-title">三步跑通协作</h2><img src="https://example.com/shot-1.png" alt="实测截图" /></div>',
        },
        {
          kind: 'list',
          heading: '实测省下的时间',
          lines: ['不用复制对话摘要', '不用手动贴代码差异', '结论直接落回原对话'],
          html: '<div class="cd-main"><h2 class="cd-title">实测省下的时间</h2></div>',
        },
        {
          kind: 'quote',
          heading: '核心体会',
          lines: ['给 Agent 当翻译，可能比写代码还耗时。'],
          html: '<div class="cd-main"><blockquote>给 Agent 当翻译，可能比写代码还耗时。</blockquote></div>',
        },
        {
          kind: 'end',
          heading: '今晚就试试',
          lines: ['收藏备用，评论区聊聊你的双 Agent 工作流'],
          html: '<div class="cd-main"><div class="mo-letter-end">今晚就试试双 Agent 协作。</div></div>',
        },
      ],
    }), 'utf8')

    const io2 = makeIo({ env: {} })
    const code2 = await runCli([
      'derive', 'xhs', 'apply', mdPath, deckPath,
      '--data-dir', dir,
      '--style', 'monocle',
      '--theme', 'editorial',
      '--decor', 'silk-dots',
      '--decor-scope', 'smart',
      '--out-dir', outDir,
      '--no-png',
      '--json',
    ], io2)
    assert.equal(code2, 0)
    const applied = JSON.parse(io2.read().out)
    assert.equal(applied.ok, true)
    assert.equal(applied.applied, true)
    assert.equal(applied.payload.cards.length, 5)
    assert.deepEqual(applied.payload.tweaks, { preset: 'editorial', decor: 'silk-dots', decorScope: 'smart' })

    const previewHtml = await readFile(join(outDir, 'preview.html'), 'utf8')
    assert.match(previewHtml, /mo-giant-num/)
    assert.match(previewHtml, /data-decor-preset=&quot;silk-dots&quot;/)

    // Running apply again with the exact same local markdown reuses the existing article (no duplicate drafts)
    const io3 = makeIo({ env: {} })
    const code3 = await runCli([
      'derive', 'xhs', 'apply', mdPath, deckPath,
      '--data-dir', dir,
      '--style', 'monocle',
      '--theme', 'editorial',
      '--decor', 'silk-dots',
      '--no-png',
      '--json',
    ], io3)
    assert.equal(code3, 0)
    const appliedAgain = JSON.parse(io3.read().out)
    assert.equal(appliedAgain.id, applied.id)
    assert.equal(appliedAgain.imported, false)
    const scrollDeck = JSON.parse(await readFile(deckPath, 'utf8'))
    for (const card of scrollDeck.cards) delete card.html
    await writeFile(deckPath, JSON.stringify(scrollDeck))
    const applyIo = makeIo({ env: {} })
    assert.equal(await runCli(['derive', 'xhs', 'apply', mdPath, deckPath, '--data-dir', dir,
      '--style', 'shanshui', '--theme', 'ink', '--out-dir', outDir, '--no-png', '--json'], applyIo), 0)
    const scroll = JSON.parse(applyIo.read().out).payload
    assert.equal(scroll.tweaks.preset, 'ink')
    assert.ok(!scroll.tweaks.accent)
    assert.match(scroll.cards[0].html, /ss-cover/)
    assert.match(scroll.cards.at(-1).html, /ss-end/)
    assert.match(await readFile(join(outDir, 'preview.html'), 'utf8'), /ss-art/)
    const storeAfter = await new Store(dir).read()
    assert.equal(storeAfter.articles.length, 1)
    assert.equal(storeAfter.articles[0].derivatives.xhs.platform, 'xhs')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI derive xhs accepts local markdown file with --style, --design-prompt, --theme, --decor in --prompt-only mode', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-xhs-cli-'))
  try {
    const mdPath = join(dir, 'sample.md')
    await writeFile(mdPath, '# 把剪辑交给 AI\n\n第一段讲为什么传统剪辑耗时。\n\n第二段讲 Skill 工作流怎么省事。\n', 'utf8')

    const io = makeIo()
    const code = await runCli([
      'derive', 'xhs', mdPath,
      '--data-dir', dir,
      '--style', 'monocle',
      '--design-prompt', '留白再多一点',
      '--theme', 'editorial',
      '--decor', 'silk-dots',
      '--decor-scope', 'smart',
      '--prompt-only',
      '--json',
    ], io)
    assert.equal(code, 0)
    const data = JSON.parse(io.read().out)
    assert.equal(data.ok, true)
    assert.equal(data.promptOnly, true)
    assert.equal(data.style, 'monocle')
    assert.match(data.designPrompt, /Monocle/)
    assert.match(data.designPrompt, /留白再多一点/)
    assert.deepEqual(data.tweaks, { preset: 'editorial', decor: 'silk-dots', decorScope: 'smart' })

    // Invalid style returns exit code 2
    const badIo = makeIo()
    const badCode = await runCli(['derive', 'xhs', mdPath, '--data-dir', dir, '--style', 'nonexistent', '--prompt-only', '--json'], badIo)
    assert.equal(badCode, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI derive xhs render re-renders existing deck with updated theme and decor at zero LLM cost', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-xhs-render-'))
  const outDir = join(dir, 'exported')
  try {
    const store = new Store(dir)
    const article = createArticle({ markdown: '# 测试稿件\n\n第一段正文。\n\n第二段正文。\n' })
    article.derivatives = {
      xhs: {
        generatedAt: Date.now(),
        payload: {
          title: '测试小红书标题',
          body: '正文内容测试。',
          tags: ['效率', 'AI'],
          deckStyle: 'editorial',
          designPrompt: 'Monocle 日系杂志',
          cards: [
            { kind: 'cover', heading: '把剪辑交给 AI', subheading: '三步自动成片', lines: ['省下两小时'] },
            { kind: 'list', heading: '核心步骤', lines: ['收集素材', '调用 Skill', '导出成片'] },
          ],
        },
      },
    }
    await store.update(s => {
      s.articles.push(article)
      s.currentId = article.id
    })

    const io = makeIo()
    const code = await runCli([
      'derive', 'xhs', 'render', article.id,
      '--data-dir', dir,
      '--theme', 'bold',
      '--decor', 'orbital-arc',
      '--decor-scope', 'cover',
      '--out-dir', outDir,
      '--no-png',
      '--json',
    ], io)
    assert.equal(code, 0)
    const data = JSON.parse(io.read().out)
    assert.equal(data.ok, true)
    assert.deepEqual(data.tweaks, { preset: 'bold', decor: 'orbital-arc', decorScope: 'cover' })

    const [postTxt, previewHtml, deckJson] = await Promise.all([
      readFile(join(outDir, 'post.txt'), 'utf8'),
      readFile(join(outDir, 'preview.html'), 'utf8'),
      readFile(join(outDir, 'deck.json'), 'utf8'),
    ])
    assert.match(postTxt, /测试小红书标题/)
    assert.match(previewHtml, /data-decor-preset=&quot;orbital-arc&quot;/)
    assert.equal(JSON.parse(deckJson).tweaks.preset, 'bold')

    // Confirm tweaks persisted back to shared store
    const persisted = (await store.read()).articles.find(a => a.id === article.id)
    assert.deepEqual(persisted.derivatives.xhs.payload.tweaks, {
      preset: 'bold',
      decor: 'orbital-arc',
      decorScope: 'cover',
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('exportXhsDeckToDir renders real 2x PNG via headless browser when available', async t => {
  const browser = await findHeadlessBrowser(process.env)
  if (!browser) {
    t.skip('No local headless Chrome/Chromium available')
    return
  }
  const outDir = await mkdtemp(join(tmpdir(), 'ws-xhs-png-'))
  try {
    const res = await exportXhsDeckToDir({
      payload: {
        title: '实测无头出图',
        body: '测试正文',
        tags: ['AI'],
        deckStyle: 'editorial',
        tweaks: { preset: 'editorial', decor: 'silk-dots', decorScope: 'smart' },
        cards: [
          { kind: 'cover', heading: '不会写提示词也能剪视频', subheading: '实测工作流', lines: ['3 个 Skill 跑通'] },
        ],
      },
      author: '林月半子',
      outDir,
      renderPng: true,
      browserPath: browser,
    })
    assert.equal(res.pngFiles.length, 1)
    const buf = await readFile(res.pngFiles[0])
    // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
    assert.equal(buf[0], 0x89)
    assert.equal(buf[1], 0x50)
    assert.equal(buf[2], 0x4e)
    assert.equal(buf[3], 0x47)
    assert.ok(buf.length > 5000, 'Rendered PNG should not be empty')
  } finally {
    await rm(outDir, { recursive: true, force: true })
  }
})

test('exportXhsDeckToDir automatically exports animated GIF for cards containing a GIF image', async t => {
  const [browser, ffmpeg] = await Promise.all([
    findHeadlessBrowser(process.env),
    findFfmpeg(process.env),
  ])
  if (!browser || !ffmpeg) {
    t.skip('Requires local headless Chrome and ffmpeg')
    return
  }
  const { GIFEncoder, quantize, applyPalette } = gifenc.GIFEncoder ? gifenc : gifenc.default
  const enc = GIFEncoder()
  const w = 16
  const h = 16
  const frame1 = new Uint8Array(w * h * 4)
  const frame2 = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    frame1.set([200, 90, 50, 255], i * 4)
    frame2.set([37, 99, 235, 255], i * 4)
  }
  const p1 = quantize(frame1, 16)
  const p2 = quantize(frame2, 16)
  enc.writeFrame(applyPalette(frame1, p1), w, h, { palette: p1, delay: 200 })
  enc.writeFrame(applyPalette(frame2, p2), w, h, { palette: p2, delay: 200 })
  enc.finish()
  const gifDataUrl = `data:image/gif;base64,${Buffer.from(enc.bytes()).toString('base64')}`

  const outDir = await mkdtemp(join(tmpdir(), 'ws-xhs-gif-'))
  try {
    const res = await exportXhsDeckToDir({
      payload: {
        title: '含 GIF 动图导出测试',
        body: '测试自动识别含 GIF 的卡片并导出动态 GIF 文件。',
        tags: ['动图'],
        deckStyle: 'editorial',
        tweaks: { preset: 'editorial', decor: 'silk-dots', decorScope: 'smart' },
        cards: [
          {
            kind: 'cover',
            heading: '动图卡片自动导出 GIF',
            subheading: '静态页仍为 2× PNG',
            lines: ['保留动图帧率'],
            html: `<div class="cd-main"><h1 class="cd-title">动图卡片测试</h1><img src="${gifDataUrl}" style="width:600px;height:400px;object-fit:cover;border-radius:16px;" /></div>`,
          },
          {
            kind: 'list',
            heading: '普通静态页',
            lines: ['依然导出 2× 高清 PNG'],
          },
        ],
      },
      author: '林月半子',
      outDir,
      renderPng: true,
      browserPath: browser,
    })
    assert.equal(res.gifFiles.length, 1)
    assert.equal(res.pngFiles.length, 1)
    assert.equal(res.mediaFiles.length, 2)
    assert.match(res.mediaFiles[0], /01\.gif$/)
    assert.match(res.mediaFiles[1], /02\.png$/)
    const gifBuf = await readFile(res.gifFiles[0])
    assert.equal(gifBuf.subarray(0, 6).toString('ascii'), 'GIF89a')
    // Verify high-resolution 2x (2160x2880) logical screen size when under 10 MB
    assert.equal(gifBuf.readUInt16LE(6), 2160)
    assert.equal(gifBuf.readUInt16LE(8), 2880)
    // Verify multiple animation frames (Graphic Control Extension 0x21 0xF9 0x04 appears >= 2 times)
    let gceCount = 0
    for (let i = 0; i < gifBuf.length - 3; i++) {
      if (gifBuf[i] === 0x21 && gifBuf[i + 1] === 0xf9 && gifBuf[i + 2] === 0x04) gceCount++
    }
    assert.ok(gceCount >= 2, `Expected >= 2 animation frames in exported GIF, got ${gceCount}`)
    assert.ok(gifBuf.length > 5000, 'Rendered GIF should not be empty')
  } finally {
    await rm(outDir, { recursive: true, force: true })
  }
})

test('CLI derive xhs push 支持 --dry-run、一键直推公众号小绿书 newspic 草稿、SHA-256 缓存复用与原地更新及 --new', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-xhs-cli-push-'))
  try {
    const store = new Store(dir)
    const article = createArticle({ markdown: '# 母稿标题\n\n第一段充足正文。\n\n第二段充足正文。\n' })
    const cardA = placeholderPng(108, 144, [24, 48, 72])
    const cardB = placeholderPng(108, 144, [72, 48, 24])
    const ioApply = makeIo()
    const deckPath = join(dir, 'deck.json')
    await writeFile(deckPath, JSON.stringify({
      title: 'CLI 一键推小绿书',
      body: '在命令行直接复用小红书卡片组，推成微信公众号小绿书图片消息草稿。'.repeat(4),
      tags: ['小绿书', 'AI工作流', '公众号'],
      deckStyle: 'editorial',
      cards: [
        { kind: 'cover', heading: '封面主标题', lines: ['副标题'] },
        { kind: 'list', heading: '核心要点', lines: ['一 | 复用卡片', '二 | 自动入匣'] },
        { kind: 'steps', heading: '三步走', lines: ['一 | 渲染', '二 | 传素材', '三 | 入草稿箱'] },
        { kind: 'quote', heading: '金句', lines: ['一套卡片两份公域流量。'] },
        { kind: 'end', heading: '尾页', lines: ['收藏备用'] },
      ],
    }), 'utf8')
    await store.update(s => {
      s.articles.push(article)
      s.currentId = article.id
    })
    assert.equal(await runCli(['derive', 'xhs', 'apply', article.id, deckPath, '--data-dir', dir, '--style', 'monocle', '--no-png', '--json'], ioApply), 0)

    const fakeExport = async ({ outDir, payload }) => {
      const files = []
      for (let i = 0; i < payload.cards.length; i++) {
        const p = join(outDir, `card-0${i + 1}.png`)
        await writeFile(p, i % 2 === 0 ? cardA : cardB)
        files.push(p)
      }
      return {
        outDir,
        pngFiles: files,
        gifFiles: [],
        mediaFiles: files,
        pngSkippedReason: null,
      }
    }

    // 1) --dry-run：不请求微信 API，输出组装好的标题、带 #话题 的正文与卡片统计
    const dryIo = makeIo({ exportXhsDeckImpl: fakeExport })
    assert.equal(await runCli(['derive', 'xhs', 'push', article.id, '--data-dir', dir, '--dry-run', '--json'], dryIo), 0)
    const dryData = JSON.parse(dryIo.read().out)
    assert.equal(dryData.ok, true)
    assert.equal(dryData.dryRun, true)
    assert.equal(dryData.title, 'CLI 一键推小绿书')
    assert.match(dryData.content, /class="wx_topic_link"[^>]*>#小绿书<\/a>/)
    assert.match(dryData.content, /class="wx_topic_link"[^>]*>#AI工作流<\/a>/)
    assert.match(dryData.content, /class="wx_topic_link"[^>]*>#公众号<\/a>$/)
    assert.doesNotMatch(dryData.content, /^CLI 一键推小绿书/)
    assert.equal(dryData.cardCount, 5)

    // 2) 首次正式推送：上传永久图片素材并调用 draft/add
    let uploads = 0
    let adds = 0
    let updates = 0
    const mockWechatFetch = async (url, init) => {
      const target = String(url)
      if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'cli_tok' })
      if (target.includes('/cgi-bin/material/add_material')) {
        uploads += 1
        return Response.json({ media_id: `CLI_MAT_${uploads}`, url: `https://mmbiz.qpic.cn/${uploads}.png` })
      }
      if (target.includes('/cgi-bin/draft/add')) {
        adds += 1
        const body = JSON.parse(init.body)
        assert.equal(body.articles[0].article_type, 'newspic')
        assert.equal(body.articles[0].image_info.image_list.length, 5)
        return Response.json({ media_id: `CLI_NEWSPIC_${adds}` })
      }
      if (target.includes('/cgi-bin/draft/update')) {
        updates += 1
        return Response.json({ errcode: 0, errmsg: 'ok' })
      }
      throw new Error(`unexpected ${target}`)
    }

    const pushIo1 = makeIo({
      exportXhsDeckImpl: fakeExport,
      fetchImpl: mockWechatFetch,
      env: { WECHAT_APP_ID: 'wx_cli_1', WECHAT_APP_SECRET: 'd'.repeat(32) },
    })
    assert.equal(await runCli(['derive', 'xhs', 'push', article.id, '--data-dir', dir, '--json'], pushIo1), 0)
    const pushed1 = JSON.parse(pushIo1.read().out)
    assert.equal(pushed1.ok, true)
    assert.equal(pushed1.mediaId, 'CLI_NEWSPIC_1')
    assert.equal(pushed1.updated, false)
    const uploadsAfterFirst = uploads
    assert.ok(uploadsAfterFirst >= 2)
    assert.equal(adds, 1)

    // 3) 二次推送同一版本：命中本地 wechat-media-cache.json 0 重传，自动走 draft/update 原地更新
    const pushIo2 = makeIo({
      exportXhsDeckImpl: fakeExport,
      fetchImpl: mockWechatFetch,
      env: { WECHAT_APP_ID: 'wx_cli_1', WECHAT_APP_SECRET: 'd'.repeat(32) },
    })
    assert.equal(await runCli(['derive', 'xhs', 'push', article.id, '--data-dir', dir, '--json'], pushIo2), 0)
    const pushed2 = JSON.parse(pushIo2.read().out)
    assert.equal(pushed2.mediaId, 'CLI_NEWSPIC_1')
    assert.equal(pushed2.updated, true)
    assert.equal(pushed2.cachedCount, 5)
    assert.equal(uploads, uploadsAfterFirst)
    assert.equal(updates, 1)

    // 4) 加 --new：强制新建一条小绿书草稿，图片依然命中 SHA-256 永久素材缓存
    const pushIo3 = makeIo({
      exportXhsDeckImpl: fakeExport,
      fetchImpl: mockWechatFetch,
      env: { WECHAT_APP_ID: 'wx_cli_1', WECHAT_APP_SECRET: 'd'.repeat(32) },
    })
    assert.equal(await runCli(['derive', 'xhs', 'push', article.id, '--data-dir', dir, '--new', '--json'], pushIo3), 0)
    const pushed3 = JSON.parse(pushIo3.read().out)
    assert.equal(pushed3.mediaId, 'CLI_NEWSPIC_2')
    assert.equal(pushed3.updated, false)
    assert.equal(uploads, uploadsAfterFirst)
    assert.equal(adds, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
