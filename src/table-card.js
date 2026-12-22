// 公众号高级表格装裱引擎：纯函数、零运行时依赖、100% 公众号白名单内联样式。
// 方案 B：标准 GFM 表格 + 可选紧贴表头上一行的单行 HTML 注释指令 <!-- table ... -->。

export const TABLE_CARD_STYLES = [
  {
    id: 'warm',
    name: '暖纸圆角',
    en: 'WARM PAPER',
    badge: '默认首推',
    isDefault: true,
    desc: '温润米白表头、极细暖灰圆角框、零竖线与纯墨加粗数字，耐看度最高',
  },
  {
    id: 'editorial',
    name: '编辑部三线',
    en: 'EDITORIAL',
    badge: '深度专栏',
    desc: '刊物三线表秩序：顶底墨黑结构线、零外框零竖线，克制且极具权威感',
  },
  {
    id: 'atelier',
    name: '主题浮卡',
    en: 'ATELIER CARD',
    badge: '品牌质感',
    desc: '轻柔阴影圆角卡配主题柔雾表头与重点列主题色点睛，与文章配色一体',
  },
  {
    id: 'compare',
    name: '焦点横评',
    en: 'SPOTLIGHT',
    badge: 'A/B 横评',
    desc: '整列柔雾高亮带配顶部主题色冠线，一眼锁死胜出方案或核心实测列',
  },
  {
    id: 'noir',
    name: '暗黑遥测',
    en: 'OBSIDIAN',
    badge: 'AI 实测',
    desc: '暖黑曜石底面、精密仪器表头与象牙香槟亮字，硬核评测与暗夜风绝配',
  },
  {
    id: 'ledger',
    name: '精密账单',
    en: 'SPEC LEDGER',
    badge: '长表 / 清单',
    desc: '极微弱暖灰斑马纹与精算行高，配汇总底栏，专为 6 行以上参数表打磨',
  },
]

export const TABLE_CARD_STYLE_IDS = TABLE_CARD_STYLES.map(s => s.id)

export const TABLE_LIMITS = {
  minCols: 2,
  maxCols: 12,
  minRows: 1,
  maxRows: 60,
  maxCaption: 80,
  maxNote: 160,
}

const DEFAULT_THEME = {
  st: 'std',
  main: '#C9643E',
  soft: '#FCF6F2',
  tint: '#F7E3D5',
  line: '#DAB196',
  mark: '#FCE7A6',
}

const SANS = "-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Hiragino Sans GB','Helvetica Neue',sans-serif"
const MONO = "ui-monospace,'SFMono-Regular',Menlo,Consolas,monospace"

const DIRECTIVE_RE = /^\s*<!--\s*table(?:\s+([\s\S]*?))?\s*-->\s*$/i
const SEP_CELL_RE = /^:?-{2,}:?$/
const DARK_LAYOUT_STYLES = new Set(['dark', 'noir'])
const CELL_BR_RE = /<br\s*\/?>/gi

