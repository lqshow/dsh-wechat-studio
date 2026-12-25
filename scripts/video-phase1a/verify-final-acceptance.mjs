#!/usr/bin/env node
// Phase 1A Mandatory Final Acceptance Gate（真实 3,000+ 字文章 + 真实 MiniMax 克隆音色 ~60s 端到端验收）
// 严格 fail-closed：缺少真实 MiniMax API Key 或克隆 voice_id 时，立即输出 BLOCKED / NOT VERIFIED 并以退出码 2 退出，
// 绝不以任何合成 WAV / 模拟音轨降级替代！
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { cleanImportedMarkdown, plainOf, splitMarkdown } from '../../src/article.js'
import { runCli } from '../../src/cli.js'
import { readSettings, resolveVideoTtsConfig } from '../../src/settings.js'
import { dshHome, Store } from '../../src/store.js'
import { extractArticleImageCandidates } from '../../src/video-director.js'
import { findFfprobe } from '../../src/video-tts.js'
import { findFfmpeg } from '../../src/xhs-cli-export.js'

const execFileAsync = promisify(execFile)
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..')
const DEFAULT_ARTICLE_NAME = '实测MiniMax的2.7万亿大模型M4 - 至暗之后，终见曙光。.md'
const FALLBACK_IMAGE_ALT = '真实文章配图素材'
const MIN_ARTICLE_CHARS = 3000
const MIN_DURATION_SEC = 50
const MAX_DURATION_SEC = 70
const TARGET_DURATION_SEC = 60

function scrubSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.trim()) {
      out = out.split(secret).join('[REDACTED]')
    }
  }
  return out.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
}

function roundTo(value, digits = 3) {
  const factor = 10 ** digits
  return Math.round(Number(value) * factor) / factor
}

function makeBufferedIo(env = process.env) {
  let out = ''
  let err = ''
  return {
    stdout: { write(s) { out += String(s) } },
    stderr: { write(s) { err += String(s) } },
    env,
    read() { return { out, err } },
  }
}

async function readMarkdownIfEligible(filePath, minChars = MIN_ARTICLE_CHARS) {
  if (!filePath || !existsSync(filePath)) return null
  try {
    const info = await stat(filePath)
    if (!info.isFile()) return null
    const text = await readFile(filePath, 'utf8')
    const chars = text.trim().length
    if (chars < minChars) return null
    return { path: resolve(filePath), chars, markdown: text }
  } catch {
    return null
  }
}

async function scanDirForLongMarkdown(dirPath, minChars = MIN_ARTICLE_CHARS) {
  if (!dirPath || !existsSync(dirPath)) return null
  try {
    const entries = await readdir(dirPath)
    const mdFiles = entries.filter(name => name.toLowerCase().endsWith('.md')).sort()
    for (const name of mdFiles) {
      const candidate = await readMarkdownIfEligible(join(dirPath, name), minChars)
      if (candidate) return candidate
    }
  } catch {
    // Ignore unreadable directories
  }
  return null
}

async function scanStoreForLongArticle(dataDir, minChars = MIN_ARTICLE_CHARS) {
  try {
    const store = new Store(dataDir)
    const state = await store.read()
    for (const article of state.articles ?? []) {
      if (article?.archivedAt) continue
      const body = (article.blocks ?? []).map(b => b?.text ?? '').join('\n\n')
      const full = `# ${article.title || '未命名'}\n\n${body}`
      if (full.trim().length >= minChars) {
        return {
          path: join(dataDir, 'articles', `${article.id}.json`),
          chars: full.trim().length,
          markdown: full,
          articleId: article.id,
        }
      }
    }
  } catch {
    // Ignore missing workspace store
  }
  return null
}

async function resolveRealArticle({ explicitArticle, dataDir }) {
  if (explicitArticle) {
    const abs = resolve(explicitArticle)
    const loaded = await readMarkdownIfEligible(abs, MIN_ARTICLE_CHARS)
    if (!loaded) {
      throw new Error(`指定的文章不存在或字数不足 ${MIN_ARTICLE_CHARS} 字：${abs}`)
    }
    return loaded
  }

  const fixedCandidates = [
    join(REPO_ROOT, 'content', DEFAULT_ARTICLE_NAME),
    resolve(REPO_ROOT, '..', '..', 'content', DEFAULT_ARTICLE_NAME),
  ]
  for (const candidatePath of fixedCandidates) {
    const loaded = await readMarkdownIfEligible(candidatePath, MIN_ARTICLE_CHARS)
    if (loaded) return loaded
  }

  const scanDirs = [
    join(REPO_ROOT, 'content'),
    resolve(REPO_ROOT, '..', '..', 'content'),
    join(dataDir, 'articles'),
  ]
  for (const dirPath of scanDirs) {
    const found = await scanDirForLongMarkdown(dirPath, MIN_ARTICLE_CHARS)
    if (found) return found
  }

  return await scanStoreForLongArticle(dataDir, MIN_ARTICLE_CHARS)
}

