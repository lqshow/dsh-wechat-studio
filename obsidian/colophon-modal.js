// Obsidian 付梓校样单弹窗：直接复用 DSH colophon-canvas / colophon-model / sound-craft，
// 实现宣纸白/玉扣黄/暗房黑三纸色、长票/横笺双版式、寿山石朱砂落印动效与声效、复制图片与导出 2× PNG。
import { Notice } from 'obsidian'
import { composeSlip, drawSlip } from '../client/colophon-canvas.js'
import { formatColophonPlainText, PAPER_STOCKS, SLIP_LAYOUTS } from '../client/colophon-model.js'
import { isCraftSoundEnabled, playStampThud, primeCraftAudio, setCraftSoundEnabled } from '../client/sound-craft.js'
import { writePlainText, writePngClipboard } from './clipboard.js'
import { createSvg, setChildren } from './svg.js'

const replaySvg = doc => createSvg(doc, {
  'aria-hidden': 'true', width: 15, height: 15, viewBox: '0 0 20 20',
  fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
}, [['path', { d: 'M3 4v5h5M3.5 8a7 7 0 1 1 1 6' }]])

const closeSvg = doc => createSvg(doc, {
  'aria-hidden': 'true', width: 14, height: 14, viewBox: '0 0 16 16',
  stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round',
}, [['path', { d: 'm3 3 10 10M13 3 3 13' }]])

const soundSvg = (doc, on) => createSvg(doc, {
  'aria-hidden': 'true', width: 16, height: 16, viewBox: '0 0 20 20',
  fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
}, [
  ['path', { d: 'M2 7h3l5-4v14l-5-4H2z' }],
  ['path', { d: on ? 'M13 7q3 3 0 6M16 4q5 6 0 12' : 'M13 8l5 5m0-5-5 5' }],
])

let activeClose = null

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

