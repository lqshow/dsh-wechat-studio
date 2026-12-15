import React from 'react'

export function MaterialMentionsMenu({
  open = false,
  candidates = [],
  activeIndex = 0,
  onSelect,
  onClose,
}) {
  if (!open || !candidates.length) return null
  return (
    <div className="ws-newspic-mentions" role="listbox" aria-label="引用素材候选">
      {candidates.map((item, idx) => (
        <button
          key={item.key}
          type="button"
          role="option"
          aria-selected={idx === activeIndex}
          className={`ws-newspic-mention-item${idx === activeIndex ? ' is-active' : ''}`}
          onMouseDown={event => {
            event.preventDefault()
            onSelect?.(item)
          }}
        >
          <span className="ws-newspic-mention-label">{item.label}</span>
          <span className="ws-muted ws-small">{item.sourceLabel}</span>
        </button>
      ))}
      <button type="button" className="ws-sr-only" onClick={onClose}>关闭候选</button>
    </div>
  )
}