function maxCellLineLength(raw) {
  const lines = String(raw ?? '')
    .replace(/(\*\*|==|`|~~|\+\+|<\/?u>)/gi, '')
    .split(CELL_BR_RE)
  let max = 0
  for (const line of lines) {
    const len = [...line.trim()].length
    if (len > max) max = len
  }
  return max
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function sanitizeDirectiveText(raw, maxLen) {
  return String(raw ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/-->/g, '—>')
    .replace(/<!--/g, '<—')
    .trim()
    .slice(0, maxLen)
}

function escapeDirectiveQuote(raw) {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function splitPipeRow(line) {
  let s = String(line ?? '').trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|')) {
    let bs = 0
    for (let k = s.length - 2; k >= 0 && s[k] === '\\'; k--) bs += 1
    if (bs % 2 === 0) s = s.slice(0, -1)
  }
  const cells = []
  let cur = ''
  let i = 0
  while (i < s.length) {
    if (s[i] === '\\') {
      let j = i
      while (j < s.length && s[j] === '\\') j += 1
      if (j < s.length && s[j] === '|') {
        const count = j - i
        cur += '\\'.repeat(Math.floor(count / 2))
        if (count % 2 === 1) {
          cur += '|'
        } else {
          cells.push(cur.trim())
          cur = ''
        }
        i = j + 1
        continue
      }
      cur += s.slice(i, j)
      i = j
      continue
    }
    if (s[i] === '|') {
      cells.push(cur.trim())
      cur = ''
      i += 1
      continue
    }
    cur += s[i]
    i += 1
  }
  cells.push(cur.trim())
  return cells
}

function isSeparatorLine(line) {
  const s = String(line ?? '').trim()
  if (!s.includes('|')) return false
  const cells = splitPipeRow(s)
  return cells.length >= 1 && cells.every(c => SEP_CELL_RE.test(c))
}

function parseAlignments(line, colCount) {
  const cells = splitPipeRow(line)
  return Array.from({ length: colCount }, (_, idx) => {
    const token = (cells[idx] ?? '').trim()
    const left = token.startsWith(':')
    const right = token.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    return 'left'
  })
}

export function isTableDirectiveLine(line) {
  return DIRECTIVE_RE.test(String(line ?? ''))
}

export function parseTableDirective(line) {
  const match = DIRECTIVE_RE.exec(String(line ?? ''))
  if (!match) return null
  const body = match[1] ?? ''
  const out = {
    style: '',
    explicitStyle: false,
    caption: '',
    note: '',
    emphasisCol: -1,
    hasTotal: false,
  }
  const attrRe = /([a-zA-Z\u4e00-\u9fff_-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+))/g
  let m
  while ((m = attrRe.exec(body)) !== null) {
    const key = m[1].toLowerCase()
    const rawVal = m[2] !== undefined
      ? m[2].replace(/\\(["\\])/g, '$1')
      : m[3] !== undefined
        ? m[3].replace(/\\(['\\])/g, '$1')
        : m[4]
    if (key === 'style' || key === '风格' || key === '样式') {
      const id = rawVal.trim().toLowerCase()
      if (TABLE_CARD_STYLE_IDS.includes(id)) {
        out.style = id
        out.explicitStyle = true
      }
    } else if (key === 'caption' || key === 'title' || key === '表题' || key === '标题') {
      out.caption = sanitizeDirectiveText(rawVal, TABLE_LIMITS.maxCaption)
    } else if (key === 'note' || key === 'footer' || key === '表注' || key === '说明') {
      out.note = sanitizeDirectiveText(rawVal, TABLE_LIMITS.maxNote)
    } else if (key === 'em' || key === 'emphasis' || key === '重点列') {
      const n = Number.parseInt(rawVal, 10)
      if (Number.isFinite(n) && n >= 1) out.emphasisCol = n - 1
      else out.emphasisCol = -1
    } else if (key === 'total' || key === 'summary' || key === '汇总') {
      out.hasTotal = ['true', '1', 'yes', 'on'].includes(rawVal.trim().toLowerCase())
    }
  }
  return out
}

export function parseTableCardBlock(text) {
  const lines = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(l => l.trimEnd())
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (lines.length < 2) return null

  let directive = null
  let idx = 0
  if (isTableDirectiveLine(lines[0])) {
    directive = parseTableDirective(lines[0])
    idx = 1
  }
  if (lines.length - idx < 2) return null

  const headerLine = lines[idx].trim()
  const sepLine = lines[idx + 1].trim()
  if (!headerLine.includes('|') || !isSeparatorLine(sepLine)) return null

  const headers = splitPipeRow(headerLine)
  const colCount = headers.length
  if (colCount < 1) return null
  const alignments = parseAlignments(sepLine, colCount)

  const rows = []
  for (let i = idx + 2; i < lines.length; i++) {
    const ln = lines[i].trim()
    if (!ln || !ln.includes('|')) return null
    const cells = splitPipeRow(ln)
    rows.push(Array.from({ length: colCount }, (_, c) => cells[c] ?? ''))
  }

  let emphasisCol = directive?.emphasisCol ?? -1
  if (emphasisCol >= colCount) emphasisCol = -1

  return {
    style: directive?.style ?? '',
    explicitStyle: Boolean(directive?.explicitStyle),
    caption: directive?.caption ?? '',
    note: directive?.note ?? '',
    emphasisCol,
    hasTotal: Boolean(directive?.hasTotal),
    headers,
    alignments,
    rows,
  }
}

export function isTableCardText(text) {
  return parseTableCardBlock(text) !== null
}

export function isModalEditableTable(table) {
  if (!table || !Array.isArray(table.headers) || !Array.isArray(table.rows)) {
    return { ok: false, reason: '表格格式无法识别，请点「源码」直接编辑。' }
  }
  const cols = table.headers.length
  const rows = table.rows.length
  if (cols < TABLE_LIMITS.minCols) {
    return { ok: false, reason: `可视化表格编辑至少需要 ${TABLE_LIMITS.minCols} 列，请点「源码」编辑。` }
  }
  if (cols > TABLE_LIMITS.maxCols) {
    return { ok: false, reason: `该表有 ${cols} 列，超过可视化编辑上限（${TABLE_LIMITS.maxCols} 列），请点「源码」直接编辑。` }
  }
  if (rows < TABLE_LIMITS.minRows) {
    return { ok: false, reason: `可视化表格编辑至少需要 ${TABLE_LIMITS.minRows} 行数据，请点「源码」编辑。` }
  }
  if (rows > TABLE_LIMITS.maxRows) {
    return { ok: false, reason: `该表有 ${rows} 行，超过可视化编辑上限（${TABLE_LIMITS.maxRows} 行），请点「源码」直接编辑。` }
  }
  return { ok: true, reason: '' }
}

export function resolveEffectiveTableStyle(spec, layoutStyle = 'std') {
  const raw = String(spec?.style ?? '').trim().toLowerCase()
  if (TABLE_CARD_STYLE_IDS.includes(raw)) return raw
  return DARK_LAYOUT_STYLES.has(layoutStyle) ? 'noir' : 'warm'
}

function escapeCellForMarkdown(cell) {
  // 仅对紧邻 `|` 的反斜杠串与 `|` 本身做表分隔符转义，不误伤 `\.` / `\+` 等 Markdown 转义或路径反斜杠
  return String(cell ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .replace(/(\\*)\|/g, (_, bs) => '\\'.repeat(bs.length * 2 + 1) + '|')
}

export function formatTableCardMarkdown(spec, options = {}) {
  const headers = Array.isArray(spec?.headers) ? spec.headers : []
  if (!headers.length) throw new Error('表格至少需要表头。')
  const colCount = headers.length
  const alignments = Array.from({ length: colCount }, (_, i) => {
    const a = spec?.alignments?.[i]
    return a === 'center' || a === 'right' ? a : 'left'
  })
  const rows = Array.isArray(spec?.rows) ? spec.rows : []
  const rawStyle = String(spec?.style ?? '').trim().toLowerCase()
  const style = TABLE_CARD_STYLE_IDS.includes(rawStyle) ? rawStyle : ''
  const layoutStyle = options.layoutStyle ?? 'std'
  const autoDefaultStyle = DARK_LAYOUT_STYLES.has(layoutStyle) ? 'noir' : 'warm'
  const explicitStyle = options.explicitStyle !== undefined
    ? Boolean(options.explicitStyle)
    : Boolean(spec?.explicitStyle)

  const caption = sanitizeDirectiveText(spec?.caption, TABLE_LIMITS.maxCaption)
  const note = sanitizeDirectiveText(spec?.note, TABLE_LIMITS.maxNote)
  const emphasisCol = Number.isInteger(spec?.emphasisCol) && spec.emphasisCol >= 0 && spec.emphasisCol < colCount
    ? spec.emphasisCol
    : -1
  const hasTotal = Boolean(spec?.hasTotal)

  const parts = []
  if (style && (explicitStyle || style !== autoDefaultStyle)) {
    parts.push(`style=${style}`)
  }
  if (caption) parts.push(`caption="${escapeDirectiveQuote(caption)}"`)
  if (note) parts.push(`note="${escapeDirectiveQuote(note)}"`)
  if (emphasisCol >= 0) parts.push(`em=${emphasisCol + 1}`)
  if (hasTotal) parts.push('total=true')

  const alignToken = a => (a === 'right' ? '---:' : a === 'center' ? ':---:' : ':---')
  const lines = []
  if (parts.length) lines.push(`<!-- table ${parts.join(' ')} -->`)
  lines.push('| ' + headers.map(c => escapeCellForMarkdown(c) || ' ').join(' | ') + ' |')
  lines.push('| ' + alignments.map(alignToken).join(' | ') + ' |')
  for (const r of rows) {
    lines.push('| ' + Array.from({ length: colCount }, (_, j) => escapeCellForMarkdown(r?.[j] ?? '')).join(' | ') + ' |')
  }
  return lines.join('\n')
}

function looksNumeric(text) {
  const lines = String(text ?? '')
    .replace(/(\*\*|==|`|~~|\+\+|<\/?u>)/gi, '')
    .split(CELL_BR_RE)
    .map(s => s.trim())
    .filter(Boolean)
  if (!lines.length) return false
  const strictRe = /^[¥$€£+\-≈~]?\s*\d[\d,./:%×x\s\-]*([A-Za-z%]+|Tapies|min|ms|秒|分|元|万|亿|\/ ?[篇月天年]|\/ ?10)?$/i
  const unitRe = /\d+\s*(Tapies|vs|\/|%|ms|fps|p\b|¥)/i
  return lines.every(s => strictRe.test(s)) || lines.some(s => unitRe.test(s))
}

