// 预览面板顶部「铅字调色台」：联排胶囊触发器 + 15 套微型样张悬浮盒 + 15 色墨池与自定义调色盘。
// 全部采用标准 DOM 接口实现，彻底替代原生 <select> 的丑陋系统下拉菜单。
import { STYLE_NAMES, STYLES, THEME_NAMES, THEMES, themeColors } from '../src/layout.js'
import { normalizeHex } from '../src/custom-theme.js'
import { DARK_STYLES, SERIF_STYLES, STYLE_BADGE, STYLE_DESC } from './style-meta.js'
import { createSvg } from './svg.js'

const chevronSvg = doc => createSvg(doc, {
  class: 'ws-pv-chev', viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, [['path', { d: 'M3 4.5 6 7.5 9 4.5' }]])

const checkSvg = doc => createSvg(doc, {
  viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, [['path', { d: 'M2.5 6.3 5 8.8 9.6 3.5' }]])

const resetSvg = doc => createSvg(doc, {
  viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.45, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, [
  ['path', { d: 'M3 5.5A4.6 4.6 0 1 1 3.8 10' }],
  ['path', { d: 'M2.4 2.8v3h3' }],
])

function make(doc, tag, cls = '', attrs = null) {
  const node = doc.createElement(tag)
  if (cls) node.className = cls
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v))
    }
  }
  return node
}

function setPaletteVars(target, colors) {
  target.style.setProperty('--ws-pv-accent', colors.main)
  target.style.setProperty('--ws-pv-main', colors.main)
  target.style.setProperty('--ws-pv-soft', colors.soft)
  target.style.setProperty('--ws-pv-tint', colors.tint)
  target.style.setProperty('--ws-pv-line', colors.line)
  target.style.setProperty('--ws-pv-mark', colors.mark)
}

function buildMiniThumb(doc, styleId) {
  const thumb = make(doc, 'span', 'ws-pv-spec-thumb', { 'aria-hidden': 'true' })
  thumb.dataset.style = styleId
  thumb.dataset.dark = String(DARK_STYLES.has(styleId))
  thumb.dataset.serif = String(SERIF_STYLES.has(styleId))

  const head = make(doc, 'span', 'ws-pv-thumb-head')
  const badge = STYLE_BADGE[styleId]
  if (badge) {
    const b = make(doc, 'span', 'ws-pv-thumb-badge')
    b.textContent = badge
    head.appendChild(b)
  }
  head.appendChild(make(doc, 'span', 'ws-pv-thumb-title'))

  const lines = make(doc, 'span', 'ws-pv-thumb-lines')
  lines.append(
    make(doc, 'span', 'ws-pv-thumb-line is-a'),
    make(doc, 'span', 'ws-pv-thumb-line is-b'),
  )
  thumb.append(head, lines)
  return thumb
}

function moveGridFocus(buttons, currentIdx, key, cols) {
  const count = buttons.length
  if (!count) return
  let next = currentIdx
  if (key === 'ArrowRight') next = (currentIdx + 1) % count
  else if (key === 'ArrowLeft') next = (currentIdx - 1 + count) % count
  else if (key === 'ArrowDown') next = (currentIdx + cols) % count
  else if (key === 'ArrowUp') next = (currentIdx - cols + count) % count
  else if (key === 'Home') next = 0
  else if (key === 'End') next = count - 1
  else return
  buttons[next]?.focus?.()
}

