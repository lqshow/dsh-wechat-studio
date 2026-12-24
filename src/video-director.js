// 文章理解、导演编排提示词构造、结构化输出校验与作品素材自包含固化（Article-to-Video Director Pipeline）。
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { callModel, extractJson, loadSkill } from './ai.js'
import { parseMarkdownGallery, plainOf, splitMarkdown } from './article.js'
import { sha256Hex } from './content-rules.js'
import { portableBlocks } from './derive-markdown.js'
import { parseDataImageUri } from './derive-shared.js'
import { feishuImageUrls, markdownImageDestinations } from './markdown-images.js'
import {
  DEFAULT_NARRATIVE_TEMPLATE_ID,
  NARRATIVE_TEMPLATES,
  PHASE1A_BLOCK_TEMPLATES,
  allocateDurationBudget,
  getNarrativeTemplate,
} from './video-narrative.js'
import {
  DEFAULT_SCENE_LOCKS,
  createVideoFact,
  createVideoLine,
  createVideoScene,
} from './video-work-model.js'
import { readStyleState } from './writing-style.js'

const BUNDLED_SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')
const MAX_DIRECTOR_INPUT_CHARS = 30_000
const PHASE1A_TEMPLATE_SET = new Set(PHASE1A_BLOCK_TEMPLATES)
const VALID_ASPECT_RATIOS = new Set(['3:4', '9:16', '16:9', '1:1'])
const SUPPORTED_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])
const MIME_TO_EXT = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
})
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const EXACT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STUDIO_MEDIA_ROUTE_RE = /^\/?wechat-studio\/(library\/(?:file|image)|cover\/image|inline-diagrams\/image|prep\/assets)(?:\?(.*))?$/i

// 与 content-rules.js 对齐的中文非数值惯用语剔除，确保「一般/一定/一直/千万」等不误判为数字事实
const CN_NON_NUMERIC_IDIOMS_RE = /(?<![零〇一二两三四五六七八九十百千万亿])(?:一般|一定|一起|一直|一样|一下|一切|一致|一贯|一再|一味|一概|一律|一面|一边|一开始|一方面|一点(?![零〇一二三四五六七八九]))|统一|唯一|单一|(?<![零〇一二两三四五六七八九十百千万亿])十分(?!钟|之)|十足|(?<![零〇一二两三四五六七八九十百])千万|(?<![零〇一二两三四五六七八九十百千])万一(?![十百千])|(?<![零〇一二两三四五六七八九十百千])万分|百般|千方百计/g
const ARABIC_UNIT_SUFFIX_RE = /^(?:ms|s|min|h|hr|hz|fps|px|kb|mb|gb|tb|k|m|b|g|t|x)(?![a-z0-9_])/i

let cachedBundledVideoSkill = null

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function stripFrontmatter(raw) {
  return String(raw ?? '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
}

function loadVideoSkillSync(overrideDir = null) {
  if (overrideDir) {
    const customPath = join(overrideDir, 'repurpose-video.md')
    if (existsSync(customPath)) {
      return stripFrontmatter(readFileSync(customPath, 'utf8'))
    }
  }
  if (cachedBundledVideoSkill === null) {
    const bundledPath = join(BUNDLED_SKILLS_DIR, 'repurpose-video.md')
    cachedBundledVideoSkill = existsSync(bundledPath)
      ? stripFrontmatter(readFileSync(bundledPath, 'utf8'))
      : ''
  }
  return cachedBundledVideoSkill
}

function cleanStr(value, maxLen = 2000) {
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n?/g, '\n').trim().slice(0, maxLen)
}

function toStringList(value, maxItems = 40) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  for (const item of value) {
    const s = cleanStr(typeof item === 'string' ? item : String(item ?? ''), 300)
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
    if (out.length >= maxItems) break
  }
  return out
}