function loadImage(src) {
  if (!src) return Promise.resolve(null)
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function downloadBlob(doc, blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = doc.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  doc.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function closeColophonModal() {
  activeClose?.()
}

export function openColophonModal(payload) {
  if (!payload?.slip || typeof document === 'undefined') return null
  activeClose?.()

  const doc = document
  const win = doc.defaultView ?? window
  const { slip, coverDataUrl } = payload

  let stock = 'xuan'
  let layout = 'slip'
  let soundOn = isCraftSoundEnabled()
  let coverImage = null
  let stampPos = null
  let exporting = false
  let closed = false
  let closing = false
  let thudTimer = null
  let closeTimer = null

  const prevFocus = doc.activeElement

  const backdrop = make(doc, 'div', 'ws-colophon-backdrop', {
    tabindex: '-1',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': `${slip.kindLabel}：${slip.title}`,
  })
  const stage = make(doc, 'div', 'ws-colophon-stage')
  const slipArticle = make(doc, 'article', `ws-colophon-slip is-stock-${stock} is-layout-${layout}`)
  const paperCanvas = make(doc, 'canvas', 'ws-colophon-paper', {
    role: 'img',
    'aria-label': `${formatColophonPlainText(slip)}。${slip.subline}。${slip.footerNote}`,
  })
  let stampCanvas = make(doc, 'canvas', 'ws-colophon-seal', { 'aria-hidden': 'true' })
  slipArticle.append(paperCanvas, stampCanvas)

  // ── 底部悬浮工艺操作条 ──
  const bar = make(doc, 'div', 'ws-colophon-bar', { role: 'toolbar', 'aria-label': '校样单选项与导出' })

  const stockGroup = make(doc, 'div', 'ws-colophon-group', { role: 'group', 'aria-label': '纸张底色' })
  const stockBtns = new Map()
  for (const item of PAPER_STOCKS) {
    const btn = make(doc, 'button', `ws-colophon-swatch${stock === item.id ? ' is-on' : ''}`, {
      type: 'button',
      'aria-pressed': String(stock === item.id),
      'aria-label': item.label,
      title: item.label,
    })
    const dot = make(doc, 'i', '', { 'aria-hidden': 'true' })
    dot.style.background = item.swatch
    const text = make(doc, 'span')
    text.textContent = item.label
    btn.append(dot, text)
    btn.addEventListener('click', () => {
      stock = item.id
      syncToolbar()
      redraw(false)
    })
    stockGroup.appendChild(btn)
    stockBtns.set(item.id, btn)
  }

  const layoutGroup = make(doc, 'div', 'ws-colophon-group', { role: 'group', 'aria-label': '版式' })
  const layoutBtns = new Map()
  for (const item of SLIP_LAYOUTS) {
    const btn = make(doc, 'button', `ws-colophon-pill${layout === item.id ? ' is-on' : ''}`, {
      type: 'button',
      'aria-pressed': String(layout === item.id),
    })
    const icon = make(doc, 'i', `ws-colophon-format is-${item.id}`, { 'aria-hidden': 'true' })
    btn.append(icon, doc.createTextNode(item.id === 'slip' ? '长票' : '横笺'))
    btn.addEventListener('click', () => {
      layout = item.id
      syncToolbar()
      redraw(false)
    })
    layoutGroup.appendChild(btn)
    layoutBtns.set(item.id, btn)
  }

  const replayBtn = make(doc, 'button', 'ws-colophon-pill', { type: 'button' })
  const replayLabel = make(doc, 'span')
  replayLabel.textContent = '重演落印'
  replayBtn.append(replaySvg(doc), replayLabel)
  replayBtn.addEventListener('click', () => {
    primeCraftAudio()
    redraw(true)
  })

  const soundBtn = make(doc, 'button', `ws-colophon-pill${soundOn ? ' is-on' : ''}`, {
    type: 'button',
    'aria-label': '落印声效',
    'aria-pressed': String(soundOn),
    title: soundOn ? '关闭落印声' : '开启落印声',
  })
  setChildren(soundBtn, soundSvg(doc, soundOn))
  soundBtn.addEventListener('click', () => {
    soundOn = !soundOn
    setCraftSoundEnabled(soundOn)
    soundBtn.classList.toggle('is-on', soundOn)
    soundBtn.setAttribute('aria-pressed', String(soundOn))
    soundBtn.title = soundOn ? '关闭落印声' : '开启落印声'
    setChildren(soundBtn, soundSvg(doc, soundOn))
    if (soundOn) {
      primeCraftAudio()
      playStampThud()
    }
  })

  const copyBtn = make(doc, 'button', 'ws-colophon-pill', { type: 'button' })
  copyBtn.textContent = '复制图片'

  const exportBtn = make(doc, 'button', 'ws-colophon-pill is-primary', { type: 'button' })
  exportBtn.textContent = '导出 2× PNG'

  const closeBtn = make(doc, 'button', 'ws-colophon-pill is-quiet', {
    type: 'button',
    'aria-label': '收起',
    title: '收起 (Esc)',
  })
  closeBtn.appendChild(closeSvg(doc))

  const sep = () => make(doc, 'span', 'ws-colophon-sep', { 'aria-hidden': 'true' })
  bar.append(stockGroup, sep(), layoutGroup, sep(), replayBtn, soundBtn, sep(), copyBtn, exportBtn, closeBtn)
  stage.append(slipArticle, bar)
  backdrop.appendChild(stage)

  function syncToolbar() {
    slipArticle.className = `ws-colophon-slip is-stock-${stock} is-layout-${layout}`
    for (const [id, btn] of stockBtns) {
      btn.classList.toggle('is-on', id === stock)
      btn.setAttribute('aria-pressed', String(id === stock))
    }
    for (const [id, btn] of layoutBtns) {
      btn.classList.toggle('is-on', id === layout)
      btn.setAttribute('aria-pressed', String(id === layout))
    }
  }

  function scheduleStampSound() {
    if (thudTimer != null) win.clearTimeout(thudTimer)
    thudTimer = win.setTimeout(() => {
      thudTimer = null
      if (!closed) playStampThud()
    }, 185)
  }

  function redraw(replayAnimation) {
    if (closed) return
    if (replayAnimation) {
      const freshStamp = make(doc, 'canvas', 'ws-colophon-seal', { 'aria-hidden': 'true' })
      stampCanvas.replaceWith(freshStamp)
      stampCanvas = freshStamp
      scheduleStampSound()
    }
    stampPos = drawSlip(paperCanvas, stampCanvas, slip, stock, layout, coverImage)
  }

  function setExporting(next) {
    exporting = next
    copyBtn.disabled = next
    exportBtn.disabled = next
    exportBtn.textContent = next ? '导出中…' : '导出 2× PNG'
  }

  copyBtn.addEventListener('click', async () => {
    if (exporting || !stampPos) return
    setExporting(true)
    try {
      const canvas = composeSlip(paperCanvas, stampCanvas, stampPos)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      if (blob && await writePngClipboard(blob)) {
        new Notice('已复制校样单图片，可直接粘贴分享')
      } else {
        await writePlainText(formatColophonPlainText(slip))
        new Notice('当前环境暂不支持复制图片，已改为复制印记文本')
      }
    } catch {
      await writePlainText(formatColophonPlainText(slip))
      new Notice('已改为复制校样单印记文本')
    } finally {
      setExporting(false)
    }
  })

  exportBtn.addEventListener('click', async () => {
    if (exporting || !stampPos) return
    setExporting(true)
    try {
      const canvas = composeSlip(paperCanvas, stampCanvas, stampPos)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('生成图片失败')
      const safeTitle = slip.title.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 28) || 'colophon'
      const filename = `${safeTitle}-${slip.mode === 'published' ? '已刊' : '付梓'}-${layout === 'exlibris' ? '横笺' : '长票'}.png`
      downloadBlob(doc, blob, filename)
      new Notice('已导出 2× 高清付梓校样单')
    } catch (err) {
      new Notice(err?.message || '导出图片失败，请重试', 6000)
    } finally {
      setExporting(false)
    }
  })

  const cleanup = () => {
    if (closed) return
    closed = true
    if (thudTimer != null) win.clearTimeout(thudTimer)
    if (closeTimer != null) win.clearTimeout(closeTimer)
    win.removeEventListener('keydown', onKeyDown, true)
    backdrop.remove()
    if (activeClose === requestClose) activeClose = null
    if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
      prevFocus.focus({ preventScroll: true })
    }
  }

  const requestClose = () => {
    if (closed || closing) return
    closing = true
    backdrop.classList.add('is-closing')
    closeTimer = win.setTimeout(cleanup, 160)
  }

  const onKeyDown = event => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      requestClose()
    }
  }

  closeBtn.addEventListener('click', requestClose)
  backdrop.addEventListener('mousedown', event => {
    if (event.target === backdrop) requestClose()
  })
  win.addEventListener('keydown', onKeyDown, true)

  activeClose = requestClose
  doc.body.appendChild(backdrop)
  backdrop.focus({ preventScroll: true })

  // 先用兜底暗房印样或立即可用画面绘制，封面图就绪后无缝重绘
  redraw(false)
  scheduleStampSound()

  if (coverDataUrl) {
    loadImage(coverDataUrl).then(img => {
      if (closed || !img) return
      coverImage = img
      redraw(false)
    })
  }

  return { close: requestClose }
}
