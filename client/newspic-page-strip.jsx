// client/newspic-page-strip.jsx
// 独立贴图画布的页面条：缩略页拖动排序、右键或选中页的「⋯」前移 / 后移 / 删除、「加一页」菜单，以及 AI 新页对话框。
import React from 'react'
import { createPortal } from 'react-dom'
import { isImagePage } from '../src/newspic-model.js'
import { MAX_RUN_PAGES } from './newspic-page-ops.js'
import { apiUrl } from './runtime.js'

const useDismiss = (open, close, refs) => {
  React.useEffect(() => {
    if (!open) return undefined
    const onPointerDown = event => {
      if (refs.some(r => r.current?.contains(event.target))) return
      close()
    }
    const onKeyDown = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, close])
}

export function NewspicPageStrip({
  cards, pages, selectedIndex, staleIds, locked, placeholderOf,
  onSelect, onMove, onDelete, onAddLibrary, onAddUpload, onAddAi,
}) {
  const [menu, setMenu] = React.useState(null) // { index, x, confirm }
  const [addOpen, setAddOpen] = React.useState(false)
  const [drag, setDrag] = React.useState(null) // { from, over }
  const stripRef = React.useRef(null)
  const menuRef = React.useRef(null)
  const addRef = React.useRef(null)
  const closeMenu = React.useCallback(() => setMenu(null), [])
  const closeAdd = React.useCallback(() => setAddOpen(false), [])
  useDismiss(Boolean(menu), closeMenu, [menuRef])
  useDismiss(addOpen, closeAdd, [addRef])
  React.useEffect(() => { if (locked) { setMenu(null); setAddOpen(false) } }, [locked])

  const pageById = new Map(pages.map(p => [p.id, p]))
  const stale = new Set(staleIds)
  const full = cards.length >= MAX_RUN_PAGES
  const last = cards.length - 1

  const openMenu = (event, index) => {
    event.preventDefault()
    if (locked) return
    onSelect(index)
    const box = stripRef.current?.getBoundingClientRect()
    const at = (event.currentTarget.closest('.ws-np-strip-item') ?? event.currentTarget).getBoundingClientRect()
    setMenu({ index, x: Math.round(at.left - (box?.left ?? 0)), confirm: false })
  }
  const act = fn => { setMenu(null); setAddOpen(false); fn() }

  return (
    <div ref={stripRef} className="ws-np-strip ws-cd-hud" role="toolbar" aria-label="页面">
      <ol className="ws-np-strip-list">
        {cards.map((card, index) => {
          const page = pageById.get(card.id)
          const image = isImagePage(page)
          const hold = !image && !card.html ? placeholderOf(card.id) : null
          const isStale = stale.has(card.id)
          const drop = drag && drag.over === index && drag.from !== index
          return (
            <li key={card.id || index} className="ws-np-strip-item">
              <button
                type="button"
                className={`ws-np-thumb${index === selectedIndex ? ' is-on' : ''}${drop ? (drag.from < index ? ' is-drop-after' : ' is-drop-before') : ''}${drag?.from === index ? ' is-dragging' : ''}`}
                draggable={!locked}
                aria-label={`第 ${index + 1} 页${image ? '（图片页）' : ''}${isStale ? '，位置变了' : ''}`}
                aria-current={index === selectedIndex || undefined}
                title={card.heading || page?.heading || (image ? '图片页' : page?.body || '')}
                onClick={() => onSelect(index)}
                onContextMenu={event => openMenu(event, index)}
                onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); setDrag({ from: index, over: index }) }}
                onDragOver={event => { if (!drag) return; event.preventDefault(); if (drag.over !== index) setDrag({ ...drag, over: index }) }}
                onDrop={event => { event.preventDefault(); const from = drag?.from; setDrag(null); if (!locked && from != null && from !== index) onMove(from, index) }}
                onDragEnd={() => setDrag(null)}
              >
                {image
                  ? <img src={apiUrl(page.imagePage.url)} alt="" draggable={false} />
                  : <span className="ws-np-thumb-text">{card.heading || page?.heading || page?.body || 'AI 新页'}</span>}
                <b className="ws-np-thumb-no">{index + 1}</b>
                {hold ? <span className={`ws-np-thumb-hold is-${hold}`}>{hold === 'drawing' ? '出图中' : '出图失败'}</span> : null}
              </button>
              {index === selectedIndex && !locked ? (
                <button
                  type="button"
                  className="ws-np-thumb-more"
                  aria-label={`第 ${index + 1} 页的操作`}
                  title="前移 / 后移 / 删除"
                  aria-haspopup="menu"
                  aria-expanded={menu?.index === index}
                  onClick={event => openMenu(event, index)}
                >
                  ⋯
                </button>
              ) : null}
              {isStale ? <span className="ws-np-stale">位置变了</span> : null}
            </li>
          )
        })}
      </ol>
      <div ref={addRef} className="ws-np-add">
        <button
          type="button"
          className="ws-np-add-btn"
          disabled={locked || full}
          title={full ? `每版最多 ${MAX_RUN_PAGES} 页` : '插在当前页后面'}
          aria-haspopup="menu"
          aria-expanded={addOpen}
          onClick={() => setAddOpen(v => !v)}
        >
          ＋ 加一页
        </button>
        {addOpen ? (
          <div className="ws-np-menu is-add" role="menu">
            <button type="button" role="menuitem" onClick={() => act(onAddLibrary)}>从图库选</button>
            <button type="button" role="menuitem" onClick={() => act(onAddUpload)}>上传图片</button>
            <button type="button" role="menuitem" onClick={() => act(onAddAi)}>AI 新设计一页</button>
          </div>
        ) : null}
      </div>
      {menu ? (
        <div ref={menuRef} className="ws-np-menu" role="menu" style={{ left: `${menu.x}px` }}>
          {menu.confirm ? (
            <>
              <span className="ws-np-menu-note">删除第 {menu.index + 1} 页？</span>
              <button type="button" role="menuitem" className="is-danger" onClick={() => act(() => onDelete(menu.index))}>删除</button>
              <button type="button" role="menuitem" onClick={closeMenu}>取消</button>
            </>
          ) : (
            <>
              <button type="button" role="menuitem" disabled={menu.index === 0} onClick={() => act(() => onMove(menu.index, menu.index - 1))}>前移</button>
              <button type="button" role="menuitem" disabled={menu.index === last} onClick={() => act(() => onMove(menu.index, menu.index + 1))}>后移</button>
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                disabled={cards.length <= 1}
                title={cards.length <= 1 ? '至少保留 1 页' : undefined}
                onClick={() => setMenu({ ...menu, confirm: true })}
              >
                删除这一页
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

export function NewspicAiPageDialog({ open, choices, onSubmit, onClose }) {
  const [body, setBody] = React.useState('')
  const [picked, setPicked] = React.useState([])
  const [submitting, setSubmitting] = React.useState(false)
  React.useEffect(() => { if (open) { setBody(''); setPicked([]) } }, [open])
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

  const toggle = id => setPicked(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  const submit = async () => {
    if (!body.trim() || submitting) return
    setSubmitting(true)
    try {
      await onSubmit({ body: body.trim(), assetIds: picked })
    } finally {
      setSubmitting(false)
    }
  }

  const node = (
    <div className="ws-libpick-scrim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className="ws-libpick ws-np-ai" role="dialog" aria-modal="true" aria-label="AI 新设计一页">
        <header className="ws-libpick-head">
          <strong>AI 新设计一页</strong>
          <span>插在当前页后面，生成后自动出图</span>
          <button type="button" className="ws-libpick-close" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        <div className="ws-np-ai-body">
          <textarea
            className="ws-np-ai-input"
            placeholder="这一页想讲什么"
            maxLength={120}
            rows={4}
            value={body}
            autoFocus
            onChange={event => setBody(event.target.value)}
          />
          {choices.length ? (
            <div className="ws-np-ai-assets" role="group" aria-label="用到的素材">
              <span className="ws-np-ai-label">用到的素材（本作品已有）</span>
              <div className="ws-np-ai-grid">
                {choices.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`ws-np-ai-asset${picked.includes(item.id) ? ' is-on' : ''}`}
                    aria-pressed={picked.includes(item.id)}
                    title={item.name}
                    onClick={() => toggle(item.id)}
                  >
                    <img src={apiUrl(`newspic/assets?hash=${item.hash}`)} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="ws-np-ai-foot">
            <button type="button" className="ws-xe-btn is-muted" onClick={onClose}>取消</button>
            <button type="button" className="ws-xe-btn is-primary" disabled={!body.trim() || submitting} onClick={() => void submit()}>
              {submitting ? '正在加页…' : '加这一页'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
  const root = typeof document !== 'undefined' ? document.querySelector('.ws-root') || document.body : null
  return root ? createPortal(node, root) : node
}
