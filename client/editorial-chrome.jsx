import React from 'react'
import { mastheadArt } from './desk-art.jsx'
import { formatColophon } from './ui-skin.js'
import { useStudio } from './state.js'

export function useUiSkin() {
  return useStudio(s => s.uiSkinPreview ?? s.uiSkin)
}

export function MastheadArt({ title }) {
  const Art = mastheadArt[useUiSkin()]
  return Art ? <Art title={title} /> : null
}

export function EditorialMasthead({ title, meta, actions, drag }) {
  return (
    <header className="ws-ed-masthead" data-window-drag={drag ? '' : undefined}>
      <div>
        <MastheadArt title={title} />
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

// 素墨首页专用：工序画成一条分段进度条，可选工具退成两枚小字按钮。
function InkTrack({ plan, onSelect, disabled }) {
  const button = (step, className) => (
    <button type="button" className={className} data-status={step.state}
      aria-current={step.state === 'next' ? 'step' : undefined} title={step.hint}
      aria-label={step.hint ?? (step.state === 'done' ? `${step.label}，已完成` : step.label)}
      disabled={disabled} onClick={() => onSelect(step)}>{step.label}</button>
  )
  return (
    <div className="ws-ink-track">
      <ol aria-label="成稿工序">{plan.steps.map(step => <li key={step.id}>{button(step, 'ws-ink-seg')}</li>)}</ol>
      <ul aria-label="可选工具">{[plan.quality, plan.banner].map(step => <li key={step.id}>{button(step, 'ws-ink-opt')}</li>)}</ul>
    </div>
  )
}

export function ReadinessSeals({ plan, size = 'md', onSelect, disabled = false }) {
  const skin = useUiSkin()
  if (skin === 'ink' && size === 'md') return <InkTrack plan={plan} onSelect={onSelect} disabled={disabled} />
  const seal = step => (
    <li key={step.id}>
      <button
        type="button"
        className="ws-ed-seal"
        data-status={step.state}
        aria-current={step.state === 'next' ? 'step' : undefined}
        title={step.hint}
        aria-label={step.hint ?? (step.state === 'done' ? `${step.label}，已完成` : step.label)}
        disabled={disabled}
        onClick={() => onSelect(step)}
      >
        <span aria-hidden="true">{step.glyph}</span>
        {step.id === 'banner' && step.state === 'optional' && size === 'md' ? '横幅可选' : step.label}
      </button>
    </li>
  )
  return (
    <div className={`ws-ed-seals ws-ed-seals--${size}`}>
      <ol aria-label="成稿工序">{plan.steps.map(seal)}</ol>
      <ul aria-label="可选工具">{[plan.quality, plan.banner].map(seal)}</ul>
    </div>
  )
}

export function EditorialColophon({ name }) {
  const label = formatColophon(name)
  return label ? <footer className="ws-ed-colophon">{label}</footer> : null
}
