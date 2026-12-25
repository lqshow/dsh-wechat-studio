// 封面提示词槽位分类、解析与前端即时合成（纯函数，前后端共用）

const EXCLUDE_PATTERNS = [
  /色名|HEX|色值|配色|品牌色|强调色|主题色|背景辅助色|高亮色|主色|底色|背景色|文字色|字体色|点缀色|辅助色|颜色|色板|色调|UI\s*glow/i,
  /^表情\b|神情|姿态|动作模式|人物段|人物姿态/,
  /对象家族|为什么这类对象|右侧对象结构|对象锚定|对象内容组织|中上部视觉元素|毛毡场景|飘浮元素|背景氛围|窗口内容|文件树相关目录/,
  /^emoji\d*$/i,
]

const TEXT_INCLUDE_PATTERNS = [
  /主标题|副标题|标题|大字|第一行|第二行|高亮词|中文第一行|中文第二行/,
  /英文主题|英文眉题|眉题|胶囊标签|胶囊|角标|徽章|贴片|标签\d*|小字\d*|要点|命令行片段|动词列表|菜单行|品牌或产品名|对象标题/,
  /文案|文字|标语|口号|金句|正文|副标|页眉|页脚/,
  /\b(title|headline|subtitle|subhead|tagline|caption|eyebrow|kicker|badge|label|text|copy|slogan|quote|word|keyword|highlight|chip|pill)\b/i,
]

const NON_HIGHLIGHT_RE = /第二行.*非高亮|第二行.*普通/
const HIGHLIGHT_RE = /高亮词|(?<!非)高亮部分|强调词/
const FULL_LINE2_RE = /第二行完整文字/

/**
 * 将模板里的原始槽位名拆成简洁标签 + 填法提示。
 * 例如：「主标题第一行,5-7 字」 -> { label: '主标题第一行', hint: '5-7 字' }
 */
export function parseSlotMeta(rawName) {
  const raw = String(rawName ?? '').trim()
  const sepIndex = raw.search(/[:：,，]/)
  if (sepIndex === -1) return { rawName: raw, label: raw, hint: '' }
  const label = raw.slice(0, sepIndex).trim() || raw
  const hint = raw.slice(sepIndex + 1).trim()
  return { rawName: raw, label, hint }
}

export function isTextCoverSlot(rawName) {
  const raw = String(rawName ?? '').trim()
  if (!raw) return false
  if (EXCLUDE_PATTERNS.some(re => re.test(raw))) return false
  return TEXT_INCLUDE_PATTERNS.some(re => re.test(raw))
}

/**
 * 按模板槽位数组提取顶部「封面文字槽位」表单字段。
 * - 自动合并同名重复槽位（修改一处同步全部同名槽位）
 * - 自动隐藏可由「第二行非高亮部分 + 高亮词」推导的「第二行完整文字」
 *   （编辑前两者时通过 updateCoverSlotValue 自动联动更新它）
 */
export function extractEditableTextSlots(slots = [], values = []) {
  const list = Array.isArray(slots) ? slots : []
  const vals = Array.isArray(values) ? values : []

  const nonHighlightIdx = list.findIndex(name => NON_HIGHLIGHT_RE.test(name))
  const highlightIdx = list.findIndex(name => HIGHLIGHT_RE.test(name))
  const fullLine2Idx = list.findIndex(name => FULL_LINE2_RE.test(name))
  const autoDerivedFullLine2 = fullLine2Idx !== -1 && nonHighlightIdx !== -1 && highlightIdx !== -1

  const fields = []
  const byKey = new Map()

  for (let i = 0; i < list.length; i++) {
    const rawName = String(list[i] ?? '').trim()
    if (!isTextCoverSlot(rawName)) continue
    if (autoDerivedFullLine2 && i === fullLine2Idx) continue

    const meta = parseSlotMeta(rawName)
    // 同 label（如 kinetic 里的两个「英文主题词」）合并为一个输入框，同步写入所有关联索引
    const groupKey = meta.label
    const existing = byKey.get(groupKey)
    if (existing) {
      existing.indices.push(i)
      continue
    }
    const field = {
      key: `${groupKey}#${i}`,
      label: meta.label,
      hint: meta.hint,
      indices: [i],
      value: String(vals[i] ?? ''),
    }
    byKey.set(groupKey, field)
    fields.push(field)
  }

  return fields
}