async function findFallbackRealWorkspaceImage(dataDir) {
  const candidateDirs = [
    join(dataDir, 'images'),
    join(dataDir, 'covers'),
    join(dataDir, 'inline-images'),
  ]
  const validExts = new Set(['.png', '.jpg', '.jpeg', '.webp'])
  for (const dirPath of candidateDirs) {
    if (!existsSync(dirPath)) continue
    try {
      const entries = (await readdir(dirPath)).sort()
      for (const name of entries) {
        const ext = extname(name).toLowerCase()
        if (!validExts.has(ext)) continue
        const full = join(dirPath, name)
        const info = await stat(full).catch(() => null)
        if (info?.isFile() && info.size > 4096) {
          return full
        }
      }
    } catch {
      // Continue searching
    }
  }
  return null
}

async function prepareSourceMarkdownWithRealImage({ resolvedArticle, dataDir, tempRoot }) {
  const sourceDir = join(tempRoot, 'source')
  await mkdir(sourceDir, { recursive: true })

  const baseDir = dirname(resolvedArticle.path)
  const cleaned = cleanImportedMarkdown(resolvedArticle.markdown)
  const parsed = splitMarkdown(cleaned)
  const articleObj = {
    title: parsed.title || basename(resolvedArticle.path, '.md'),
    blocks: parsed.blocks.map((text, idx) => ({ id: `b_${String(idx + 1).padStart(2, '0')}`, text })),
  }

  const directImages = extractArticleImageCandidates({
    article: articleObj,
    markdownText: cleaned,
    baseDir,
    imageLibraryRoot: dataDir,
  }).filter(img => (img.absPath && existsSync(img.absPath)) || Boolean(img.dataUrl))

  if (directImages.length > 0 && resolvedArticle.path.endsWith('.md')) {
    return {
      markdownPath: resolvedArticle.path,
      title: articleObj.title,
      imageOriginNote: `article-direct:${directImages[0].sourceOrigin}`,
      preferredImageAlt: directImages[0].alt || null,
    }
  }

  const fallbackImg = await findFallbackRealWorkspaceImage(dataDir)
  if (!fallbackImg) {
    throw new Error('文章未找到可固化的本地实测图片，且工作区 images/covers 目录中也无可用真实图片。')
  }

  const ext = extname(fallbackImg).toLowerCase() || '.png'
  const copiedImgName = `real-evidence${ext}`
  await copyFile(fallbackImg, join(sourceDir, copiedImgName))

  const tempMdPath = join(sourceDir, 'article.md')
  const augmentedMarkdown = `${resolvedArticle.markdown.trim()}\n\n![${FALLBACK_IMAGE_ALT}](./${copiedImgName})\n`
  await writeFile(tempMdPath, augmentedMarkdown, 'utf8')
  return {
    markdownPath: tempMdPath,
    title: articleObj.title,
    imageOriginNote: `workspace-real-image:${basename(fallbackImg)}`,
    preferredImageAlt: FALLBACK_IMAGE_ALT,
  }
}

