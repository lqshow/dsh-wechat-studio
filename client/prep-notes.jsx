import React from 'react'
import { SlidingTabs } from './motion.jsx'
import { prepAct, toast } from './state.js'
import { getHostKind } from './runtime.js'
import { noteDisplayText } from './prep-model.js'
import { PrepIcon, prepAssetUrl, formatRelativeTime, extractImageFromTransfer } from './prep-shared.jsx'

const NOTE_FILTER_TABS = [
  ['all', '全部'],
  ['link', '链接'],
  ['image', '截图'],
]

const bagLabel = bag => (bag.type === 'sponsored' ? `商单 · ${bag.title}` : bag.title)

export function CaptureBox({
  inputRef,
  text,
  onTextChange,
  file,
  previewUrl,
  onPickImage,
  onClearImage,
  dragOver,
  onDragOverChange,
  bags,
  targetBag,
  onTargetChange,
  capturing,
  onSubmit,
}) {
  const fileRef = React.useRef(null)
  const empty = !text.trim() && !file
  return (
    <section
      className={`ws-prep-cap${dragOver ? ' is-drag-over' : ''}`}
      aria-label="随手速记"
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        onDragOverChange(true)
      }}
      onDragLeave={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) onDragOverChange(false)
      }}
      onDrop={e => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        onDragOverChange(false)
        const dropped = extractImageFromTransfer(e.dataTransfer)
        if (dropped) onPickImage(dropped)
      }}
    >
      <textarea
        ref={inputRef}
        className="ws-prep-cap-input"
        rows={2}
        value={text}
        maxLength={4000}
        disabled={capturing}
        aria-label="记一张纸条"
        placeholder={targetBag ? `记进「${targetBag.title}」` : '记一句灵感、贴个链接或截图'}
        onChange={e => onTextChange(e.target.value)}
        onPaste={e => {
          const pasted = extractImageFromTransfer(e.clipboardData)
          if (pasted) {
            e.preventDefault()
            onPickImage(pasted)
          }
        }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            onSubmit()
          }
        }}
      />

      {file && previewUrl ? (
        <div className="ws-prep-cap-img">
          <img src={previewUrl} alt="待上传截图预览" />
          <span>{file.name || '剪贴板截图'}</span>
          <button type="button" className="ws-prep-icon-btn" aria-label="移除截图" onClick={onClearImage}>
            <PrepIcon name="close" size={13} />
          </button>
        </div>
      ) : null}

      <div className="ws-prep-cap-foot">
        <button
          type="button"
          className="ws-prep-icon-btn is-lg"
          title="附一张截图（PNG / JPEG / GIF / WebP，10 MB 以内）"
          aria-label="添加截图"
          disabled={capturing}
          onClick={() => fileRef.current?.click()}
        >
          <PrepIcon name="image" size={16} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
          hidden
          onChange={e => {
            const picked = e.target.files?.[0]
            if (picked) onPickImage(picked)
            e.target.value = ''
          }}
        />
        <label className="ws-prep-cap-target">
          <span className="ws-prep-cap-target-text" aria-hidden="true">放进 <b>{targetBag ? targetBag.title : '纸条'}</b></span>
          <PrepIcon name="down" size={12} />
          <select
            aria-label="投递目标"
            value={targetBag?.id ?? ''}
            disabled={capturing}
            onChange={e => onTargetChange(e.target.value || null)}
          >
            <option value="">纸条</option>
            {bags.map(bag => <option key={bag.id} value={bag.id}>{bagLabel(bag)}</option>)}
          </select>
        </label>
        <span className="ws-prep-cap-hint" aria-hidden="true">Shift+⏎ 换行</span>
        <button
          type="button"
          className="ws-prep-cap-submit"
          disabled={capturing || empty}
          onClick={onSubmit}
        >
          {capturing ? '记录中…' : targetBag ? '投递' : '记下'}
        </button>
      </div>
    </section>
  )
}

