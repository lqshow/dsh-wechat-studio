// Obsidian 付梓校样单数据模型：统计篇幅、历时、推稿轮次与今年序次，直接喂给 client/colophon-model.js。
import { buildColophonSlipData } from '../client/colophon-model.js'
import { STYLE_NAMES, THEME_NAMES } from '../src/layout.js'

const MAX_HISTORY = 400

/** 统计 Markdown 正文有效字数（去掉图片 URL、链接地址、标题井号与空白）。 */
export function countMarkdownChars(markdown) {
  const plain = String(markdown ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^```[^\n]*$/gm, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, '')
  return plain.length
}

/**
 * 记录一次草稿箱推送到 settings.colophonHistory（就地更新并裁剪上限）。
 * 返回 isFirstPush（该篇是否首次推送）与当前累计轮次 rounds。
 */
export function recordObsidianDraftPush(history, filePath, now = Date.now()) {
  if (!history || typeof history !== 'object' || !filePath) {
    return { isFirstPush: true, rounds: 1 }
  }
  const existing = history[filePath]
  const isFirstPush = !existing
  const rounds = (Number(existing?.rounds) || 0) + 1
  const firstPushedAt = Number.isFinite(Number(existing?.firstPushedAt))
    ? Number(existing.firstPushedAt)
    : now
  history[filePath] = { firstPushedAt, lastPushedAt: now, rounds }

  const keys = Object.keys(history)
  if (keys.length > MAX_HISTORY) {
    const sorted = keys.sort((a, b) => Number(history[a]?.lastPushedAt || 0) - Number(history[b]?.lastPushedAt || 0))
    for (const stale of sorted.slice(0, keys.length - MAX_HISTORY)) delete history[stale]
  }
  return { isFirstPush, rounds }
}

/**
 * 组装供 Colophon 弹窗与 Canvas 绘制引擎使用的完整校样单载荷。
 */
export function buildObsidianColophonPayload({
  filePath,
  title,
  markdown,
  createdAt = null,
  prefs = {},
  settings = {},
  cover = null,
  history = {},
  isFirstPush = false,
  rounds = 1,
  now = Date.now(),
}) {
  const chars = countMarkdownChars(markdown)
  const articles = Object.entries(history ?? {})
    .filter(([, entry]) => entry && Number.isFinite(Number(entry.firstPushedAt)))
    .map(([path, entry]) => ({
      id: path,
      publishedAt: new Date(Number(entry.firstPushedAt)).toISOString(),
    }))

  const createdIso = Number.isFinite(Number(createdAt)) && Number(createdAt) > 0
    ? new Date(Number(createdAt)).toISOString()
    : null
  const styleName = STYLE_NAMES[prefs.style] ?? ''
  const paletteName = prefs.theme === 'custom'
    ? (prefs.color ? prefs.color.toUpperCase() : THEME_NAMES.custom)
    : (THEME_NAMES[prefs.theme] ?? '')
  const colophonName = String(settings?.brand?.author || settings?.mp?.author || '').trim()

  const slip = buildColophonSlipData({
    article: { id: filePath, title },
    meta: {
      id: filePath,
      title,
      chars,
      revisionCount: Math.max(0, (Number(rounds) || 1) - 1),
      createdAt: createdIso,
      publishedAt: history?.[filePath]?.firstPushedAt
        ? new Date(Number(history[filePath].firstPushedAt)).toISOString()
        : null,
    },
    articles,
    colophonName,
    mode: 'draft',
    styleName,
    paletteName,
    now,
  })

  let coverDataUrl = null
  if (cover?.buffer && cover.buffer.length) {
    const mime = cover.format === 'jpeg' ? 'image/jpeg' : 'image/png'
    coverDataUrl = `data:${mime};base64,${Buffer.from(cover.buffer).toString('base64')}`
  }

  return {
    slip,
    coverDataUrl,
    isFirstPush: Boolean(isFirstPush),
  }
}
