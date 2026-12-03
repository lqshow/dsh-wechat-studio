import React from 'react'

export function StyleRow({ label, ariaLabel, status, note, meta, actions, children, after }) {
  return (
    <div className="ws-sk-row" role="group" aria-label={ariaLabel}>
      <span className="ws-sk-row-label">{label}</span>
      <div className="ws-sk-row-body">
        {status != null ? <span className="ws-sk-row-status">{status}</span> : null}
        {note ? <span className="ws-sk-row-note">{note}</span> : null}
        {meta ? <span className="ws-sk-row-meta">{meta}</span> : null}
        {children}
      </div>
      <div className="ws-sk-row-acts">{actions}</div>
      {after ? <div className="ws-sk-row-after">{after}</div> : null}
    </div>
  )
}

export function MoreMenu({ label, items, triggerRef: outerRef }) {
  const [open, setOpen] = React.useState(false)
  const wrapRef = React.useRef(null)
  const ownRef = React.useRef(null)
  const triggerRef = outerRef ?? ownRef

  React.useEffect(() => {
    if (!open) return undefined
    const dismiss = event => {
      if (!wrapRef.current?.contains(event.target)) setOpen(false)
    }
    const onKey = event => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      } else if (event.key === 'Tab') {
        setOpen(false)
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        const buttons = [...(wrapRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') ?? [])]
        if (!buttons.length) return
        event.preventDefault()
        const at = buttons.indexOf(document.activeElement)
        const next = event.key === 'Home' ? 0
          : event.key === 'End' ? buttons.length - 1
            : event.key === 'ArrowDown' ? (at + 1) % buttons.length
              : (at <= 0 ? buttons.length : at) - 1
        buttons[next].focus()
      }
    }
    document.addEventListener('pointerdown', dismiss)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span className="ws-prep-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        ref={triggerRef}
        className="ws-sk-more"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </button>
      {open ? (
        <div className="ws-prep-menu" role="menu">
          {items.map(item => (
            <button
              type="button"
              role="menuitem"
              key={item.label}
              disabled={item.disabled}
              onClick={() => { setOpen(false); triggerRef.current?.focus(); item.onSelect() }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  )
}
