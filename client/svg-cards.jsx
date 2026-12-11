import React from 'react'
import {
  filterPickerItems,
  formatBlockPreview,
  formatSvgElapsed,
  isCandidateSelectionChanged,
  nextPickerKeyAction,
  resolvePickerActiveId,
  resolveSvgPreviewStatus,
} from './svg-cards-model.js'
import { act, copyRichText, dispatchAntigravityCollab, getState, postJson, setState, toast, useStudio } from './state.js'
import { getHostKind } from './runtime.js'
import { useDialogClose } from './motion.jsx'
import conceptPreview from './assets/svg-card-types/concept.webp'
import stepsPreview from './assets/svg-card-types/steps.webp'
import breakdownPreview from './assets/svg-card-types/breakdown.webp'
import comparePreview from './assets/svg-card-types/compare.webp'
import tablePreview from './assets/svg-card-types/table.webp'
import barsPreview from './assets/svg-card-types/bars.webp'
import timelinePreview from './assets/svg-card-types/timeline.webp'
import phonePreview from './assets/svg-card-types/phone.webp'

export const SVG_CARD_KINDS = ['svg-concept', 'svg-steps', 'svg-breakdown', 'svg-compare', 'svg-table', 'svg-bars', 'svg-timeline', 'svg-phone']
export const SVG_CARD_NAMES = {
  'svg-concept': '概念关系', 'svg-steps': '步骤流程', 'svg-breakdown': '句子拆解', 'svg-compare': '前后对比',
  'svg-table': '信息表格', 'svg-bars': '数值柱状图', 'svg-timeline': '时间线', 'svg-phone': '手机演示',
}
const SVG_CARD_PREVIEWS = {
  'svg-concept': conceptPreview, 'svg-steps': stepsPreview, 'svg-breakdown': breakdownPreview, 'svg-compare': comparePreview,
  'svg-table': tablePreview, 'svg-bars': barsPreview, 'svg-timeline': timelinePreview, 'svg-phone': phonePreview,
}
const SVG_CARD_DESCRIPTIONS = {
  'svg-concept': '看清新旧概念和节点关系',
  'svg-steps': '把流程拆成 3–5 个步骤',
  'svg-breakdown': '逐项拆解提示词或句子',
  'svg-compare': '左右对照以前与现在',
  'svg-table': '整理多行多列的信息',
  'svg-bars': '呈现原文已有的数值对比',
  'svg-timeline': '按时间串起关键节点',
  'svg-phone': '演示随时间变化的流程',
}

export function isSvgCardText(text) {
  return /^```(?:svg-concept|svg-steps|svg-breakdown|svg-compare|svg-table|svg-bars|svg-timeline|svg-phone)(?:\s|$)/.test(String(text ?? '').trim())
}

function previewDocument(html) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; img-src 'none'; font-src 'none'; style-src 'unsafe-inline'"><style>html,body{margin:0;padding:0;background:transparent}section{margin:0!important}</style></head><body>${html}</body></html>`
}

function useDraftElapsed(active) {
  const originRef = React.useRef(null)
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!active) {
      originRef.current = null
      return
    }
    if (originRef.current == null) originRef.current = Date.now()
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  if (!active) return '00:00'
  return formatSvgElapsed(now - (originRef.current ?? now))
}

