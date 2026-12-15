import React from 'react'
import { selectTemplateOption, templateMode } from './newspic-template-model.js'

export function NewspicTemplatesStrip({
  builtInKits = [],
  personalTemplates = [],
  selection = {},
  onSelect,
  onOpenAll,
}) {
  const mode = templateMode(selection)
  return (
    <section className="ws-newspic-templates" aria-label="视觉模板">
      <div className="ws-newspic-templates-head">
        <strong>视觉风格</strong>
        {onOpenAll ? <button type="button" className="ws-btn is-ghost" onClick={onOpenAll}>全部模板</button> : null}
      </div>
      <div className="ws-newspic-templates-row" role="radiogroup" aria-label="选择视觉风格">
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'auto'}
          className={`ws-btn${mode === 'auto' ? ' is-primary' : ''}`}
          onClick={() => onSelect?.(selectTemplateOption(selection, { kind: 'auto' }))}
        >
          智能匹配
        </button>
        {builtInKits.map(kit => (
          <button
            key={kit.id}
            type="button"
            role="radio"
            aria-checked={mode === 'kit' && selection.kit === kit.id}
            className={`ws-btn${mode === 'kit' && selection.kit === kit.id ? ' is-primary' : ''}`}
            onClick={() => onSelect?.(selectTemplateOption(selection, { kind: 'kit', kit: kit.id }))}
          >
            {kit.label || kit.id}
          </button>
        ))}
        {personalTemplates.map(tpl => (
          <button
            key={tpl.id}
            type="button"
            role="radio"
            aria-checked={mode === 'personal' && selection.templateId === tpl.id}
            className={`ws-btn${mode === 'personal' && selection.templateId === tpl.id ? ' is-primary' : ''}`}
            onClick={() => onSelect?.(selectTemplateOption(selection, {
              kind: 'personal',
              templateId: tpl.id,
              templateRevision: tpl.revision ?? null,
            }))}
          >
            {tpl.name}
          </button>
        ))}
      </div>
    </section>
  )
}
