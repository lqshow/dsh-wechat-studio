// client/library-generate.jsx
// 图库生图抽屉：支持文生图 / 图生图、四档比例、可选插图画风、1-4 张与四种生成后去向（散页 / 封面 / 插图段落 / 选题袋）。
import React from 'react'
import { apiUrl } from './runtime.js'
import { libraryPost, requestLibraryBlocks, toast, uploadLibraryImage, useStudio } from './state.js'

export const ASPECTS = [
  { id: 'cover', label: '封面', hint: '2.35:1' },
  { id: 'inline', label: '插图', hint: '16:9' },
  { id: 'square', label: '方图', hint: '1:1' },
  { id: 'portrait', label: '竖图', hint: '3:4' },
]

export function GenerateDrawer({
  reference = null,
  initialPrompt = '',
  initialAspect = null,
  initialCount = 1,
  initialStyleId = '',
  initialBindTo = null,
  styles = [],
  img2imgBlocked = false,
  onClose,
}) {
  const library = useStudio(s => s.library)
  const pending = useStudio(s => s.libraryPending)
  const [prompt, setPrompt] = React.useState(initialPrompt)
  const [aspect, setAspect] = React.useState(initialAspect || (reference?.kind === 'cover' ? 'cover' : 'inline'))
  const [styleId, setStyleId] = React.useState(initialStyleId || '')
  const [bind, setBind] = React.useState(() => (initialBindTo?.target ? initialBindTo : { target: 'none' }))
  const [count, setCount] = React.useState(initialBindTo?.target === 'inline' ? 1 : (initialCount || 1))
  const [ref, setRef] = React.useState(reference)
  const [uploadingRef, setUploadingRef] = React.useState(false)
  const [dropActive, setDropActive] = React.useState(false)
  const drawerRef = React.useRef(null)
  const promptRef = React.useRef(null)

  React.useEffect(() => {
    if (bind.target === 'inline' && count !== 1) setCount(1)
  }, [bind.target, count])

  React.useEffect(() => {
    const previous = document.activeElement
    promptRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.isComposing || event.keyCode === 229) return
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
        const box = drawerRef.current
        if (!box) return
        const focusables = [...box.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([hidden]), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')]
          .filter(el => el.offsetParent !== null)
        if (!focusables.length) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!box.contains(document.activeElement)) {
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
  }, [onClose])

  const pickFile = async file => {
    if (!file || img2imgBlocked) return
    if (!/^image\/(png|jpeg)$/.test(file.type)) {
      toast('参考图只支持 PNG 或 JPEG 格式。', true)
      return
    }
    setUploadingRef(true)
    try {
      const next = await uploadLibraryImage(file, { origin: 'upload' })
      if (!next) return
      const uploaded = next.uploadedAssetId
        ? next.items.find(item => item.kind === 'asset' && item.ref?.assetId === next.uploadedAssetId)
        : next.items
          .filter(item => item.kind === 'asset')
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
      if (uploaded) setRef(uploaded)
    } finally {
      setUploadingRef(false)
    }
  }

  const handlePaste = event => {
    const file = [...(event.clipboardData?.files ?? [])].find(f => /^image\/(png|jpeg)$/.test(f.type))
    if (file) {
      event.preventDefault()
      event.stopPropagation()
      pickFile(file)
    }
  }

  const handleDragOver = event => {
    if (event.dataTransfer?.types?.includes('Files')) {
      event.preventDefault()
      event.stopPropagation()
      if (!dropActive) setDropActive(true)
    }
  }

  const handleDragLeave = event => {
    event.stopPropagation()
    if (event.currentTarget === event.target) setDropActive(false)
  }

  const handleDrop = event => {
    event.preventDefault()
    event.stopPropagation()
    setDropActive(false)
    const file = [...(event.dataTransfer?.files ?? [])][0]
    if (file) pickFile(file)
  }

  const bindInvalid = (bind.target === 'cover' && !bind.articleId)
    || (bind.target === 'inline' && (!bind.articleId || !bind.blockId))
    || (bind.target === 'bag' && !bind.bagId)

  const submit = async event => {
    event.preventDefault()
    if (!prompt.trim() || bindInvalid || uploadingRef) return
    const done = await libraryPost('library/generate', {
      prompt,
      aspect,
      count: bind.target === 'inline' ? 1 : count,
      styleId: styleId || null,
      referenceRef: ref?.ref ?? null,
      bindTo: bind.target === 'none' ? null : bind,
    })
    if (done) onClose()
  }

  return (
    <div
      className="ws-lib-scrim"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}
      onDragOver={event => { event.preventDefault(); event.stopPropagation() }}
      onDrop={event => { event.preventDefault(); event.stopPropagation() }}
    >
      <aside
        ref={drawerRef}
        className="ws-lib-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ws-lib-drawer-title"
        onPaste={handlePaste}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <form onSubmit={submit} className="ws-lib-drawer-body">
          <header className="ws-lib-drawer-head">
            <div>
              <h2 id="ws-lib-drawer-title">{ref ? '图生图' : '生图'}</h2>
              <span className="ws-lib-drawer-hint">生成后自动入库，可随时精修或绑定</span>
            </div>
            <button type="button" className="ws-lib-lb-close" aria-label="关闭" onClick={onClose}>×</button>
          </header>

          <div className="ws-lib-drawer-scroll">
            <label className="ws-lib-field">
              <div className="ws-lib-flabel">
                <b>提示词</b>
                <span>描述画面主体、光线与留白</span>
              </div>
              <div className="ws-lib-pwrap">
                <textarea
                  ref={promptRef}
                  rows={5}
                  value={prompt}
                  maxLength={2000}
                  placeholder="比如：宣纸质感的蓝鲸跃出水面，留白多，适合做封面"
                  onChange={event => setPrompt(event.target.value)}
                />
                <small className="ws-lib-count-hint">{prompt.length} / 2000</small>
              </div>
            </label>

            <div className="ws-lib-field">
              <div className="ws-lib-flabel">
                <b>参考图</b>
                <span>可选 · 传图即转为图生图</span>
              </div>
              {img2imgBlocked && !ref ? (
                <p className="ws-lib-drop is-disabled">当前自定义生图接口没开图生图，只能文生图。可以在设置里打开。</p>
              ) : ref ? (
                <div className="ws-lib-ref">
                  <img src={apiUrl(ref.url)} alt="" />
                  <div className="ws-lib-ref-info">
                    <strong>{ref.title || ref.articleTitle || '已选参考图'}</strong>
                    <span>新图会挂在它的版本链下</span>
                    <button type="button" className="ws-lib-ulink" disabled={uploadingRef} onClick={() => setRef(null)}>移除参考图</button>
                  </div>
                </div>
              ) : (
                <label
                  className={`ws-lib-drop${dropActive ? ' is-active' : ''}${uploadingRef ? ' is-uploading' : ''}`}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                >
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    disabled={uploadingRef}
                    onChange={event => {
                      pickFile(event.target.files?.[0])
                      event.target.value = ''
                    }}
                  />
                  <span>{uploadingRef ? '正在上传参考图…' : '拖入、粘贴或选择一张 PNG / JPEG'}</span>
                </label>
              )}
            </div>

            <fieldset className="ws-lib-field">
              <legend className="ws-lib-flabel"><b>比例</b><span>生成后自动裁成精确比例</span></legend>
              <div className="ws-lib-aspects">
                {ASPECTS.map(item => (
                  <label key={item.id} className={`ws-lib-aspect is-${item.id}${aspect === item.id ? ' is-on' : ''}`}>
                    <input type="radio" name="aspect" value={item.id} checked={aspect === item.id} onChange={() => setAspect(item.id)} />
                    <i aria-hidden="true" />
                    <span>{item.label}</span>
                    <small>{item.hint}</small>
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="ws-lib-field">
              <div className="ws-lib-flabel"><b>画风</b><span>可选 · 沿用插图风格库</span></div>
              <select value={styleId} onChange={event => setStyleId(event.target.value)}>
                <option value="">不套画风，完全按提示词</option>
                {styles.map(style => <option key={style.id} value={style.id}>{style.name}</option>)}
              </select>
            </label>

            <div className="ws-lib-field ws-lib-field-row">
              <div className="ws-lib-flabel">
                <b>张数</b>
                {bind.target === 'inline' ? <span>绑定段落限 1 张</span> : null}
              </div>
              <div className="ws-lib-seg" role="group" aria-label="生成张数">
                {[1, 2, 3, 4].map(n => (
                  <button
                    key={n}
                    type="button"
                    className={count === n ? 'is-on' : ''}
                    aria-pressed={count === n}
                    disabled={bind.target === 'inline' && n > 1}
                    onClick={() => setCount(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <BindTargetPicker value={bind} onChange={setBind} articles={library?.articles ?? []} bags={library?.bags ?? []} />
          </div>

          <footer className="ws-lib-drawer-foot">
            <button type="button" className="ws-lib-btn is-line" onClick={onClose}>取消</button>
            <button type="submit" className="ws-lib-btn is-dark" disabled={!prompt.trim() || bindInvalid || uploadingRef || pending === 'library/generate'}>
              {uploadingRef ? '上传参考图中…' : pending === 'library/generate' ? '提交中…' : `生成 ${count} 张`}
            </button>
          </footer>
        </form>
      </aside>
    </div>
  )
}

export function BindTargetPicker({ value, onChange, articles, bags }) {
  const [blocks, setBlocks] = React.useState([])
  const [loadingBlocks, setLoadingBlocks] = React.useState(false)

  React.useEffect(() => {
    if (value.target !== 'inline' || !value.articleId) {
      setBlocks([])
      return
    }
    let alive = true
    setLoadingBlocks(true)
    requestLibraryBlocks(value.articleId).then(list => {
      if (!alive) return
      setBlocks(list)
      setLoadingBlocks(false)
    })
    return () => { alive = false }
  }, [value.target, value.articleId])

  const eligibleBlocks = blocks.filter(block => ['para', 'list', 'quote', 'heading'].includes(block.kind))

  const switchTarget = target => {
    if (target === 'cover') onChange({ target, articleId: articles[0]?.id ?? '' })
    else if (target === 'inline') onChange({ target, articleId: articles[0]?.id ?? '', blockId: '' })
    else if (target === 'bag') onChange({ target, bagId: bags[0]?.id ?? '' })
    else onChange({ target: 'none' })
  }

  return (
    <fieldset className="ws-lib-field">
      <legend className="ws-lib-flabel"><b>生成后去向</b><span>也可以先放散页，稍后再绑</span></legend>
      <select value={value.target} onChange={event => switchTarget(event.target.value)}>
        <option value="none">先不绑定，留在散页</option>
        <option value="cover" disabled={!articles.length}>某篇文章的封面候选</option>
        <option value="inline" disabled={!articles.length}>某篇文章的插图 · 指定段落</option>
        <option value="bag" disabled={!bags.length}>备稿选题袋</option>
      </select>
      {value.target === 'cover' || value.target === 'inline' ? (
        <select
          value={value.articleId ?? ''}
          onChange={event => onChange({ ...value, articleId: event.target.value, ...(value.target === 'inline' ? { blockId: '' } : {}) })}
          required
        >
          <option value="" disabled>选择文章</option>
          {articles.map(article => <option key={article.id} value={article.id}>{article.title}</option>)}
        </select>
      ) : null}
      {value.target === 'inline' && value.articleId ? (
        loadingBlocks ? (
          <p className="ws-note">正在读取段落…</p>
        ) : (
          <select value={value.blockId ?? ''} onChange={event => onChange({ ...value, blockId: event.target.value })} required>
            <option value="" disabled>选择锚点段落</option>
            {eligibleBlocks.map((block, index) => (
              <option key={block.id} value={block.id} disabled={block.taken}>
                {String(index + 1).padStart(2, '0')} · {block.excerpt || '（空段落）'}{block.taken ? '（已有插图）' : ''}
              </option>
            ))}
          </select>
        )
      ) : null}
      {value.target === 'bag' ? (
        <select value={value.bagId ?? ''} onChange={event => onChange({ ...value, bagId: event.target.value })} required>
          <option value="" disabled>选择选题袋</option>
          {bags.map(bag => <option key={bag.id} value={bag.id}>{bag.title}</option>)}
        </select>
      ) : null}
    </fieldset>
  )
}