const LINE1_RE = /主标题第一行|中文第一行|主标题普通|主标题前半|主标题(?!.*(?:第二行|高亮))|大标题|^标题$|\b(?:main\s*title|headline)\b/i
const EYEBROW_RE = /英文副标题|英文主题|英文眉题|眉题|品牌或产品名|\b(?:eyebrow|kicker)\b/i
const TAG_RE = /副标题|胶囊标签|胶囊|角标|徽章|贴片|小标签|标签\d*|小字\d*|要点|^第二行$|\b(?:subtitle|subhead|tagline|caption|badge|chip|pill)\b/i

/**
 * 将提取出的文字槽位按视觉层级分组，供校样台分层呈现：
 * - headline: { line1, line2Prefix, line2Highlight }（主标题，永远置顶）
 * - eyebrow: 眉题 / 英文主题 / 品牌名
 * - tags: 副标题标签 / 胶囊标签 / 小字 / 要点
 * - details: 画面辅助文字（对象标题、终端命令行片段、菜单行、其余自定义文字槽位）
 */
export function groupCoverTextSlots(slots = [], values = []) {
  const fields = extractEditableTextSlots(slots, values)
  const headline = { line1: null, line2Prefix: null, line2Highlight: null }
  const eyebrow = []
  const tags = []
  const details = []

  for (const field of fields) {
    const label = field.label
    if (!headline.line1 && LINE1_RE.test(label)) {
      headline.line1 = field
    } else if (!headline.line2Prefix && NON_HIGHLIGHT_RE.test(label)) {
      headline.line2Prefix = field
    } else if (!headline.line2Highlight && HIGHLIGHT_RE.test(label)) {
      headline.line2Highlight = field
    } else if (EYEBROW_RE.test(label)) {
      eyebrow.push(field)
    } else if (TAG_RE.test(label)) {
      tags.push(field)
    } else {
      details.push(field)
    }
  }

  return { headline, eyebrow, tags, details, all: fields }
}

/**
 * 更新某个文字槽位字段的值，并自动同步重复槽位和「第二行完整文字」。
 */
export function updateCoverSlotValues(slots = [], values = [], indices = [], nextValue = '') {
  const list = Array.isArray(slots) ? slots : []
  const next = Array.isArray(values) ? [...values] : []
  const clean = String(nextValue ?? '')
  for (const idx of indices) {
    if (idx >= 0 && idx < list.length) next[idx] = clean
  }

  const nonHighlightIdx = list.findIndex(name => NON_HIGHLIGHT_RE.test(name))
  const highlightIdx = list.findIndex(name => HIGHLIGHT_RE.test(name))
  const fullLine2Idx = list.findIndex(name => FULL_LINE2_RE.test(name))
  if (fullLine2Idx !== -1 && nonHighlightIdx !== -1 && highlightIdx !== -1) {
    if (indices.includes(nonHighlightIdx) || indices.includes(highlightIdx)) {
      const a = String(next[nonHighlightIdx] ?? '').trim()
      const b = String(next[highlightIdx] ?? '').trim()
      next[fullLine2Idx] = `${a}${b}`
    }
  }

  return next
}

/**
 * 用预分段模板（templateSegments）或已解析模板 + 槽位值数组即时合成最终提示词。
 * 优先使用预分段数组，避免人物描述中若含 {{...}} 被误识别为模板占位符。
 */
export function renderCoverPromptFromSlots(renderedTemplateOrSegments, values = [], { customStyle = false } = {}) {
  const vals = Array.isArray(values) ? values : []
  if (Array.isArray(renderedTemplateOrSegments)) {
    let out = ''
    for (let i = 0; i < renderedTemplateOrSegments.length; i++) {
      out += String(renderedTemplateOrSegments[i] ?? '')
      if (i < renderedTemplateOrSegments.length - 1) out += String(vals[i] ?? '')
    }
    return out
  }
  const source = String(renderedTemplateOrSegments ?? '')
  let index = 0
  return source.replace(/\{\{([^{}]+)\}\}/g, (full, raw) => {
    if (customStyle && !raw.trim()) return full
    const i = index++
    return String(vals[i] ?? '')
  })
}

