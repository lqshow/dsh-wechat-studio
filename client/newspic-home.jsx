import React from 'react'
import { WorkCanvasView } from './derive.jsx'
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
  previewIndex,
  shouldCollapseComposer,
  workResumeTarget,
} from './newspic-home-model.js'

const SAMPLE_PROMPT = '把「新手 3 步跑通 n8n 自动化」拆成 6 页公众号贴图，每页一个核心动作'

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
  const [draftRev, setDraftRev] = React.useState(1)
  const [saveState, setSaveState] = React.useState('idle') // idle | saving | saved | error
  const [saveError, setSaveError] = React.useState('')
  const [focused, setFocused] = React.useState(false)
  const [composing, setComposing] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const [scrollTop, setScrollTop] = React.useState(0)
  const [query, setQuery] = React.useState('')
  const [sourceFilter, setSourceFilter] = React.useState('all')
  const [statusFilter, setStatusFilter] = React.useState('all')
  const [sortBy, setSortBy] = React.useState('updatedAt')
  const [hoverCard, setHoverCard] = React.useState({})

  const textareaRef = React.useRef(null)
  const selectionRef = React.useRef({ start: 0, end: 0 })
  const saveChainRef = React.useRef(Promise.resolve())
  const localSeqRef = React.useRef(0)
  const draftIdRef = React.useRef(null)
  const draftRevRef = React.useRef(1)

  React.useEffect(() => {
    void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  }, [])

  // 仅当有运行中任务时轮询摘要，完成后自动停止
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
          setDraftRev(created.work.rev)
        } else {
          const saved = await saveNewspicWorkAction({
            workId: draftIdRef.current,
            expectedRev: draftRevRef.current,
            patch: {
              input: { prompt: nextPrompt, refs: nextRefs, style: nextStyle, pageCount: nextPageCount, aspectRatio: '3:4' },
            },
          })
          draftRevRef.current = saved.work.rev
          setDraftRev(saved.work.rev)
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
    setDraftRev(1)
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
      setDraftRev(detail.work.rev)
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
        {collapsed ? (
          <button type="button" className="ws-newspic-quickbar" onClick={expandComposer}>
            <span>{prompt.trim() ? prompt.trim().slice(0, 48) : '输入想法、粘贴截图或 @ 引用备稿与文章…'}</span>
            <span className="ws-muted">展开继续创作</span>
          </button>
        ) : (
          <section className="ws-newspic-composer" aria-label="贴图创作台">
            <textarea
              ref={textareaRef}
              className="ws-newspic-textarea"
              rows={4}
              value={prompt}
              placeholder="输入想法、粘贴截图，或用 @ 引用备稿、文章与图库…"
              onFocus={() => setFocused(true)}
              onBlur={event => {
                selectionRef.current = { start: event.currentTarget.selectionStart ?? 0, end: event.currentTarget.selectionEnd ?? 0 }
                setFocused(false)
              }}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onChange={event => {
                selectionRef.current = { start: event.target.selectionStart ?? 0, end: event.target.selectionEnd ?? 0 }
                setPrompt(event.target.value)
              }}
            />
            {!prompt.trim() && works.length === 0 ? (
              <button type="button" className="ws-newspic-sample" onClick={() => setPrompt(SAMPLE_PROMPT)}>
                试试示例：{SAMPLE_PROMPT}
              </button>
            ) : null}
            <div className="ws-newspic-controls">
              <div className="ws-newspic-meta">
                <label>
                  <span>风格</span>
                  <select value={style} onChange={e => setStyle(e.target.value)}>
                    <option value="auto">智能匹配</option>
                    <option value="ink">青绿山水</option>
                    <option value="magazine">独立杂志</option>
                  </select>
                </label>
                <label>
                  <span>页数</span>
                  <select value={pageCount} onChange={e => setPageCount(e.target.value)}>
                    <option value="auto">自动（5–8 页）</option>
                    <option value="6">6 页</option>
                    <option value="8">8 页</option>
                  </select>
                </label>
                <span className="ws-newspic-ratio">3:4 · 1080×1440</span>
                {saveState === 'saving' ? <span className="ws-muted">正在保存草稿…</span> : null}
                {saveState === 'saved' ? <span className="ws-muted">草稿已自动保存</span> : null}
                {saveState === 'error' ? (
                  <span className="ws-warn">
                    {saveError}
                    <button type="button" className="ws-btn is-ghost" onClick={() => void flushSave(prompt, refs, style, pageCount)}>重试</button>
                  </span>
                ) : null}
              </div>
              <div className="ws-newspic-actions">
                <span className="ws-muted ws-small">
                  {hasInput({ text: prompt, refs }) ? '草稿就绪，生成管线将在后续阶段接通' : '先输入一句话或添加素材'}
                </span>
              </div>
            </div>
          </section>
        )}
      </div>

      <section className="ws-newspic-gallery" aria-label="我的作品">
        <div className="ws-newspic-gallery-head">
          <h2>我的作品<span>{visibleWorks.length}</span></h2>
          <div className="ws-newspic-filters">
            <input
              type="search"
              placeholder="搜索作品或来源…"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            <select aria-label="来源筛选" value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}>
              <option value="all">全部来源</option>
              <option value="standalone">独立创作</option>
              <option value="article">来自稿面</option>
            </select>
            <select aria-label="状态筛选" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="all">未归档</option>
              <option value="draft">草稿</option>
              <option value="awaiting-review">待确认大纲</option>
              <option value="generating">生成中</option>
              <option value="editing">编辑中</option>
              <option value="archived">已归档</option>
            </select>
            <select aria-label="排序" value={sortBy} onChange={e => setSortBy(e.target.value)}>
              <option value="updatedAt">最近编辑</option>
              <option value="createdAt">创建时间</option>
            </select>
          </div>
        </div>

        {loading && visibleWorks.length === 0 ? (
          <p className="ws-muted">正在加载作品…</p>
        ) : visibleWorks.length === 0 ? (
          <p className="ws-muted">还没有贴图作品。直接在上方输入想法即可开始。</p>
        ) : (
          <div className="ws-newspic-grid">
            {visibleWorks.map(item => {
              const cardCount = item.cardCount || 0
              const activeIdx = hoverCard[item.id] ?? 0
              return (
                <article
                  key={item.id}
                  className="ws-newspic-card"
                  onMouseMove={event => {
                    if (cardCount <= 1) return
                    const rect = event.currentTarget.getBoundingClientRect()
                    const ratio = rect.width ? (event.clientX - rect.left) / rect.width : 0
                    const nextIdx = previewIndex(ratio, cardCount)
                    if (nextIdx !== null && nextIdx !== activeIdx) {
                      setHoverCard(prev => ({ ...prev, [item.id]: nextIdx }))
                    }
                  }}
                >
                  <button type="button" className="ws-newspic-card-cover" onClick={() => void handleOpenWork(item)}>
                    <span className="ws-newspic-card-badge">{cardCount ? `${activeIdx + 1} / ${cardCount} 页` : '草稿'}</span>
                    {item.jobStatus === 'running' ? (
                      <span className="ws-newspic-card-progress">已完成 {item.completedPages}/{item.totalPages || '?'} 页</span>
                    ) : null}
                  </button>
                  <div className="ws-newspic-card-body">
                    <h3>{item.title}</h3>
                    <p className="ws-muted ws-small">
                      {item.sourceTitle ? `来自《${item.sourceTitle}》` : '独立创作'} · {item.status}
                    </p>
                    <div className="ws-newspic-card-ops">
                      <button type="button" className="ws-btn is-ghost" onClick={() => void handleOpenWork(item)}>继续</button>
                      <button type="button" className="ws-btn is-ghost" onClick={() => void copyNewspicWorkAction({ workId: item.id })}>复制</button>
                      {item.archivedAt ? (
                        <button type="button" className="ws-btn is-ghost" onClick={() => void restoreNewspicWorkAction({ workId: item.id, expectedRev: item.rev })}>恢复</button>
                      ) : (
                        <button type="button" className="ws-btn is-ghost" onClick={() => void archiveNewspicWorkAction({ workId: item.id, expectedRev: item.rev })}>归档</button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
