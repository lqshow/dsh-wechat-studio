// client/library.jsx
// 图库：暗房印样（contact sheet）布局，按文章分组、等高成行、版本叠放；支持生图、上传、绑定与灯箱预览。
import React from 'react'
import { ImageCanvas } from './image-canvas.jsx'
import { BindDialog } from './library-bind.jsx'
import { GenerateDrawer } from './library-generate.jsx'
import { buildLibrarySections, cardKind, groupByChain, KIND_LABELS, LIBRARY_FILTERS } from './library-model.js'
import { openArticleInPaper } from './prep-shared.jsx'
import { apiUrl } from './runtime.js'
import { confirmAction, copyText, libraryPost, loadInlineStyles, loadLibrary, loadSettings, setState, toast, uploadLibraryImage, useStudio } from './state.js'
import { acceptsReferenceImage } from '../src/cover-options.js'

const ZH_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
const ZH_DAYS = ['日', '一', '二', '三', '四', '五', '六']
const JOB_ASPECT_AR = { cover: 2.35, inline: 1.777, square: 1, portrait: 0.75 }

function zhNumber(n) {
  const value = Math.max(0, Math.floor(Number(n) || 0))
  if (value < 10) return ZH_DIGITS[value]
  if (value < 20) return value === 10 ? '十' : `十${ZH_DIGITS[value % 10]}`
  if (value < 100) return `${ZH_DIGITS[Math.floor(value / 10)]}十${value % 10 ? ZH_DIGITS[value % 10] : ''}`
  if (value < 1000) {
    const h = Math.floor(value / 100)
    const rest = value % 100
    if (!rest) return `${ZH_DIGITS[h]}百`
    if (rest < 10) return `${ZH_DIGITS[h]}百零${ZH_DIGITS[rest]}`
    if (rest < 20) return `${ZH_DIGITS[h]}百一十${rest % 10 ? ZH_DIGITS[rest % 10] : ''}`
    return `${ZH_DIGITS[h]}百${zhNumber(rest)}`
  }
  return String(value)
}

function chineseDateLabel(date = new Date()) {
  const m = date.getMonth() + 1
  const d = date.getDate()
  const w = ZH_DAYS[date.getDay()]
  return `${zhNumber(m)}月${zhNumber(d)}日　星期${w}`
}

function shortDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(5, 10).replace('-', '/')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${mm}/${dd}`
}

function shortDateTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return shortDate(iso)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}/${dd} ${hh}:${mi}`
}

function initialAspect(card) {
  const lead = card.lead
  if (lead.width > 0 && lead.height > 0) {
    return Math.min(2.45, Math.max(0.65, lead.width / lead.height))
  }
  const kind = cardKind(card)
  if (kind === 'cover') return 2.35
  if (kind === 'inline') return 1.777
  if (kind === 'asset') return 1.2
  return 1.65
}

function cardTitle(card) {
  const lead = card.lead
  const kind = cardKind(card)
  if (lead.title) return lead.title
  if (lead.anchorText) return lead.anchorText
  if (lead.prompt) return lead.prompt.length > 26 ? `${lead.prompt.slice(0, 26)}…` : lead.prompt
  if (kind === 'cover') return card.articleTitle || '文章封面'
  if (kind === 'inline') return '正文插图'
  if (kind === 'body') return '正文图片'
  return '未命名素材'
}

function cardDescriptor(card, broken) {
  const lead = card.lead
  const kind = cardKind(card)
  const when = shortDate(lead.createdAt)
  if (broken) {
    return lead.url ? '图片无法加载 · 建议去稿面替换' : '本地路径无法解析 · 建议去稿面替换'
  }
  const parts = []
  if (lead.origin === 'refine') parts.push('精修版')
  else if (lead.origin === 'img2img') parts.push('图生图')
  else if (lead.origin === 'upload') parts.push('上传')
  else if (lead.origin === 'generate') parts.push('文生图')
  else if (kind === 'cover') parts.push(card.inUse ? '在用封面' : '历史候选')
  else if (kind === 'inline') parts.push(card.inUse ? '已插入正文' : '待插入正文')
  else if (kind === 'body') parts.push(/^https?:/.test(lead.url) ? '正文外链' : '本地正文图')
  if (lead.model) parts.push(lead.model)
  if (when) parts.push(when)
  return parts.join(' · ')
}

function usePoll(active, fn, ms) {
  React.useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(fn, ms)
    return () => clearInterval(timer)
  }, [active, ms])
}

