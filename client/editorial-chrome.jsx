import React from 'react'
import { formatColophon } from './ui-skin.js'

export function EditorialMasthead({ title, meta, actions, drag }) {
  return (
    <header className="ws-ed-masthead" data-window-drag={drag ? '' : undefined}>
      <div>
        <h1>{title}</h1>
        {meta ? <div className="ws-ed-meta">{meta}</div> : null}
      </div>
      {actions ? <div className="ws-ed-actions">{actions}</div> : null}
    </header>
  )
}

export function ProofBar({ label, items, action, expanded, children }) {
  const labelId = React.useId()
  return (
    <section className="ws-ed-proof" aria-labelledby={labelId}>
      <div className="ws-ed-proof-line">
        <h2 id={labelId}>{label}</h2>
        <div className="ws-ed-proof-items">{items}</div>
        {action}
      </div>
      {expanded ? children : null}
    </section>
  )
}

export function ReadinessSeals({ steps, size = 'md', onSelect, disabled = false }) {
  return (
    <ol className={`ws-ed-seals ws-ed-seals--${size}`} aria-label="成稿工序">
      {steps.map(step => (
        <li key={step.id}>
          <button
            type="button"
            className="ws-ed-seal"
            data-status={step.state}
            aria-current={step.state === 'next' ? 'step' : undefined}
            aria-label={step.state === 'done' ? `${step.label}，已完成` : step.label}
            disabled={disabled}
            onClick={() => onSelect(step)}
          >
            <span aria-hidden="true">{step.glyph}</span>
            {step.label}
          </button>
        </li>
      ))}
    </ol>
  )
}

export function EditorialColophon({ name }) {
  const label = formatColophon(name)
  return label ? <footer className="ws-ed-colophon">{label}</footer> : null
}

export function searchShortcutLabel() {
  return /mac|iphone|ipad|ipod/i.test(navigator.userAgentData?.platform || navigator.platform) ? '⌘K' : 'Ctrl K'
}

export function useSearchShortcut(input, blocked) {
  React.useEffect(() => {
    const handle = event => {
      if (blocked || event.defaultPrevented || event.isComposing || !input.current) return
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return
      const target = event.target
      if (target !== input.current && (target.isContentEditable || target.closest?.('input, textarea, select, [role="textbox"]'))) return
      event.preventDefault()
      input.current.focus()
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [input, blocked])
}
