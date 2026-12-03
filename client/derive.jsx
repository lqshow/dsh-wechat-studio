import { XHS_DESIGN_STYLE_OPTIONS } from '../src/xhs-style-kits.js'
import { balanceXhsArtboard } from './xhs-card-balance.js'
import { fitGrid } from './xhs-editor-model.js'
import React from 'react'
import { compressReferenceImageFile, extractClipboardImageFiles, loadBrowserImage } from './image-input.js'
import { apiUrl, resolveHtmlAssetUrls } from './runtime.js'
import { animateValues, SlidingTabs, useDirection, usePresence, usePresenceValue } from './motion.jsx'
import {
  DERIVE_LIMITS,
  XHS_CARD_KINDS,
  XHS_DECK_STYLES,
  cardContentVersion,
  charCount,
  threadClipboardText,
  weightedLength,
  xhsClipboardText,
} from '../src/derive-shared.js'
import {
  buildMarkdownRefreshKey,
  canExportMarkdown,
  deriveDraftKey,
  hasUnsavedPlatformDraft,
  hasUnsavedXhsCardDraft,
  recordVersion,
  resolveComparedXhsRuns,
  resolveThreadEditorState,
  resolveXhsEditorState,
  shouldConfirmDeriveAction,
  summarizeCardPreviews,
  xhsCardDraftSignature,
} from './derive-draft-model.js'
import {
  clearDeriveDraft,
  copyText,
  deleteDerivative,
  deleteXhsRun,
  dismissXhsError,
  downloadBlob,
  generateDerivative,
  getState,
  loadPortableMarkdown,
  redesignXhsCard,
  saveDerivative,
  selectXhsRun,
  setDeriveDraft,
  toast,
  useStudio,
  visibleXhsError,
} from './state.js'
import { renderCardDownload } from './xhs-card-render.js'
import { XHS_DECOR_PRESETS, XHS_DECOR_SCOPES, renderCardAmbientDecor } from './xhs-card-decor.js'
import {
  DEFAULT_XHS_TWEAKS,
  FONT_FAMILIES,
  XHS_STYLE_PRESETS,
  buildCardStyleText,
  ensureCardHtml,
  resolveArtboardClassName,
  resolveXhsThemeVars,
  synthesizeCardHtml,
  themeVarsToCssText,
} from './xhs-card-html.js'
import {
  annotateArtboardDom,
  applyDomImageFraming,
  applyElementMutation,
  buildLayerTree,
  readDomImageFraming,
  readElementInspectorState,
  serializeArtboardHtml,
} from './xhs-dom-inspector.js'
import {
  CROP_ASPECT_PRESETS,
  DEFAULT_CROP_RECT,
  cropRectToPixels,
  fitCropToAspect,
  moveCropRect,
  resizeCropRect,
} from './xhs-image-crop.js'
import { createZip } from './zip.js'

const SUB_TABS = [
  { id: 'markdown', label: 'Markdown' },
  { id: 'thread', label: '串推' },
  { id: 'xhs', label: '小红书' },
]

const MD_TARGETS = [
  { id: 'blog', label: '博客 / Obsidian' },
  { id: 'zhihu', label: '知乎' },
  { id: 'juejin', label: '掘金' },
]

const THREAD_VARIANTS = [
  { id: 'jike', label: '即刻' },
  { id: 'x', label: 'X' },
]

const CARD_KIND_LABELS = {
  cover: '封面',
  compare: '对比',
  steps: '流程',
  metrics: '数据',
  grid: '矩阵',
  list: '清单',
  quote: '金句',
  end: '尾页',
}

const CARD_LINE_HINTS = {
  cover: '支持用 | 分隔副标题，例如：核心亮点 | 一句话说明',
  compare: '支持用 | 分隔对比项与说明，例如：以前手调 | 耗时半小时以上',
  steps: '支持用 | 分隔步骤名与说明，例如：锁定样式表 | 确定主色与字号',
  metrics: '支持用 2 个 | 分隔数字、指标名与说明，例如：30s | 导出耗时 | 缩短 90%',
  grid: '支持用 | 分隔卡片小标题与详情，例如：主题隔离 | 切换配色不改内容',
  list: '支持用 | 分隔加粗关键词与正文，例如：先定主题 | 再导正文与代码块',
  quote: '提炼有力的核心金句，每行不宜过长',
  end: '支持用 | 分隔指令名称与提示，例如：即刻收藏 | 下次写稿直接套用',
}

const DECK_STYLE_OPTIONS = [
  { id: 'tech', label: '冷白科技风' },
  { id: 'editorial', label: '杂志几何风' },
  { id: 'bold', label: '撞色海报风' },
]