export function createToolbarPickers({
  rootEl,
  controlsEl,
  onChange,
  onReset,
}) {
  const doc = controlsEl.ownerDocument
  let state = { style: 'std', theme: 'orange', color: null }
  let editable = true
  let openKind = null // null | 'style' | 'theme'
  let busy = false
  let hasOverride = false

  // ── 1. 顶部联排控制胶囊（版式 | 墨色） ──
  const capsule = make(doc, 'div', 'ws-pv-capsule')

  const styleBtn = make(doc, 'button', 'ws-pv-seg ws-pv-seg-style', {
    type: 'button',
    'aria-haspopup': 'listbox',
    'aria-expanded': 'false',
    title: '切换公众号版式风格',
  })
  const styleMiniChip = make(doc, 'span', 'ws-pv-mini-chip', { 'aria-hidden': 'true' })
  styleMiniChip.append(
    make(doc, 'i', 'ws-pv-mc-bar'),
    make(doc, 'i', 'ws-pv-mc-line'),
  )
  const styleValEl = make(doc, 'span', 'ws-pv-seg-val')
  styleBtn.append(styleMiniChip, styleValEl)
  const styleChevWrap = make(doc, 'span', 'ws-pv-chev-wrap')
  styleChevWrap.appendChild(chevronSvg(doc))
  styleBtn.appendChild(styleChevWrap)

  const seam = make(doc, 'span', 'ws-pv-seam', { 'aria-hidden': 'true' })

  const themeBtn = make(doc, 'button', 'ws-pv-seg ws-pv-seg-theme', {
    type: 'button',
    'aria-haspopup': 'listbox',
    'aria-expanded': 'false',
    title: '切换公众号主题墨色',
  })
  const themeWellEl = make(doc, 'span', 'ws-pv-ink-well', { 'aria-hidden': 'true' })
  const themeValEl = make(doc, 'span', 'ws-pv-seg-val')
  const themeChevWrap = make(doc, 'span', 'ws-pv-chev-wrap')
  themeChevWrap.appendChild(chevronSvg(doc))
  themeBtn.append(themeWellEl, themeValEl, themeChevWrap)

  capsule.append(styleBtn, seam, themeBtn)

  const resetBtn = make(doc, 'button', 'ws-pv-reset', {
    type: 'button',
    title: '当前笔记已单独指定版式，点击恢复跟随全局默认设置',
  })
  const resetText = make(doc, 'span')
  resetText.textContent = '恢复默认'
  resetBtn.append(resetSvg(doc), resetText)
  resetBtn.hidden = true

  controlsEl.append(capsule, resetBtn)

  // ── 2. 透明遮罩层（确保点击预览 iframe 区域也能稳定收起浮层） ──
  const backdrop = make(doc, 'div', 'ws-pv-backdrop')
  backdrop.hidden = true
  rootEl.appendChild(backdrop)

  // ── 3. 版式风格悬浮样张盒 ──
  const stylePop = make(doc, 'div', 'ws-pv-pop ws-pv-pop-style', {
    role: 'dialog',
    'aria-label': '选择公众号版式风格',
  })
  stylePop.hidden = true

  const stylePopHead = make(doc, 'div', 'ws-pv-pop-head')
  const styleHeadRow = make(doc, 'div', 'ws-pv-pop-head-row')
  const styleTitleWrap = make(doc, 'div', 'ws-pv-pop-title-wrap')
  const styleTitle = make(doc, 'span', 'ws-pv-pop-title')
  styleTitle.textContent = '版式风格'
  const styleCount = make(doc, 'span', 'ws-pv-pop-badge')
  styleCount.textContent = String(STYLES.length)
  styleTitleWrap.append(styleTitle, styleCount)
  const styleActiveTag = make(doc, 'span', 'ws-pv-pop-active')
  styleHeadRow.append(styleTitleWrap, styleActiveTag)
  const styleDescEl = make(doc, 'div', 'ws-pv-pop-desc')
  stylePopHead.append(styleHeadRow, styleDescEl)

  const styleGrid = make(doc, 'div', 'ws-pv-style-grid', { role: 'listbox', 'aria-label': '版式风格列表' })
  const styleCards = new Map()
  const styleCardList = []

  const previewStyleMeta = id => {
    styleActiveTag.textContent = STYLE_NAMES[id] ?? id
    styleDescEl.textContent = STYLE_DESC[id] ?? ''
  }

  STYLES.forEach((id, idx) => {
    const card = make(doc, 'button', 'ws-pv-style-card', {
      type: 'button',
      role: 'option',
      'aria-selected': 'false',
      title: STYLE_DESC[id] ?? STYLE_NAMES[id],
    })
    card.dataset.style = id
    const thumb = buildMiniThumb(doc, id)
    const foot = make(doc, 'span', 'ws-pv-card-foot')
    const name = make(doc, 'span', 'ws-pv-card-name')
    name.textContent = STYLE_NAMES[id]
    const check = make(doc, 'span', 'ws-pv-card-check', { 'aria-hidden': 'true' })
    check.appendChild(checkSvg(doc))
    foot.append(name, check)
    card.append(thumb, foot)

    card.addEventListener('mouseenter', () => previewStyleMeta(id))
    card.addEventListener('focus', () => previewStyleMeta(id))
    card.addEventListener('click', () => {
      if (!editable) return
      selectStyle(id)
      close(true)
    })
    card.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); close(true); return }
      if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault()
        moveGridFocus(styleCardList, idx, e.key, 3)
      }
    })
    styleGrid.appendChild(card)
    styleCards.set(id, card)
    styleCardList.push(card)
  })
  styleGrid.addEventListener('mouseleave', () => previewStyleMeta(state.style))
  stylePop.append(stylePopHead, styleGrid)
  rootEl.appendChild(stylePop)

  // ── 4. 主题墨色悬浮印泥盘 + 自定义调色室 ──
  const themePop = make(doc, 'div', 'ws-pv-pop ws-pv-pop-theme', {
    role: 'dialog',
    'aria-label': '选择公众号主题墨色',
  })
  themePop.hidden = true

  const themePopHead = make(doc, 'div', 'ws-pv-pop-head')
  const themeHeadRow = make(doc, 'div', 'ws-pv-pop-head-row')
  const themeTitle = make(doc, 'span', 'ws-pv-pop-title')
  themeTitle.textContent = '主题墨色'
  const ribbon = make(doc, 'span', 'ws-pv-ribbon', { 'aria-hidden': 'true' })
  const ribbonDots = ['main', 'line', 'tint', 'soft', 'mark'].map(role => {
    const dot = make(doc, 'i', 'ws-pv-ribbon-dot')
    dot.dataset.role = role
    ribbon.appendChild(dot)
    return [role, dot]
  })
  themeHeadRow.append(themeTitle, ribbon)
  const themeDescEl = make(doc, 'div', 'ws-pv-pop-desc ws-pv-mono')
  themePopHead.append(themeHeadRow, themeDescEl)

  const previewThemeMeta = (themeId, customHex = state.color) => {
    const colors = themeColors({ theme: themeId, color: customHex ?? undefined })
    const name = THEME_NAMES[themeId] ?? themeId
    themeDescEl.textContent = `${name} · ${colors.main.toUpperCase()}`
    for (const [role, dot] of ribbonDots) {
      dot.style.backgroundColor = colors[role]
    }
  }

  const themeGrid = make(doc, 'div', 'ws-pv-theme-grid', { role: 'listbox', 'aria-label': '主题墨色列表' })
  const themeCards = new Map()
  const themeCardList = []

  THEMES.forEach((id, idx) => {
    const colors = themeColors({ theme: id })
    const card = make(doc, 'button', 'ws-pv-theme-card', {
      type: 'button',
      role: 'option',
      'aria-selected': 'false',
      title: `${THEME_NAMES[id]} ${colors.main}`,
    })
    card.dataset.theme = id
    const well = make(doc, 'span', 'ws-pv-ink-well', { 'aria-hidden': 'true' })
    well.style.setProperty('--well-main', colors.main)
    well.style.setProperty('--well-tint', colors.tint)
    const name = make(doc, 'span', 'ws-pv-theme-name')
    name.textContent = THEME_NAMES[id]
    card.append(well, name)

    card.addEventListener('mouseenter', () => previewThemeMeta(id))
    card.addEventListener('focus', () => previewThemeMeta(id))
    card.addEventListener('click', () => {
      if (!editable) return
      selectTheme(id, null)
      close(true)
    })
    card.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); close(true); return }
      if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault()
        moveGridFocus(themeCardList, idx, e.key, 3)
      }
    })
    themeGrid.appendChild(card)
    themeCards.set(id, card)
    themeCardList.push(card)
  })
  themeGrid.addEventListener('mouseleave', () => previewThemeMeta(state.theme, state.color))

  // 自定义墨色工作室底栏
  const customRow = make(doc, 'div', 'ws-pv-custom-row')
  const customLabelWrap = make(doc, 'div', 'ws-pv-custom-label-wrap')
  const customLabel = make(doc, 'span', 'ws-pv-custom-label')
  customLabel.textContent = '自定义墨色'
  const customSub = make(doc, 'span', 'ws-pv-custom-sub')
  customSub.textContent = '支持点选或粘贴 HEX'
  customLabelWrap.append(customLabel, customSub)

  const customControls = make(doc, 'div', 'ws-pv-custom-controls')
  const wheelLabel = make(doc, 'label', 'ws-pv-color-wheel', { title: '打开取色器' })
  const wheelSwatch = make(doc, 'span', 'ws-pv-wheel-swatch', { 'aria-hidden': 'true' })
  const colorInput = make(doc, 'input', 'ws-pv-color-native', { type: 'color', 'aria-label': '选择自定义主题色' })
  wheelLabel.append(wheelSwatch, colorInput)

  const hexInput = make(doc, 'input', 'ws-pv-hex-input', {
    type: 'text',
    spellcheck: 'false',
    autocomplete: 'off',
    maxlength: '7',
    placeholder: '#C9643E',
    'aria-label': '输入十六进制主题色',
  })

  const commitCustomColor = raw => {
    const normalized = normalizeHex(raw)
    if (!normalized) return false
    selectTheme('custom', normalized)
    return true
  }

  colorInput.addEventListener('input', () => {
    const hex = colorInput.value.toUpperCase()
    wheelSwatch.style.backgroundColor = hex
    hexInput.value = hex
    previewThemeMeta('custom', hex)
  })
  colorInput.addEventListener('change', () => {
    if (!editable) return
    commitCustomColor(colorInput.value)
  })
  hexInput.addEventListener('input', () => {
    const candidate = normalizeHex(hexInput.value)
    if (candidate) {
      wheelSwatch.style.backgroundColor = candidate
      colorInput.value = candidate.toLowerCase()
      previewThemeMeta('custom', candidate)
    }
  })
  hexInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(true); return }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (editable && commitCustomColor(hexInput.value)) close(true)
    }
  })
  hexInput.addEventListener('blur', () => {
    if (!editable) return
    const normalized = normalizeHex(hexInput.value)
    if (normalized) {
      if (state.theme !== 'custom' || state.color !== normalized) commitCustomColor(normalized)
    } else {
      const fallback = themeColors(state).main.toUpperCase()
      hexInput.value = fallback
    }
  })

  customControls.append(wheelLabel, hexInput)
  customRow.append(customLabelWrap, customControls)
  themePop.append(themePopHead, themeGrid, customRow)
  rootEl.appendChild(themePop)

  function syncUI() {
    const colors = themeColors({ theme: state.theme, color: state.color ?? undefined })
    setPaletteVars(rootEl, colors)

    // 更新胶囊触发器
    styleMiniChip.dataset.style = state.style
    styleMiniChip.dataset.dark = String(DARK_STYLES.has(state.style))
    styleMiniChip.dataset.serif = String(SERIF_STYLES.has(state.style))
    styleValEl.textContent = STYLE_NAMES[state.style] ?? state.style

    themeWellEl.style.setProperty('--well-main', colors.main)
    themeWellEl.style.setProperty('--well-tint', colors.tint)
    themeValEl.textContent = state.theme === 'custom'
      ? (state.color ? state.color.toUpperCase() : THEME_NAMES.custom)
      : (THEME_NAMES[state.theme] ?? state.theme)

    // 更新版式卡片激活态
    for (const [id, card] of styleCards) {
      card.setAttribute('aria-selected', String(id === state.style))
    }
    previewStyleMeta(state.style)

    // 更新墨色卡片激活态
    for (const [id, card] of themeCards) {
      card.setAttribute('aria-selected', String(state.theme === id))
    }
    customRow.dataset.active = String(state.theme === 'custom')
    const displayHex = (state.color || colors.main).toUpperCase()
    wheelSwatch.style.backgroundColor = displayHex
    colorInput.value = displayHex.toLowerCase()
    hexInput.value = displayHex
    previewThemeMeta(state.theme, state.color)

    // 禁用态
    styleBtn.disabled = !editable
    themeBtn.disabled = !editable
    colorInput.disabled = !editable
    hexInput.disabled = !editable
    capsule.dataset.disabled = String(!editable)
    resetBtn.hidden = !(editable && hasOverride)
    resetBtn.disabled = busy || !editable
    if (!editable && openKind) close(false)
  }

  function selectStyle(styleId) {
    if (!STYLES.includes(styleId)) return
    state = { ...state, style: styleId }
    syncUI()
    onChange?.({ ...state })
  }

  function selectTheme(themeId, customHex) {
    const nextColor = themeId === 'custom' ? normalizeHex(customHex) : null
    if (themeId === 'custom' && !nextColor) return
    state = { ...state, theme: themeId, color: nextColor }
    syncUI()
    onChange?.({ ...state })
  }

  function open(kind) {
    if (!editable) return
    if (openKind === kind) {
      close(true)
      return
    }
    openKind = kind
    backdrop.hidden = false
    stylePop.hidden = kind !== 'style'
    themePop.hidden = kind !== 'theme'
    styleBtn.setAttribute('aria-expanded', String(kind === 'style'))
    themeBtn.setAttribute('aria-expanded', String(kind === 'theme'))
    styleBtn.classList.toggle('is-open', kind === 'style')
    themeBtn.classList.toggle('is-open', kind === 'theme')
    if (kind === 'style') {
      previewStyleMeta(state.style)
      styleCards.get(state.style)?.focus?.()
    } else {
      previewThemeMeta(state.theme, state.color)
      if (state.theme === 'custom') hexInput.focus?.()
      else themeCards.get(state.theme)?.focus?.()
    }
  }

  function close(restoreFocus = false) {
    const prev = openKind
    if (!prev) return
    openKind = null
    backdrop.hidden = true
    stylePop.hidden = true
    themePop.hidden = true
    styleBtn.setAttribute('aria-expanded', 'false')
    themeBtn.setAttribute('aria-expanded', 'false')
    styleBtn.classList.remove('is-open')
    themeBtn.classList.remove('is-open')
    if (restoreFocus) {
      if (prev === 'style') styleBtn.focus?.()
      else if (prev === 'theme') themeBtn.focus?.()
    }
  }

  styleBtn.addEventListener('click', () => open('style'))
  themeBtn.addEventListener('click', () => open('theme'))
  backdrop.addEventListener('click', () => close(false))
  resetBtn.addEventListener('click', () => {
    close(false)
    onReset?.()
  })

  const onDocKeydown = e => {
    if (e.key === 'Escape' && openKind) {
      e.preventDefault()
      close(true)
    }
  }
  doc.addEventListener?.('keydown', onDocKeydown)

  syncUI()

  return {
    setPrefs(prefs) {
      state = {
        style: STYLES.includes(prefs?.style) ? prefs.style : state.style,
        theme: THEMES.includes(prefs?.theme) || prefs?.theme === 'custom' ? prefs.theme : state.theme,
        color: prefs?.theme === 'custom' ? normalizeHex(prefs?.color) : null,
      }
      syncUI()
    },
    setAvailability({ editable: nextEditable, hasOverride: nextOverride, busy: nextBusy }) {
      editable = Boolean(nextEditable)
      hasOverride = Boolean(nextOverride)
      busy = Boolean(nextBusy)
      syncUI()
    },
    isOpen() { return openKind },
    close,
    destroy() {
      close(false)
      doc.removeEventListener?.('keydown', onDocKeydown)
    },
  }
}