export function buildGroundedSixtySecondDirectorScript({
  extractedBlocks,
  availableImages,
  title,
  preferredImageAlt = null,
}) {
  if (!Array.isArray(extractedBlocks) || extractedBlocks.length < 3) {
    throw new Error('文章有效段落过少，无法构建 60 秒实测视频脚本。')
  }
  if (!Array.isArray(availableImages) || availableImages.length === 0) {
    throw new Error('未检测到可固化的真实图片候选，无法满足 media-focus 验收条件。')
  }

  const chosenImage = (preferredImageAlt
    ? availableImages.find(img => img?.alt === preferredImageAlt)
    : null) ?? availableImages[0]
  const imageId = chosenImage.id
  const plainBlocks = extractedBlocks.map(b => ({
    id: b.id,
    plain: plainOf(b.text).replace(/\s+/g, ' ').trim(),
  })).filter(b => b.plain.length >= 16)

  const pickBlock = (matcher, fallbackIdx = 0) => (
    plainBlocks.find(b => matcher(b.plain))
    ?? plainBlocks[Math.min(fallbackIdx, plainBlocks.length - 1)]
  )

  // 针对默认 MiniMax M4 实测长文生成精确溯源的 ~60s（~345字 + 3.6s silent broll-sizzle）7 镜 lin-video-studio 样片脚本
  const isMiniMaxM4 = /MiniMax/i.test(title) && /M4/i.test(title)
  if (isMiniMaxM4) {
    const bParam = pickBlock(t => t.includes('2.74T') && t.includes('66B'), 0)
    const bBench = pickBlock(t => t.includes('30项评测') && t.includes('27项'), 1)
    const bPrice = pickBlock(t => t.includes('每百万Token的输入是5块钱') || (t.includes('5块钱') && t.includes('20块钱')), 2)
    const bSpeed = pickBlock(t => t.includes('100Token/s') && t.includes('实测'), 3)

    return {
      brief: {
        audience: '关注国产大模型与 AI 工程落地的开发者',
        objective: '60 秒讲清 MiniMax M4 实测参数、架构、评测、定价与国产卡速度体验',
        angle: '2.74 万亿参数 MiniMax M4 实测：至暗之后，国产算力下的长板与差距',
        narrativeTemplateId: 'experiment-review',
        targetDurationSec: TARGET_DURATION_SEC,
        mustKeepFacts: ['fact_param', 'fact_arch', 'fact_bench', 'fact_price', 'fact_speed'],
        mustUseAssets: [imageId],
        forbiddenClaims: [],
        cta: '日常写代码你会把 M4 放进主力模型吗？评论区聊聊',
      },
      facts: [
        {
          id: 'fact_param',
          claim: 'MiniMax M4 总参数 2.74T，也就是 2.74 万亿',
          scopeCondition: 'MiniMax M4 官方基础规格',
          sourceBlockId: bParam.id,
          sourceQuote: '总参数2.74T，也就是2.74万亿',
          assetIds: [imageId],
          locked: true,
        },
        {
          id: 'fact_arch',
          claim: 'MiniMax M4 总参数 2.74T（2.74 万亿），激活参数 66B，上下文窗口 100 万 Token',
          scopeCondition: 'MiniMax M4 官方架构规格',
          sourceBlockId: bParam.id,
          sourceQuote: '总参数2.74T，也就是2.74万亿，激活参数66B，上下文窗口是100万Token',
          assetIds: [],
          locked: true,
        },
        {
          id: 'fact_bench',
          claim: 'MiniMax 技术报告 30 项评测中 27 项开源第一，Coding 11 项拿了 10 项第一',
          scopeCondition: 'MiniMax 本次技术报告评测范围',
          sourceBlockId: bBench.id,
          sourceQuote: '30项评测里，有27项拿到了参与对比的开源模型的第一名，尤其是Coding的11项评测里，拿了10项第一',
          assetIds: [imageId],
          locked: true,
        },
        {
          id: 'fact_price',
          claim: 'API 每百万 Token 输入 5 元、输出 20 元、缓存命中 0.3 元',
          scopeCondition: 'MiniMax M4 公布 API 定价',
          sourceBlockId: bPrice.id,
          sourceQuote: '每百万Token的输入是5块钱，输出是20块钱，缓存命中只需要0.3元。',
          assetIds: [],
          locked: true,
        },
        {
          id: 'fact_speed',
          claim: '作者上线当晚实测几个小时，输出速度基本稳定在 100Token/s 以上',
          scopeCondition: '作者上线当晚个人实测',
          sourceBlockId: bSpeed.id,
          sourceQuote: '我自己实测几个小时，基本速度都能稳定在100Token/s以上',
          assetIds: [],
          locked: true,
        },
      ],
      scenes: [
        {
          id: 's01',
          templateId: 'hook-hero',
          role: 'hook',
          factIds: ['fact_param'],
          headline: '2.74T 参数：MiniMax M4 实测',
          props: {
            hookStyle: '3d-object',
            kicker: 'ELEMENT 04 · MINIMAX M4',
            headlineTop: '沉寂太久的 MiniMax',
            headlineAccent: '2.74T 旗舰 M4 到底多强？',
            elementNumber: '04',
            elementSymbol: 'M4',
            glyph: '核',
            metric: { label: '总参数规模', from: 0, to: 2.74, unit: 'T' },
            beat2Title: '2.74 万亿总参，每次只激活 66B',
            energyLeft: { value: '2.74T', label: '原生多模态 MoE', sub: '100 万 Token 上下文', segments: 10, lit: 10 },
            energyRight: { value: '66B', label: '单次稀疏激活', sub: '实测输出稳过 100 Token/s', segments: 12, lit: 4 },
            beat3Title: '实测核心长板一览',
            telemetryCards: [
              { kind: 'gauge', value: '27/30', ratio: 0.9, label: '开源第一', sub: '技术报告综合基准', accent: '#E8744A' },
              { kind: 'bars', value: '10/11', ratio: 0.91, label: 'Coding 登顶', sub: '编程评测表现突出', accent: '#769FB8' },
              { kind: 'pulse', value: '¥0.3', ratio: 0.95, label: '缓存命中/M', sub: '输入5元 / 输出20元', accent: '#7FA688' },
            ],
            beat3Footer: '速度、审美、性价比三条长板同时在线',
          },
          lines: [
            {
              id: 's01_l1',
              text: '沉寂太久的 MiniMax，终于拿出旗舰 M4。',
              highlight: 'M4',
              pauseBeforeSec: 0.1,
            },
            {
              id: 's01_l2',
              text: '总参数 2.74T，也就是 2.74 万亿。',
              highlight: '2.74T',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's01_l3',
              text: '实测完只想说，它的长板够长。',
              highlight: '长板够长',
              pauseBeforeSec: 0.12,
            },
          ],
          tailPadSec: 0.25,
        },
        {
          id: 's02',
          templateId: 'broll-sizzle',
          role: 'sizzle',
          factIds: [],
          headline: 'MiniMax M4 实测',
          props: {
            oldLabel: '只看榜单',
            newBig: '2.74T',
            newSub: '实测M4',
            tearTitle: '先拆掉参数滤镜',
            tearLeft: '宣传',
            tearRight: '跑分',
            tearSub: '只看真实任务',
            pillarsTitle: '实测五维度',
            pillarsCount: '5',
            pillarsTags: ['架', '速', '码', '价', '稳'],
            stackPrefix: 'eval/',
            stackFile: 'm4_test.md',
            stackSeal: '真实任务',
            gateTop: 'Cache Hit',
            gateBlocked: '全价硬跑',
            gatePass: '0.3元命中',
            jigsawLeftTop: '2.74T',
            jigsawLeftBot: 'MoE',
            jigsawRightTop: '66B',
            jigsawRightBot: '激活',
            lockupTop: 'MiniMax M4 实测',
            lockupMain: '至暗之后 终见曙光',
          },
          lines: [],
          visualDurationSec: 3.6,
          tailPadSec: 0,
          locks: { timing: true },
        },
        {
          id: 's03',
          templateId: 'code2video-3d',
          role: 'context',
          factIds: ['fact_arch'],
          headline: '2.74T 总参数，66B 稀疏激活',
          props: {
            surface: 'charcoal',
            variant: 'hardware',
            kicker: 'ARCHITECTURE · MOE',
            title: '2.74T 原生多模态 MoE 架构',
            subtitle: '66B 激活参数 · 100 万 Token 上下文',
            ticketKicker: '核心架构规格',
            ticketLine1: '2.74T 总参数',
            ticketLine2: '66B 稀疏激活',
            coinLabel: '推理提速',
            coinCaption: 'MSA2 · MFlashKV',
          },
          lines: [
            {
              id: 's03_l1',
              text: '先看架构，总参数 2.74T 即 2.74 万亿，激活 66B。',
              highlight: '66B',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's03_l2',
              text: '上下文 100 万 Token，原生支持图文视频。',
              highlight: '100 万 Token',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's03_l3',
              text: '靠稀疏注意力和固态硬盘，扛住国产卡显存瓶颈。',
              highlight: '稀疏注意力',
              pauseBeforeSec: 0.12,
            },
          ],
          tailPadSec: 0.25,
        },
        {
          id: 's04',
          templateId: 'media-focus',
          role: 'evidence',
          factIds: ['fact_bench'],
          headline: '技术报告 30 项评测 27 项开源第一',
          props: {
            surface: 'paper',
            mediaRef: imageId,
            caption: '原稿固化素材：MiniMax M4 评测与实战核验',
            callout: '原稿核验',
            highlightBox: { x: 0.1, y: 0.28, w: 0.8, h: 0.44, label: '核心数据区' },
          },
          lines: [
            {
              id: 's04_l1',
              text: '技术报告 30 项评测里，有 27 项开源第一。',
              highlight: '27 项',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's04_l2',
              text: 'Coding 11 项评测里，更拿了 10 项第一。',
              highlight: '10 项第一',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's04_l3',
              text: '硬核工程虽落后海外旗舰，但前端 3D 审美进第一梯队。',
              highlight: '第一梯队',
              pauseBeforeSec: 0.12,
            },
          ],
          tailPadSec: 0.25,
        },
        {
          id: 's05',
          templateId: 'compare-split',
          role: 'comparison',
          factIds: ['fact_price'],
          headline: '2.74T 模型定价打到新低',
          props: {
            surface: 'charcoal',
            slashLeft: true,
            leftTitle: '输入与输出定价',
            leftHero: '¥5 / ¥20',
            leftPoints: ['每百万 Token 输入 5 元', '每百万 Token 输出 20 元'],
            rightTitle: '缓存命中定价',
            rightHero: '¥0.3',
            rightPoints: ['每百万 Token 缓存命中 0.3 元', '高频写代码成本明显更低'],
            verdict: '高频缓存命中 0.3 元，个人日常编码调用更可控',
          },
          lines: [
            {
              id: 's05_l1',
              text: '再看定价：每百万 Token 输入 5 元、输出 20 元。',
              highlight: '输入 5 元',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's05_l2',
              text: '而缓存命中，每百万 Token 只要 0.3 元。',
              highlight: '0.3 元',
              pauseBeforeSec: 0.14,
            },
            {
              id: 's05_l3',
              text: '高频写代码复用上下文，调用成本低非常多。',
              highlight: '成本低非常多',
              pauseBeforeSec: 0.12,
            },
          ],
          tailPadSec: 0.25,
        },
        {
          id: 's06',
          templateId: 'terminal-broll',
          role: 'evidence',
          factIds: ['fact_speed'],
          headline: '国产卡实测稳过 100Token/s',
          props: {
            surface: 'charcoal',
            windowTitle: 'minimax-m4 · hands-on eval',
            commands: [
              { prompt: '$', text: 'eval --model minimax-m4 --params 2.74T --active 66B', tone: 'cmd' },
              { prompt: '>', text: 'context: 1M tokens · MSA2 sparse attn + MFlashKV SSD', tone: 'muted' },
              { prompt: '>', text: 'ascend-950dt throughput: 1589 tok/s per chip @ 100 tok/s', tone: 'muted' },
              { prompt: '>', text: 'hands-on coding output: > 100 Token/s steady overnight', tone: 'cmd' },
              { prompt: '✓', text: 'tech report benchmarks: 27/30 open-source #1 · coding 10/11', tone: 'pass' },
              { prompt: '✓', text: '10 agent tasks avg 17 min · cache hit 0.3 RMB/M', tone: 'pass' },
            ],
            chips: [
              { label: '总参数', value: '2.74T', tone: 'mist' },
              { label: '激活参数', value: '66B', tone: 'sand' },
              { label: '缓存命中', value: '0.3元', tone: 'sage' },
            ],
          },
          lines: [
            {
              id: 's06_l1',
              text: '我上线当晚实测几小时，速度稳在 100Token/s 以上。',
              highlight: '100Token/s',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's06_l2',
              text: '全用国产卡推理，昇腾单卡吞吐能到 1589。',
              highlight: '1589',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's06_l3',
              text: '十道开发题平均十七分钟跑完，写代码很跟手。',
              highlight: '很跟手',
              pauseBeforeSec: 0.12,
            },
          ],
          tailPadSec: 0.25,
        },
        {
          id: 's07',
          templateId: 'quote-outro',
          role: 'conclusion',
          factIds: [],
          headline: '至暗之后，终见曙光',
          props: {
            surface: 'charcoal',
            quote: '正视算力差距，但这次 MiniMax 把速度、审美和性价比长板拉到了顶级水准。',
            authorNote: '个人实测复盘 · 供选型参考',
            discussionPrompt: '日常写代码你会把 M4 放进主力模型吗？评论区聊聊',
            badges: ['2.74T MoE', '国产算力', '实测复盘'],
          },
          lines: [
            {
              id: 's07_l1',
              text: '客观说离海外顶尖仍有距离，但速度和性价比够能打。',
              highlight: '够能打',
              pauseBeforeSec: 0.12,
            },
            {
              id: 's07_l2',
              text: '至暗之后终见曙光，你写代码会切到 M4 吗？评论区聊聊。',
              highlight: '评论区聊聊',
              pauseBeforeSec: 0.14,
            },
          ],
          tailPadSec: 0.35,
        },
      ],
    }
  }

  // 通用长文脚本构造（按真实段落摘取，无锁定数字漂移）
  const excerpt = idx => plainBlocks[Math.min(idx, plainBlocks.length - 1)].plain.slice(0, 48)
  return {
    brief: {
      audience: '技术与产品读者',
      objective: `60 秒速览《${title}》的核心实测与结论`,
      angle: title,
      narrativeTemplateId: 'experiment-review',
      targetDurationSec: TARGET_DURATION_SEC,
      mustKeepFacts: [],
      mustUseAssets: [imageId],
      forbiddenClaims: [],
      cta: '完整细节可以回看公众号原文，评论区一起交流',
    },
    facts: [],
    scenes: [
      {
        id: 's01',
        templateId: 'hook-hero',
        role: 'hook',
        factIds: [],
        headline: title.slice(0, 28),
        props: { kicker: '长文速览', subline: excerpt(0).slice(0, 32) },
        lines: [
          { id: 's01_l1', text: `今天用一分钟带你看懂这篇文章最核心的实测发现：${title.slice(0, 22)}。`, pauseBeforeSec: 0.15 },
          { id: 's01_l2', text: `先说文章开篇给出的关键背景，${excerpt(0)}。`, pauseBeforeSec: 0.25 },
        ],
        tailPadSec: 0.4,
      },
      {
        id: 's02',
        templateId: 'media-focus',
        role: 'evidence',
        factIds: [],
        headline: '原稿配图与核心论据',
        props: { mediaRef: imageId, caption: '固化自原稿的真实配图素材', callout: '原稿素材' },
        lines: [
          { id: 's02_l1', text: `结合原稿里的真实配图，我们直接看文章里拆解出的第一段核心细节。`, pauseBeforeSec: 0.2 },
          { id: 's02_l2', text: excerpt(Math.floor(plainBlocks.length * 0.25)), pauseBeforeSec: 0.25 },
        ],
        tailPadSec: 0.4,
      },
      {
        id: 's03',
        templateId: 'compare-split',
        role: 'comparison',
        factIds: [],
        headline: '优势与边界对照看清',
        props: {
          leftTitle: '核心亮点',
          leftPoints: ['落地体验', excerpt(Math.floor(plainBlocks.length * 0.5)).slice(0, 36)],
          rightTitle: '现实边界',
          rightPoints: ['注意前提', excerpt(Math.floor(plainBlocks.length * 0.7)).slice(0, 36)],
          verdict: '看清长板与边界，按实际场景选型',
        },
        lines: [
          { id: 's03_l1', text: excerpt(Math.floor(plainBlocks.length * 0.5)), pauseBeforeSec: 0.2 },
          { id: 's03_l2', text: excerpt(Math.floor(plainBlocks.length * 0.7)), pauseBeforeSec: 0.25 },
        ],
        tailPadSec: 0.4,
      },
      {
        id: 's04',
        templateId: 'quote-outro',
        role: 'conclusion',
        factIds: [],
        headline: '回到实际工作流怎么选',
        props: {
          quote: excerpt(plainBlocks.length - 1),
          cta: '完整细节可以回看公众号原文，评论区一起交流',
        },
        lines: [
          { id: 's04_l1', text: excerpt(plainBlocks.length - 1), pauseBeforeSec: 0.2 },
          { id: 's04_l2', text: '完整的数据对比和实操细节都在原文里，你对这个方向怎么看，欢迎评论区留言。', pauseBeforeSec: 0.25 },
        ],
        tailPadSec: 0.45,
      },
    ],
  }
}