function matchSpan(prompt, regex, groupIndex = 1) {
  const m = regex.exec(prompt)
  if (!m || m[groupIndex] == null) return null
  const full = m[0]
  const value = m[groupIndex]
  const offset = full.indexOf(value)
  if (offset === -1) return null
  const start = m.index + offset
  return { start, end: start + value.length, value }
}

/**
 * 从已生成的完整封面提示词中无损提取可快捷修改的文案片段（覆盖全部 7 套内置风格）。
 * 返回：{ line1, line2Prefix, line2Highlight, line2Full, eyebrow, subtitle }
 * 每项为 null 或 { key, label, value, start, end }。
 */
export function extractPromptRetouchFields(prompt) {
  const text = String(prompt ?? '')
  if (!text) return null

  const out = {
    line1: null,
    line2Prefix: null,
    line2Highlight: null,
    line2Full: null,
    eyebrow: null,
    subtitle: null,
    tags: [],
  }

  // 1) classic / editorial: Line 1 (white|pure black): "..." + Line 2 (mixed): "..." in WHITE/BLACK + ... + "..."
  const classicL1 = matchSpan(text, /Line 1 \([^)]+\):\s*"([^"\n]+)"/)
  const classicL2 = /Line 2 \(mixed\):\s*"([^"\n]+)"\s*in\s+(?:WHITE|BLACK)\s*\+(?:\s*" "\s*\+)?\s*"([^"\n]+)"/.exec(text)
  if (classicL1) out.line1 = { key: 'line1', label: '第一行大字', ...classicL1 }
  if (classicL2) {
    const pOffset = classicL2[0].indexOf(`"${classicL2[1]}"`) + 1
    const hSearchFrom = pOffset + classicL2[1].length + 1
    const hOffset = classicL2[0].indexOf(`"${classicL2[2]}"`, hSearchFrom) + 1
    out.line2Prefix = { key: 'line2Prefix', label: '第二行前半', start: classicL2.index + pOffset, end: classicL2.index + pOffset + classicL2[1].length, value: classicL2[1] }
    out.line2Highlight = { key: 'line2Highlight', label: '高亮词', start: classicL2.index + hOffset, end: classicL2.index + hOffset + classicL2[2].length, value: classicL2[2] }
  }

  // 2) campaign / grunge / kinetic: Line 1: the text "..." + Line 2: the text "...", where the characters "..." ... and the characters "..."
  if (!out.line1) {
    const triL1 = matchSpan(text, /(?:Line 1|Chinese title line 1):\s*the text\s*"([^"\n]+)"/i)
    if (triL1) out.line1 = { key: 'line1', label: '第一行大字', ...triL1 }
  }
  if (!out.line2Prefix) {
    const triL2 = /(?:Line 2|Chinese title line 2):\s*the text\s*"([^"\n]+)",\s*where the characters\s*"([^"\n]+)"[\s\S]{0,120}?and the characters\s*"([^"\n]+)"/i.exec(text)
    if (triL2) {
      const fOffset = triL2[0].indexOf(`"${triL2[1]}"`) + 1
      const pOffset = triL2[0].indexOf(`"${triL2[2]}"`, fOffset + triL2[1].length + 1) + 1
      const hOffset = triL2[0].indexOf(`"${triL2[3]}"`, pOffset + triL2[2].length + 1) + 1
      out.line2Full = { key: 'line2Full', label: '第二行完整文字', start: triL2.index + fOffset, end: triL2.index + fOffset + triL2[1].length, value: triL2[1] }
      out.line2Prefix = { key: 'line2Prefix', label: '第二行前半', start: triL2.index + pOffset, end: triL2.index + pOffset + triL2[2].length, value: triL2[2] }
      out.line2Highlight = { key: 'line2Highlight', label: '高亮词', start: triL2.index + hOffset, end: triL2.index + hOffset + triL2[3].length, value: triL2[3] }
    }
  }

  // 3) felt: 第一行「...」 + 第二行「...」纯黑 + 「...」用强调色
  if (!out.line1) {
    const feltL1 = matchSpan(text, /第一行「([^」\n]+)」/)
    if (feltL1) out.line1 = { key: 'line1', label: '第一行大字', ...feltL1 }
  }
  if (!out.line2Prefix) {
    const feltL2 = /第二行「([^」\n]+)」纯黑\s*\+\s*「([^」\n]+)」/.exec(text)
    if (feltL2) {
      const pOffset = feltL2[0].indexOf(`「${feltL2[1]}」`) + 1
      const hOffset = feltL2[0].indexOf(`「${feltL2[2]}」`, pOffset + feltL2[1].length + 1) + 1
      out.line2Prefix = { key: 'line2Prefix', label: '第二行前半', start: feltL2.index + pOffset, end: feltL2.index + pOffset + feltL2[1].length, value: feltL2[1] }
      out.line2Highlight = { key: 'line2Highlight', label: '高亮词', start: feltL2.index + hOffset, end: feltL2.index + hOffset + feltL2[2].length, value: feltL2[2] }
    }
  }

  // 4) magenta: 第一行（顶部压顶巨字）：英文「...」 + 第二行：中文「...」 + 第三行：中文「...」...紧接关键词「...」 + 第四行：小号黑色等宽英文「...」
  if (!out.line1) {
    const magL1 = matchSpan(text, /第二行：中文「([^」\n]+)」/)
    if (magL1) out.line1 = { key: 'line1', label: '第一行大字', ...magL1 }
  }
  if (!out.line2Prefix) {
    const magL2 = /第三行：中文「([^」\n]+)」[^\n]*?紧接关键词「([^」\n]+)」/.exec(text)
    if (magL2) {
      const pOffset = magL2[0].indexOf(`「${magL2[1]}」`) + 1
      const hOffset = magL2[0].indexOf(`「${magL2[2]}」`, pOffset + magL2[1].length + 1) + 1
      out.line2Prefix = { key: 'line2Prefix', label: '第二行前半', start: magL2.index + pOffset, end: magL2.index + pOffset + magL2[1].length, value: magL2[1] }
      out.line2Highlight = { key: 'line2Highlight', label: '高亮词', start: magL2.index + hOffset, end: magL2.index + hOffset + magL2[2].length, value: magL2[2] }
    }
  }

  // 4.5) 自定义风格常见的「TEXT IN THE IMAGE (...): 1) "..." / 1. "..."」编号清单格式
  if (!out.line1 && !out.line2Prefix) {
    const textBlock = /TEXT IN THE IMAGE[^\n:]*:\s*([\s\S]*?)(?:\.\s*Do not render|\n\n|STYLE\s*&|ASPECT RATIO|$)/i.exec(text)
    if (textBlock) {
      const blockStart = textBlock.index + textBlock[0].indexOf(textBlock[1])
      const itemRe = /(\d+)[.)、]\s*"([^"\n]+)"/g
      const items = []
      let im
      while ((im = itemRe.exec(textBlock[1])) !== null) {
        const val = im[2]
        const start = blockStart + im.index + im[0].indexOf(`"${val}"`) + 1
        items.push({ num: Number(im[1]), value: val, start, end: start + val.length })
      }
      if (items.length >= 1) out.line1 = { key: 'line1', label: '主标题', start: items[0].start, end: items[0].end, value: items[0].value, syncAllQuoted: true }
      if (items.length >= 2) out.line2Highlight = { key: 'line2Highlight', label: '高亮词 / 第二行', start: items[1].start, end: items[1].end, value: items[1].value, syncAllQuoted: true }
      for (let i = 2; i < items.length; i++) {
        out.tags.push({
          key: `tag:${i - 2}`,
          label: i === 2 ? '副标题' : `标签 ${i - 1}`,
          start: items[i].start,
          end: items[i].end,
          value: items[i].value,
          syncAllQuoted: true,
        })
      }
    }
  }

  // 5) 英文眉题 / 英文副标题
  const eyebrowSpan =
    matchSpan(text, /ENGLISH ACCENT TEXT[^\n]*:\n"([^"\n]+)"/)
    ?? matchSpan(text, /English eyebrow:\s*"([^"\n]+)"/i)
    ?? matchSpan(text, /第一行（顶部压顶巨字）：英文「([^」\n]+)」/)
    ?? matchSpan(text, /cropped at the edges:\s*"([^"\n]+)"/)
  if (eyebrowSpan) out.eyebrow = { key: 'eyebrow', label: '英文点缀 / 眉题', ...eyebrowSpan }

  // 6) 副标题条 / 小字要点
  const subtitleSpan =
    matchSpan(text, /SUBTITLE STRIP \(BELOW MAIN TITLE\):\n([^\n]+)/)
    ?? matchSpan(text, /Small monospace line under the title:\s*([^\n]+)/i)
    ?? matchSpan(text, /第四行：小号黑色等宽英文「([^」\n]+)」/)
  if (subtitleSpan) out.subtitle = { key: 'subtitle', label: '副标题 / 标签条', ...subtitleSpan }

  // 7) EDITORIAL MICRO-LABELS（campaign / editorial 风格的胶囊标签）
  const microMatch = /EDITORIAL MICRO-LABELS[^\n]*:\n([\s\S]*?)(?:\n- Style:|\n\n|$)/.exec(text)
  if (microMatch) {
    const blockStart = microMatch.index + microMatch[0].indexOf(microMatch[1])
    const block = microMatch[1]
    const quoteRe = /"([^"\n]+)"/g
    let qm
    let tagIndex = 0
    while ((qm = quoteRe.exec(block)) !== null) {
      const val = qm[1]
      if (val === '//') continue
      const start = blockStart + qm.index + 1
      out.tags.push({
        key: `tag:${tagIndex}`,
        label: `胶囊标签 ${tagIndex + 1}`,
        start,
        end: start + val.length,
        value: val,
      })
      tagIndex += 1
    }
  }

  const hasAny = Boolean(out.line1 || out.line2Prefix || out.line2Highlight || out.eyebrow || out.subtitle || out.tags.length)
  return hasAny ? out : null
}