export function NotesSection({
  summary,
  noteFilter,
  onFilterChange,
  selectedCount,
  onClearSelection,
  settledExpanded,
  onToggleSettled,
  hasModel,
  onCluster,
  renderNote,
}) {
  const { freshFreeNotes: fresh, settledFreeNotes: settled } = summary
  const freeCount = summary.counts.freeNotes
  return (
    <section className="ws-prep-notes" aria-label="纸条">
      <div className="ws-prep-head ws-prep-list-head">
        <h2>纸条 <span>{freeCount}</span></h2>
        <div className="ws-prep-list-tools">
          {selectedCount > 0 ? (
            <button type="button" className="ws-prep-text-btn" onClick={onClearSelection}>取消已选（{selectedCount}）</button>
          ) : null}
          <SlidingTabs activeKey={noteFilter} className="ws-tabs ws-prep-seg" role="group" aria-label="纸条筛选">
            {NOTE_FILTER_TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={noteFilter === id ? 'is-on' : ''}
                aria-pressed={noteFilter === id}
                onClick={() => onFilterChange(id)}
              >{label}</button>
            ))}
          </SlidingTabs>
        </div>
      </div>

      {fresh.length === 0 && settled.length === 0 ? (
        <p className="ws-prep-empty">
          {summary.hasQuery || noteFilter !== 'all'
            ? '没有符合条件的纸条。'
            : '还没有纸条。想到什么，在上面记一句就行。'}
        </p>
      ) : (
        <>
          {fresh.length > 0 ? (
            <ul className="ws-prep-note-list">{fresh.map(renderNote)}</ul>
          ) : null}
          {settled.length > 0 ? (
            <>
              {summary.collapseSettled ? (
                <button
                  type="button"
                  className="ws-prep-past-toggle"
                  aria-expanded={settledExpanded}
                  onClick={onToggleSettled}
                >
                  更早的纸条（{settled.length}）
                  <PrepIcon name="down" size={12} />
                </button>
              ) : (
                <h3 className="ws-prep-note-group">更早的纸条（{settled.length}）</h3>
              )}
              {!summary.collapseSettled || settledExpanded ? (
                <ul className="ws-prep-note-list">{settled.map(renderNote)}</ul>
              ) : null}
            </>
          ) : null}
        </>
      )}

      {freeCount >= 5 ? (
        <button
          type="button"
          className="ws-prep-cluster-btn"
          disabled={!hasModel}
          title={hasModel
            ? '从当前自由纸条中按需提炼 1～3 组可写选题角度'
            : getHostKind() === 'antigravity'
              ? '当前为 Antigravity 对话协作模式，如需面板内 AI 提炼请在右上角「Antigravity 对话」中配置自有 API Key'
              : '未配置可用模型，请先在 DeepSeek Harness 配置模型'}
          onClick={onCluster}
        >
          <PrepIcon name="spark" size={14} />从纸条里理出可写角度
        </button>
      ) : null}
    </section>
  )
}

export function NoteRow({
  note,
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

  const time = formatRelativeTime(note.updatedAt || note.createdAt)
  const imageAlt = note.text || note.image?.name || '截图'

  return (
    <li
      className={`ws-prep-note${selected ? ' is-selected' : ''}${selectionMode ? ' is-selecting' : ''}${menuOpen ? ' is-menu-open' : ''}`}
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
        if (editing || e.target.closest('button, a, input, textarea, label, .ws-prep-menu')) return
        if (selectionMode || e.metaKey || e.ctrlKey || e.shiftKey) {
          onToggleSelect(note.id)
        }
      }}
    >
      <label className="ws-prep-note-check">
        <input
          type="checkbox"
          aria-label="选择这条纸条"
          checked={selected}
          onChange={() => onToggleSelect(note.id)}
        />
      </label>

      <i className="ws-prep-note-kind" aria-hidden="true">
        {note.kind === 'link' ? '链' : note.kind === 'image' ? '图' : '文'}
      </i>

      <div className="ws-prep-note-main">
        {note.kind === 'image' && note.image ? (
          <button
            type="button"
            className="ws-prep-note-thumb"
            aria-label="放大截图"
            onClick={() => onPreviewImage?.({ src: prepAssetUrl(note.image), alt: imageAlt })}
          >
            <img src={prepAssetUrl(note.image)} alt={imageAlt} loading="lazy" />
          </button>
        ) : null}

        {editing ? (
          <div className="ws-prep-note-edit">
            <textarea
              rows={3}
              maxLength={4000}
              value={editText}
              autoFocus
              aria-label="编辑纸条"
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
            <div className="ws-prep-note-edit-foot">
              <button type="button" className="ws-prep-small-btn" onClick={() => setEditing(false)}>取消</button>
              <button type="button" className="ws-prep-small-btn is-primary" onClick={() => void saveEdit()}>保存</button>
            </div>
          </div>
        ) : note.text ? (
          <p className="ws-prep-note-text">{noteDisplayText(note)}</p>
        ) : note.image?.name ? (
          <p className="ws-prep-note-text is-muted">{note.image.name}</p>
        ) : null}

        <div className="ws-prep-note-bottom">
          {note.kind === 'link' && note.link ? (
            <span className="ws-prep-note-meta">
              <a href={note.link.url} target="_blank" rel="noopener noreferrer">
                <PrepIcon name="link" size={12} /><span>{note.link.host}</span>
              </a>
              <span> · {time}</span>
            </span>
          ) : (
            <span className="ws-prep-note-meta">{time}</span>
          )}
          {editing ? null : (
            <span className="ws-prep-note-acts">
              <span className="ws-prep-menu-wrap" ref={menuRef}>
                <button
                  type="button"
                  className="ws-prep-small-btn"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen(v => !v)}
                >放进袋子</button>
                {menuOpen ? (
                  <div className="ws-prep-menu" role="menu">
                    {activeBags.length ? activeBags.map(bag => (
                      <button
                        key={bag.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          void onAssignToBag(note.id, bag)
                        }}
                      >{bagLabel(bag)}</button>
                    )) : <p className="ws-prep-menu-empty">还没有活跃选题袋</p>}
                    <button
                      type="button"
                      role="menuitem"
                      className="is-new"
                      onClick={() => {
                        setMenuOpen(false)
                        onCreateBagFromNote(note)
                      }}
                    >+ 新建选题袋并放入</button>
                  </div>
                ) : null}
              </span>
              <button
                type="button"
                className="ws-prep-icon-btn"
                title="编辑"
                aria-label="编辑纸条"
                onClick={() => {
                  setEditText(note.text ?? '')
                  setEditing(true)
                }}
              >
                <PrepIcon name="edit" size={14} />
              </button>
              <button
                type="button"
                className="ws-prep-icon-btn"
                title="删除"
                aria-label="删除纸条"
                onClick={() => void prepAct('prep/notes/delete', { ids: [note.id] })}
              >
                <PrepIcon name="trash" size={14} />
              </button>
            </span>
          )}
        </div>
      </div>
    </li>
  )
}