async function probeMp4Streams(mp4Path) {
  const ffprobePath = await findFfprobe()
  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      '-count_frames',
      mp4Path,
    ],
    { maxBuffer: 8 * 1024 * 1024, timeout: 30_000 },
  )
  const parsed = JSON.parse(stdout)
  const video = (parsed.streams ?? []).find(s => s.codec_type === 'video')
  const audio = (parsed.streams ?? []).find(s => s.codec_type === 'audio')
  if (!video) throw new Error(`MP4 缺少视频轨：${mp4Path}`)
  if (!audio) throw new Error(`MP4 缺少音频轨：${mp4Path}`)

  const parseRate = raw => {
    const [num, den] = String(raw || '0/1').split('/').map(Number)
    return den > 0 ? roundTo(num / den, 3) : 0
  }
  const frameCount = Number(video.nb_read_frames || video.nb_frames || 0)
  const durationSec = roundTo(Number.parseFloat(parsed.format?.duration || video.duration || '0'), 3)

  return {
    videoCodec: video.codec_name,
    audioCodec: audio.codec_name,
    width: Number(video.width),
    height: Number(video.height),
    fps: parseRate(video.avg_frame_rate || video.r_frame_rate),
    frameCount,
    durationSec,
    audioChannels: Number(audio.channels || 0),
    audioSampleRate: Number(audio.sample_rate || 0),
  }
}

