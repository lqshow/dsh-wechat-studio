// 公众号高级表格：稿面实时展示 + 一键复制富文本 + 画廊舞台式可视化编辑弹窗。
import React from 'react'
import {
  formatTableCardMarkdown,
  isModalEditableTable,
  isTableCardText,
  parsePastedTable,
  parseTableCardBlock,
  renderTableCardHtml,
  resolveEffectiveTableStyle,
  TABLE_CARD_STYLES,
  TABLE_LIMITS,
  tryImportClipboardTable,
} from '../src/table-card.js'
import { useDialogClose } from './motion.jsx'
import { copyRichText } from './state.js'

export {
  formatTableCardMarkdown,
  isModalEditableTable,
  isTableCardText,
  parsePastedTable,
  parseTableCardBlock,
}

const DARK_LAYOUTS = new Set(['dark', 'noir'])

function themeOf(layoutStyle, palette) {
  return {
    st: layoutStyle || 'std',
    main: palette?.main || '#C9643E',
    soft: palette?.soft || '#FCF6F2',
    tint: palette?.tint || '#F7E3D5',
    line: palette?.line || '#DAB196',
    mark: palette?.mark || '#FCE7A6',
  }
}

function TableStyleSwatch({ styleId, accent, soft }) {
  if (styleId === 'editorial') {
    return (
      <svg className="ws-table-mini" viewBox="0 0 64 40" aria-hidden="true">
        <rect width="64" height="40" rx="4" fill="#FFFFFF" />
        <line x1="6" y1="7" x2="58" y2="7" stroke="#18181B" strokeWidth="1.8" />
        <line x1="6" y1="15" x2="58" y2="15" stroke="#18181B" strokeWidth="1" />
        <line x1="6" y1="24" x2="58" y2="24" stroke="#E4E2DC" strokeWidth="1" />
        <line x1="6" y1="33" x2="58" y2="33" stroke="#18181B" strokeWidth="1.4" />
        <path d="M8 11h12M26 11h12M46 11h10" stroke="#18181B" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M8 20h14M26 20h10M8 29h11M26 29h13" stroke="#71717A" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M47 20h9M45 29h11" stroke={accent} strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    )
  }
  if (styleId === 'noir') {
    return (
      <svg className="ws-table-mini" viewBox="0 0 64 40" aria-hidden="true">
        <rect x="2" y="3" width="60" height="34" rx="5" fill="#14171C" stroke="#2B313C" strokeWidth="1" />
        <path d="M3 8a4 4 0 0 1 4-4h50a4 4 0 0 1 4 4v6H3V8Z" fill="#1E232C" />
        <line x1="3" y1="14" x2="61" y2="14" stroke="#2D3440" strokeWidth="1" />
        <line x1="3" y1="25" x2="61" y2="25" stroke="#222731" strokeWidth="1" />
        <path d="M8 9h10M25 9h12M46 9h9" stroke="#94A3B8" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M8 20h12M25 20h11M8 31h10M25 31h13" stroke="#CBD5E1" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M46 20h9M44 31h11" stroke="#F6E0B5" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    )
  }
  if (styleId === 'compare') {
    return (
      <svg className="ws-table-mini" viewBox="0 0 64 40" aria-hidden="true">
        <rect x="2" y="3" width="60" height="34" rx="5" fill="#FFFFFF" stroke="#E6E2DA" strokeWidth="1" />
        <rect x="41" y="4" width="20" height="32" rx="3" fill={soft || '#FCF6F2'} />
        <line x1="41" y1="4.5" x2="60" y2="4.5" stroke={accent} strokeWidth="2.2" />
        <line x1="3" y1="14" x2="61" y2="14" stroke="#EAE6DF" strokeWidth="1" />
        <line x1="3" y1="25" x2="61" y2="25" stroke="#F1EEE8" strokeWidth="1" />
        <path d="M8 9h9M24 9h10" stroke="#78716C" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M46 9h10" stroke={accent} strokeWidth="1.8" strokeLinecap="round" />
        <path d="M8 20h10M24 20h9M8 31h9M24 31h10" stroke="#A8A29E" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M46 20h10M46 31h10" stroke="#18181B" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    )
  }
  if (styleId === 'atelier') {
    return (
      <svg className="ws-table-mini" viewBox="0 0 64 40" aria-hidden="true">
        <rect x="2" y="3" width="60" height="34" rx="6" fill="#FFFFFF" stroke={accent} strokeOpacity="0.35" strokeWidth="1" />
        <path d="M3 8a5 5 0 0 1 5-4h48a5 5 0 0 1 5 4v6H3V8Z" fill={soft || '#FCF6F2'} />
        <line x1="3" y1="14" x2="61" y2="14" stroke={accent} strokeOpacity="0.22" strokeWidth="1" />
        <line x1="3" y1="25" x2="61" y2="25" stroke="#F1F2F4" strokeWidth="1" />
        <path d="M8 9h10M25 9h12M46 9h9" stroke={accent} strokeWidth="1.6" strokeLinecap="round" />
        <path d="M8 20h11M25 20h11M8 31h10M25 31h12" stroke="#52525B" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M46 20h9M45 31h10" stroke={accent} strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    )
  }
  if (styleId === 'ledger') {
    return (
      <svg className="ws-table-mini" viewBox="0 0 64 40" aria-hidden="true">
        <rect x="2" y="3" width="60" height="34" rx="4" fill="#FFFFFF" stroke="#E4E4E7" strokeWidth="1" />
        <path d="M3 7a3 3 0 0 1 3-3h52a3 3 0 0 1 3 3v6H3V7Z" fill="#F8F8F7" />
        <rect x="3" y="20" width="58" height="7" fill="#F7F6F2" />
        <rect x="3" y="29" width="58" height="7" fill="#F2EFE8" />
        <line x1="3" y1="13" x2="61" y2="13" stroke="#E4E4E7" strokeWidth="1" />
        <line x1="3" y1="29" x2="61" y2="29" stroke="#CFCBC2" strokeWidth="1.2" />
        <path d="M8 8.5h10M25 8.5h11M47 8.5h8" stroke="#52525B" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M8 17h11M25 17h12M8 23.5h10M25 23.5h11" stroke="#71717A" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M8 32.5h12M45 32.5h10" stroke="#18181B" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    )
  }
  // warm (default)
  return (
    <svg className="ws-table-mini" viewBox="0 0 64 40" aria-hidden="true">
      <rect x="2" y="3" width="60" height="34" rx="5.5" fill="#FFFFFF" stroke="#E5DFD3" strokeWidth="1" />
      <path d="M3 8a4.5 4.5 0 0 1 4.5-4.5h49A4.5 4.5 0 0 1 61 8v6H3V8Z" fill="#F7F5F0" />
      <line x1="3" y1="14" x2="61" y2="14" stroke="#E8E2D6" strokeWidth="1" />
      <line x1="3" y1="25" x2="61" y2="25" stroke="#F0ECE3" strokeWidth="1" />
      <path d="M8 9h10M25 9h12M46 9h9" stroke="#57524A" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M8 20h12M25 20h11M8 31h10M25 31h13" stroke="#57534E" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M46 20h9M44 31h11" stroke="#141311" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  )
}

export function TableCardBlock({ text, layoutStyle, palette, onEdit, onEditSource }) {
  const table = React.useMemo(() => parseTableCardBlock(text), [text])
  const theme = React.useMemo(() => themeOf(layoutStyle, palette), [layoutStyle, palette])
  const effectiveStyle = React.useMemo(
    () => (table ? resolveEffectiveTableStyle(table, layoutStyle) : 'warm'),
    [table, layoutStyle],
  )
  const html = React.useMemo(() => (table ? renderTableCardHtml(table, theme) : ''), [table, theme])
  if (!table) return null
  const styleMeta = TABLE_CARD_STYLES.find(item => item.id === effectiveStyle) ?? TABLE_CARD_STYLES[0]
  const editable = isModalEditableTable(table)
  const darkStage = DARK_LAYOUTS.has(layoutStyle) || effectiveStyle === 'noir'

  return (
    <div className="ws-paper-table">
      <div className="ws-paper-table-bar">
        <span className="ws-tag">
          表格 · {styleMeta.name}{!table.explicitStyle ? '（默认）' : ''}
        </span>
        <div className="ws-paper-table-actions">
          <button
            type="button"
            className="ws-link"
            onClick={event => {
              event.stopPropagation()
              void copyRichText(html, '已复制表格富文本，可直接贴进公众号编辑器')
            }}
          >
            复制表格
          </button>
          {onEdit ? (
            <button
              type="button"
              className="ws-link"
              disabled={!editable.ok}
              title={editable.ok ? '打开可视化表格编辑与装裱弹窗' : editable.reason}
              onClick={event => {
                event.stopPropagation()
                if (editable.ok) onEdit()
              }}
            >
              编辑表格
            </button>
          ) : null}
          {onEditSource ? (
            <button
              type="button"
              className="ws-link"
              title="切换为原始 Markdown 源码编辑"
              onClick={event => {
                event.stopPropagation()
                onEditSource()
              }}
            >
              源码
            </button>
          ) : null}
        </div>
      </div>
      <div
        className={`ws-paper-table-stage${darkStage ? ' is-dark' : ''}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  )
}

const STARTER_TABLE = {
  headers: ['项目', '模型与规格', '实测结果'],
  alignments: ['left', 'left', 'right'],
  rows: [
    ['场景一', '示例参数说明', '**272 Tapies**'],
    ['场景二', '横向对比配置', '**540 Tapies**'],
    ['场景三', '批量长片段实测', '**980 Tapies**'],
  ],
  emphasisCol: 2,
  caption: '',
  note: '',
  hasTotal: false,
}

function buildInitialState(selection, layoutStyle) {
  const autoDefault = DARK_LAYOUTS.has(layoutStyle) ? 'noir' : 'warm'
  const existing = parseTableCardBlock(selection)
  if (existing && isModalEditableTable(existing).ok) {
    return {
      isEdit: true,
      style: resolveEffectiveTableStyle(existing, layoutStyle),
      explicitStyle: existing.explicitStyle,
      caption: existing.caption,
      note: existing.note,
      emphasisCol: existing.emphasisCol,
      hasTotal: existing.hasTotal,
      headers: [...existing.headers],
      alignments: [...existing.alignments],
      rows: existing.rows.map(r => [...r]),
    }
  }
  try {
    const pasted = parsePastedTable(selection)
    if (pasted) {
      return {
        isEdit: false,
        style: autoDefault,
        explicitStyle: false,
        caption: '',
        note: '',
        emphasisCol: pasted.emphasisCol,
        hasTotal: false,
        headers: [...pasted.headers],
        alignments: [...pasted.alignments],
        rows: pasted.rows.map(r => [...r]),
      }
    }
  } catch {
    // 选区超限时回退空白模板，由用户手动调整
  }
  return {
    isEdit: false,
    style: autoDefault,
    explicitStyle: false,
    caption: STARTER_TABLE.caption,
    note: STARTER_TABLE.note,
    emphasisCol: STARTER_TABLE.emphasisCol,
    hasTotal: STARTER_TABLE.hasTotal,
    headers: [...STARTER_TABLE.headers],
    alignments: [...STARTER_TABLE.alignments],
    rows: STARTER_TABLE.rows.map(r => [...r]),
  }
}

const ALIGN_LABEL = { left: '左', center: '中', right: '右' }
const NEXT_ALIGN = { left: 'center', center: 'right', right: 'left' }

export function TableCardInsert({ card, layoutStyle, palette, onInsert, onClose, Icon }) {
  const heading = React.useId()
  const init = React.useMemo(() => buildInitialState(card?.selection, layoutStyle), [card?.selection, layoutStyle])
  const autoDefaultStyle = DARK_LAYOUTS.has(layoutStyle) ? 'noir' : 'warm'

  const [style, setStyle] = React.useState(init.style)
  const [explicitStyle, setExplicitStyle] = React.useState(init.explicitStyle)
  const [caption, setCaption] = React.useState(init.caption)
  const [note, setNote] = React.useState(init.note)
  const [emphasisCol, setEmphasisCol] = React.useState(init.emphasisCol)
  const [hasTotal, setHasTotal] = React.useState(init.hasTotal)
  const [headers, setHeaders] = React.useState(init.headers)
  const [alignments, setAlignments] = React.useState(init.alignments)
  const [rows, setRows] = React.useState(init.rows)

  const [stageViewport, setStageViewport] = React.useState('desktop')
  const [stagePaper, setStagePaper] = React.useState(DARK_LAYOUTS.has(layoutStyle) ? 'dark' : 'light')
  const [pasteOpen, setPasteOpen] = React.useState(false)
  const [pasteRaw, setPasteRaw] = React.useState('')
  const [pasteUndo, setPasteUndo] = React.useState(null)
  const [pasteNotice, setPasteNotice] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')

  const { closing, requestClose } = useDialogClose(onClose)
  const close = () => { if (!saving) requestClose() }

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saving])

  const selectStyle = nextId => {
    setStyle(nextId)
    setExplicitStyle(nextId !== autoDefaultStyle || DARK_LAYOUTS.has(layoutStyle))
  }

  const draftSpec = React.useMemo(() => ({
    style,
    explicitStyle,
    caption,
    note,
    emphasisCol,
    hasTotal,
    headers,
    alignments,
    rows,
  }), [style, explicitStyle, caption, note, emphasisCol, hasTotal, headers, alignments, rows])

  const theme = React.useMemo(() => themeOf(layoutStyle, palette), [layoutStyle, palette])
  const stageTheme = React.useMemo(
    () => themeOf(stagePaper === 'dark' ? 'dark' : (DARK_LAYOUTS.has(layoutStyle) ? 'std' : layoutStyle), palette),
    [stagePaper, layoutStyle, palette],
  )
  const stageHtml = React.useMemo(() => renderTableCardHtml(draftSpec, stageTheme), [draftSpec, stageTheme])
  const exportHtml = React.useMemo(() => renderTableCardHtml(draftSpec, theme), [draftSpec, theme])
  const markdown = React.useMemo(
    () => formatTableCardMarkdown(draftSpec, { explicitStyle, layoutStyle }),
    [draftSpec, explicitStyle, layoutStyle],
  )

  const applyImportedTable = (parsed, sourceLabel) => {
    setPasteUndo({
      headers: [...headers],
      alignments: [...alignments],
      rows: rows.map(r => [...r]),
      emphasisCol,
    })
    setHeaders(parsed.headers)
    setAlignments(parsed.alignments)
    setRows(parsed.rows)
    setEmphasisCol(parsed.emphasisCol)
    setPasteNotice(`已从${sourceLabel}导入 ${parsed.headers.length} 列 × ${parsed.rows.length} 行`)
    setPasteOpen(false)
    setPasteRaw('')
    setError('')
  }

  const undoPaste = () => {
    if (!pasteUndo) return
    setHeaders(pasteUndo.headers)
    setAlignments(pasteUndo.alignments)
    setRows(pasteUndo.rows)
    setEmphasisCol(pasteUndo.emphasisCol)
    setPasteUndo(null)
    setPasteNotice('')
  }

  const handlePasteImport = (rawText, rawHtml = '', sourceLabel = '剪贴板') => {
    try {
      const parsed = parsePastedTable(rawText, rawHtml)
      if (!parsed) {
        setError('未识别出表格结构，请粘贴 Excel / 飞书表格、制表符文本、CSV 或 Markdown 表格。')
        return false
      }
      applyImportedTable(parsed, sourceLabel)
      return true
    } catch (err) {
      setError(err.message)
      return false
    }
  }

  const onDialogPaste = event => {
    const data = event.clipboardData
    if (!data) return
    const html = data.getData('text/html')
    const text = data.getData('text/plain')
    const res = tryImportClipboardTable(text, html)
    if (res.status === 'ignore') return
    event.preventDefault()
    if (res.status === 'error') { setError(res.error); return }
    const hasHtmlTable = /<table\b[\s\S]*?<\/table>/i.test(html)
    applyImportedTable(res.table, hasHtmlTable ? '表格剪贴板' : '多行文本')
  }

  const updateHeader = (colIdx, val) => {
    setHeaders(prev => prev.map((h, i) => (i === colIdx ? val : h)))
  }

  const updateCell = (rowIdx, colIdx, val) => {
    setRows(prev => prev.map((r, ri) => (ri === rowIdx ? r.map((c, ci) => (ci === colIdx ? val : c)) : r)))
  }

  const cycleAlign = colIdx => {
    setAlignments(prev => prev.map((a, i) => (i === colIdx ? NEXT_ALIGN[a] : a)))
  }

  const moveCol = (colIdx, delta) => {
    const target = colIdx + delta
    if (target < 0 || target >= headers.length) return
    const swap = arr => {
      const next = [...arr]
      ;[next[colIdx], next[target]] = [next[target], next[colIdx]]
      return next
    }
    setHeaders(swap)
    setAlignments(swap)
    setRows(prev => prev.map(swap))
    setEmphasisCol(prev => (prev === colIdx ? target : prev === target ? colIdx : prev))
  }

  const addCol = () => {
    if (headers.length >= TABLE_LIMITS.maxCols) {
      setError(`最多支持 ${TABLE_LIMITS.maxCols} 列。`)
      return
    }
    setError('')
    setHeaders(prev => [...prev, `列 ${prev.length + 1}`])
    setAlignments(prev => [...prev, 'left'])
    setRows(prev => prev.map(r => [...r, '']))
  }

  const removeCol = colIdx => {
    if (headers.length <= TABLE_LIMITS.minCols) return
    setHeaders(prev => prev.filter((_, i) => i !== colIdx))
    setAlignments(prev => prev.filter((_, i) => i !== colIdx))
    setRows(prev => prev.map(r => r.filter((_, i) => i !== colIdx)))
    setEmphasisCol(prev => (prev === colIdx ? -1 : prev > colIdx ? prev - 1 : prev))
  }

  const addRow = () => {
    if (rows.length >= TABLE_LIMITS.maxRows) {
      setError(`最多支持 ${TABLE_LIMITS.maxRows} 行数据。`)
      return
    }
    setError('')
    setRows(prev => [...prev, Array(headers.length).fill('')])
  }

  const moveRow = (rowIdx, delta) => {
    const target = rowIdx + delta
    if (target < 0 || target >= rows.length) return
    setRows(prev => {
      const next = [...prev]
      ;[next[rowIdx], next[target]] = [next[target], next[rowIdx]]
      return next
    })
  }

  const removeRow = rowIdx => {
    if (rows.length <= TABLE_LIMITS.minRows) return
    setRows(prev => prev.filter((_, i) => i !== rowIdx))
  }

  const submit = async event => {
    event.preventDefault()
    if (saving) return
    setError('')
    if (headers.every(h => !h.trim())) {
      setError('请至少填写一列表头名称。')
      return
    }
    if (markdown.length > 20000) {
      setError('表格内容超过单段 20000 字符上限，请精简后再保存。')
      return
    }
    try {
      setSaving(true)
      await onInsert(markdown)
    } catch (err) {
      setError(err?.message || '保存失败，请稍后重试。')
    } finally {
      setSaving(false)
    }
  }

  const currentStyleMeta = TABLE_CARD_STYLES.find(s => s.id === style) ?? TABLE_CARD_STYLES[0]

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onMouseDown={e => { if (e.target === e.currentTarget) close() }}
    >
      <div
        className="ws-dialog ws-table-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
        onPaste={onDialogPaste}
      >
        <form className="ws-table-dialog-form" onSubmit={submit}>
          <div className="ws-dialog-head ws-video-head">
            <div className="ws-video-head-row">
              <h2 id={heading} className="ws-dialog-title">{init.isEdit ? '编辑高级表格' : '插入高级表格'}</h2>
              <span className="ws-video-theme-pill">
                <span className="ws-video-theme-dot" style={{ background: theme.main }} aria-hidden="true" />
                {currentStyleMeta.name} · 跟随文章主题色
              </span>
            </div>
            <button type="button" className="ws-icon-btn" aria-label="关闭" disabled={saving} onClick={close}>
              <Icon name="close" />
            </button>
          </div>

          <div className="ws-table-workbench">
            {/* 左侧皮肤走廊 */}
            <div className="ws-table-library">
              <div className="ws-video-library-head">表格风格 <span>0{TABLE_CARD_STYLES.length}</span></div>
              <div className="ws-table-swatches" role="radiogroup" aria-label="表格装裱风格">
                {TABLE_CARD_STYLES.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={style === item.id}
                    tabIndex={style === item.id ? 0 : -1}
                    className="ws-video-swatch ws-table-swatch"
                    title={item.desc}
                    disabled={saving}
                    onClick={() => selectStyle(item.id)}
                    onKeyDown={event => {
                      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
                      if (!step) return
                      event.preventDefault()
                      const next = (idx + step + TABLE_CARD_STYLES.length) % TABLE_CARD_STYLES.length
                      selectStyle(TABLE_CARD_STYLES[next].id)
                      event.currentTarget.parentElement.children[next].focus()
                    }}
                  >
                    <TableStyleSwatch styleId={item.id} accent={theme.main} soft={theme.soft} />
                    <span className="ws-video-swatch-meta">
                      {item.name}
                      <span>{item.badge}</span>
                    </span>
                    {style === item.id ? <span className="ws-video-check" aria-hidden="true">✓</span> : null}
                  </button>
                ))}
              </div>
              <p className="ws-table-style-tip">{currentStyleMeta.desc}</p>
            </div>

            {/* 右侧：实时舞台 + 元数据 + 网格编辑 */}
            <div className="ws-table-main">
              <section className="ws-table-stage-box" aria-label="公众号表格实时预览">
                <div className="ws-video-stage-bar">
                  <span className="ws-video-stage-label">公众号实景预览</span>
                  <div className="ws-video-stage-toggles">
                    <div className="ws-video-seg" role="group" aria-label="预览宽度">
                      <button
                        type="button"
                        aria-pressed={stageViewport === 'desktop'}
                        className={stageViewport === 'desktop' ? 'is-on' : ''}
                        onClick={() => setStageViewport('desktop')}
                      >
                        桌面 600px
                      </button>
                      <button
                        type="button"
                        aria-pressed={stageViewport === 'mobile'}
                        className={stageViewport === 'mobile' ? 'is-on' : ''}
                        onClick={() => setStageViewport('mobile')}
                      >
                        手机 375px
                      </button>
                    </div>
                    <div className="ws-video-seg" role="group" aria-label="纸面明暗">
                      <button
                        type="button"
                        aria-pressed={stagePaper === 'light'}
                        className={stagePaper === 'light' ? 'is-on' : ''}
                        onClick={() => setStagePaper('light')}
                      >
                        浅纸
                      </button>
                      <button
                        type="button"
                        aria-pressed={stagePaper === 'dark'}
                        className={stagePaper === 'dark' ? 'is-on' : ''}
                        onClick={() => setStagePaper('dark')}
                      >
                        暗夜
                      </button>
                    </div>
                    <button
                      type="button"
                      className="ws-table-copy-btn"
                      onClick={() => void copyRichText(exportHtml, '已复制表格富文本，可直接贴进公众号编辑器')}
                    >
                      复制富文本
                    </button>
                  </div>
                </div>
                <div className="ws-table-stage-canvas">
                  <div
                    className={`ws-table-paper-strip${stageViewport === 'mobile' ? ' is-mobile' : ''}${stagePaper === 'dark' ? ' is-dark' : ''}`}
                    dangerouslySetInnerHTML={{ __html: stageHtml }}
                  />
                </div>
              </section>

              {/* 表题 / 表注 / 汇总行 */}
              <div className="ws-table-meta-row">
                <label className="ws-table-field">
                  <span>表题（可选）</span>
                  <input
                    type="text"
                    value={caption}
                    maxLength={TABLE_LIMITS.maxCaption}
                    placeholder="留空则极简无表题"
                    onChange={e => setCaption(e.target.value)}
                  />
                </label>
                <label className="ws-table-field">
                  <span>表注 / 单位（可选）</span>
                  <input
                    type="text"
                    value={note}
                    maxLength={TABLE_LIMITS.maxNote}
                    placeholder="例如：单位 Tapies · 实测记录"
                    onChange={e => setNote(e.target.value)}
                  />
                </label>
                <label className="ws-table-total-toggle">
                  <input
                    type="checkbox"
                    checked={hasTotal}
                    onChange={e => setHasTotal(e.target.checked)}
                  />
                  <span>末行为汇总行</span>
                </label>
              </div>

              {/* 导入撤销横幅 */}
              {pasteNotice ? (
                <div className="ws-table-notice" role="status">
                  <span>{pasteNotice}</span>
                  {pasteUndo ? <button type="button" className="ws-link" onClick={undoPaste}>撤回粘贴</button> : null}
                </div>
              ) : null}

              {/* 可视化网格编辑 */}
              <div className="ws-table-grid-section">
                <div className="ws-table-grid-head">
                  <span className="ws-table-grid-hint">支持单元格内用 <code>**加粗**</code>、<code>==胶囊==</code>、<code>`代码`</code>、<code>&lt;br&gt;</code> 换行，或直接 ⌘/Ctrl+V 粘贴 Excel / 飞书表格</span>
                  <div className="ws-table-grid-ops">
                    <button type="button" className="ws-btn is-sm" onClick={addRow} disabled={rows.length >= TABLE_LIMITS.maxRows}>+ 加一行</button>
                    <button type="button" className="ws-btn is-sm" onClick={addCol} disabled={headers.length >= TABLE_LIMITS.maxCols}>+ 加一列</button>
                    <button
                      type="button"
                      className={`ws-btn is-sm${pasteOpen ? ' is-active' : ''}`}
                      onClick={() => setPasteOpen(v => !v)}
                    >
                      粘贴导入
                    </button>
                  </div>
                </div>

                {pasteOpen ? (
                  <div className="ws-table-paste-drawer">
                    <textarea
                      className="ws-table-paste-input"
                      value={pasteRaw}
                      placeholder="从 Excel、飞书文档、Notion 或 Markdown 复制表格后粘贴到这里…"
                      onChange={e => setPasteRaw(e.target.value)}
                      onPaste={e => {
                        e.stopPropagation()
                        const html = e.clipboardData?.getData('text/html') ?? ''
                        const text = e.clipboardData?.getData('text/plain') ?? ''
                        const res = tryImportClipboardTable(text, html)
                        if (res.status === 'ignore') return
                        e.preventDefault()
                        if (res.status === 'error') { setError(res.error); return }
                        applyImportedTable(res.table, '粘贴导入')
                      }}
                    />
                    <div className="ws-table-paste-actions">
                      <button
                        type="button"
                        className="ws-btn is-sm is-primary"
                        disabled={!pasteRaw.trim()}
                        onClick={() => handlePasteImport(pasteRaw, '', '粘贴文本')}
                      >
                        识别并填入表格
                      </button>
                      <button type="button" className="ws-btn is-sm" onClick={() => setPasteOpen(false)}>收起</button>
                    </div>
                  </div>
                ) : null}

                <div className="ws-table-grid-wrap">
                  <table className="ws-table-grid">
                    <thead>
                      <tr>
                        <th className="ws-tg-row-ops" aria-label="行操作" />
                        {headers.map((h, colIdx) => (
                          <th key={colIdx}>
                            <div className="ws-tg-col-bar">
                              <button
                                type="button"
                                className="ws-tg-chip"
                                title="切换列对齐（左 / 中 / 右）"
                                onClick={() => cycleAlign(colIdx)}
                              >
                                {ALIGN_LABEL[alignments[colIdx] || 'left']}
                              </button>
                              <button
                                type="button"
                                className={`ws-tg-chip${emphasisCol === colIdx ? ' is-on' : ''}`}
                                title="设为重点强调列（焦点横评皮肤下为高亮列）"
                                onClick={() => setEmphasisCol(prev => (prev === colIdx ? -1 : colIdx))}
                              >
                                {emphasisCol === colIdx ? '★ 重点' : '☆'}
                              </button>
                              <span className="ws-tg-col-move">
                                <button type="button" className="ws-tg-mini" disabled={colIdx === 0} title="左移一列" onClick={() => moveCol(colIdx, -1)}>←</button>
                                <button type="button" className="ws-tg-mini" disabled={colIdx === headers.length - 1} title="右移一列" onClick={() => moveCol(colIdx, 1)}>→</button>
                                <button type="button" className="ws-tg-mini is-del" disabled={headers.length <= TABLE_LIMITS.minCols} title="删除此列" onClick={() => removeCol(colIdx)}>×</button>
                              </span>
                            </div>
                            <input
                              type="text"
                              className="ws-tg-input is-head"
                              value={h}
                              aria-label={`表头第 ${colIdx + 1} 列`}
                              placeholder={`列 ${colIdx + 1}`}
                              onChange={e => updateHeader(colIdx, e.target.value)}
                            />
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, rowIdx) => (
                        <tr key={rowIdx} className={hasTotal && rowIdx === rows.length - 1 ? 'is-total-row' : ''}>
                          <td className="ws-tg-row-ops">
                            <span className="ws-tg-row-num">{hasTotal && rowIdx === rows.length - 1 ? '合' : rowIdx + 1}</span>
                            <button type="button" className="ws-tg-mini" disabled={rowIdx === 0} title="上移一行" onClick={() => moveRow(rowIdx, -1)}>↑</button>
                            <button type="button" className="ws-tg-mini" disabled={rowIdx === rows.length - 1} title="下移一行" onClick={() => moveRow(rowIdx, 1)}>↓</button>
                            <button type="button" className="ws-tg-mini is-del" disabled={rows.length <= TABLE_LIMITS.minRows} title="删除此行" onClick={() => removeRow(rowIdx)}>×</button>
                          </td>
                          {headers.map((_, colIdx) => (
                            <td key={colIdx}>
                              <input
                                type="text"
                                className="ws-tg-input"
                                value={row[colIdx] ?? ''}
                                aria-label={`第 ${rowIdx + 1} 行第 ${colIdx + 1} 列`}
                                placeholder="填写内容"
                                onChange={e => updateCell(rowIdx, colIdx, e.target.value)}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          <div className="ws-dialog-foot ws-table-foot">
            <div className="ws-table-foot-meta">
              {error
                ? <span className="ws-table-err" role="alert">{error}</span>
                : <span>{headers.length} 列 × {rows.length} 行 · {markdown.length} 字符</span>}
            </div>
            <div className="ws-table-foot-actions">
              <button type="button" className="ws-btn" disabled={saving} onClick={close}>取消</button>
              <button type="submit" className="ws-btn is-primary" disabled={saving}>
                {saving ? '保存中…' : init.isEdit ? '更新表格' : '插入表格'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
