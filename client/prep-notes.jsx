import React from 'react'
import { prepAct, toast } from './state.js'
import { PrepIcon, prepAssetUrl, formatRelativeTime } from './prep-shared.jsx'

export function FreeNoteCard({
  note,
  settled,
  selected,
  selectionMode,
  activeBags,
  onToggleSelect,
  onDragStartNote,
  onDragEndNote,
  onAssignToBag,
  onCreateBagFromNote,
  onPreviewImage,
}) {
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [editing, setEditing] = React.useState(false)
  const [editText, setEditText] = React.useState(note.text ?? '')
  const menuRef = React.useRef(null)

  React.useEffect(() => {
    if (!menuOpen) return undefined
    const dismiss = event => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [menuOpen])

  const saveEdit = async () => {
    const trimmed = editText.trim()
    if (!trimmed && !note.image) {
      toast('纸条内容不能为空', true)
      return
    }
    if (trimmed !== note.text) {
      await prepAct('prep/notes/update', { id: note.id, text: trimmed })
    }
    setEditing(false)
  }

  return (
    <article
      className={`ws-prep-note-card${settled ? ' is-settled' : ''}${selected ? ' is-selected' : ''}${note.kind === 'image' ? ' is-image' : ''}`}
      draggable={!editing}
      onDragStart={e => {
        if (editing) { e.preventDefault(); return }
        e.dataTransfer.setData('application/x-ws-prep-note', note.id)
        e.dataTransfer.setData('text/plain', note.id)
        e.dataTransfer.effectAllowed = 'move'
        onDragStartNote(note.id)
      }}
      onDragEnd={onDragEndNote}
      onClick={e => {
        if (editing || e.target.closest('button, a, input, textarea, .ws-prep-assign-menu')) return
        if (selectionMode || e.metaKey || e.ctrlKey || e.shiftKey) {
          onToggleSelect(note.id)
        }
      }}
    >
      <div className="ws-prep-note-top">
        <label className="ws-prep-note-select" onClick={e => e.stopPropagation()}>
          <input
            type="checkbox"
            aria-label="选择这条纸条"
            checked={selected}
            onChange={() => onToggleSelect(note.id)}
          />
        </label>
        <span className="ws-prep-note-kind">
          {note.kind === 'image' ? '截图' : note.kind === 'link' ? '链接' : '纸条'}
        </span>
        <div className="ws-prep-note-actions">
          <div className="ws-prep-assign-wrap" ref={menuRef}>
            <button
              type="button"
              className="ws-prep-note-action"
              aria-expanded={menuOpen}
              title="归入选题袋"
              onClick={e => { e.stopPropagation(); setMenuOpen(v => !v) }}
            >
              归入袋子 ▾
            </button>
            {menuOpen ? (
              <div className="ws-prep-assign-menu" role="menu" onClick={e => e.stopPropagation()}>
                {activeBags.length ? activeBags.map(bag => (
                  <button
                    key={bag.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false)
                      void onAssignToBag(note.id, bag)
                    }}
                  >
                    {bag.type === 'sponsored' ? <span className="ws-prep-mini-dot" /> : null}
                    <span>{bag.title}</span>
                  </button>
                )) : <p className="ws-muted ws-small ws-prep-assign-empty">还没有活跃选题袋</p>}
                <button
                  type="button"
                  role="menuitem"
                  className="ws-prep-assign-new"
                  onClick={() => {
                    setMenuOpen(false)
                    onCreateBagFromNote(note)
                  }}
                >
                  + 新建选题袋并放入
                </button>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="ws-prep-note-icon"
            title="编辑"
            aria-label="编辑纸条"
            onClick={e => {
              e.stopPropagation()
              setEditText(note.text ?? '')
              setEditing(true)
            }}
          >
            <PrepIcon name="edit" size={13} />
          </button>
          <button
            type="button"
            className="ws-prep-note-icon"
            title="删除"
            aria-label="删除纸条"
            onClick={e => {
              e.stopPropagation()
              void prepAct('prep/notes/delete', { ids: [note.id] })
            }}
          >
            <PrepIcon name="trash" size={13} />
          </button>
        </div>
      </div>

      {note.kind === 'image' && note.image ? (
        <button
          type="button"
          className="ws-prep-note-media"
          onClick={e => {
            e.stopPropagation()
            onPreviewImage?.({ src: prepAssetUrl(note.image), alt: note.text || note.image.name || '截图' })
          }}
        >
          <img src={prepAssetUrl(note.image)} alt={note.text || note.image.name || '截图'} loading="lazy" />
        </button>
      ) : null}

      {note.kind === 'link' && note.link ? (
        <a
          className="ws-prep-link-pill"
          href={note.link.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={e => e.stopPropagation()}
        >
          <PrepIcon name="link" size={12} />{note.link.host}
        </a>
      ) : null}

      {editing ? (
        <div className="ws-prep-inline-edit" onClick={e => e.stopPropagation()}>
          <textarea
            rows={3}
            maxLength={4000}
            value={editText}
            autoFocus
            onChange={e => setEditText(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Escape') { e.stopPropagation(); setEditing(false) }
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                void saveEdit()
              }
            }}
          />
          <div className="ws-prep-inline-edit-foot">
            <button type="button" className="ws-btn ws-prep-mini-btn" onClick={() => setEditing(false)}>取消</button>
            <button type="button" className="ws-btn is-primary ws-prep-mini-btn" onClick={() => void saveEdit()}>保存</button>
          </div>
        </div>
      ) : note.text ? (
        <p className="ws-prep-note-body">{note.text}</p>
      ) : note.image?.name ? (
        <p className="ws-prep-note-body ws-muted">{note.image.name}</p>
      ) : null}

      <div className="ws-prep-note-foot">
        <span className="ws-prep-note-time">{formatRelativeTime(note.updatedAt || note.createdAt)}</span>
        {settled ? <span className="ws-prep-note-settled-tag">沉淀</span> : null}
      </div>
    </article>
  )
}