export function LibraryView() {
  const library = useStudio(s => s.library)
  const error = useStudio(s => s.libraryError)
  const inlineStyles = useStudio(s => s.inlineStyles?.styles ?? [])
  const settings = useStudio(s => s.settings)
  const img2imgBlocked = settings ? !acceptsReferenceImage(settings.coverProvider, settings) : false
  const [kind, setKind] = React.useState('all')
  const [query, setQuery] = React.useState('')
  const [layout, setLayout] = React.useState('article')
  const [historyOpen, setHistoryOpen] = React.useState(() => new Set())
  const [showAllHistory, setShowAllHistory] = React.useState(false)
  const [freeOpen, setFreeOpen] = React.useState(true)
  const [brokenKeys, setBrokenKeys] = React.useState(() => new Set())
  const [onlyBroken, setOnlyBroken] = React.useState(false)
  const [lightbox, setLightbox] = React.useState(null)
  const [drawer, setDrawer] = React.useState(null)
  const [bindCard, setBindCard] = React.useState(null)
  const [canvasCard, setCanvasCard] = React.useState(null)
  const [dragOver, setDragOver] = React.useState(false)
  const searchRef = React.useRef(null)
  const uploadInputRef = React.useRef(null)

  React.useEffect(() => {
    loadLibrary()
    loadInlineStyles?.({ quiet: true })
    loadSettings()
  }, [])
  usePoll(Boolean(library?.jobs?.some(job => job.status === 'running')), () => loadLibrary({ quiet: true }), 1500)

  const modalOpen = Boolean(lightbox || drawer || bindCard || canvasCard)

  React.useEffect(() => {
    const onKeyDown = event => {
      if (modalOpen) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalOpen])

  const markBroken = React.useCallback(key => {
    setBrokenKeys(prev => {
      if (prev.has(key)) return prev
      const next = new Set(prev)
      next.add(key)
      return next
    })
  }, [])

  const uploadFiles = React.useCallback(async files => {
    const valid = [...(files ?? [])].filter(file => /^image\/(png|jpeg)$/.test(file.type))
    if (!valid.length) {
      if (files?.length) toast('只支持上传 PNG 或 JPEG 图片。', true)
      return
    }
    let count = 0
    for (const file of valid) {
      if (await uploadLibraryImage(file, { origin: 'upload' })) count += 1
    }
    if (count > 0) toast(count === 1 ? '已上传到散页' : `已上传 ${count} 张到散页`)
  }, [])

  const handleDeleteAsset = React.useCallback(async card => {
    const assetId = card.lead?.ref?.assetId
    if (!assetId) return
    const ok = await confirmAction('删除这张素材？已经绑定到文章的副本不受影响。', {
      title: '删除素材',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    const done = await libraryPost('library/delete', { assetId })
    if (done) {
      if (lightbox?.chainKey === card.chainKey) setLightbox(null)
      toast('已删除素材')
    }
  }, [lightbox])

  const stats = React.useMemo(() => {
    const items = library?.items ?? []
    const allCards = groupByChain(items)
    const cardCounts = { cover: 0, inline: 0, body: 0, asset: 0 }
    for (const card of allCards) cardCounts[cardKind(card)] += 1
    const inUseCovers = allCards.filter(card => cardKind(card) === 'cover' && card.inUse).length
    const hiddenCovers = allCards.filter(card => cardKind(card) === 'cover' && !card.inUse).length
    const refinedUnused = items.filter(item => item.kind === 'asset' && item.origin === 'refine' && !item.inUse).length
    const brokenCards = allCards.filter(card => Boolean(card.lead.broken) || brokenKeys.has(card.lead.key)).length
    const runningJobs = (library?.jobs ?? []).filter(job => job.status === 'running').length
    const catalogNos = new Map()
    allCards.forEach((card, index) => {
      catalogNos.set(card.chainKey, String(allCards.length - index).padStart(4, '0'))
    })
    return {
      totalCards: allCards.length,
      cardCounts,
      inUseCovers,
      hiddenCovers,
      refinedUnused,
      brokenCards,
      runningJobs,
      catalogNos,
    }
  }, [library, brokenKeys])

  const sections = React.useMemo(() => {
    const raw = buildLibrarySections(library?.items ?? [], {
      kind,
      query,
      layout,
      historyOpen,
      showAllHistory,
    })
    if (!onlyBroken) return raw
    return raw
      .map(section => ({
        ...section,
        cards: section.cards.filter(card => Boolean(card.lead.broken) || brokenKeys.has(card.lead.key)),
        hiddenCovers: 0,
        hiddenCards: [],
      }))
      .filter(section => section.cards.length > 0)
  }, [library, kind, query, layout, historyOpen, showAllHistory, onlyBroken, brokenKeys])

  const toggleHistory = id => setHistoryOpen(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  if (!library) {
    return (
      <div className="ws-center">
        {error ? <p className="ws-muted">图库加载失败：{error}</p> : <span className="ws-shimmer">正在整理图库…</span>}
      </div>
    )
  }

  const totalItems = library.items.length
  const articleCount = library.articles.length
  const filterCounts = {
    all: stats.totalCards,
    cover: stats.cardCounts.cover,
    inline: stats.cardCounts.inline,
    body: stats.cardCounts.body,
    asset: stats.cardCounts.asset,
  }
  const runningJobs = (library.jobs ?? []).filter(job => job.status === 'running')
  const failedJobs = (library.jobs ?? []).filter(job => job.status === 'failed' || (job.status === 'partial' && (job.errors?.length || job.bindErrors?.length)))
  const globalHistoryOpen = showAllHistory || kind === 'cover'
  const findRefItem = ref => {
    if (!ref) return null
    return library.items.find(item => {
      const r = item.ref
      if (!r || r.kind !== ref.kind) return false
      if (r.kind === 'asset') return r.assetId === ref.assetId
      if (r.kind === 'cover') return r.articleId === ref.articleId && r.imageId === ref.imageId
      if (r.kind === 'inline') return r.articleId === ref.articleId && r.diagramId === ref.diagramId
      if (r.kind === 'body') return r.articleId === ref.articleId && r.blockId === ref.blockId && r.index === ref.index
      return false
    }) ?? null
  }
  let articleOrdinal = 0

  return (
    <section
      className={`ws-lib${dragOver ? ' is-dragover' : ''}`}
      aria-label="图库"
      onDragOver={event => {
        if (event.dataTransfer?.types?.includes('Files')) {
          event.preventDefault()
          if (!dragOver) setDragOver(true)
        }
      }}
      onDragLeave={event => {
        if (event.currentTarget === event.target) setDragOver(false)
      }}
      onDrop={event => {
        event.preventDefault()
        setDragOver(false)
        if (event.dataTransfer?.files?.length) uploadFiles(event.dataTransfer.files)
      }}
      onPaste={event => {
        if (modalOpen) return
        const files = [...(event.clipboardData?.files ?? [])].filter(f => /^image\/(png|jpeg)$/.test(f.type))
        if (files.length) {
          event.preventDefault()
          uploadFiles(files)
        }
      }}
    >
      <div className="ws-lib-col">
        <header className="ws-lib-mast-row" data-window-drag="">
          <div className="ws-lib-mast">
            <h1>图库</h1>
            <span className="ws-lib-date">{chineseDateLabel()}</span>
          </div>
          <div className="ws-lib-tools">
            <label className="ws-lib-search">
              <span className="ws-sr">搜索图库</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <circle cx="11" cy="11" r="6" />
                <path d="M20 20l-4.5-4.5" />
              </svg>
              <input
                ref={searchRef}
                type="search"
                value={query}
                placeholder="搜标题或提示词"
                onChange={event => { setQuery(event.target.value); if (onlyBroken) setOnlyBroken(false) }}
              />
              {query
                ? <button type="button" className="ws-lib-search-clear" aria-label="清空搜索" onClick={() => setQuery('')}>×</button>
                : <kbd>⌘K</kbd>}
            </label>
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/png,image/jpeg"
              multiple
              hidden
              onChange={event => {
                uploadFiles(event.target.files)
                event.target.value = ''
              }}
            />
            <button type="button" className="ws-lib-btn is-line" onClick={() => uploadInputRef.current?.click()}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M12 16V5M7 10l5-5 5 5M5 19h14" />
              </svg>
              上传
            </button>
            <button type="button" className="ws-lib-btn is-dark" onClick={() => setDrawer({ reference: null })}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
              </svg>
              生图
            </button>
          </div>
        </header>

        <div className="ws-lib-rule" aria-hidden="true" />

        <div className="ws-lib-proof" role="status">
          <span className="ws-lib-proof-label">今日印样</span>
          <div className="ws-lib-proof-items">
            {stats.brokenCards > 0 ? (
              <span className="ws-lib-proof-item"><b>{stats.brokenCards}</b>张图片链接失效，等你换图</span>
            ) : null}
            {library.failedArticles > 0 ? (
              <span className="ws-lib-proof-item"><b>{library.failedArticles}</b>篇稿件读取失败，未列出</span>
            ) : null}
            {stats.refinedUnused > 0 ? (
              <span className="ws-lib-proof-item is-calm"><b>{stats.refinedUnused}</b>张精修版还没用到文章</span>
            ) : null}
            {stats.runningJobs > 0 ? (
              <span className="ws-lib-proof-item is-calm"><b>{stats.runningJobs}</b>张正在显影</span>
            ) : null}
            {!stats.brokenCards && !library.failedArticles && !stats.refinedUnused && !stats.runningJobs ? (
              <span className="ws-lib-proof-item is-calm">
                <b>{stats.totalCards}</b>{totalItems ? '张印样齐备，链接全部正常' : '张印样，写稿配图或上传后会自动收齐'}
              </span>
            ) : null}
          </div>
          {stats.brokenCards > 0 ? (
            <button
              type="button"
              className="ws-lib-ulink ws-lib-proof-all"
              onClick={() => setOnlyBroken(prev => !prev)}
            >
              {onlyBroken ? '显示全部印样' : `逐张查看 ${stats.brokenCards} 项`}
            </button>
          ) : null}
        </div>

        {failedJobs.length > 0 ? (
          <div className="ws-lib-failed-jobs" role="alert">
            {failedJobs.map(job => {
              const bindOnly = Boolean(job.bindErrors?.length) && !job.errors?.length
              return (
                <div key={job.id} className="ws-lib-failed-row">
                  <span>{bindOnly ? `生图已入库，但绑定失败：${job.bindErrors[0]}` : `生图未完成：${job.errors?.[0] || job.bindErrors?.[0] || '请重试'}`}</span>
                  {!bindOnly ? (
                    <button
                      type="button"
                      className="ws-lib-ulink"
                      onClick={() => setDrawer({
                        reference: findRefItem(job.referenceRef),
                        initialPrompt: job.prompt || '',
                        initialAspect: job.aspect || 'inline',
                        initialCount: job.count || 1,
                        initialStyleId: job.styleId || '',
                        initialBindTo: job.bindTo || null,
                      })}
                    >
                      重试
                    </button>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : null}

        <section className="ws-lib-epigraph" aria-label="图库概览">
          <h2>
            {articleCount > 0
              ? <>{zhNumber(articleCount)}篇稿子里的每一张图，<span>都在这一页，原样按文章收好。</span></>
              : <>每一篇稿子的封面、插图与配图，<span>都会在这一页按文章原样收好。</span></>}
          </h2>
          <div className="ws-lib-ledger">
            <div><b>{stats.inUseCovers}</b><small>在用封面</small></div>
            <div><b>{library.counts.inline ?? 0}</b><small>正文插图</small></div>
            <div><b>{library.counts.body ?? 0}</b><small>正文图片</small></div>
            <div><b>{library.counts.asset ?? 0}</b><small>素材</small></div>
          </div>
        </section>

        <div className="ws-lib-tabs" role="tablist" aria-label="图片类型">
          <div className="ws-lib-tabs-left">
            {LIBRARY_FILTERS.map(filter => (
              <button
                key={filter.id}
                type="button"
                role="tab"
                aria-selected={kind === filter.id && !onlyBroken}
                className={`ws-lib-tab${kind === filter.id && !onlyBroken ? ' is-on' : ''}`}
                onClick={() => { setKind(filter.id); setOnlyBroken(false) }}
              >
                {filter.label}
                {filterCounts[filter.id] ? <sup>{filterCounts[filter.id]}</sup> : null}
              </button>
            ))}
          </div>
          <div className="ws-lib-tabs-right">
            <div className="ws-lib-lay" role="tablist" aria-label="排列方式">
              <button type="button" role="tab" aria-selected={layout === 'article'} className={layout === 'article' ? 'is-on' : ''} onClick={() => setLayout('article')}>按文章</button>
              <button type="button" role="tab" aria-selected={layout === 'flat'} className={layout === 'flat' ? 'is-on' : ''} onClick={() => setLayout('flat')}>平铺</button>
            </div>
            {stats.hiddenCovers > 0 ? (
              <button
                type="button"
                className="ws-lib-toggle"
                aria-pressed={showAllHistory}
                onClick={() => setShowAllHistory(prev => !prev)}
              >
                <i aria-hidden="true" />
                <span>显示历史候选 · {stats.hiddenCovers}</span>
              </button>
            ) : null}
          </div>
        </div>
        <div className="ws-lib-tabline" aria-hidden="true" />

        {!sections.length && !runningJobs.length ? (
          <div className="ws-lib-empty">
            <p className="ws-lib-empty-title">
              {onlyBroken
                ? '目前没有失效链接。'
                : totalItems
                  ? '没有符合条件的印样。'
                  : '这里会收齐你的封面、插图和正文图片，也可以直接拖入图片或点右上角生图。'}
            </p>
            {(query || kind !== 'all' || onlyBroken) ? (
              <button
                type="button"
                className="ws-lib-ulink"
                onClick={() => { setQuery(''); setKind('all'); setOnlyBroken(false) }}
              >
                重置筛选
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {runningJobs.length > 0 && !sections.some(s => s.id === 'assets') && layout === 'article' && (kind === 'all' || kind === 'asset') ? (
              <section className="ws-lib-group is-loose" aria-label="散页">
                <header className="ws-lib-ghead">
                  <span className="ws-lib-idx">00</span>
                  <h3>散页</h3>
                  <div className="ws-lib-gmeta"><span>{runningJobs.length} 张正在显影</span></div>
                </header>
                <div className="ws-lib-sheet">
                  {runningJobs.map(job => <DevelopingCard key={job.id} job={job} />)}
                </div>
              </section>
            ) : null}

            {sections.map(section => {
              const isLoose = section.id === 'assets'
              const isFlat = section.id === 'flat'
              if (!isLoose && !isFlat) articleOrdinal += 1
              const ordinal = isLoose ? '00' : String(articleOrdinal).padStart(2, '0')
              return (
                <LibrarySection
                  key={section.id}
                  section={section}
                  ordinal={ordinal}
                  isLoose={isLoose}
                  isFlat={isFlat}
                  runningJobs={isLoose ? runningJobs : []}
                  collapsed={isLoose && !freeOpen}
                  onToggleCollapsed={isLoose ? () => setFreeOpen(open => !open) : null}
                  onOnlyAssets={isLoose ? () => { setKind('asset'); setOnlyBroken(false) } : null}
                  globalHistoryOpen={globalHistoryOpen}
                  historyOpen={historyOpen.has(section.id)}
                  onToggleHistory={() => toggleHistory(section.id)}
                  catalogNos={stats.catalogNos}
                  brokenKeys={brokenKeys}
                  onMarkBroken={markBroken}
                  onPreview={setLightbox}
                  onRefine={setCanvasCard}
                  onImg2Img={lead => setDrawer({ reference: lead })}
                  img2imgBlocked={img2imgBlocked}
                  onBind={setBindCard}
                  onDelete={handleDeleteAsset}
                />
              )
            })}
          </>
        )}

        {stats.totalCards > 0 ? (
          <footer className="ws-lib-colophon" aria-hidden="true">
            — 全库共 {stats.totalCards} 张印样 —
          </footer>
        ) : null}
      </div>

      {lightbox ? (
        <LibraryLightbox
          card={lightbox}
          catalogNo={stats.catalogNos.get(lightbox.chainKey)}
          onClose={() => setLightbox(null)}
          onRefine={card => { setLightbox(null); setCanvasCard(card) }}
          onImg2Img={lead => { setLightbox(null); setDrawer({ reference: lead }) }}
          img2imgBlocked={img2imgBlocked}
          onBind={card => { setLightbox(null); setBindCard(card) }}
          onDelete={handleDeleteAsset}
        />
      ) : null}

      {drawer ? (
        <GenerateDrawer
          reference={drawer.reference ?? null}
          initialPrompt={drawer.initialPrompt ?? ''}
          initialAspect={drawer.initialAspect ?? null}
          initialCount={drawer.initialCount ?? 1}
          initialStyleId={drawer.initialStyleId ?? ''}
          initialBindTo={drawer.initialBindTo ?? null}
          styles={inlineStyles}
          img2imgBlocked={img2imgBlocked}
          onClose={() => setDrawer(null)}
        />
      ) : null}

      {bindCard ? (
        <BindDialog card={bindCard} onClose={() => setBindCard(null)} />
      ) : null}

      {canvasCard ? (
        <ImageCanvas card={canvasCard} onClose={() => setCanvasCard(null)} />
      ) : null}
    </section>
  )
}

function DevelopingCard({ job }) {
  const ar = JOB_ASPECT_AR[job.aspect] ?? 1.777
  return (
    <figure className="ws-lib-card is-dev" style={{ '--ar': ar }} aria-busy="true">
      <div className="ws-lib-mat">
        <div className="ws-lib-plate is-developing">
          <div className="ws-lib-dev-label">
            <b>显影中</b>
            <span>{job.done ?? 0} / {job.count ?? 1} 张</span>
          </div>
          <div className="ws-lib-dev-bar" />
        </div>
      </div>
      <figcaption className="ws-lib-cap">
        <span className="ws-lib-cap-k">素材</span>
        <span className="ws-lib-cap-no">№ —</span>
        <span className="ws-lib-cap-t">{job.prompt ? `“${job.prompt.slice(0, 22)}”` : '新图生成中'}</span>
        <span className="ws-lib-cap-d">{job.kind === 'img2img' ? '图生图' : '文生图'} · 生成后放进散页</span>
      </figcaption>
    </figure>
  )
}

function LibrarySection({
  section, ordinal, isLoose, isFlat, runningJobs,
  collapsed, onToggleCollapsed, onOnlyAssets,
  globalHistoryOpen, historyOpen, onToggleHistory,
  catalogNos, brokenKeys, onMarkBroken, onPreview,
  onRefine, onImg2Img, img2imgBlocked, onBind, onDelete,
}) {
  const isArticle = !isLoose && !isFlat
  const breakdown = React.useMemo(() => {
    if (!isArticle) return []
    const counts = { cover: 0, inline: 0, body: 0, asset: 0 }
    for (const card of section.cards) counts[cardKind(card)] += 1
    const parts = []
    if (counts.cover) parts.push(`封面 ${counts.cover}`)
    if (counts.inline) parts.push(`插图 ${counts.inline}`)
    if (counts.body) parts.push(`正文图 ${counts.body}`)
    if (counts.asset) parts.push(`素材 ${counts.asset}`)
    if (section.hiddenCovers) parts.push(`历史候选 ${section.hiddenCovers}`)
    return parts
  }, [isArticle, section.cards, section.hiddenCovers])

  const updatedText = isArticle && section.updatedAt ? `${shortDate(section.updatedAt)} 改过` : ''

  return (
    <section className={`ws-lib-group${isLoose ? ' is-loose' : ''}`} aria-label={section.title || '全部印样'}>
      {!isFlat ? (
        <header className="ws-lib-ghead">
          <span className="ws-lib-idx">{ordinal}</span>
          <h3>
            {isArticle ? (
              <button type="button" onClick={() => openArticleInPaper(section.id)}>{section.title}</button>
            ) : (
              <button type="button" aria-expanded={!collapsed} onClick={onToggleCollapsed}>{section.title}</button>
            )}
          </h3>
          <div className="ws-lib-gmeta">
            {isLoose ? (
              <>
                <span>还没用到文章的素材 · {section.cards.length} 张</span>
                {onOnlyAssets ? <button type="button" className="ws-lib-ulink" onClick={onOnlyAssets}>只看素材</button> : null}
              </>
            ) : (
              <>
                {updatedText ? <span>{updatedText}</span> : null}
                <button type="button" className="ws-lib-ulink" onClick={() => openArticleInPaper(section.id)}>去稿面</button>
              </>
            )}
          </div>
          {breakdown.length > 0 ? (
            <div className="ws-lib-gsub">
              {breakdown.map(text => <span key={text}>{text}</span>)}
            </div>
          ) : null}
        </header>
      ) : null}

      {collapsed ? null : (
        <div className="ws-lib-sheet">
          {runningJobs.map(job => <DevelopingCard key={job.id} job={job} />)}
          {section.cards.map(card => (
            <LibraryCard
              key={card.chainKey}
              card={card}
              catalogNo={catalogNos.get(card.chainKey) ?? '0000'}
              broken={Boolean(card.lead.broken) || brokenKeys.has(card.lead.key)}
              onMarkBroken={onMarkBroken}
              onPreview={onPreview}
              onRefine={onRefine}
              onImg2Img={onImg2Img}
              img2imgBlocked={img2imgBlocked}
              onBind={onBind}
              onDelete={onDelete}
              showArticleTitle={isFlat}
            />
          ))}
        </div>
      )}

      {isArticle && !collapsed && !globalHistoryOpen && (section.hiddenCovers > 0 || (historyOpen && section.cards.some(c => cardKind(c) === 'cover' && !c.inUse))) ? (
        <button
          type="button"
          className="ws-lib-fold"
          aria-pressed={historyOpen}
          onClick={onToggleHistory}
        >
          {section.hiddenCards?.length > 0 ? (
            <span className="ws-lib-fold-strip" aria-hidden="true">
              {section.hiddenCards.slice(0, 4).map(card => (
                <img key={card.chainKey} src={apiUrl(card.lead.url)} alt="" loading="lazy" decoding="async" />
              ))}
            </span>
          ) : null}
          <span>
            {section.hiddenCovers > 0
              ? `另有 ${section.hiddenCovers} 张历史封面候选　展开 ↓`
              : '收起历史封面候选 ↑'}
          </span>
        </button>
      ) : null}
    </section>
  )
}

const IMG2IMG_BLOCKED_TITLE = '当前自定义生图接口没开图生图，可以在设置里打开'

function LibraryCard({ card, catalogNo, broken, onMarkBroken, onPreview, onRefine, onImg2Img, img2imgBlocked, onBind, onDelete, showArticleTitle }) {
  const [ar, setAr] = React.useState(() => initialAspect(card))
  const kind = cardKind(card)
  const lead = card.lead
  const isAsset = lead.kind === 'asset'
  const isRemoteBody = kind === 'body' && /^https?:/.test(lead.url)
  const versionCount = card.versions.length
  const stackClass = versionCount >= 3 ? ' is-stack is-deep' : versionCount >= 2 ? ' is-stack' : ''

  const jump = async () => {
    if (!card.articleId) return
    const opened = await openArticleInPaper(card.articleId)
    if (opened && lead.anchorBlockId) setState({ paperJump: { articleId: card.articleId, blockId: lead.anchorBlockId } })
  }

  const handleLoad = event => {
    const img = event.currentTarget
    if (img.naturalWidth > 0 && img.naturalHeight > 0 && kind !== 'cover') {
      const next = Math.min(2.45, Math.max(0.65, img.naturalWidth / img.naturalHeight))
      if (Math.abs(next - ar) > 0.08) setAr(next)
    }
  }

  const title = cardTitle(card)
  const descriptor = showArticleTitle && card.articleTitle
    ? [card.articleTitle, cardDescriptor(card, broken)].filter(Boolean).join(' · ')
    : cardDescriptor(card, broken)

  return (
    <figure className={`ws-lib-card is-${kind}${stackClass}${broken ? ' is-broken' : ''}`} style={{ '--ar': ar }}>
      <div className="ws-lib-mat">
        {broken ? (
          <div className="ws-lib-plate is-broken" role="img" aria-label="图片链接失效">
            <div className="ws-lib-broken-in">
              <span className="ws-lib-broken-seal">链接失效</span>
              {lead.url ? <span className="ws-lib-broken-url">{lead.url}</span> : null}
              {card.articleId ? (
                <div className="ws-lib-broken-acts">
                  <button type="button" className="ws-lib-ulink" onClick={jump}>去稿面查看</button>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div
            className="ws-lib-plate"
            role="button"
            tabIndex={0}
            aria-label={`查看${KIND_LABELS[kind]}：${title}`}
            onClick={() => onPreview(card)}
            onKeyDown={event => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onPreview(card)
              }
            }}
          >
            <img
              src={apiUrl(lead.url)}
              alt={title}
              loading="lazy"
              decoding="async"
              onLoad={handleLoad}
              onError={() => onMarkBroken(lead.key)}
            />
            {card.inUse ? <span className="ws-lib-chip is-live" title="文章正在使用">在用</span> : null}
            {versionCount > 1 ? <span className="ws-lib-chip is-ver">v{versionCount}<em>/{versionCount}</em></span> : null}
            <div className="ws-lib-ops" onClick={event => event.stopPropagation()}>
              <button type="button" className="is-pri" onClick={() => onRefine(card)}>精修</button>
              {isAsset ? (
                <button type="button" onClick={() => onBind(card)}>绑定</button>
              ) : null}
              <button type="button" disabled={img2imgBlocked} title={img2imgBlocked ? IMG2IMG_BLOCKED_TITLE : undefined} onClick={() => onImg2Img(lead)}>图生图</button>
              {!isRemoteBody ? (
                <a className="ws-lib-op-link" href={apiUrl(`${lead.url}${lead.url.includes('?') ? '&' : '?'}download=1`)} download>下载</a>
              ) : null}
              {isAsset ? (
                <button type="button" onClick={() => onDelete(card)}>删除</button>
              ) : null}
            </div>
          </div>
        )}
      </div>

      <figcaption className="ws-lib-cap">
        <span className="ws-lib-cap-k">{KIND_LABELS[kind]}</span>
        <span className="ws-lib-cap-no">№ {catalogNo}</span>
        {card.articleId ? (
          <button type="button" className="ws-lib-cap-t" onClick={jump} title={title}>{title}</button>
        ) : (
          <span className="ws-lib-cap-t" title={title}>{title}</span>
        )}
        {descriptor ? <span className="ws-lib-cap-d" title={descriptor}>{descriptor}</span> : null}
      </figcaption>
    </figure>
  )
}

function LibraryLightbox({ card, catalogNo, onClose, onRefine, onImg2Img, img2imgBlocked, onBind, onDelete }) {
  const kind = cardKind(card)
  const lead = card.lead
  const isAsset = lead.kind === 'asset'
  const isRemoteBody = kind === 'body' && /^https?:/.test(lead.url)
  const title = cardTitle(card)
  const confirmOpen = Boolean(useStudio(s => s.confirmDialog))
  const dialogRef = React.useRef(null)

  React.useEffect(() => {
    const previous = document.activeElement
    dialogRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  React.useEffect(() => {
    const onKeyDown = event => {
      if (confirmOpen || event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (event.key === 'Tab') {
        const box = dialogRef.current
        if (!box) return
        const focusables = [...box.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([hidden]), [tabindex]:not([tabindex="-1"])')]
          .filter(el => el.offsetParent !== null)
        if (!focusables.length) {
          event.preventDefault()
          box.focus()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!box.contains(document.activeElement) || document.activeElement === box) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose, confirmOpen])

  const jump = async () => {
    if (!card.articleId) return
    onClose()
    const opened = await openArticleInPaper(card.articleId)
    if (opened && lead.anchorBlockId) setState({ paperJump: { articleId: card.articleId, blockId: lead.anchorBlockId } })
  }

  return (
    <div className="ws-lib-lightbox" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={dialogRef} tabIndex={-1} className="ws-lib-lb-inner" role="dialog" aria-modal="true" aria-label={title}>
        <header className="ws-lib-lb-head">
          <div className="ws-lib-lb-title">
            <span className="ws-lib-cap-k">{KIND_LABELS[kind]}</span>
            <b>{title}</b>
            {catalogNo ? <span className="ws-lib-cap-no">№ {catalogNo}</span> : null}
          </div>
          <div className="ws-lib-lb-actions">
            <button type="button" className="ws-lib-btn is-dark" onClick={() => onRefine(card)}>精修</button>
            {isAsset ? <button type="button" className="ws-lib-btn is-line" onClick={() => onBind(card)}>绑定</button> : null}
            <button type="button" className="ws-lib-btn is-line" disabled={img2imgBlocked} title={img2imgBlocked ? IMG2IMG_BLOCKED_TITLE : undefined} onClick={() => onImg2Img(lead)}>图生图</button>
            {card.articleId ? <button type="button" className="ws-lib-btn is-line" onClick={jump}>去稿面</button> : null}
            {!isRemoteBody ? (
              <a className="ws-lib-btn is-line" href={apiUrl(`${lead.url}${lead.url.includes('?') ? '&' : '?'}download=1`)} download>下载原图</a>
            ) : null}
            {lead.prompt ? (
              <button type="button" className="ws-lib-btn is-line" onClick={() => copyText(lead.prompt, '已复制提示词')}>复制提示词</button>
            ) : null}
            {isAsset ? <button type="button" className="ws-lib-btn is-line" onClick={() => onDelete(card)}>删除</button> : null}
            <button type="button" className="ws-lib-lb-close" aria-label="关闭预览" onClick={onClose}>×</button>
          </div>
        </header>
        <div className="ws-lib-lb-stage">
          <div className="ws-lib-lb-board">
            <img src={apiUrl(lead.url)} alt={title} />
          </div>
        </div>
        <footer className="ws-lib-lb-foot">
          <span>
            {card.articleTitle ? `所属稿件：${card.articleTitle}` : '未绑定到文章'}
            {lead.createdAt ? ` · ${shortDateTime(lead.createdAt)}` : ''}
            {lead.model ? ` · ${lead.model}` : ''}
          </span>
          {lead.prompt ? <p className="ws-lib-lb-prompt">{lead.prompt}</p> : null}
        </footer>
      </div>
    </div>
  )
}