function decodeBasicEntities(s) {
  return String(s ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}

function parseHtmlTable(rawHtml) {
  const html = String(rawHtml ?? '')
  const tableMatch = /<table\b[\s\S]*?<\/table>/i.exec(html)
  if (!tableMatch) return null
  const trMatches = tableMatch[0].match(/<tr\b[\s\S]*?<\/tr>/gi)
  if (!trMatches || trMatches.length < 2) return null
  const grid = []
  for (const tr of trMatches) {
    const cells = []
    const cellRe = /<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi
    let m
    while ((m = cellRe.exec(tr)) !== null) {
      const rawCell = m[1]
        .replace(/<br\s*\/?>/gi, '\x00')
        .replace(/<\/(?:p|div|li)>/gi, '\x00')
        .replace(/<[^>]+>/g, '')
      const cleaned = decodeBasicEntities(rawCell)
        .split('\x00')
        .map(line => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('<br>')
      cells.push(cleaned)
    }
    if (cells.length) grid.push(cells)
  }
  return grid.length >= 2 ? grid : null
}

function parseCsvLine(line) {
  const out = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1 }
      else if (ch === '"') inQuotes = false
      else cur += ch
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      out.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur.trim())
  return out
}

function inferPasteMeta(headers, rows, presetAlignments = null) {
  const cols = headers.length
  if (cols < TABLE_LIMITS.minCols) return null
  if (cols > TABLE_LIMITS.maxCols) {
    throw new Error(`粘贴的表格有 ${cols} 列，超出上限（最多 ${TABLE_LIMITS.maxCols} 列）。`)
  }
  if (rows.length < TABLE_LIMITS.minRows) return null
  if (rows.length > TABLE_LIMITS.maxRows) {
    throw new Error(`粘贴的表格有 ${rows.length} 行数据，超出上限（最多 ${TABLE_LIMITS.maxRows} 行）。`)
  }
  const normalizedRows = rows.map(r => Array.from({ length: cols }, (_, i) => String(r[i] ?? '').trim()))
  const lastCol = cols - 1
  const numericHits = normalizedRows.filter(r => looksNumeric(r[lastCol])).length
  const lastIsNumeric = numericHits > 0 && numericHits >= Math.ceil(normalizedRows.length * 0.6)

  const alignments = presetAlignments
    ? presetAlignments.slice(0, cols)
    : Array.from({ length: cols }, (_, i) => (i === lastCol && lastIsNumeric ? 'right' : 'left'))

  return {
    headers: headers.map(h => String(h ?? '').trim()),
    rows: normalizedRows,
    alignments,
    emphasisCol: lastIsNumeric ? lastCol : -1,
  }
}

