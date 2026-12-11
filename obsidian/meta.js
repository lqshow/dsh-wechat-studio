// 笔记 frontmatter ↔ 排版偏好、推草稿标题与文章对象（spec 5.5）。
import { resolveLayoutPreferences } from '../src/layout.js'

const FENCE = /^\s*(`{3,}|~{3,})/

/** 笔记里写了就用笔记的，否则用插件默认值；非法值由 resolveLayoutPreferences 过滤。 */
export function readLayoutPrefs(frontmatter, defaults) {
  const fm = frontmatter ?? {}
  return resolveLayoutPreferences(defaults, {
    layoutPreferences: { style: fm['wechat-style'], theme: fm['wechat-theme'], color: fm['wechat-color'] },
  })
}

/** 给 processFrontMatter 回调用：只动 wechat-* 三个字段。 */
export function applyLayoutPrefs(frontmatter, { style, theme, color }) {
  frontmatter['wechat-style'] = style
  frontmatter['wechat-theme'] = theme
  if (theme === 'custom' && color) frontmatter['wechat-color'] = color
  else delete frontmatter['wechat-color']
}

/** 笔记是否单独设置了 wechat-style / wechat-theme / wechat-color。 */
export function hasLayoutOverride(frontmatter) {
  const fm = frontmatter ?? {}
  return Boolean(fm['wechat-style'] || fm['wechat-theme'] || fm['wechat-color'])
}

/** 清除单篇覆盖，恢复跟随全局默认设置。 */
export function clearLayoutPrefs(frontmatter) {
  delete frontmatter['wechat-style']
  delete frontmatter['wechat-theme']
  delete frontmatter['wechat-color']
}

function firstH1(markdown) {
  let fence = null
  for (const line of String(markdown).split('\n')) {
    const mark = line.match(FENCE)?.[1]
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null; continue }
    if (mark) { fence = mark; continue }
    const h = line.match(/^#\s+(.+?)\s*#*\s*$/)
    if (h) return h[1]
  }
  return ''
}

/** 标题优先级：frontmatter title > 正文第一个 H1 > 文件名。 */
export function resolveTitle(frontmatter, markdown, basename) {
  const fm = typeof frontmatter?.title === 'string' ? frontmatter.title.trim() : ''
  return fm || firstH1(markdown) || basename
}

/** pushWechatDraft 要的文章对象：deriveDigest 读 summary 和 blocks。 */
export function toArticle({ title, frontmatter, markdown }) {
  const fm = frontmatter ?? {}
  const summary = [fm.description, fm.summary].find(v => typeof v === 'string' && v.trim()) ?? ''
  const blocks = String(markdown).split(/\n\s*\n/).map(text => ({ text: text.trim() })).filter(b => b.text && !/^#\s/.test(b.text))
  return { title, summary, blocks }
}