function SvgStepCheck() {
  return (
    <svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path d="M2 5.3L4.1 7.4L8.2 2.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function SvgDraftProgress({ phase, kindName, blockIndex }) {
  const elapsed = useDraftElapsed(Boolean(phase))
  if (!phase) return null
  const isPreviewPhase = phase === 'preview'
  const title = isPreviewPhase ? '正在排版并渲染动画' : '正在提炼文案与结构'
  const sub = blockIndex >= 0 ? `第 ${blockIndex + 1} 段 · ${kindName}` : kindName
  return (
    <div className="ws-svg-gen-ledger" role="status" aria-live="polite">
      <div className="ws-svg-gen-rail" aria-hidden="true">
        <span className={`ws-svg-gen-rail-fill${isPreviewPhase ? ' is-preview' : ''}`} />
      </div>
      <div className="ws-svg-gen-head">
        <span className="ws-svg-gen-live" aria-hidden="true" />
        <strong className="ws-svg-gen-title">{title}</strong>
        <span className="ws-svg-gen-timer" aria-hidden="true">{elapsed}</span>
      </div>
      <p className="ws-svg-gen-sub">{sub}</p>
      <ol className="ws-svg-gen-steps" aria-hidden="true">
        <li className={`ws-svg-gen-step ${isPreviewPhase ? 'is-done' : 'is-active'}`}>
          <span className="ws-svg-gen-node">{isPreviewPhase ? <SvgStepCheck /> : <i />}</span>
          <span>01 提炼结构</span>
        </li>
        <li className={`ws-svg-gen-connector${isPreviewPhase ? ' is-done' : ''}`} />
        <li className={`ws-svg-gen-step ${isPreviewPhase ? 'is-active' : 'is-pending'}`}>
          <span className="ws-svg-gen-node">{isPreviewPhase ? <i /> : '02'}</span>
          <span>02 排版渲染</span>
        </li>
      </ol>
    </div>
  )
}

export function SvgCardFrame({ html, title = '动画卡片预览', replay = 0 }) {
  const height = /viewBox="0 0 750 ([\d.]+)"/.exec(html)?.[1] ?? '500'
  return <iframe key={replay} className="ws-svg-card-frame" style={{ aspectRatio: `750 / ${height}` }} title={title}
    // allow-scripts：Chrome 在空 sandbox 里不派发 SMIL 的 begin="click"；脚本仍被 previewDocument 的 CSP script-src 'none' 拦住
    sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={previewDocument(html)} />
}

export function SvgCardBlock({ articleId, block, layoutPreferences }) {
  const [expanded, setExpanded] = React.useState(false)
  const [html, setHtml] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [loading, setLoading] = React.useState(false)
  const [retry, setRetry] = React.useState(0)
  const [replay, setReplay] = React.useState(0)
  const requestVersion = React.useRef(0)
  const cacheKey = JSON.stringify([articleId, block.id, block.text, layoutPreferences?.style, layoutPreferences?.theme, layoutPreferences?.color ?? ''])
  const kindMatch = /^```(\S+)/.exec(block.text)?.[1]
  const kindName = SVG_CARD_NAMES[kindMatch] || '动画卡'
  const title = /^```\S+\s+([^\n]+)/.exec(block.text)?.[1] ?? '动画卡片'
  React.useEffect(() => {
    requestVersion.current += 1
    setHtml(null)
    setError(null)
    setReplay(0)
  }, [cacheKey])
  React.useEffect(() => {
    if (!expanded || html || !articleId) return
    const version = ++requestVersion.current
    setLoading(true)
    setError(null)
    postJson('svg-cards/preview', { id: articleId, cardBlockId: block.id })
      .then(result => { if (requestVersion.current === version) setHtml(result.html) })
      .catch(reason => { if (requestVersion.current === version) setError(reason.message) })
      .finally(() => { if (requestVersion.current === version) setLoading(false) })
  }, [expanded, html, cacheKey, retry, articleId, block.id])
  const ensurePreview = async () => {
    if (html) return html
    const result = await postJson('svg-cards/preview', { id: articleId, cardBlockId: block.id })
    setHtml(result.html)
    return result.html
  }
  const copy = async () => {
    if (loading) return
    setLoading(true)
    setError(null)
    try {
      if (html) await copyRichText(html)
      else {
        await ensurePreview()
        toast('预览已准备好，再点一次「复制这张卡」')
      }
    } catch (reason) { setError(reason.message) }
    finally { setLoading(false) }
  }
  return <section className="ws-svg-card" aria-label={`动画卡片：${title}`}>
    <div className="ws-svg-card-compact">
      <span className="ws-svg-card-kicker">{kindName}</span>
      <strong>{title}</strong>
      <div className="ws-svg-card-actions">
        <button type="button" className="ws-link" aria-expanded={expanded} disabled={!articleId || loading} onClick={() => setExpanded(value => !value)}>{expanded ? '收起' : '播放预览'}</button>
        {expanded && html ? <button type="button" className="ws-link" onClick={() => setReplay(value => value + 1)}>重播</button> : null}
        <button type="button" className="ws-link" disabled={!articleId || loading} onClick={copy}>复制这张卡</button>
      </div>
    </div>
    {!articleId ? <p className="ws-muted ws-small">保存后可播放和复制这张卡。</p> : null}
    {expanded && html ? <div className="ws-svg-card-stage"><SvgCardFrame html={html} title={`动画卡片：${title}`} replay={replay} /></div> : null}
    {expanded && loading ? <p className="ws-shimmer" role="status">正在渲染动画卡片…</p> : null}
    {error ? <p className="ws-svg-notice is-warn" role="status">{error}{expanded ? <button type="button" className="ws-link" onClick={() => { setError(null); setHtml(null); setRetry(value => value + 1) }}>重试</button> : null}</p> : null}
  </section>
}

function SvgBlockPickerDialog({ article, targets, value, onChange, onClose }) {
  const modal = React.useRef(null)
  const listRef = React.useRef(null)
  const [query, setQuery] = React.useState('')
  const [activeId, setActiveId] = React.useState(value)
  const { closing, requestClose } = useDialogClose(onClose)

  const items = React.useMemo(() => targets.map(block => {
    const index = article.blocks.indexOf(block)
    const info = formatBlockPreview(block)
    const hasSectionCard = targetSectionCardCount(article, block.id) > 0
    return { block, index, info, hasSectionCard }
  }), [article, targets])

  const filtered = React.useMemo(() => filterPickerItems(items, query), [items, query])
  const effectiveActiveId = resolvePickerActiveId(filtered, activeId, value)

  React.useEffect(() => {
    if (effectiveActiveId !== activeId) setActiveId(effectiveActiveId)
  }, [effectiveActiveId, activeId])

  React.useEffect(() => {
    const previous = document.activeElement
    const dialog = modal.current
    dialog.showModal()
    const active = dialog.querySelector('[role="option"][tabindex="0"]') ?? dialog.querySelector('[aria-selected="true"]')
    active?.scrollIntoView({ block: 'center' })
    active?.focus({ preventScroll: true })
    return () => {
      if (dialog.open) dialog.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  const choose = id => { onChange(id); requestClose() }
  const focusOption = id => {
    setActiveId(id)
    listRef.current?.querySelector(`[data-block-id="${CSS.escape(id)}"]`)?.focus()
  }

  const handleKeyDown = (event, fromSearch) => {
    const isComposing = Boolean(event.nativeEvent?.isComposing || event.keyCode === 229)
    if (isComposing) return
    const focusedId = fromSearch ? effectiveActiveId : (document.activeElement?.dataset.blockId ?? effectiveActiveId)
    const action = nextPickerKeyAction({ key: event.key, fromSearch, isComposing, filtered, activeId: focusedId, value })
    if (action.type === 'focus') {
      event.preventDefault()
      focusOption(action.id)
    } else if (action.type === 'choose') {
      event.preventDefault()
      choose(action.id)
    }
  }

  return <dialog ref={modal} className={`ws-dialog ws-svg-picker-dialog${closing ? ' is-closing' : ''}`} aria-label="选择插入段落"
    onCancel={event => { event.preventDefault(); requestClose() }}
    onClick={event => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose()
    }}>
    <div className="ws-dialog-head ws-svg-dialog-head">
      <div>
        <h2 className="ws-dialog-title">选择插入段落</h2>
        <p className="ws-muted ws-small">动画卡将插入到所选段落之后，并读取该段已保存正文。</p>
      </div>
      <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={requestClose}>×</button>
    </div>
    {items.length > 6 ? <div className="ws-svg-picker-search">
      <svg className="ws-svg-search-ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M10.5 10.5L13.8 13.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => handleKeyDown(event, true)} placeholder="筛选段落内容或段号…" aria-label="筛选段落" />
      <span className="ws-svg-picker-count">{filtered.length}/{items.length}</span>
    </div> : null}
    <div ref={listRef} className="ws-svg-picker-list" role="listbox" aria-label="正文段落列表" onKeyDown={event => handleKeyDown(event, false)}>
      {filtered.length ? filtered.map(({ block, index, info, hasSectionCard }) => {
        const selected = block.id === value
        const isTabStop = block.id === effectiveActiveId
        return <button key={block.id} type="button" role="option" aria-selected={selected} tabIndex={isTabStop ? 0 : -1} data-block-id={block.id}
          className={`ws-svg-picker-row${selected ? ' is-on' : ''}${info.isHeading ? ' is-heading' : ''}`}
          onFocus={() => setActiveId(block.id)}
          onClick={() => choose(block.id)}>
          <span className="ws-svg-picker-idx">{String(index + 1).padStart(2, '0')}</span>
          <span className="ws-svg-picker-body">
            {info.kindLabel ? <span className="ws-svg-picker-kind">{info.kindLabel}</span> : null}
            <span className={`ws-svg-picker-text${info.isMuted ? ' is-muted' : ''}`}>{info.text}</span>
          </span>
          <span className="ws-svg-picker-trail">
            {hasSectionCard ? <span className="ws-svg-picker-flag">本节已有卡</span> : null}
            {selected ? <span className="ws-svg-picker-check" aria-hidden="true">✓</span> : null}
          </span>
        </button>
      }) : <p className="ws-svg-picker-empty">没有匹配的段落</p>}
    </div>
  </dialog>
}

function SvgCardTypeDialog({ value, onChange, onClose }) {
  const modal = React.useRef(null)
  const { closing, requestClose } = useDialogClose(onClose)
  React.useEffect(() => {
    const previous = document.activeElement
    const dialog = modal.current
    dialog.showModal()
    dialog.querySelector('[aria-checked="true"]')?.focus()
    return () => {
      if (dialog.open) dialog.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  const choose = kind => { onChange(kind); requestClose() }
  const navigate = event => {
    if (['Enter', ' '].includes(event.key)) {
      const kind = document.activeElement?.dataset.kind
      if (kind) { event.preventDefault(); choose(kind) }
      return
    }
    const columns = matchMedia('(max-width: 560px)').matches ? 1 : 2
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }
    if (!(event.key in offsets) && !['Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const focusedKind = document.activeElement?.dataset.kind
    const current = SVG_CARD_KINDS.indexOf(focusedKind ?? value)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? SVG_CARD_KINDS.length - 1 : Math.min(SVG_CARD_KINDS.length - 1, Math.max(0, current + offsets[event.key]))
    modal.current.querySelector(`[data-kind="${SVG_CARD_KINDS[next]}"]`)?.focus()
  }
  return <dialog ref={modal} className={`ws-dialog ws-svg-type-dialog${closing ? ' is-closing' : ''}`} aria-label="选择动画卡类型"
    onCancel={event => { event.preventDefault(); requestClose() }}
    onClick={event => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose()
    }}>
    <div className="ws-dialog-head ws-svg-dialog-head">
      <div>
        <h2 className="ws-dialog-title">选择动画卡版式</h2>
        <p className="ws-muted ws-small">示意图只展示视觉结构，实际内容将依据所选段落自动提炼。</p>
      </div>
      <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={requestClose}>×</button>
    </div>
    <div className="ws-svg-type-grid" role="radiogroup" aria-label="动画卡类型" onKeyDown={navigate}>
      {SVG_CARD_KINDS.map((kind, idx) => {
        const active = value === kind
        return <button type="button" key={kind} data-kind={kind} role="radio" aria-checked={active} tabIndex={active ? 0 : -1}
          className={`ws-svg-type-option${active ? ' is-on' : ''}`} onClick={() => choose(kind)}>
          <div className="ws-svg-type-option-stage">
            <img src={SVG_CARD_PREVIEWS[kind]} alt={`${SVG_CARD_NAMES[kind]}版式预览`} loading="lazy" />
            <span className="ws-svg-type-num" aria-hidden="true">{String(idx + 1).padStart(2, '0')}</span>
            {active ? <span className="ws-svg-type-check" aria-hidden="true">✓</span> : null}
          </div>
          <div className="ws-svg-type-option-meta">
            <strong>{SVG_CARD_NAMES[kind]}</strong>
            <span>{SVG_CARD_DESCRIPTIONS[kind]}</span>
          </div>
        </button>
      })}
    </div>
  </dialog>
}

function SvgCardWorkbenchDialog({
  card,
  candidateTarget,
  candidateIndex,
  candidatePreview,
  currentIndex,
  kind,
  selectionChanged,
  preview,
  previewStatus,
  replay,
  busy,
  pending,
  error,
  onUpdateCard,
  onReplay,
  onRefreshPreview,
  onCopy,
  onRegenerate,
  onRestoreSelection,
  onInsert,
  onLocateTarget,
  onClose,
}) {
  const modal = React.useRef(null)
  const { closing, requestClose } = useDialogClose(onClose)

  React.useEffect(() => {
    const previous = document.activeElement
    const dialog = modal.current
    dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  const kindName = SVG_CARD_NAMES[card.kind] || '动画卡片'
  const isSyncing = previewStatus === 'rendering' || previewStatus === 'stale'
  const isPreviewError = previewStatus === 'error'
  const isDrafting = busy === 'draft'
  const isEditingLocked = Boolean(busy)

  return (
    <dialog
      ref={modal}
      className={`ws-dialog ws-svg-wb-dialog${closing ? ' is-closing' : ''}`}
      aria-label={`动画卡片工作台：${kindName}`}
      onCancel={event => { event.preventDefault(); requestClose() }}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
          requestClose()
        }
      }}
    >
      <header className="ws-svg-wb-head">
        <div className="ws-svg-wb-head-left">
          <h2 className="ws-svg-wb-title">动画卡片工作台</h2>
          <span className="ws-svg-wb-kicker" aria-hidden="true">SVG ATELIER</span>
          <span className="ws-svg-wb-pill">
            {kindName}
            {candidateTarget ? ` · 第 ${candidateIndex + 1} 段后` : ''}
          </span>
        </div>
        <button type="button" className="ws-icon-btn ws-svg-wb-close" aria-label="关闭工作台" onClick={requestClose}>×</button>
      </header>

      <div className="ws-svg-wb-body">
        <section className="ws-svg-wb-stage" aria-label="实时排版画幅">
          <div className={`ws-svg-wb-mat${isSyncing || isDrafting ? ' is-syncing' : ''}`}>
            {isDrafting ? (
              <div className="ws-svg-wb-developing">
                <SvgDraftProgress phase="draft" kindName={SVG_CARD_NAMES[kind] || kindName} blockIndex={currentIndex} />
              </div>
            ) : preview?.html ? (
              <>
                <div className="ws-svg-wb-frame-wrap">
                  <SvgCardFrame html={preview.html} title={`候选动画卡：${card.title}`} replay={replay} />
                </div>
                {isSyncing ? (
                  <span className="ws-svg-wb-sync-pill" role="status">
                    <i aria-hidden="true" />
                    同步排版中…
                  </span>
                ) : isPreviewError ? (
                  <span className="ws-svg-wb-sync-pill is-error" role="status">
                    <i aria-hidden="true" />
                    <span>预览同步失败</span>
                    <button type="button" className="ws-svg-wb-pill-retry" disabled={isEditingLocked} onClick={onRefreshPreview}>重试</button>
                  </span>
                ) : null}
              </>
            ) : isPreviewError ? (
              <div className="ws-svg-wb-error-plate" role="status">
                <strong>预览渲染失败</strong>
                <p>{error || '请检查条目格式或稍后重试。'}</p>
                <button type="button" className="ws-btn" disabled={isEditingLocked} onClick={onRefreshPreview}>重试渲染</button>
              </div>
            ) : (
              <div className="ws-svg-wb-developing">
                <SvgDraftProgress phase="preview" kindName={kindName} blockIndex={candidateIndex} />
              </div>
            )}
          </div>

          <div className="ws-svg-wb-plaque">
            <span className={`ws-svg-wb-sync-state is-${previewStatus}`}>
              <i aria-hidden="true" />
              {previewStatus === 'ready'
                ? '实时排版已同步'
                : previewStatus === 'drafting'
                  ? '正在重新提炼文案…'
                  : previewStatus === 'error'
                    ? '预览同步失败'
                    : '同步排版中…'}
            </span>
            <div className="ws-svg-wb-tools">
              <button type="button" className="ws-svg-wb-tool" disabled={!preview?.html || isEditingLocked} onClick={onReplay}>重播动画</button>
              <button type="button" className="ws-svg-wb-tool" disabled={isEditingLocked || !card} onClick={onRefreshPreview}>{isPreviewError ? '重试渲染' : '重刷排版'}</button>
              <button type="button" className="ws-svg-wb-tool" disabled={isEditingLocked || !card} onClick={onCopy}>复制这张卡</button>
              <button type="button" className="ws-svg-wb-tool" disabled={isEditingLocked || Boolean(pending)} onClick={onRegenerate}>重新生成</button>
            </div>
          </div>
        </section>

        <aside className="ws-svg-wb-inspector" aria-label="文案与条目精修">
          <div className="ws-svg-wb-scroll">
            <div className="ws-svg-wb-target">
              <div className="ws-svg-wb-target-head">
                <span className="ws-svg-wb-target-pos">
                  {candidateTarget ? `将插入第 ${candidateIndex + 1} 段后` : '原目标段落已删除'}
                  {candidatePreview.kindLabel ? <em>{candidatePreview.kindLabel}</em> : null}
                </span>
                {candidateTarget && onLocateTarget ? (
                  <button
                    type="button"
                    className="ws-svg-locate"
                    onClick={() => {
                      requestClose()
                      onLocateTarget()
                    }}
                  >
                    定位 ↗
                  </button>
                ) : null}
              </div>
              {candidateTarget ? <p>{candidatePreview.text}</p> : null}
            </div>

            {selectionChanged || !candidateTarget ? (
              <div className="ws-svg-candidate-mismatch" role="alert">
                <p>{!candidateTarget ? '原目标段落已不存在，请重新选择段落并生成。' : `侧栏已切到第 ${currentIndex + 1} 段 · ${SVG_CARD_NAMES[kind]}，与当前候选绑定不同。`}</p>
                <div>
                  <button type="button" className="ws-btn" disabled={!candidateTarget || Boolean(busy)} onClick={onRestoreSelection}>恢复原选择</button>
                  <button type="button" className="ws-btn" disabled={Boolean(busy)} onClick={onRegenerate}>按新选择重生成</button>
                </div>
              </div>
            ) : null}

            <label className="ws-svg-wb-field">
              <span>卡片标题</span>
              <input
                aria-label="动画卡标题"
                value={card.title}
                disabled={isEditingLocked}
                onChange={event => onUpdateCard({ title: event.target.value })}
              />
            </label>

            <div className="ws-svg-wb-lines">
              <div className="ws-svg-wb-lines-head">
                <span>卡片条目</span>
                <em>{card.lines.length} 项 · 修改后自动同步预览</em>
              </div>
              {card.lines.map((line, index) => (
                <label key={index} className="ws-svg-wb-line-row">
                  <span className="ws-svg-wb-line-num">{String(index + 1).padStart(2, '0')}</span>
                  <textarea
                    rows={2}
                    aria-label={`动画卡条目 ${index + 1}`}
                    value={line}
                    disabled={isEditingLocked}
                    onChange={event => onUpdateCard({
                      lines: card.lines.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)),
                    })}
                  />
                </label>
              ))}
            </div>

            {card.kind === 'svg-bars' ? (
              <p className="ws-svg-numeric-note">第 2 列控制柱长，第 3 列为显示文案，请核对两者数值一致。</p>
            ) : null}

            {error ? <p className="ws-svg-notice is-warn" role="status">{error}</p> : null}
          </div>

          <footer className="ws-svg-wb-foot">
            <button type="button" className="ws-btn" onClick={requestClose}>收起到侧栏</button>
            <button
              type="button"
              className="ws-btn is-primary ws-svg-wb-insert"
              disabled={Boolean(busy) || Boolean(pending) || selectionChanged || !candidateTarget}
              onClick={onInsert}
            >
              {busy === 'insert' ? '正在插入…' : '插入正文'}
            </button>
          </footer>
        </aside>
      </div>
    </dialog>
  )
}

function targetSectionCardCount(article, blockId) {
  const index = article.blocks.findIndex(block => block.id === blockId)
  if (index < 0 || !article.blocks.some(block => block.kind === 'heading')) return 0
  let start = index
  while (start > 0 && article.blocks[start].kind !== 'heading') start -= 1
  let end = index + 1
  while (end < article.blocks.length && article.blocks[end].kind !== 'heading') end += 1
  return article.blocks.slice(start, end).filter(block => isSvgCardText(block.text)).length
}

export function SvgCardsPane({ article, reviewTarget, unsavedCount, onReviewJump }) {
  const editing = useStudio(s => s.editing)
  const pending = useStudio(s => s.pending)
  const candidate = useStudio(s => s.svgCardCandidate?.articleId === article.id ? s.svgCardCandidate : null)
  const targets = article.blocks.filter(block => !isSvgCardText(block.text))
  const preferred = reviewTarget ?? editing
  const [blockId, setBlockId] = React.useState(targets.some(block => block.id === preferred) ? preferred : targets[0]?.id ?? '')
  const [kind, setKind] = React.useState('svg-steps')
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const [typeOpen, setTypeOpen] = React.useState(false)
  const [workbenchOpen, setWorkbenchOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(null)
  const [previewing, setPreviewing] = React.useState(false)
  const [error, setError] = React.useState(null)
  const [previewError, setPreviewError] = React.useState(null)
  const [insertedBlockId, setInsertedBlockId] = React.useState(null)
  const [preview, setPreview] = React.useState(null)
  const [replay, setReplay] = React.useState(0)
  const previewVersion = React.useRef(0)
  const debounceTimerRef = React.useRef(null)
  const inFlightPreviewRef = React.useRef(null)
  const lastDraftIdRef = React.useRef(candidate?.draftId ?? null)
  const card = candidate?.card
  const cardCount = article.blocks.filter(block => isSvgCardText(block.text)).length
  const sectionCount = targetSectionCardCount(article, blockId)
  const candidateIndex = candidate ? article.blocks.findIndex(block => block.id === candidate.blockId) : -1
  const candidateTarget = candidateIndex >= 0 ? article.blocks[candidateIndex] : null
  const currentIndex = article.blocks.findIndex(block => block.id === blockId)
  const currentTarget = currentIndex >= 0 ? article.blocks[currentIndex] : null
  const currentPreview = formatBlockPreview(currentTarget)
  const candidatePreview = formatBlockPreview(candidateTarget)
  const selectionChanged = isCandidateSelectionChanged(candidate, blockId, kind)
  const targetKey = targets.map(block => block.id).join('\u0001')

  const clearPendingPreviewTimer = React.useCallback(() => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
  }, [])

  React.useEffect(() => {
    if (!targets.some(block => block.id === blockId)) setBlockId(targets[0]?.id ?? '')
  }, [targetKey, blockId])

  React.useEffect(() => {
    if (!candidate?.draftId) {
      clearPendingPreviewTimer()
      inFlightPreviewRef.current = null
      lastDraftIdRef.current = null
      setWorkbenchOpen(false)
      setPreview(null)
      setPreviewError(null)
      return
    }
    if (targets.some(block => block.id === candidate.blockId)) setBlockId(candidate.blockId)
    if (SVG_CARD_KINDS.includes(candidate.card?.kind)) setKind(candidate.card.kind)
    if (lastDraftIdRef.current !== candidate.draftId) {
      clearPendingPreviewTimer()
      inFlightPreviewRef.current = null
      lastDraftIdRef.current = candidate.draftId
      setPreview(null)
      setPreviewError(null)
      setReplay(0)
      setWorkbenchOpen(true)
    }
  }, [candidate?.draftId, clearPendingPreviewTimer])

  const previewKey = JSON.stringify([card, article.effectiveLayoutPreferences?.style, article.effectiveLayoutPreferences?.theme, article.effectiveLayoutPreferences?.color ?? ''])

  const renderPreview = React.useCallback(async () => {
    if (!candidate || !card) return null
    clearPendingPreviewTimer()
    const key = previewKey
    if (inFlightPreviewRef.current?.key === key) {
      return inFlightPreviewRef.current.promise
    }
    const version = ++previewVersion.current
    setPreviewing(true)
    setError(null)
    setPreviewError(null)
    const promise = (async () => {
      try {
        const result = await postJson('svg-cards/preview', { ...candidate, card })
        if (previewVersion.current !== version) return null
        setPreview({ html: result.html, key })
        setPreviewError(null)
        return result.html
      } catch (reason) {
        if (previewVersion.current === version) {
          setError(reason.message)
          setPreviewError(reason.message)
        }
        return null
      } finally {
        if (inFlightPreviewRef.current?.version === version) inFlightPreviewRef.current = null
        if (previewVersion.current === version) setPreviewing(false)
      }
    })()
    inFlightPreviewRef.current = { key, version, promise }
    return promise
  }, [candidate, card, previewKey, clearPendingPreviewTimer])

  // 自动实时渲染预览：首次生成立刻渲染，编辑微调时 420ms 防抖静默刷新，保留上一帧不闪白
  React.useEffect(() => {
    if (!candidate || !card || busy === 'draft' || busy === 'insert') return
    if (preview?.key === previewKey) return
    if (inFlightPreviewRef.current?.key === previewKey) return
    clearPendingPreviewTimer()
    const delay = preview?.html ? 420 : 0
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null
      void renderPreview()
    }, delay)
    return clearPendingPreviewTimer
  }, [candidate?.draftId, previewKey, busy, clearPendingPreviewTimer])

  const generate = async () => {
    if (!blockId || busy) return
    if (getHostKind() === 'antigravity' && !getState().data?.model) {
      setError(null)
      await dispatchAntigravityCollab({
        task: 'svg_card',
        label: `生成动画卡片（${SVG_CARD_NAMES[kind] || kind}）`,
        articleId: article.id,
        params: { blockId, kind },
        summary: `使用你当前的 Antigravity 订阅模型为所选段落生成「${SVG_CARD_NAMES[kind] || kind}」动画卡片候选，写回后可在面板直接预览、微调并插入正文。`,
      })
      return
    }
    clearPendingPreviewTimer()
    inFlightPreviewRef.current = null
    setBusy('draft')
    setError(null)
    setPreviewError(null)
    try {
      const result = await postJson('svg-cards/draft', { id: article.id, blockId, kind })
      setState({ svgCardCandidate: { ...result, operationId: crypto.randomUUID() } })
      setPreview(null)
    } catch (reason) { setError(reason.message) }
    finally { setBusy(null) }
  }

  const updateCard = patch => {
    if (busy) return
    setError(null)
    setPreviewError(null)
    setState(s => ({ svgCardCandidate: { ...s.svgCardCandidate, card: { ...s.svgCardCandidate.card, ...patch } } }))
  }

  const copy = async () => {
    if (busy) return
    if (preview?.key === previewKey) return copyRichText(preview.html)
    const html = await renderPreview()
    if (html) toast('预览已准备好，再点一次「复制这张卡」')
  }

  const insert = async () => {
    if (!candidate || !card || busy || selectionChanged || !candidateTarget) return
    clearPendingPreviewTimer()
    setBusy('insert')
    setError(null)
    const targetId = candidate.blockId
    const ok = await act('svg-cards/insert', { ...candidate, card, operationId: candidate.operationId })
    if (ok) {
      const blocks = getState().data.current?.blocks ?? []
      const targetIndex = blocks.findIndex(block => block.id === targetId)
      const inserted = blocks[targetIndex + 1]
      setInsertedBlockId(inserted && isSvgCardText(inserted.text) ? inserted.id : null)
      setWorkbenchOpen(false)
      setState({ svgCardCandidate: null })
      setPreview(null)
      setPreviewError(null)
      toast('已插入动画卡片，可在正文播放预览')
    }
    setBusy(null)
  }

  const previewStatus = resolveSvgPreviewStatus({
    hasCard: Boolean(card),
    busy: busy === 'draft' ? 'draft' : previewing ? 'preview' : null,
    previewKey,
    renderedKey: preview?.key ?? null,
    previewError,
  })
  const previewReady = previewStatus === 'ready'

  return <section className="ws-sec ws-svg-pane">
    <div className="ws-svg-head">
      <h2 className="ws-pane-title">动画卡片</h2>
      <div className={`ws-svg-meter${cardCount >= 3 ? ' is-full' : ''}`} title={`全篇建议最多 3 张，当前 ${cardCount} 张`}>
        <span className="ws-svg-pips" aria-hidden="true">
          {[0, 1, 2].map(i => <i key={i} className={i < cardCount ? 'is-on' : ''} />)}
        </span>
        <span className="ws-svg-count">{cardCount}/3</span>
      </div>
    </div>
    <p className="ws-svg-colophon">纯 Markdown 渲染，不调用生图接口</p>

    {unsavedCount ? <p className="ws-svg-notice">有 {unsavedCount} 段未保存修改，生成将读取已保存正文。</p> : null}
    {cardCount >= 3 ? <p className="ws-svg-notice is-warn">这篇已有 {cardCount} 张动画卡，超过全篇 3 张的节奏建议，仍可由你决定是否继续。</p> : null}
    {sectionCount ? <p className="ws-svg-notice">这一节已有动画卡，建议同一节最多一张；生成后不会自动插入。</p> : null}

    <div className="ws-svg-group">
      <div className="ws-svg-label-row">
        <span className="ws-svg-label">插入位置</span>
        {blockId && onReviewJump ? <button type="button" className="ws-svg-locate" onClick={() => onReviewJump(blockId)}>定位 ↗</button> : null}
      </div>
      <button type="button" className="ws-svg-anchor" aria-label="动画卡目标段落" aria-haspopup="dialog" aria-expanded={pickerOpen}
        disabled={Boolean(busy) || !targets.length} onClick={() => setPickerOpen(true)}>
        <span className="ws-svg-anchor-top">
          <span className="ws-svg-anchor-pos">
            {currentTarget ? `第 ${currentIndex + 1} 段后` : '暂无可选段落'}
            {currentPreview.kindLabel ? <em className="ws-svg-anchor-kind">{currentPreview.kindLabel}</em> : null}
          </span>
          <span className="ws-svg-anchor-cue">
            <span>换段落</span>
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.75L7.75 6L4.5 9.25" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </span>
        {currentTarget ? <span className={`ws-svg-anchor-excerpt${currentPreview.isHeading ? ' is-heading' : ''}${currentPreview.isMuted ? ' is-muted' : ''}`}>{currentPreview.text}</span> : null}
      </button>
    </div>

    <div className="ws-svg-group">
      <div className="ws-svg-label-row">
        <span className="ws-svg-label">版式印样</span>
        <span className="ws-svg-label-sub">{SVG_CARD_KINDS.indexOf(kind) + 1}/{SVG_CARD_KINDS.length}</span>
      </div>
      <button type="button" className="ws-svg-type-plate" disabled={Boolean(busy)} onClick={() => setTypeOpen(true)}>
        <div className="ws-svg-type-stage">
          <img src={SVG_CARD_PREVIEWS[kind]} alt="" />
        </div>
        <div className="ws-svg-type-foot">
          <div className="ws-svg-type-copy">
            <strong>{SVG_CARD_NAMES[kind]}</strong>
            <small>{SVG_CARD_DESCRIPTIONS[kind]}</small>
          </div>
          <span className="ws-svg-type-switch" aria-hidden="true">
            <span>换版式</span>
            <svg viewBox="0 0 12 12"><path d="M4.5 2.75L7.75 6L4.5 9.25" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </div>
      </button>
    </div>

    {pickerOpen ? <SvgBlockPickerDialog article={article} targets={targets} value={blockId} onChange={setBlockId} onClose={() => setPickerOpen(false)} /> : null}
    {typeOpen ? <SvgCardTypeDialog value={kind} onChange={setKind} onClose={() => setTypeOpen(false)} /> : null}

    <button type="button" className="ws-btn is-primary ws-svg-gen-btn" disabled={!blockId || Boolean(busy) || Boolean(pending)} onClick={generate}>
      {busy === 'draft' ? '正在提炼文案…' : card ? '重新生成候选' : '生成一张卡片'}
    </button>

    {busy === 'draft' ? <SvgDraftProgress phase="draft" kindName={SVG_CARD_NAMES[kind] || kind} blockIndex={currentIndex} /> : null}

    {error && !workbenchOpen ? <p className="ws-svg-notice is-warn" role="status">{error}</p> : null}

    {insertedBlockId ? <div className="ws-svg-inserted" role="status">
      <span>动画卡已插入正文</span>
      <button type="button" className="ws-link" onClick={() => { onReviewJump(insertedBlockId); setInsertedBlockId(null) }}>定位 ↗</button>
      <button type="button" className="ws-icon-btn" aria-label="关闭插入提示" onClick={() => setInsertedBlockId(null)}>×</button>
    </div> : null}

    {card && busy !== 'draft' ? <div className="ws-svg-ticket">
      <div className="ws-svg-ticket-head">
        <strong>候选 · {SVG_CARD_NAMES[card.kind]}</strong>
        <span className={`ws-svg-status${previewReady ? ' is-ready' : previewStatus === 'error' ? ' is-error' : ''}`}>
          <i aria-hidden="true" />
          {previewReady ? '已就绪' : previewStatus === 'error' ? '渲染失败' : '排版中…'}
        </span>
      </div>

      <div className="ws-svg-ticket-summary">
        <p className="ws-svg-ticket-title" title={card.title}>{card.title || '未命名动画卡'}</p>
        <span className="ws-svg-ticket-meta">
          {candidateTarget ? `将插入第 ${candidateIndex + 1} 段后 · ${card.lines.length} 项条目` : '原目标段落已删除'}
        </span>
      </div>

      {selectionChanged || !candidateTarget ? <div className="ws-svg-candidate-mismatch" role="alert">
        <p>{!candidateTarget ? '原目标段落已不存在，请重新选择段落并生成。' : `当前已切到第 ${currentIndex + 1} 段 · ${SVG_CARD_NAMES[kind]}，与候选绑定不同。`}</p>
        <div>
          <button type="button" className="ws-btn" disabled={!candidateTarget || Boolean(busy)} onClick={() => { setBlockId(candidate.blockId); setKind(card.kind) }}>恢复原选择</button>
          <button type="button" className="ws-btn" disabled={!blockId || Boolean(busy)} onClick={generate}>按当前重生成</button>
        </div>
      </div> : null}

      {previewStatus === 'error' && !preview?.html ? (
        <div className="ws-svg-ticket-error" role="status">
          <span>预览渲染失败</span>
          <button type="button" className="ws-link" disabled={Boolean(busy)} onClick={() => { void renderPreview() }}>重试渲染</button>
        </div>
      ) : (
        <button
          type="button"
          className={`ws-svg-ticket-stage${preview?.html ? ' has-preview' : ''}`}
          onClick={() => setWorkbenchOpen(true)}
          aria-label="在工作台查看大图并精修文案"
        >
          {preview?.html ? (
            <div className="ws-svg-ticket-frame-box" aria-hidden="true">
              <SvgCardFrame html={preview.html} title={`候选缩略图：${card.title}`} replay={replay} />
            </div>
          ) : (
            <span className="ws-svg-ticket-loading">正在渲染排版印样…</span>
          )}
          <span className="ws-svg-ticket-veil">
            <span>打开工作台精修 ↗</span>
          </span>
        </button>
      )}

      <div className="ws-svg-ticket-actions">
        <button type="button" className="ws-btn" onClick={() => setWorkbenchOpen(true)}>工作台精修</button>
        <button type="button" className="ws-btn is-primary" disabled={Boolean(busy) || Boolean(pending) || selectionChanged || !candidateTarget} onClick={insert}>
          {busy === 'insert' ? '正在插入…' : '插入正文'}
        </button>
      </div>
    </div> : null}

    {card && workbenchOpen ? (
      <SvgCardWorkbenchDialog
        card={card}
        candidateTarget={candidateTarget}
        candidateIndex={candidateIndex}
        candidatePreview={candidatePreview}
        currentIndex={currentIndex}
        kind={kind}
        selectionChanged={selectionChanged}
        preview={preview}
        previewStatus={previewStatus}
        replay={replay}
        busy={busy}
        pending={pending}
        error={error}
        onUpdateCard={updateCard}
        onReplay={() => setReplay(value => value + 1)}
        onRefreshPreview={() => { void renderPreview() }}
        onCopy={copy}
        onRegenerate={generate}
        onRestoreSelection={() => { setBlockId(candidate.blockId); setKind(card.kind) }}
        onInsert={insert}
        onLocateTarget={candidateTarget && onReviewJump ? () => onReviewJump(candidate.blockId) : null}
        onClose={() => setWorkbenchOpen(false)}
      />
    ) : null}
  </section>
}