export function parsePastedTable(rawText, rawHtml = '') {
  // 1. HTML <table> 优先（Excel / 飞书 / Numbers / 网页复制）
  const htmlGrid = parseHtmlTable(rawHtml)
  if (htmlGrid) {
    const maxCols = Math.max(...htmlGrid.map(r => r.length))
    if (maxCols >= TABLE_LIMITS.minCols) {
      const headers = Array.from({ length: maxCols }, (_, i) => htmlGrid[0][i] ?? '')
      return inferPasteMeta(headers, htmlGrid.slice(1))
    }
  }

  const text = String(rawText ?? '').replace(/\r\n?/g, '\n').trim()
  if (!text) return null

  // 2. 标准 Markdown 表格（含可选指令）
  const mdParsed = parseTableCardBlock(text)
  if (mdParsed) {
    return inferPasteMeta(mdParsed.headers, mdParsed.rows, mdParsed.alignments)
  }

  const lines = text.split('\n').map(l => l.trimEnd()).filter(l => l.trim())
  if (lines.length < 2) return null

  // 3. TSV（制表符分隔）
  if (lines[0].includes('\t')) {
    const grid = lines.map(l => l.split('\t').map(c => c.trim()))
    const maxCols = Math.max(...grid.map(r => r.length))
    if (maxCols >= TABLE_LIMITS.minCols) {
      const headers = Array.from({ length: maxCols }, (_, i) => grid[0][i] ?? '')
      return inferPasteMeta(headers, grid.slice(1))
    }
  }

  // 4. 简易管道分隔（无分隔行）
  if (lines[0].includes('|')) {
    const grid = lines
      .map(l => splitPipeRow(l))
      .filter(r => !r.every(c => SEP_CELL_RE.test(c)))
    if (grid.length >= 2 && grid[0].length >= TABLE_LIMITS.minCols) {
      return inferPasteMeta(grid[0], grid.slice(1))
    }
  }

  // 5. CSV（需所有行均含逗号且列数一致）
  if (lines[0].includes(',') && lines.every(l => l.includes(','))) {
    const grid = lines.map(parseCsvLine)
    const cols = grid[0].length
    if (cols >= TABLE_LIMITS.minCols && grid.every(r => r.length === cols)) {
      return inferPasteMeta(grid[0], grid.slice(1))
    }
  }

  return null
}

export function tryImportClipboardTable(rawText, rawHtml = '') {
  try {
    const table = parsePastedTable(rawText, rawHtml)
    if (!table) return { status: 'ignore' }
    return { status: 'table', table }
  } catch (err) {
    return { status: 'error', error: err?.message || '粘贴的表格超出支持范围。' }
  }
}

function estimateColMinWidth(colIdx, headers, rows) {
  let maxLen = maxCellLineLength(headers[colIdx])
  for (const r of rows) {
    const len = maxCellLineLength(r?.[colIdx])
    if (len > maxLen) maxLen = len
  }
  if (headers.length <= 3) {
    if (colIdx === 0) return maxLen >= 8 ? '152px' : '96px'
    if (colIdx === headers.length - 1) return maxLen > 12 ? '136px' : '104px'
    return '148px'
  }
  if (colIdx === 0) return '114px'
  return maxLen > 14 ? '146px' : '96px'
}

export function isSafeHttpUrl(raw) {
  try {
    const parsed = new URL(String(raw ?? '').trim())
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
  } catch {
    return false
  }
}

export function isSafeWechatArticleUrl(raw) {
  try {
    const parsed = new URL(String(raw ?? '').trim())
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return false
    const host = parsed.hostname.toLowerCase()
    return host === 'mp.weixin.qq.com' || host.endsWith('.mp.weixin.qq.com')
  } catch {
    return false
  }
}

function isSafeImageSrc(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return false
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return isSafeHttpUrl(s)
  return !s.startsWith('//')
}

