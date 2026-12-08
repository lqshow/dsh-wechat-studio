// 公众号配图外框样式（Image Frame）：纯函数、无运行时依赖、100% 公众号白名单内联样式。

export const IMAGE_FRAME_STYLES = [
  {
    id: 'default',
    name: '默认',
    desc: '沿用当前排版风格自带的图片圆角、细边或柔和阴影',
  },
  {
    id: 'tab',
    name: '索引标签卡',
    desc: '用 ![短标 | 解读](url) 渲染顶部主题色凸耳与右侧说明，无短标时为纯净细边画框',
  },
]

export const IMAGE_FRAME_STYLE_IDS = IMAGE_FRAME_STYLES.map(item => item.id)

const DEFAULT_THEME = {
  st: 'std',
  main: '#C9643E',
  soft: '#FCF6F2',
  tint: '#F7E3D5',
  line: '#DAB196',
  mark: '#FCE7A6',
}

const MONO = "ui-monospace,'SFMono-Regular',Menlo,Monaco,Consolas,monospace"
const PLAIN_ALTS = new Set(['image', 'img', '图片'])

const esc = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

export function normalizeImageFrame(value, fallback = 'default') {
  const clean = String(value ?? '').trim().toLowerCase()
  return IMAGE_FRAME_STYLE_IDS.includes(clean) ? clean : fallback
}

/**
 * 解析 Markdown 图片 alt 文本：
 * - `libtv | 并发 9 个视频节点` → 左凸耳 `libtv`，右/底解读 `并发 9 个视频节点`
 * - `小某书整套卡片预览图`（≤ 12 字，无竖线）→ 左凸耳显示短标，右侧留白
 * - 长句（> 12 字，无竖线）→ 左凸耳仅显序号，长句作为解读显示在右侧或底部
 * - 空值 / image / img / 图片 → 视为无图注（isPlain = true）
 */
export function parseImageFrameAlt(alt) {
  const raw = String(alt ?? '').trim()
  if (!raw || PLAIN_ALTS.has(raw.toLowerCase())) {
    return { isPlain: true, label: '', note: '' }
  }
  const sepIndex = raw.search(/[|｜]/)
  if (sepIndex !== -1) {
    const label = raw.slice(0, sepIndex).trim()
    const note = raw.slice(sepIndex + 1).trim()
    if (!label && !note) return { isPlain: true, label: '', note: '' }
    return { isPlain: false, label, note }
  }
  if (Array.from(raw).length <= 12) {
    return { isPlain: false, label: raw, note: '' }
  }
  return { isPlain: false, label: '', note: raw }
}

/**
 * 渲染「索引标签卡（Editorial Tab）」配图 HTML 片段。
 * 100% 公众号内联样式，支持全部 15 套主题色（通过 T.main 占位色或真实色）与暗夜风格。
 */
export function renderTabImageHtml({ src, alt = '', theme = {}, captionHtml } = {}) {
  const T = { ...DEFAULT_THEME, ...theme }
  const isDark = T.st === 'dark' || T.st === 'noir'
  const frameBg = isDark ? '#1C212B' : '#F4F5F7'
  const frameBorder = isDark ? '#2C3444' : '#E2E5EB'
  const tabInk = isDark ? '#E6EAF0' : '#18181B'
  const noteColor = isDark ? '#8B95A3' : '#9CA3AF'
  const safeSrc = esc(src)
  const parsed = parseImageFrameAlt(alt)

  const hasLabel = !parsed.isPlain && Boolean(parsed.label)
  const hasNote = !parsed.isPlain && Boolean(parsed.note)
  const cardWrapStyle = 'display:inline-block;max-width:100%;text-align:left;vertical-align:top;box-sizing:border-box;'
  const imgStyle = 'display:block;max-width:100%;height:auto;margin:0 auto;vertical-align:top;border-radius:7px;'

  // 没有左凸耳短标时，不强行画空凸耳或默认编号，呈现同色系纯净细边圆角画框
  if (!hasLabel) {
    const body = `<section style="background:${frameBg};border:1px solid ${frameBorder};border-radius:12px;padding:7px;box-sizing:border-box;">`
      + `<img src="${safeSrc}" style="${imgStyle}"/>`
      + `</section>`
    const card = `<section style="${cardWrapStyle}">${body}</section>`
    const bottomCap = hasNote
      ? (typeof captionHtml === 'function'
          ? captionHtml(parsed.note)
          : `<p style="margin:10px 0 0;font-size:12.5px;color:${noteColor};text-align:center;line-height:1.6;">${esc(parsed.note)}</p>`)
      : ''
    return `<section data-image-frame="tab" style="margin:26px 0;text-align:center;">${card}${bottomCap}</section>`
  }

  const noteInline = hasNote && Array.from(parsed.note).length <= 22
  const noteBelow = hasNote && !noteInline

  const tabHtml = `<span style="display:inline-block;flex-shrink:0;position:relative;top:1px;z-index:2;background:${frameBg};border:1px solid ${frameBorder};border-bottom:0;border-top:2.5px solid ${T.main};border-radius:9px 9px 0 0;padding:5px 13px 6px 12px;font-family:${MONO};font-size:12px;font-weight:700;line-height:1.2;color:${tabInk};box-sizing:border-box;">`
    + esc(parsed.label)
    + `</span>`

  const sideNoteHtml = noteInline
    ? `<span style="font-size:11.5px;line-height:1.4;color:${noteColor};padding-bottom:6px;text-align:right;overflow-wrap:anywhere;">${esc(parsed.note)}</span>`
    : ''

  const topRow = `<section style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;padding-right:4px;">${tabHtml}${sideNoteHtml}</section>`
  const body = `<section style="background:${frameBg};border:1px solid ${frameBorder};border-radius:0 12px 12px 12px;padding:7px;box-sizing:border-box;">`
    + `<img src="${safeSrc}" style="${imgStyle}"/>`
    + `</section>`
  const card = `<section style="${cardWrapStyle}">${topRow}${body}</section>`

  const bottomCap = noteBelow
    ? (typeof captionHtml === 'function'
        ? captionHtml(parsed.note)
        : `<p style="margin:10px 0 0;font-size:12.5px;color:${noteColor};text-align:center;line-height:1.6;">${esc(parsed.note)}</p>`)
    : ''

  return `<section data-image-frame="tab" style="margin:26px 0;text-align:center;">${card}${bottomCap}</section>`
}