async function measureAudioEnergyDb(ffmpegPath, mp4Path) {
  const { stderr } = await execFileAsync(
    ffmpegPath,
    [
      '-hide_banner',
      '-i', mp4Path,
      '-af', 'volumedetect',
      '-f', 'null',
      '-',
    ],
    { timeout: 30_000 },
  )
  const meanMatch = /mean_volume:\s*([-\d.]+)\s*dB/i.exec(stderr)
  const maxMatch = /max_volume:\s*([-\d.]+)\s*dB/i.exec(stderr)
  return {
    meanVolumeDb: meanMatch ? Number(meanMatch[1]) : null,
    maxVolumeDb: maxMatch ? Number(maxMatch[1]) : null,
  }
}

async function verifyMediaFocusFrameRendered(ffmpegPath, mp4Path, { frameIndex, width, height }) {
  const { stdout } = await execFileAsync(
    ffmpegPath,
    [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', mp4Path,
      '-vf', `select=eq(n\\,${frameIndex})`,
      '-vframes', '1',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      'pipe:1',
    ],
    {
      encoding: 'buffer',
      maxBuffer: width * height * 3 + 1024 * 1024,
      timeout: 30_000,
    },
  )
  if (stdout.length !== width * height * 3) {
    throw new Error(`无法提取 media-focus 帧 #${frameIndex}（期望 ${width * height * 3} 字节，实际 ${stdout.length}）`)
  }
  // 检查中央媒体展示区域的像素方差与独立色彩数量，确保真实截图已绘制而非纯色背景
  const x0 = Math.floor(width * 0.12)
  const x1 = Math.floor(width * 0.88)
  const y0 = Math.floor(height * 0.22)
  const y1 = Math.floor(height * 0.74)
  let sumLuma = 0
  let sumLumaSq = 0
  let count = 0
  const quantizedBuckets = new Set()

  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const idx = (y * width + x) * 3
      const r = stdout[idx]
      const g = stdout[idx + 1]
      const b = stdout[idx + 2]
      const luma = 0.299 * r + 0.587 * g + 0.114 * b
      sumLuma += luma
      sumLumaSq += luma * luma
      count += 1
      quantizedBuckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4))
    }
  }
  const mean = sumLuma / Math.max(1, count)
  const stdDev = Math.sqrt(Math.max(0, sumLumaSq / Math.max(1, count) - mean * mean))
  return {
    frameIndex,
    lumaStdDev: roundTo(stdDev, 2),
    quantizedColorCount: quantizedBuckets.size,
    ok: stdDev >= 8 && quantizedBuckets.size >= 8,
  }
}

