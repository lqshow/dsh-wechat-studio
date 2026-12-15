import React from 'react'

export function NewspicBrandSelector({
  profiles = [],
  selectedBrandId = null,
  useBrand = true,
  onSelectBrand,
  onToggleUseBrand,
  onManageBrands,
}) {
  if (!profiles.length) return null
  return (
    <div className="ws-newspic-brand-picker">
      <label>
        <span>品牌</span>
        <select
          value={useBrand ? (selectedBrandId || '') : '__none__'}
          onChange={e => {
            if (e.target.value === '__none__') {
              onToggleUseBrand?.(false)
            } else {
              onToggleUseBrand?.(true)
              onSelectBrand?.(e.target.value || null)
            }
          }}
        >
          <option value="__none__">本次不用品牌</option>
          {profiles.map(p => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>
      {onManageBrands ? (
        <button type="button" className="ws-btn is-ghost" onClick={onManageBrands}>管理品牌</button>
      ) : null}
    </div>
  )
}