export function BatchDock({
  closing,
  selectedCount,
  bags,
  assignOpen,
  onToggleAssign,
  onCloseAssign,
  onAssign,
  promote,
  onPromoteTitleChange,
  onClosePromote,
  onRunPromote,
  onTogglePromote,
  hasModel,
  deleteDisabled,
  onCreateBag,
  onDelete,
  onClear,
}) {
  const busy = Boolean(promote?.busyMode)
  return (
    <div className={`ws-prep-dock${closing ? ' is-closing' : ''}`}>
      {promote ? (
        <div className="ws-prep-dock-pop" role="region" aria-label="直接放上稿面确认">
          <div className="ws-prep-dock-pop-head">
            <label className="ws-prep-dock-field">
              <span>选题方向</span>
              <input
                value={promote.title}
                maxLength={120}
                autoFocus
                disabled={busy}
                placeholder="填一句方向…"
                onChange={e => onPromoteTitleChange(e.target.value)}
              />
            </label>
            <button type="button" className="ws-prep-icon-btn" aria-label="收起确认条" disabled={busy} onClick={onClosePromote}>
              <PrepIcon name="close" size={14} />
            </button>
          </div>
          <p className="ws-prep-dock-note">将自动合袋收拢已选 {selectedCount} 条纸条并挂接至稿面</p>
          <div className="ws-prep-dock-pop-actions">
            <button type="button" className="ws-prep-btn" disabled={busy} onClick={() => onRunPromote('blank')}>
              {promote.busyMode === 'blank' ? '正在创建…' : '空白稿面（挂原纸条）'}
            </button>
            <button
              type="button"
              className="ws-prep-btn is-primary"
              disabled={!hasModel || busy}
              title={hasModel ? '由 AI 带这几条纸条起草初稿' : '未配置可用模型，请改用「空白稿面」'}
              onClick={() => onRunPromote('ai')}
            >
              <PrepIcon name="spark" size={13} />
              {promote.busyMode === 'ai' ? '正在起草…' : 'AI 带料起草'}
            </button>
          </div>
        </div>
      ) : null}

      {assignOpen ? (
        <div className="ws-prep-dock-pop" role="menu" aria-label="选择目标袋子">
          <div className="ws-prep-dock-pop-head">
            <span>归入哪个选题袋？</span>
            <button type="button" className="ws-prep-icon-btn" aria-label="关闭" onClick={onCloseAssign}>
              <PrepIcon name="close" size={13} />
            </button>
          </div>
          {bags.length > 0 ? (
            <div className="ws-prep-dock-list">
              {bags.map(bag => (
                <button key={bag.id} type="button" role="menuitem" onClick={() => onAssign(bag)}>
                  <span>{bagLabel(bag)}</span>
                  <small>{bag.noteCount} 条</small>
                </button>
              ))}
            </div>
          ) : (
            <p className="ws-prep-dock-note">还没有活跃选题袋，可以直接点「合成新选题袋」。</p>
          )}
        </div>
      ) : null}

      <div className="ws-prep-dock-bar" role="toolbar" aria-label="批量操作">
        <span className="ws-prep-dock-count">已选 <b>{selectedCount}</b> 条</span>
        <button type="button" className="ws-prep-dock-btn" onClick={onCreateBag}>合成新选题袋</button>
        <button type="button" className={`ws-prep-dock-btn${assignOpen ? ' is-on' : ''}`} aria-expanded={assignOpen} onClick={onToggleAssign}>归入已有袋子</button>
        <button type="button" className={`ws-prep-dock-btn${promote ? ' is-on' : ''}`} aria-expanded={Boolean(promote)} onClick={onTogglePromote}>直接放上稿面写</button>
        <button type="button" className="ws-prep-dock-btn is-bad" disabled={deleteDisabled} onClick={onDelete}>删除</button>
        <button type="button" className="ws-prep-dock-btn is-close" aria-label="取消选择" onClick={onClear}>
          <PrepIcon name="close" size={14} />
        </button>
      </div>
    </div>
  )
}
