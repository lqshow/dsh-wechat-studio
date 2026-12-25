// 独立视频派生 CLI（wechat-studio derive video / apply / waive / render）：
// 复用 VideoWorkStore、content-rules、video-director、video-tts、video-timing、video-desktop-render。
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { cleanImportedMarkdown, splitMarkdown } from './article.js'
import { createWaiverRecord, evaluateVideoContentGate } from './content-rules.js'
import { resolveSponsoredBrief } from './prep.js'
import { readSettings, resolveVideoTtsConfig } from './settings.js'
import { Store } from './store.js'
import { renderVideoWorkDesktop } from './video-desktop-render.js'
import {
  extractArticleImageCandidates,
  generateVideoDirectorDraft,
  materializeDirectorWork,
  parseAndValidateDirectorOutput,
  prepareVideoDirectorPrompt,
} from './video-director.js'
import { DEFAULT_NARRATIVE_TEMPLATE_ID, NARRATIVE_TEMPLATE_IDS } from './video-narrative.js'
import { DEFAULT_VIDEO_ASPECT_RATIO, DEFAULT_VIDEO_STYLE_PACK_ID, VIDEO_ASPECT_DIMENSIONS, VIDEO_STYLE_PACKS } from './video-style-packs.js'
import { evaluateDurationCalibration, recomputeWorkTimeline } from './video-timing.js'
import { estimateTtsCost, synthesizeWorkAudio } from './video-tts.js'
import { VideoWorkStore } from './video-work-store.js'
import { readStyleState } from './writing-style.js'

const VALID_ASPECT_RATIOS = Object.keys(VIDEO_ASPECT_DIMENSIONS)
const VALID_STYLE_PACKS = Object.keys(VIDEO_STYLE_PACKS)

export const VIDEO_VALUE_FLAGS = Object.freeze([
  '--narrative',
  '--duration',
  '--aspect',
  '--angle',
  '--style-pack',
  '--only-scene',
  '--rule',
  '--scene',
  '--match',
  '--reason',
])

export const VIDEO_DERIVE_HELP = `用法:
  wechat-studio derive video <articleId|file.md|-> [--narrative ${NARRATIVE_TEMPLATE_IDS.join('|')}] [--duration 60] [--aspect ${VALID_ASPECT_RATIOS.join('|')}] [--angle <text>] [--bag <bagId>] [--prompt-only] [--json]
  wechat-studio derive video apply <articleId|file.md|-> <script.json|-> [--narrative <id>] [--duration 60] [--aspect ${VALID_ASPECT_RATIOS.join('|')}] [--style-pack <id>] [--bag <bagId>] [--partner <name>] [--must-include <csv>] [--taboo <csv>] [--json]
  wechat-studio derive video waive <workId> --rule <ruleId> [--scene <sceneId>] --match <text> --reason <text> [--json]
  wechat-studio derive video render <workId> [--out-dir <dir>] [--only-scene <id>] [--dry-run] [--no-subtitles] [--json]
说明:
  将公众号文章或本地 Markdown 转为独立视频作品（VideoWork），固化原稿截图素材、执行内容与锁定事实门禁、登记可审计豁免并执行桌面端渲染导出。
常用选项:
  --narrative <id>           叙事结构模板（${NARRATIVE_TEMPLATE_IDS.join(' / ')}，默认 ${DEFAULT_NARRATIVE_TEMPLATE_ID}）
  --duration <sec>           目标视频时长（秒，默认 60）
  --aspect <ratio>           画幅比例（${VALID_ASPECT_RATIOS.join(' / ')}，默认 ${DEFAULT_VIDEO_ASPECT_RATIO}）
  --style-pack <id>          视觉风格包（${VALID_STYLE_PACKS.join(' / ')}，默认 ${DEFAULT_VIDEO_STYLE_PACK_ID}）
  --prompt-only              零密钥模式：输出导演编排提示词、段落列表与可用图片候选
  --rule / --scene / --match / --reason
                             登记可审计豁免（绑定当前 targetHash，改稿后自动失效）
  --out-dir <dir>            视频导出目录（默认写入 .video-exports/<workId>/<timestamp>/）
  --only-scene <id>          仅渲染指定镜头（单镜缓存加速）
  --dry-run                  仅执行内容门禁与 TTS 成本预估，不发起付费配音或渲染
  --data-dir <path>          指定工作区目录
  --json                     输出单行结构化 JSON`