function renderCellInline(raw, opts) {
  const { boldColor, codeBg, codeColor, pillBg, pillColor, linkColor, linkLine, isDark, renderLink } = opts
  let s = String(raw ?? '').trim()
  const stash = []
  const put = h => { stash.push(h); return `\x00${stash.length - 1}\x00` }
  const unstash = str => str.replace(/\x00(\d+)\x00/g, (full, i) => stash[Number(i)] ?? full)

  // 1. 行内代码先收起，保护内部符号
  s = s.replace(/`([^`]+)`/g, (_, m) =>
    put(`<code style="font-family:${MONO};font-size:12.5px;background:${codeBg};color:${codeColor};padding:1.5px 6px;border-radius:4px;white-space:nowrap;">${esc(m)}</code>`),
  )
  // 2. 行内图片先于链接收起，避免 ![alt](url) 被误判为外链
  s = s.replace(/!\[((?:\\.|[^\]\\])*)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g, (full, _alt, url) => {
    if (!isSafeImageSrc(url)) return put(esc(full))
    return put(`<img src="${esc(url)}" style="max-width:100%;vertical-align:middle;"/>`)
  })
  // 3. 链接收起，支持 layout.js 注入脚注回调，并与 layout.js 共享严格域名校验
  s = s.replace(/\[([^\]]+)\]\(<?([^)\s>]+)>?\)/g, (_, label, url) => {
    if (typeof renderLink === 'function') return put(renderLink(label, url, { linkColor, linkLine, isDark }))
    if (isSafeWechatArticleUrl(url)) {
      return put(`<a href="${esc(url)}" style="color:${linkColor};text-decoration:none;border-bottom:1px solid ${linkLine};">${esc(label)}</a>`)
    }
    return put(`<span style="color:${linkColor};border-bottom:1px solid ${linkLine};">${esc(label)}</span>`)
  })
  // 3.5. Markdown 标点转义（如飞书导入的 \+ \. \- \_）先收起，既还原字面符号又不触发行内格式化
  s = s.replace(/\\([*_{}[\]()#+\-.!>~=])/g, (_, ch) => put(esc(ch)))
  // 4. 转义剩余文本
  s = esc(s)
  // 4.5. 单元格换行符 <br> / <br/> / <br /> -> <br/>（行内代码已先收起，不误伤 `<br>`，且不放行带属性标签；直接输出避免在 ==胶囊== 等外层占位符内嵌套残留）
  s = s.replace(/[ \t]*&lt;br\s*\/?&gt;[ \t]*/gi, '<br/>')
  // 5. ==微胶囊标签==
  s = s.replace(/==(?=\S)(.+?)(?<=\S)==/g, (_, m) =>
    put(`<span style="display:inline-block;margin-left:5px;padding:1.5px 7px;border-radius:99px;font-size:11px;font-weight:700;letter-spacing:0.02em;vertical-align:1px;background:${pillBg};color:${pillColor};white-space:nowrap;">${unstash(m)}</span>`),
  )
  // 6. **加粗** -> 纯墨色/主题色 Crisp Bold，绝不用正文荧光笔底色
  s = s.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, (_, m) =>
    `<strong style="font-weight:700;color:${boldColor};">${m}</strong>`,
  )
  // 7. ++下划线++ 与 <u>下划线</u>
  s = s.replace(/\+\+(?=\S)(.+?)(?<=\S)\+\+|&lt;u&gt;(.+?)&lt;\/u&gt;/g, (_, a, b) =>
    `<span style="border-bottom:1.5px solid ${linkColor};padding-bottom:1px;">${a || b}</span>`,
  )
  // 8. ~~删除线~~
  s = s.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, (_, m) =>
    `<span style="text-decoration:line-through;color:${isDark ? '#646D7A' : '#A1A1AA'};">${m}</span>`,
  )
  // 9. *斜体/轻强调*
  s = s.replace(/(?<![*\w])\*(?![\s*])(.+?)(?<![\s*])\*(?![*\w])/g, (_, m) =>
    `<em style="font-style:normal;color:${linkColor};">${m}</em>`,
  )

  return unstash(s)
}

function getSkinTokens(style, T, onDarkPaper) {
  if (style === 'editorial' && onDarkPaper) {
    return {
      outer: 'margin:26px 0;',
      frame: 'border-top:2px solid #E8E4DC;border-bottom:1.5px solid #E8E4DC;',
      thBg: 'transparent',
      thColor: '#F3F0EA',
      thBorder: '1px solid #E8E4DC',
      thFont: 'font-size:12.5px;font-weight:700;letter-spacing:0.05em;',
      tdColor: '#B8B3AA',
      firstColor: '#F3F0EA',
      firstWeight: '600',
      emColor: '#F6E0B5',
      rowBorder: '1px solid #2C2A27',
      zebraBg: '',
      totalBg: '#1D1B18',
      totalBorder: '1px solid #E8E4DC',
      padHead: '11px 12px 10px',
      padBody: '14px 12px',
      edgeExtra: 4,
      boldColor: '#FFFFFF',
      codeBg: '#262320',
      codeColor: '#F6E0B5',
      pillBg: '#2D2924',
      pillColor: '#F6E0B5',
      captionColor: '#F3F0EA',
      noteColor: '#9A948A',
      dotColor: '#F6E0B5',
      isDark: true,
    }
  }
  const map = {
    warm: {
      outer: 'margin:24px 0;border:1px solid #EAE5DC;border-radius:12px;background:#FFFFFF;overflow:hidden;',
      thBg: '#F7F5F0',
      thColor: '#4A453E',
      thBorder: '1px solid #EAE5DC',
      thFont: 'font-size:13px;font-weight:600;letter-spacing:0.02em;',
      tdColor: '#2B2825',
      firstColor: '#1F1D1A',
      firstWeight: '500',
      emColor: '#141311',
      rowBorder: '1px solid #F0ECE4',
      zebraBg: '',
      totalBg: '#FAF8F4',
      totalBorder: '1.5px solid #DED7CA',
      padHead: '13px 16px',
      padBody: '15px 16px',
      edgeExtra: 20,
      boldColor: '#141311',
      codeBg: '#F3F0EA',
      codeColor: '#3B3630',
      pillBg: T.soft,
      pillColor: T.main,
      captionBg: '#FFFFFF',
      captionColor: '#1F1D1A',
      captionRule: '1px solid #F0ECE4',
      noteBg: '#FCFBF8',
      noteColor: '#8A8378',
      noteBorder: '1px solid #F0ECE4',
      dotColor: T.main,
      isDark: false,
    },
    editorial: {
      outer: 'margin:26px 0;',
      frame: 'border-top:2px solid #18181B;border-bottom:1.5px solid #18181B;',
      thBg: 'transparent',
      thColor: '#18181B',
      thBorder: '1px solid #18181B',
      thFont: 'font-size:12.5px;font-weight:700;letter-spacing:0.05em;',
      tdColor: '#3F3F46',
      firstColor: '#18181B',
      firstWeight: '600',
      emColor: T.main === '#1A1D23' ? '#111111' : T.main,
      rowBorder: '1px solid #ECEAE4',
      zebraBg: '',
      totalBg: '#F9F8F5',
      totalBorder: '1px solid #18181B',
      padHead: '11px 12px 10px',
      padBody: '14px 12px',
      edgeExtra: 4,
      boldColor: '#111111',
      codeBg: '#F4F4F5',
      codeColor: '#27272A',
      pillBg: '#F4F4F5',
      pillColor: '#18181B',
      captionColor: '#18181B',
      noteColor: '#71717A',
      dotColor: T.main,
      isDark: false,
    },
    atelier: {
      outer: `margin:26px 0;border:1px solid ${T.tint};border-radius:14px;background:#FFFFFF;overflow:hidden;box-shadow:0 6px 24px rgba(17,24,39,0.045);`,
      thBg: T.soft,
      thColor: T.main,
      thBorder: `1px solid ${T.tint}`,
      thFont: 'font-size:12.5px;font-weight:700;letter-spacing:0.03em;',
      tdColor: '#374151',
      firstColor: '#111827',
      firstWeight: '600',
      emColor: T.main,
      rowBorder: '1px solid #F3F4F6',
      zebraBg: '',
      totalBg: T.soft,
      totalBorder: `1.5px solid ${T.tint}`,
      padHead: '13px 16px',
      padBody: '14px 16px',
      edgeExtra: 20,
      boldColor: '#111827',
      codeBg: T.soft,
      codeColor: T.main,
      pillBg: T.tint,
      pillColor: T.main,
      captionBg: '#FFFFFF',
      captionColor: '#111827',
      captionRule: `1px solid ${T.tint}`,
      noteBg: '#FAFAFB',
      noteColor: '#6B7280',
      noteBorder: '1px solid #F3F4F6',
      dotColor: T.main,
      isDark: false,
    },
    compare: {
      outer: 'margin:24px 0;border:1px solid #E6E3DC;border-radius:12px;background:#FFFFFF;overflow:hidden;',
      thBg: '#FAF9F7',
      thColor: '#64605A',
      thBorder: '1px solid #EAE6DF',
      thFont: 'font-size:12.5px;font-weight:600;letter-spacing:0.02em;',
      tdColor: '#3F3D39',
      firstColor: '#6B665F',
      firstWeight: '500',
      emColor: '#141311',
      rowBorder: '1px solid #F1EEE8',
      zebraBg: '',
      totalBg: '#F7F5F0',
      totalBorder: '1.5px solid #DED9CE',
      padHead: '13px 14px',
      padBody: '14px 14px',
      edgeExtra: 18,
      boldColor: '#141311',
      codeBg: '#F3F1EC',
      codeColor: '#3D3A35',
      pillBg: T.main,
      pillColor: '#FFFFFF',
      captionBg: '#FFFFFF',
      captionColor: '#1A1917',
      captionRule: '1px solid #F0ECE4',
      noteBg: '#FCFBF9',
      noteColor: '#8A847A',
      noteBorder: '1px solid #F0ECE4',
      dotColor: T.main,
      isDark: false,
    },
    noir: {
      outer: 'margin:26px 0;border:1px solid #282D36;border-radius:12px;background:#14171C;overflow:hidden;',
      thBg: '#1C2028',
      thColor: '#98A4B6',
      thBorder: '1px solid #2A303B',
      thFont: 'font-size:12px;font-weight:600;letter-spacing:0.05em;',
      tdColor: '#C5CDD9',
      firstColor: '#EEF2F7',
      firstWeight: '600',
      emColor: '#F6E0B5',
      rowBorder: '1px solid #222630',
      zebraBg: '',
      totalBg: '#1A1E26',
      totalBorder: '1px solid #323947',
      padHead: '13px 16px',
      padBody: '14px 16px',
      edgeExtra: 20,
      boldColor: '#FFFFFF',
      codeBg: '#232833',
      codeColor: '#E8C991',
      pillBg: '#2B313E',
      pillColor: '#F2D399',
      captionBg: '#14171C',
      captionColor: '#F3F5F8',
      captionRule: '1px solid #252A34',
      noteBg: '#12151A',
      noteColor: '#7D8796',
      noteBorder: '1px solid #222630',
      dotColor: '#E8C991',
      isDark: true,
    },
    ledger: {
      outer: 'margin:24px 0;border:1px solid #E4E4E7;border-radius:10px;background:#FFFFFF;overflow:hidden;',
      thBg: '#F8F8F7',
      thColor: '#52525B',
      thBorder: '1px solid #E4E4E7',
      thFont: 'font-size:12px;font-weight:600;letter-spacing:0.03em;',
      tdColor: '#3F3F46',
      firstColor: '#18181B',
      firstWeight: '500',
      emColor: '#111111',
      rowBorder: '1px solid #F1F1F2',
      zebraBg: '#FAFAF8',
      totalBg: '#F5F3EE',
      totalBorder: '1.5px solid #D4D1C8',
      padHead: '11px 14px',
      padBody: '11.5px 14px',
      edgeExtra: 18,
      boldColor: '#111111',
      codeBg: '#F4F4F5',
      codeColor: '#3F3F46',
      pillBg: T.soft,
      pillColor: T.main,
      captionBg: '#FFFFFF',
      captionColor: '#18181B',
      captionRule: '1px solid #ECECEE',
      noteBg: '#FAFAFA',
      noteColor: '#71717A',
      noteBorder: '1px solid #EFEFF1',
      dotColor: T.main,
      isDark: false,
    },
  }
  return map[style] ?? map.warm
}

