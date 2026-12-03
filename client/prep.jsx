// 备稿模块（纸条 × 选题袋）：0.5 秒捕获、正在攒料剪报袋、自由纸条流、剪报袋抽屉与全站速记浮窗。
import React from 'react'
import { formatSellingPoints } from '../src/prep-brief-text.js'
import { usePresence } from './motion.jsx'
import { summarizePrep } from './prep-model.js'
import { copyText, openPrepBag, prepAct, refresh, setQuickCaptureOpen, toast, uploadPrepAsset, useStudio } from './state.js'
import { PrepIcon, quickShortcutLabel, prepAssetUrl, extractImageFromTransfer, validateImageFile, useFilePreview, ImageLightbox } from './prep-shared.jsx'

export { PrepView } from './prep-page.jsx'
export { BagDrawer } from './prep-drawer.jsx'

export function QuickCaptureModal() {
  const open = useStudio(s => s.quickCaptureOpen)
  const prep = useStudio(s => s.prep)
  const { mounted, closing } = usePresence(open)

  const [text, setText] = React.useState('')
  const [file, setFile] = React.useState(null)
  const [targetBagId, setTargetBagId] = React.useState(null)
  const [dragOver, setDragOver] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)

  const modalRef = React.useRef(null)
  const inputRef = React.useRef(null)
  const fileRef = React.useRef(null)
  const prevFocusRef = React.useRef(null)
  const previewUrl = useFilePreview(file)
  const headingId = React.useId()

  const capsules = React.useMemo(() => summarizePrep(prep).capsules, [prep])

  // Save prior focus & selection on open, restore on close
  React.useLayoutEffect(() => {
    if (open) {
      const active = document.activeElement
      if (active && active !== document.body && !modalRef.current?.contains(active)) {
        prevFocusRef.current = {
          element: active,
          start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
          end: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
          direction: active.selectionDirection ?? undefined,
        }
      }
      return undefined
    }
    if (prevFocusRef.current) {
      const saved = prevFocusRef.current
      prevFocusRef.current = null
      requestAnimationFrame(() => {
        if (saved.element?.isConnected && typeof saved.element.focus === 'function') {
          saved.element.focus({ preventScroll: true })
          if (saved.start != null && saved.end != null && typeof saved.element.setSelectionRange === 'function') {
            try {
              saved.element.setSelectionRange(saved.start, saved.end, saved.direction)
            } catch {
              // Some input types (e.g. date/checkbox) disallow setSelectionRange
            }
          }
        }
      })
    }
    return undefined
  }, [open])

  React.useEffect(() => {
    if (!open || !mounted) return undefined
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [open, mounted])

  // Keep targetBagId valid when capsules refresh asynchronously
  React.useEffect(() => {
    if (targetBagId && prep && !capsules.some(b => b.id === targetBagId)) {
      setTargetBagId(null)
    }
  }, [targetBagId, capsules, prep])

  const close = React.useCallback(() => {
    if (submitting) return
    setQuickCaptureOpen(false)
  }, [submitting])

  React.useEffect(() => {
    if (!open) return undefined
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, close])

  const pickFile = next => {
    const err = validateImageFile(next)
    if (err) { toast(err, true); return }
    setFile(next)
  }

  const submit = async () => {
    if (submitting) return
    const trimmed = text.trim()
    if (!trimmed && !file) return
    setSubmitting(true)
    try {
      let image = null
      if (file) {
        try {
          const uploaded = await uploadPrepAsset(file)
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
        bagId: targetBagId || null,
        ...(image ? { image } : {}),
      }, { refreshState: Boolean(targetBagId) })
      if (res?.note) {
        const bagTitle = targetBagId ? capsules.find(b => b.id === targetBagId)?.title : null
        toast(bagTitle ? `已记入「${bagTitle}」` : '已记入自由纸条')
        setText('')
        setFile(null)
        setTargetBagId(null)
        setQuickCaptureOpen(false)
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (!mounted) return null

  return (
    <div
      className={`ws-scrim ws-prep-qc-scrim${closing ? ' is-closing' : ''}`}
      onClick={e => { if (e.target === e.currentTarget) close() }}
    >
      <div
        ref={modalRef}
        className={`ws-dialog ws-prep-qc-modal${dragOver ? ' is-drag-over' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onDragOver={e => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={e => {
          if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false)
        }}
        onDrop={e => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragOver(false)
          const dropped = extractImageFromTransfer(e.dataTransfer)
          if (dropped) pickFile(dropped)
        }}
      >
        <div className="ws-dialog-head">
          <div className="ws-prep-qc-title">
            <h2 id={headingId} className="ws-dialog-title">随手记</h2>
            <kbd className="ws-prep-kbd">{quickShortcutLabel()}</kbd>
          </div>
          <button type="button" className="ws-icon-btn" aria-label="关闭随手记" disabled={submitting} onClick={close}>
            <PrepIcon name="close" />
          </button>
        </div>

        <textarea
          ref={inputRef}
          className="ws-prep-qc-textarea"
          rows={3}
          value={text}
          maxLength={4000}
          disabled={submitting}
          aria-label="速记内容"
          placeholder="记一句灵感、贴个链接，或直接 ⌘V 粘贴截图…（Enter 记下，Shift+Enter 换行）"
          onChange={e => setText(e.target.value)}
          onPaste={e => {
            const pastedFile = extractImageFromTransfer(e.clipboardData)
            if (pastedFile) {
              e.preventDefault()
              pickFile(pastedFile)
            }
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void submit()
            }
          }}
        />

        {file && previewUrl ? (
          <div className="ws-prep-pending-img">
            <img src={previewUrl} alt="待上传截图" />
            <span>{file.name || '剪贴板截图'}</span>
            <button type="button" className="ws-icon-btn" aria-label="移除截图" onClick={() => setFile(null)}>
              <PrepIcon name="close" size={13} />
            </button>
          </div>
        ) : null}

        <div className="ws-prep-capsules" role="radiogroup" aria-label="投递目标">
          <span className="ws-prep-capsules-label">投递至</span>
          <button
            type="button"
            role="radio"
            aria-checked={targetBagId === null}
            className={`ws-prep-capsule${targetBagId === null ? ' is-on' : ''}`}
            onClick={() => setTargetBagId(null)}
          >
            自由纸条
          </button>
          {capsules.map(bag => (
            <button
              key={bag.id}
              type="button"
              role="radio"
              aria-checked={targetBagId === bag.id}
              className={`ws-prep-capsule${targetBagId === bag.id ? ' is-on' : ''}${bag.type === 'sponsored' ? ' is-sponsored' : ''}`}
              title={bag.title}
              onClick={() => setTargetBagId(bag.id)}
            >
              {bag.type === 'sponsored' ? <i className="ws-prep-capsule-dot" aria-hidden="true" /> : null}
              <span>{bag.title}</span>
            </button>
          ))}
        </div>

        <div className="ws-prep-qc-foot">
          <button type="button" className="ws-btn ws-prep-mini-btn" disabled={submitting} onClick={() => fileRef.current?.click()}>
            <PrepIcon name="image" size={13} />附截图
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
            hidden
            onChange={e => {
              const chosen = e.target.files?.[0]
              if (chosen) pickFile(chosen)
              e.target.value = ''
            }}
          />
          <span className="ws-muted ws-small ws-grow">Enter 记下 · Shift+Enter 换行 · Esc 关闭</span>
          <button type="button" className="ws-btn" disabled={submitting} onClick={close}>取消</button>
          <button
            type="button"
            className="ws-btn is-primary"
            disabled={submitting || (!text.trim() && !file)}
            onClick={() => void submit()}
          >
            {submitting ? '正在记下…' : '记下'}
          </button>
        </div>
      </div>
    </div>
  )
}

function safeExternalHref(url) {
  if (!url) return ''
  try {
    const parsed = new URL(url)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : ''
  } catch {
    return ''
  }
}

function copyTextForSourceNote(note) {
  if (note.kind === 'image' && note.image) {
    const caption = (note.text || note.image.name || '截图').replace(/[\r\n]+/g, ' ').trim()
    if (note.image.cloudinaryUrl) return `![${caption}](${note.image.cloudinaryUrl})`
    return note.text?.trim() || `[截图：${caption}]`
  }
  return (note.text || note.link?.url || '').trim()
}

export function SourceBagCard({ article, cloudinaryReady }) {
  const sourceBag = article?.sourceBag
  const pending = useStudio(s => s.pending)
  const [expanded, setExpanded] = React.useState(() => (article?.blocks?.length ?? 0) === 0)
  const [insertingId, setInsertingId] = React.useState(null)
  const [lightbox, setLightbox] = React.useState(null)

  React.useEffect(() => {
    setExpanded((article?.blocks?.length ?? 0) === 0)
  }, [article?.id])

  if (!sourceBag) return null

  const isSponsored = sourceBag.type === 'sponsored'
  const brief = isSponsored ? (sourceBag.brief ?? null) : null
  const notes = Array.isArray(sourceBag.notes) ? sourceBag.notes : []
  const mustInclude = Array.isArray(brief?.mustInclude) ? brief.mustInclude.filter(Boolean) : []
  const taboo = Array.isArray(brief?.taboo) ? brief.taboo.filter(Boolean) : []
  const hasBriefDetails = Boolean(brief?.partner || brief?.sellingPoints || mustInclude.length || taboo.length)
  const busy = Boolean(article.job || pending || insertingId)

  const summaryParts = []
  if (isSponsored && mustInclude.length) summaryParts.push(`必带 ${mustInclude.length}`)
  if (isSponsored && taboo.length) summaryParts.push(`忌 ${taboo.length}`)
  if (sourceBag.exists || notes.length > 0) summaryParts.push(`${notes.length} 条想法`)

  const handleInsertNote = async note => {
    if (busy) return
    setInsertingId(note.id)
    try {
      const res = await prepAct('prep/notes/insert-to-article', {
        articleId: article.id,
        noteId: note.id,
      })
      if (res && !res.fallback) {
        toast('已插入到正文末尾')
      }
    } finally {
      setInsertingId(null)
    }
  }

  return (
    <section
      className={`ws-source-bag-card${isSponsored ? ' is-sponsored' : ''}${expanded ? ' is-open' : ''}`}
      aria-label="原备料袋参照"
    >
      <div className="ws-source-bag-top">
        {isSponsored ? (
          <span className="ws-prep-stamp is-compact">
            商单{brief?.partner ? ` · ${brief.partner}` : ''}
          </span>
        ) : (
          <span className="ws-prep-topic-tag">原备料袋</span>
        )}
        {sourceBag.exists && sourceBag.id ? (
          <button
            type="button"
            className="ws-link ws-source-bag-jump"
            onClick={() => openPrepBag(sourceBag.id)}
          >
            去备稿修改要点 →
          </button>
        ) : isSponsored ? (
          <span className="ws-source-bag-snapshot">副本快照</span>
        ) : null}
      </div>

      <button
        type="button"
        className="ws-source-bag-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
      >
        <div className="ws-source-bag-heading">
          <strong className="ws-source-bag-title">{sourceBag.title || '原备料袋'}</strong>
          {summaryParts.length ? (
            <span className="ws-source-bag-meta">{summaryParts.join(' · ')}</span>
          ) : null}
        </div>
        <span className="ws-source-bag-chevron" aria-hidden="true">
          <PrepIcon name="down" size={14} />
        </span>
      </button>

      {expanded ? (
        <div className="ws-source-bag-body">
          {isSponsored ? (
            hasBriefDetails ? (
              <div className="ws-source-bag-brief">
                {brief?.partner ? (
                  <div className="ws-source-bag-field">
                    <span>合作方</span>
                    <strong>{brief.partner}</strong>
                  </div>
                ) : null}
                {brief?.sellingPoints ? (
                  <div className="ws-source-bag-field">
                    <span>核心卖点</span>
                    <p>{formatSellingPoints(brief.sellingPoints)}</p>
                  </div>
                ) : null}
                {mustInclude.length ? (
                  <div className="ws-source-bag-field">
                    <span>必带信息</span>
                    <div className="ws-prep-pill-list">
                      {mustInclude.map((item, idx) => (
                        <span key={`${item}-${idx}`} className="ws-prep-brief-pill">{item}</span>
                      ))}
                    </div>
                  </div>
                ) : null}
                {taboo.length ? (
                  <div className="ws-source-bag-field">
                    <span>禁忌红线</span>
                    <div className="ws-prep-pill-list">
                      {taboo.map((item, idx) => (
                        <span key={`${item}-${idx}`} className="ws-prep-brief-pill is-taboo">{item}</span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="ws-muted ws-small">
                {sourceBag.exists ? '尚未填写甲方要点，可点右上角前往备稿补充。' : '暂无商单要点记录。'}
              </p>
            )
          ) : null}

          {sourceBag.exists || notes.length > 0 ? (
            <div className="ws-source-bag-notes">
              <div className="ws-source-bag-notes-head">
                <span>备料想法</span>
                <small>{notes.length} 条</small>
              </div>
              {notes.length > 0 ? (
                <div className="ws-source-bag-note-list">
                  {notes.map(note => {
                    const isImage = note.kind === 'image' && Boolean(note.image)
                    const imgSrc = isImage ? prepAssetUrl(note.image) : ''
                    const linkHref = note.kind === 'link' ? safeExternalHref(note.link?.url) : ''
                    const copyPayload = copyTextForSourceNote(note)
                    const insertingThis = insertingId === note.id
                    const needsFallbackHint = isImage && !cloudinaryReady && !note.image?.cloudinaryUrl
                    return (
                      <article key={note.id} className={`ws-source-bag-note${note.included === false ? ' is-excluded' : ''}`}>
                        {(note.pinned || note.included === false) ? (
                          <div className="ws-source-bag-note-badges">
                            {note.pinned ? <span className="ws-source-bag-pin">★ 核心</span> : null}
                            {note.included === false ? <span className="ws-source-bag-excluded">未纳入初稿</span> : null}
                          </div>
                        ) : null}
                        {isImage && imgSrc ? (
                          <button
                            type="button"
                            className="ws-source-bag-thumb"
                            title="点击放大查看截图"
                            onClick={() => setLightbox({ src: imgSrc, alt: note.text || note.image?.name || '截图' })}
                          >
                            <img src={imgSrc} alt={note.text || note.image?.name || '备稿截图'} loading="lazy" />
                          </button>
                        ) : null}
                        {note.text ? (
                          <p className="ws-source-bag-note-text">{note.text}</p>
                        ) : isImage ? (
                          <p className="ws-source-bag-note-text ws-muted">{note.image?.name || '截图素材'}</p>
                        ) : null}
                        {linkHref ? (
                          <a
                            className="ws-source-bag-link"
                            href={linkHref}
                            target="_blank"
                            rel="noreferrer"
                            title={linkHref}
                          >
                            <PrepIcon name="link" size={12} />
                            <span>{note.link?.host || linkHref}</span>
                          </a>
                        ) : null}
                        <div className="ws-source-bag-note-actions">
                          <button
                            type="button"
                            className="ws-link"
                            disabled={!copyPayload}
                            onClick={() => void copyText(copyPayload, '已复制想法')}
                          >
                            复制
                          </button>
                          <button
                            type="button"
                            className="ws-link"
                            disabled={busy}
                            title={needsFallbackHint ? '未配置图床，将插入 [截图：...] 占位' : '追加到当前文章正文末尾'}
                            onClick={() => void handleInsertNote(note)}
                          >
                            {insertingThis ? '正在插入…' : '插入到正文末尾'}
                          </button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              ) : (
                <p className="ws-muted ws-small">这个袋子还没有保存的想法。</p>
              )}
            </div>
          ) : !isSponsored ? (
            <p className="ws-muted ws-small">原选题袋记录已不在备稿中。</p>
          ) : null}
        </div>
      ) : null}

      {lightbox ? (
        <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      ) : null}
    </section>
  )
}