function splitCsvList(value) {
  if (Array.isArray(value)) return value.map(item => String(item ?? '').trim()).filter(Boolean)
  if (typeof value !== 'string') return []
  return value.split(/[,，\n]/).map(item => item.trim()).filter(Boolean)
}

function mergeSponsoredBriefs(...briefs) {
  let partner = ''
  let sellingPoints = ''
  const mustInclude = []
  const taboo = []
  for (const brief of briefs) {
    if (!brief || typeof brief !== 'object') continue
    if (typeof brief.partner === 'string' && brief.partner.trim()) {
      partner = brief.partner.trim()
    }
    if (typeof brief.sellingPoints === 'string' && brief.sellingPoints.trim()) {
      sellingPoints = brief.sellingPoints.trim()
    }
    for (const item of splitCsvList(brief.mustInclude)) {
      if (!mustInclude.includes(item)) mustInclude.push(item)
    }
    for (const item of splitCsvList(brief.taboo)) {
      if (!taboo.includes(item)) taboo.push(item)
    }
  }
  if (!partner && !sellingPoints && mustInclude.length === 0 && taboo.length === 0) {
    return null
  }
  return { partner, sellingPoints, mustInclude, taboo }
}

function validateNarrative(value, UsageError) {
  const id = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_NARRATIVE_TEMPLATE_ID
  if (!NARRATIVE_TEMPLATE_IDS.includes(id)) {
    throw new UsageError(`不支持的叙事模板：${id}（可选：${NARRATIVE_TEMPLATE_IDS.join(', ')}）`)
  }
  return id
}

function validateDuration(value, UsageError) {
  if (value === undefined || value === null || value === '') return 60
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new UsageError(`无效的视频时长 --duration：${value}（必须为正数秒）`)
  }
  return parsed
}

function validateAspect(value, UsageError) {
  const ratio = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_VIDEO_ASPECT_RATIO
  if (!VALID_ASPECT_RATIOS.includes(ratio)) {
    throw new UsageError(`不支持的视频画幅 --aspect：${ratio}（可选：${VALID_ASPECT_RATIOS.join(', ')}）`)
  }
  return ratio
}

function validateStylePack(value, UsageError) {
  const id = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_VIDEO_STYLE_PACK_ID
  if (!VALID_STYLE_PACKS.includes(id)) {
    throw new UsageError(`不支持的视频风格包 --style-pack：${id}（可选：${VALID_STYLE_PACKS.join(', ')}）`)
  }
  return id
}

function roundMs(value) {
  const n = Math.round(Number(value) * 1000) / 1000
  return Object.is(n, -0) ? 0 : n
}

/**
 * 过滤掉磁盘上不存在或不可读的图片候选，并按顺序确定性重编号为 img_01, img_02, ...，
 * 确保 --prompt-only 与 apply 仅暴露可真实固化的图片素材且编号完全一致。
 */
export function filterReadableImageCandidates(rawImages) {
  const list = Array.isArray(rawImages) ? rawImages : []
  const readable = list.filter(img => {
    if (!img || typeof img !== 'object') return false
    if (img.bytes instanceof Uint8Array || Buffer.isBuffer(img.bytes)) {
      return img.bytes.byteLength > 0
    }
    if (typeof img.dataUrl === 'string' && img.dataUrl.length > 0) {
      return true
    }
    if (typeof img.absPath === 'string' && img.absPath.trim().length > 0) {
      return existsSync(img.absPath)
    }
    return false
  })
  return readable.map((img, idx) => ({
    ...img,
    id: `img_${String(idx + 1).padStart(2, '0')}`,
  }))
}

/**
 * 将校准后的场景台词时间（startLocalSec / endLocalSec）同步回 TTS audioClips[].segments[]，
 * 避免 tune-pauses 调整停顿后 project.json 中的 audioClips 片段时间戳与 scenes.lines 漂移。
 */
