import React from 'react'
import { SlidingTabs, usePresence } from './motion.jsx'
import { bagDue, bagSnippet, isEditableTarget, prepDateline, prepOverview, summarizePrep } from './prep-model.js'
import { loadPrep, prepAct, refresh, setState, toast, uploadPrepAsset, useStudio } from './state.js'
import { getHostKind } from './runtime.js'
import { PrepIcon, quickShortcutLabel, pendingPromotion, savePendingPromotion, submitPromotion, extractImageFromTransfer, validateImageFile, openArticleInPaper, useFilePreview, ImageLightbox } from './prep-shared.jsx'
import { CreateBagDialog, ClusterNotesDialog } from './prep-dialogs.jsx'
import { BagDrawer } from './prep-drawer.jsx'
import { FreeNoteCard } from './prep-notes.jsx'

const NOTE_FILTER_TABS = [
  ['all', '全部'],
  ['link', '链接'],
  ['image', '截图'],
]

function deriveNoteTitle(notes) {
  const first = notes?.[0]
  if (!first) return ''
  const raw = (first.text || first.image?.name || '').replace(/\s+/g, ' ').trim()
  return raw.slice(0, 24)
}

export function PrepView({ data }) {
  const prep = useStudio(s => s.prep)
  const activeBagId = useStudio(s => s.activeBagId)
  const quickCaptureOpen = useStudio(s => s.quickCaptureOpen)
  const pending = useStudio(s => s.pending)

  const [query, setQuery] = React.useState('')
  const [noteFilter, setNoteFilter] = React.useState('all')
  const [captureText, setCaptureText] = React.useState('')
  const [captureFile, setCaptureFile] = React.useState(null)
  const [captureDragOver, setCaptureDragOver] = React.useState(false)
  const [captureTargetBagId, setCaptureTargetBagId] = React.useState(null)
  const [capturing, setCapturing] = React.useState(false)

  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [settledExpanded, setSettledExpanded] = React.useState(false)
  const [selectedIds, setSelectedIds] = React.useState(() => new Set())
  const [draggingNoteId, setDraggingNoteId] = React.useState(null)
  const [dropBagId, setDropBagId] = React.useState(null)

  const [createBagModal, setCreateBagModal] = React.useState(null) // null | { initialTitle, noteIds }
  const [clusterOpen, setClusterOpen] = React.useState(false)
  const [batchAssignOpen, setBatchAssignOpen] = React.useState(false)
  const [directPromote, setDirectPromote] = React.useState(null) // null | { title, busyMode }
  const [lightbox, setLightbox] = React.useState(null) // null | { src, alt }

  const captureInputRef = React.useRef(null)
  const captureFileRef = React.useRef(null)
  const searchInputRef = React.useRef(null)
  const capturePreviewUrl = useFilePreview(captureFile)

  const retryPromotion = useStudio(s => s.pendingPromotion === undefined ? pendingPromotion : s.pendingPromotion)
  const retryBusy = useStudio(s => Boolean(s.promotionInFlight))
  const dialog = useStudio(s => s.dialog)
  const hasModel = Boolean(data?.model) || getHostKind() === 'antigravity'

  // Initial load + refresh on window focus so CLI-added notes/bags show up automatically
  React.useEffect(() => {
    const syncPrep = () => {
      void loadPrep()
      void refresh()
    }
    syncPrep()
    window.addEventListener('focus', syncPrep)
    return () => window.removeEventListener('focus', syncPrep)
  }, [])

  const summary = React.useMemo(
    () => summarizePrep(prep, { query, noteFilter }),
    [prep, query, noteFilter],
  )

  const fullSummary = React.useMemo(
    () => (prep ? summarizePrep(prep) : null),
    [prep],
  )

  // Also resolve activeBag from unfiltered prep so search never hides the open drawer
  const activeBag = React.useMemo(() => {
    if (!activeBagId || !fullSummary) return null
    return [...fullSummary.activeBags, ...fullSummary.promotedBags, ...fullSummary.archivedBags].find(b => b.id === activeBagId) ?? null
  }, [activeBagId, fullSummary])

  const unfilteredActiveBags = fullSummary?.activeBags ?? []

  // Reset capture target if the targeted bag is no longer active
  React.useEffect(() => {
    if (captureTargetBagId && !unfilteredActiveBags.some(b => b.id === captureTargetBagId)) {
      setCaptureTargetBagId(null)
    }
  }, [captureTargetBagId, unfilteredActiveBags])

  // Prune selected note IDs that are no longer free notes
  React.useEffect(() => {
    if (!selectedIds.size) return
    const freeSet = new Set((prep?.notes ?? []).filter(n => n && !n.bagId).map(n => n.id))
    let changed = false
    const next = new Set()
    for (const id of selectedIds) {
      if (freeSet.has(id)) next.add(id)
      else changed = true
    }
    if (changed) {
      setSelectedIds(next)
      if (next.size === 0) {
        setDirectPromote(null)
        setBatchAssignOpen(false)
      }
    }
  }, [prep?.notes, selectedIds])

  // Single-key shortcuts on prep view: N focuses capture bar, / focuses search (strictly guarded by isEditableTarget)
  React.useEffect(() => {
    const onKeyDown = event => {
      if (dialog || quickCaptureOpen || activeBagId || createBagModal || clusterOpen || lightbox) return
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
      if (isEditableTarget(event.target)) return
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault()
        captureInputRef.current?.focus()
      } else if (event.key === '/') {
        event.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dialog, quickCaptureOpen, activeBagId, createBagModal, clusterOpen, lightbox])

  const pickCaptureImage = file => {
    const err = validateImageFile(file)
    if (err) { toast(err, true); return }
    setCaptureFile(file)
  }

  const submitCapture = async () => {
    if (capturing) return
    const trimmed = captureText.trim()
    if (!trimmed && !captureFile) return
    setCapturing(true)
    try {
      let image = null
      if (captureFile) {
        try {
          const uploaded = await uploadPrepAsset(captureFile)
          if (!uploaded) return
          image = {
            assetId: uploaded.assetId,
            ext: uploaded.ext,
            mimeType: uploaded.mimeType,
            bytes: uploaded.bytes,
            ...(uploaded.name ? { name: uploaded.name } : {}),
          }
        } catch (err) {
          toast(err?.message || '图片上传失败', true)
          return
        }
      }
      const res = await prepAct('prep/notes', {
        text: trimmed,
        bagId: captureTargetBagId || null,
        ...(image ? { image } : {}),
      })
      if (res?.note) {
        setCaptureText('')
        setCaptureFile(null)
        if (captureTargetBagId) {
          const targetBag = unfilteredActiveBags.find(b => b.id === captureTargetBagId)
          toast(`已投递至「${targetBag?.title || '选题袋'}」`)
        }
      }
    } finally {
      setCapturing(false)
    }
  }

  const toggleSelect = id => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      if (next.size === 0) {
        setDirectPromote(null)
        setBatchAssignOpen(false)
      }
      return next
    })
  }

  const clearSelection = () => {
    setSelectedIds(new Set())
    setDirectPromote(null)
    setBatchAssignOpen(false)
  }

  const selectedNoteObjects = React.useMemo(() => {
    if (!selectedIds.size) return []
    return (prep?.notes ?? []).filter(n => n && !n.bagId && selectedIds.has(n.id))
  }, [selectedIds, prep?.notes])

  const assignNoteToBag = async (noteId, bag) => {
    const res = await prepAct('prep/notes/update', { id: noteId, bagId: bag.id })
    if (res?.note) toast(`已归入「${bag.title}」`)
  }

  const handleBatchAssign = async bag => {
    const ids = [...selectedIds]
    if (!ids.length) return
    const res = await prepAct('prep/notes/batch', {
      action: 'assign',
      noteIds: ids,
      bagId: bag.id,
      onlyFree: true,
    })
    if (res) {
      toast(`已将 ${res.movedIds?.length ?? ids.length} 条纸条归入「${bag.title}」`)
      clearSelection()
    }
  }

  const handleBatchDelete = async () => {
    const ids = [...selectedIds]
    if (!ids.length) return
    const res = await prepAct('prep/notes/delete', { ids })
    if (res) {
      toast(`已删除 ${res.deletedIds?.length ?? ids.length} 条纸条`)
      clearSelection()
    }
  }

  const openDirectPromoteConfirm = () => {
    setBatchAssignOpen(false)
    setDirectPromote(prev => prev
      ? null
      : { title: deriveNoteTitle(selectedNoteObjects), busyMode: '' })
  }

  const runDirectPromote = async mode => {
    if (!directPromote || directPromote.busyMode) return
    const ids = [...selectedIds]
    if (!ids.length) return
    setDirectPromote(prev => (prev ? { ...prev, busyMode: mode } : prev))
    try {
      const res = await submitPromotion({
        noteIds: ids,
        title: directPromote.title.trim() || deriveNoteTitle(selectedNoteObjects) || '未命名选题',
        mode,
      })
      if (res?.articleId) {
        clearSelection()
        if (!res.warnings?.length) toast(mode === 'ai' ? '已合袋并放上稿面，正在带料起草' : '已合袋并开空白稿面')
      } else {
        setDirectPromote(prev => (prev ? { ...prev, busyMode: '' } : prev))
      }
    } catch {
      setDirectPromote(prev => (prev ? { ...prev, busyMode: '' } : prev))
    }
  }

  const targetBag = captureTargetBagId
    ? unfilteredActiveBags.find(b => b.id === captureTargetBagId) ?? null
    : null

  const historyCount = summary.promotedBags.length + summary.archivedBags.length
  const showHistory = historyOpen || (summary.hasQuery && historyCount > 0 && summary.activeBags.length === 0)
  const batchBar = usePresence(selectedIds.size > 0)

  if (!prep) {
    return (
      <main className="ws-page ws-prep">
        <div className="ws-center"><span className="ws-shimmer">正在打开备稿桌…</span></div>
      </main>
    )
  }

  const now = Date.now()
  const overview = prepOverview(fullSummary, now)
  const historyLabel = [
    summary.promotedBags.length ? `已成稿 ${summary.promotedBags.length}` : '',
    summary.archivedBags.length ? `已归档 ${summary.archivedBags.length}` : '',
  ].filter(Boolean).join(' · ')

  return (
    <main className="ws-page ws-prep">
      <div className="ws-prep-shell">
        <header className="ws-prep-bar">
          <span className="ws-prep-wordmark">备稿</span>
          <div className="ws-prep-tools">
            <label className="ws-prep-search">
              <PrepIcon name="search" size={14} />
              <input
                ref={searchInputRef}
                type="search"
                aria-label="搜索选题、甲方、纸条"
                placeholder="搜索"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="ws-prep-btn is-primary"
              onClick={() => setCreateBagModal({ initialTitle: '', noteIds: null })}
            >
              <PrepIcon name="plus" size={14} />新建选题
            </button>
          </div>
        </header>

        {prep.error ? (
          <p className="ws-prep-notice is-bad" role="alert">
            <span>读取备稿数据失败：{prep.error}</span>
            <button type="button" className="ws-prep-text-btn" onClick={() => void loadPrep()}>重试</button>
          </p>
        ) : null}

        {retryPromotion ? (
          <p className="ws-prep-notice" role="status">
            <span>上一次建稿结果尚未确认。</span>
            <button
              type="button"
              className="ws-prep-text-btn"
              disabled={retryBusy}
              onClick={() => void submitPromotion()}
            >{retryBusy ? '正在确认…' : '重试建稿'}</button>
            <button
              type="button"
              className="ws-prep-text-btn"
              disabled={retryBusy}
              onClick={() => savePendingPromotion(null)}
            >关闭提示</button>
          </p>
        ) : null}

        <section className="ws-prep-summary" aria-label="今日概况">
          <span className="ws-prep-dateline">{prepDateline(now)}</span>
          <h1 className="ws-prep-headline">
            {overview.first}
            {overview.second ? <><br /><span>{overview.second}</span></> : null}
          </h1>
        </section>

        <div className="ws-prep-body">
        <div className="ws-prep-capture-area">
        <section
          className={`ws-prep-capture${captureDragOver ? ' is-drag-over' : ''}`}
          aria-label="随手速记"
          onDragOver={e => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setCaptureDragOver(true)
          }}
          onDragLeave={e => {
            if (!e.currentTarget.contains(e.relatedTarget)) setCaptureDragOver(false)
          }}
          onDrop={e => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setCaptureDragOver(false)
            const file = extractImageFromTransfer(e.dataTransfer)
            if (file) pickCaptureImage(file)
          }}
        >
          <div className="ws-prep-capture-main">
            <textarea
              ref={captureInputRef}
              rows={2}
              value={captureText}
              maxLength={4000}
              disabled={capturing}
              aria-label="记一条灵感或贴链接截图"
              placeholder={targetBag
                ? `直接记入「${targetBag.title}」…（Enter 投递，Shift+Enter 换行，支持粘贴/拖入截图）`
                : '随手记一句灵感、贴链接，或 ⌘V 粘贴/拖入截图…（Enter 记下，Shift+Enter 换行，按 N 快速聚焦）'}
              onChange={e => setCaptureText(e.target.value)}
              onPaste={e => {
                const file = extractImageFromTransfer(e.clipboardData)
                if (file) {
                  e.preventDefault()
                  pickCaptureImage(file)
                }
              }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void submitCapture()
                }
              }}
            />
            <div className="ws-prep-capture-actions">
              <button
                type="button"
                className="ws-icon-btn"
                title="附一张截图（PNG / JPEG / GIF / WebP，10 MB 以内）"
                aria-label="附截图"
                disabled={capturing}
                onClick={() => captureFileRef.current?.click()}
              >
                <PrepIcon name="image" size={16} />
              </button>
              <input
                ref={captureFileRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
                hidden
                onChange={e => {
                  const file = e.target.files?.[0]
                  if (file) pickCaptureImage(file)
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                className="ws-btn is-primary ws-prep-submit-btn"
                disabled={capturing || (!captureText.trim() && !captureFile)}
                onClick={() => void submitCapture()}
              >
                <PrepIcon name="send" size={14} />
                {capturing ? '记录中…' : targetBag ? '投递' : '记下'}
              </button>
            </div>
          </div>

          {captureFile && capturePreviewUrl ? (
            <div className="ws-prep-pending-img">
              <img src={capturePreviewUrl} alt="待上传截图预览" />
              <span>{captureFile.name || '剪贴板截图'}</span>
              <button type="button" className="ws-icon-btn" aria-label="移除截图" onClick={() => setCaptureFile(null)}>
                <PrepIcon name="close" size={13} />
              </button>
            </div>
          ) : null}

          <div className="ws-prep-capsules" role="radiogroup" aria-label="投递目标">
            <span className="ws-prep-capsules-label">投递至</span>
            <button
              type="button"
              role="radio"
              aria-checked={captureTargetBagId === null}
              className={`ws-prep-capsule${captureTargetBagId === null ? ' is-on' : ''}`}
              onClick={() => setCaptureTargetBagId(null)}
            >
              自由纸条
            </button>
            {summary.capsules.map(bag => (
              <button
                key={bag.id}
                type="button"
                role="radio"
                aria-checked={captureTargetBagId === bag.id}
                className={`ws-prep-capsule${captureTargetBagId === bag.id ? ' is-on' : ''}${bag.type === 'sponsored' ? ' is-sponsored' : ''}`}
                title={bag.title}
                onClick={() => setCaptureTargetBagId(bag.id)}
              >
                {bag.type === 'sponsored' ? <i className="ws-prep-capsule-dot" aria-hidden="true" /> : null}
                <span>{bag.title}</span>
              </button>
            ))}
            <span className="ws-grow" />
            <span className="ws-prep-shortcut-hint ws-muted ws-small">全站随手记 {quickShortcutLabel()}</span>
          </div>
        </section>
        </div>

        <section className="ws-prep-bags" aria-label="在攒的料">
          <div className="ws-prep-head">
            <h2>在攒的料 <span>{summary.activeBags.length}</span></h2>
            <span className="ws-prep-head-hint">{draggingNoteId ? '拖到某一袋上松手' : '按交稿日'}</span>
          </div>

          {summary.activeBags.length > 0 ? (
            <ul className="ws-prep-bag-list">
              {summary.activeBags.map(bag => {
                const isSponsored = bag.type === 'sponsored'
                const due = bagDue(bag.targetDate, now)
                const snippet = bagSnippet(bag)
                const isDropTarget = dropBagId === bag.id
                const partner = String(bag.brief?.partner ?? '').trim()
                const mustCount = bag.brief?.mustInclude?.length ?? 0
                const tabooCount = bag.brief?.taboo?.length ?? 0
                const limits = isSponsored
                  ? [mustCount ? `必带 ${mustCount} 项` : '', tabooCount ? `红线 ${tabooCount} 项` : ''].filter(Boolean).join(' · ')
                  : ''
                return (
                  <li key={bag.id}>
                    <button
                      type="button"
                      className={`ws-prep-bag${isDropTarget ? ' is-drop' : ''}`}
                      onClick={() => setState({ activeBagId: bag.id })}
                      onDragOver={e => {
                        if (!draggingNoteId && !e.dataTransfer.types.includes('application/x-ws-prep-note')) return
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        if (dropBagId !== bag.id) setDropBagId(bag.id)
                      }}
                      onDragLeave={e => {
                        if (!e.currentTarget.contains(e.relatedTarget) && dropBagId === bag.id) {
                          setDropBagId(null)
                        }
                      }}
                      onDrop={e => {
                        if (!draggingNoteId && !e.dataTransfer.types.includes('application/x-ws-prep-note')) return
                        e.preventDefault()
                        const noteId = e.dataTransfer.getData('application/x-ws-prep-note') || draggingNoteId
                        setDropBagId(null)
                        setDraggingNoteId(null)
                        if (noteId) void assignNoteToBag(noteId, bag)
                      }}
                    >
                      <span className={`ws-prep-bag-due is-${due.tone}`}>
                        <span className="ws-prep-bag-due-main">
                          {due.tone === 'bad' ? <i className="ws-prep-dot" aria-hidden="true" /> : null}
                          {due.primary}
                        </span>
                        {due.date ? <span className="ws-prep-bag-due-date">{due.date}</span> : null}
                      </span>
                      <span className="ws-prep-bag-main">
                        <span className="ws-prep-bag-kind">
                          {isSponsored ? (partner ? `商单 · ${partner}` : '商单') : '选题'}
                          {due.date ? <span className="ws-prep-bag-kind-date"> · {due.date}</span> : null}
                        </span>
                        <span className="ws-prep-bag-name">{bag.title}</span>
                        <span className={`ws-prep-bag-line${snippet.bad ? ' is-bad' : ''}`}>{snippet.text}</span>
                        {limits ? <span className="ws-prep-bag-limits">{limits}</span> : null}
                      </span>
                      <span className="ws-prep-bag-count">{isDropTarget ? '松手放进这袋' : `${bag.noteCount} 条`}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="ws-prep-empty">
              {summary.hasQuery
                ? '没有匹配的袋子。'
                : '还没有在攒的料。点「新建选题」，或在右边选几张纸条合成一袋。'}
            </p>
          )}

          {historyCount > 0 ? (
            <button
              type="button"
              className="ws-prep-past-toggle"
              aria-expanded={showHistory}
              onClick={() => setHistoryOpen(v => !v)}
            >
              {historyLabel}
              <PrepIcon name="down" size={12} />
            </button>
          ) : null}

          {showHistory && historyCount > 0 ? (
            <div className="ws-prep-past ws-view-enter">
              {summary.promotedBags.length > 0 ? (
                <div className="ws-prep-past-group">
                  <h3>已成稿</h3>
                  <ul className="ws-prep-past-list">
                    {summary.promotedBags.map(bag => (
                      <li key={bag.id} className="ws-prep-past-row">
                        <button type="button" className="ws-prep-past-open" onClick={() => setState({ activeBagId: bag.id })}>
                          <b>{bag.title}</b>
                          <small className={bag.linkedArticleStatus === 'deleted' ? 'is-bad' : ''}>
                            {bag.linkedArticleStatus === 'archived' ? '稿件已归档' : bag.linkedArticleStatus === 'deleted' ? '原稿已删除' : '已成稿'}
                          </small>
                          <small>{bag.noteCount} 条料</small>
                        </button>
                        {bag.linkedArticleStatus === 'active' ? (
                          <button
                            type="button"
                            className="ws-prep-past-act"
                            disabled={Boolean(pending)}
                            onClick={() => void openArticleInPaper(bag.articleId)}
                          >打开稿面</button>
                        ) : bag.linkedArticleStatus === 'archived' ? (
                          <button
                            type="button"
                            className="ws-prep-past-act"
                            disabled={Boolean(pending)}
                            onClick={() => void openArticleInPaper(bag.articleId, { restore: true })}
                          >恢复并打开</button>
                        ) : (
                          <button
                            type="button"
                            className="ws-prep-past-act"
                            onClick={() => setState({ activeBagId: bag.id })}
                          >查看处理</button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {summary.archivedBags.length > 0 ? (
                <div className="ws-prep-past-group">
                  <h3>已归档</h3>
                  <ul className="ws-prep-past-list">
                    {summary.archivedBags.map(bag => (
                      <li key={bag.id} className="ws-prep-past-row">
                        <button type="button" className="ws-prep-past-open" onClick={() => setState({ activeBagId: bag.id })}>
                          <b>{bag.title}</b>
                          <small>{bag.noteCount} 条料</small>
                        </button>
                        <button
                          type="button"
                          className="ws-prep-past-act"
                          disabled={Boolean(pending)}
                          onClick={async () => {
                            const res = await prepAct('prep/bags/update', { id: bag.id, archived: false })
                            if (res?.bag) toast('已恢复选题袋')
                          }}
                        >恢复</button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        <div className="ws-prep-notes-area">
        {/* 自由纸条 */}
        <section className="ws-prep-section ws-prep-notes-section" aria-label="自由纸条">
          <div className="ws-prep-notes-head">
            <div className="ws-prep-sec-title">
              <h2>自由纸条</h2>
              <span className="ws-prep-sec-count">{summary.counts.freeNotes}</span>
              <SlidingTabs activeKey={noteFilter} mode="underline" underlineOffset={6} thumbClassName="ws-dh-tab-ink" className="ws-prep-filter-tabs" role="tablist" aria-label="纸条筛选">
                {NOTE_FILTER_TABS.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={noteFilter === id}
                    className={`ws-prep-filter-tab${noteFilter === id ? ' is-on' : ''}`}
                    onClick={() => setNoteFilter(id)}
                  >
                    {label}
                  </button>
                ))}
              </SlidingTabs>
            </div>
            <div className="ws-prep-notes-tools">
              {summary.counts.freeNotes >= 5 ? (
                <button
                  type="button"
                  className="ws-btn ws-prep-ai-btn ws-prep-mini-btn"
                  disabled={!hasModel}
                  title={hasModel
                    ? '从当前自由纸条中按需提炼 1～3 组可写选题角度'
                    : getHostKind() === 'antigravity'
                      ? '当前为 Antigravity 对话协作模式，如需面板内 AI 提炼请在右上角「Antigravity 对话」中配置自有 API Key'
                      : '未配置可用模型，请先在 DeepSeek Harness 配置模型'}
                  onClick={() => setClusterOpen(true)}
                >
                  <PrepIcon name="spark" size={13} />理出可写角度
                </button>
              ) : null}
              {selectedIds.size > 0 ? (
                <button type="button" className="ws-link" onClick={clearSelection}>取消已选（{selectedIds.size}）</button>
              ) : null}
            </div>
          </div>

          {summary.freshFreeNotes.length === 0 && summary.settledFreeNotes.length === 0 ? (
            <div className="ws-prep-empty-box">
              <p className="ws-muted">
                {summary.hasQuery || noteFilter !== 'all'
                  ? '没有符合条件的自由纸条。'
                  : '这里放还没归属的零散火苗——想到一句话、刷到一个链接或随手截张图，在顶部敲回车就能落纸。'}
              </p>
            </div>
          ) : (
            <>
              {summary.freshFreeNotes.length > 0 ? (
                <div className="ws-prep-notes-grid">
                  {summary.freshFreeNotes.map(note => (
                    <FreeNoteCard
                      key={note.id}
                      note={note}
                      settled={false}
                      selected={selectedIds.has(note.id)}
                      selectionMode={selectedIds.size > 0}
                      activeBags={unfilteredActiveBags}
                      onToggleSelect={toggleSelect}
                      onDragStartNote={setDraggingNoteId}
                      onDragEndNote={() => { setDraggingNoteId(null); setDropBagId(null) }}
                      onAssignToBag={assignNoteToBag}
                      onCreateBagFromNote={n => setCreateBagModal({ initialTitle: deriveNoteTitle([n]), noteIds: [n.id] })}
                      onPreviewImage={setLightbox}
                    />
                  ))}
                </div>
              ) : null}

              {summary.settledFreeNotes.length > 0 ? (
                <div className="ws-prep-settled-block">
                  {summary.collapseSettled ? (
                    <button
                      type="button"
                      className="ws-prep-settled-toggle"
                      aria-expanded={settledExpanded}
                      onClick={() => setSettledExpanded(v => !v)}
                    >
                      <span>更早的纸条（{summary.settledFreeNotes.length}）</span>
                      <small className="ws-muted">超过 30 天自然沉淀</small>
                      <PrepIcon name="down" size={13} />
                    </button>
                  ) : (
                    <div className="ws-prep-settled-divider">
                      <span>更早的纸条（{summary.settledFreeNotes.length}）</span>
                    </div>
                  )}

                  {(!summary.collapseSettled || settledExpanded) ? (
                    <div className="ws-prep-notes-grid is-settled-grid">
                      {summary.settledFreeNotes.map(note => (
                        <FreeNoteCard
                          key={note.id}
                          note={note}
                          settled
                          selected={selectedIds.has(note.id)}
                          selectionMode={selectedIds.size > 0}
                          activeBags={unfilteredActiveBags}
                          onToggleSelect={toggleSelect}
                          onDragStartNote={setDraggingNoteId}
                          onDragEndNote={() => { setDraggingNoteId(null); setDropBagId(null) }}
                          onAssignToBag={assignNoteToBag}
                          onCreateBagFromNote={n => setCreateBagModal({ initialTitle: deriveNoteTitle([n]), noteIds: [n.id] })}
                          onPreviewImage={setLightbox}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </section>
        </div>
        </div>
      </div>

      {/* 多选浮动操作条 + 1 步确认条 */}
      {batchBar.mounted ? (
        <div className={`ws-prep-batch-dock${batchBar.closing ? ' is-closing' : ''}`}>
          {directPromote ? (
            <div className="ws-prep-promote-confirm" role="region" aria-label="直接放上稿面确认">
              <div className="ws-prep-promote-confirm-top">
                <label className="ws-prep-promote-title-field">
                  <span>选题方向</span>
                  <input
                    value={directPromote.title}
                    maxLength={120}
                    autoFocus
                    disabled={Boolean(directPromote.busyMode)}
                    placeholder="填一句方向…"
                    onChange={e => setDirectPromote(prev => (prev ? { ...prev, title: e.target.value } : prev))}
                  />
                </label>
                <button
                  type="button"
                  className="ws-icon-btn"
                  aria-label="收起确认条"
                  disabled={Boolean(directPromote.busyMode)}
                  onClick={() => setDirectPromote(null)}
                >
                  <PrepIcon name="close" size={14} />
                </button>
              </div>
              <div className="ws-prep-promote-confirm-actions">
                <span className="ws-muted ws-small">将自动合袋收拢已选 {selectedIds.size} 条纸条并挂接至稿面</span>
                <div className="ws-prep-promote-confirm-btns">
                  <button
                    type="button"
                    className="ws-btn ws-prep-mini-btn"
                    disabled={Boolean(directPromote.busyMode)}
                    onClick={() => void runDirectPromote('blank')}
                  >
                    {directPromote.busyMode === 'blank' ? '正在创建…' : '空白稿面（挂原纸条）'}
                  </button>
                  <button
                    type="button"
                    className="ws-btn is-primary ws-prep-mini-btn"
                    disabled={!hasModel || Boolean(directPromote.busyMode)}
                    title={hasModel ? '由 AI 带这几条纸条起草初稿' : '未配置可用模型，请改用「空白稿面」'}
                    onClick={() => void runDirectPromote('ai')}
                  >
                    <PrepIcon name="spark" size={13} />
                    {directPromote.busyMode === 'ai' ? '正在起草…' : 'AI 带料起草'}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {batchAssignOpen ? (
            <div className="ws-prep-batch-assign-pop" role="menu" aria-label="选择目标袋子">
              <div className="ws-prep-batch-assign-head">
                <span>归入哪个选题袋？</span>
                <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={() => setBatchAssignOpen(false)}>
                  <PrepIcon name="close" size={13} />
                </button>
              </div>
              {unfilteredActiveBags.length > 0 ? (
                <div className="ws-prep-batch-assign-list">
                  {unfilteredActiveBags.map(bag => (
                    <button key={bag.id} type="button" onClick={() => void handleBatchAssign(bag)}>
                      {bag.type === 'sponsored' ? <span className="ws-prep-mini-dot" /> : null}
                      <span>{bag.title}</span>
                      <small>{bag.noteCount} 条</small>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="ws-muted ws-small">还没有活跃选题袋，可以直接点「合成新选题袋」。</p>
              )}
            </div>
          ) : null}

          <div className="ws-prep-batch-bar" role="toolbar" aria-label="批量操作">
            <span className="ws-prep-batch-count">已选 <b>{selectedIds.size}</b> 条</span>
            <button
              type="button"
              className="ws-prep-batch-btn"
              onClick={() => {
                setDirectPromote(null)
                setBatchAssignOpen(false)
                setCreateBagModal({
                  initialTitle: deriveNoteTitle(selectedNoteObjects),
                  noteIds: [...selectedIds],
                })
              }}
            >
              合成新选题袋
            </button>
            <button
              type="button"
              className={`ws-prep-batch-btn${batchAssignOpen ? ' is-on' : ''}`}
              onClick={() => {
                setDirectPromote(null)
                setBatchAssignOpen(v => !v)
              }}
            >
              归入已有袋子
            </button>
            <button
              type="button"
              className={`ws-prep-batch-btn is-accent${directPromote ? ' is-on' : ''}`}
              onClick={openDirectPromoteConfirm}
            >
              直接放上稿面写
            </button>
            <button
              type="button"
              className="ws-prep-batch-btn is-danger"
              disabled={Boolean(pending)}
              onClick={() => void handleBatchDelete()}
            >
              删除
            </button>
            <button
              type="button"
              className="ws-prep-batch-close"
              aria-label="取消选择"
              onClick={clearSelection}
            >
              <PrepIcon name="close" size={14} />
            </button>
          </div>
        </div>
      ) : null}

      {/* 右侧滑出剪报袋抽屉 */}
      <BagDrawer
        bag={activeBag}
        hasModel={hasModel}
        onClose={() => setState({ activeBagId: null })}
        onPreviewImage={setLightbox}
      />

      {/* 新建选题袋弹窗 */}
      {createBagModal ? (
        <CreateBagDialog
          initialTitle={createBagModal.initialTitle}
          noteIds={createBagModal.noteIds}
          onCreated={bag => {
            if (createBagModal.noteIds) clearSelection()
            setState({ activeBagId: bag.id })
          }}
          onClose={() => setCreateBagModal(null)}
        />
      ) : null}

      {/* AI 聚拢选题建议弹窗 */}
      {clusterOpen ? (
        <ClusterNotesDialog
          notes={prep.notes}
          onCreated={bagId => {
            if (bagId) setState({ activeBagId: bagId })
          }}
          onClose={() => setClusterOpen(false)}
        />
      ) : null}

      {/* 截图放大灯箱 */}
      {lightbox ? (
        <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      ) : null}
    </main>
  )
}
