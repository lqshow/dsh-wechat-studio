// 公众号视频装裱卡（```video 代码块）：纯函数、无运行时依赖、100% 公众号白名单内联样式与 SVG。

export const VIDEO_CARD_STYLES = [
  {
    id: 'cinema',
    name: '原色钛金属',
    en: 'TITANIUM',
    tag: '实拍 · 短片 · 硬件质感',
    desc: '暖香槟钛金属阳极氧化渐变外框、精雕微刻度与同心圆角，适合短片、实拍与 AI 影像展示',
  },
  {
    id: 'editorial',
    name: '典藏白页',
    en: 'GALLERY',
    tag: '深度长文 · Newsroom',
    desc: 'Apple Newsroom 式标题前置导读与极净纯白留白画框，适合深度长文、专栏与评测',
  },
  {
    id: 'studio',
    name: '悬浮视窗',
    en: 'AIR',
    tag: '软件录屏 · Bento 演示',
    desc: 'Apple 官网 Bento 柔雾托盘嵌套全出血纯白浮卡，轻盈通透，适合软件录屏、工具与产品演示',
  },
]

export const VIDEO_CARD_STYLE_IDS = VIDEO_CARD_STYLES.map(s => s.id)

const DEFAULT_THEME = {
  st: 'std',
  main: '#C9643E',
  soft: '#FCF6F2',
  tint: '#F7E3D5',
  line: '#DAB196',
  mark: '#FCE7A6',
}

const FENCE_OPEN_RE = /^\s*(?:`{3,}|~{3,})\s*video(?:\s+([a-z0-9_-]+))?[ \t]*$/i
const FENCE_CLOSE_RE = /^\s*(?:`{3,}|~{3,})\s*$/

const KEY_ALIASES = {
  style: 'style',
  风格: 'style',
  样式: 'style',
  index: 'index',
  case: 'index',
  badge: 'index',
  编号: 'index',
  期号: 'index',
  title: 'title',
  标题: 'title',
  name: 'title',
  model: 'model',
  source: 'model',
  camera: 'model',
  来源: 'model',
  设备: 'model',
  参数: 'model',
  duration: 'duration',
  time: 'duration',
  tc: 'duration',
  时长: 'duration',
  spec: 'spec',
  tag: 'spec',
  lut: 'spec',
  规格: 'spec',
  标签: 'spec',
  note: 'note',
  caption: 'note',
  desc: 'note',
  说明: 'note',
  备注: 'note',
  poster: 'poster',
  cover: 'poster',
  image: 'poster',
  封面: 'poster',
}

const SANS = "-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif"
const MONO = "ui-monospace,'SFMono-Regular',Menlo,Monaco,Consolas,monospace"

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function sanitizePosterUrl(raw) {
  const value = String(raw ?? '').trim().replace(/^<(.+)>$/, '$1')
  if (!value) return ''
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return ''
    return url.href
  } catch {
    return ''
  }
}

export function normalizeVideoCard(input = {}) {
  const rawStyle = String(input.style ?? '').trim().toLowerCase()
  const style = VIDEO_CARD_STYLE_IDS.includes(rawStyle) ? rawStyle : 'cinema'
  const clean = (v, max = 80) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)
  return {
    style,
    index: clean(input.index, 24),
    title: clean(input.title, 60),
    model: clean(input.model, 48),
    duration: clean(input.duration, 16),
    spec: clean(input.spec, 28),
    note: clean(input.note, 140),
    poster: sanitizePosterUrl(input.poster),
  }
}

export function isVideoCardText(text) {
  const lines = String(text ?? '').trim().split(/\r?\n/)
  return lines.length >= 2 && FENCE_OPEN_RE.test(lines[0]) && FENCE_CLOSE_RE.test(lines.at(-1))
}

export function parseVideoCardLines(lines, styleArg = '') {
  const out = { style: styleArg }
  for (const rawLine of lines ?? []) {
    const line = String(rawLine ?? '').trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([^:：\s]+)\s*[:：]\s*(.*)$/.exec(line)
    if (match) {
      const key = KEY_ALIASES[match[1].trim().toLowerCase()]
      if (key) {
        out[key] = match[2].trim()
        continue
      }
    }
    if (!out.title) out.title = line
    else if (!out.note) out.note = line
  }
  return normalizeVideoCard(out)
}

export function parseVideoCardBlock(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return null
  const lines = trimmed.split(/\r?\n/)
  if (lines.length < 2) return null
  const open = FENCE_OPEN_RE.exec(lines[0])
  if (!open || !FENCE_CLOSE_RE.test(lines.at(-1))) return null
  return parseVideoCardLines(lines.slice(1, -1), open[1] ?? '')
}