async function compressImageFileToDataUrl(file) {
  if (!file) return ''
  if (file.size > 4 * 1024 * 1024) {
    throw new Error('图片文件超过 4MB，请换一张小一点的截图')
  }
  const rawUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
  const img = await loadBrowserImage(rawUrl)
  if (
    /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(rawUrl)
    && rawUrl.length <= 750_000
    && img.width <= 1080
    && img.height <= 1440
  ) {
    return rawUrl
  }
  const scale = Math.min(1, 960 / Math.max(1, img.width), 1280 / Math.max(1, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持画布压缩')
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  for (const quality of [0.86, 0.72, 0.56]) {
    const out = canvas.toDataURL('image/jpeg', quality)
    if (out.length <= 920_000) return out
  }
  throw new Error('图片压缩后仍过大，请裁剪后重试')
}

const DEFAULT_PALETTE = {
  main: '#C9643E',
  soft: '#FCF6F2',
  tint: '#F7E3D5',
  line: '#DAB196',
  mark: '#FCE7A6',
}

function safeFileBase(title) {
  return String(title || '未命名').replace(/[\\/:*?"<>|\r\n]+/g, '-').trim().slice(0, 60) || '未命名'
}

function formatXhsRunTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (sameDay) return `${hh}:${mm}`
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${mo}-${dd} ${hh}:${mm}`
}

function MarkdownPanel({ article }) {
  const settingsFixedLines = useStudio(s => s.settings?.fixedLines)
  const stateFixedLines = useStudio(s => s.data?.fixedLines)
  const fixedLines = settingsFixedLines ?? stateFixedLines ?? []

  const [target, setTarget] = React.useState('blog')
  const [result, setResult] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(null)
  const [retryNonce, setRetryNonce] = React.useState(0)

  const refreshKey = React.useMemo(
    () => buildMarkdownRefreshKey({ article, target, fixedLines }),
    [article, target, fixedLines],
  )

  React.useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setResult(null)
    loadPortableMarkdown(article.id, target, controller.signal)
      .then(res => {
        if (cancelled) return
        setResult(res)
        setLoading(false)
      })
      .catch(err => {
        if (cancelled || err.name === 'AbortError') return
        setResult(null)
        setError(err.message || '导出 Markdown 失败')
        setLoading(false)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [article.id, target, refreshKey, retryNonce])

  const exportable = canExportMarkdown({ loading, error, result })

  const exportFile = async () => {
    if (!exportable) return
    try {
      const blob = new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' })
      const saved = await downloadBlob(blob, `${safeFileBase(result.title || article.title)}-${target}.md`)
      if (saved?.displayPath) toast(`已保存到 ${saved.displayPath}`)
      else if (saved?.cancelled) toast('已取消保存')
      else toast('已开始下载 Markdown')
    } catch (err) {
      toast(err.message || '导出 Markdown 失败', true)
    }
  }

  return (
    <section className="ws-derive-section" aria-label="Markdown 导出">
      <div className="ws-derive-bar">
        <div className="ws-derive-choice" role="radiogroup" aria-label="目标平台">
          {MD_TARGETS.map(item => (
            <button key={item.id} type="button" role="radio" aria-checked={target === item.id} onClick={() => setTarget(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <span className="ws-grow" />
        <span className="ws-derive-actions">
          <button type="button" className="ws-btn" disabled={!exportable} onClick={exportFile}>
            下载 .md
          </button>
          <button type="button" className="ws-btn is-primary" disabled={!exportable} onClick={() => copyText(result.markdown, '已复制 Markdown')}>
            复制 Markdown
          </button>
        </span>
      </div>

      {error ? (
        <div className="ws-banner is-error" role="status">
          <span>{error}</span>
          <button type="button" className="ws-btn" onClick={() => setRetryNonce(n => n + 1)}>重试</button>
        </div>
      ) : null}

      {result?.warnings?.length ? (
        <div className="ws-derive-warnings" role="status">
          <strong>导出提醒</strong>
          <ul>
            {result.warnings.map(w => <li key={w}>{w}</li>)}
          </ul>
        </div>
      ) : null}

      {error ? null : (
        <article className="ws-derive-md-card" aria-label="Markdown 预览">
          <div className="ws-derive-md-head">
            <span className="ws-derive-md-name">{`${safeFileBase(result?.title || article.title)}-${target}.md`}</span>
            <span className="ws-grow" />
            <span className="ws-derive-md-note">实时转换，不调用模型</span>
          </div>
          {loading ? (
            <p className="ws-derive-md-state"><span className="ws-shimmer">正在转换…</span></p>
          ) : result?.markdown ? (
            <pre className="ws-derive-md-pre">{result.markdown}</pre>
          ) : (
            <p className="ws-derive-md-state ws-muted">正文是空的，没有可以导出的内容。</p>
          )}
        </article>
      )}

      {result?.markdown && !error ? (
        <p className="ws-derive-foot">
          已去掉固定引导语和公众号的高亮、下划线；动画卡转成了清单或表格。
          {target === 'zhihu' ? '知乎正文不重复一级标题，标题请贴到知乎的标题栏。' : ''}
        </p>
      ) : null}
    </section>
  )
}

function ThreadPanel({ article, pending, onGenerate, onDelete }) {
  const deriveDrafts = useStudio(s => s.deriveDrafts)
  const record = article.derivatives?.find(item => item.platform === 'thread') ?? null
  const draftEntry = deriveDrafts[deriveDraftKey(article.id, 'thread')] ?? null
  const { variant: draftVariant, posts, dirty, baseChanged } = resolveThreadEditorState(record, draftEntry)

  const [targetVariant, setTargetVariant] = React.useState(record?.variant ?? 'jike')
  const versionKey = `${article.id}:${recordVersion(record)}`
  React.useEffect(() => {
    setTargetVariant(record?.variant ?? 'jike')
  }, [versionKey])

  const busy = pending === 'derive/thread' || pending === 'derive/update' || pending === 'derive/delete'
  const archived = Boolean(article.archivedAt)
  const displayVariant = record?.variant ?? draftVariant ?? targetVariant
  const maxLen = displayVariant === 'x' ? DERIVE_LIMITS.thread.x.maxWeighted : DERIVE_LIMITS.thread.jike.maxChars
  const countFn = displayVariant === 'x' ? weightedLength : charCount
  const unitLabel = displayVariant === 'x' ? '加权字' : '字'

  const writeDraftPosts = nextPosts => {
    setDeriveDraft(article.id, 'thread', {
      baseVersion: recordVersion(record),
      variant: record?.variant ?? 'jike',
      payload: { posts: nextPosts },
    })
  }

  const updatePost = (index, text) => {
    writeDraftPosts(posts.map((item, i) => (i === index ? { ...item, text } : item)))
  }

  const addPostAfter = index => {
    if (posts.length >= DERIVE_LIMITS.thread.maxPosts) return
    const next = posts.map(item => ({ ...item }))
    next.splice(index + 1, 0, { text: '', source: [] })
    writeDraftPosts(next)
  }

  const removePost = index => {
    if (posts.length <= DERIVE_LIMITS.thread.minPosts) return
    writeDraftPosts(posts.filter((_, i) => i !== index))
  }

  const handleSave = async () => {
    const ok = await saveDerivative({ id: article.id, platform: 'thread', payload: { posts } })
    if (ok) toast('已保存串推修改')
  }

  return (
    <section className="ws-derive-section" aria-label="串推派生">
      <div className="ws-derive-bar">
        <span className="ws-derive-choice-row">
          <div className="ws-derive-choice" role="radiogroup" aria-label="串推平台">
            {THREAD_VARIANTS.map(item => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={targetVariant === item.id}
                disabled={busy}
                onClick={() => setTargetVariant(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span className="ws-derive-note">{`每条不超过 ${targetVariant === 'x' ? DERIVE_LIMITS.thread.x.maxWeighted + ' 加权字' : DERIVE_LIMITS.thread.jike.maxChars + ' 字'}`}</span>
        </span>
        {record ? (
          <span className="ws-derive-actions">
            <button type="button" className="ws-btn" disabled={busy || !posts.length} onClick={() => copyText(threadClipboardText(posts), '已复制全部串推（带编号）')}>
              复制全部（带 1/n）
            </button>
            {dirty ? (
              <button type="button" className="ws-btn" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'thread')}>
                放弃修改
              </button>
            ) : null}
            <button type="button" className="ws-btn" disabled={busy || archived || !dirty} onClick={handleSave}>
              保存修改
            </button>
            <button type="button" className="ws-btn is-primary" disabled={busy || archived} onClick={() => onGenerate('thread', targetVariant, { dirty, record })}>
              {pending === 'derive/thread' ? '正在生成…' : targetVariant !== record.variant ? `按 ${THREAD_VARIANTS.find(v => v.id === targetVariant)?.label} 生成` : '重新生成'}
            </button>
            <button type="button" className="ws-btn" disabled={busy || archived} onClick={() => onDelete('thread', { dirty, record })}>
              删除
            </button>
          </span>
        ) : null}
      </div>

      {archived ? <div className="ws-banner is-error"><span>归档稿件不能生成或修改派生，请先恢复。</span></div> : null}

      {dirty && baseChanged ? (
        <div className="ws-banner ws-derive-stale" role="status">
          <span>后台串推版本已更新，当前保留着你的未保存草稿。你可以保存覆盖，或放弃本地修改。</span>
          <button type="button" className="ws-btn" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'thread')}>
            放弃本地修改
          </button>
        </div>
      ) : null}

      {record?.stale ? (
        <div className="ws-banner ws-derive-stale" role="status">
          <span>母稿已修改，这份串推可能已过期。</span>
          <button type="button" className="ws-btn" disabled={busy || archived} onClick={() => onGenerate('thread', targetVariant, { dirty, record })}>
            按最新母稿重新生成
          </button>
        </div>
      ) : null}

      {record?.warnings?.length ? (
        <div className="ws-derive-warnings" role="status">
          <strong>✓ 已生成成功 · 质量与事实提醒（可选微调）</strong>
          <ul>
            {record.warnings.map(w => <li key={w}>{w}</li>)}
          </ul>
        </div>
      ) : null}

      {!record ? (
        <div className="ws-derive-empty">
          <h2>{targetVariant === 'x' ? '把这篇拆成一串 X 推文' : '把这篇拆成一串即刻短动态'}</h2>
          <p>{`挑出文章的核心观点，拆成 ${DERIVE_LIMITS.thread.minPosts} 到 ${DERIVE_LIMITS.thread.maxPosts} 条，每条都能单独读懂。生成后可以逐条改。`}</p>
          <button type="button" className="ws-btn is-primary" disabled={busy || archived} onClick={() => onGenerate('thread', targetVariant, { dirty: false, record: null })}>
            {pending === 'derive/thread' ? '正在生成…' : '生成串推'}
          </button>
          <span className="ws-derive-note">大约 30 到 90 秒</span>
        </div>
      ) : (
        <div className="ws-derive-thread-list">
          {posts.map((post, index) => {
            const count = countFn(post.text)
            const over = count > maxLen
            return (
              <div className="ws-derive-post" key={`${index}-${post.source?.join(',') ?? ''}`}>
                <div className="ws-derive-post-head">
                  <strong>第 {index + 1} / {posts.length} 条</strong>
                  <span className={`ws-derive-count ${over ? 'is-over' : ''}`}>
                    {count} / {maxLen} {unitLabel}
                  </span>
                  <span className="ws-grow" />
                  <button type="button" className="ws-link" onClick={() => copyText(post.text, `已复制第 ${index + 1} 条`)}>复制本条</button>
                  {posts.length < DERIVE_LIMITS.thread.maxPosts ? (
                    <button type="button" className="ws-link" onClick={() => addPostAfter(index)}>+ 下方加一条</button>
                  ) : null}
                  {posts.length > DERIVE_LIMITS.thread.minPosts ? (
                    <button type="button" className="ws-link" onClick={() => removePost(index)}>删除</button>
                  ) : null}
                </div>
                <textarea
                  rows={3}
                  value={post.text}
                  onChange={event => updatePost(index, event.target.value)}
                  aria-label={`第 ${index + 1} 条串推`}
                />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

const TEXT_STYLE_PRESETS = [
  { id: 'custom', label: '自定义样式' },
  { id: 'display', label: 'Display XL (70px)', fontSize: '70px', fontWeight: '900', lineHeight: '1.18' },
  { id: 'h1', label: 'Heading 1 (56px)', fontSize: '56px', fontWeight: '900', lineHeight: '1.2' },
  { id: 'h2', label: 'Heading 2 (36px)', fontSize: '36px', fontWeight: '900', lineHeight: '1.3' },
  { id: 'h9', label: 'Heading 9 (30px)', fontSize: '30px', fontWeight: '700', lineHeight: '1.35' },
  { id: 'body', label: 'Body (23px)', fontSize: '23px', fontWeight: '500', lineHeight: '1.48' },
  { id: 'caption', label: 'Caption (19px)', fontSize: '19px', fontWeight: '600', lineHeight: '1.4' },
  { id: 'code', label: 'Code Pill (21px)', fontSize: '21px', fontWeight: '700', fontFamily: FONT_FAMILIES.mono },
]

const QUICK_TEXT_COLORS = ['#0A0A0A', '#525263', '#6D3BF2', '#2563EB', '#15803D', '#E11D48', '#C85A32', '#FFFFFF']
const QUICK_FILL_COLORS = ['#FFFFFF', '#F2EEFF', '#F1F1F6', '#EDF3FF', '#E5F7ED', '#FFF1F0', '#160B38', '#1C1E2A']

function renderLayerTreeNodes(node, selectedElId, onSelect, collapsedIds, onToggleCollapse, depth = 0) {
  if (!node) return null
  const hasChildren = Array.isArray(node.children) && node.children.length > 0
  const isCollapsed = hasChildren && collapsedIds.has(node.id)
  const icon = node.kind === 'text' ? 'T' : node.kind === 'image' || node.kind === 'slot' ? '🖼' : '⊞'
  const isSelected = node.id === selectedElId
  return (
    <React.Fragment key={node.id}>
      <div className="ws-cd-tree-row" style={{ paddingLeft: `${4 + depth * 13}px` }}>
        {hasChildren ? (
          <button
            type="button"
            className={`ws-cd-tree-caret${isCollapsed ? ' is-collapsed' : ''}`}
            aria-label={isCollapsed ? '展开子图层' : '折叠子图层'}
            onClick={e => {
              e.stopPropagation()
              onToggleCollapse(node.id)
            }}
          >
            ▾
          </button>
        ) : (
          <span className="ws-cd-tree-caret" />
        )}
        <button
          type="button"
          data-tree-id={node.id}
          className={`ws-cd-tree-node ${isSelected ? 'is-on' : ''}`}
          onClick={() => onSelect(node.id)}
        >
          <span className="ws-cd-tree-icon">{icon}</span>
          <span>{node.label}</span>
        </button>
      </div>
      {hasChildren && !isCollapsed && node.children.map(child =>
        renderLayerTreeNodes(child, selectedElId, onSelect, collapsedIds, onToggleCollapse, depth + 1),
      )}
    </React.Fragment>
  )
}

const DESIGN_PROMPT_CHIPS = XHS_DESIGN_STYLE_OPTIONS.map(({ designPrompt, ...option }) => ({
  ...option,
  value: designPrompt,
}))

function StyleTemplateThumbnail({ id }) {
  switch (id) {
    case 'swiss':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FAF9F5" />
          <rect x="8" y="10" width="74" height="2.2" fill="#18181B" />
          <text x="8" y="34" fontSize="20" fontWeight="900" fill="#18181B" fontFamily="system-ui">03</text>
          <rect x="38" y="21" width="38" height="7" rx="1" fill="#FACC15" opacity="0.6" />
          <rect x="38" y="19" width="42" height="4" rx="1" fill="#18181B" />
          <ellipse cx="21" cy="27" rx="14" ry="10" fill="none" stroke="#C9643E" strokeWidth="1.6" />
          <line x1="8" y1="43" x2="82" y2="43" stroke="#E4E1D8" strokeWidth="1" />
          <rect x="8" y="50" width="33" height="3.5" fill="#18181B" />
          <rect x="8" y="57" width="30" height="2.2" fill="#9A968E" />
          <rect x="8" y="62" width="26" height="2.2" fill="#9A968E" />
          <rect x="49" y="50" width="33" height="3.5" fill="#18181B" />
          <rect x="49" y="57" width="28" height="2.2" fill="#9A968E" />
          <rect x="49" y="62" width="31" height="2.2" fill="#9A968E" />
          <line x1="8" y1="73" x2="82" y2="73" stroke="#E4E1D8" strokeWidth="1" />
          <rect x="8" y="80" width="74" height="20" fill="#F7EFE4" />
          <rect x="8" y="80" width="3" height="20" fill="#C9643E" />
          <rect x="16" y="86" width="52" height="3" fill="#18181B" />
          <rect x="16" y="92" width="38" height="2.2" fill="#78716C" />
          <line x1="8" y1="109" x2="82" y2="109" stroke="#E4E1D8" strokeWidth="0.8" />
        </svg>
      )
    case 'newyorker':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FBF9F4" />
          <rect x="8" y="9" width="74" height="2" fill="#1C1917" />
          <rect x="8" y="16" width="74" height="0.8" fill="#1C1917" />
          <rect x="8" y="12.2" width="24" height="2" fill="#78716C" />
          <rect x="64" y="12.2" width="18" height="2" fill="#78716C" />
          <rect x="8" y="22" width="22" height="2.2" fill="#C9643E" />
          <rect x="8" y="27" width="66" height="5.5" fill="#1C1917" />
          <rect x="8" y="35" width="48" height="4.5" fill="#1C1917" />
          <line x1="8" y1="44" x2="82" y2="44" stroke="#1C1917" strokeWidth="1" />
          <rect x="8" y="50" width="11" height="13" fill="#1C1917" />
          <rect x="22" y="51" width="19" height="2.2" fill="#78716C" />
          <rect x="22" y="56" width="17" height="2.2" fill="#78716C" />
          <rect x="22" y="61" width="18" height="2.2" fill="#78716C" />
          <rect x="8" y="67" width="33" height="2.2" fill="#78716C" />
          <rect x="8" y="72" width="29" height="2.2" fill="#78716C" />
          <line x1="45" y1="49" x2="45" y2="103" stroke="#DDD6C7" strokeWidth="1" />
          <rect x="50" y="50" width="32" height="24" fill="#EFECE4" stroke="#D6CFC2" strokeWidth="0.8" />
          <rect x="54" y="55" width="24" height="12" fill="#C9643E" opacity="0.22" />
          <rect x="50" y="79" width="30" height="2.8" fill="#1C1917" />
          <line x1="50" y1="84" x2="80" y2="84" stroke="#C9643E" strokeWidth="1.4" />
          <rect x="50" y="89" width="32" height="4" fill="#EAE4D7" />
          <rect x="50" y="89" width="24" height="4" fill="#C9643E" />
          <line x1="8" y1="108" x2="82" y2="108" stroke="#DDD6C7" strokeWidth="0.8" />
          <rect x="78" y="111" width="4" height="4" fill="#1C1917" />
        </svg>
      )
    case 'monocle':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FBF7F0" />
          <line x1="8" y1="14" x2="82" y2="14" stroke="#E5DDD0" strokeWidth="0.9" />
          <text x="60" y="38" fontSize="22" fontFamily="Georgia, serif" fill="#E3D9C8">02</text>
          <rect x="8" y="21" width="40" height="4.5" fill="#1C1917" />
          <rect x="8" y="28" width="32" height="4" fill="#1C1917" />
          <line x1="18" y1="44" x2="18" y2="104" stroke="#E5DDD0" strokeWidth="0.9" />
          <rect x="11" y="48" width="2.2" height="24" fill="#B5AA99" />
          <rect x="25" y="47" width="57" height="0.9" fill="#E5DDD0" />
          <rect x="25" y="53" width="16" height="2.4" fill="#C9643E" />
          <rect x="46" y="53" width="34" height="2.8" fill="#1C1917" />
          <rect x="46" y="59" width="30" height="2" fill="#8C8376" />
          <rect x="25" y="69" width="57" height="0.9" fill="#E5DDD0" />
          <rect x="25" y="75" width="16" height="2.4" fill="#C9643E" />
          <rect x="46" y="75" width="32" height="2.8" fill="#1C1917" />
          <rect x="46" y="81" width="28" height="2" fill="#8C8376" />
          <rect x="25" y="91" width="57" height="14" fill="#FFFFFF" stroke="#E5DDD0" strokeWidth="0.8" />
          <rect x="30" y="96" width="44" height="2.4" fill="#1C1917" />
        </svg>
      )
    case 'manual':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#F8FAFC" />
          <rect x="8" y="9" width="28" height="8" fill="#0F172A" />
          <rect x="12" y="12" width="18" height="2" fill="#FFFFFF" />
          <rect x="64" y="11" width="18" height="3" fill="#94A3B8" />
          <line x1="8" y1="21" x2="82" y2="21" stroke="#0F172A" strokeWidth="1.6" />
          <text x="8" y="45" fontSize="22" fontWeight="900" fill="#2563EB" fontFamily="monospace">01</text>
          <rect x="39" y="29" width="42" height="4.5" fill="#0F172A" />
          <rect x="39" y="36" width="32" height="3" fill="#64748B" />
          <rect x="8" y="53" width="74" height="16" fill="#0F172A" />
          <rect x="12" y="57" width="18" height="2.4" fill="#60A5FA" />
          <rect x="36" y="57" width="18" height="2.4" fill="#60A5FA" />
          <rect x="60" y="57" width="18" height="2.4" fill="#60A5FA" />
          <rect x="12" y="62" width="15" height="2" fill="#CBD5E1" />
          <rect x="36" y="62" width="16" height="2" fill="#CBD5E1" />
          <rect x="60" y="62" width="15" height="2" fill="#CBD5E1" />
          <line x1="8" y1="77" x2="82" y2="77" stroke="#CBD5E1" strokeWidth="0.9" />
          <rect x="8" y="81" width="20" height="2.5" fill="#2563EB" />
          <rect x="33" y="81" width="46" height="2.5" fill="#334155" />
          <line x1="8" y1="89" x2="82" y2="89" stroke="#CBD5E1" strokeWidth="0.9" />
          <rect x="8" y="96" width="74" height="15" fill="#0F172A" />
          <line x1="8" y1="96" x2="82" y2="96" stroke="#FFFFFF" strokeWidth="1" strokeDasharray="3 2" />
          <rect x="14" y="102" width="44" height="2.6" fill="#FFFFFF" />
        </svg>
      )
    case 'notebook':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FDFBF7" />
          {[22, 34, 46, 58, 70, 82, 94, 106].map(y => (
            <line key={y} x1="0" y1={y} x2="90" y2={y} stroke="#ECE7DC" strokeWidth="0.8" />
          ))}
          <line x1="16" y1="0" x2="16" y2="120" stroke="#E09A84" strokeWidth="1.2" />
          <rect x="22" y="13" width="42" height="5" fill="#1C1917" />
          <rect x="22" y="21" width="32" height="4" fill="#2563EB" opacity="0.22" />
          <rect x="62" y="10" width="20" height="9" fill="#FFFFFF" stroke="#2563EB" strokeWidth="1" transform="rotate(-3 72 14)" />
          <rect x="22" y="38" width="54" height="3" fill="#44403C" />
          <rect x="22" y="50" width="48" height="3" fill="#44403C" />
          <g transform="rotate(-2 50 76)">
            <rect x="24" y="64" width="54" height="24" fill="#EEF4FF" stroke="#93C5FD" strokeWidth="0.9" />
            <rect x="30" y="70" width="36" height="3" fill="#1E3A8A" />
            <rect x="30" y="77" width="28" height="2.4" fill="#475569" />
          </g>
          <rect x="22" y="98" width="6" height="6" rx="1" fill="#2563EB" />
          <rect x="32" y="99.5" width="40" height="3" fill="#1C1917" />
        </svg>
      )
    case 'tech':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#F8FAFC" />
          <rect x="8" y="12" width="24" height="3" fill="#2563EB" />
          <rect x="8" y="19" width="58" height="5.5" fill="#0F172A" />
          <rect x="8" y="31" width="74" height="40" rx="4" fill="#111827" />
          <circle cx="15" cy="37" r="1.8" fill="#EF4444" />
          <circle cx="21" cy="37" r="1.8" fill="#F59E0B" />
          <circle cx="27" cy="37" r="1.8" fill="#22C55E" />
          <rect x="14" y="45" width="46" height="2.5" fill="#93C5FD" />
          <rect x="14" y="52" width="58" height="2.2" fill="#94A3B8" />
          <rect x="14" y="58" width="40" height="2.2" fill="#94A3B8" />
          <rect x="8" y="79" width="74" height="5" rx="2" fill="#E2E8F0" />
          <rect x="8" y="79" width="56" height="5" rx="2" fill="#2563EB" />
          <rect x="8" y="89" width="74" height="5" rx="2" fill="#E2E8F0" />
          <rect x="8" y="89" width="42" height="5" rx="2" fill="#0F172A" />
          <line x1="8" y1="106" x2="82" y2="106" stroke="#E2E8F0" strokeWidth="1" />
        </svg>
      )
    case 'editorial':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FAF8F5" />
          <rect x="8" y="14" width="24" height="2.4" fill="#C9643E" />
          <text x="12" y="48" fontSize="28" fontFamily="Georgia, serif" fill="#C9643E" opacity="0.35">“</text>
          <rect x="14" y="46" width="62" height="5" fill="#18181B" />
          <rect x="14" y="55" width="54" height="5" fill="#18181B" />
          <rect x="14" y="64" width="38" height="5" fill="#C9643E" />
          <line x1="14" y1="80" x2="76" y2="80" stroke="#E4DDD3" strokeWidth="1" />
          <rect x="14" y="87" width="26" height="2.6" fill="#18181B" />
          <rect x="14" y="93" width="24" height="2" fill="#8C8376" />
          <rect x="48" y="87" width="28" height="2.6" fill="#18181B" />
          <rect x="48" y="93" width="24" height="2" fill="#8C8376" />
        </svg>
      )
    case 'alpine':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#F5EFDE" />
          <path d="M8 15h31v4H8z M8 23h53v6H8z" fill="#18283E" />
          <path d="M0 95l25-27 14 12 37-45 14 18v67H0z" fill="#204E96" />
          <path d="M66 47l10-12 9 12-8-5-3 4-2-4z" fill="#FCFAF2" />
          <path d="M0 81l90-28 M49 66v5" stroke="#3267F7" fill="none" />
          <rect x="44" y="70" width="11" height="8" rx="1" fill="#3267F7" />
          <path d="M46 72h3v3h-3z M50 72h3v3h-3z" fill="#F5EFDE" />
        </svg>
      )
    case 'vinyl':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FAF8FA" />
          <rect width="90" height="58" fill="#141118" />
          <circle cx="72" cy="36" r="24" fill="#1E1B24" stroke="#FFFFFF" strokeOpacity="0.24" strokeWidth="1" />
          <circle cx="72" cy="36" r="16" fill="none" stroke="#FFFFFF" strokeOpacity="0.18" strokeWidth="0.8" />
          <circle cx="72" cy="36" r="8" fill="#E11D48" />
          <circle cx="72" cy="36" r="2" fill="#141118" />
          <rect x="9" y="13" width="24" height="7" fill="#E11D48" transform="rotate(-3 9 13)" />
          <rect x="9" y="28" width="38" height="5" fill="#FFFFFF" />
          <rect x="9" y="37" width="28" height="5" fill="#FFFFFF" />
          <rect x="9" y="67" width="72" height="11" fill="#E11D48" transform="skewY(-2)" />
          <line x1="9" y1="88" x2="81" y2="88" stroke="#E5E3EC" strokeWidth="1" />
          <rect x="9" y="93" width="10" height="3" fill="#E11D48" />
          <rect x="23" y="93" width="46" height="3" fill="#18181B" />
          <line x1="9" y1="101" x2="81" y2="101" stroke="#E5E3EC" strokeWidth="1" />
          <rect x="9" y="106" width="10" height="3" fill="#E11D48" />
          <rect x="23" y="106" width="38" height="3" fill="#52505B" />
        </svg>
      )
    default:
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FAF8FF" />
          <rect x="10" y="14" width="44" height="5" rx="2" fill="#6D3BF2" opacity="0.85" />
          <rect x="10" y="23" width="66" height="3" rx="1.5" fill="#CBD5E1" />
          <rect x="10" y="34" width="32" height="34" rx="4" fill="#EDE9FE" />
          <rect x="48" y="34" width="32" height="15" rx="4" fill="#FEF3C7" />
          <rect x="48" y="53" width="32" height="15" rx="4" fill="#DBEAFE" />
          <rect x="10" y="74" width="70" height="22" rx="4" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1" />
          <text x="45" y="89" textAnchor="middle" fontSize="11" fontWeight="700" fill="#6D3BF2">✦ AI 定制</text>
          <rect x="10" y="104" width="30" height="2.5" rx="1" fill="#CBD5E1" />
        </svg>
      )
  }
}

const CROP_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

function XhsImageCropModal({ src, onCancel, onApply }) {
  const stageRef = React.useRef(null)
  const imgRef = React.useRef(null)
  const [naturalSize, setNaturalSize] = React.useState({ w: 0, h: 0 })
  const [aspectId, setAspectId] = React.useState('free')
  const [cropRect, setCropRect] = React.useState(DEFAULT_CROP_RECT)
  const [error, setError] = React.useState('')
  const [applying, setApplying] = React.useState(false)

  const activePreset = CROP_ASPECT_PRESETS.find(p => p.id === aspectId) || CROP_ASPECT_PRESETS[0]

  React.useEffect(() => {
    const onKeyDown = e => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  const handleImageLoad = e => {
    const el = e.currentTarget
    setNaturalSize({ w: el.naturalWidth || el.width || 1, h: el.naturalHeight || el.height || 1 })
    setError('')
  }

  const selectAspect = nextId => {
    setAspectId(nextId)
    const preset = CROP_ASPECT_PRESETS.find(p => p.id === nextId)
    if (preset?.ratio && naturalSize.w && naturalSize.h) {
      setCropRect(prev => fitCropToAspect(prev, preset.ratio, naturalSize.w, naturalSize.h))
    }
  }

  const startDrag = (mode, handle, event) => {
    event.preventDefault()
    event.stopPropagation()
    const stageEl = stageRef.current
    if (!stageEl) return
    const bounds = stageEl.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return

    const startX = event.clientX
    const startY = event.clientY
    const startRect = cropRect
    const aspectRatio = activePreset.ratio

    const onMouseMove = moveEv => {
      const dx = (moveEv.clientX - startX) / bounds.width
      const dy = (moveEv.clientY - startY) / bounds.height
      if (mode === 'move') {
        setCropRect(moveCropRect(startRect, dx, dy))
      } else {
        setCropRect(resizeCropRect(startRect, handle, dx, dy, {
          aspectRatio,
          naturalWidth: naturalSize.w || 1,
          naturalHeight: naturalSize.h || 1,
        }))
      }
    }
    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  const pixelRect = naturalSize.w > 0 ? cropRectToPixels(cropRect, naturalSize.w, naturalSize.h) : null

  const confirmCrop = () => {
    const imgEl = imgRef.current
    if (!imgEl || !naturalSize.w || !naturalSize.h || !pixelRect) return
    setApplying(true)
    setError('')
    try {
      const { sx, sy, sw, sh } = pixelRect
      const scale = Math.min(1, 1080 / sw, 1440 / sh)
      const outW = Math.max(1, Math.round(sw * scale))
      const outH = Math.max(1, Math.round(sh * scale))
      const canvas = document.createElement('canvas')
      canvas.width = outW
      canvas.height = outH
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('浏览器不支持画布剪裁')
      ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, outW, outH)

      let dataUrl = canvas.toDataURL('image/png')
      if (dataUrl.length > 750_000) {
        const jpgCanvas = document.createElement('canvas')
        jpgCanvas.width = outW
        jpgCanvas.height = outH
        const jpgCtx = jpgCanvas.getContext('2d')
        jpgCtx.fillStyle = '#FFFFFF'
        jpgCtx.fillRect(0, 0, outW, outH)
        jpgCtx.drawImage(canvas, 0, 0)
        for (const q of [0.9, 0.8, 0.68]) {
          dataUrl = jpgCanvas.toDataURL('image/jpeg', q)
          if (dataUrl.length <= 750_000) break
        }
      }
      onApply(dataUrl)
    } catch (err) {
      const isCorsError = err?.name === 'SecurityError' || /tainted|cross-origin/i.test(err?.message || '')
      const msg = isCorsError
        ? '该外部图片因跨域限制无法像素剪裁；请下载后点「上传本地截图」再剪裁，或使用右侧的构图缩放调节。'
        : (err?.message || '剪裁图片失败，请重试')
      setError(msg)
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="ws-scrim" role="presentation" onClick={e => { if (e.target === e.currentTarget) onCancel() }}>
      <div className="ws-dialog ws-crop-dialog" role="dialog" aria-modal="true" aria-label="剪裁卡片图片">
        <div className="ws-dialog-head">
          <strong className="ws-dialog-title">✂️ 剪裁图片</strong>
          <span className="ws-muted ws-small">
            {pixelRect ? `选区尺寸：${pixelRect.sw} × ${pixelRect.sh} px（原图 ${naturalSize.w} × ${naturalSize.h}）` : '正在加载图片…'}
          </span>
          <button type="button" className="ws-btn" onClick={onCancel}>关闭</button>
        </div>

        <div className="ws-crop-toolbar">
          <div className="ws-chips" role="group" aria-label="剪裁比例">
            {CROP_ASPECT_PRESETS.map(p => (
              <button
                key={p.id}
                type="button"
                className={aspectId === p.id ? 'is-on' : ''}
                onClick={() => selectAspect(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="ws-btn"
            onClick={() => {
              setAspectId('free')
              setCropRect(DEFAULT_CROP_RECT)
            }}
          >
            重置选区
          </button>
        </div>

        {error ? <div className="ws-banner is-error"><span>{error}</span></div> : null}

        <div className="ws-crop-canvas-wrap">
          <div ref={stageRef} className="ws-crop-stage">
            <img
              ref={imgRef}
              src={src}
              alt="待剪裁图片"
              crossOrigin={/^https?:\/\//i.test(src) ? 'anonymous' : undefined}
              draggable={false}
              onLoad={handleImageLoad}
              onError={() => setError('图片加载失败，无法剪裁。')}
            />
            {naturalSize.w > 0 ? (
              <div
                className="ws-crop-box"
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                }}
                onMouseDown={e => startDrag('move', '', e)}
              >
                <div className="ws-crop-grid" aria-hidden="true">
                  <span className="ws-crop-grid-v1" />
                  <span className="ws-crop-grid-v2" />
                  <span className="ws-crop-grid-h1" />
                  <span className="ws-crop-grid-h2" />
                </div>
                {CROP_HANDLES.map(h => (
                  <span
                    key={h}
                    className={`ws-crop-handle is-${h}`}
                    onMouseDown={e => startDrag('resize', h, e)}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <div className="ws-dialog-foot">
          <span className="ws-muted ws-small">拖动选区移动位置，拖动四角或边缘调整剪裁范围</span>
          <span className="ws-grow" />
          <button type="button" className="ws-btn" onClick={onCancel}>取消</button>
          <button
            type="button"
            className="ws-btn is-primary"
            disabled={!pixelRect || applying}
            onClick={confirmCrop}
          >
            {applying ? '剪裁中…' : '应用剪裁'}
          </button>
        </div>
      </div>
    </div>
  )
}

function resolveShadowTarget(event, rootEl) {
  const path = event?.nativeEvent?.composedPath?.() || []
  for (const node of path) {
    if (node === rootEl) return rootEl
    if (node && node.nodeType === 1 && rootEl?.contains(node)) {
      return node
    }
  }
  return event?.target || rootEl
}

function XhsArtboardShadow({ html, fallbackHtml = '', decorSvg = '', className, themeVars, styleText, fallbackStyleText = '', onArtboardReady }) {
  const hostRef = React.useRef(null)
  const onReadyRef = React.useRef(onArtboardReady)
  onReadyRef.current = onArtboardReady

  React.useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
    let styleEl = shadow.querySelector('style[data-cd-style="1"]')
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.setAttribute('data-cd-style', '1')
      shadow.appendChild(styleEl)
    }
    if (styleEl.textContent !== styleText) {
      styleEl.textContent = styleText
    }
    let rootEl = shadow.querySelector('div[data-cd-root="1"]')
    if (!rootEl) {
      rootEl = document.createElement('div')
      rootEl.setAttribute('data-cd-root', '1')
      shadow.appendChild(rootEl)
    }
    if (rootEl.className !== className) {
      rootEl.className = className
    }
    const cssVars = themeVarsToCssText(themeVars)
    if (rootEl.style.cssText !== cssVars) {
      rootEl.style.cssText = cssVars
    }
    const combinedHtml = decorSvg ? `${decorSvg}${html}` : html
    if (rootEl.dataset.renderedHtml !== combinedHtml) {
      rootEl.innerHTML = resolveHtmlAssetUrls(combinedHtml)
      rootEl.dataset.renderedHtml = combinedHtml
      rootEl.dataset.fallbackApplied = '0'
    }
    let balanceSheet = shadow.querySelector('style[data-balance]')
    if (!balanceSheet) {
      balanceSheet = document.createElement('style')
      balanceSheet.dataset.balance = '1'
      shadow.appendChild(balanceSheet)
    }
    const balance = () => {
      let finalReport = balanceXhsArtboard(rootEl, balanceSheet)
      if (finalReport?.shouldFallback && fallbackHtml && fallbackHtml !== html && rootEl.dataset.fallbackApplied !== '1') {
        rootEl.dataset.fallbackApplied = '1'
        if (fallbackStyleText) styleEl.textContent = fallbackStyleText
        const combinedFallback = decorSvg ? `${decorSvg}${fallbackHtml}` : fallbackHtml
        rootEl.innerHTML = resolveHtmlAssetUrls(combinedFallback)
        finalReport = balanceXhsArtboard(rootEl, balanceSheet)
      }
      if (finalReport) {
        rootEl.dataset.balanceOk = finalReport.ok ? '1' : '0'
        rootEl.dataset.balanceViolations = finalReport.violations.join(',')
        if (!finalReport.ok) {
          console.warn('[wechat-studio] 小红书卡片仍存在版式告警:', finalReport.violations, finalReport.metrics)
        }
      }
    }
    balance()
    rootEl.addEventListener('load', balance, true)
    onReadyRef.current?.(rootEl)
    return () => rootEl.removeEventListener('load', balance, true)
  }, [html, fallbackHtml, decorSvg, className, themeVars, styleText, fallbackStyleText])

  React.useLayoutEffect(() => () => {
    onReadyRef.current?.(null)
  }, [])

  return <div ref={hostRef} className="ws-cd-shadow-host" />
}

const XE_ICON = {
  chevron: 'm6 9 6 6 6-6',
  layout: 'M4.5 3h4a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 3 10.5v-6A1.5 1.5 0 0 1 4.5 3zM15.5 3h4A1.5 1.5 0 0 1 21 4.5v2A1.5 1.5 0 0 1 19.5 8h-4A1.5 1.5 0 0 1 14 6.5v-2A1.5 1.5 0 0 1 15.5 3zM15.5 12h4a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5zM4.5 16h4A1.5 1.5 0 0 1 10 17.5v2A1.5 1.5 0 0 1 8.5 21h-4A1.5 1.5 0 0 1 3 19.5v-2A1.5 1.5 0 0 1 4.5 16z',
  compare: 'M4.5 4h15A1.5 1.5 0 0 1 21 5.5v3a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 8.5v-3A1.5 1.5 0 0 1 4.5 4zM4.5 14h15a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-3A1.5 1.5 0 0 1 4.5 14z',
  refresh: 'M20 11a8 8 0 0 0-14.9-3.5M4 4v4h4M4 13a8 8 0 0 0 14.9 3.5M20 20v-4h-4',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  close: 'M6 6l12 12M18 6 6 18',
}

function XeIcon({ d, size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

function XhsPanel({ article, brand, pending, onGenerate, onDelete }) {
  const deriveDrafts = useStudio(s => s.deriveDrafts)
  const dismissedXhsErrors = useStudio(s => s.dismissedXhsErrors)
  const collabWatch = useStudio(s => s.collabWatch)
  const modelSupportsImages = useStudio(s => s.data?.modelSupportsImages ?? null)
  const record = article.derivatives?.find(item => item.platform === 'xhs') ?? null
  const xhsHistorySupported = Array.isArray(article.xhsRuns)
  const xhsRuns = React.useMemo(() => {
    if (Array.isArray(article.xhsRuns) && article.xhsRuns.length > 0) return article.xhsRuns
    return record ? [{ ...record, active: true, cardCount: record.payload?.cards?.length ?? 0 }] : []
  }, [article.xhsRuns, record])
  const activeRunId = record?.id ?? xhsRuns.find(r => r.active)?.id ?? xhsRuns.at(-1)?.id ?? ''
  const activeRun = xhsRuns.find(r => r.id === activeRunId) ?? record
  const activeRunOrder = Math.max(1, xhsRuns.findIndex(r => r.id === activeRunId) + 1)
  const runOrderMap = React.useMemo(() => {
    const map = new Map()
    xhsRuns.forEach((r, idx) => map.set(r.id, idx + 1))
    return map
  }, [xhsRuns])
  const draftEntry = deriveDrafts[deriveDraftKey(article.id, 'xhs', activeRunId)] ?? null
  const { draft, dirty, baseChanged } = resolveXhsEditorState(record, draftEntry)

  const [selectedIndex, setSelectedIndex] = React.useState(0)
  const [selectedElId, setSelectedElId] = React.useState('root')
  const [collapsedTreeIds, setCollapsedTreeIds] = React.useState(() => new Set())
  const [tallTree, setTallTree] = React.useState(false)
  const [inspectorTab, setInspectorTab] = React.useState('properties')
  const [inspectorOpen, setInspectorOpen] = React.useState(true)
  const [stageMode, setStageMode] = React.useState('grid')
  const [zoom, setZoom] = React.useState(0.18)
  const [pan, setPan] = React.useState({ x: 40, y: 56 })
  const [canvasTool, setCanvasTool] = React.useState('select')
  const [spacePressed, setSpacePressed] = React.useState(false)
  const [isPanning, setIsPanning] = React.useState(false)
  const [promptPopoverOpen, setPromptPopoverOpen] = React.useState(false)
  const [historyPopoverOpen, setHistoryPopoverOpen] = React.useState(false)
  const [exportMenuOpen, setExportMenuOpen] = React.useState(false)
  const [paletteOpen, setPaletteOpen] = React.useState(false)
  const [comparedRunIds, setComparedRunIds] = React.useState(null)
  const [runDeleteConfirm, setRunDeleteConfirm] = React.useState(null)
  const [warningsOpen, setWarningsOpen] = React.useState(false)
  const [layerTree, setLayerTree] = React.useState(null)
  const [inspector, setInspector] = React.useState(null)
  const [tagInput, setTagInput] = React.useState('')
  const [coverTagInput, setCoverTagInput] = React.useState('')
  const [designPrompt, setDesignPrompt] = React.useState(draft?.designPrompt || '')
  const [deckRefImages, setDeckRefImages] = React.useState([])
  const [cardPrompt, setCardPrompt] = React.useState('')
  const [cardRefImages, setCardRefImages] = React.useState([])
  const [redesignConfirm, setRedesignConfirm] = React.useState(null)
  const [pendingRedesignOffer, setPendingRedesignOffer] = React.useState(null)
  const [lightboxIndex, setLightboxIndex] = React.useState(null)
  const [lightboxRunId, setLightboxRunId] = React.useState(null)
  const [cropImageSrc, setCropImageSrc] = React.useState('')
  const errorOnExit = React.useMemo(() => ({ articleId: article.id, text: null }), [article.id])
  React.useLayoutEffect(() => {
    errorOnExit.text = article.xhsError
  }, [errorOnExit, article.xhsError])
  const [packing, setPacking] = React.useState(false)
  const [exportingRunId, setExportingRunId] = React.useState(null)
  const [downloadingCard, setDownloadingCard] = React.useState(null)
  const exportingCards = packing || downloadingCard !== null
  const imageInputRef = React.useRef(null)
  const deckRefInputRef = React.useRef(null)
  const cardRefInputRef = React.useRef(null)
  const promptPopoverRef = React.useRef(null)
  const promptTriggerRef = React.useRef(null)
  const historyPopoverRef = React.useRef(null)
  const historyTriggerRef = React.useRef(null)
  const palettePopoverRef = React.useRef(null)
  const paletteTriggerRef = React.useRef(null)
  const exportMenuRef = React.useRef(null)
  const exportTriggerRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const worldRef = React.useRef(null)
  const panRef = React.useRef(pan)
  const zoomRef = React.useRef(zoom)
  const canvasAnimCancelRef = React.useRef(null)
  const panRafRef = React.useRef(0)
  const wheelCommitTimerRef = React.useRef(null)
  const treeWrapRef = React.useRef(null)
  const artboardRefs = React.useRef({})
  const prevLatestRunIdRef = React.useRef(xhsRuns.at(-1)?.id ?? '')

  panRef.current = pan
  zoomRef.current = zoom

  const { mounted: promptPopoverMounted, closing: promptPopoverClosing } = usePresence(promptPopoverOpen)
  const { mounted: historyPopoverMounted, closing: historyPopoverClosing } = usePresence(historyPopoverOpen)
  const { mounted: paletteMounted, closing: paletteClosing } = usePresence(paletteOpen)
  const { mounted: exportMenuMounted, closing: exportMenuClosing } = usePresence(exportMenuOpen)
  const { mounted: warningsMounted, closing: warningsClosing } = usePresence(Boolean(warningsOpen && record?.warnings?.length))
  const { mounted: redesignConfirmMounted, closing: redesignConfirmClosing, value: activeRedesignConfirm } = usePresenceValue(redesignConfirm)
  const { mounted: runDeleteMounted, closing: runDeleteClosing, value: activeRunDelete } = usePresenceValue(runDeleteConfirm)

  React.useEffect(() => {
    if (!promptPopoverOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (promptPopoverRef.current?.contains(target) || promptTriggerRef.current?.contains(target)) return
      setPromptPopoverOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        event.stopPropagation()
        setPromptPopoverOpen(false)
        promptTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [promptPopoverOpen])

  React.useEffect(() => {
    if (!historyPopoverOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (historyPopoverRef.current?.contains(target) || historyTriggerRef.current?.contains(target)) return
      setHistoryPopoverOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        event.stopPropagation()
        setHistoryPopoverOpen(false)
        historyTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [historyPopoverOpen])

  React.useEffect(() => {
    if (!paletteOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (palettePopoverRef.current?.contains(target) || paletteTriggerRef.current?.contains(target)) return
      setPaletteOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        event.stopPropagation()
        setPaletteOpen(false)
        paletteTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [paletteOpen])

  // 配色浮层挂在配色按钮正下方
  React.useLayoutEffect(() => {
    const pop = palettePopoverRef.current
    const trigger = paletteTriggerRef.current
    const host = pop?.offsetParent
    if (!pop || !trigger || !host) return
    pop.style.setProperty('--xe-anchor', `${trigger.getBoundingClientRect().left - host.getBoundingClientRect().left}px`)
  }, [paletteMounted])

  React.useEffect(() => {
    if (!exportMenuOpen) return undefined
    const onPointerDown = event => {
      const target = event.target
      if (!target || typeof target.nodeType !== 'number') return
      if (exportMenuRef.current?.contains(target) || exportTriggerRef.current?.contains(target)) return
      setExportMenuOpen(false)
    }
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        event.stopPropagation()
        setExportMenuOpen(false)
        exportTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [exportMenuOpen])

  // 「换个风格」浮层挂在触发按钮正下方
  React.useLayoutEffect(() => {
    const pop = promptPopoverRef.current
    const trigger = promptTriggerRef.current
    const host = pop?.offsetParent
    if (!pop || !trigger || !host) return
    pop.style.setProperty('--xe-anchor', `${trigger.getBoundingClientRect().left - host.getBoundingClientRect().left}px`)
  }, [promptPopoverMounted])

  // 当新版本生成入库时，重置自定义参比筛选以便第一时间在对比视图中看到最新风格
  React.useEffect(() => {
    const latestId = xhsRuns.at(-1)?.id ?? ''
    if (latestId && prevLatestRunIdRef.current && latestId !== prevLatestRunIdRef.current) {
      setComparedRunIds(null)
    }
    prevLatestRunIdRef.current = latestId
  }, [xhsRuns])

  const stopCanvasAnim = React.useCallback(() => {
    canvasAnimCancelRef.current?.()
    canvasAnimCancelRef.current = null
  }, [])

  const applyLivePan = React.useCallback((nextX, nextY) => {
    const x = Math.round(nextX)
    const y = Math.round(nextY)
    panRef.current = { x, y }
    if (!panRafRef.current) {
      panRafRef.current = requestAnimationFrame(() => {
        panRafRef.current = 0
        const node = worldRef.current
        if (node) {
          node.style.transform = `translate3d(${panRef.current.x}px, ${panRef.current.y}px, 0)`
        }
      })
    }
  }, [])

  React.useEffect(() => () => {
    stopCanvasAnim()
    cancelAnimationFrame(panRafRef.current)
    clearTimeout(wheelCommitTimerRef.current)
  }, [stopCanvasAnim])

  React.useEffect(() => {
    setSelectedIndex(0)
    setSelectedElId('root')
    setStageMode('grid')
    setTagInput('')
    setCoverTagInput('')
    setCardPrompt('')
    setDeckRefImages([])
    setCardRefImages([])
    setPromptPopoverOpen(false)
    setHistoryPopoverOpen(false)
    setComparedRunIds(null)
    setRunDeleteConfirm(null)
    setWarningsOpen(false)
    setRedesignConfirm(null)
    setPendingRedesignOffer(null)
    setDesignPrompt(record?.payload?.designPrompt || '')
    setLightboxIndex(null)
    setLightboxRunId(null)
    setCropImageSrc('')
  }, [article.id])

  React.useEffect(() => () => dismissXhsError(errorOnExit.articleId, errorOnExit.text), [errorOnExit])

  React.useEffect(() => {
    if (record?.payload?.designPrompt !== undefined) {
      setDesignPrompt(record.payload.designPrompt || '')
    }
  }, [record?.id, record?.createdAt])

  const palette = article.xhsPalette ?? DEFAULT_PALETTE
  const author = brand?.author || ''
  const deckStyle = XHS_DECK_STYLES.includes(draft?.deckStyle) ? draft.deckStyle : 'tech'
  const tweaks = { ...DEFAULT_XHS_TWEAKS, ...(draft?.tweaks || {}) }
  const currentPreset = XHS_STYLE_PRESETS.find(p => p.id === (tweaks.preset || 'claude')) || XHS_STYLE_PRESETS[0]
  const themeVars = React.useMemo(
    () => resolveXhsThemeVars({ deckStyle, palette, tweaks }),
    [deckStyle, palette, draft?.tweaks],
  )
  const maxCompareRuns = DERIVE_LIMITS.xhs.maxCompareRuns ?? 4
  const comparedRuns = React.useMemo(
    () => resolveComparedXhsRuns(xhsRuns, comparedRunIds, maxCompareRuns),
    [xhsRuns, comparedRunIds, maxCompareRuns],
  )
  const getRunDisplayPayload = React.useCallback(run => {
    if (!run) return null
    if (run.id === activeRunId && draft) return draft
    const local = deriveDrafts[deriveDraftKey(article.id, 'xhs', run.id)]
    return local?.payload ?? run.payload ?? null
  }, [activeRunId, draft, deriveDrafts, article.id])
  const cards = draft?.cards ?? []
  const safeSelected = Math.min(selectedIndex, Math.max(0, cards.length - 1))
  const lightboxRuns = React.useMemo(
    () => (stageMode === 'compare' && comparedRuns.length > 0 ? comparedRuns : [...xhsRuns].reverse()),
    [stageMode, comparedRuns, xhsRuns],
  )
  const activeLightboxRun = (lightboxRunId && xhsRuns.find(r => r.id === lightboxRunId)) || activeRun
  const lightboxPayload = getRunDisplayPayload(activeLightboxRun) || draft
  const lightboxCards = lightboxPayload?.cards ?? []
  const safeLightbox = lightboxIndex !== null && lightboxCards.length > 0
    ? Math.max(0, Math.min(lightboxIndex, lightboxCards.length - 1))
    : null
  const { mounted: lightboxMounted, closing: lightboxClosing, value: activeLightbox } = usePresenceValue(safeLightbox)
  const lightboxDir = useDirection(activeLightbox ?? 0)
  const lightboxSlideClass = lightboxDir > 0 ? 'ws-slide-next' : lightboxDir < 0 ? 'ws-slide-prev' : 'ws-view-enter'
  const selectedCard = cards[safeSelected] ?? null
  const articleImages = article.articleImages ?? []

  const openLightbox = React.useCallback((index, runId = activeRunId) => {
    setLightboxRunId(runId || activeRunId)
    setLightboxIndex(index)
  }, [activeRunId])

  const closeLightbox = React.useCallback(() => {
    setLightboxIndex(null)
    setLightboxRunId(null)
  }, [])

  React.useEffect(() => {
    setCoverTagInput('')
    setCardPrompt('')
    setCardRefImages([])
    setSelectedElId('root')
    setCollapsedTreeIds(new Set())
  }, [safeSelected])

  // 当在画布上点选元素时，自动展开其所有祖先节点并将图层树滚动到该行
  React.useEffect(() => {
    if (!selectedElId || selectedElId === 'root') return
    const parts = selectedElId.split('.')
    if (parts.length > 1) {
      setCollapsedTreeIds(prev => {
        let changed = false
        const next = new Set(prev)
        for (let i = 1; i < parts.length; i++) {
          const ancestorId = parts.slice(0, i).join('.')
          if (next.has(ancestorId)) {
            next.delete(ancestorId)
            changed = true
          }
        }
        return changed ? next : prev
      })
    }
    const wrapEl = treeWrapRef.current
    if (wrapEl) {
      const targetBtn = wrapEl.querySelector(`[data-tree-id="${selectedElId}"]`)
      if (targetBtn && typeof targetBtn.scrollIntoView === 'function') {
        targetBtn.scrollIntoView({ block: 'nearest' })
      }
    }
  }, [selectedElId])

  React.useEffect(() => {
    if (safeLightbox === null) return undefined
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        closeLightbox()
      } else if (event.key === 'ArrowLeft') {
        setLightboxIndex(i => (i !== null && i > 0 ? i - 1 : i))
      } else if (event.key === 'ArrowRight') {
        setLightboxIndex(i => (i !== null && i < lightboxCards.length - 1 ? i + 1 : i))
      } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && lightboxRuns.length > 1) {
        event.preventDefault()
        const curIdx = lightboxRuns.findIndex(r => r.id === activeLightboxRun?.id)
        const base = curIdx >= 0 ? curIdx : 0
        const nextIdx = event.key === 'ArrowUp'
          ? (base - 1 + lightboxRuns.length) % lightboxRuns.length
          : (base + 1) % lightboxRuns.length
        setLightboxRunId(lightboxRuns[nextIdx].id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [safeLightbox, lightboxCards.length, lightboxRuns, activeLightboxRun?.id, closeLightbox])

  const selectedCardHtml = React.useMemo(() => {
    if (!selectedCard) return ''
    return ensureCardHtml(selectedCard, {
      index: safeSelected,
      total: cards.length,
      author,
      palette,
      deckStyle,
      tweaks,
      designPrompt: draft?.designPrompt || '',
      artDirection: draft?.artDirection || null,
    })
  }, [selectedCard, safeSelected, cards.length, author, palette, deckStyle, draft?.tweaks, draft?.designPrompt, draft?.artDirection])

  // 当选中卡片、选中元素、HTML 或缩放变化时，标注 DOM 并读取计算样式与坐标框
  React.useLayoutEffect(() => {
    const rootEl = artboardRefs.current[safeSelected]
    if (!rootEl) {
      setLayerTree(null)
      setInspector(null)
      return
    }
    annotateArtboardDom(rootEl)
    setLayerTree(buildLayerTree(rootEl))
    setInspector(readElementInspectorState(rootEl, selectedElId))
  }, [safeSelected, selectedElId, selectedCardHtml, selectedCard?.pageCss, draft?.customCss, zoom, stageMode, themeVars])

  const collabXhsActive = Boolean(
    collabWatch
    && collabWatch.task === 'xhs'
    && (!collabWatch.articleId || collabWatch.articleId === article.id),
  )
  const xhsJob = article.xhsJob ?? (collabXhsActive ? {
    stage: 'planning',
    totalCards: 0,
    completedCards: [],
    activeCardIndex: 0,
    message: collabWatch.phase || '正在策划整套小红书笔记文案与每页版式蓝图…',
    collab: true,
  } : null)
  const xhsError = visibleXhsError(article, dismissedXhsErrors)
  const busy = pending === 'derive/xhs'
    || Boolean(xhsJob)
    || Boolean(pending?.startsWith('derive/xhs/card/'))
    || pending === 'derive/xhs/select'
    || pending === 'derive/xhs/delete-run'
    || pending === 'derive/update'
    || pending === 'derive/delete'
    || packing
  const archived = Boolean(article.archivedAt)

  const updateDraft = updater => {
    if (!draft) return
    const next = updater(draft)
    setDeriveDraft(article.id, 'xhs', {
      baseVersion: recordVersion(record),
      payload: next,
    }, activeRunId)
  }

  const updateCard = (idx, patch) => {
    updateDraft(prev => ({
      ...prev,
      cards: prev.cards.map((card, i) => (i === idx ? { ...card, ...patch } : card)),
    }))
  }

  const updateTweaks = patch => {
    updateDraft(prev => ({
      ...prev,
      tweaks: { ...DEFAULT_XHS_TWEAKS, ...(prev.tweaks || {}), ...patch },
    }))
  }

  // 配色主题与版式 HTML 完全正交：切换配色仅更新 --xhs-* CSS 变量，绝不覆盖卡片 HTML
  const switchStylePreset = presetId => {
    updateTweaks({ preset: presetId, accent: '', surface: '', cardBg: '' })
  }

  const appendRefImages = async (fileList, { max, currentCount, setter, label }) => {
    const files = [...(fileList || [])].filter(Boolean)
    if (!files.length) return
    const remaining = Math.max(0, max - currentCount)
    if (remaining <= 0) {
      toast(`${label}最多上传 ${max} 张参考图，请先移除已有图片`, true)
      return
    }
    const added = []
    for (const file of files.slice(0, remaining)) {
      try {
        const dataUrl = await compressReferenceImageFile(file)
        if (dataUrl) added.push(dataUrl)
      } catch (err) {
        toast(err.message || '参考图处理失败', true)
      }
    }
    if (added.length) {
      setter(prev => [...prev, ...added].slice(0, max))
      if (modelSupportsImages === false) {
        toast(`已添加 ${added.length} 张参考图（当前模型不支持识图，建议切换支持视觉的模型）`)
      } else {
        toast(`已添加 ${added.length} 张${label}参考图`)
      }
    }
  }

  const executeRedesignCard = async (index, customPrompt = '', { saveFirst = false, referenceImages = [] } = {}) => {
    if (busy || archived) return
    let targetServerCard = record?.payload?.cards?.[index] || cards[index]
    let expectedDraftCardHash = xhsCardDraftSignature(draftEntry?.payload?.cards?.[index])
    if (saveFirst && draft) {
      const saved = await saveDerivative({ id: article.id, platform: 'xhs', payload: draft, runId: activeRunId })
      if (!saved) return
      const freshRecord = getState().data?.current?.derivatives?.find(item => item.platform === 'xhs') ?? null
      targetServerCard = freshRecord?.payload?.cards?.[index] || targetServerCard
      expectedDraftCardHash = ''
    }
    if (!targetServerCard) return
    const res = await redesignXhsCard({
      id: article.id,
      cardIndex: index,
      cardPrompt: customPrompt,
      referenceImages,
      baseCardHash: cardContentVersion(targetServerCard),
      expectedDraftCardHash,
      runId: activeRunId,
    })
    if (res.ok && !res.collab) {
      setSelectedIndex(index)
      setSelectedElId('root')
      setCardPrompt('')
      setCardRefImages([])
      if (res.localChanged && res.card) {
        setPendingRedesignOffer({ index, card: res.card })
        toast(`第 ${index + 1} 页在等待期间有新修改，已保留你的草稿，可在上方选择采用新版`)
      } else {
        setPendingRedesignOffer(prev => (prev?.index === index ? null : prev))
        toast(`已重设计第 ${index + 1} 页卡片（其余页面保持不变）`)
      }
    }
  }

  const handleRedesignCard = async (index, customPrompt = '', referenceImages = []) => {
    const serverCard = record?.payload?.cards?.[index] || cards[index]
    if (!serverCard || busy || archived) return
    if (hasUnsavedXhsCardDraft(record, draftEntry, index)) {
      setRedesignConfirm({ index, cardPrompt: customPrompt, referenceImages })
      return
    }
    await executeRedesignCard(index, customPrompt, { referenceImages })
  }

  const mutateSelectedElement = mutation => {
    const rootEl = artboardRefs.current[safeSelected]
    if (!rootEl) return
    annotateArtboardDom(rootEl)
    const nextHtml = applyElementMutation(rootEl, selectedElId, mutation)
    if (mutation.type === 'delete-element') {
      setSelectedElId('root')
    }
    updateCard(safeSelected, { html: nextHtml })
  }

  const rebuildCardHtml = (idx, overrideCard = null) => {
    const targetCard = overrideCard || cards[idx]
    if (!targetCard) return
    const freshHtml = synthesizeCardHtml(targetCard, {
      index: idx,
      total: cards.length,
      author,
      palette,
      deckStyle,
      tweaks,
      designPrompt: draft?.designPrompt || '',
      artDirection: draft?.artDirection || null,
    })
    updateCard(idx, { ...(overrideCard || {}), html: freshHtml })
    setSelectedElId('root')
  }

  const rebuildAllCardsHtml = () => {
    if (!cards.length) return
    updateDraft(prev => ({
      ...prev,
      cards: prev.cards.map((card, idx) => ({
        ...card,
        html: synthesizeCardHtml(card, {
          index: idx,
          total: prev.cards.length,
          author,
          palette,
          deckStyle,
          tweaks,
          designPrompt: prev?.designPrompt || '',
          artDirection: prev?.artDirection || null,
        }),
      })),
    }))
    setSelectedElId('root')
    toast('已按 Claude Design 布局重排全部卡片')
  }

  const addTagsFromInput = () => {
    const tokens = tagInput.split(/[\s,，、#]+/).map(t => t.trim()).filter(Boolean)
    if (!tokens.length) return
    updateDraft(prev => {
      const next = [...prev.tags]
      for (const t of tokens) {
        if (!next.includes(t) && next.length < DERIVE_LIMITS.xhs.tags[1]) next.push(t)
      }
      return { ...prev, tags: next }
    })
    setTagInput('')
  }

  const removeTag = tag => {
    updateDraft(prev => ({ ...prev, tags: prev.tags.filter(t => t !== tag) }))
  }

  const addCoverTagsFromInput = () => {
    if (!selectedCard) return
    const maxCoverTags = DERIVE_LIMITS.xhs.coverTags ?? 4
    const tokens = coverTagInput.split(/[\s,，、#]+/).map(t => t.trim()).filter(Boolean)
    if (!tokens.length) return
    const next = [...(selectedCard.tags ?? [])]
    for (const t of tokens) {
      if (!next.includes(t) && next.length < maxCoverTags) next.push(t)
    }
    const nextCard = { ...selectedCard, tags: next }
    rebuildCardHtml(safeSelected, nextCard)
    setCoverTagInput('')
  }

  const applyImageToCard = (imageUrl, caption = '') => {
    const rootEl = artboardRefs.current[safeSelected]
    const framing = selectedCard?.imageFraming || inspector?.imageFraming || undefined
    if (rootEl) {
      annotateArtboardDom(rootEl)
      const nextHtml = applyElementMutation(rootEl, selectedElId, {
        type: 'set-image',
        src: imageUrl,
        caption: caption || selectedCard?.heading || '实拍配图',
        framing,
      })
      updateCard(safeSelected, { imageUrl, html: nextHtml })
    } else {
      const nextCard = { ...selectedCard, imageUrl }
      rebuildCardHtml(safeSelected, nextCard)
    }
  }

  const updateCardImageFraming = patch => {
    if (!selectedCard) return
    const baseFraming = inspector?.imageFraming || selectedCard.imageFraming || {
      fit: 'cover',
      posX: 50,
      posY: 50,
      zoom: 100,
      panX: 0,
      panY: 0,
    }
    const nextFraming = { ...baseFraming, ...patch }
    const rootEl = artboardRefs.current[safeSelected]
    if (rootEl) {
      annotateArtboardDom(rootEl)
      const nextHtml = applyElementMutation(rootEl, selectedElId, {
        type: 'image-framing',
        framing: nextFraming,
      })
      updateCard(safeSelected, { imageFraming: nextFraming, html: nextHtml })
    } else {
      rebuildCardHtml(safeSelected, { ...selectedCard, imageFraming: nextFraming })
    }
  }

  const handleViewportMouseDown = (index, event) => {
    if (event.button !== 0 || canvasTool === 'hand' || spacePressed) return
    const rootEl = artboardRefs.current[index]
    if (!rootEl) return
    const realTarget = resolveShadowTarget(event, rootEl)
    const imgEl = realTarget?.tagName === 'IMG' ? realTarget : null
    if (!imgEl) return

    event.preventDefault()
    if (index !== safeSelected) {
      setSelectedIndex(index)
    }
    annotateArtboardDom(rootEl)
    const cdId = imgEl.getAttribute('data-cd-id') || 'root'
    setSelectedElId(cdId)
    if (inspectorTab === 'notes') {
      setInspectorTab('properties')
    }

    const startX = event.clientX
    const startY = event.clientY
    const startFraming = readDomImageFraming(imgEl) || {
      fit: 'cover',
      posX: 50,
      posY: 50,
      zoom: 100,
      panX: 0,
      panY: 0,
    }
    const imgRect = imgEl.getBoundingClientRect()
    let latestFraming = startFraming
    let moved = false

    const onMouseMove = moveEv => {
      const dx = moveEv.clientX - startX
      const dy = moveEv.clientY - startY
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && !moved) return
      moved = true

      // 往左拖（dx < 0）时，焦点 X 增大（向 100% 移动），从而把图片往左拉、露出右侧人物
      const pctDeltaX = Math.round((-dx / Math.max(80, imgRect.width)) * 100)
      const pctDeltaY = Math.round((-dy / Math.max(80, imgRect.height)) * 100)
      const rawPosX = startFraming.posX + pctDeltaX
      const rawPosY = startFraming.posY + pctDeltaY

      if (startFraming.fit === 'cover' && startFraming.zoom === 100 && startFraming.panX === 0 && startFraming.panY === 0) {
        latestFraming = {
          ...startFraming,
          posX: Math.max(0, Math.min(100, rawPosX)),
          posY: Math.max(0, Math.min(100, rawPosY)),
        }
      } else {
        const artDx = Math.round(dx / Math.max(0.15, zoom))
        const artDy = Math.round(dy / Math.max(0.15, zoom))
        latestFraming = {
          ...startFraming,
          panX: Math.max(-400, Math.min(400, startFraming.panX + artDx)),
          panY: Math.max(-400, Math.min(400, startFraming.panY + artDy)),
        }
      }
      applyDomImageFraming(imgEl, latestFraming)
    }

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      if (!moved) return
      const nextHtml = serializeArtboardHtml(rootEl)
      updateCard(index, { imageFraming: latestFraming, html: nextHtml })
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  const handleLocalImageSelect = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const dataUrl = await compressImageFileToDataUrl(file)
      if (dataUrl) {
        applyImageToCard(dataUrl, file.name.replace(/\.[^.]+$/, ''))
        toast('已将截图嵌入当前卡片画布')
      }
    } catch (err) {
      toast(err.message || '图片处理失败', true)
    }
  }

  const handleSave = async () => {
    if (!draft) return
    const ok = await saveDerivative({ id: article.id, platform: 'xhs', payload: draft, runId: activeRunId })
    if (ok) toast('已保存小红书修改')
  }

  const handleSelectRun = async (runId, { exitCompare = false } = {}) => {
    if (!runId || busy || archived) return
    const target = xhsRuns.find(r => r.id === runId)
    if (runId !== activeRunId) {
      const ok = await selectXhsRun({ id: article.id, runId })
      if (!ok) return
      toast(`已切换至「${target?.styleLabel || '历史版本'}」`)
    }
    setSelectedIndex(0)
    setSelectedElId('root')
    setHistoryPopoverOpen(false)
    if (exitCompare) {
      switchStageMode('grid')
      setInspectorOpen(true)
    }
  }

  const toggleCompareRun = runId => {
    const currentIds = comparedRuns.map(r => r.id)
    if (currentIds.includes(runId)) {
      if (currentIds.length <= 1) {
        toast('对比视图至少需要保留 1 套版本')
        return
      }
      setComparedRunIds(currentIds.filter(id => id !== runId))
      return
    }
    if (currentIds.length >= maxCompareRuns) {
      toast(`同屏最多对比 ${maxCompareRuns} 套风格，请先取消勾选一套`, true)
      return
    }
    setComparedRunIds([...currentIds, runId])
  }

  const downloadRunCard = async (index, targetRun = activeRun, targetPayload = draft) => {
    const targetCards = targetPayload?.cards ?? []
    const card = targetCards[index]
    if (!card || exportingCards) return
    const targetDeckStyle = XHS_DECK_STYLES.includes(targetPayload?.deckStyle) ? targetPayload.deckStyle : 'tech'
    const targetTweaks = { ...DEFAULT_XHS_TWEAKS, ...(targetPayload?.tweaks || {}) }
    setDownloadingCard(`${targetRun?.id ?? 'active'}:${index}`)
    try {
      const { blob, extension } = await renderCardDownload(card, {
        index,
        total: targetCards.length,
        palette,
        author,
        deckStyle: targetDeckStyle,
        tweaks: targetTweaks,
        customCss: targetPayload?.customCss || '',
        designPrompt: targetPayload?.designPrompt || '',
        artDirection: targetPayload?.artDirection || null,
      })
      const num = String(index + 1).padStart(2, '0')
      const styleSuffix = xhsRuns.length > 1 && targetRun?.styleLabel ? `-${safeFileBase(targetRun.styleLabel)}` : ''
      const saved = await downloadBlob(blob, `${safeFileBase(targetPayload.title || article.title)}${styleSuffix}-${num}.${extension}`)
      if (saved?.displayPath) toast(`已保存到 ${saved.displayPath}`)
      else if (saved?.cancelled) toast('已取消保存')
      else if (saved?.method === 'host') toast(`已导出 ${saved.filename}`)
    } catch (err) {
      toast(err.message || '导出图片失败', true)
    } finally {
      setDownloadingCard(null)
    }
  }

  const downloadOneCard = index => downloadRunCard(index, activeRun, draft)

  const downloadRunZip = async (targetRun = activeRun, targetPayload = draft) => {
    const targetCards = targetPayload?.cards ?? []
    if (!targetCards.length || exportingCards) return
    const targetDeckStyle = XHS_DECK_STYLES.includes(targetPayload?.deckStyle) ? targetPayload.deckStyle : 'tech'
    const targetTweaks = { ...DEFAULT_XHS_TWEAKS, ...(targetPayload?.tweaks || {}) }
    setPacking(true)
    setExportingRunId(targetRun?.id ?? 'active')
    try {
      const base = safeFileBase(targetPayload.title || article.title)
      const styleSuffix = xhsRuns.length > 1 && targetRun?.styleLabel ? `-${safeFileBase(targetRun.styleLabel)}` : ''
      const files = new Array(targetCards.length)
      const concurrency = Math.min(3, targetCards.length)
      let cursor = 0
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (cursor < targetCards.length) {
          const i = cursor++
          const { blob, extension } = await renderCardDownload(targetCards[i], {
            index: i,
            total: targetCards.length,
            palette,
            author,
            deckStyle: targetDeckStyle,
            tweaks: targetTweaks,
            customCss: targetPayload?.customCss || '',
            designPrompt: targetPayload?.designPrompt || '',
            artDirection: targetPayload?.artDirection || null,
          })
          const data = new Uint8Array(await blob.arrayBuffer())
          files[i] = { name: `${base}${styleSuffix}-${String(i + 1).padStart(2, '0')}.${extension}`, data }
        }
      }))
      const zipBytes = createZip(files)
      const saved = await downloadBlob(new Blob([zipBytes], { type: 'application/zip' }), `${base}${styleSuffix}-小红书卡片.zip`)
      if (saved?.displayPath) toast(`已打包 ${files.length} 张卡片并保存到 ${saved.displayPath}`)
      else if (saved?.cancelled) toast('已取消保存')
      else toast(`已打包 ${files.length} 张卡片`)
    } catch (err) {
      toast(err.message || '打包卡片失败', true)
    } finally {
      setPacking(false)
      setExportingRunId(null)
    }
  }

  const downloadAllZip = () => downloadRunZip(activeRun, draft)
  const generatingXhs = Boolean(xhsJob) || pending === 'derive/xhs'
  const openNotes = () => {
    setInspectorTab('notes')
    setInspectorOpen(true)
  }

  const titleCount = charCount(draft?.title ?? '')
  const bodyCount = charCount(draft?.body ?? '')
  const baseKinds = safeSelected === 0
    ? ['cover']
    : safeSelected === cards.length - 1
      ? XHS_CARD_KINDS.filter(k => k !== 'cover')
      : XHS_CARD_KINDS.filter(k => k !== 'cover' && k !== 'end')
  const kindOptions = selectedCard && !baseKinds.includes(selectedCard.kind)
    ? [selectedCard.kind, ...baseKinds]
    : baseKinds
  const badgeMax = DERIVE_LIMITS.xhs.badge ?? 20
  const accentMax = DERIVE_LIMITS.xhs.accent ?? 24
  const calloutMax = DERIVE_LIMITS.xhs.callout ?? 48
  const coverTagMax = DERIVE_LIMITS.xhs.coverTags ?? 4
  const isCardPendingAt = (index, card) => Boolean(
    xhsJob
    && xhsJob.stage === 'designing'
    && !card?.html
    && !(xhsJob.completedCards || []).includes(index),
  )
  const isCardActiveAt = index => (
    Array.isArray(xhsJob?.activeCardIndices)
      ? xhsJob.activeCardIndices.includes(index)
      : xhsJob?.activeCardIndex === index
  )
  const lightboxCard = activeLightbox !== null ? lightboxCards[activeLightbox] : null
  const lightboxPending = activeLightbox !== null && lightboxCard
    ? (activeLightboxRun?.id === activeRunId && isCardPendingAt(activeLightbox, lightboxCard))
    : false
  const visibleIndexes = cards.map((_, i) => i)
  const gridCols = fitGrid({ width: 1, count: cards.length }).cols
  const stageGap = (stageMode === 'row' || stageMode === 'compare') && zoom < 0.2 ? 14 : 18

  const animateCanvasTo = React.useCallback((nextZoom, nextPan, animate = false) => {
    stopCanvasAnim()
    const targetZ = Math.round(nextZoom * 100) / 100
    const targetX = Math.round(nextPan.x)
    const targetY = Math.round(nextPan.y)
    if (!animate) {
      zoomRef.current = targetZ
      panRef.current = { x: targetX, y: targetY }
      setZoom(targetZ)
      setPan({ x: targetX, y: targetY })
      return
    }
    const from = { x: panRef.current.x, y: panRef.current.y, zoom: zoomRef.current }
    const to = { x: targetX, y: targetY, zoom: targetZ }
    if (Math.abs(from.x - to.x) < 1 && Math.abs(from.y - to.y) < 1 && Math.abs(from.zoom - to.zoom) < 0.005) {
      setZoom(targetZ)
      setPan({ x: targetX, y: targetY })
      return
    }
    canvasAnimCancelRef.current = animateValues({
      from,
      to,
      onUpdate: frame => {
        const z = Math.round(frame.zoom * 1000) / 1000
        const x = Math.round(frame.x)
        const y = Math.round(frame.y)
        zoomRef.current = z
        panRef.current = { x, y }
        setZoom(z)
        setPan({ x, y })
      },
      onComplete: () => {
        canvasAnimCancelRef.current = null
        zoomRef.current = targetZ
        panRef.current = { x: targetX, y: targetY }
        setZoom(targetZ)
        setPan({ x: targetX, y: targetY })
      },
    })
  }, [stopCanvasAnim])

  const stageModeRef = React.useRef(stageMode)
  stageModeRef.current = stageMode
  const comparedRunsRef = React.useRef(comparedRuns)
  comparedRunsRef.current = comparedRuns

  const fitCanvas = React.useCallback((modeOverride = stageModeRef.current, countOverride = null, { animate = true, revealIndex = null } = {}) => {
    const el = canvasRef.current
    const cw = el?.clientWidth || 960
    const ch = el?.clientHeight || 700
    const padX = 40
    const padTop = 56
    const padBottom = 84
    const availW = Math.max(240, cw - padX * 2)
    const availH = Math.max(220, ch - padTop - padBottom)
    const totalCount = countOverride ?? Math.max(1, cards.length || 3)
    const clampZoom = (v, min, max) => Math.round(Math.max(min, Math.min(max, v)) * 100) / 100

    let nextZoom = 0.22
    let totalW = 0
    let gridCols = 1
    let totalH = 0
    if (modeOverride === 'compare') {
      const rowsList = comparedRunsRef.current
      const rowCount = Math.max(1, rowsList.length)
      const maxCols = Math.max(1, ...rowsList.map(r => getRunDisplayPayload(r)?.cards?.length || 0), cards.length || 3)
      const gap = maxCols >= 6 ? 14 : 18
      const rowHeaderH = 42
      const cardHeadH = 26
      const rowGap = 28
      const filterBarH = xhsRuns.length > 2 ? 42 : 0
      const zW = (availW - Math.max(0, maxCols - 1) * gap) / (maxCols * 1080)
      const zH = (availH - filterBarH - rowCount * (rowHeaderH + cardHeadH) - Math.max(0, rowCount - 1) * rowGap) / (rowCount * 1440)
      nextZoom = clampZoom(Math.min(zW, zH, 0.28), 0.1, 0.42)
      totalW = maxCols * Math.round(1080 * nextZoom) + Math.max(0, maxCols - 1) * gap
      totalH = filterBarH + rowCount * (rowHeaderH + cardHeadH + Math.round(1440 * nextZoom)) + Math.max(0, rowCount - 1) * rowGap
    } else if (modeOverride === 'grid') {
      const grid = fitGrid({ width: availW, count: totalCount })
      nextZoom = grid.zoom
      totalW = grid.totalWidth
      gridCols = grid.cols
    } else {
      const gap = totalCount >= 6 ? 14 : 18
      const zW = (availW - Math.max(0, totalCount - 1) * gap) / (totalCount * 1080)
      const zH = (availH - 64) / 1440
      nextZoom = clampZoom(Math.min(zW, zH, 0.34), 0.11, 0.52)
      totalW = totalCount * Math.round(1080 * nextZoom) + Math.max(0, totalCount - 1) * gap
      totalH = 34 + 26 + Math.round(1440 * nextZoom)
    }
    const nextX = Math.max(24, Math.round((cw - totalW) / 2))
    let nextY = Math.max(padTop, Math.round(padTop + (availH - totalH) / 2))
    if (modeOverride === 'grid') {
      // 大卡片网格顶部对齐，纵向靠平移浏览；缩放后让选中卡片完整落在画布内
      nextY = padTop
      if (revealIndex !== null) {
        const unitH = 30 + Math.round(1440 * nextZoom)
        const rel = 34 + Math.floor(revealIndex / gridCols) * (unitH + 24)
        nextY = Math.min(nextY, ch - 24 - rel - unitH)
        nextY = Math.max(nextY, 16 - rel)
      }
    }
    animateCanvasTo(nextZoom, { x: nextX, y: nextY }, animate)
  }, [cards.length, xhsRuns.length, getRunDisplayPayload, animateCanvasTo])

  const zoomAroundPoint = React.useCallback((rawNextZoom, clientPoint = null, { animate = false } = {}) => {
    const prevZ = zoomRef.current
    const nextZ = Math.round(Math.max(0.1, Math.min(1.2, rawNextZoom)) * 100) / 100
    if (nextZ === prevZ) return
    const el = canvasRef.current
    const rect = el?.getBoundingClientRect()
    const cx = clientPoint && rect ? clientPoint.x - rect.left : (rect ? rect.width / 2 : 480)
    const cy = clientPoint && rect ? clientPoint.y - rect.top : (rect ? rect.height / 2 : 340)
    const prevPan = panRef.current
    const ratio = nextZ / Math.max(0.05, prevZ)
    animateCanvasTo(nextZ, {
      x: Math.round(cx - (cx - prevPan.x) * ratio),
      y: Math.round(cy - (cy - prevPan.y) * ratio),
    }, animate)
  }, [animateCanvasTo])

  // 首次加载卡片、切换稿件/版本、进入阶段 1 规划或变更对比集时自动适配画布居中
  const isPlanningStage = xhsJob?.stage === 'planning'
  const compareKey = stageMode === 'compare' ? comparedRuns.map(r => r.id).join(',') : activeRunId
  const fitKey = `${article.id}:${isPlanningStage ? 'planning' : `${compareKey}:${cards.length > 0 ? cards.length : (xhsJob ? 'job' : 'empty')}`}`
  React.useEffect(() => {
    if (xhsJob && stageMode === 'compare') {
      setStageMode('grid')
    }
  }, [Boolean(xhsJob), stageMode])
  React.useLayoutEffect(() => {
    if (!cards.length && !xhsJob) return
    const raf = window.requestAnimationFrame(() => {
      const targetMode = isPlanningStage ? 'row' : stageModeRef.current
      const targetCount = isPlanningStage ? 3 : (cards.length || 3)
      fitCanvas(targetMode, targetCount, { animate: false })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [fitKey, fitCanvas, isPlanningStage])

  // 网格模式下画布宽度变化（如右侧面板开合）时重新铺满，并让选中卡片保持在可视范围内
  const safeSelectedRef = React.useRef(safeSelected)
  safeSelectedRef.current = safeSelected
  React.useEffect(() => {
    const el = canvasRef.current
    if (!el || stageMode !== 'grid' || typeof ResizeObserver === 'undefined') return undefined
    let lastW = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === lastW) return
      lastW = el.clientWidth
      fitCanvas('grid', null, { animate: true, revealIndex: safeSelectedRef.current })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [stageMode, fitCanvas])

  // 绑定非 passive 滚轮事件：双指滑动直接 rAF 跟手平移，双指捏合 / Ctrl(Cmd)+滚轮 围绕光标平滑缩放
  React.useEffect(() => {
    const el = canvasRef.current
    if (!el) return undefined
    const onWheel = event => {
      if (event.target?.closest?.('.ws-cd-hud-scrollable')) return
      if (!record && !xhsJob) return
      event.preventDefault()
      stopCanvasAnim()
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.008)
        zoomAroundPoint(zoomRef.current * factor, { x: event.clientX, y: event.clientY }, { animate: false })
      } else {
        applyLivePan(panRef.current.x - event.deltaX, panRef.current.y - event.deltaY)
        clearTimeout(wheelCommitTimerRef.current)
        wheelCommitTimerRef.current = setTimeout(() => {
          setPan({ ...panRef.current })
        }, 120)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [record, xhsJob, zoomAroundPoint, stopCanvasAnim, applyLivePan])

  // 快捷键：按住 Space 临时抓手平移，V 选择，H 抓手，+/- 缩放，0 适配画布
  React.useEffect(() => {
    const isTypingTarget = target => Boolean(
      target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable),
    )
    const onKeyDown = event => {
      if (safeLightbox !== null || isTypingTarget(event.target)) return
      if (event.code === 'Space' && !event.repeat) {
        event.preventDefault()
        setSpacePressed(true)
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key === 'v' || event.key === 'V') setCanvasTool('select')
        else if (event.key === 'h' || event.key === 'H') setCanvasTool('hand')
        else if (event.key === '=' || event.key === '+') {
          event.preventDefault()
          zoomAroundPoint(zoomRef.current + 0.05, null, { animate: true })
        } else if (event.key === '-') {
          event.preventDefault()
          zoomAroundPoint(zoomRef.current - 0.05, null, { animate: true })
        } else if (event.key === '0') {
          event.preventDefault()
          fitCanvas(stageMode, null, { animate: true })
        }
      }
    }
    const onKeyUp = event => {
      if (event.code === 'Space') setSpacePressed(false)
    }
    const onBlur = () => setSpacePressed(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [safeLightbox, stageMode, fitCanvas, zoomAroundPoint])

  const handleCanvasMouseDown = event => {
    if (!record && !xhsJob) return
    if (event.target?.closest?.('.ws-cd-hud')) return
    const isHand = canvasTool === 'hand' || spacePressed
    const onEmptyBg = !event.target?.closest?.('.ws-cd-viewport, .ws-cd-card-head, button, input, select, textarea, a')
    const shouldPan = event.button === 1 || (event.button === 0 && (isHand || onEmptyBg))
    if (!shouldPan) return

    event.preventDefault()
    stopCanvasAnim()
    const startX = event.clientX
    const startY = event.clientY
    const startPan = { ...panRef.current }
    let moved = isHand || event.button === 1
    if (moved) setIsPanning(true)

    const onMove = moveEv => {
      const dx = moveEv.clientX - startX
      const dy = moveEv.clientY - startY
      if (!moved) {
        if (Math.hypot(dx, dy) < 3) return
        moved = true
        setIsPanning(true)
      }
      applyLivePan(startPan.x + dx, startPan.y + dy)
    }
    const onUp = () => {
      if (moved) {
        setIsPanning(false)
        setPan({ ...panRef.current })
      }
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const switchStageMode = nextMode => {
    setStageMode(nextMode)
    fitCanvas(nextMode, cards.length, { animate: true })
  }

  const zoomPresets = [0.14, 0.18, 0.22, 0.26, 0.32, 0.45, 0.6, 0.8, 1]
  const roundedZoom = Math.round(zoom * 100) / 100
  const zoomOptions = zoomPresets.some(v => Math.abs(v - roundedZoom) < 0.005)
    ? zoomPresets
    : [...zoomPresets, roundedZoom].sort((a, b) => a - b)

  const renderPromptBar = () => (
    <div className="ws-cd-prompt-bar" aria-label="视觉设计想法">
      <span className="ws-cd-prompt-label">版式</span>
      <div className="ws-style-gallery" role="radiogroup" aria-label="小红书视觉风格模板">
        {DESIGN_PROMPT_CHIPS.map(chip => {
          const active = designPrompt.trim() === chip.value
          return (
            <button
              key={chip.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`ws-style-card ${active ? 'is-on' : ''}`}
              disabled={busy || archived}
              onClick={() => setDesignPrompt(chip.value)}
            >
              <div className="ws-style-thumb-frame">
                <StyleTemplateThumbnail id={chip.id} />
                {active ? (
                  <span className="ws-style-thumb-check">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                  </span>
                ) : null}
              </div>
              <span className="ws-style-card-title">{chip.label}</span>
            </button>
          )
        })}
      </div>
      <span className="ws-cd-prompt-label is-section">设计想法（可选）</span>
      <textarea
        aria-label="设计想法（可选）"
        className="ws-cd-prompt-input"
        rows={3}
        maxLength={DERIVE_LIMITS.xhs.designPrompt}
        placeholder="比如：深色底，大号数字，少用图标。不写就按文章内容自己定。"
        value={designPrompt}
        disabled={busy || archived}
        onChange={e => setDesignPrompt(e.target.value)}
        onPaste={event => {
          const files = extractClipboardImageFiles(event)
          if (files.length) {
            event.preventDefault()
            void appendRefImages(files, { max: DERIVE_LIMITS.xhs.referenceImages, currentCount: deckRefImages.length, setter: setDeckRefImages, label: '整套设计' })
          }
        }}
      />
      <div className="ws-cd-prompt-row">
        <input
          ref={deckRefInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          onChange={event => {
            const files = event.target.files
            void appendRefImages(files, { max: DERIVE_LIMITS.xhs.referenceImages, currentCount: deckRefImages.length, setter: setDeckRefImages, label: '整套设计' })
            event.target.value = ''
          }}
        />
        <button
          type="button"
          className="ws-btn"
          disabled={busy || archived || deckRefImages.length >= DERIVE_LIMITS.xhs.referenceImages}
          onClick={() => deckRefInputRef.current?.click()}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><polyline points="21 15 16 10 5 21" /></svg>
          添加参考图{deckRefImages.length > 0 ? ` ${deckRefImages.length}/${DERIVE_LIMITS.xhs.referenceImages}` : ''}
        </button>
        <span className="ws-cd-vision-hint">{`最多 ${DERIVE_LIMITS.xhs.referenceImages} 张，也可以直接粘贴截图`}</span>
        {designPrompt ? (
          <button type="button" className="ws-link" disabled={busy} onClick={() => setDesignPrompt('')}>
            清空
          </button>
        ) : null}
      </div>
      {deckRefImages.length > 0 ? (
        <div className="ws-cd-ref-strip" aria-label="已上传的整套设计参考图">
          {deckRefImages.map((src, idx) => (
            <div key={`${idx}-${src.slice(-16)}`} className="ws-cd-ref-thumb">
              <img src={src} alt={`参考图 ${idx + 1}`} />
              <button
                type="button"
                className="ws-cd-ref-remove"
                aria-label={`移除第 ${idx + 1} 张参考图`}
                disabled={busy}
                onClick={() => setDeckRefImages(prev => prev.filter((_, i) => i !== idx))}
              >
                ×
              </button>
            </div>
          ))}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
            <span className={`ws-cd-vision-hint ${modelSupportsImages === false ? 'is-warn' : modelSupportsImages === true ? 'is-ok' : ''}`}>
              {modelSupportsImages === false
                ? '当前模型看不了图，生成时会忽略参考图。想用参考图请换一个能识图的模型。'
                : modelSupportsImages === true
                  ? '当前模型能看图，会参考这些图的版式和气质，文字仍按原文。'
                  : '能识图的模型会参考这些图；不能识图的只按文字生成。'}
            </span>
            <button
              type="button"
              className="ws-link"
              style={{ fontSize: '11.5px', alignSelf: 'flex-start' }}
              disabled={busy}
              onClick={() => setDeckRefImages([])}
            >
              清空参考图
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )

  return (
    <section className="ws-xhs-studio" aria-label="小红书图文派生">
      <div className="ws-xhs-studio-main">
        {record && draft ? (
          <div className="ws-cd-topbar ws-derive-bar">
            <button
              ref={historyTriggerRef}
              type="button"
              className={`ws-xe-btn ${historyPopoverOpen ? 'is-on' : ''}`}
              aria-haspopup="menu"
              aria-expanded={historyPopoverOpen}
              onClick={() => setHistoryPopoverOpen(v => !v)}
            >
              <strong>第 {activeRunOrder} 套</strong>
              <span className="ws-xe-muted">· {activeRun?.styleLabel || '当前风格'} · 共 {xhsRuns.length} 套</span>
              <XeIcon d={XE_ICON.chevron} size={14} />
            </button>
            <span className="ws-xe-sep" aria-hidden="true" />

            <button
              ref={paletteTriggerRef}
              type="button"
              className={`ws-xe-btn ${paletteOpen ? 'is-on' : ''}`}
              aria-haspopup="dialog"
              aria-expanded={paletteOpen}
              onClick={() => setPaletteOpen(v => !v)}
            >
              <span className="ws-xe-swatch-dot" style={{ background: currentPreset.accent }} aria-hidden="true" />
              <span>{stageMode === 'compare' ? '当前这套配色：' : '配色：'}{currentPreset.label}</span>
              <XeIcon d={XE_ICON.chevron} size={14} />
            </button>

            <button
              ref={promptTriggerRef}
              type="button"
              className={`ws-xe-btn ${promptPopoverOpen ? 'is-on' : ''}`}
              aria-expanded={promptPopoverOpen}
              disabled={generatingXhs}
              onClick={() => setPromptPopoverOpen(v => !v)}
            >
              <XeIcon d={XE_ICON.layout} />
              {generatingXhs
                ? (xhsJob?.totalCards ? `精绘 ${xhsJob.completedCards?.length || 0}/${xhsJob.totalCards}…` : '正在设计…')
                : '换个风格'}
              {designPrompt.trim() || deckRefImages.length ? <span className="ws-xe-dot" aria-hidden="true" /> : null}
            </button>

            {record?.warnings?.length ? (
              <button
                type="button"
                className="ws-xe-btn is-muted"
                aria-expanded={warningsOpen}
                onClick={() => setWarningsOpen(v => !v)}
              >
                {record.warnings.length} 条建议
              </button>
            ) : null}

            <span className="ws-grow" />

            {dirty ? (
              <>
                <span className="ws-xe-status">有未保存的修改</span>
                <button type="button" className="ws-xe-btn is-muted" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'xhs', activeRunId)}>
                  放弃
                </button>
                <button type="button" className="ws-xe-btn is-primary" disabled={busy || archived} onClick={handleSave}>
                  保存修改
                </button>
              </>
            ) : null}
            <button type="button" className="ws-xe-btn is-outline" onClick={openNotes}>
              笔记文案
            </button>
            <button
              ref={exportTriggerRef}
              type="button"
              className={`ws-xe-btn ${dirty ? 'is-outline' : 'is-primary'}`}
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              onClick={() => setExportMenuOpen(v => !v)}
            >
              {packing ? '打包中…' : '导出'}
              <XeIcon d={XE_ICON.chevron} size={14} />
            </button>
          </div>
        ) : null}

        {record && draft && paletteMounted ? (
          <div
            ref={palettePopoverRef}
            className={`ws-cd-floating-popover ws-xe-palette ws-cd-hud-scrollable${paletteClosing ? ' is-closing' : ''}`}
            role="dialog"
            aria-label="配色"
          >
            <div className="ws-cd-floating-popover-head">
              <strong>配色</strong>
              <button type="button" className="ws-cd-icon-btn" aria-label="关闭" onClick={() => setPaletteOpen(false)}>
                <XeIcon d={XE_ICON.close} size={14} />
              </button>
            </div>
            <div className="ws-cd-floating-popover-body">
              <div className="ws-xe-palette-grid" role="radiogroup" aria-label="全套配色">
                {XHS_STYLE_PRESETS.map(p => {
                  const on = currentPreset.id === p.id
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      title={p.desc}
                      disabled={busy || archived}
                      className={`ws-xe-palette-swatch ${on ? 'is-on' : ''}`}
                      onClick={() => switchStylePreset(p.id)}
                    >
                      <span className="ws-xe-palette-bar" aria-hidden="true">
                        <i style={{ background: p.darkBg }} />
                        <i style={{ background: p.accent }} />
                        <i style={{ background: p.accentSoft }} />
                      </span>
                      <span className="ws-xe-palette-name">{p.label}</span>
                    </button>
                  )
                })}
              </div>
              <details className="ws-xe-palette-tune">
                <summary>整套细调</summary>
                <div className="ws-xe-palette-rows">
                  <div className="ws-cd-prop-row">
                    <span>强调色</span>
                    <div className="ws-cd-color-row">
                      <input
                        type="color"
                        className="ws-cd-color-swatch"
                        value={themeVars['--xhs-accent']}
                        onChange={e => updateTweaks({ accent: e.target.value })}
                      />
                      <div className="ws-cd-swatches">
                        {['#6D3BF2', '#C85A32', '#2563EB', '#059669', '#E11D48', '#D97706'].map(hex => (
                          <button
                            key={hex}
                            type="button"
                            className={`ws-cd-dot ${themeVars['--xhs-accent'].toUpperCase() === hex ? 'is-on' : ''}`}
                            style={{ background: hex }}
                            onClick={() => updateTweaks({ accent: hex })}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>底色</span>
                    <div className="ws-cd-swatches">
                      {[
                        { hex: '#F7F7FA', label: '冷灰白' },
                        { hex: '#FAF7F2', label: '暖米纸' },
                        { hex: '#F6F8FC', label: '极客白' },
                        { hex: '#FFFFFF', label: '纯白' },
                      ].map(item => (
                        <button
                          key={item.hex}
                          type="button"
                          className="ws-btn"
                          style={{ padding: '4px 8px', fontSize: '11px' }}
                          onClick={() => updateTweaks({ surface: item.hex })}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>文字大小</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        type="range"
                        min={0.85}
                        max={1.2}
                        step={0.05}
                        value={tweaks.scale ?? 1}
                        onChange={e => updateTweaks({ scale: Number(e.target.value) })}
                      />
                      <span style={{ minWidth: '40px', textAlign: 'right' }}>{Math.round((tweaks.scale ?? 1) * 100)}%</span>
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>疏密</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        type="range"
                        min={0.8}
                        max={1.15}
                        step={0.05}
                        value={tweaks.density ?? 1}
                        onChange={e => updateTweaks({ density: Number(e.target.value) })}
                      />
                      <span style={{ minWidth: '40px', textAlign: 'right' }}>{Math.round((tweaks.density ?? 1) * 100)}%</span>
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>圆角</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        type="range"
                        min={0}
                        max={32}
                        step={2}
                        value={tweaks.radius ?? 20}
                        onChange={e => updateTweaks({ radius: Number(e.target.value) })}
                      />
                      <span style={{ minWidth: '40px', textAlign: 'right' }}>{tweaks.radius ?? 20}px</span>
                    </div>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>字体</span>
                    <select
                      value={tweaks.font || 'noto'}
                      onChange={e => updateTweaks({ font: e.target.value })}
                    >
                      <option value="noto">Noto Sans SC (现代黑体)</option>
                      <option value="pingfang">PingFang SC (苹方)</option>
                      <option value="serif">Noto Serif SC (杂志宋体)</option>
                      <option value="mono">JetBrains Mono (极客等宽)</option>
                    </select>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>背景装饰</span>
                    <select
                      value={tweaks.decor || 'auto'}
                      onChange={e => {
                        const nextDecor = e.target.value
                        updateTweaks({
                          decor: nextDecor,
                          ...(nextDecor !== 'none' && (tweaks.decorScope || 'smart') === 'none' ? { decorScope: 'smart' } : {}),
                        })
                      }}
                    >
                      {XHS_DECOR_PRESETS.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="ws-cd-prop-row">
                    <span>装饰范围</span>
                    <select
                      value={tweaks.decorScope || 'smart'}
                      onChange={e => updateTweaks({ decorScope: e.target.value })}
                      disabled={(tweaks.decor || 'auto') === 'none'}
                    >
                      {XHS_DECOR_SCOPES.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </details>
            </div>
          </div>
        ) : null}

        {record && draft && exportMenuMounted ? (
          <div
            ref={exportMenuRef}
            className={`ws-xe-menu ws-xe-export-menu${exportMenuClosing ? ' is-closing' : ''}`}
            role="menu"
            aria-label="导出"
          >
            <button
              type="button"
              role="menuitem"
              className="ws-xe-menu-item"
              disabled={busy || exportingCards}
              onClick={() => {
                setExportMenuOpen(false)
                downloadAllZip()
              }}
            >
              <span>
                <strong>下载全部图片（.zip）</strong>
                <span className="ws-xe-menu-sub">{cards.length} 张 1080 × 1440</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ws-xe-menu-item"
              disabled={busy}
              onClick={() => {
                setExportMenuOpen(false)
                copyText(xhsClipboardText(draft), '已复制小红书标题、正文与标签')
              }}
            >
              <span>
                复制笔记文案
                <span className="ws-xe-menu-sub">标题、正文和话题标签</span>
              </span>
            </button>
          </div>
        ) : null}

        {record && draft && promptPopoverMounted ? (
          <div
            ref={promptPopoverRef}
            className={`ws-cd-floating-popover ws-xe-style-pop ws-cd-hud-scrollable${promptPopoverClosing ? ' is-closing' : ''}`}
            role="dialog"
            aria-label="换个风格"
          >
            <div className="ws-cd-floating-popover-head">
              <div>
                <strong>换个风格</strong>
                <div className="ws-xe-menu-sub">选一个版式或写下想法，会另外做一套，不会覆盖现在这套</div>
              </div>
              <button
                type="button"
                className="ws-cd-icon-btn"
                aria-label="关闭"
                onClick={() => setPromptPopoverOpen(false)}
              >
                <XeIcon d={XE_ICON.close} size={14} />
              </button>
            </div>
            <div className="ws-cd-floating-popover-body">
              {renderPromptBar()}
            </div>
            <div className="ws-cd-floating-popover-foot">
              <span className="ws-grow" />
              <button
                type="button"
                className="ws-xe-btn is-outline"
                disabled={busy || archived}
                onClick={() => {
                  setPromptPopoverOpen(false)
                  onGenerate('xhs', undefined, { dirty, record, draft, runId: activeRunId, designPrompt, referenceImages: deckRefImages })
                }}
              >
                按这个风格再做一套
              </button>
            </div>
          </div>
        ) : null}

        {historyPopoverMounted && xhsRuns.length > 0 ? (
          <div
            ref={historyPopoverRef}
            className={`ws-cd-history-popover ws-xe-menu ws-cd-hud-scrollable${historyPopoverClosing ? ' is-closing' : ''}`}
            role="menu"
            aria-label="版本"
          >
            <div className="ws-cd-history-popover-head">
              <strong>生成历史（{xhsRuns.length} / {DERIVE_LIMITS.xhs.maxRuns} 套）</strong>
              <span className="ws-xe-menu-sub">每次生成都会留下，点一下就能切换</span>
            </div>
            <div className="ws-cd-history-list">
              {[...xhsRuns].reverse().map(run => {
                const order = runOrderMap.get(run.id) ?? 1
                const isActive = run.id === activeRunId
                const inCompare = comparedRuns.some(item => item.id === run.id)
                const runPayload = getRunDisplayPayload(run)
                const runHasUnsaved = Boolean(deriveDrafts[deriveDraftKey(article.id, 'xhs', run.id)])
                return (
                  <div key={run.id} className={`ws-cd-history-item ${isActive ? 'is-active' : ''}`}>
                    <button
                      type="button"
                      className="ws-cd-history-item-main"
                      disabled={busy || archived}
                      onClick={() => void handleSelectRun(run.id)}
                    >
                      <div className="ws-cd-history-item-top">
                        <span className="ws-cd-history-seq">#{order}</span>
                        <strong className="ws-cd-history-style">{run.styleLabel || '未命名风格'}</strong>
                        {isActive ? <span className="ws-cd-badge is-active">当前</span> : null}
                        {runHasUnsaved ? <span className="ws-cd-badge is-dirty">未保存</span> : null}
                        {!runHasUnsaved && run.editedAt ? <span className="ws-cd-badge is-edited">改过</span> : null}
                        {run.stale ? <span className="ws-cd-badge is-stale">原文已改</span> : null}
                      </div>
                      <div className="ws-cd-history-item-sub">
                        {formatXhsRunTime(run.createdAt)} · {runPayload?.cards?.length ?? run.cardCount ?? 0} 页
                      </div>
                    </button>
                    <div className="ws-cd-history-item-ops">
                      {xhsRuns.length >= 2 ? (
                        <button
                          type="button"
                          className={`ws-cd-history-compare-btn ${inCompare ? 'is-on' : ''}`}
                          onClick={() => toggleCompareRun(run.id)}
                        >
                          {inCompare ? '已加入' : '加入对比'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="ws-cd-icon-btn"
                        aria-label={`删除第 ${order} 套`}
                        disabled={busy || archived}
                        onClick={() => {
                          setHistoryPopoverOpen(false)
                          setRunDeleteConfirm({ mode: 'single', run })
                        }}
                      >
                        <XeIcon d={XE_ICON.trash} size={14} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="ws-xe-menu-sep" role="separator" />
            {xhsRuns.length >= 2 ? (
              <button
                type="button"
                role="menuitem"
                className="ws-xe-menu-item"
                onClick={() => {
                  setHistoryPopoverOpen(false)
                  switchStageMode('compare')
                }}
              >
                <XeIcon d={XE_ICON.compare} />上下并排对比（{comparedRuns.length} 套）
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              className="ws-xe-menu-item"
              disabled={busy || archived}
              onClick={() => {
                setHistoryPopoverOpen(false)
                rebuildAllCardsHtml()
              }}
            >
              <XeIcon d={XE_ICON.refresh} />按默认模板重排这一套
            </button>
            <button
              type="button"
              role="menuitem"
              className="ws-xe-menu-item"
              disabled={busy || archived}
              onClick={() => {
                setHistoryPopoverOpen(false)
                setPromptPopoverOpen(true)
              }}
            >
              <XeIcon d={XE_ICON.plus} />再做一套
            </button>
            <div className="ws-xe-menu-sep" role="separator" />
            <button
              type="button"
              role="menuitem"
              className="ws-xe-menu-item is-danger"
              disabled={busy || archived}
              onClick={() => {
                setHistoryPopoverOpen(false)
                if (xhsRuns.length > 1) {
                  setRunDeleteConfirm({ mode: 'topbar', run: activeRun })
                } else {
                  onDelete('xhs', { dirty, record })
                }
              }}
            >
              <XeIcon d={XE_ICON.trash} />删除这一套
            </button>
          </div>
        ) : null}

        <div
          ref={canvasRef}
          className={`ws-cd-canvas ${(canvasTool === 'hand' || spacePressed) ? 'is-hand' : ''} ${isPanning ? 'is-panning' : ''}`}
          aria-label="小红书自由设计画布"
          onMouseDown={handleCanvasMouseDown}
        >
          {/* 悬浮通知栈（进度条、冲突提示、排版建议弹层等，不挤压画布空间） */}
          {(archived || (record && !xhsHistorySupported) || pendingRedesignOffer || (dirty && baseChanged && !pendingRedesignOffer) || record?.stale || (xhsError && !xhsJob) || xhsJob || warningsMounted) ? (
            <div className="ws-cd-canvas-notices ws-cd-hud">
              {archived ? <div className="ws-banner is-error"><span>归档稿件不能生成或修改派生，请先恢复。</span></div> : null}

              {record && !xhsHistorySupported ? (
                <div className="ws-banner ws-derive-stale" role="status">
                  <span>检测到 DSH 后台服务仍是旧版本，小红书多版本历史尚未生效。请完全退出 DSH（⌘Q）后重新打开，避免新生成覆盖当前版本。</span>
                </div>
              ) : null}

              {pendingRedesignOffer ? (
                <div className="ws-banner ws-derive-stale" role="status">
                  <span>第 {pendingRedesignOffer.index + 1} 页在重设计期间你继续做了本地编辑，系统已保留你的当前草稿。</span>
                  <div style={{ display: 'inline-flex', gap: '8px', flex: 'none' }}>
                    <button
                      type="button"
                      className="ws-btn is-primary"
                      disabled={busy}
                      onClick={() => {
                        const offer = pendingRedesignOffer
                        setPendingRedesignOffer(null)
                        updateCard(offer.index, offer.card)
                        setSelectedIndex(offer.index)
                        setSelectedElId('root')
                        toast(`已采用第 ${offer.index + 1} 页的新版重设计`)
                      }}
                    >
                      采用新版重设计
                    </button>
                    <button
                      type="button"
                      className="ws-btn"
                      disabled={busy}
                      onClick={() => setPendingRedesignOffer(null)}
                    >
                      保留当前草稿
                    </button>
                  </div>
                </div>
              ) : null}

              {dirty && baseChanged && !pendingRedesignOffer ? (
                <div className="ws-banner ws-derive-stale" role="status">
                  <span>后台小红书内容已更新，当前保留着你的未保存草稿。</span>
                  <button type="button" className="ws-btn" disabled={busy} onClick={() => clearDeriveDraft(article.id, 'xhs', activeRunId)}>
                    放弃本地修改
                  </button>
                </div>
              ) : null}

              {record?.stale ? (
                <div className="ws-banner ws-derive-stale" role="status">
                  <span>母稿已修改，这份小红书笔记可能已过期。</span>
                  <button type="button" className="ws-btn" disabled={busy || archived} onClick={() => onGenerate('xhs', undefined, { dirty, record, draft, runId: activeRunId, designPrompt, referenceImages: deckRefImages })}>
                    按最新母稿生成新版
                  </button>
                </div>
              ) : null}

              {xhsError && !xhsJob ? (
                <div className="ws-banner is-error" role="status">
                  <span>{xhsError}</span>
                  <button type="button" className="ws-cd-icon-btn" aria-label="关闭错误提示" onClick={() => dismissXhsError(article.id, xhsError)}>×</button>
                </div>
              ) : null}

              {xhsJob ? (
                <div className="ws-cd-progress-banner" role="status" aria-live="polite">
                  <div className="ws-cd-progress-head">
                    <strong>{xhsJob.message || '正在设计小红书卡片…'}</strong>
                    <span className="ws-muted">
                      {xhsJob.totalCards > 0
                        ? `${xhsJob.completedCards?.length || 0} / ${xhsJob.totalCards} 页已完成`
                        : '阶段 1 / 2 · 策划版式蓝图'}
                    </span>
                  </div>
                  <div className="ws-cd-progress-track">
                    <div
                      className={`ws-cd-progress-fill ${xhsJob.totalCards > 0 ? '' : 'is-indeterminate'}`}
                      style={xhsJob.totalCards > 0
                        ? { width: `${Math.max(8, Math.round(((xhsJob.completedCards?.length || 0) / xhsJob.totalCards) * 100))}%` }
                        : undefined}
                    />
                  </div>
                </div>
              ) : null}

              {warningsMounted && record?.warnings?.length ? (
                <div className={`ws-cd-warnings-popover ws-cd-hud-scrollable${warningsClosing ? ' is-closing' : ''}`} role="status">
                  <div className="ws-cd-warnings-head">
                    <span>✓ 已生成成功 · 排版微调建议（可选，不影响导出）</span>
                    <button type="button" className="ws-cd-icon-btn" aria-label="关闭建议" onClick={() => setWarningsOpen(false)}>×</button>
                  </div>
                  <ul>
                    {record.warnings.map(w => {
                      const pageMatch = /第\s*(\d+)\s*页/.exec(w)
                      const pageIdx = pageMatch ? Number(pageMatch[1]) - 1 : -1
                      return (
                        <li key={w} style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span>{w}</span>
                          {pageIdx >= 0 && pageIdx < cards.length ? (
                            <button
                              type="button"
                              className="ws-link"
                              style={{ fontSize: '11.5px' }}
                              onClick={() => {
                                setSelectedIndex(pageIdx)
                                setInspectorTab('properties')
                                setInspectorOpen(true)
                                setWarningsOpen(false)
                              }}
                            >
                              定位到第 {pageIdx + 1} 页 →
                            </button>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          {!record || !draft || isPlanningStage ? (
            xhsJob ? (
              <div
                ref={worldRef}
                className="ws-cd-canvas-world"
                style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0)` }}
              >
                <div className="ws-cd-deck-label">
                  <strong>✨ 正在规划整套小红书视觉画布…</strong>
                </div>
                <div className="ws-cd-artboard-stage is-row" aria-label="小红书卡片规划中">
                  {[0, 1, 2].map(idx => {
                    const scaledW = Math.round(1080 * zoom)
                    const scaledH = Math.round(1440 * zoom)
                    return (
                      <div key={idx} className="ws-cd-card-unit" style={{ width: `${scaledW}px` }}>
                        <div className="ws-cd-card-head">
                          <span className="ws-cd-card-title">0{idx + 1} · 规划中</span>
                        </div>
                        <div className="ws-cd-skeleton-card" style={{ width: `${scaledW}px`, height: `${scaledH}px` }}>
                          <div className="ws-cd-skel-line is-short" />
                          <div className="ws-cd-skel-line is-title" />
                          <div className="ws-cd-skel-block" />
                          <div className="ws-cd-skel-status">✨ 正在策划版式蓝图…</div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="ws-cd-empty-canvas">
                <div className="ws-cd-empty-card">
                  <div className="ws-cd-empty-card-head">
                    <h3>做一套小红书图文</h3>
                    <p className="ws-muted ws-small">
                      按文章内容排成 1080 × 1440 的竖版卡片，先选一种版式。
                    </p>
                  </div>
                  {renderPromptBar()}
                  <div className="ws-cd-empty-card-foot">
                    <span className="ws-muted ws-small">生成后可以逐页调整，也能换风格再出一套</span>
                    <button
                      type="button"
                      className="ws-btn is-primary"
                      disabled={busy || archived}
                      onClick={() => onGenerate('xhs', undefined, { dirty: false, record: null, designPrompt, referenceImages: deckRefImages })}
                    >
                      {pending === 'derive/xhs' ? '正在启动…' : '生成小红书图文'}
                    </button>
                  </div>
                </div>
              </div>
            )
          ) : (
            <>
              {/* 右下角悬浮缩放条：网格 / 单行、缩放、适配、抓手状态 */}
              <div className="ws-cd-zoom-pill ws-cd-hud" role="toolbar" aria-label="画布缩放控制" title="按住空格拖动画布">
                {canvasTool === 'hand' ? (
                  <button
                    type="button"
                    className="ws-xe-hand-chip"
                    title="退出抓手，回到选择 (V)"
                    onClick={() => setCanvasTool('select')}
                  >
                    抓手
                    <XeIcon d={XE_ICON.close} size={12} />
                  </button>
                ) : null}
                <div className="ws-xe-seg" role="group" aria-label="排布方式">
                  <button type="button" className={stageMode === 'grid' ? 'is-on' : ''} aria-pressed={stageMode === 'grid'} onClick={() => switchStageMode('grid')}>
                    网格
                  </button>
                  <button type="button" className={stageMode === 'row' ? 'is-on' : ''} aria-pressed={stageMode === 'row'} onClick={() => switchStageMode('row')}>
                    单行
                  </button>
                </div>
                <span className="ws-cd-zoom-divider" />
                <button
                  type="button"
                  title="缩小画布 (-)"
                  aria-label="缩小画布"
                  onClick={() => zoomAroundPoint(zoomRef.current - 0.04, null, { animate: true })}
                >
                  −
                </button>
                <select
                  aria-label="画布缩放比例"
                  value={String(Math.round(zoom * 100) / 100)}
                  onChange={e => zoomAroundPoint(Number(e.target.value), null, { animate: true })}
                >
                  {zoomOptions.map(v => (
                    <option key={v} value={String(v)}>{Math.round(v * 100)}%</option>
                  ))}
                </select>
                <button
                  type="button"
                  title="放大画布 (+)"
                  aria-label="放大画布"
                  onClick={() => zoomAroundPoint(zoomRef.current + 0.04, null, { animate: true })}
                >
                  +
                </button>
                <span className="ws-cd-zoom-divider" />
                <button
                  type="button"
                  title="居中适配全览 (0)"
                  onClick={() => fitCanvas(stageMode, null, { animate: true })}
                >
                  适配
                </button>
              </div>

              {/* 可自由平移的无限画布世界 */}
              <div
                ref={worldRef}
                className="ws-cd-canvas-world"
                style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0)` }}
              >
                {stageMode === 'compare' ? (
                  <div className="ws-cd-compare-stack" aria-label="小红书多风格同屏对比画布">
                    <div className="ws-cd-compare-toolbar">
                      {xhsRuns.length > 2 ? (
                        <>
                          <span className="ws-muted">同屏对比（最多 {maxCompareRuns} 套）：</span>
                          {[...xhsRuns].reverse().map(run => {
                            const order = runOrderMap.get(run.id) ?? 1
                            const on = comparedRuns.some(item => item.id === run.id)
                            return (
                              <button
                                key={run.id}
                                type="button"
                                className={`ws-cd-compare-toggle ${on ? 'is-on' : ''}`}
                                aria-pressed={on}
                                onClick={() => toggleCompareRun(run.id)}
                              >
                                #{order} {run.styleLabel || '未命名'}
                              </button>
                            )
                          })}
                        </>
                      ) : xhsRuns.length === 1 ? (
                        <>
                          <span>现在只有 1 套，点顶部「换个风格」再做一套，就能在这里上下并排对比。</span>
                          <button
                            type="button"
                            className="ws-xe-btn is-outline"
                            disabled={busy || archived}
                            onClick={() => setPromptPopoverOpen(true)}
                          >
                            再做一套
                          </button>
                        </>
                      ) : null}
                      <button type="button" className="ws-xe-btn is-outline" onClick={() => switchStageMode('grid')}>
                        退出对比
                      </button>
                    </div>

                    {comparedRuns.map(run => {
                      const isActiveRun = run.id === activeRunId
                      const runOrder = runOrderMap.get(run.id) ?? 1
                      const runPayload = getRunDisplayPayload(run)
                      if (!runPayload) return null
                      const runCards = runPayload.cards ?? []
                      const runDeckStyle = XHS_DECK_STYLES.includes(runPayload.deckStyle) ? runPayload.deckStyle : 'tech'
                      const runTweaks = { ...DEFAULT_XHS_TWEAKS, ...(runPayload.tweaks || {}) }
                      const runThemeVars = isActiveRun
                        ? themeVars
                        : resolveXhsThemeVars({ deckStyle: runDeckStyle, palette, tweaks: runTweaks })
                      const runHasUnsaved = Boolean(deriveDrafts[deriveDraftKey(article.id, 'xhs', run.id)])
                      const scaledW = Math.round(1080 * zoom)
                      const scaledH = Math.round(1440 * zoom)
                      const isCompactHead = scaledW < 235

                      return (
                        <section
                          key={run.id}
                          className={`ws-cd-compare-row ${isActiveRun ? 'is-active' : ''}`}
                          aria-label={`版本 ${runOrder} · ${run.styleLabel || '未命名风格'}`}
                        >
                          <div className="ws-cd-compare-row-head">
                            <span className="ws-cd-history-seq">#{runOrder}</span>
                            <strong>{run.styleLabel || '未命名风格'}</strong>
                            {isActiveRun ? <span className="ws-cd-badge is-active">当前精修</span> : null}
                            {runHasUnsaved ? <span className="ws-cd-badge is-dirty">未保存</span> : null}
                            {!runHasUnsaved && run.editedAt ? <span className="ws-cd-badge is-edited">已手改</span> : null}
                            {run.stale ? <span className="ws-cd-badge is-stale">母稿已改</span> : null}
                            <span className="ws-muted">
                              《{runPayload.title || article.title || '未命名'}》 · {runCards.length} 页 · {formatXhsRunTime(run.createdAt)}
                            </span>
                            <div className="ws-cd-compare-row-actions">
                              {!isActiveRun ? (
                                <button
                                  type="button"
                                  className="ws-btn is-primary"
                                  disabled={busy || archived}
                                  onClick={() => void handleSelectRun(run.id)}
                                >
                                  设为当前
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy || archived}
                                onClick={() => void handleSelectRun(run.id, { exitCompare: true })}
                              >
                                单行精修
                              </button>
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy}
                                onClick={() => copyText(xhsClipboardText(runPayload), `已复制「${run.styleLabel || `#${runOrder}`}」笔记文案`)}
                              >
                                复制文案
                              </button>
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy || exportingCards}
                                onClick={() => downloadRunZip(run, runPayload)}
                              >
                                {packing && exportingRunId === run.id ? '打包中…' : '导出 .zip'}
                              </button>
                              <button
                                type="button"
                                className="ws-btn"
                                disabled={busy || archived}
                                onClick={() => setRunDeleteConfirm({ mode: 'single', run })}
                              >
                                删除
                              </button>
                            </div>
                          </div>

                          <div
                            className="ws-cd-artboard-stage is-row"
                            style={{ gap: `${stageGap}px` }}
                            role="list"
                            aria-label={`版本 ${runOrder} 卡片列表`}
                          >
                            {runCards.map((card, index) => {
                              const isSelected = isActiveRun && index === safeSelected
                              const isCardRedesigning = isActiveRun && pending === `derive/xhs/card/${index}`
                              const isCardPending = isActiveRun && isCardPendingAt(index, card)
                              const isCardActive = isCardPending && isCardActiveAt(index)
                              const pageNo = String(index + 1).padStart(2, '0')
                              const cardHtml = isCardPending
                                ? ''
                                : ensureCardHtml(card, {
                                  index,
                                  total: runCards.length,
                                  author,
                                  palette,
                                  deckStyle: runDeckStyle,
                                  tweaks: runTweaks,
                                  designPrompt: runPayload.designPrompt || '',
                                  artDirection: runPayload.artDirection || null,
                                })
                              const cardStyleText = isCardPending
                                ? ''
                                : buildCardStyleText({
                                  customCss: runPayload.customCss || '',
                                  pageCss: card.pageCss || '',
                                })

                              return (
                                <div
                                  key={`${run.id}-${index}`}
                                  role="listitem"
                                  className={`ws-cd-card-unit ${isSelected ? 'is-selected' : ''} ${isCompactHead ? 'is-compact' : ''} ${isCardPending ? 'is-pending' : 'ws-cd-card-ready'}`}
                                  style={{ width: `${scaledW}px` }}
                                >
                                  <div
                                    className="ws-cd-card-head"
                                    onDoubleClick={() => {
                                      if (isCardPending) return
                                      openLightbox(index, run.id)
                                    }}
                                    title="双击放大检视并支持 ↑↓ 跨风格对比同页"
                                  >
                                    <span className="ws-cd-card-title" title={`${pageNo} ${card.heading || CARD_KIND_LABELS[card.kind] || card.kind}`}>
                                      {pageNo} {CARD_KIND_LABELS[card.kind] ?? card.kind}{card.heading ? ` · ${card.heading}` : ''}
                                    </span>
                                    <div className="ws-cd-card-actions">
                                      {isActiveRun ? (
                                        <button
                                          type="button"
                                          className="ws-cd-icon-btn"
                                          data-tip="AI 重设计此页"
                                          aria-label={`重设计第 ${index + 1} 页卡片`}
                                          disabled={busy || archived || isCardPending}
                                          onClick={() => handleRedesignCard(index, '')}
                                        >
                                          {isCardRedesigning ? '…' : '✨'}
                                        </button>
                                      ) : null}
                                      <button
                                        type="button"
                                        className="ws-cd-icon-btn"
                                        data-tip="放大对比"
                                        aria-label={`放大版本 ${runOrder} 第 ${index + 1} 页`}
                                        disabled={isCardPending}
                                        onClick={() => openLightbox(index, run.id)}
                                      >
                                        ⤢
                                      </button>
                                      <button
                                        type="button"
                                        className="ws-cd-icon-btn"
                                        data-tip="下载图片"
                                        aria-label={`下载版本 ${runOrder} 第 ${index + 1} 页`}
                                        disabled={isCardPending || exportingCards}
                                        onClick={() => downloadRunCard(index, run, runPayload)}
                                      >
                                        ↓
                                      </button>
                                    </div>
                                  </div>

                                  {isCardPending ? (
                                    <div
                                      className={`ws-cd-skeleton-card ${isCardActive ? 'is-active' : ''}`}
                                      style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                      aria-label={`第 ${index + 1} 页正在精绘`}
                                    >
                                      <span className="ws-cd-skel-badge">{CARD_KIND_LABELS[card.kind] ?? card.kind}</span>
                                      <strong className="ws-cd-skel-heading">{card.heading || `第 ${index + 1} 页`}</strong>
                                      <div className="ws-cd-skel-line is-short" />
                                      <div className="ws-cd-skel-block" />
                                      <div className="ws-cd-skel-status">
                                        {isCardActive ? `✨ 正在精绘第 ${index + 1} 页…` : `排队等待精绘（第 ${index + 1} 页）…`}
                                      </div>
                                    </div>
                                  ) : (
                                    <div
                                      className="ws-cd-viewport"
                                      style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                      onMouseDown={isActiveRun ? (event => handleViewportMouseDown(index, event)) : undefined}
                                      onClick={event => {
                                        if (canvasTool === 'hand' || spacePressed) return
                                        if (!isActiveRun) {
                                          openLightbox(index, run.id)
                                          return
                                        }
                                        const rootEl = artboardRefs.current[index]
                                        if (index !== safeSelected) {
                                          setSelectedIndex(index)
                                        }
                                        if (rootEl) {
                                          annotateArtboardDom(rootEl)
                                          const realTarget = resolveShadowTarget(event, rootEl)
                                          const hit = realTarget?.closest?.('[data-cd-id]') || rootEl
                                          const cdId = hit.getAttribute?.('data-cd-id') || 'root'
                                          setSelectedElId(cdId)
                                        }
                                        if (inspectorTab === 'notes') {
                                          setInspectorTab('properties')
                                        }
                                        setInspectorOpen(true)
                                      }}
                                    >
                                      <div
                                        className="ws-cd-scale-layer"
                                        style={{ transform: `scale(${zoom})` }}
                                      >
                                        <XhsArtboardShadow
                                          html={cardHtml}
                                          fallbackHtml={card?.html ? synthesizeCardHtml(card, {
                                            index,
                                            total: runCards.length,
                                            author,
                                            palette,
                                            deckStyle: runDeckStyle,
                                            tweaks: runTweaks,
                                            designPrompt: runPayload.designPrompt || '',
                                            artDirection: runPayload.artDirection || null,
                                          }) : ''}
                                          decorSvg={renderCardAmbientDecor({
                                            preset: runTweaks.decor || 'auto',
                                            scope: runTweaks.decorScope || 'smart',
                                            cardKind: card.kind,
                                            deckStyle: runDeckStyle,
                                            designPrompt: runPayload.designPrompt || '',
                                            artDirection: runPayload.artDirection || null,
                                          })}
                                          className={resolveArtboardClassName(card)}
                                          themeVars={runThemeVars}
                                          styleText={cardStyleText}
                                          fallbackStyleText={buildCardStyleText({ customCss: runPayload.customCss || '', pageCss: '' })}
                                          onArtboardReady={isActiveRun ? (el => { artboardRefs.current[index] = el }) : undefined}
                                        />
                                        {isSelected && inspector?.rect ? (
                                          <div
                                            className="ws-cd-selection-box"
                                            style={{
                                              left: `${inspector.rect.x}px`,
                                              top: `${inspector.rect.y}px`,
                                              width: `${inspector.rect.width}px`,
                                              height: `${inspector.rect.height}px`,
                                            }}
                                          >
                                            <span className="ws-cd-handle is-tl" />
                                            <span className="ws-cd-handle is-tr" />
                                            <span className="ws-cd-handle is-bl" />
                                            <span className="ws-cd-handle is-br" />
                                          </div>
                                        ) : null}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </section>
                      )
                    })}
                  </div>
                ) : (
                  <>
                    <div
                      className={`ws-cd-artboard-stage is-${stageMode}`}
                      style={{
                        ...(stageMode === 'grid' ? { '--cd-cols': gridCols } : { gap: `${stageGap}px` }),
                      }}
                      role="list"
                      aria-label="小红书卡片画布"
                    >
                      {visibleIndexes.map(index => {
                        const card = cards[index]
                        if (!card) return null
                        const isSelected = index === safeSelected
                        const isCardRedesigning = pending === `derive/xhs/card/${index}`
                        const isCardPending = isCardPendingAt(index, card)
                        const isCardActive = isCardPending && isCardActiveAt(index)
                        const pageNo = String(index + 1).padStart(2, '0')
                        const cardHtml = isCardPending
                          ? ''
                          : ensureCardHtml(card, {
                            index,
                            total: cards.length,
                            author,
                            palette,
                            deckStyle,
                            tweaks,
                            designPrompt: draft?.designPrompt || '',
                            artDirection: draft?.artDirection || null,
                          })
                        const cardStyleText = isCardPending
                          ? ''
                          : buildCardStyleText({
                            customCss: draft?.customCss || '',
                            pageCss: card.pageCss || '',
                          })
                        const scaledW = Math.round(1080 * zoom)
                        const scaledH = Math.round(1440 * zoom)
                        const isCompactHead = scaledW < 235

                        return (
                          <div
                            key={index}
                            role="listitem"
                            className={`ws-cd-card-unit ${isSelected ? 'is-selected' : ''} ${inspectorOpen && !isSelected && !isCardPending ? 'is-dimmed' : ''} ${isCompactHead ? 'is-compact' : ''} ${isCardPending ? 'is-pending' : 'ws-cd-card-ready'}`}
                            style={{ width: `${scaledW}px` }}
                          >
                            <div
                              className="ws-cd-card-head"
                              onDoubleClick={() => {
                                if (isCardPending) return
                                setSelectedIndex(index)
                                openLightbox(index, activeRunId)
                              }}
                              title="双击放大检视"
                            >
                              <span className="ws-cd-card-title" title={`${pageNo} ${card.heading || CARD_KIND_LABELS[card.kind] || card.kind}`}>
                                <b className="ws-cd-card-no">{pageNo}</b> {card.heading || CARD_KIND_LABELS[card.kind] || card.kind}
                              </span>
                              <div className="ws-cd-card-actions">
                                <button
                                  type="button"
                                  className="ws-cd-act-text"
                                  disabled={busy || archived || isCardPending}
                                  onClick={() => handleRedesignCard(index, '')}
                                >
                                  {isCardRedesigning ? '重做中…' : '重做这页'}
                                </button>
                                <button
                                  type="button"
                                  className="ws-cd-icon-btn"
                                  data-tip="放大"
                                  aria-label={`放大第 ${index + 1} 页`}
                                  disabled={isCardPending}
                                  onClick={() => openLightbox(index, activeRunId)}
                                >
                                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>
                                </button>
                                <button
                                  type="button"
                                  className="ws-cd-icon-btn"
                                  data-tip="下载"
                                  aria-label={`下载第 ${index + 1} 页`}
                                  disabled={isCardPending || exportingCards}
                                  onClick={() => downloadOneCard(index)}
                                >
                                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>
                                </button>
                              </div>
                            </div>

                            {isCardPending ? (
                              <div
                                className={`ws-cd-skeleton-card ${isCardActive ? 'is-active' : ''}`}
                                style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                aria-label={`第 ${index + 1} 页正在精绘`}
                              >
                                <span className="ws-cd-skel-badge">{CARD_KIND_LABELS[card.kind] ?? card.kind}</span>
                                <strong className="ws-cd-skel-heading">{card.heading || `第 ${index + 1} 页`}</strong>
                                <div className="ws-cd-skel-line is-short" />
                                <div className="ws-cd-skel-block" />
                                <div className="ws-cd-skel-status">
                                  {isCardActive ? `✨ 正在精绘第 ${index + 1} 页…` : `排队等待精绘（第 ${index + 1} 页）…`}
                                </div>
                              </div>
                            ) : (
                              <div
                                className="ws-cd-viewport"
                                style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
                                onMouseDown={event => handleViewportMouseDown(index, event)}
                                onClick={event => {
                                  if (canvasTool === 'hand' || spacePressed) return
                                  const rootEl = artboardRefs.current[index]
                                  if (index !== safeSelected) {
                                    setSelectedIndex(index)
                                  }
                                  if (rootEl) {
                                    annotateArtboardDom(rootEl)
                                    const realTarget = resolveShadowTarget(event, rootEl)
                                    const hit = realTarget?.closest?.('[data-cd-id]') || rootEl
                                    const cdId = hit.getAttribute?.('data-cd-id') || 'root'
                                    setSelectedElId(cdId)
                                  }
                                  if (inspectorTab === 'notes') {
                                    setInspectorTab('properties')
                                  }
                                  setInspectorOpen(true)
                                }}
                              >
                                <div
                                  className="ws-cd-scale-layer"
                                  style={{ transform: `scale(${zoom})` }}
                                >
                                  <XhsArtboardShadow
                                    html={cardHtml}
                                    fallbackHtml={card?.html ? synthesizeCardHtml(card, {
                                      index,
                                      total: cards.length,
                                      author,
                                      palette,
                                      deckStyle,
                                      tweaks,
                                      designPrompt: draft?.designPrompt || '',
                                      artDirection: draft?.artDirection || null,
                                    }) : ''}
                                    decorSvg={renderCardAmbientDecor({
                                      preset: tweaks.decor || 'auto',
                                      scope: tweaks.decorScope || 'smart',
                                      cardKind: card.kind,
                                      deckStyle,
                                      designPrompt: draft?.designPrompt || '',
                                      artDirection: draft?.artDirection || null,
                                    })}
                                    className={resolveArtboardClassName(card)}
                                    themeVars={themeVars}
                                    styleText={cardStyleText}
                                    fallbackStyleText={buildCardStyleText({ customCss: draft?.customCss || '', pageCss: '' })}
                                    onArtboardReady={el => { artboardRefs.current[index] = el }}
                                  />
                                  {isSelected && inspector?.rect ? (
                                    <div
                                      className="ws-cd-selection-box"
                                      style={{
                                        left: `${inspector.rect.x}px`,
                                        top: `${inspector.rect.y}px`,
                                        width: `${inspector.rect.width}px`,
                                        height: `${inspector.rect.height}px`,
                                      }}
                                    >
                                      <span className="ws-cd-handle is-tl" />
                                      <span className="ws-cd-handle is-tr" />
                                      <span className="ws-cd-handle is-bl" />
                                      <span className="ws-cd-handle is-br" />
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {record && draft ? (
        <div className={`ws-cd-inspector-shell${inspectorOpen ? '' : ' is-collapsed'}`} aria-hidden={!inspectorOpen || undefined} inert={!inspectorOpen ? '' : undefined}>
        <aside className="ws-cd-inspector is-docked" aria-label="画布属性与代码检查器">
          <SlidingTabs activeKey={inspectorTab} className="ws-cd-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={inspectorTab === 'properties'}
              className={`ws-cd-tab ${inspectorTab === 'properties' ? 'is-on' : ''}`}
              onClick={() => setInspectorTab('properties')}
            >
              Properties
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inspectorTab === 'code'}
              className={`ws-cd-tab ${inspectorTab === 'code' ? 'is-on' : ''}`}
              onClick={() => setInspectorTab('code')}
            >
              Code
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inspectorTab === 'notes'}
              className={`ws-cd-tab ${inspectorTab === 'notes' ? 'is-on' : ''}`}
              onClick={() => setInspectorTab('notes')}
            >
              笔记文案
            </button>
            <span className="ws-grow" />
            <button
              type="button"
              className="ws-cd-icon-btn"
              title="收起右侧检查器"
              aria-label="收起右侧检查器"
              onClick={() => setInspectorOpen(false)}
            >
              ×
            </button>
          </SlidingTabs>

            <div className="ws-cd-inspector-body ws-view-enter" key={inspectorTab}>
              {inspectorTab === 'properties' && selectedCard ? (
                <>
                  <div className="ws-cd-tree-section">
                    <div className="ws-cd-tree-head">
                      <span>图层结构 (Layers)</span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                        {collapsedTreeIds.size > 0 ? (
                          <button
                            type="button"
                            className="ws-link"
                            style={{ fontSize: '11px' }}
                            onClick={() => setCollapsedTreeIds(new Set())}
                          >
                            展开全部
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="ws-link"
                          style={{ fontSize: '11px' }}
                          onClick={() => setTallTree(v => !v)}
                        >
                          {tallTree ? '收起高度' : '展开大图层'}
                        </button>
                      </div>
                    </div>
                    <div
                      ref={treeWrapRef}
                      className={`ws-cd-tree-wrap ${tallTree ? 'is-tall' : ''}`}
                      aria-label="DOM 图层树"
                    >
                      {renderLayerTreeNodes(
                        layerTree,
                        selectedElId,
                        id => setSelectedElId(id),
                        collapsedTreeIds,
                        id => setCollapsedTreeIds(prev => {
                          const next = new Set(prev)
                          if (next.has(id)) next.delete(id)
                          else next.add(id)
                          return next
                        }),
                      )}
                    </div>
                  </div>

                  <div className="ws-cd-sec">
                    <div className="ws-cd-sec-head">
                      <span>第 {safeSelected + 1} 页版式与组件</span>
                      <button
                        type="button"
                        className="ws-link"
                        onClick={() => rebuildCardHtml(safeSelected)}
                      >
                        按版式重排 HTML
                      </button>
                    </div>
                    <div className="ws-cd-prop-row">
                      <span>页面版式</span>
                      <select
                        aria-label="页面版式"
                        value={selectedCard.kind}
                        disabled={safeSelected === 0}
                        onChange={event => {
                          const nextKind = event.target.value
                          const nextCard = { ...selectedCard, kind: nextKind }
                          rebuildCardHtml(safeSelected, nextCard)
                        }}
                      >
                        {kindOptions.map(k => (
                          <option key={k} value={k}>{CARD_KIND_LABELS[k] ?? k}</option>
                        ))}
                      </select>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      <button type="button" className="ws-btn" style={{ fontSize: '11px', padding: '4px 8px' }} onClick={() => mutateSelectedElement({ type: 'insert-element', preset: 'text' })}>+ 文本</button>
                      <button type="button" className="ws-btn" style={{ fontSize: '11px', padding: '4px 8px' }} onClick={() => mutateSelectedElement({ type: 'insert-element', preset: 'pill' })}>+ 胶囊</button>
                      <button type="button" className="ws-btn" style={{ fontSize: '11px', padding: '4px 8px' }} onClick={() => mutateSelectedElement({ type: 'insert-element', preset: 'slot' })}>+ 截图位</button>
                      <button type="button" className="ws-btn" style={{ fontSize: '11px', padding: '4px 8px' }} onClick={() => mutateSelectedElement({ type: 'insert-element', preset: 'callout' })}>+ 结论框</button>
                      {selectedElId !== 'root' ? (
                        <button
                          type="button"
                          className="ws-btn"
                          style={{ fontSize: '11px', padding: '4px 8px', color: 'var(--bad)' }}
                          onClick={() => mutateSelectedElement({ type: 'delete-element' })}
                        >
                          删除元素
                        </button>
                      ) : null}
                    </div>
                    <div className="ws-cd-redesign-box">
                      <span className="ws-muted" style={{ fontSize: '11px' }}>只重设计第 {safeSelected + 1} 页（其他页的未保存修改不受影响；若本页有未保存修改会先提示确认）</span>
                      <div className="ws-cd-redesign-row">
                        <input
                          type="text"
                          aria-label="单页重设计想法"
                          maxLength={DERIVE_LIMITS.xhs.designPrompt}
                          placeholder="输入想法或直接粘贴参考图，如：改成左右对比表…"
                          value={cardPrompt}
                          disabled={busy || archived}
                          onChange={e => setCardPrompt(e.target.value)}
                          onPaste={event => {
                            const files = extractClipboardImageFiles(event)
                            if (files.length) {
                              event.preventDefault()
                              void appendRefImages(files, { max: 2, currentCount: cardRefImages.length, setter: setCardRefImages, label: '单页重设计' })
                            }
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleRedesignCard(safeSelected, cardPrompt, cardRefImages)
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="ws-btn is-primary"
                          style={{ fontSize: '11px', padding: '5px 10px', whiteSpace: 'nowrap' }}
                          disabled={busy || archived}
                          onClick={() => handleRedesignCard(safeSelected, cardPrompt, cardRefImages)}
                        >
                          {pending === `derive/xhs/card/${safeSelected}` ? '重设计中…' : '✨ 重设计此页'}
                        </button>
                      </div>
                      <div className="ws-cd-redesign-tools">
                        <input
                          ref={cardRefInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          multiple
                          hidden
                          onChange={event => {
                            const files = event.target.files
                            void appendRefImages(files, { max: 2, currentCount: cardRefImages.length, setter: setCardRefImages, label: '单页重设计' })
                            event.target.value = ''
                          }}
                        />
                        <button
                          type="button"
                          className="ws-btn"
                          style={{ fontSize: '11px', padding: '3px 8px' }}
                          disabled={busy || archived || cardRefImages.length >= 2}
                          onClick={() => cardRefInputRef.current?.click()}
                          title="上传本页参考图（最多 2 张，也可在上方输入框直接粘贴截图）"
                        >
                          🖼 传参考图{cardRefImages.length > 0 ? ` (${cardRefImages.length}/2)` : ''}
                        </button>
                        {cardRefImages.length > 0 ? (
                          <button
                            type="button"
                            className="ws-link"
                            style={{ fontSize: '11px' }}
                            disabled={busy}
                            onClick={() => setCardRefImages([])}
                          >
                            清空
                          </button>
                        ) : (
                          <span className="ws-muted" style={{ fontSize: '11px' }}>支持上传或粘贴截图模仿版式</span>
                        )}
                      </div>
                      {cardRefImages.length > 0 ? (
                        <>
                          <div className="ws-cd-ref-strip is-compact" aria-label="已上传的单页重设计参考图">
                            {cardRefImages.map((src, idx) => (
                              <div key={`${idx}-${src.slice(-16)}`} className="ws-cd-ref-thumb">
                                <img src={src} alt={`单页参考图 ${idx + 1}`} />
                                <button
                                  type="button"
                                  className="ws-cd-ref-remove"
                                  aria-label={`移除第 ${idx + 1} 张单页参考图`}
                                  disabled={busy}
                                  onClick={() => setCardRefImages(prev => prev.filter((_, i) => i !== idx))}
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                          </div>
                          {modelSupportsImages === false ? (
                            <span className="ws-cd-vision-hint is-warn">
                              ⚠ 当前模型不支持识图，重设计时将忽略参考图（请切换多模态模型）
                            </span>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </div>

                  {inspector ? (
                    <>
                      <div className="ws-cd-sec">
                        <div className="ws-cd-sec-head">
                          <span>Text</span>
                          <span className="ws-muted" style={{ fontWeight: 400 }}>{inspector.tagName}</span>
                        </div>

                        {inspector.kind === 'text' ? (
                          <div className="ws-cd-prop-row">
                            <span>Content</span>
                            <textarea
                              rows={2}
                              aria-label="选中元素文本内容"
                              value={inspector.text}
                              onChange={e => mutateSelectedElement({ type: 'text', value: e.target.value })}
                            />
                          </div>
                        ) : null}

                        <div className="ws-cd-prop-row">
                          <span>Text style</span>
                          <select
                            defaultValue="custom"
                            onChange={e => {
                              const preset = TEXT_STYLE_PRESETS.find(p => p.id === e.target.value)
                              if (preset && preset.id !== 'custom') {
                                const patch = {
                                  fontSize: preset.fontSize,
                                  fontWeight: preset.fontWeight,
                                  lineHeight: preset.lineHeight,
                                }
                                if (preset.fontFamily) patch.fontFamily = preset.fontFamily
                                mutateSelectedElement({ type: 'style', styles: patch })
                              }
                            }}
                          >
                            {TEXT_STYLE_PRESETS.map(p => (
                              <option key={p.id} value={p.id}>{p.label}</option>
                            ))}
                          </select>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Font</span>
                          <select
                            value={
                              inspector.styles.fontFamily.includes('Serif') || inspector.styles.fontFamily.includes('Song')
                                ? 'serif'
                                : inspector.styles.fontFamily.includes('Mono')
                                  ? 'mono'
                                  : inspector.styles.fontFamily.includes('PingFang')
                                    ? 'pingfang'
                                    : 'noto'
                            }
                            onChange={e => mutateSelectedElement({ type: 'style', styles: { fontFamily: FONT_FAMILIES[e.target.value] } })}
                          >
                            <option value="noto">Noto Sans SC</option>
                            <option value="pingfang">PingFang SC</option>
                            <option value="serif">Noto Serif SC (宋体)</option>
                            <option value="mono">JetBrains Mono</option>
                          </select>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Weight</span>
                          <select
                            value={inspector.styles.fontWeight}
                            onChange={e => mutateSelectedElement({ type: 'style', styles: { fontWeight: e.target.value } })}
                          >
                            <option value="400">Regular (400)</option>
                            <option value="500">Medium (500)</option>
                            <option value="600">SemiBold (600)</option>
                            <option value="700">Bold (700)</option>
                            <option value="800">ExtraBold (800)</option>
                            <option value="900">Black (900)</option>
                          </select>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Size (px)</span>
                          <input
                            type="number"
                            min={12}
                            max={120}
                            value={inspector.styles.fontSize}
                            onChange={e => mutateSelectedElement({ type: 'style', styles: { fontSize: `${e.target.value}px` } })}
                          />
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Spacing</span>
                          <div className="ws-cd-prop-pair">
                            <input
                              type="text"
                              title="行高 Line Height"
                              placeholder="行高 1.4"
                              value={inspector.styles.lineHeight}
                              onChange={e => mutateSelectedElement({ type: 'style', styles: { lineHeight: e.target.value } })}
                            />
                            <input
                              type="text"
                              title="字距 Letter Spacing"
                              placeholder="字距 normal"
                              value={inspector.styles.letterSpacing}
                              onChange={e => mutateSelectedElement({ type: 'style', styles: { letterSpacing: e.target.value } })}
                            />
                          </div>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Color</span>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div className="ws-cd-color-row">
                              <input
                                type="color"
                                className="ws-cd-color-swatch"
                                value={/^#[0-9A-F]{6}$/i.test(inspector.styles.color) ? inspector.styles.color : '#0A0A0A'}
                                onChange={e => mutateSelectedElement({ type: 'style', styles: { color: e.target.value } })}
                              />
                              <input
                                type="text"
                                value={inspector.styles.color}
                                onChange={e => mutateSelectedElement({ type: 'style', styles: { color: e.target.value } })}
                              />
                            </div>
                            <div className="ws-cd-swatches">
                              {QUICK_TEXT_COLORS.map(hex => (
                                <button
                                  key={hex}
                                  type="button"
                                  className={`ws-cd-dot ${inspector.styles.color.toUpperCase() === hex ? 'is-on' : ''}`}
                                  style={{ background: hex }}
                                  title={hex}
                                  onClick={() => mutateSelectedElement({ type: 'style', styles: { color: hex } })}
                                />
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Align</span>
                          <SlidingTabs activeKey={inspector.styles.textAlign} className="ws-cd-seg">
                            {[
                              { id: 'left', label: '左' },
                              { id: 'center', label: '中' },
                              { id: 'right', label: '右' },
                              { id: 'justify', label: '两端' },
                            ].map(al => (
                              <button
                                key={al.id}
                                type="button"
                                className={inspector.styles.textAlign === al.id ? 'is-on' : ''}
                                onClick={() => mutateSelectedElement({ type: 'style', styles: { textAlign: al.id } })}
                              >
                                {al.label}
                              </button>
                            ))}
                          </SlidingTabs>
                        </div>
                      </div>

                      <div className="ws-cd-sec">
                        <div className="ws-cd-sec-head"><span>Size</span></div>
                        <div className="ws-cd-prop-row">
                          <span>Width</span>
                          <div className="ws-cd-prop-pair">
                            <input
                              type="text"
                              value={inspector.styles.width}
                              onChange={e => mutateSelectedElement({ type: 'style', styles: { width: e.target.value } })}
                            />
                            <select
                              value={inspector.styles.widthMode}
                              onChange={e => mutateSelectedElement({ type: 'size-mode', axis: 'width', mode: e.target.value, value: inspector.styles.width })}
                            >
                              <option value="hug">Hug</option>
                              <option value="fill">Fill (100%)</option>
                              <option value="fixed">Fixed</option>
                            </select>
                          </div>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Height</span>
                          <div className="ws-cd-prop-pair">
                            <input
                              type="text"
                              value={inspector.styles.height}
                              onChange={e => mutateSelectedElement({ type: 'style', styles: { height: e.target.value } })}
                            />
                            <select
                              value={inspector.styles.heightMode}
                              onChange={e => mutateSelectedElement({ type: 'size-mode', axis: 'height', mode: e.target.value, value: inspector.styles.height })}
                            >
                              <option value="hug">Hug</option>
                              <option value="fill">Fill (100%)</option>
                              <option value="fixed">Fixed</option>
                            </select>
                          </div>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Grow</span>
                          <select
                            value={String(inspector.styles.flexGrow || '0')}
                            onChange={e => mutateSelectedElement({ type: 'style', styles: { flexGrow: e.target.value, flex: e.target.value === '1' ? '1' : '' } })}
                          >
                            <option value="0">0 (按内容高度)</option>
                            <option value="1">1 (自动纵向撑满防留白)</option>
                          </select>
                        </div>
                      </div>

                      <div className="ws-cd-sec">
                        <div className="ws-cd-sec-head"><span>Layout</span></div>
                        <div className="ws-cd-prop-row">
                          <span>Padding</span>
                          <input
                            type="text"
                            placeholder="如 24px 28px"
                            value={inspector.styles.padding}
                            onChange={e => mutateSelectedElement({ type: 'style', styles: { padding: e.target.value } })}
                          />
                        </div>
                        <div className="ws-cd-prop-row">
                          <span>Gap</span>
                          <input
                            type="text"
                            placeholder="如 16px"
                            value={inspector.styles.gap}
                            onChange={e => mutateSelectedElement({ type: 'style', styles: { gap: e.target.value } })}
                          />
                        </div>
                      </div>

                      <div className="ws-cd-sec">
                        <div className="ws-cd-sec-head"><span>Appearance</span></div>
                        <div className="ws-cd-prop-row">
                          <span>Fill</span>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div className="ws-cd-color-row">
                              <input
                                type="color"
                                className="ws-cd-color-swatch"
                                value={/^#[0-9A-F]{6}$/i.test(inspector.styles.backgroundColor) ? inspector.styles.backgroundColor : '#FFFFFF'}
                                onChange={e => mutateSelectedElement({ type: 'style', styles: { backgroundColor: e.target.value } })}
                              />
                              <input
                                type="text"
                                placeholder="None"
                                value={inspector.styles.backgroundColor || 'None'}
                                onChange={e => {
                                  const v = e.target.value.trim()
                                  mutateSelectedElement({ type: 'style', styles: { backgroundColor: v === 'None' ? 'transparent' : v } })
                                }}
                              />
                              <button
                                type="button"
                                className="ws-link"
                                onClick={() => mutateSelectedElement({ type: 'style', styles: { backgroundColor: 'transparent' } })}
                              >
                                None
                              </button>
                            </div>
                            <div className="ws-cd-swatches">
                              {QUICK_FILL_COLORS.map(hex => (
                                <button
                                  key={hex}
                                  type="button"
                                  className={`ws-cd-dot ${inspector.styles.backgroundColor.toUpperCase() === hex ? 'is-on' : ''}`}
                                  style={{ background: hex }}
                                  title={hex}
                                  onClick={() => mutateSelectedElement({ type: 'style', styles: { backgroundColor: hex } })}
                                />
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Opacity</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={inspector.styles.opacity}
                              onChange={e => mutateSelectedElement({ type: 'style', styles: { opacity: String(Number(e.target.value) / 100) } })}
                            />
                            <span style={{ minWidth: '36px', textAlign: 'right' }}>{inspector.styles.opacity}%</span>
                          </div>
                        </div>

                        <div className="ws-cd-prop-row">
                          <span>Radius (px)</span>
                          <input
                            type="number"
                            min={0}
                            max={120}
                            value={inspector.styles.borderRadius}
                            onChange={e => mutateSelectedElement({ type: 'style', styles: { borderRadius: `${e.target.value}px` } })}
                          />
                        </div>
                      </div>
                    </>
                  ) : null}

                  <div className="ws-cd-sec">
                    <div className="ws-cd-sec-head">
                      <span>配图 / 截图位嵌入</span>
                      {selectedCard.imageUrl || inspector?.imageSrc ? (
                        <button
                          type="button"
                          className="ws-link"
                          onClick={() => applyImageToCard('')}
                        >
                          移除配图
                        </button>
                      ) : null}
                    </div>
                    {articleImages.length > 0 ? (
                      <div className="ws-derive-img-options">
                        {articleImages.map((img, idx) => {
                          const active = selectedCard.imageUrl === img.url || inspector?.imageSrc === img.url
                          return (
                            <button
                              key={`${img.url}-${idx}`}
                              type="button"
                              className={`ws-derive-img-btn ${active ? 'is-on' : ''}`}
                              title={img.caption || img.url}
                              onClick={() => applyImageToCard(active ? '' : img.url, img.caption)}
                            >
                              <img src={apiUrl(img.url)} alt={img.caption || '文章配图'} />
                              <span>{img.caption || (img.kind === 'cover' ? '文章封面' : '文内配图')}</span>
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                    <div className="ws-derive-img-actions">
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        hidden
                        onChange={handleLocalImageSelect}
                      />
                      <button type="button" className="ws-btn" onClick={() => imageInputRef.current?.click()}>
                        上传本地截图
                      </button>
                      <span className="ws-derive-img-status">
                        {selectedCard.imageUrl ? '已绑定配图（可直接在画布上按住图片左右拖拽）' : '点击画布截图位或上方图片一键嵌入'}
                      </span>
                    </div>

                    {selectedCard.imageUrl || inspector?.imageSrc ? (() => {
                      const activeImageSrc = inspector?.imageSrc || selectedCard.imageUrl || ''
                      const activeFraming = inspector?.imageFraming || selectedCard.imageFraming || {
                        fit: 'cover',
                        posX: 50,
                        posY: 50,
                        zoom: 100,
                        panX: 0,
                        panY: 0,
                      }
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '6px', paddingTop: '10px', borderTop: '1px dashed var(--line)' }}>
                          <div className="ws-cd-sec-head">
                            <span>插图构图与剪裁</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              {activeImageSrc ? (
                                <button
                                  type="button"
                                  className="ws-btn is-primary"
                                  style={{ fontSize: '11px', padding: '2px 9px', minHeight: '24px' }}
                                  onClick={() => setCropImageSrc(apiUrl(activeImageSrc))}
                                >
                                  ✂️ 剪裁图片
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="ws-link"
                                onClick={() => updateCardImageFraming({ fit: 'cover', posX: 50, posY: 50, zoom: 100, panX: 0, panY: 0 })}
                              >
                                重置居中
                              </button>
                            </div>
                          </div>

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                            <button
                              type="button"
                              className="ws-btn"
                              style={{ fontSize: '11px', padding: '3px 8px' }}
                              onClick={() => updateCardImageFraming({ fit: 'cover', posX: 0, panX: 0 })}
                            >
                              露最左 (0%)
                            </button>
                            <button
                              type="button"
                              className="ws-btn"
                              style={{ fontSize: '11px', padding: '3px 8px' }}
                              onClick={() => updateCardImageFraming({ fit: 'cover', posX: 50, panX: 0 })}
                            >
                              居中 (50%)
                            </button>
                            <button
                              type="button"
                              className="ws-btn"
                              style={{ fontSize: '11px', padding: '3px 8px' }}
                              onClick={() => updateCardImageFraming({ fit: 'cover', posX: 85, panX: 0 })}
                            >
                              往左拉·露右侧人物 (85%)
                            </button>
                            <button
                              type="button"
                              className="ws-btn"
                              style={{ fontSize: '11px', padding: '3px 8px' }}
                              onClick={() => updateCardImageFraming({ fit: 'cover', posX: 100, panX: 0 })}
                            >
                              露最右 (100%)
                            </button>
                            <button
                              type="button"
                              className="ws-btn"
                              style={{ fontSize: '11px', padding: '3px 8px' }}
                              onClick={() => updateCardImageFraming({ fit: 'contain', zoom: 100, panX: 0, panY: 0 })}
                            >
                              完整不裁切
                            </button>
                          </div>

                          <div className="ws-cd-prop-row">
                            <span>裁切模式</span>
                            <select
                              aria-label="插图裁切模式"
                              value={activeFraming.fit}
                              onChange={e => updateCardImageFraming({ fit: e.target.value })}
                            >
                              <option value="cover">填满框体 (Cover · 可左右拉动露人像)</option>
                              <option value="contain">完整显示全图 (Contain · 不裁切)</option>
                              <option value="fill">拉伸铺满 (Fill)</option>
                            </select>
                          </div>

                          <div className="ws-cd-prop-row">
                            <span>左右焦点</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <input
                                type="range"
                                aria-label="插图左右位置"
                                min={0}
                                max={100}
                                value={activeFraming.posX}
                                onChange={e => updateCardImageFraming({ posX: Number(e.target.value) })}
                              />
                              <span style={{ minWidth: '40px', textAlign: 'right' }}>{activeFraming.posX}%</span>
                            </div>
                          </div>

                          <div className="ws-cd-prop-row">
                            <span>上下焦点</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <input
                                type="range"
                                aria-label="插图上下位置"
                                min={0}
                                max={100}
                                value={activeFraming.posY}
                                onChange={e => updateCardImageFraming({ posY: Number(e.target.value) })}
                              />
                              <span style={{ minWidth: '40px', textAlign: 'right' }}>{activeFraming.posY}%</span>
                            </div>
                          </div>

                          <div className="ws-cd-prop-row">
                            <span>画面缩放</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <input
                                type="range"
                                aria-label="插图缩放比例"
                                min={60}
                                max={200}
                                step={5}
                                value={activeFraming.zoom}
                                onChange={e => updateCardImageFraming({ zoom: Number(e.target.value) })}
                              />
                              <span style={{ minWidth: '40px', textAlign: 'right' }}>{activeFraming.zoom}%</span>
                            </div>
                          </div>

                          <div className="ws-cd-prop-row">
                            <span>水平平移</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <input
                                type="range"
                                aria-label="插图水平平移像素"
                                min={-300}
                                max={300}
                                step={4}
                                value={activeFraming.panX}
                                onChange={e => updateCardImageFraming({ panX: Number(e.target.value) })}
                              />
                              <span style={{ minWidth: '46px', textAlign: 'right' }}>{activeFraming.panX}px</span>
                            </div>
                          </div>

                          <div className="ws-cd-prop-row">
                            <span>垂直平移</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <input
                                type="range"
                                aria-label="插图垂直平移像素"
                                min={-300}
                                max={300}
                                step={4}
                                value={activeFraming.panY}
                                onChange={e => updateCardImageFraming({ panY: Number(e.target.value) })}
                              />
                              <span style={{ minWidth: '46px', textAlign: 'right' }}>{activeFraming.panY}px</span>
                            </div>
                          </div>
                        </div>
                      )
                    })() : null}
                  </div>

                  <details className="ws-cd-sec" open>
                    <summary style={{ cursor: 'pointer', fontSize: '12px', fontWeight: 700, color: 'var(--ink)' }}>
                      结构化文案表单（修改后可一键重排画布）
                    </summary>
                    <div className="ws-derive-xhs-editor" style={{ marginTop: '10px' }}>
                      <label className="ws-field">
                        <span>
                          顶部角标
                          <em className={`ws-derive-count ${charCount(selectedCard.badge ?? '') > badgeMax ? 'is-over' : ''}`}>
                            {charCount(selectedCard.badge ?? '')} / {badgeMax}
                          </em>
                        </span>
                        <input
                          type="text"
                          value={selectedCard.badge ?? ''}
                          onChange={event => rebuildCardHtml(safeSelected, { ...selectedCard, badge: event.target.value })}
                        />
                      </label>

                      <label className="ws-field">
                        <span>
                          卡片标题{selectedCard.kind === 'quote' ? '（可选）' : ''}
                          <em className={`ws-derive-count ${charCount(selectedCard.heading) > DERIVE_LIMITS.xhs.heading ? 'is-over' : ''}`}>
                            {charCount(selectedCard.heading)} / {DERIVE_LIMITS.xhs.heading}
                          </em>
                        </span>
                        <input
                          type="text"
                          value={selectedCard.heading}
                          onChange={event => rebuildCardHtml(safeSelected, { ...selectedCard, heading: event.target.value })}
                        />
                      </label>

                      <label className="ws-field">
                        <span>
                          高光句 / 核心高亮（可选）
                          <em className={`ws-derive-count ${charCount(selectedCard.accent ?? '') > accentMax ? 'is-over' : ''}`}>
                            {charCount(selectedCard.accent ?? '')} / {accentMax}
                          </em>
                        </span>
                        <input
                          type="text"
                          value={selectedCard.accent ?? ''}
                          onChange={event => rebuildCardHtml(safeSelected, { ...selectedCard, accent: event.target.value })}
                        />
                      </label>

                      {selectedCard.kind === 'cover' ? (
                        <div className="ws-derive-tags-wrap">
                          <div className="ws-derive-lines-head">
                            <span>封面胶囊标签（最多 {coverTagMax} 个）</span>
                            <span className="ws-derive-count">{(selectedCard.tags ?? []).length} / {coverTagMax}</span>
                          </div>
                          {(selectedCard.tags ?? []).length > 0 ? (
                            <div className="ws-derive-tag-chips">
                              {(selectedCard.tags ?? []).map(tag => (
                                <span className="ws-derive-tag" key={tag}>
                                  {tag}
                                  <button
                                    type="button"
                                    aria-label={`移除封面标签 ${tag}`}
                                    onClick={() => rebuildCardHtml(safeSelected, {
                                      ...selectedCard,
                                      tags: (selectedCard.tags ?? []).filter(t => t !== tag),
                                    })}
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          ) : null}
                          {(selectedCard.tags ?? []).length < coverTagMax ? (
                            <div className="ws-derive-line-row">
                              <input
                                type="text"
                                placeholder="空格或逗号分隔后回车"
                                value={coverTagInput}
                                onChange={event => setCoverTagInput(event.target.value)}
                                onKeyDown={event => {
                                  if (event.key === 'Enter') {
                                    event.preventDefault()
                                    addCoverTagsFromInput()
                                  }
                                }}
                              />
                              <button type="button" className="ws-btn" onClick={addCoverTagsFromInput}>添加</button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="ws-derive-lines-edit">
                        <div className="ws-derive-lines-head">
                          <span>正文条目（每行 ≤ {DERIVE_LIMITS.xhs[selectedCard.kind]?.lineChars ?? 28} 字）</span>
                          {selectedCard.lines.length < (DERIVE_LIMITS.xhs[selectedCard.kind]?.lines[1] ?? 5) ? (
                            <button
                              type="button"
                              className="ws-link"
                              onClick={() => rebuildCardHtml(safeSelected, {
                                ...selectedCard,
                                lines: [...selectedCard.lines, ''],
                              })}
                            >
                              + 加一行
                            </button>
                          ) : null}
                        </div>
                        {CARD_LINE_HINTS[selectedCard.kind] ? (
                          <p className="ws-derive-line-hint">{CARD_LINE_HINTS[selectedCard.kind]}</p>
                        ) : null}
                        {selectedCard.lines.map((line, lineIndex) => {
                          const lineMax = DERIVE_LIMITS.xhs[selectedCard.kind]?.lineChars ?? 28
                          const lineLen = charCount(line)
                          return (
                            <div className="ws-derive-line-row" key={lineIndex}>
                              <input
                                type="text"
                                value={line}
                                onChange={event => {
                                  const next = selectedCard.lines.map((item, idx) => (idx === lineIndex ? event.target.value : item))
                                  rebuildCardHtml(safeSelected, { ...selectedCard, lines: next })
                                }}
                              />
                              <span className={`ws-derive-count ${lineLen > lineMax ? 'is-over' : ''}`}>{lineLen}/{lineMax}</span>
                              {selectedCard.lines.length > (DERIVE_LIMITS.xhs[selectedCard.kind]?.lines[0] ?? 0) ? (
                                <button
                                  type="button"
                                  className="ws-link"
                                  onClick={() => rebuildCardHtml(safeSelected, {
                                    ...selectedCard,
                                    lines: selectedCard.lines.filter((_, idx) => idx !== lineIndex),
                                  })}
                                >
                                  删
                                </button>
                              ) : null}
                            </div>
                          )
                        })}
                      </div>

                      <label className="ws-field">
                        <span>
                          底部要点框 / 行动提示（可选）
                          <em className={`ws-derive-count ${charCount(selectedCard.callout ?? '') > calloutMax ? 'is-over' : ''}`}>
                            {charCount(selectedCard.callout ?? '')} / {calloutMax}
                          </em>
                        </span>
                        <input
                          type="text"
                          value={selectedCard.callout ?? ''}
                          onChange={event => rebuildCardHtml(safeSelected, { ...selectedCard, callout: event.target.value })}
                        />
                      </label>
                    </div>
                  </details>
                </>
              ) : null}

              {inspectorTab === 'code' && selectedCard ? (
                <>
                  <div className="ws-cd-sec">
                    <div className="ws-cd-sec-head">
                      <span>第 {safeSelected + 1} 页 HTML 源码</span>
                      <button
                        type="button"
                        className="ws-link"
                        onClick={() => rebuildCardHtml(safeSelected)}
                      >
                        重置为兜底模板
                      </button>
                    </div>
                    <p className="ws-derive-line-hint">
                      画布渲染在隔离 Shadow DOM 内，可直接编写 1080×1440 HTML，主色建议使用 var(--xhs-accent) 等变量以支持实时换肤。
                    </p>
                    <textarea
                      className="ws-cd-code-editor"
                      style={{ minHeight: '280px' }}
                      aria-label="卡片 HTML 源码"
                      value={selectedCardHtml}
                      onChange={e => updateCard(safeSelected, { html: e.target.value })}
                    />
                  </div>
                  <div className="ws-cd-sec">
                    <div className="ws-cd-sec-head"><span>第 {safeSelected + 1} 页专属 CSS（可选）</span></div>
                    <textarea
                      className="ws-cd-code-editor"
                      style={{ minHeight: '110px' }}
                      aria-label="单页专属 CSS"
                      placeholder=".my-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }"
                      value={selectedCard.pageCss || ''}
                      onChange={e => updateCard(safeSelected, { pageCss: e.target.value })}
                    />
                  </div>
                  <div className="ws-cd-sec">
                    <div className="ws-cd-sec-head"><span>整套共享样式 CSS（customCss）</span></div>
                    <textarea
                      className="ws-cd-code-editor"
                      style={{ minHeight: '110px' }}
                      aria-label="整套共享 CSS"
                      placeholder=".story-kicker { color: var(--xhs-accent); font-weight: 800; }"
                      value={draft.customCss || ''}
                      onChange={e => updateDraft(prev => ({ ...prev, customCss: e.target.value }))}
                    />
                  </div>
                </>
              ) : null}

              {inspectorTab === 'notes' ? (
                <div className="ws-cd-sec">
                  <div className="ws-derive-xhs-editor">
                    <label className="ws-field">
                      <span>
                        笔记标题
                        <em className={`ws-derive-count ${titleCount === 0 || titleCount > DERIVE_LIMITS.xhs.title ? 'is-over' : ''}`}>
                          {titleCount} / {DERIVE_LIMITS.xhs.title}
                        </em>
                      </span>
                      <input
                        type="text"
                        value={draft.title}
                        onChange={event => updateDraft(prev => ({ ...prev, title: event.target.value }))}
                      />
                    </label>

                    <label className="ws-field">
                      <span>
                        正文配文
                        <em className={`ws-derive-count ${bodyCount < DERIVE_LIMITS.xhs.body[0] || bodyCount > DERIVE_LIMITS.xhs.body[1] ? 'is-over' : ''}`}>
                          {bodyCount} / {DERIVE_LIMITS.xhs.body[1]}
                        </em>
                      </span>
                      <textarea
                        rows={8}
                        value={draft.body}
                        onChange={event => updateDraft(prev => ({ ...prev, body: event.target.value }))}
                      />
                    </label>

                    <div className="ws-derive-tags-wrap">
                      <div className="ws-derive-lines-head">
                        <span>标签（3–10 个）</span>
                        <span className={`ws-derive-count ${draft.tags.length < 3 || draft.tags.length > 10 ? 'is-over' : ''}`}>
                          {draft.tags.length} / {DERIVE_LIMITS.xhs.tags[1]}
                        </span>
                      </div>
                      <div className="ws-derive-tag-chips">
                        {draft.tags.map(tag => (
                          <span className="ws-derive-tag" key={tag}>
                            #{tag}
                            <button type="button" aria-label={`移除标签 ${tag}`} onClick={() => removeTag(tag)}>×</button>
                          </span>
                        ))}
                      </div>
                      <div className="ws-derive-line-row">
                        <input
                          type="text"
                          placeholder="输入标签，空格或逗号分隔后回车添加"
                          value={tagInput}
                          onChange={event => setTagInput(event.target.value)}
                          onKeyDown={event => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              addTagsFromInput()
                            }
                          }}
                        />
                        <button type="button" className="ws-btn" onClick={addTagsFromInput}>添加</button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
        </aside>
        </div>
      ) : null}

      {redesignConfirmMounted && activeRedesignConfirm ? (
        <div className={`ws-scrim${redesignConfirmClosing ? ' is-closing' : ''}`} role="presentation" onClick={event => { if (event.target === event.currentTarget) setRedesignConfirm(null) }}>
          <div className="ws-dialog" role="dialog" aria-modal="true" aria-label={`确认重设计第 ${activeRedesignConfirm.index + 1} 页`}>
            <div className="ws-dialog-head">
              <h2 className="ws-dialog-title">第 {activeRedesignConfirm.index + 1} 页有未保存修改</h2>
            </div>
            <p>
              你在第 {activeRedesignConfirm.index + 1} 页有尚未保存的本地修改。直接重设计会基于服务端已保存版本重新生成并替换这一页（其他页的未保存修改不受影响）。你可以先保存再基于你的修改重设计，或直接覆盖本页。
            </p>
            <div className="ws-dialog-foot">
              <button type="button" className="ws-btn" onClick={() => setRedesignConfirm(null)}>取消</button>
              <button
                type="button"
                className="ws-btn"
                onClick={() => {
                  const target = activeRedesignConfirm
                  setRedesignConfirm(null)
                  void executeRedesignCard(target.index, target.cardPrompt, { saveFirst: false, referenceImages: target.referenceImages || [] })
                }}
              >
                覆盖本页并重设计
              </button>
              <button
                type="button"
                className="ws-btn is-primary"
                onClick={() => {
                  const target = activeRedesignConfirm
                  setRedesignConfirm(null)
                  void executeRedesignCard(target.index, target.cardPrompt, { saveFirst: true, referenceImages: target.referenceImages || [] })
                }}
              >
                先保存再重设计
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {runDeleteMounted && activeRunDelete ? (
        <div className={`ws-scrim${runDeleteClosing ? ' is-closing' : ''}`} role="presentation" onClick={event => { if (event.target === event.currentTarget) setRunDeleteConfirm(null) }}>
          <div className="ws-dialog" role="dialog" aria-modal="true" aria-label="删除小红书版本">
            <div className="ws-dialog-head">
              <h2 className="ws-dialog-title">
                {activeRunDelete.mode === 'topbar' ? '删除小红书图文' : `删除版本「${activeRunDelete.run?.styleLabel || '未命名风格'}」`}
              </h2>
            </div>
            <p>
              {activeRunDelete.mode === 'topbar'
                ? `当前共有 ${xhsRuns.length} 套历史风格。你可以仅删除当前版本「${activeRunDelete.run?.styleLabel || '当前风格'}」（自动保留其余 ${xhsRuns.length - 1} 套），或一次性清空全部记录。`
                : xhsRuns.length > 1
                  ? `确定删除版本 #${runOrderMap.get(activeRunDelete.run?.id) ?? ''}「${activeRunDelete.run?.styleLabel || '未命名风格'}」？其余 ${xhsRuns.length - 1} 套历史版本不受影响。`
                  : '确定删除这份小红书图文？删除后可随时重新生成。'}
            </p>
            <div className="ws-dialog-foot">
              <button type="button" className="ws-btn" onClick={() => setRunDeleteConfirm(null)}>取消</button>
              {activeRunDelete.mode === 'topbar' ? (
                <>
                  <button
                    type="button"
                    className="ws-btn"
                    style={{ color: 'var(--bad)' }}
                    disabled={busy}
                    onClick={async () => {
                      setRunDeleteConfirm(null)
                      const ok = await deleteDerivative({ id: article.id, platform: 'xhs' })
                      if (ok) toast('已清空全部小红书版本')
                    }}
                  >
                    清空全部 {xhsRuns.length} 套
                  </button>
                  <button
                    type="button"
                    className="ws-btn is-primary"
                    disabled={busy}
                    onClick={async () => {
                      const targetId = activeRunDelete.run?.id
                      setRunDeleteConfirm(null)
                      if (targetId && await deleteXhsRun({ id: article.id, runId: targetId })) {
                        toast('已删除当前版本，已自动切换到其他版本')
                      }
                    }}
                  >
                    仅删除当前版本
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ws-btn is-primary"
                  disabled={busy}
                  onClick={async () => {
                    const targetRun = activeRunDelete.run
                    setRunDeleteConfirm(null)
                    if (targetRun?.id && await deleteXhsRun({ id: article.id, runId: targetRun.id })) {
                      toast(`已删除版本「${targetRun.styleLabel || '历史版本'}」`)
                    }
                  }}
                >
                  确定删除
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {lightboxMounted && activeLightbox !== null && lightboxCard && lightboxPayload ? (() => {
        const lbDeckStyle = XHS_DECK_STYLES.includes(lightboxPayload.deckStyle) ? lightboxPayload.deckStyle : 'tech'
        const lbTweaks = { ...DEFAULT_XHS_TWEAKS, ...(lightboxPayload.tweaks || {}) }
        const lbThemeVars = activeLightboxRun?.id === activeRunId
          ? themeVars
          : resolveXhsThemeVars({ deckStyle: lbDeckStyle, palette, tweaks: lbTweaks })
        const lbRunOrder = runOrderMap.get(activeLightboxRun?.id) ?? 1
        const lbIsActive = activeLightboxRun?.id === activeRunId
        return (
          <div className={`ws-scrim${lightboxClosing ? ' is-closing' : ''}`} onClick={closeLightbox}>
            <div
              className="ws-dialog ws-derive-lightbox"
              role="dialog"
              aria-modal="true"
              aria-label={`第 ${activeLightbox + 1} 页卡片大图预览`}
              onClick={event => event.stopPropagation()}
            >
              <div className="ws-dialog-head">
                <strong className="ws-dialog-title">
                  #{lbRunOrder} {activeLightboxRun?.styleLabel || ''} · 第 {activeLightbox + 1} / {lightboxCards.length} 页 · {CARD_KIND_LABELS[lightboxCard.kind] ?? lightboxCard.kind}
                </strong>
                <button type="button" className="ws-btn" onClick={closeLightbox}>关闭</button>
              </div>
              {lightboxRuns.length > 1 ? (
                <div className="ws-cd-lightbox-runs" role="tablist" aria-label="切换版本对比同页">
                  {lightboxRuns.map(run => {
                    const ord = runOrderMap.get(run.id) ?? 1
                    const isCurrent = run.id === activeLightboxRun?.id
                    return (
                      <button
                        key={run.id}
                        type="button"
                        role="tab"
                        aria-selected={isCurrent}
                        className={`ws-cd-compare-toggle ${isCurrent ? 'is-on' : ''}`}
                        onClick={() => setLightboxRunId(run.id)}
                      >
                        #{ord} {run.styleLabel || '未命名'}
                      </button>
                    )
                  })}
                  <span className="ws-muted ws-small" style={{ marginLeft: 'auto' }}>↑↓ 切风格 · ←→ 翻页</span>
                </div>
              ) : null}
              <div className="ws-derive-lightbox-body">
                <div key={`${activeLightboxRun?.id ?? 'active'}-${activeLightbox}`} className={lightboxSlideClass}>
                {lightboxPending ? (
                  <div
                    className={`ws-cd-skeleton-card ${isCardActiveAt(activeLightbox) ? 'is-active' : ''}`}
                    style={{ width: `${Math.round(1080 * 0.44)}px`, height: `${Math.round(1440 * 0.44)}px` }}
                    aria-label={`第 ${activeLightbox + 1} 页正在精绘`}
                  >
                    <span className="ws-cd-skel-badge">{CARD_KIND_LABELS[lightboxCard.kind] ?? lightboxCard.kind}</span>
                    <strong className="ws-cd-skel-heading" style={{ fontSize: '20px' }}>{lightboxCard.heading || `第 ${activeLightbox + 1} 页`}</strong>
                    <div className="ws-cd-skel-line is-short" />
                    <div className="ws-cd-skel-block" />
                    <div className="ws-cd-skel-status" style={{ fontSize: '14px' }}>
                      {isCardActiveAt(activeLightbox)
                        ? `✨ 正在精绘第 ${activeLightbox + 1} 页，完成后自动展示…`
                        : `排队等待精绘（第 ${activeLightbox + 1} 页），完成后自动展示…`}
                    </div>
                  </div>
                ) : (
                  <div
                    className="ws-cd-viewport"
                    style={{ width: `${Math.round(1080 * 0.44)}px`, height: `${Math.round(1440 * 0.44)}px` }}
                  >
                    <div className="ws-cd-scale-layer" style={{ transform: 'scale(0.44)' }}>
                      <XhsArtboardShadow
                        html={ensureCardHtml(lightboxCard, {
                          index: activeLightbox,
                          total: lightboxCards.length,
                          author,
                          palette,
                          deckStyle: lbDeckStyle,
                          tweaks: lbTweaks,
                          designPrompt: lightboxPayload.designPrompt || '',
                          artDirection: lightboxPayload.artDirection || null,
                        })}
                        fallbackHtml={lightboxCard?.html ? synthesizeCardHtml(lightboxCard, {
                          index: activeLightbox,
                          total: lightboxCards.length,
                          author,
                          palette,
                          deckStyle: lbDeckStyle,
                          tweaks: lbTweaks,
                          designPrompt: lightboxPayload.designPrompt || '',
                          artDirection: lightboxPayload.artDirection || null,
                        }) : ''}
                        decorSvg={renderCardAmbientDecor({
                          preset: lbTweaks.decor || 'auto',
                          scope: lbTweaks.decorScope || 'smart',
                          cardKind: lightboxCard.kind,
                          deckStyle: lbDeckStyle,
                          designPrompt: lightboxPayload.designPrompt || '',
                          artDirection: lightboxPayload.artDirection || null,
                        })}
                        className={resolveArtboardClassName(lightboxCard)}
                        themeVars={lbThemeVars}
                        styleText={buildCardStyleText({
                          customCss: lightboxPayload.customCss || '',
                          pageCss: lightboxCard.pageCss || '',
                        })}
                        fallbackStyleText={buildCardStyleText({
                          customCss: lightboxPayload.customCss || '',
                          pageCss: '',
                        })}
                      />
                    </div>
                  </div>
                )}
                </div>
              </div>
              <div className="ws-dialog-foot">
                <button
                  type="button"
                  className="ws-btn"
                  disabled={activeLightbox === 0}
                  onClick={() => setLightboxIndex(i => Math.max(0, (i ?? 0) - 1))}
                >
                  上一页
                </button>
                <button
                  type="button"
                  className="ws-btn"
                  disabled={activeLightbox >= lightboxCards.length - 1}
                  onClick={() => setLightboxIndex(i => Math.min(lightboxCards.length - 1, (i ?? 0) + 1))}
                >
                  下一页
                </button>
                <span className="ws-grow" />
                {!lbIsActive && activeLightboxRun ? (
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={busy || archived}
                    onClick={async () => {
                      const targetIndex = activeLightbox
                      const targetId = activeLightboxRun.id
                      closeLightbox()
                      await handleSelectRun(targetId, { exitCompare: true })
                      setSelectedIndex(targetIndex)
                    }}
                  >
                    设为当前并编辑
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={lightboxPending}
                    onClick={() => {
                      setSelectedIndex(activeLightbox)
                      setInspectorOpen(true)
                      closeLightbox()
                    }}
                  >
                    编辑此页
                  </button>
                )}
                <button
                  type="button"
                  className="ws-btn is-primary"
                  disabled={lightboxPending || exportingCards}
                  onClick={() => downloadRunCard(activeLightbox, activeLightboxRun, lightboxPayload)}
                >
                  {downloadingCard === `${activeLightboxRun?.id ?? 'active'}:${activeLightbox}` ? '导出中…' : '下载图片'}
                </button>
              </div>
            </div>
          </div>
        )
      })() : null}

      {cropImageSrc ? (
        <XhsImageCropModal
          src={cropImageSrc}
          onCancel={() => setCropImageSrc('')}
          onApply={croppedDataUrl => {
            const resetFraming = { fit: 'cover', posX: 50, posY: 50, zoom: 100, panX: 0, panY: 0 }
            const rootEl = artboardRefs.current[safeSelected]
            if (rootEl) {
              annotateArtboardDom(rootEl)
              const nextHtml = applyElementMutation(rootEl, selectedElId, {
                type: 'replace-image-src',
                src: croppedDataUrl,
                framing: resetFraming,
              })
              updateCard(safeSelected, { imageUrl: croppedDataUrl, imageFraming: resetFraming, html: nextHtml })
            } else if (selectedCard) {
              rebuildCardHtml(safeSelected, { ...selectedCard, imageUrl: croppedDataUrl, imageFraming: resetFraming })
            }
            setCropImageSrc('')
            toast('已应用剪裁后的图片')
          }}
        />
      ) : null}
    </section>
  )
}

export function DeriveView({ article, brand }) {
  const pending = useStudio(s => s.pending)
  const deriveDrafts = useStudio(s => s.deriveDrafts)
  const [tab, setTab] = React.useState('markdown')
  const [confirmState, setConfirmState] = React.useState(null)
  const { mounted: confirmMounted, closing: confirmClosing, value: activeConfirm } = usePresenceValue(confirmState)

  const runGenerate = async (platform, variant, confirmOverwrite, designPrompt = '', referenceImages = [], runId = '') => {
    const res = await generateDerivative({ id: article.id, platform, variant, designPrompt, referenceImages, confirmOverwrite, runId })
    if (res.needsConfirm) {
      setConfirmState({ type: 'generate', platform, variant, designPrompt, referenceImages, runId, reason: 'edited' })
    }
  }

  const handleGenerate = async (platform, variant, { dirty = false, record = null, draft = null, runId = '', designPrompt = '', referenceImages = [] } = {}) => {
    const check = shouldConfirmDeriveAction({ action: 'generate', platform, dirty, record })
    if (check.confirm) {
      setConfirmState({
        type: 'generate',
        platform,
        variant,
        designPrompt,
        referenceImages,
        draft,
        runId,
        styleLabel: record?.styleLabel || '',
        reason: check.reason,
      })
      return
    }
    await runGenerate(platform, variant, false, designPrompt, referenceImages, runId)
  }

  const handleDelete = async (platform, { dirty = false, record = null } = {}) => {
    const check = shouldConfirmDeriveAction({ action: 'delete', platform, dirty, record })
    if (check.confirm) {
      setConfirmState({ type: 'delete', platform, reason: check.reason })
      return
    }
    await deleteDerivative({ id: article.id, platform })
  }

  const confirmAction = async ({ saveFirst = false } = {}) => {
    if (!confirmState) return
    const current = confirmState
    setConfirmState(null)
    if (current.type === 'delete') {
      await deleteDerivative({ id: article.id, platform: current.platform })
      return
    }
    if (saveFirst && current.platform === 'xhs' && current.draft) {
      const saved = await saveDerivative({
        id: article.id,
        platform: 'xhs',
        payload: current.draft,
        runId: current.runId || '',
      })
      if (!saved) return
    }
    await runGenerate(current.platform, current.variant, true, current.designPrompt || '', current.referenceImages || [], current.runId || '')
  }

  return (
    <div className="ws-derive">
      <div className="ws-derive-head">
        <SlidingTabs activeKey={tab} className="ws-tabs" role="tablist" aria-label="派生形态">
          {SUB_TABS.map(item => {
            const hasDraft = item.id !== 'markdown' && hasUnsavedPlatformDraft(article.id, item.id, deriveDrafts)
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? 'is-on' : ''}
                onClick={() => setTab(item.id)}
              >
                {item.label}
                {hasDraft ? <span className="ws-derive-dirty-tag">未保存</span> : null}
              </button>
            )
          })}
        </SlidingTabs>
        <span className="ws-lp-hint">复制或下载后直接发，不进排期</span>
      </div>

      <div key={tab} className={`ws-derive-body ws-view-enter ${tab === 'xhs' ? 'is-xhs-studio' : ''}`}>
        {tab === 'markdown' ? <MarkdownPanel article={article} /> : null}
        {tab === 'thread' ? <ThreadPanel article={article} pending={pending} onGenerate={handleGenerate} onDelete={handleDelete} /> : null}
        {tab === 'xhs' ? <XhsPanel article={article} brand={brand} pending={pending} onGenerate={handleGenerate} onDelete={handleDelete} /> : null}
      </div>

      {confirmMounted && activeConfirm ? (
        <div className={`ws-scrim${confirmClosing ? ' is-closing' : ''}`} role="presentation" onClick={event => { if (event.target === event.currentTarget) setConfirmState(null) }}>
          <div className="ws-dialog" role="dialog" aria-modal="true" aria-label={activeConfirm.type === 'delete' ? '确认删除派生' : activeConfirm.reason === 'unsaved-before-new-run' ? '当前版本有未保存修改' : '确认覆盖修改'}>
            <div className="ws-dialog-head">
              <h2 className="ws-dialog-title">
                {activeConfirm.type === 'delete'
                  ? '确认删除派生'
                  : activeConfirm.reason === 'unsaved-before-new-run'
                    ? '当前版本有未保存修改'
                    : '确认覆盖修改'}
              </h2>
            </div>
            <p>
              {activeConfirm.type === 'delete'
                ? (activeConfirm.reason === 'unsaved'
                  ? '你还有未保存的手改内容，删除后本地修改与这份派生稿都会清空，确定继续吗？'
                  : '这份派生稿你手动改过，删除后无法恢复，确定继续吗？')
                : activeConfirm.reason === 'unsaved-before-new-run'
                  ? `生成新风格会自动保留所有历史版本，不会覆盖已保存的内容。但你当前在${activeConfirm.styleLabel ? `「${activeConfirm.styleLabel}」` : '当前版本'}上有尚未保存的本地修改，生成前是否先保存？`
                  : activeConfirm.platform === 'xhs' && activeConfirm.reason === 'edited'
                    ? '检测到 DSH 后台服务尚未重启（仍在使用旧版单槽位接口），此时继续生成会覆盖当前已修改的版本。建议先取消，按 ⌘Q 完全退出 DSH 并重新打开后再生成，即可保留历史版本。'
                    : (activeConfirm.reason === 'unsaved'
                      ? '你还有未保存的手改内容，重新生成会丢弃当前修改并覆盖，确定继续吗？'
                      : '这份派生稿你手动改过，重新生成会覆盖当前内容，确定继续吗？')}
            </p>
            <div className="ws-dialog-foot">
              <button type="button" className="ws-btn" onClick={() => setConfirmState(null)}>取消</button>
              {activeConfirm.reason === 'unsaved-before-new-run' ? (
                <>
                  <button type="button" className="ws-btn" onClick={() => void confirmAction({ saveFirst: false })}>
                    放弃未保存修改并生成
                  </button>
                  <button type="button" className="ws-btn is-primary" onClick={() => void confirmAction({ saveFirst: true })}>
                    保存当前版本并生成新风格
                  </button>
                </>
              ) : (
                <button type="button" className="ws-btn is-primary" onClick={() => void confirmAction()}>
                  {activeConfirm.type === 'delete' ? '确定删除' : '确定重新生成'}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