export function renderTableCardHtml(spec, theme = DEFAULT_THEME, options = {}) {
  const headers = Array.isArray(spec?.headers) ? spec.headers : []
  const colCount = headers.length
  if (!colCount) return ''

  const T = { ...DEFAULT_THEME, ...(theme ?? {}) }
  const style = resolveEffectiveTableStyle(spec, T.st)
  const onDarkPaper = DARK_LAYOUT_STYLES.has(T.st)
  const skin = getSkinTokens(style, T, onDarkPaper)

  const rows = Array.isArray(spec?.rows) ? spec.rows : []
  const alignments = Array.from({ length: colCount }, (_, i) => {
    const a = spec?.alignments?.[i]
    return a === 'center' || a === 'right' ? a : 'left'
  })
  const emphasisCol = Number.isInteger(spec?.emphasisCol) && spec.emphasisCol >= 0 && spec.emphasisCol < colCount
    ? spec.emphasisCol
    : -1
  const spotlightCol = style === 'compare' ? (emphasisCol >= 0 ? emphasisCol : colCount - 1) : -1
  const caption = sanitizeDirectiveText(spec?.caption, TABLE_LIMITS.maxCaption)
  const note = sanitizeDirectiveText(spec?.note, TABLE_LIMITS.maxNote)
  const hasTotal = Boolean(spec?.hasTotal) && rows.length >= 1

  const inlineOpts = {
    boldColor: skin.boldColor,
    codeBg: skin.codeBg,
    codeColor: skin.codeColor,
    pillBg: skin.pillBg,
    pillColor: skin.pillColor,
    linkColor: skin.isDark ? '#E8C991' : T.main,
    linkLine: skin.isDark ? '#8F7D60' : T.line,
    isDark: skin.isDark,
    renderLink: options.renderLink,
  }

  // 可选表题（色点直接用 6×6 内联 SVG，避免公众号编辑器吞掉空 <span>）
  let captionHtml = ''
  if (caption) {
    const dotSvg = style === 'editorial'
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 6 6" width="6" height="6" style="display:inline-block;vertical-align:1px;margin-right:8px;"><rect width="6" height="6" fill="${skin.dotColor}"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 6 6" width="6" height="6" style="display:inline-block;vertical-align:1px;margin-right:8px;"><rect width="6" height="6" rx="3" fill="${skin.dotColor}"/></svg>`
    if (style === 'editorial') {
      captionHtml = `<p style="margin:0 0 10px;font-family:${SANS};font-size:14px;font-weight:700;color:${skin.captionColor};letter-spacing:0.01em;line-height:1.45;">`
        + `${dotSvg}${esc(caption)}</p>`
    } else {
      captionHtml = `<section style="padding:13px ${skin.edgeExtra}px 11px;background:${skin.captionBg};border-bottom:${skin.captionRule};">`
        + `<p style="margin:0;font-family:${SANS};font-size:13.5px;font-weight:700;color:${skin.captionColor};letter-spacing:0.01em;line-height:1.4;">`
        + `${dotSvg}${esc(caption)}</p></section>`
    }
  }

  const headPadParts = skin.padHead.split(' ')
  const headPadTop = headPadParts[0]
  const headPadX = headPadParts[1] || '16px'
  const headPadBot = headPadParts[2] || headPadTop

  const bodyPadParts = skin.padBody.split(' ')
  const bodyPadTop = bodyPadParts[0]
  const bodyPadX = bodyPadParts[1] || '16px'
  const bodyPadBot = bodyPadParts[2] || bodyPadTop

  const thHtml = headers.map((h, j) => {
    const align = alignments[j]
    const isSpot = j === spotlightCol
    const padL = j === 0 ? `${skin.edgeExtra}px` : headPadX
    const padR = j === colCount - 1 ? `${skin.edgeExtra}px` : headPadX
    const bg = isSpot ? T.soft : skin.thBg
    const color = isSpot ? T.main : skin.thColor
    const borderTop = isSpot ? `2.5px solid ${T.main}` : 'none'
    const extra = isSpot ? 'font-weight:700;' : ''
    const minW = estimateColMinWidth(j, headers, rows)
    return `<th style="padding:${headPadTop} ${padR} ${headPadBot} ${padL};text-align:${align};background:${bg};color:${color};border-top:${borderTop};border-left:none;border-right:none;border-bottom:${skin.thBorder};${skin.thFont}white-space:nowrap;vertical-align:middle;min-width:${minW};${extra}">${renderCellInline(h, inlineOpts)}</th>`
  }).join('')

  const baseCellBg = style === 'editorial' ? 'transparent' : (style === 'noir' ? '#14171C' : '#FFFFFF')

  const bodyHtml = rows.map((row, rIdx) => {
    const isLastRow = rIdx === rows.length - 1
    const isTotalRow = hasTotal && isLastRow
    const isBeforeTotal = hasTotal && rIdx === rows.length - 2
    const isZebra = !isTotalRow && skin.zebraBg && rIdx % 2 === 1

    const tds = Array.from({ length: colCount }, (_, j) => {
      const cell = row?.[j] ?? ''
      const align = alignments[j]
      const isEm = j === emphasisCol
      const isSpot = j === spotlightCol
      const numeric = align === 'right' || looksNumeric(cell)
      const padL = j === 0 ? `${skin.edgeExtra}px` : bodyPadX
      const padR = j === colCount - 1 ? `${skin.edgeExtra}px` : bodyPadX

      const bg = isTotalRow ? skin.totalBg : (isSpot ? T.soft : (isZebra ? skin.zebraBg : baseCellBg))
      const color = isTotalRow ? skin.boldColor : (isEm || isSpot ? skin.emColor : (j === 0 ? skin.firstColor : skin.tdColor))
      const weight = isTotalRow ? '700' : (isEm ? '700' : (j === 0 ? skin.firstWeight : '400'))

      const borderTop = isTotalRow ? skin.totalBorder : 'none'
      const borderBottom = (!isLastRow && !isBeforeTotal) ? skin.rowBorder : 'none'
      const borderCss = `border-top:${borderTop};border-left:none;border-right:none;border-bottom:${borderBottom};`

      const numCss = numeric ? "font-variant-numeric:tabular-nums;font-feature-settings:'tnum' 1;" : ''
      const nowrapCss = (numeric && maxCellLineLength(cell) <= 22) ? 'white-space:nowrap;' : 'word-break:break-word;'
      const cellInlineOpts = isEm && (style === 'atelier' || style === 'noir' || style === 'editorial')
        ? { ...inlineOpts, boldColor: skin.emColor }
        : inlineOpts

      return `<td style="padding:${bodyPadTop} ${padR} ${bodyPadBot} ${padL};text-align:${align};background:${bg};color:${color};font-weight:${weight};${borderCss}vertical-align:middle;line-height:1.65;${numCss}${nowrapCss}">${renderCellInline(cell, cellInlineOpts)}</td>`
    }).join('')
    return `<tr style="border:none;background:transparent;">${tds}</tr>`
  }).join('')

  let noteHtml = ''
  if (note) {
    if (style === 'editorial') {
      noteHtml = `<p style="margin:9px 0 0;font-family:${SANS};font-size:12px;line-height:1.55;color:${skin.noteColor};">${renderCellInline(note, inlineOpts)}</p>`
    } else {
      noteHtml = `<section style="padding:9px ${skin.edgeExtra}px 10px;background:${skin.noteBg};border-top:${skin.noteBorder};">`
        + `<p style="margin:0;font-family:${SANS};font-size:12px;line-height:1.55;color:${skin.noteColor};">${renderCellInline(note, inlineOpts)}</p></section>`
    }
  }

  const tableEl = `<section style="overflow-x:auto;-webkit-overflow-scrolling:touch;margin:0;padding:0;">`
    + `<table style="margin:0;padding:0;width:100%;border:none;border-collapse:separate;border-spacing:0;font-family:${SANS};font-size:14px;line-height:1.65;">`
    + `<thead><tr style="border:none;background:transparent;">${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></section>`

  if (style === 'editorial') {
    return `<section style="${skin.outer}">${captionHtml}<section style="${skin.frame}">${tableEl}</section>${noteHtml}</section>`
  }
  return `<section style="${skin.outer}">${captionHtml}${tableEl}${noteHtml}</section>`
}