export function formatVideoCardMarkdown(raw = {}) {
  const card = normalizeVideoCard(raw)
  const rows = []
  if (card.index) rows.push(`index: ${card.index}`)
  if (card.title) rows.push(`title: ${card.title}`)
  if (card.model) rows.push(`model: ${card.model}`)
  if (card.duration) rows.push(`duration: ${card.duration}`)
  if (card.spec) rows.push(`spec: ${card.spec}`)
  if (card.note) rows.push(`note: ${card.note}`)
  if (card.poster) rows.push(`poster: ${card.poster}`)
  if (!rows.length) rows.push('title: 演示视频')
  return '```video ' + card.style + '\n' + rows.join('\n') + '\n```'
}

export function formatTimecode(duration) {
  const clean = String(duration ?? '').trim().replace(/^TC\s*/i, '')
  if (!clean) return 'TC 00:00:00'
  const parts = clean.split(':').map(s => s.trim()).filter(Boolean)
  if (parts.length === 2 && parts.every(p => /^\d{1,2}$/.test(p))) {
    return `TC 00:${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}`
  }
  if (parts.length === 3 && parts.every(p => /^\d{1,2}$/.test(p))) {
    return `TC ${parts.map(p => p.padStart(2, '0')).join(':')}`
  }
  return `TC ${clean}`
}

// 原色钛金属：主题色微光同心圆点
function titaniumDotSvg(accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10" style="display:block;flex-shrink:0;">`
    + `<circle cx="5" cy="5" r="4.2" fill="none" stroke="${accent}" stroke-width="1" opacity="0.42"/>`
    + `<circle cx="5" cy="5" r="2.2" fill="${accent}"/>`
    + `</svg>`
}

// 原色钛金属：激光蚀刻精密微刻度
function titaniumScaleSvg(accent, dark) {
  const rail = dark ? '#3D3E44' : '#CCC7BC'
  const endTick = dark ? '#7E808A' : '#9F9A90'
  const subTick = dark ? '#585A63' : '#B6B1A7'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="8" viewBox="0 0 28 8" style="display:block;flex-shrink:0;">`
    + `<line x1="1" y1="4" x2="27" y2="4" stroke="${rail}" stroke-width="1"/>`
    + `<line x1="1" y1="1.5" x2="1" y2="6.5" stroke="${endTick}" stroke-width="1"/>`
    + `<line x1="8" y1="2.8" x2="8" y2="5.2" stroke="${subTick}" stroke-width="1"/>`
    + `<line x1="14" y1="1" x2="14" y2="7" stroke="${accent}" stroke-width="1.2"/>`
    + `<line x1="20" y1="2.8" x2="20" y2="5.2" stroke="${subTick}" stroke-width="1"/>`
    + `<line x1="27" y1="1.5" x2="27" y2="6.5" stroke="${endTick}" stroke-width="1"/>`
    + `</svg>`
}

// 原色钛金属：Apple TV 风格微光圆形播放徽标
function playGlyphSvg(accent, dark) {
  const fill = dark ? '#2A2B30' : '#FFFFFF'
  const stroke = dark ? '#45464E' : '#D2CEC5'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 15 15" style="display:block;flex-shrink:0;">`
    + `<circle cx="7.5" cy="7.5" r="6.7" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`
    + `<polygon points="6.1,4.9 10.4,7.5 6.1,10.1" fill="${accent}"/>`
    + `</svg>`
}

// 公众号安全视频槽占位：纯单行 <p>，绝不在槽内放 <svg>（微信公众号编辑器在 <svg> 内插入视频会把 SVG 劈成上下两截残片）
function videoSlotPlaceholderHtml(card, { bg, color, pad = '56px 18px', border = '', borderBottom = '', radius = '' }) {
  const borderCss = border ? `border:1px solid ${border};` : (borderBottom ? `border-bottom:1px solid ${borderBottom};` : '')
  const radiusCss = radius ? `border-radius:${radius};` : ''
  return `<p style="margin:0;padding:${pad};text-align:center;background:${bg};${borderCss}${radiusCss}box-sizing:border-box;font-family:${SANS};font-size:12.5px;line-height:1.6;letter-spacing:0.3px;color:${color};">`
    + `▷ 删掉此行 · 点顶部「视频」插入原片`
    + `</p>`
}