function normalizeWhitespace(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

function safeDecodeUri(raw) {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function cleanAlt(caption, fallbackOrigin = '') {
  const trimmed = cleanStr(caption, 160)
  if (trimmed) return trimmed
  if (fallbackOrigin && !fallbackOrigin.startsWith('data:')) {
    const base = basename(fallbackOrigin.split(/[?#]/)[0])
    const noExt = base.replace(/\.[a-z0-9]{1,8}$/i, '').trim()
    if (noExt) return noExt.slice(0, 120)
  }
  return '文章配图'
}

function resolveScopedUuidPath(root, subdir, uuid, { preferredExt = '', allowRootFallback = false } = {}) {
  const cleanId = typeof uuid === 'string' ? uuid.trim().toLowerCase() : ''
  if (!root || !EXACT_UUID_RE.test(cleanId)) return null
  const exts = []
  const normPref = typeof preferredExt === 'string' ? preferredExt.trim().replace(/^\.+/, '').toLowerCase() : ''
  if (SUPPORTED_IMAGE_EXTS.has(normPref)) exts.push(normPref)
  for (const ext of ['png', 'jpeg', 'jpg', 'webp', 'gif']) {
    if (!exts.includes(ext)) exts.push(ext)
  }
  const dirs = subdir ? [join(root, subdir)] : [root]
  if (allowRootFallback && subdir) dirs.push(root)
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, `${cleanId}.${ext}`)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

/**
 * 判断候选图片是否可被固化到 `video_works/<workId>/assets/`（必须具备可读本地路径、有效 dataUrl 或内存字节）。
 */
export function isMaterializableImageCandidate(img) {
  if (!img || typeof img !== 'object') return false
  if (img.bytes instanceof Uint8Array || Buffer.isBuffer(img.bytes)) {
    return img.bytes.byteLength > 0
  }
  if (typeof img.dataUrl === 'string' && parseDataImageUri(img.dataUrl)) {
    return true
  }
  if (typeof img.absPath === 'string' && img.absPath.trim().length > 0) {
    return true
  }
  return false
}

function resolveLocalImageCandidate(src, { baseDir, imageLibraryRoot }) {
  const trimmed = String(src ?? '').trim()
  if (!trimmed) return null

  if (/^data:image\//i.test(trimmed)) {
    const parsed = parseDataImageUri(trimmed)
    if (!parsed) return null
    return {
      sourceType: 'data-url',
      sourceOrigin: 'inline-data-url',
      dataUrl: `data:${parsed.mediaType};base64,${parsed.data}`,
    }
  }

  if (/^file:\/\//i.test(trimmed)) {
    try {
      const absPath = fileURLToPath(trimmed)
      return { sourceType: 'local-file', sourceOrigin: trimmed, absPath }
    } catch {
      return null
    }
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return { sourceType: 'remote-url', sourceOrigin: trimmed }
  }

  // 真实成稿台内部素材路由（对齐 src/newspic-migrate.js）：
  // - wechat-studio/library/file?id=<uuid>（兼容 library/image 别名）→ <root>/images/<uuid>.<ext>
  // - wechat-studio/cover/image?id=<articleId>&asset=<uuid> → <root>/covers/<asset>.<ext>
  // - wechat-studio/inline-diagrams/image?id=<articleId>&diagram=<diagramId>&asset=<uuid> → <root>/inline-images/<asset>.<ext>
  // - wechat-studio/prep/assets?id=<uuid>&ext=<ext> → <root>/prep-assets/<uuid>.<ext>
  const studioMatch = STUDIO_MEDIA_ROUTE_RE.exec(trimmed)
  if (studioMatch) {
    const route = studioMatch[1].toLowerCase()
    const query = new URLSearchParams(String(studioMatch[2] ?? '').replace(/&amp;/g, '&'))
    if (route === 'library/file' || route === 'library/image') {
      const id = query.get('id') ?? ''
      const absPath = resolveScopedUuidPath(imageLibraryRoot, 'images', id, { allowRootFallback: true })
      return {
        sourceType: 'image-library',
        sourceOrigin: trimmed,
        ...(absPath ? { absPath } : {}),
      }
    }
    if (route === 'cover/image') {
      const assetId = query.get('asset') ?? ''
      const absPath = resolveScopedUuidPath(imageLibraryRoot, 'covers', assetId)
      return {
        sourceType: 'cover',
        sourceOrigin: trimmed,
        ...(absPath ? { absPath } : {}),
      }
    }
    if (route === 'inline-diagrams/image') {
      const assetId = query.get('asset') ?? ''
      const absPath = resolveScopedUuidPath(imageLibraryRoot, 'inline-images', assetId)
      return {
        sourceType: 'inline-diagram',
        sourceOrigin: trimmed,
        ...(absPath ? { absPath } : {}),
      }
    }
    if (route === 'prep/assets') {
      const assetId = query.get('id') ?? ''
      const extHint = query.get('ext') ?? ''
      const absPath = resolveScopedUuidPath(imageLibraryRoot, 'prep-assets', assetId, { preferredExt: extHint })
      return {
        sourceType: 'prep-asset',
        sourceOrigin: trimmed,
        ...(absPath ? { absPath } : {}),
      }
    }
  }

  // 其他未识别的 wechat-studio/ 内部路由绝不回落为 POSIX 绝对路径
  if (/^\/?wechat-studio\//i.test(trimmed)) {
    return { sourceType: 'studio-unresolved', sourceOrigin: trimmed }
  }

  // 相对/绝对本地文件路径
  const pathPart = trimmed.split(/[?#]/)[0]
  const decodedPart = safeDecodeUri(pathPart)

  if (isAbsolute(pathPart) || isAbsolute(decodedPart)) {
    const rawAbs = resolve(pathPart)
    const decodedAbs = resolve(decodedPart)
    const absPath = existsSync(rawAbs) ? rawAbs : (existsSync(decodedAbs) ? decodedAbs : decodedAbs)
    return { sourceType: 'local-file', sourceOrigin: trimmed, absPath }
  }

  // 先查 baseDir，再回退查 imageLibraryRoot 对应子目录
  if (baseDir) {
    const rawAbs = resolve(baseDir, pathPart)
    const decodedAbs = resolve(baseDir, decodedPart)
    if (existsSync(rawAbs)) return { sourceType: 'local-file', sourceOrigin: trimmed, absPath: rawAbs }
    if (existsSync(decodedAbs)) return { sourceType: 'local-file', sourceOrigin: trimmed, absPath: decodedAbs }
  }

  if (imageLibraryRoot) {
    const directCandidates = [
      { path: resolve(imageLibraryRoot, pathPart), sourceType: /^prep-assets\//i.test(pathPart) ? 'prep-asset' : 'image-library' },
      { path: resolve(imageLibraryRoot, decodedPart), sourceType: /^prep-assets\//i.test(decodedPart) ? 'prep-asset' : 'image-library' },
      { path: resolve(imageLibraryRoot, 'images', pathPart), sourceType: 'image-library' },
      { path: resolve(imageLibraryRoot, 'images', decodedPart), sourceType: 'image-library' },
    ]
    for (const candidate of directCandidates) {
      if (existsSync(candidate.path)) {
        return { sourceType: candidate.sourceType, sourceOrigin: trimmed, absPath: candidate.path }
      }
    }
    const uuidMatch = UUID_RE.exec(decodedPart)
    if (uuidMatch) {
      const libPath = resolveScopedUuidPath(imageLibraryRoot, 'images', uuidMatch[0], { allowRootFallback: true })
      if (libPath) {
        return { sourceType: 'image-library', sourceOrigin: trimmed, absPath: libPath }
      }
    }
  }

  if (baseDir) {
    return { sourceType: 'local-file', sourceOrigin: trimmed, absPath: resolve(baseDir, decodedPart) }
  }

  return { sourceType: 'local-file', sourceOrigin: trimmed }
}

/**
 * 枚举文章或 Markdown 中真实存在的截图、配图与图库暗房图，赋予稳定候选 ID（img_01, img_02, ...）。
 * @param {{ article?: object | null, markdownText?: string | null, baseDir?: string | null, imageLibraryRoot?: string | null }} [options]
 * @returns {Array<{ id: string, alt: string, sourceType: string, sourceOrigin: string, absPath?: string, dataUrl?: string, blockId?: string }>}
 */
export function extractArticleImageCandidates({
  article = null,
  markdownText = null,
  baseDir = null,
  imageLibraryRoot = null,
  includeUnmaterializable = false,
} = {}) {
  const seen = new Set()
  const rawList = []

  const pushCandidate = (resolved, alt, blockId = null) => {
    if (!resolved) return
    if (!includeUnmaterializable && !isMaterializableImageCandidate(resolved)) return
    const dedupeKey = resolved.absPath || resolved.dataUrl || resolved.sourceOrigin
    if (!dedupeKey || seen.has(dedupeKey)) return
    seen.add(dedupeKey)
    rawList.push({
      alt: cleanAlt(alt, resolved.sourceOrigin),
      sourceType: resolved.sourceType,
      sourceOrigin: resolved.sourceOrigin,
      ...(resolved.absPath ? { absPath: resolved.absPath } : {}),
      ...(resolved.dataUrl ? { dataUrl: resolved.dataUrl } : {}),
      ...(blockId ? { blockId } : {}),
    })
  }

  const feishuCandidates = [
    ...(Array.isArray(article?.blocks) ? article.blocks : []),
    ...(typeof markdownText === 'string' && markdownText.trim() ? [{ text: markdownText }] : []),
  ]
  const feishuSet = new Set(feishuImageUrls(feishuCandidates))

  const scanText = (text, blockId = null) => {
    const raw = String(text ?? '')
    if (!raw.trim()) return
    const gallery = parseMarkdownGallery(raw.trim())
    if (gallery) {
      for (const item of gallery) {
        if (!item?.src || feishuSet.has(item.src)) continue
        pushCandidate(resolveLocalImageCandidate(item.src, { baseDir, imageLibraryRoot }), item.caption, blockId)
      }
      return
    }
    for (const img of markdownImageDestinations(raw)) {
      if (!img?.src || feishuSet.has(img.src)) continue
      pushCandidate(resolveLocalImageCandidate(img.src, { baseDir, imageLibraryRoot }), img.caption, blockId)
    }
  }

  if (Array.isArray(article?.blocks) && article.blocks.length > 0) {
    for (const block of article.blocks) {
      scanText(block?.text ?? '', block?.id ?? null)
    }
  }

  if (typeof markdownText === 'string' && markdownText.trim()) {
    const parsed = splitMarkdown(markdownText)
    for (const blockText of parsed.blocks) {
      scanText(blockText, null)
    }
  }

  // 文章级正文插图（inlineDiagrams → <root>/inline-images/<assetId>.png）
  for (const diagram of Array.isArray(article?.inlineDiagrams) ? article.inlineDiagrams : []) {
    if (!diagram || !['generated', 'inserted'].includes(diagram.status)) continue
    if (diagram.dataUrl) {
      pushCandidate(resolveLocalImageCandidate(diagram.dataUrl, { baseDir, imageLibraryRoot }), diagram.title || '正文插图')
    } else if (diagram.absPath || diagram.path) {
      const target = diagram.absPath || diagram.path
      pushCandidate({ sourceType: 'inline-diagram', sourceOrigin: target, absPath: resolve(target) }, diagram.title || '正文插图')
    } else if (diagram.assetId) {
      const diagramPath = resolveScopedUuidPath(imageLibraryRoot, 'inline-images', diagram.assetId, { preferredExt: diagram.format })
      const origin = diagram.publicUrl || `wechat-studio/inline-diagrams/image?id=${article?.id ?? ''}&diagram=${diagram.id ?? ''}&asset=${diagram.assetId}`
      pushCandidate({
        sourceType: 'inline-diagram',
        sourceOrigin: origin,
        ...(diagramPath ? { absPath: diagramPath } : {}),
      }, diagram.title || '正文插图')
    }
  }

  // 文章封面（covers → <root>/covers/<id>.<format>）
  if (article?.cover && typeof article.cover === 'object') {
    const cover = article.cover
    if (cover.dataUrl) {
      pushCandidate(resolveLocalImageCandidate(cover.dataUrl, { baseDir, imageLibraryRoot }), cover.title || article.title || '文章封面')
    } else if (cover.absPath || cover.path) {
      const target = cover.absPath || cover.path
      pushCandidate({ sourceType: 'cover', sourceOrigin: target, absPath: resolve(target) }, cover.title || article.title || '文章封面')
    } else if (cover.id) {
      const coverPath = resolveScopedUuidPath(imageLibraryRoot, 'covers', cover.id, { preferredExt: cover.format })
      const origin = `wechat-studio/cover/image?id=${article.id ?? ''}&asset=${cover.id}`
      pushCandidate({
        sourceType: 'cover',
        sourceOrigin: origin,
        ...(coverPath ? { absPath: coverPath } : {}),
      }, cover.title || article.title || '文章封面')
    }
  }

  return rawList.map((item, idx) => ({
    id: `img_${String(idx + 1).padStart(2, '0')}`,
    ...item,
  }))
}

function extractBlocksForDirector(article, explicitBlocks, markdownText = null) {
  let rawBlocks = []
  if (Array.isArray(explicitBlocks) && explicitBlocks.length > 0) {
    rawBlocks = explicitBlocks
  } else if (article && Array.isArray(article.blocks) && article.blocks.length > 0) {
    rawBlocks = portableBlocks(article, { target: 'blog' }).blocks
  } else if (typeof article?.markdown === 'string' && article.markdown.trim()) {
    const parsed = splitMarkdown(article.markdown)
    rawBlocks = parsed.blocks.map((text, idx) => ({ id: `b_${String(idx + 1).padStart(2, '0')}`, text }))
  } else if (typeof markdownText === 'string' && markdownText.trim()) {
    const parsed = splitMarkdown(markdownText)
    rawBlocks = parsed.blocks.map((text, idx) => ({ id: `b_${String(idx + 1).padStart(2, '0')}`, text }))
  } else if (typeof article === 'string' && article.trim()) {
    const parsed = splitMarkdown(article)
    rawBlocks = parsed.blocks.map((text, idx) => ({ id: `b_${String(idx + 1).padStart(2, '0')}`, text }))
  }

  const out = []
  let usedChars = 0
  for (let i = 0; i < rawBlocks.length; i += 1) {
    const item = rawBlocks[i]
    const text = String(item?.text ?? item ?? '').trim()
    if (!text) continue
    const id = typeof item?.id === 'string' && item.id.trim()
      ? item.id.trim()
      : `b_${String(i + 1).padStart(2, '0')}`
    if (usedChars + text.length > MAX_DIRECTOR_INPUT_CHARS) {
      if (out.length === 0) {
        const sliced = text.slice(0, MAX_DIRECTOR_INPUT_CHARS)
        out.push({ id, text: sliced, hash: sha256Hex(sliced) })
      }
      break
    }
    out.push({ id, text, hash: item?.hash || sha256Hex(text) })
    usedChars += text.length
  }
  return out
}

function formatWritingStyleSection(writingStyle) {
  if (!writingStyle) return ''
  if (typeof writingStyle === 'string') {
    const trimmed = writingStyle.trim()
    return trimmed ? `# 个人写作风格\n${trimmed}` : ''
  }
  if (typeof writingStyle !== 'object') return ''

  // 支持直接传入 readStyleState(root) 返回值，或直接传入 profile 对象
  if (Object.hasOwn(writingStyle, 'active') && writingStyle.active === false) {
    return ''
  }
  const profile = writingStyle.profile && typeof writingStyle.profile === 'object'
    ? writingStyle.profile
    : writingStyle

  const name = cleanStr(profile.name, 80)
  const summary = cleanStr(profile.summary, 240)
  const voice = toStringList(profile.voice, 10)
  const rhythm = toStringList(profile.rhythm, 10)
  const phrases = toStringList(profile.phrases, 16)
  const taboos = toStringList(profile.taboos, 16)
  const excerpts = toStringList(profile.excerpts, 6)
  const userNote = cleanStr(profile.userNote, 400)

  if (!name && !summary && !voice.length && !rhythm.length && !phrases.length && !taboos.length && !excerpts.length && !userNote) {
    return ''
  }

  const lines = ['# 个人写作风格（必须融入视频口播语感）']
  if (name) lines.push(`- 风格名称：${name}`)
  if (summary) lines.push(`- 整体定位：${summary}`)
  if (voice.length) lines.push(`- 语气与视角：${voice.join('；')}`)
  if (rhythm.length) lines.push(`- 节奏习惯：${rhythm.join('；')}`)
  if (phrases.length) lines.push(`- 常用表达：${phrases.join('、')}`)
  if (taboos.length) lines.push(`- 个人雷区词（禁止使用）：${taboos.join('、')}`)
  if (userNote) lines.push(`- 作者补充偏好：${userNote}`)
  if (excerpts.length) {
    lines.push('- 代表原句（学语感节奏，不照抄旧事实）：')
    for (const ex of excerpts) lines.push(`  > ${ex}`)
  }
  return lines.join('\n')
}

function formatSponsoredBriefSection(sponsoredBrief) {
  if (!sponsoredBrief || typeof sponsoredBrief !== 'object') return ''
  const partner = cleanStr(sponsoredBrief.partner, 120)
  const sellingPoints = cleanStr(sponsoredBrief.sellingPoints, 600)
  const mustInclude = toStringList(sponsoredBrief.mustInclude, 30)
  const taboo = toStringList(sponsoredBrief.taboo, 30)
  if (!partner && !sellingPoints && !mustInclude.length && !taboo.length) return ''

  const lines = ['# 商单规则（硬性门禁约束，必须严格遵守）']
  if (partner) lines.push(`- 合作方：${partner}`)
  if (sellingPoints) lines.push(`- 核心卖点：${sellingPoints}`)
  if (mustInclude.length) {
    lines.push(`- 必带信息（mustInclude，必须全部自然融入字幕/口播）：${mustInclude.join('；')}`)
  }
  if (taboo.length) {
    lines.push(`- 禁忌红线（taboo，严禁出现在标题、口播、字幕与任何画面字段中）：${taboo.join('；')}`)
  }
  return lines.join('\n')
}

function subtitleLimitForAspect(aspectRatio) {
  if (aspectRatio === '16:9') return 22
  if (aspectRatio === '1:1') return 16
  return 15
}

/**
 * 构造可审计的视频导演编排提示词（支持 `--prompt-only` 免 Key 协同与直接 LLM 调用）。
 */
export function prepareVideoDirectorPrompt({
  article = null,
  markdownText = null,
  blocks = null,
  images = null,
  writingStyle = null,
  sponsoredBrief = undefined,
  narrativeTemplateId = DEFAULT_NARRATIVE_TEMPLATE_ID,
  targetDurationSec = 60,
  aspectRatio = '3:4',
  angleHint = '',
  skill = null,
  overrideDir = null,
} = {}) {
  const template = getNarrativeTemplate(narrativeTemplateId)
  const resolvedAspect = VALID_ASPECT_RATIOS.has(aspectRatio) ? aspectRatio : '3:4'
  const budget = allocateDurationBudget(template.id, targetDurationSec)
  const extractedBlocks = extractBlocksForDirector(article, blocks, markdownText)
  const availableImages = Array.isArray(images)
    ? images
      .filter(isMaterializableImageCandidate)
      .map(img => ({
        id: String(img.id),
        alt: cleanAlt(img.alt, img.sourceOrigin),
        sourceType: img.sourceType || 'local-file',
        sourceOrigin: img.sourceOrigin || '',
        ...(img.absPath ? { absPath: img.absPath } : {}),
        ...(img.dataUrl ? { dataUrl: img.dataUrl } : {}),
        ...(img.bytes ? { bytes: img.bytes } : {}),
        ...(img.ext ? { ext: img.ext } : {}),
        ...(img.blockId ? { blockId: img.blockId } : {}),
      }))
    : extractArticleImageCandidates({ article, markdownText })

  const effectiveSponsored = sponsoredBrief !== undefined
    ? sponsoredBrief
    : (article?.sponsoredSnapshot ?? null)

  const skillText = typeof skill === 'string' && skill.trim()
    ? stripFrontmatter(skill)
    : loadVideoSkillSync(overrideDir)

  const subtitleMaxChars = subtitleLimitForAspect(resolvedAspect)
  const beatSpecLines = budget.beats.map((beat, idx) => (
    `${idx + 1}. [${beat.role} / ${beat.label}] 建议时长 ${beat.durationSec}s（口播约 ${beat.charBudget} 字），推荐积木：${beat.suggestedTemplates.join(' / ')}`
  ))

  const runtimeConstraints = [
    '# 本次编排任务参数与硬约束',
    `- 叙事结构模板：${template.id}（${template.name}：${template.description}）`,
    `- 目标总时长：${budget.targetDurationSec} 秒（预计中文口播总字数约 ${budget.totalChars} 字，按 ${budget.charsPerSec} 字/秒计算）`,
    `- 画幅比例：${resolvedAspect}（单句字幕建议 <= ${subtitleMaxChars} 字）`,
    `- 允许的镜头积木（Phase 1A 严格白名单）：${PHASE1A_BLOCK_TEMPLATES.join('、')}`,
    '- 节拍预算分配：',
    ...beatSpecLines.map(line => `  ${line}`),
    ...(cleanStr(angleHint, 400) ? [`- 作者指定切角提示：${cleanStr(angleHint, 400)}`] : []),
    '- 严格要求：每个 VideoFact 的 sourceBlockId 必须来自下方 blocks 的真实 id；每个 assetIds / mediaRef 必须来自下方 availableImages 的真实 id，严禁编造。',
  ].join('\n')

  const systemParts = [
    skillText,
    formatWritingStyleSection(writingStyle),
    formatSponsoredBriefSection(effectiveSponsored),
    runtimeConstraints,
  ].filter(Boolean)

  const fallbackTitle = typeof markdownText === 'string' && markdownText.trim()
    ? splitMarkdown(markdownText).title
    : ''
  const articleTitle = cleanStr(article?.title || fallbackTitle, 160) || '未命名文章'
  const safePromptImages = availableImages.map(img => ({
    id: img.id,
    alt: img.alt,
    sourceType: img.sourceType,
    ...(img.blockId ? { blockId: img.blockId } : {}),
  }))

  const userPayload = {
    articleTitle,
    narrativeTemplateId: template.id,
    targetDurationSec: budget.targetDurationSec,
    aspectRatio: resolvedAspect,
    ...(cleanStr(angleHint, 400) ? { angleHint: cleanStr(angleHint, 400) } : {}),
    budget: {
      totalDurationSec: budget.totalDurationSec,
      totalChars: budget.totalChars,
      beats: budget.beats.map(b => ({
        role: b.role,
        label: b.label,
        durationSec: b.durationSec,
        charBudget: b.charBudget,
        suggestedTemplates: b.suggestedTemplates,
      })),
    },
    availableImages: safePromptImages,
    blocks: extractedBlocks.map(b => ({ id: b.id, text: b.text })),
  }

  const user = [
    '请基于以下公众号母稿段落与真实图片候选，严格按 JSON 协议输出视频导演脚本（只返回一个 JSON 对象）：',
    '',
    JSON.stringify(userPayload, null, 2),
  ].join('\n')

  return {
    system: systemParts.join('\n\n'),
    user,
    extractedBlocks,
    availableImages,
    narrativeTemplateId: template.id,
    targetDurationSec: budget.targetDurationSec,
    aspectRatio: resolvedAspect,
    budget,
  }
}

/**
 * 判断事实文本是否包含可校验的数值/比例信息（排除中文非数值惯用语与模型版本号后缀）。
 */
function hasNumericFact(text) {
  let work = String(text ?? '').replace(CN_NON_NUMERIC_IDIOMS_RE, ' ')
  if (!work.trim()) return false

  // 1. 中文百分数 / 几成比例
  if (/百分百|百分之\s*[零〇一二两三四五六七八九十百千万点\d.]+/.test(work)) return true
  if (/(?<![第这那每某另统唯单])[一二两三四五六七八九]成(?:[一二三四五六七八九]|(?![功果绩本为熟立长交型品套就分语因像片名]|不变|员(?!工)))/.test(work)) {
    return true
  }

  // 2. 阿拉伯数字（排除 GPT-4 / Claude-3.5 / 4o 等型号标识符）
  const arabicRe = /(?<![A-Za-z0-9_])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(万亿|亿|万|千)?\s*(%|％)?/g
  for (const match of work.matchAll(arabicRe)) {
    const idx = match.index
    if (idx >= 2 && work[idx - 1] === '-' && /[A-Za-z]/.test(work[idx - 2])) continue
    const trailing = work.slice(idx + match[0].length)
    if (/^[A-Za-z]/.test(trailing) && !ARABIC_UNIT_SUFFIX_RE.test(trailing)) continue
    return true
  }

  // 3. 中文小数、多字中文整数、带量词单字中文数字
  if (/[零〇一二两三四五六七八九十百千]+点[零〇一二三四五六七八九]+/.test(work)) return true
  if (/(?:[一二两三四五六七八九][十百千万亿]|十[一二三四五六七八九百千万亿])/.test(work)) return true
  if (/([二两三四五六七八九十])(?=[次个条项款家倍分秒毫秒小时天周月年元块人名位张页步轮组批份台核卡帧级档版])|([一])(?=[次倍秒毫秒分钟小时天周月年元块帧万亿千百])/.test(work)) {
    return true
  }

  return false
}

function clampTemplateId(rawTemplateId, role, index, totalScenes) {
  const clean = typeof rawTemplateId === 'string' ? rawTemplateId.trim() : ''
  if (PHASE1A_TEMPLATE_SET.has(clean)) {
    return { templateId: clean, clamped: false }
  }
  const lowerRole = String(role ?? '').trim().toLowerCase()
  let fallback = 'media-focus'
  if (lowerRole === 'hook' || index === 0) {
    fallback = 'hook-hero'
  } else if (lowerRole === 'sizzle') {
    fallback = 'broll-sizzle'
  } else if (lowerRole === 'divider') {
    fallback = 'divider-beat'
  } else if (['conclusion', 'verdict', 'summary', 'outro'].includes(lowerRole) || (totalScenes > 1 && index === totalScenes - 1)) {
    fallback = 'quote-outro'
  } else if (['comparison', 'compare', 'myth', 'caveats'].includes(lowerRole)) {
    fallback = 'compare-split'
  }
  return { templateId: fallback, clamped: true }
}

function quoteMatchesBlock(quote, blockText) {
  const normQuote = normalizeWhitespace(quote)
  if (!normQuote) return false
  const normRaw = normalizeWhitespace(blockText)
  if (normRaw.includes(normQuote)) return true
  const normPlain = normalizeWhitespace(plainOf(blockText))
  if (normPlain.includes(normQuote)) return true
  return false
}

/**
 * 解析并校验模型产出的视频导演脚本 JSON：
 * - 校验并解析 VideoFact.sourceBlockId → 精确 sourceBlockHash 与原文落地 sourceQuote；
 * - 对含数字的事实自动强制 locked = true；
 * - 剔除幻觉 assetIds 与 mediaRef（仅保留真实 images 列表中的候选 ID）；
 * - 将未知或非 Phase 1A 模板收敛到 Phase 1A 的 8 类核心积木并记录警告；
 * - 对无口播纯视觉镜（如 `broll-sizzle` / `divider-beat`）自动保障合法 `visualDurationSec`；
 * - 为每个镜头补齐默认 locks。
 */
export function parseAndValidateDirectorOutput(
  rawText,
  {
    blocks = [],
    images = [],
    narrativeTemplateId = DEFAULT_NARRATIVE_TEMPLATE_ID,
    targetDurationSec = 60,
  } = {},
) {
  const parsed = typeof rawText === 'string' ? extractJson(rawText) : rawText
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw bad('模型输出不是合法的视频导演脚本 JSON。', 422, { code: 'DIRECTOR_INVALID_JSON' })
  }

  const warnings = []
  const blockMap = new Map()
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (!block || typeof block.id !== 'string' || !block.id.trim()) continue
    const text = String(block.text ?? '')
    blockMap.set(block.id.trim(), {
      id: block.id.trim(),
      text,
      hash: typeof block.hash === 'string' && block.hash.trim() ? block.hash.trim() : sha256Hex(text),
    })
  }

  const imageMap = new Map()
  for (const img of Array.isArray(images) ? images : []) {
    if (!img || typeof img.id !== 'string' || !img.id.trim()) continue
    if (!isMaterializableImageCandidate(img)) continue
    imageMap.set(img.id.trim(), img)
  }

  // 1. 校验并规范化 facts
  const rawFacts = Array.isArray(parsed.facts) ? parsed.facts : []
  if (!Array.isArray(parsed.facts)) {
    warnings.push('模型输出缺少 facts 数组，已按空数组处理')
  }
  const usedFactIds = new Set()
  const facts = []

  for (let i = 0; i < rawFacts.length; i += 1) {
    const rawFact = rawFacts[i]
    if (!rawFact || typeof rawFact !== 'object') continue
    let factId = cleanStr(rawFact.id, 64) || `fact_${String(i + 1).padStart(2, '0')}`
    while (usedFactIds.has(factId)) {
      factId = `${factId}_${i + 1}`
    }
    usedFactIds.add(factId)

    const claim = cleanStr(rawFact.claim, 400)
    const scopeCondition = cleanStr(rawFact.scopeCondition, 300)
    const rawBlockId = typeof rawFact.sourceBlockId === 'string' ? rawFact.sourceBlockId.trim() : ''
    let sourceBlockId = null
    let sourceBlockHash = null
    let sourceQuote = cleanStr(rawFact.sourceQuote, 600)

    if (rawBlockId && blockMap.has(rawBlockId)) {
      const matched = blockMap.get(rawBlockId)
      sourceBlockId = matched.id
      sourceBlockHash = matched.hash
      if (!sourceQuote || !quoteMatchesBlock(sourceQuote, matched.text)) {
        if (sourceQuote) {
          warnings.push(`事实 ${factId} 的 sourceQuote 与段落 ${matched.id} 原文不一致，已替换为真实段落原文`)
        }
        sourceQuote = plainOf(matched.text) || matched.text.trim()
      }
    } else if (rawBlockId) {
      warnings.push(`事实 ${factId} 引用了不存在的段落 ${rawBlockId}，已清除无效引用`)
    }

    const validAssetIds = []
    for (const rawAssetId of Array.isArray(rawFact.assetIds) ? rawFact.assetIds : []) {
      const id = String(rawAssetId ?? '').trim()
      if (!id) continue
      if (imageMap.has(id)) {
        if (!validAssetIds.includes(id)) validAssetIds.push(id)
      } else {
        warnings.push(`事实 ${factId} 引用了不存在的素材 ${id}，已剔除`)
      }
    }

    const numeric = hasNumericFact(claim) || hasNumericFact(sourceQuote)
    const locked = Boolean(rawFact.locked) || numeric

    facts.push(createVideoFact({
      id: factId,
      claim,
      scopeCondition,
      sourceBlockId,
      sourceBlockHash,
      sourceQuote,
      assetIds: validAssetIds,
      locked,
    }))
  }

  const factIdSet = new Set(facts.map(f => f.id))

  // 2. 校验并规范化 scenes
  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : []
  if (rawScenes.length === 0) {
    throw bad('视频导演脚本缺少有效的 scenes 镜头列表。', 422, { code: 'DIRECTOR_EMPTY_SCENES' })
  }

  const usedSceneIds = new Set()
  const scenes = rawScenes.map((rawScene, index) => {
    const src = rawScene && typeof rawScene === 'object' ? rawScene : {}
    let sceneId = cleanStr(src.id, 64) || `s${String(index + 1).padStart(2, '0')}`
    while (usedSceneIds.has(sceneId)) {
      sceneId = `${sceneId}_${index + 1}`
    }
    usedSceneIds.add(sceneId)

    const role = cleanStr(src.role, 64)
    const { templateId, clamped } = clampTemplateId(src.templateId, role, index, rawScenes.length)
    if (clamped) {
      const badTpl = cleanStr(src.templateId, 64) || '(空)'
      warnings.push(`镜头 ${sceneId} 使用了不支持的模板 "${badTpl}"，已收敛为 "${templateId}"`)
    }

    const factIds = []
    for (const rawFactId of Array.isArray(src.factIds) ? src.factIds : []) {
      const fid = String(rawFactId ?? '').trim()
      if (!fid) continue
      if (factIdSet.has(fid)) {
        if (!factIds.includes(fid)) factIds.push(fid)
      } else {
        warnings.push(`镜头 ${sceneId} 引用了不存在的事实 ${fid}，已剔除`)
      }
    }

    const props = src.props && typeof src.props === 'object' && !Array.isArray(src.props)
      ? structuredClone(src.props)
      : {}

    // 校验 props 中的素材引用（mediaRef / assetId / assetIds）
    for (const field of ['mediaRef', 'assetId']) {
      if (Object.hasOwn(props, field)) {
        const refId = typeof props[field] === 'string' ? props[field].trim() : ''
        if (!refId) {
          delete props[field]
        } else if (!imageMap.has(refId)) {
          warnings.push(`镜头 ${sceneId} 的 ${field} 引用了不存在的素材 ${refId}，已清除`)
          delete props[field]
        } else {
          props[field] = refId
        }
      }
    }
    if (Array.isArray(props.assetIds)) {
      const kept = []
      for (const rawId of props.assetIds) {
        const refId = String(rawId ?? '').trim()
        if (!refId) continue
        if (imageMap.has(refId)) {
          if (!kept.includes(refId)) kept.push(refId)
        } else {
          warnings.push(`镜头 ${sceneId} 的 props.assetIds 引用了不存在的素材 ${refId}，已剔除`)
        }
      }
      props.assetIds = kept
    }

    const lines = (Array.isArray(src.lines) ? src.lines : []).map((rawLine, lineIdx) => {
      const lineObj = typeof rawLine === 'string'
        ? { text: rawLine }
        : (rawLine && typeof rawLine === 'object' ? rawLine : {})
      const text = cleanStr(lineObj.text, 200)
      const ttsRaw = typeof lineObj.ttsText === 'string' ? cleanStr(lineObj.ttsText, 240) : null
      const highlightRaw = typeof lineObj.highlight === 'string' ? cleanStr(lineObj.highlight, 60) : null
      return createVideoLine({
        id: cleanStr(lineObj.id, 64) || `${sceneId}_l${lineIdx + 1}`,
        text,
        ttsText: ttsRaw || null,
        highlight: highlightRaw && text.includes(highlightRaw) ? highlightRaw : null,
        pauseBeforeSec: lineObj.pauseBeforeSec ?? 0,
      })
    }).filter(line => line.text.length > 0 || (line.ttsText && line.ttsText.length > 0))

    const rawVisualDur = Number(src.visualDurationSec)
    let resolvedVisualDurationSec = src.visualDurationSec
    if (lines.length === 0 && (!Number.isFinite(rawVisualDur) || rawVisualDur <= 0)) {
      if (templateId === 'broll-sizzle') {
        resolvedVisualDurationSec = 3.6
      } else if (templateId === 'divider-beat') {
        resolvedVisualDurationSec = 2.0
      }
    }

    const rawLocks = src.locks && typeof src.locks === 'object' && !Array.isArray(src.locks)
      ? src.locks
      : {}

    return createVideoScene({
      id: sceneId,
      templateId,
      role,
      factIds,
      headline: cleanStr(src.headline, 120),
      props,
      lines,
      tailPadSec: templateId === 'broll-sizzle' && lines.length === 0 ? 0 : src.tailPadSec,
      visualDurationSec: resolvedVisualDurationSec,
      locks: { ...DEFAULT_SCENE_LOCKS, ...rawLocks },
    })
  })

  // 3. 校验并规范化 brief
  const rawBrief = parsed.brief && typeof parsed.brief === 'object' && !Array.isArray(parsed.brief)
    ? parsed.brief
    : {}
  const resolvedTemplateId = Object.hasOwn(NARRATIVE_TEMPLATES, rawBrief.narrativeTemplateId)
    ? rawBrief.narrativeTemplateId
    : (Object.hasOwn(NARRATIVE_TEMPLATES, narrativeTemplateId) ? narrativeTemplateId : DEFAULT_NARRATIVE_TEMPLATE_ID)
  const parsedTargetSec = Number(rawBrief.targetDurationSec)
  const resolvedDurationSec = Number.isFinite(parsedTargetSec) && parsedTargetSec > 0
    ? parsedTargetSec
    : (Number.isFinite(Number(targetDurationSec)) && Number(targetDurationSec) > 0 ? Number(targetDurationSec) : 60)

  const mustKeepFacts = []
  for (const rawId of Array.isArray(rawBrief.mustKeepFacts) ? rawBrief.mustKeepFacts : []) {
    const fid = String(rawId ?? '').trim()
    if (factIdSet.has(fid)) {
      if (!mustKeepFacts.includes(fid)) mustKeepFacts.push(fid)
    } else if (fid) {
      warnings.push(`brief.mustKeepFacts 引用了不存在的事实 ${fid}，已剔除`)
    }
  }

  const mustUseAssets = []
  for (const rawId of Array.isArray(rawBrief.mustUseAssets) ? rawBrief.mustUseAssets : []) {
    const aid = String(rawId ?? '').trim()
    if (imageMap.has(aid)) {
      if (!mustUseAssets.includes(aid)) mustUseAssets.push(aid)
    } else if (aid) {
      warnings.push(`brief.mustUseAssets 引用了不存在的素材 ${aid}，已剔除`)
    }
  }

  const brief = {
    audience: cleanStr(rawBrief.audience, 200),
    objective: cleanStr(rawBrief.objective, 300),
    angle: cleanStr(rawBrief.angle, 240),
    narrativeTemplateId: resolvedTemplateId,
    targetDurationSec: resolvedDurationSec,
    mustKeepFacts,
    mustUseAssets,
    forbiddenClaims: toStringList(rawBrief.forbiddenClaims, 20),
    cta: cleanStr(rawBrief.cta, 200),
  }

  // 4. 汇总全部被引用的真实图片候选 ID
  const referencedImageIds = []
  const addRef = id => {
    if (typeof id === 'string' && imageMap.has(id) && !referencedImageIds.includes(id)) {
      referencedImageIds.push(id)
    }
  }
  for (const id of brief.mustUseAssets) addRef(id)
  for (const fact of facts) {
    for (const id of fact.assetIds) addRef(id)
  }
  for (const scene of scenes) {
    addRef(scene.props?.mediaRef)
    addRef(scene.props?.assetId)
    for (const id of Array.isArray(scene.props?.assetIds) ? scene.props.assetIds : []) {
      addRef(id)
    }
  }

  return {
    brief,
    facts,
    scenes,
    referencedImageIds,
    warnings,
  }
}

function sniffImageExt(bytes, fallbackPath = '') {
  if (bytes && bytes.byteLength >= 12) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
    // GIF: GIF8
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'gif'
    // WebP: RIFF....WEBP
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'webp'
    }
  }
  const fromExt = extname(String(fallbackPath ?? '')).replace(/^\.+/, '').toLowerCase()
  if (SUPPORTED_IMAGE_EXTS.has(fromExt)) return fromExt === 'jpeg' ? 'jpg' : fromExt
  return 'png'
}

function makePersistedAssetId(candidateId) {
  const clean = String(candidateId ?? '').replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+/, '')
  const base = clean.startsWith('asset_') ? clean : `asset_${clean || 'img'}`
  return base.slice(0, 64)
}

async function loadImageCandidateBytes(candidate) {
  if (candidate.bytes instanceof Uint8Array || Buffer.isBuffer(candidate.bytes)) {
    const bytes = new Uint8Array(candidate.bytes.buffer, candidate.bytes.byteOffset, candidate.bytes.byteLength)
    return { bytes, ext: candidate.ext || sniffImageExt(bytes, candidate.absPath || candidate.sourceOrigin) }
  }
  if (typeof candidate.dataUrl === 'string' && candidate.dataUrl) {
    const parsedUri = parseDataImageUri(candidate.dataUrl)
    if (!parsedUri) throw bad(`素材 ${candidate.id} 的 dataUrl 格式无效`, 400)
    const bytes = Buffer.from(parsedUri.data, 'base64')
    const ext = MIME_TO_EXT[parsedUri.mediaType] || sniffImageExt(bytes)
    return { bytes, ext }
  }
  if (typeof candidate.absPath === 'string' && candidate.absPath) {
    let bytes
    try {
      bytes = await readFile(candidate.absPath)
    } catch (err) {
      throw bad(`无法读取素材文件（${candidate.id} → ${candidate.absPath}）：${err.message}`, 400)
    }
    const ext = sniffImageExt(bytes, candidate.absPath)
    return { bytes, ext }
  }
  throw bad(`素材 ${candidate.id}（来源：${candidate.sourceType}）缺少可读取的本地文件或 dataUrl，无法固化到作品资产目录`, 400)
}

function collectReferencedImageIds(parsed) {
  const ids = []
  const add = id => {
    if (typeof id === 'string' && id.trim() && !ids.includes(id.trim())) {
      ids.push(id.trim())
    }
  }
  for (const id of Array.isArray(parsed?.referencedImageIds) ? parsed.referencedImageIds : []) add(id)
  for (const id of Array.isArray(parsed?.brief?.mustUseAssets) ? parsed.brief.mustUseAssets : []) add(id)
  for (const fact of Array.isArray(parsed?.facts) ? parsed.facts : []) {
    for (const id of Array.isArray(fact?.assetIds) ? fact.assetIds : []) add(id)
  }
  for (const scene of Array.isArray(parsed?.scenes) ? parsed.scenes : []) {
    add(scene?.props?.mediaRef)
    add(scene?.props?.assetId)
    for (const id of Array.isArray(scene?.props?.assetIds) ? scene.props.assetIds : []) add(id)
  }
  return ids
}

/**
 * 创建独立 VideoWork，将所有被引用的真实图片固化拷贝至 `video_works/<workId>/assets/`，
 * 记录 SHA-256 与来源到 `assetManifest.original[]`，并把 `facts[].assetIds` 与 `scenes[].props.mediaRef`
 * 统一改写为持久化素材 ID（源文件之后被移动或删除也不影响作品渲染）。
 */
export async function materializeDirectorWork({
  store,
  workInit = {},
  parsed,
  images = [],
} = {}) {
  if (!store || typeof store.create !== 'function' || typeof store.materializeAsset !== 'function') {
    throw bad('缺少合法的 VideoWorkStore 实例。', 400)
  }
  if (!parsed || typeof parsed !== 'object') {
    throw bad('缺少已校验的导演脚本数据（parsed）。', 400)
  }

  const imageById = new Map()
  for (const img of Array.isArray(images) ? images : []) {
    if (img && typeof img.id === 'string' && img.id.trim()) {
      imageById.set(img.id.trim(), img)
    }
  }

  const referencedIds = collectReferencedImageIds(parsed)

  // 先预读取所有待固化图片字节，避免源文件不可读时遗留空壳作品目录
  const preparedAssets = []
  for (const candidateId of referencedIds) {
    const candidate = imageById.get(candidateId)
    if (!candidate) {
      throw bad(`被引用的素材 ${candidateId} 未在候选图片列表中找到，无法固化。`, 400)
    }
    const { bytes, ext } = await loadImageCandidateBytes(candidate)
    preparedAssets.push({
      candidateId,
      persistedId: makePersistedAssetId(candidateId),
      ext,
      bytes,
      sourceType: candidate.sourceType || 'local-file',
      sourceOrigin: candidate.sourceOrigin || candidate.absPath || candidateId,
    })
  }

  const initialWork = await store.create({
    ...workInit,
    title: cleanStr(workInit.title, 160) || cleanStr(parsed.brief?.angle, 160) || '未命名视频',
    aspectRatio: workInit.aspectRatio ?? '3:4',
    brief: parsed.brief ?? workInit.brief ?? null,
    facts: Array.isArray(parsed.facts) ? parsed.facts : [],
    scenes: Array.isArray(parsed.scenes) ? parsed.scenes : [],
  })

  if (preparedAssets.length === 0) {
    return initialWork
  }

  try {
    const idRewriteMap = new Map()
    for (const asset of preparedAssets) {
      const entry = await store.materializeAsset(initialWork.workId, {
        id: asset.persistedId,
        kind: 'image',
        ext: asset.ext,
        bytes: asset.bytes,
        sourceType: asset.sourceType,
        sourceOrigin: asset.sourceOrigin,
      })
      idRewriteMap.set(asset.candidateId, entry.id)
    }

    const latest = await store.get(initialWork.workId)
    const rewriteId = id => (idRewriteMap.has(id) ? idRewriteMap.get(id) : id)

    const nextBrief = latest.brief
      ? {
        ...structuredClone(latest.brief),
        mustUseAssets: Array.isArray(latest.brief.mustUseAssets)
          ? [...new Set(latest.brief.mustUseAssets.map(rewriteId))]
          : [],
      }
      : null

    const nextFacts = latest.facts.map(fact => ({
      ...structuredClone(fact),
      assetIds: Array.isArray(fact.assetIds)
        ? [...new Set(fact.assetIds.map(rewriteId))]
        : [],
    }))

    const nextScenes = latest.scenes.map(scene => {
      const copy = structuredClone(scene)
      if (copy.props && typeof copy.props === 'object') {
        if (typeof copy.props.mediaRef === 'string' && idRewriteMap.has(copy.props.mediaRef)) {
          copy.props.mediaRef = idRewriteMap.get(copy.props.mediaRef)
        }
        if (typeof copy.props.assetId === 'string' && idRewriteMap.has(copy.props.assetId)) {
          copy.props.assetId = idRewriteMap.get(copy.props.assetId)
        }
        if (Array.isArray(copy.props.assetIds)) {
          copy.props.assetIds = [...new Set(copy.props.assetIds.map(rewriteId))]
        }
      }
      return copy
    })

    return await store.update(
      initialWork.workId,
      { brief: nextBrief, facts: nextFacts, scenes: nextScenes },
      { expectedRev: latest.rev },
    )
  } catch (err) {
    await store.delete(initialWork.workId).catch(() => {})
    throw err
  }
}

/**
 * 端到端调用模型生成视频导演初稿并执行结构化校验。
 */
export async function generateVideoDirectorDraft(ctx, {
  article = null,
  blocks = null,
  images = null,
  markdownText = null,
  baseDir = null,
  imageLibraryRoot = null,
  writingStyle = undefined,
  sponsoredBrief = undefined,
  narrativeTemplateId = DEFAULT_NARRATIVE_TEMPLATE_ID,
  targetDurationSec = 60,
  aspectRatio = '3:4',
  angleHint = '',
  root = null,
  overrideDir = null,
  task = 'derive-video',
  maxTokens = 8000,
  signal,
  onText,
  onFinish,
  callModelImpl = callModel,
  loadSkillImpl = loadSkill,
  readStyleStateImpl = readStyleState,
} = {}) {
  const skillsDir = overrideDir ?? (root ? join(root, 'skills') : undefined)
  const skill = await loadSkillImpl('repurpose-video', skillsDir)
  const resolvedStyle = writingStyle !== undefined
    ? writingStyle
    : (root ? await readStyleStateImpl(root).catch(() => null) : null)

  const resolvedImages = images != null
    ? images
    : extractArticleImageCandidates({
      article,
      markdownText,
      baseDir,
      imageLibraryRoot: imageLibraryRoot ?? root,
    })

  const prompt = prepareVideoDirectorPrompt({
    article,
    markdownText,
    blocks,
    images: resolvedImages,
    writingStyle: resolvedStyle,
    sponsoredBrief,
    narrativeTemplateId,
    targetDurationSec,
    aspectRatio,
    angleHint,
    skill,
  })

  const rawText = await callModelImpl(ctx, {
    system: prompt.system,
    user: prompt.user,
    task,
    maxTokens,
    signal,
    onText,
    onFinish,
  })

  const parsed = parseAndValidateDirectorOutput(rawText, {
    blocks: prompt.extractedBlocks,
    images: prompt.availableImages,
    narrativeTemplateId: prompt.narrativeTemplateId,
    targetDurationSec: prompt.targetDurationSec,
  })

  return {
    ...parsed,
    rawText,
    prompt,
    blocks: prompt.extractedBlocks,
    images: prompt.availableImages,
  }
}
