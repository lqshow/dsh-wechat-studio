import React from 'react'
import { WorkCanvasView } from './derive.jsx'
import { NewspicComposer } from './newspic-composer.jsx'
import { NewspicGallery } from './newspic-gallery.jsx'
import {
  archiveNewspicWorkAction,
  copyNewspicWorkAction,
  createNewspicWorkAction,
  loadNewspicWorks,
  openNewspicWork,
  restoreNewspicWorkAction,
  saveNewspicWorkAction,
  setState,
  useStudio,
} from './state.js'
import {
  filterAndSortWorks,
  hasInput,
  hasRunningWorkJobs,
  mergeSaveResponse,
  shouldCollapseComposer,
  workResumeTarget,
} from './newspic-home-model.js'

export function NewspicHomeView({ data }) {
  const works = useStudio(s => s.newspicWorks)
  const loading = useStudio(s => s.newspicLoading)
  const activeWorkId = useStudio(s => s.activeWorkId)
  const activeWork = useStudio(s => s.activeWork)
  const activeWorkRuns = useStudio(s => s.activeWorkRuns)

  const [prompt, setPrompt] = React.useState('')
  const [refs, setRefs] = React.useState([])
  const [style, setStyle] = React.useState('auto')
  const [pageCount, setPageCount] = React.useState('auto')
  const [draftWorkId, setDraftWorkId] = React.useState(null)
  const [saveState, setSaveState] = React.useState('idle')
  const [saveError, setSaveError] = React.useState('')
  const [focused, setFocused] = React.useState(false)
  const [composing, setComposing] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const [scrollTop, setScrollTop] = React.useState(0)
  const [query, setQuery] = React.useState('')
  const [sourceFilter, setSourceFilter] = React.useState('all')
  const [statusFilter, setStatusFilter] = React.useState('all')
  const [sortBy, setSortBy] = React.useState('updatedAt')

  const textareaRef = React.useRef(null)
  const selectionRef = React.useRef({ start: 0, end: 0 })
  const saveChainRef = React.useRef(Promise.resolve())
  const localSeqRef = React.useRef(0)
  const draftIdRef = React.useRef(null)
  const draftRevRef = React.useRef(1)

  React.useEffect(() => {
    void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  }, [])

  React.useEffect(() => {
    if (!hasRunningWorkJobs(works)) return undefined
    const timer = setInterval(() => {
      void loadNewspicWorks({ includeArchived: true }).catch(() => {})
    }, 3000)
    return () => clearInterval(timer)
  }, [works])

  const flushSave = React.useCallback(async (nextPrompt, nextRefs, nextStyle, nextPageCount) => {
    if (!hasInput({ text: nextPrompt, refs: nextRefs })) return true
    const seq = ++localSeqRef.current
    setSaveState('saving')
    setSaveError('')
    const task = saveChainRef.current.then(async () => {
      try {
        if (!draftIdRef.current) {
          const created = await createNewspicWorkAction({
            title: nextPrompt.trim().slice(0, 32) || '未命名贴图',
            input: { prompt: nextPrompt, refs: nextRefs, style: nextStyle, pageCount: nextPageCount, aspectRatio: '3:4' },
          })
          draftIdRef.current = created.work.id
          draftRevRef.current = created.work.rev
          setDraftWorkId(created.work.id)
        } else {
          const saved = await saveNewspicWorkAction({
            workId: draftIdRef.current,
            expectedRev: draftRevRef.current,
            patch: {
              input: { prompt: nextPrompt, refs: nextRefs, style: nextStyle, pageCount: nextPageCount, aspectRatio: '3:4' },
            },
          })
          const merged = mergeSaveResponse({
            currentLocalSeq: localSeqRef.current,
            responseSeq: seq,
            currentRev: draftRevRef.current,
            responseRev: saved.work.rev,
          })
          draftRevRef.current = merged.nextRev
        }
        if (seq === localSeqRef.current) setSaveState('saved')
        return true
      } catch (err) {
        setSaveState('error')
        setSaveError(err?.message || '自动保存失败，请重试')
        return false
      }
    })
    saveChainRef.current = task.catch(() => {})
    return task
  }, [])

  React.useEffect(() => {
    if (!hasInput({ text: prompt, refs })) return undefined
    const timer = setTimeout(() => {
      void flushSave(prompt, refs, style, pageCount)
    }, 600)
    return () => clearTimeout(timer)
  }, [prompt, refs, style, pageCount, flushSave])

  const handleNewWork = async () => {
    if (hasInput({ text: prompt, refs })) {
      const ok = await flushSave(prompt, refs, style, pageCount)
      if (!ok) return
    }
    draftIdRef.current = null
    draftRevRef.current = 1
    setDraftWorkId(null)
    setPrompt('')
    setRefs([])
    setSaveState('idle')
    setSaveError('')
    textareaRef.current?.focus()
  }

  const handleOpenWork = async item => {
    const target = workResumeTarget(item)
    const detail = await openNewspicWork(item.id, { includeRuns: true })
    if (target === 'composer' && detail?.work) {
      draftIdRef.current = detail.work.id
      draftRevRef.current = detail.work.rev
      setDraftWorkId(detail.work.id)
      setPrompt(detail.work.input?.prompt ?? '')
      setRefs(detail.work.input?.refs ?? [])
      setState({ activeWorkId: null, activeWork: null, activeWorkRuns: [] })
      textareaRef.current?.focus()
    }
  }

  const expandComposer = () => {
    setScrollTop(0)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(selectionRef.current.start, selectionRef.current.end)
    })
  }

  if (activeWorkId && activeWork && workResumeTarget(activeWork) === 'canvas') {
    return (
      <WorkCanvasView
        work={activeWork}
        runs={activeWorkRuns}
        brand={data?.brand}
        onBack={() => {
          setState({ activeWorkId: null, activeWork: null, activeWorkRuns: [] })
          void loadNewspicWorks({ includeArchived: true }).catch(() => {})
        }}
      />
    )
  }

  const collapsed = shouldCollapseComposer({
    scrollTop,
    focused,
    dragging,
    composing,
    hasError: saveState === 'error',
  })
  const visibleWorks = filterAndSortWorks(works, { query, sourceKind: sourceFilter, status: statusFilter, sortBy })

  return (
    <div
      className="ws-newspic-home"
      onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
      onDragOver={event => { event.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); setDragging(false) }}
    >
      <header className="ws-newspic-head">
        <div>
          <h1>贴图</h1>
          <p className="ws-muted">用一句话、截图或备稿资料，直接做成一套公众号贴图。</p>
        </div>
        {draftWorkId ? (
          <button type="button" className="ws-btn" onClick={() => void handleNewWork()}>新建贴图</button>
        ) : null}
      </header>

      <div className={`ws-newspic-composer-slot${collapsed ? ' is-collapsed' : ''}`}>
        <NewspicComposer
          prompt={prompt}
          onPromptChange={setPrompt}
          refs={refs}
          style={style}
          onStyleChange={setStyle}
          pageCount={pageCount}
          onPageCountChange={setPageCount}
          collapsed={collapsed}
          onExpand={expandComposer}
          saveState={saveState}
          saveError={saveError}
          onRetrySave={() => void flushSave(prompt, refs, style, pageCount)}
          textareaRef={textareaRef}
          selectionRef={selectionRef}
          onFocusChange={setFocused}
          onComposingChange={setComposing}
          showSample={works.length === 0}
        />
      </div>

      <NewspicGallery
        works={visibleWorks}
        loading={loading}
        query={query}
        onQueryChange={setQuery}
        sourceFilter={sourceFilter}
        onSourceFilterChange={setSourceFilter}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        sortBy={sortBy}
        onSortByChange={setSortBy}
        onOpenWork={handleOpenWork}
        onCopyWork={item => copyNewspicWorkAction({ workId: item.id })}
        onArchiveWork={item => archiveNewspicWorkAction({ workId: item.id, expectedRev: item.rev })}
        onRestoreWork={item => restoreNewspicWorkAction({ workId: item.id, expectedRev: item.rev })}
      />
    </div>
  )
}
