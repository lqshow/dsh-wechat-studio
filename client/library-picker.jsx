// client/library-picker.jsx
// 图库选择层：贴图画布「从图库选」用的缩略图网格，只列图库自有图，最新在前。
import React from 'react'
import { createPortal } from 'react-dom'
import { pickableLibraryImages } from './library-model.js'
import { apiUrl } from './runtime.js'
import { loadLibrary, useStudio } from './state.js'

export function LibraryPicker({ open, onPick, onClose }) {
  const library = useStudio(s => s.library)
  const error = useStudio(s => s.libraryError)
  const [picking, setPicking] = React.useState('')
  const images = React.useMemo(() => pickableLibraryImages(library), [library])

  React.useEffect(() => {
    if (open) void loadLibrary({ quiet: true })
  }, [open])

  React.useEffect(() => {
    if (!open) return undefined
    const onKeyDown = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, onClose])

  if (!open) return null

  const pick = async item => {
    if (picking) return
    setPicking(item.id)
    try {
      await onPick(item)
    } finally {
      setPicking('')
    }
  }

  const body = !library && !error ? <p className="ws-libpick-empty ws-shimmer">正在打开图库…</p>
    : !images.length ? <p className="ws-libpick-empty">{error ? `图库加载失败：${error}` : '图库里还没有图，先去图库上传或生成一张'}</p>
      : (
        <div className="ws-libpick-grid">
          {images.map(item => (
            <button
              key={item.id}
              type="button"
              className={`ws-libpick-tile${picking === item.id ? ' is-busy' : ''}`}
              title={item.title || undefined}
              aria-label={item.title || '图库图片'}
              disabled={Boolean(picking)}
              onClick={() => void pick(item)}
            >
              <img src={apiUrl(item.url)} alt="" loading="lazy" decoding="async" />
              {item.width && item.height ? <span className="ws-libpick-dim">{item.width} × {item.height}</span> : null}
            </button>
          ))}
        </div>
      )

  const node = (
    <div className="ws-libpick-scrim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className="ws-libpick" role="dialog" aria-modal="true" aria-label="从图库选">
        <header className="ws-libpick-head">
          <strong>从图库选</strong>
          <span>{picking ? '正在放进贴图素材…' : images.length ? `${images.length} 张` : ''}</span>
          <button type="button" className="ws-libpick-close" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        {body}
      </div>
    </div>
  )
  const root = typeof document !== 'undefined' ? document.querySelector('.ws-root') || document.body : null
  return root ? createPortal(node, root) : node
}