export async function runFinalAcceptance(argv = process.argv.slice(2)) {
  const secrets = []
  let resolvedArticle = null
  let tempRoot = null
  let shouldCleanupTemp = false

  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        article: { type: 'string' },
        'data-dir': { type: 'string' },
        'out-dir': { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    })

    const dataDir = values['data-dir']
      || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'wechat-studio') : join(dshHome(), 'wechat-studio'))

    // 先做硬性 fail-closed 凭证门禁检查，绝不因文章路径错误绕过结构化 JSON 报错
    const settings = await readSettings(dataDir)
    const ttsConfig = resolveVideoTtsConfig(settings, process.env)
    if (ttsConfig.apiKey) secrets.push(ttsConfig.apiKey)
    if (ttsConfig.groupId) secrets.push(ttsConfig.groupId)

    let articleResolveError = null
    try {
      resolvedArticle = await resolveRealArticle({
        explicitArticle: values.article,
        dataDir,
      })
    } catch (err) {
      articleResolveError = err
    }

    const missing = []
    if (!ttsConfig.apiKey) missing.push('MINIMAX_API_KEY (videoTts.minimaxKey / minimaxKey)')
    if (!ttsConfig.voiceId) missing.push('MINIMAX_VOICE_ID (videoTts.minimaxVoiceId)')

    if (missing.length > 0) {
      const blockedReport = {
        status: 'BLOCKED / NOT VERIFIED',
        reason: 'Missing real MiniMax cloned-voice credentials; synthetic WAV cannot substitute for Phase 1A Final Acceptance',
        missing,
        credentials: {
          provider: ttsConfig.provider,
          model: ttsConfig.model,
          apiKeySet: Boolean(ttsConfig.apiKey),
          groupIdSet: Boolean(ttsConfig.groupId),
          voiceIdSet: Boolean(ttsConfig.voiceId),
        },
        articlePath: resolvedArticle?.path ?? (values.article ? resolve(values.article) : null),
        articleChars: resolvedArticle?.chars ?? 0,
        ...(articleResolveError ? { articleWarning: scrubSecrets(articleResolveError.message, secrets) } : {}),
      }
      process.stdout.write(`${JSON.stringify(blockedReport, null, 2)}\n`)
      return { exitCode: 2, report: blockedReport }
    }

    if (articleResolveError) {
      throw articleResolveError
    }

    if (!resolvedArticle) {
      const failReport = {
        status: 'FAIL',
        reason: `未找到字数 >= ${MIN_ARTICLE_CHARS} 的真实文章 Markdown`,
      }
      process.stdout.write(`${JSON.stringify(failReport, null, 2)}\n`)
      return { exitCode: 1, report: failReport }
    }

    tempRoot = await mkdtemp(join(tmpdir(), 'ws-phase1a-final-acceptance-'))
    const outDir = values['out-dir'] ? resolve(values['out-dir']) : join(tempRoot, 'export')

    const preparedSource = await prepareSourceMarkdownWithRealImage({
      resolvedArticle,
      dataDir,
      tempRoot,
    })

    const cliEnv = {
      ...process.env,
      MINIMAX_TTS_API_KEY: ttsConfig.apiKey,
      MINIMAX_VOICE_ID: ttsConfig.voiceId,
      ...(ttsConfig.groupId ? { MINIMAX_GROUP_ID: ttsConfig.groupId } : {}),
    }

    // 1. derive video --prompt-only 获取真实段落与图片候选
    const promptIo = makeBufferedIo(cliEnv)
    const promptCode = await runCli([
      'derive', 'video', preparedSource.markdownPath,
      '--narrative', 'experiment-review',
      '--duration', String(TARGET_DURATION_SEC),
      '--aspect', '3:4',
      '--prompt-only',
      '--data-dir', tempRoot,
      '--json',
    ], promptIo)
    if (promptCode !== 0) {
      throw new Error(`derive video --prompt-only failed (${promptCode}): ${promptIo.read().out || promptIo.read().err}`)
    }
    const promptRes = JSON.parse(promptIo.read().out)

    // 2. 构造真实溯源的 ~60s 导演脚本并执行 derive video apply（固化真实图片至 video_works/<workId>/assets/）
    const directorScript = buildGroundedSixtySecondDirectorScript({
      extractedBlocks: promptRes.extractedBlocks,
      availableImages: promptRes.availableImages,
      title: preparedSource.title,
      preferredImageAlt: preparedSource.preferredImageAlt,
    })
    const directorPath = join(tempRoot, 'director.json')
    await writeFile(directorPath, JSON.stringify(directorScript, null, 2), 'utf8')

    const applyIo = makeBufferedIo(cliEnv)
    const applyCode = await runCli([
      'derive', 'video', 'apply', preparedSource.markdownPath, directorPath,
      '--narrative', 'experiment-review',
      '--duration', String(TARGET_DURATION_SEC),
      '--aspect', '3:4',
      '--data-dir', tempRoot,
      '--json',
    ], applyIo)
    if (applyCode !== 0) {
      throw new Error(`derive video apply failed (${applyCode}): ${applyIo.read().out || applyIo.read().err}`)
    }
    const applyRes = JSON.parse(applyIo.read().out)
    const { workId } = applyRes

    // 3. derive video render --dry-run 校验内容门禁与配音成本预估
    const dryIo = makeBufferedIo(cliEnv)
    const dryCode = await runCli([
      'derive', 'video', 'render', workId,
      '--dry-run',
      '--data-dir', tempRoot,
      '--json',
    ], dryIo)
    if (dryCode !== 0) {
      throw new Error(`derive video render --dry-run blocked (${dryCode}): ${dryIo.read().out || dryIo.read().err}`)
    }
    const dryRes = JSON.parse(dryIo.read().out)

    // 4. derive video render 完整执行真实 MiniMax TTS + 校准 + 桌面端渲染
    const renderIo = makeBufferedIo(cliEnv)
    const renderCode = await runCli([
      'derive', 'video', 'render', workId,
      '--out-dir', outDir,
      '--data-dir', tempRoot,
      '--json',
    ], renderIo)
    if (renderCode !== 0) {
      throw new Error(`derive video render failed (${renderCode}): ${renderIo.read().out || renderIo.read().err}`)
    }
    const renderRes = JSON.parse(renderIo.read().out)
    const mp4Path = renderRes.render.mp4Path

    // 5. 逐项验收输出 MP4（容器流、帧数、时长窗口、真实语音能量、media-focus 截图渲染、锁定事实门禁）
    const ffmpegPath = await findFfmpeg()
    const probe = await probeMp4Streams(mp4Path)
    const audioEnergy = await measureAudioEnergyDb(ffmpegPath, mp4Path)

    const workProject = JSON.parse(await readFile(join(tempRoot, 'video_works', workId, 'project.json'), 'utf8'))
    const mediaFocusScene = workProject.scenes.find(s => s.templateId === 'media-focus')
    let mediaFocusMidFrame = Math.floor(probe.frameCount / 2)
    if (mediaFocusScene) {
      const midSec = Number(mediaFocusScene.computedStartSec || 0) + Number(mediaFocusScene.localDuration || 2) / 2
      mediaFocusMidFrame = Math.min(Math.max(0, Math.round(midSec * 24)), Math.max(0, probe.frameCount - 1))
    }
    const mediaFocusCheck = await verifyMediaFocusFrameRendered(ffmpegPath, mp4Path, {
      frameIndex: mediaFocusMidFrame,
      width: probe.width,
      height: probe.height,
    })

    const failures = []
    if (probe.videoCodec !== 'h264') failures.push(`videoCodec=${probe.videoCodec}, expected h264`)
    if (probe.audioCodec !== 'aac') failures.push(`audioCodec=${probe.audioCodec}, expected aac`)
    if (probe.width !== 1080 || probe.height !== 1440) failures.push(`resolution=${probe.width}x${probe.height}, expected 1080x1440`)
    if (Math.abs(probe.fps - 24) > 0.05) failures.push(`fps=${probe.fps}, expected 24`)
    if (probe.frameCount !== renderRes.render.frameCount) {
      failures.push(`frameCount mismatch: ffprobe=${probe.frameCount}, renderer=${renderRes.render.frameCount}`)
    }
    if (probe.durationSec < MIN_DURATION_SEC || probe.durationSec > MAX_DURATION_SEC) {
      failures.push(`durationSec=${probe.durationSec} outside target window ${MIN_DURATION_SEC}-${MAX_DURATION_SEC}s`)
    }
    if (audioEnergy.meanVolumeDb === null || audioEnergy.meanVolumeDb <= -60 || audioEnergy.maxVolumeDb <= -35) {
      failures.push(`audio energy too low / silent: mean=${audioEnergy.meanVolumeDb}dB max=${audioEnergy.maxVolumeDb}dB`)
    }
    if (!mediaFocusCheck.ok) {
      failures.push(`media-focus frame #${mediaFocusCheck.frameIndex} appears blank/uniform (stdDev=${mediaFocusCheck.lumaStdDev}, colors=${mediaFocusCheck.quantizedColorCount})`)
    }
    if (!dryRes.contentGate?.ok || (dryRes.contentGate?.blockers?.length ?? 0) > 0) {
      failures.push('contentGate reported unwaived blockers')
    }
    if ((applyRes.assetCount ?? 0) < 1) {
      failures.push('no materialized article images in assetManifest.original')
    }

    const report = {
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      workId,
      articlePath: resolvedArticle.path,
      articleChars: resolvedArticle.chars,
      imageOrigin: preparedSource.imageOriginNote,
      materializedAssets: applyRes.assetCount,
      mp4Path,
      cleanMp4Path: renderRes.render.cleanMp4Path,
      probe,
      audioEnergy,
      mediaFocusCheck,
      contentGateOk: dryRes.contentGate.ok,
      tts: renderRes.tts,
      calibration: renderRes.calibration,
      ...(failures.length > 0 ? { failures } : {}),
    }

    // 显式指定 --out-dir 时成品已写入外部目录，或断言失败时，均自动回收临时工作区防止 os.tmpdir 堆积
    if (Boolean(values['out-dir']) || failures.length > 0) {
      shouldCleanupTemp = true
    }

    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    return { exitCode: failures.length === 0 ? 0 : 1, report }
  } catch (err) {
    shouldCleanupTemp = true
    const failReport = {
      status: 'FAIL',
      reason: scrubSecrets(err?.message || String(err), secrets),
      articlePath: resolvedArticle?.path ?? null,
      articleChars: resolvedArticle?.chars ?? 0,
    }
    process.stdout.write(`${JSON.stringify(failReport, null, 2)}\n`)
    return { exitCode: 1, report: failReport }
  } finally {
    if (shouldCleanupTemp && tempRoot) {
      await rm(tempRoot, { recursive: true, force: true }).catch(() => {})
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { exitCode } = await runFinalAcceptance()
  process.exitCode = exitCode
}