function renderApertureInner(card, slotStyle, previewSlotHtml = '') {
  if (card.poster) {
    const bgCss = slotStyle?.bg ? `background:${slotStyle.bg};` : ''
    const borderCss = slotStyle?.border ? `border:1px solid ${slotStyle.border};` : (slotStyle?.borderBottom ? `border-bottom:1px solid ${slotStyle.borderBottom};` : '')
    const radiusCss = slotStyle?.radius ? `border-radius:${slotStyle.radius};overflow:hidden;` : ''
    return `<p style="margin:0;line-height:0;${bgCss}${borderCss}${radiusCss}box-sizing:border-box;"><img src="${esc(card.poster)}" style="display:block;width:100%;height:auto;vertical-align:top;"/></p>`
  }
  if (previewSlotHtml) return previewSlotHtml
  return videoSlotPlaceholderHtml(card, slotStyle)
}

// 01. 原色钛金属 · Titanium（id: cinema）
function renderTitaniumCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const shellBg = isDark
    ? 'linear-gradient(180deg,#252528 0%,#1C1C1F 56%,#161619 100%)'
    : 'linear-gradient(180deg,#F7F5F1 0%,#EFEDE8 56%,#E6E3DC 100%)'
  const shellBorder = isDark ? '#35363C' : '#D6D2C9'
  const shellShadow = isDark
    ? '0 20px 44px rgba(0,0,0,0.42),inset 0 1px 0 rgba(255,255,255,0.08)'
    : '0 18px 44px rgba(32,28,22,0.075),0 2px 6px rgba(32,28,22,0.035),inset 0 1px 0 rgba(255,255,255,0.92)'
  const ink = isDark ? '#F5F5F7' : '#1D1D1F'
  const muted = isDark ? '#A1A1A6' : '#6E6B64'
  const dotSep = isDark ? '#54555E' : '#BDB8AE'
  const chipBg = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.88)'
  const chipBorder = isDark ? '#3B3C44' : '#DCD8CF'
  const chipInk = isDark ? '#D1D1D6' : '#4A4741'
  const wellBorder = isDark ? '#34353C' : '#DDD9D0'
  const wellBg = isDark ? '#121215' : '#FFFFFF'
  const slotBg = isDark
    ? 'linear-gradient(180deg,#151518 0%,#101013 100%)'
    : 'linear-gradient(180deg,#FFFFFF 0%,#F9F8F5 100%)'
  const slotInk = isDark ? '#8E8E93' : '#848078'
  const slotName = card.title || card.index || '原色钛金属视频框'

  const topLeftParts = [
    card.index ? `<span style="font-family:${MONO};font-size:10.5px;font-weight:700;letter-spacing:1.4px;color:${ink};line-height:1;">${esc(card.index)}</span>` : '',
    card.model ? `<span style="font-family:${MONO};font-size:10px;font-weight:500;letter-spacing:0.8px;color:${muted};line-height:1;">${esc(card.model)}</span>` : '',
  ].filter(Boolean)

  const topMeta = topLeftParts.length
    ? topLeftParts.join(`<span style="color:${dotSep};font-size:10px;">·</span>`)
    : `<span style="font-family:${MONO};font-size:10px;font-weight:600;letter-spacing:1.4px;color:${muted};line-height:1;">TITANIUM · VIDEO</span>`

  const topRight = `<section style="display:inline-flex;align-items:center;gap:8px;flex-shrink:0;">`
    + titaniumScaleSvg(T.main, isDark)
    + (card.spec
      ? `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${chipBg};border:1px solid ${chipBorder};box-shadow:0 1px 2px rgba(24,20,16,${isDark ? '0.2' : '0.04'});font-family:${MONO};font-size:9.5px;font-weight:600;letter-spacing:1px;color:${chipInk};line-height:1.2;">${esc(card.spec)}</span>`
      : '')
    + `</section>`

  const hasFooterTitle = Boolean(card.title || card.duration)
  const footerTitleHtml = hasFooterTitle
    ? `<section style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:8px 8px 0;">`
      + (card.title
        ? `<span style="font-family:${SANS};font-size:15.5px;font-weight:600;letter-spacing:-0.015em;color:${ink};line-height:1.35;overflow-wrap:anywhere;">${esc(card.title)}</span>`
        : `<span style="font-size:12px;">&#8203;</span>`)
      + (card.duration
        ? `<section style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">${playGlyphSvg(T.main, isDark)}<span style="font-family:${MONO};font-size:11px;font-weight:600;letter-spacing:0.8px;color:${chipInk};">${esc(card.duration)}</span></section>`
        : '')
      + `</section>`
    : ''

  const noteHtml = card.note
    ? `<p style="margin:${hasFooterTitle ? '6px' : '10px'} 8px 0;font-family:${SANS};font-size:12.5px;line-height:1.65;color:${muted};text-align:left;">${esc(card.note)}</p>`
    : ''

  const bottomPad = (hasFooterTitle || card.note) ? '14px' : '10px'

  return `<section style="margin:26px 0;border-radius:20px;padding:10px 10px ${bottomPad};background:${shellBg};border:1px solid ${shellBorder};box-shadow:${shellShadow};">`
    + `<section style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 8px 11px;">`
    + `<section style="display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap;">${titaniumDotSvg(T.main)}${topMeta}</section>`
    + topRight
    + `</section>`
    + `<section data-video-slot="${esc(slotName)}" style="border-radius:10px;overflow:hidden;font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: slotBg, color: slotInk, pad: '56px 18px', border: wellBorder, radius: '10px' }, previewSlotHtml)
    + `</section>`
    + footerTitleHtml
    + noteHtml
    + `</section>`
}

// 02. 典藏白页 · Gallery（id: editorial）— Apple Newsroom 标题前置导读构图
function renderGalleryCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const cardBg = isDark ? '#1C1C1E' : '#FFFFFF'
  const cardBorder = isDark ? '#2C2C2E' : '#EAEAEF'
  const cardShadow = isDark
    ? '0 18px 42px rgba(0,0,0,0.42),0 1px 3px rgba(0,0,0,0.24)'
    : '0 16px 42px rgba(0,0,0,0.048),0 1px 3px rgba(0,0,0,0.025)'
  const ink = isDark ? '#F5F5F7' : '#1D1D1F'
  const subInk = isDark ? '#A1A1A6' : '#6E6E73'
  const metaInk = isDark ? '#8E8E93' : '#86868B'
  const durInk = isDark ? '#D1D1D6' : '#515154'
  const wellBg = isDark ? '#141416' : '#F5F5F7'
  const wellBorder = isDark ? '#2C2C2E' : '#ECECF1'
  const slotName = card.title || card.index || '典藏白页视频框'

  const eyebrowLabel = card.index || ''
  const eyebrowHtml = eyebrowLabel
    ? `<section style="display:flex;align-items:center;gap:8px;margin-bottom:${card.title || card.note ? '7px' : '0'};">`
      + `<span style="display:inline-block;width:16px;height:2px;border-radius:99px;background:${T.main};flex-shrink:0;"></span>`
      + `<span style="font-family:${MONO};font-size:10px;font-weight:700;letter-spacing:1.6px;color:${T.main};line-height:1;">${esc(eyebrowLabel)}</span>`
      + `</section>`
    : ''

  const titleHtml = card.title
    ? `<p style="margin:0;font-family:${SANS};font-size:19px;font-weight:700;letter-spacing:-0.025em;color:${ink};line-height:1.3;overflow-wrap:anywhere;">${esc(card.title)}</p>`
    : ''

  const leadNoteHtml = card.note
    ? `<p style="margin:${card.title ? '6px' : '0'} 0 0;font-family:${SANS};font-size:13px;line-height:1.65;color:${subInk};text-align:left;">${esc(card.note)}</p>`
    : ''

  const hasLead = Boolean(eyebrowHtml || titleHtml || leadNoteHtml)
  const leadBlockHtml = hasLead
    ? `<section style="padding:0 2px 16px;">${eyebrowHtml}${titleHtml}${leadNoteHtml}</section>`
    : ''

  const colophonLeft = [card.model, card.spec].filter(Boolean).join(' · ')
  const hasColophon = Boolean(colophonLeft || card.duration)
  const colophonHtml = hasColophon
    ? `<section style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 2px 0;">`
      + (colophonLeft
        ? `<span style="font-family:${MONO};font-size:10px;letter-spacing:0.9px;color:${metaInk};">${esc(colophonLeft)}</span>`
        : `<span style="font-size:10px;">&#8203;</span>`)
      + (card.duration
        ? `<span style="flex-shrink:0;font-family:${MONO};font-size:10.5px;font-weight:600;letter-spacing:0.8px;color:${durInk};">${esc(card.duration)}</span>`
        : '')
      + `</section>`
    : ''

  return `<section style="margin:26px 0;border-radius:16px;padding:22px 22px ${hasColophon ? '18px' : '22px'};background:${cardBg};border:1px solid ${cardBorder};box-shadow:${cardShadow};">`
    + leadBlockHtml
    + `<section data-video-slot="${esc(slotName)}" style="border-radius:10px;overflow:hidden;font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: wellBg, color: metaInk, pad: '58px 18px', border: wellBorder, radius: '10px' }, previewSlotHtml)
    + `</section>`
    + colophonHtml
    + `</section>`
}

// 03. 悬浮视窗 · Air（id: studio）— Apple.com Bento 柔雾托盘 + 全出血纯白浮卡
function renderAirCard(card, T, previewSlotHtml) {
  const isDark = T.st === 'dark' || T.st === 'noir'
  const trayBg = isDark ? '#141416' : '#F5F5F7'
  const trayBorder = isDark ? '#26262A' : '#EAEAEF'
  const innerBg = isDark ? '#1E1E22' : '#FFFFFF'
  const innerBorder = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'
  const innerShadow = isDark
    ? '0 12px 30px rgba(0,0,0,0.42),0 1px 2px rgba(0,0,0,0.28)'
    : '0 10px 28px rgba(0,0,0,0.05),0 1px 2px rgba(0,0,0,0.03)'
  const slotDivider = isDark ? '#2B2B30' : '#ECEEF3'
  const slotBg = isDark
    ? 'linear-gradient(180deg,#18181C 0%,#141418 100%)'
    : 'linear-gradient(180deg,#FAFBFD 0%,#F4F5F8 100%)'
  const slotInk = isDark ? '#8E8E93' : '#86868B'
  const ink = isDark ? '#F5F5F7' : '#1D1D1F'
  const muted = isDark ? '#A1A1A6' : '#6E6E73'
  const metaInk = isDark ? '#8E8E93' : '#86868B'
  const badgeBg = isDark ? 'rgba(255,255,255,0.08)' : T.soft
  const slotName = card.title || card.index || '悬浮视窗视频框'

  const specOrModel = card.spec || card.model
  const rightMeta = [specOrModel, card.duration].filter(Boolean).join(' · ')
  const hasChinHeader = Boolean(card.index || card.title || rightMeta)
  const hasChin = Boolean(hasChinHeader || card.note)

  const chinHtml = hasChin
    ? `<section style="padding:10px 16px ${card.note ? '14px' : '13px'};background:${innerBg};">`
      + (hasChinHeader
        ? `<section style="display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;">`
          + `<section style="display:flex;align-items:center;gap:8px;min-width:0;">`
          + (card.index
            ? `<span style="flex-shrink:0;display:inline-block;padding:2px 7px;border-radius:6px;background:${badgeBg};color:${T.main};font-family:${MONO};font-size:10px;font-weight:700;letter-spacing:0.8px;line-height:1.4;">${esc(card.index)}</span>`
            : '')
          + (card.title
            ? `<span style="font-family:${SANS};font-size:14.5px;font-weight:600;letter-spacing:-0.015em;color:${ink};line-height:1.35;overflow-wrap:anywhere;">${esc(card.title)}</span>`
            : '')
          + `</section>`
          + (rightMeta
            ? `<span style="flex-shrink:0;font-family:${MONO};font-size:10.5px;letter-spacing:0.6px;color:${metaInk};">${esc(rightMeta)}</span>`
            : '')
          + `</section>`
        : '')
      + (card.note
        ? `<p style="margin:${hasChinHeader ? '7px' : '0'} 0 0;font-family:${SANS};font-size:12.5px;line-height:1.62;color:${muted};text-align:left;">${esc(card.note)}</p>`
        : '')
      + `</section>`
    : ''

  return `<section style="margin:26px 0;border-radius:22px;padding:8px;background:${trayBg};border:1px solid ${trayBorder};">`
    + `<section style="border-radius:14px;overflow:hidden;background:${innerBg};border:1px solid ${innerBorder};box-shadow:${innerShadow};">`
    + `<section data-video-slot="${esc(slotName)}" style="overflow:hidden;font-size:0;line-height:0;">`
    + renderApertureInner(card, { bg: slotBg, color: slotInk, pad: '60px 18px', borderBottom: hasChin ? slotDivider : '' }, previewSlotHtml)
    + `</section>`
    + chinHtml
    + `</section></section>`
}

export function renderVideoCardHtml(rawCard, theme = {}, options = {}) {
  const card = normalizeVideoCard(rawCard)
  const T = { ...DEFAULT_THEME, ...(theme || {}) }
  const previewSlotHtml = typeof options?.previewSlotHtml === 'string' ? options.previewSlotHtml : ''
  if (card.style === 'editorial') return renderGalleryCard(card, T, previewSlotHtml)
  if (card.style === 'studio') return renderAirCard(card, T, previewSlotHtml)
  return renderTitaniumCard(card, T, previewSlotHtml)
}