/**
 * 精准替换完整提示词中对应文案片段的区间，并自动联动更新「第二行完整文字」。
 */
export function applyPromptRetouchEdit(prompt, fieldKey, nextValue) {
  const text = String(prompt ?? '')
  const parsed = extractPromptRetouchFields(text)
  if (!parsed) return text
  const target = fieldKey.startsWith('tag:')
    ? parsed.tags.find(item => item.key === fieldKey)
    : parsed[fieldKey]
  if (!target) return text

  const clean = String(nextValue ?? '')
  const replacements = []

  if (target.syncAllQuoted && target.value) {
    const needle = `"${target.value}"`
    let pos = 0
    while ((pos = text.indexOf(needle, pos)) !== -1) {
      replacements.push({ start: pos + 1, end: pos + 1 + target.value.length, value: clean })
      pos += needle.length
    }
  }
  if (!replacements.length) {
    replacements.push({ start: target.start, end: target.end, value: clean })
  }

  if (parsed.line2Full && (fieldKey === 'line2Prefix' || fieldKey === 'line2Highlight')) {
    const nextPrefix = fieldKey === 'line2Prefix' ? clean : (parsed.line2Prefix?.value ?? '')
    const nextHighlight = fieldKey === 'line2Highlight' ? clean : (parsed.line2Highlight?.value ?? '')
    replacements.push({
      start: parsed.line2Full.start,
      end: parsed.line2Full.end,
      value: `${nextPrefix.trim()}${nextHighlight.trim()}`,
    })
  }

  replacements.sort((a, b) => b.start - a.start)
  let result = text
  for (const rep of replacements) {
    result = result.slice(0, rep.start) + rep.value + result.slice(rep.end)
  }
  return result
}