export function syncTtsAudioClipsFromScenes(work) {
  if (!work || typeof work !== 'object') return work
  const scenes = Array.isArray(work.scenes) ? work.scenes : []
  const sceneById = new Map(scenes.map(scene => [scene.id, scene]))
  const existingClips = Array.isArray(work.audioClips) ? work.audioClips : []

  const syncedClips = existingClips.map(clip => {
    if (!clip || clip.source !== 'tts') return structuredClone(clip)
    const scene = sceneById.get(clip.sceneId)
    if (!scene) return structuredClone(clip)
    const lineById = new Map((Array.isArray(scene.lines) ? scene.lines : []).map(line => [line.id, line]))
    const prevSegments = Array.isArray(clip.segments) ? clip.segments : []
    const segments = prevSegments.map(seg => {
      const line = lineById.get(seg?.lineId)
      if (!line) return structuredClone(seg)
      return {
        ...structuredClone(seg),
        start: roundMs(line.startLocalSec ?? seg.start ?? 0),
        end: roundMs(line.endLocalSec ?? seg.end ?? 0),
        audioHash: line.audioHash ?? seg.audioHash ?? null,
        audioPath: line.audioPath ?? seg.audioPath ?? null,
      }
    })
    const durationSec = roundMs(
      segments.reduce((sum, seg) => sum + Math.max(0, Number(seg.end) - Number(seg.start)), 0),
    )
    return {
      ...structuredClone(clip),
      durationSec,
      segments,
    }
  })

  return {
    ...work,
    audioClips: syncedClips,
  }
}

async function resolveTargetArticleAndAssets(input, dataDir, io, { UsageError, readTextFile, openPrepStore }) {
  const articleStore = new Store(dataDir)
  const prepStore = openPrepStore(dataDir)
  const [articleState, prepState] = await Promise.all([articleStore.read(), prepStore.read()])

  if (input !== '-') {
    const existing = (articleState.articles ?? []).find(a => a.id === input)
    if (existing) {
      const images = filterReadableImageCandidates(extractArticleImageCandidates({
        article: existing,
        imageLibraryRoot: dataDir,
      }))
      const sponsoredBrief = resolveSponsoredBrief(existing, prepState)
      return {
        article: existing,
        markdownText: null,
        baseDir: null,
        sourceRef: { type: 'article', id: existing.id, title: existing.title || '未命名文章' },
        sponsoredBrief,
        images,
      }
    }
  }

  const rawMarkdown = await readTextFile(input, 'Markdown 文件或稿件 ID', io)
  if (!rawMarkdown.trim()) {
    throw new UsageError('Markdown 内容为空。')
  }
  const cleaned = cleanImportedMarkdown(rawMarkdown)
  const parsed = splitMarkdown(cleaned)
  const title = parsed.title || (input === '-' ? '未命名文章' : basename(input, '.md'))
  // 使用确定性块 ID（b_01, b_02, ...），确保 derive video --prompt-only 与 derive video apply 跨进程 blockId 完全一致
  const blocks = parsed.blocks.map((text, idx) => ({
    id: `b_${String(idx + 1).padStart(2, '0')}`,
    text,
  }))
  const article = { id: null, title, blocks }
  const baseDir = input === '-' ? null : dirname(resolve(input))
  const images = filterReadableImageCandidates(extractArticleImageCandidates({
    article,
    markdownText: cleaned,
    baseDir,
    imageLibraryRoot: dataDir,
  }))
  const sourceRef = input === '-'
    ? { type: 'stdin', title }
    : { type: 'markdown-file', path: resolve(input), title }

  return {
    article,
    markdownText: cleaned,
    baseDir,
    sourceRef,
    sponsoredBrief: null,
    images,
  }
}

async function resolveFlagSponsoredBrief(dataDir, values, { UsageError, openPrepStore }) {
  let bagBrief = null
  if (values.bag !== undefined) {
    const bagId = values.bag.trim()
    if (!bagId) throw new UsageError('--bag 不能为空。')
    const prepState = await openPrepStore(dataDir).read()
    const bag = (prepState.bags ?? []).find(b => b.id === bagId)
    if (!bag) throw Object.assign(new Error(`找不到选题袋：${bagId}`), { status: 404 })
    bagBrief = resolveSponsoredBrief({ sourceBagId: bag.id }, prepState)
  }
  const flagBrief = mergeSponsoredBriefs({
    partner: values.partner ?? '',
    sellingPoints: values['selling-points'] ?? '',
    mustInclude: values['must-include'] ?? '',
    taboo: values.taboo ?? '',
  })
  return mergeSponsoredBriefs(bagBrief, flagBrief)
}

function attachSponsoredBriefToParsed(parsed, sponsoredBrief) {
  if (!sponsoredBrief || !parsed?.brief) return parsed
  return {
    ...parsed,
    brief: {
      ...parsed.brief,
      ...(sponsoredBrief.partner ? { partner: sponsoredBrief.partner } : {}),
      ...(sponsoredBrief.sellingPoints ? { sellingPoints: sponsoredBrief.sellingPoints } : {}),
      ...(sponsoredBrief.mustInclude?.length ? { mustInclude: sponsoredBrief.mustInclude } : {}),
      ...(sponsoredBrief.taboo?.length ? { taboo: sponsoredBrief.taboo } : {}),
    },
  }
}

function formatContentGateHuman(workId, contentGate, costEstimate) {
  const lines = [
    `作品 ${workId} 内容门禁：${contentGate.ok ? '通过' : `阻断（${contentGate.blockers.length} 项未豁免）`}`,
  ]
  if (costEstimate) {
    lines.push(
      `配音预估：共 ${costEstimate.totalLines} 句（${costEstimate.totalChars} 字），缓存命中 ${costEstimate.cachedLines} 句，待合成 ${costEstimate.uncachedLines} 句（${costEstimate.uncachedChars} 字）`,
    )
  }
  if (contentGate.blockers.length > 0) {
    lines.push('阻断项：')
    for (const blocker of contentGate.blockers) {
      const loc = blocker.sceneId ? `[${blocker.sceneId}] ` : ''
      lines.push(`- (${blocker.ruleId}) ${loc}${blocker.title}`)
    }
  }
  if (contentGate.expiredWaivers.length > 0) {
    lines.push(`已失效豁免：${contentGate.expiredWaivers.length} 条（对应内容已变更，需重新确认或修改文案）`)
  }
  if (contentGate.warnings.length > 0) {
    lines.push(`提醒项（不阻断）：${contentGate.warnings.length} 项`)
  }
  return lines.join('\n')
}

async function resolveRenderSponsoredBrief(work, dataDir, { openPrepStore }) {
  let linkedBrief = null
  if (work?.sourceRef?.type === 'article' && work.sourceRef.id) {
    const [articleState, prepState] = await Promise.all([
      new Store(dataDir).read(),
      openPrepStore(dataDir).read(),
    ])
    const article = (articleState.articles ?? []).find(a => a.id === work.sourceRef.id)
    if (article) {
      linkedBrief = resolveSponsoredBrief(article, prepState)
    }
  }
  return mergeSponsoredBriefs(linkedBrief, work?.brief)
}

async function synthesizeTargetWorkAudio(work, { onlySceneId, cacheDir, dataDir, io }) {
  const ttsOptions = {
    cacheDir,
    root: dataDir,
    env: io.env,
    fetchImpl: io.fetchImpl,
    ...(typeof io.probeDurationImpl === 'function' ? { probeDurationImpl: io.probeDurationImpl } : {}),
  }
  if (!onlySceneId) {
    return synthesizeWorkAudio(work, ttsOptions)
  }
  const targetScene = work.scenes.find(s => s.id === onlySceneId)
  const sliceWork = {
    ...structuredClone(work),
    scenes: [structuredClone(targetScene)],
    audioClips: (work.audioClips ?? []).filter(c => c?.sceneId === onlySceneId),
  }
  const sliceResult = await synthesizeWorkAudio(sliceWork, ttsOptions)
  const updatedScene = sliceResult.work.scenes[0]
  const merged = structuredClone(work)
  merged.scenes = merged.scenes.map(s => (s.id === onlySceneId ? updatedScene : s))
  merged.audioClips = [
    ...(merged.audioClips ?? []).filter(c => c?.sceneId !== onlySceneId),
    ...(sliceResult.audioClips ?? []),
  ]
  const timedWork = recomputeWorkTimeline(merged)
  return {
    work: timedWork,
    audioClips: timedWork.audioClips,
    stats: sliceResult.stats,
  }
}

export async function handleDeriveVideo(rest, io, secrets, helpers) {
  const {
    UsageError,
    parseSubcommandArgs,
    assertPositionals,
    resolveDataDir,
    resolveCtx,
    readTextFile,
    readJsonFile,
    emitSuccess,
    writeLine,
    openPrepStore,
    LLM_OPTIONS,
  } = helpers

  const { values, positionals } = parseSubcommandArgs(rest, {
    ...LLM_OPTIONS,
    narrative: { type: 'string' },
    duration: { type: 'string' },
    aspect: { type: 'string' },
    angle: { type: 'string' },
    'style-pack': { type: 'string' },
    'prompt-only': { type: 'boolean', default: false },
    'out-dir': { type: 'string' },
    'only-scene': { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    'no-subtitles': { type: 'boolean', default: false },
    rule: { type: 'string' },
    scene: { type: 'string' },
    match: { type: 'string' },
    reason: { type: 'string' },
    bag: { type: 'string' },
    partner: { type: 'string' },
    'selling-points': { type: 'string' },
    'must-include': { type: 'string' },
    taboo: { type: 'string' },
  })

  if (values.help || positionals.length === 0) {
    return emitSuccess(io, values.json, { help: VIDEO_DERIVE_HELP }, VIDEO_DERIVE_HELP)
  }

  const dataDir = resolveDataDir(values, io.env)
  const videoStore = new VideoWorkStore(dataDir)
  const subAction = positionals[0]

  // 1. derive video apply <articleId|file.md|-> <script.json|->
  if (subAction === 'apply') {
    const usage = '用法：wechat-studio derive video apply <articleId|file.md|-> <script.json|-> [--narrative <id>] [--duration 60] [--aspect 3:4|9:16|16:9|1:1] [--json]'
    assertPositionals(positionals, 3, usage)
    const targetInput = positionals[1]
    const scriptInput = positionals[2]
    if (!targetInput || !scriptInput) throw new UsageError(usage)
    if (targetInput === '-' && scriptInput === '-') {
      throw new UsageError('文章与导演脚本 JSON 不能同时从标准输入 - 读取。')
    }

    const narrativeTemplateId = validateNarrative(values.narrative, UsageError)
    const targetDurationSec = validateDuration(values.duration, UsageError)
    const aspectRatio = validateAspect(values.aspect, UsageError)
    const stylePackId = validateStylePack(values['style-pack'], UsageError)

    const target = await resolveTargetArticleAndAssets(targetInput, dataDir, io, {
      UsageError,
      readTextFile,
      openPrepStore,
    })
    const flagSponsored = await resolveFlagSponsoredBrief(dataDir, values, { UsageError, openPrepStore })
    const rawDirector = await readJsonFile(scriptInput, '导演脚本 JSON', io)
    if (!rawDirector || typeof rawDirector !== 'object' || Array.isArray(rawDirector)) {
      throw new UsageError('导演脚本必须是一个合法的 JSON 对象。')
    }

    const preparedPrompt = prepareVideoDirectorPrompt({
      article: target.article,
      markdownText: target.markdownText,
      images: target.images,
      narrativeTemplateId,
      targetDurationSec,
      aspectRatio,
      overrideDir: join(dataDir, 'skills'),
    })

    const validated = parseAndValidateDirectorOutput(rawDirector, {
      blocks: preparedPrompt.extractedBlocks,
      images: preparedPrompt.availableImages,
      narrativeTemplateId,
      targetDurationSec,
    })

    const effectiveSponsored = mergeSponsoredBriefs(
      target.sponsoredBrief,
      rawDirector.brief,
      flagSponsored,
    )
    const parsedWithSponsored = attachSponsoredBriefToParsed(validated, effectiveSponsored)

    const work = await materializeDirectorWork({
      store: videoStore,
      workInit: {
        title: target.article?.title || parsedWithSponsored.brief?.angle || '未命名视频',
        sourceRef: target.sourceRef,
        aspectRatio,
        stylePackId,
      },
      parsed: parsedWithSponsored,
      images: preparedPrompt.availableImages,
    })

    const payload = {
      applied: true,
      workId: work.workId,
      rev: work.rev,
      title: work.title,
      aspectRatio: work.aspectRatio,
      stylePackId: work.stylePackId,
      sceneCount: work.scenes.length,
      factCount: work.facts.length,
      assetCount: work.assetManifest.original.length,
      assetManifest: work.assetManifest,
      warnings: validated.warnings,
      work,
    }
    const warnText = validated.warnings.length
      ? `\n提醒：\n${validated.warnings.map(w => `- ${w}`).join('\n')}`
      : ''
    const human = `已固化视频作品：${work.workId}（《${work.title}》，${work.scenes.length} 镜，已固化素材 ${work.assetManifest.original.length} 项）${warnText}`
    return emitSuccess(io, values.json, payload, human)
  }

  // 2. derive video waive <workId> --rule <ruleId> [--scene <sceneId>] --match <text> --reason <text>
  if (subAction === 'waive') {
    const usage = '用法：wechat-studio derive video waive <workId> --rule <ruleId> [--scene <sceneId>] --match <text> --reason <text> [--json]'
    assertPositionals(positionals, 2, usage)
    const workId = positionals[1]
    if (!workId) throw new UsageError(usage)

    const ruleId = typeof values.rule === 'string' ? values.rule.trim() : ''
    const sceneId = typeof values.scene === 'string' && values.scene.trim() ? values.scene.trim() : null
    const matchedText = typeof values.match === 'string' ? values.match : ''
    const reason = typeof values.reason === 'string' ? values.reason.trim() : ''

    if (!ruleId) throw new UsageError(`缺少必填参数 --rule。${usage}`)
    if (!matchedText.trim()) throw new UsageError(`缺少必填参数 --match。${usage}`)
    if (!reason) throw new UsageError(`缺少必填参数 --reason（可审计豁免必须填写理由）。${usage}`)

    const work = await videoStore.get(workId)
    if (sceneId && !work.scenes.some(scene => scene.id === sceneId)) {
      throw new UsageError(`视频作品 ${workId} 中不存在场景：${sceneId}`)
    }

    const waiver = createWaiverRecord({
      ruleId,
      sceneId,
      matchedText,
      reason,
      work,
    })
    const updated = await videoStore.addWaiver(workId, waiver, { expectedRev: work.rev })
    const payload = {
      workId: updated.workId,
      rev: updated.rev,
      waiver,
      waiverCount: updated.qaWaivers.length,
    }
    const loc = sceneId ? `（场景 ${sceneId}）` : '（作品级）'
    const human = `已登记豁免记录 ${waiver.id}：${ruleId}${loc} · 匹配「${matchedText}」· 理由：${reason}`
    return emitSuccess(io, values.json, payload, human)
  }

  // 3. derive video render <workId> [--out-dir <dir>] [--only-scene <id>] [--dry-run] [--no-subtitles]
  if (subAction === 'render') {
    const usage = '用法：wechat-studio derive video render <workId> [--out-dir <dir>] [--only-scene <id>] [--dry-run] [--no-subtitles] [--json]'
    assertPositionals(positionals, 2, usage)
    const workId = positionals[1]
    if (!workId) throw new UsageError(usage)

    const onlySceneId = typeof values['only-scene'] === 'string' && values['only-scene'].trim()
      ? values['only-scene'].trim()
      : null

    const [work, settings] = await Promise.all([
      videoStore.get(workId),
      readSettings(dataDir),
    ])

    if (onlySceneId && !work.scenes.some(scene => scene.id === onlySceneId)) {
      throw new UsageError(`视频作品 ${workId} 中不存在场景：${onlySceneId}`)
    }

    const sponsoredBrief = await resolveRenderSponsoredBrief(work, dataDir, { openPrepStore })
    const contentGate = evaluateVideoContentGate(work, {
      sponsoredBrief,
      customWords: settings.preflightWords,
      fixedLines: settings.fixedLines,
    })

    const cacheDir = videoStore.cacheDirFor(work.workId)
    const workForEstimate = onlySceneId
      ? {
        ...work,
        scenes: work.scenes.filter(s => s.id === onlySceneId),
      }
      : work
    const costEstimate = await estimateTtsCost(workForEstimate, {
      cacheDir,
      root: dataDir,
      env: io.env,
    })

    if (values['dry-run']) {
      const human = formatContentGateHuman(work.workId, contentGate, costEstimate)
      if (!contentGate.ok) {
        if (values.json) {
          writeLine(io.stdout, JSON.stringify({
            ok: false,
            code: 'CONTENT_GATE_BLOCKED',
            dryRun: true,
            workId: work.workId,
            costEstimate,
            contentGate,
          }))
        } else {
          writeLine(io.stderr, human)
        }
        return 1
      }
      return emitSuccess(io, values.json, {
        dryRun: true,
        workId: work.workId,
        costEstimate,
        contentGate,
      }, human)
    }

    // 正式配音与渲染前强制过门禁，避免未豁免阻断项浪费付费 TTS 额度
    if (!contentGate.ok) {
      const human = formatContentGateHuman(work.workId, contentGate, costEstimate)
      if (values.json) {
        writeLine(io.stdout, JSON.stringify({
          ok: false,
          code: 'CONTENT_GATE_BLOCKED',
          dryRun: false,
          workId: work.workId,
          costEstimate,
          contentGate,
        }))
      } else {
        writeLine(io.stderr, human)
      }
      return 1
    }

    const ttsConfig = resolveVideoTtsConfig(settings, io.env)
    if (ttsConfig.apiKey) secrets.push(ttsConfig.apiKey)
    if (ttsConfig.groupId) secrets.push(ttsConfig.groupId)

    const ttsResult = await synthesizeTargetWorkAudio(work, {
      onlySceneId,
      cacheDir,
      dataDir,
      io,
    })

    const calibration = evaluateDurationCalibration(ttsResult.work, {
      targetDurationSec: ttsResult.work.brief?.targetDurationSec,
    })
    const finalTimedWork = (!onlySceneId && calibration.band === 'tune-pauses' && calibration.adjustedWork)
      ? syncTtsAudioClipsFromScenes(calibration.adjustedWork)
      : ttsResult.work

    const savedWork = await videoStore.update(
      work.workId,
      {
        scenes: finalTimedWork.scenes,
        audioClips: finalTimedWork.audioClips,
      },
      { expectedRev: work.rev },
    )

    const renderFn = typeof io.renderVideoWorkDesktopImpl === 'function'
      ? io.renderVideoWorkDesktopImpl
      : renderVideoWorkDesktop
    const renderResult = await renderFn({
      work: savedWork,
      store: videoStore,
      outDir: values['out-dir'] || undefined,
      onlySceneId,
      showSubtitles: !values['no-subtitles'],
    })

    const payload = {
      dryRun: false,
      workId: savedWork.workId,
      rev: savedWork.rev,
      costEstimate,
      contentGate,
      tts: ttsResult.stats,
      calibration: {
        targetSec: calibration.targetSec,
        actualSec: calibration.actualSec,
        deviationRatio: calibration.deviationRatio,
        band: calibration.band,
        suggestions: calibration.suggestions,
      },
      render: renderResult,
    }
    const human = [
      `视频渲染完成：${renderResult.mp4Path}`,
      `时长：${renderResult.durationSec}s（${renderResult.width}×${renderResult.height} @ ${renderResult.fps}fps，共 ${renderResult.frameCount} 帧）`,
      `配音：命中缓存 ${ttsResult.stats.cacheHits} 句，新合成 ${ttsResult.stats.synthesized} 句；校准档位：${calibration.band}`,
    ].join('\n')
    return emitSuccess(io, values.json, payload, human)
  }

  // 4. derive video <articleId|file.md|-> [--narrative ...] [--duration ...] [--aspect ...] [--prompt-only]
  const usage = '用法：wechat-studio derive video <articleId|file.md|-> [--narrative experiment-review|opinion-punch|tutorial-walkthrough] [--duration 60] [--aspect 3:4|9:16|16:9|1:1] [--prompt-only] [--json]'
  assertPositionals(positionals, 1, usage)
  const targetInput = positionals[0]
  if (!targetInput) throw new UsageError(usage)

  const narrativeTemplateId = validateNarrative(values.narrative, UsageError)
  const targetDurationSec = validateDuration(values.duration, UsageError)
  const aspectRatio = validateAspect(values.aspect, UsageError)
  const stylePackId = validateStylePack(values['style-pack'], UsageError)
  const angleHint = typeof values.angle === 'string' ? values.angle.trim() : ''

  const [target, flagSponsored, writingStyle] = await Promise.all([
    resolveTargetArticleAndAssets(targetInput, dataDir, io, { UsageError, readTextFile, openPrepStore }),
    resolveFlagSponsoredBrief(dataDir, values, { UsageError, openPrepStore }),
    readStyleState(dataDir).catch(() => null),
  ])
  const effectiveSponsored = mergeSponsoredBriefs(target.sponsoredBrief, flagSponsored)

  if (values['prompt-only']) {
    const prepared = prepareVideoDirectorPrompt({
      article: target.article,
      markdownText: target.markdownText,
      images: target.images,
      writingStyle,
      sponsoredBrief: effectiveSponsored,
      narrativeTemplateId,
      targetDurationSec,
      aspectRatio,
      angleHint,
      overrideDir: join(dataDir, 'skills'),
    })
    const safeImages = prepared.availableImages.map(img => ({
      id: img.id,
      alt: img.alt,
      sourceType: img.sourceType,
      ...(img.blockId ? { blockId: img.blockId } : {}),
    }))
    const payload = {
      promptOnly: true,
      sourceRef: target.sourceRef,
      narrativeTemplateId: prepared.narrativeTemplateId,
      targetDurationSec: prepared.targetDurationSec,
      aspectRatio: prepared.aspectRatio,
      budget: prepared.budget,
      availableImages: safeImages,
      extractedBlocks: prepared.extractedBlocks,
      system: prepared.system,
      user: prepared.user,
    }
    return emitSuccess(io, values.json, payload, `${prepared.system}\n\n---\n\n${prepared.user}`)
  }

  const ctx = resolveCtx(io, values, secrets)
  const draft = await generateVideoDirectorDraft(ctx, {
    article: target.article,
    markdownText: target.markdownText,
    images: target.images,
    writingStyle,
    sponsoredBrief: effectiveSponsored,
    narrativeTemplateId,
    targetDurationSec,
    aspectRatio,
    angleHint,
    root: dataDir,
  })

  const parsedWithSponsored = attachSponsoredBriefToParsed(draft, effectiveSponsored)
  const work = await materializeDirectorWork({
    store: videoStore,
    workInit: {
      title: target.article?.title || parsedWithSponsored.brief?.angle || '未命名视频',
      sourceRef: target.sourceRef,
      aspectRatio,
      stylePackId,
    },
    parsed: parsedWithSponsored,
    images: draft.images,
  })

  const payload = {
    workId: work.workId,
    rev: work.rev,
    title: work.title,
    aspectRatio: work.aspectRatio,
    stylePackId: work.stylePackId,
    narrativeTemplateId: draft.prompt.narrativeTemplateId,
    targetDurationSec: draft.prompt.targetDurationSec,
    sceneCount: work.scenes.length,
    factCount: work.facts.length,
    assetCount: work.assetManifest.original.length,
    assetManifest: work.assetManifest,
    warnings: draft.warnings,
    work,
  }
  const warnText = draft.warnings.length
    ? `\n提醒：\n${draft.warnings.map(w => `- ${w}`).join('\n')}`
    : ''
  const human = `已生成并固化视频作品：${work.workId}（《${work.title}》，${work.scenes.length} 镜，已固化素材 ${work.assetManifest.original.length} 项）${warnText}`
  return emitSuccess(io, values.json, payload, human)
}
