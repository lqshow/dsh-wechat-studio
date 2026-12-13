// Obsidian 预览面板内嵌「付梓送印单」：复用 DSH draft-push-model 状态机，原位增量更新 DOM 保持动效流畅。
import {
  formatElapsed,
  formatImageTileTooltip,
  IMAGE_STATUS_META,
  resolveDraftElapsedOrigin,
  resolveDraftPushView,
} from '../client/draft-push-model.js'
import { isLocalPlaceholderUrl } from './draft-push-tracker.js'
import { createSvg, setChildren } from './svg.js'

const checkSvg = (doc, size) => createSvg(doc, {
  width: size, height: size, viewBox: '0 0 10 10', fill: 'none', 'aria-hidden': 'true',
}, [['path', { d: 'M2 5.3L4.1 7.4L8.2 2.8', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]])

const crossSvg = (doc, size) => createSvg(doc, {
  width: size, height: size, viewBox: '0 0 10 10', fill: 'none', 'aria-hidden': 'true',
}, [['path', { d: 'M2.6 2.6L7.4 7.4M7.4 2.6L2.6 7.4', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round' }]])

const chevronSvg = doc => createSvg(doc, {
  width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, [['path', { d: 'm2.5 4.5 3.5 3.5 3.5-3.5' }]])

const colophonSvg = doc => createSvg(doc, {
  width: 15, height: 15, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.5, 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, [['path', { d: 'M4 2.5h12V18l-3-2-3 2-3-2-3 2zM7 7h6M7 10.5h4' }]])

const ACTIVE_IMAGE_STATUSES = new Set(['fetching', 'compressing', 'uploading', 'retrying'])

function el(doc, tag, className = '', attrs = null) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v))
    }
  }
  return node
}

function setVisible(node, visible) {
  node.hidden = !visible
}

function resolveTilePreviewSrc(image, previewMap) {
  const mapped = previewMap?.[image.url]
  if (mapped) return mapped
  if (isLocalPlaceholderUrl(image.url)) return ''
  return image.url ? image.url.replace(/&amp;/g, '&') : ''
}

export function createDraftPushLedger(mountEl, {
  onRetry = null,
  onRetryFailed = null,
  onDismiss = null,
  onCopyIp = null,
  onOpenColophon = null,
} = {}) {
  const doc = mountEl.ownerDocument
  const win = doc.defaultView ?? globalThis
  const seenStarts = new Map()

  let currentJob = null
  let currentView = null
  let lastJobKey = ''
  let lastStatus = ''
  let lastStepsSig = ''
  let lastErrorSig = ''
  let sheetExpanded = false
  let copiedIp = false
  let copiedTimer = null
  let elapsedTimer = null
  let refs = null

  function clearElapsedTimer() {
    if (elapsedTimer != null) {
      win.clearInterval(elapsedTimer)
      elapsedTimer = null
    }
  }

  function clearCopiedTimer() {
    if (copiedTimer != null) {
      win.clearTimeout(copiedTimer)
      copiedTimer = null
    }
  }

  function syncElapsedCounter() {
    if (!refs || !currentView || !currentView.isRunning) return
    if (currentView.hasImages) {
      refs.counterEl.textContent = currentView.counterText
      return
    }
    const now = Date.now()
    const origin = resolveDraftElapsedOrigin(currentView.job.id, true, now, seenStarts) ?? now
    refs.counterEl.textContent = formatElapsed(now - origin)
  }

  function ensureElapsedTimer(active, jobId) {
    if (!active) {
      clearElapsedTimer()
      resolveDraftElapsedOrigin(null, false, Date.now(), seenStarts)
      return
    }
    resolveDraftElapsedOrigin(jobId, true, Date.now(), seenStarts)
    if (elapsedTimer == null) {
      elapsedTimer = win.setInterval(syncElapsedCounter, 500)
    }
  }

  function ensureScaffold() {
    if (refs) return refs
    mountEl.textContent = ''
    const ledgerEl = el(doc, 'div', 'ws-dp-ledger', { role: 'status', 'aria-live': 'polite' })
    const srEl = el(doc, 'span', 'ws-sr')

    const railEl = el(doc, 'div', 'ws-dp-rail', { 'aria-hidden': 'true' })
    const railFillEl = el(doc, 'span', 'ws-dp-rail-fill')
    railEl.appendChild(railFillEl)

    const headEl = el(doc, 'div', 'ws-dp-head')
    const headMainEl = el(doc, 'div', 'ws-dp-head-main')
    const headIconSlot = el(doc, 'span', 'ws-dp-icon-slot', { 'aria-hidden': 'true' })
    const titleEl = el(doc, 'strong', 'ws-dp-title')
    headMainEl.append(headIconSlot, titleEl)

    const headEndEl = el(doc, 'div', 'ws-dp-head-end')
    const counterEl = el(doc, 'span', 'ws-dp-counter', { 'aria-hidden': 'true' })
    const closeBtn = el(doc, 'button', 'ws-dp-close', {
      type: 'button',
      'aria-label': '收起送印单',
      title: '收起',
    })
    closeBtn.appendChild(crossSvg(doc, 12))
    closeBtn.addEventListener('click', () => {
      if (currentView && !currentView.isRunning && onDismiss) {
        onDismiss(currentView.job)
      }
    })
    headEndEl.append(counterEl, closeBtn)
    headEl.append(headMainEl, headEndEl)

    const stepsEl = el(doc, 'ol', 'ws-dp-steps', { 'aria-label': '推送草稿箱工序' })
    const detailEl = el(doc, 'p', 'ws-dp-detail')
    const errorEl = el(doc, 'div', 'ws-dp-error')
    const statsEl = el(doc, 'dl', 'ws-dp-stats', { 'aria-label': '正文图片统计' })

    const sheetEl = el(doc, 'div', 'ws-dp-sheet')
    const sheetHeadEl = el(doc, 'div', 'ws-dp-sheet-head')
    const sheetLabelEl = el(doc, 'span', 'ws-dp-sheet-label')
    sheetLabelEl.textContent = '正文图片'
    const sheetMetaEl = el(doc, 'span', 'ws-dp-sheet-meta')
    sheetHeadEl.append(sheetLabelEl, sheetMetaEl)
    const gridEl = el(doc, 'div', 'ws-dp-grid', { 'aria-label': '正文素材同步明细' })
    const failedListEl = el(doc, 'ul', 'ws-dp-failed-list')
    sheetEl.append(sheetHeadEl, gridEl, failedListEl)

    const warningsEl = el(doc, 'ul', 'ws-dp-warnings', { 'aria-label': '推送提醒' })
    const tipEl = el(doc, 'p', 'ws-dp-tip')

    const footEl = el(doc, 'div', 'ws-dp-foot')
    const colophonBtn = el(doc, 'button', 'ws-dp-colophon-btn', { type: 'button' })
    const colophonLabel = el(doc, 'span')
    colophonLabel.textContent = '查看校样单'
    colophonBtn.append(colophonSvg(doc), colophonLabel)
    colophonBtn.addEventListener('click', () => {
      if (currentJob?.colophon && onOpenColophon) onOpenColophon(currentJob)
    })
    const toggleBtn = el(doc, 'button', 'ws-dp-sheet-toggle', { type: 'button', 'aria-expanded': 'false' })
    toggleBtn.addEventListener('click', () => {
      sheetExpanded = !sheetExpanded
      if (currentJob) update(currentJob)
    })
    const retryFailedBtn = el(doc, 'button', 'ws-dp-retry-link', {
      type: 'button',
      title: '跳过已成功素材，仅补传失败项并原地更新原草稿',
    })
    retryFailedBtn.addEventListener('click', () => {
      if (!currentView) return
      if (onRetryFailed) onRetryFailed(currentView.job)
      else if (onRetry) onRetry(currentView.job)
    })
    footEl.append(colophonBtn, toggleBtn, retryFailedBtn)

    ledgerEl.append(
      srEl,
      railEl,
      headEl,
      stepsEl,
      detailEl,
      errorEl,
      statsEl,
      sheetEl,
      warningsEl,
      tipEl,
      footEl,
    )
    mountEl.appendChild(ledgerEl)

    refs = {
      ledgerEl,
      srEl,
      railEl,
      railFillEl,
      headIconSlot,
      titleEl,
      counterEl,
      closeBtn,
      stepsEl,
      stepItems: [],
      detailEl,
      errorEl,
      statsEl,
      sheetEl,
      sheetHeadEl,
      sheetMetaEl,
      gridEl,
      tiles: new Map(),
      tileGridKey: '',
      failedListEl,
      warningsEl,
      tipEl,
      footEl,
      colophonBtn,
      toggleBtn,
      retryFailedBtn,
    }
    return refs
  }

  function renderHeadIcon(status) {
    if (lastStatus === status) return
    lastStatus = status
    const slot = refs.headIconSlot
    slot.textContent = ''
    if (status === 'running') {
      slot.appendChild(el(doc, 'span', 'ws-dp-beacon'))
    } else if (status === 'succeeded') {
      const seal = el(doc, 'span', 'ws-dp-seal is-ok')
      seal.appendChild(checkSvg(doc, 13))
      slot.appendChild(seal)
    } else {
      const seal = el(doc, 'span', 'ws-dp-seal is-bad')
      seal.appendChild(crossSvg(doc, 8))
      slot.appendChild(seal)
    }
  }

  function renderSteps(steps, visible) {
    setVisible(refs.stepsEl, visible)
    if (!visible) return
    const sig = steps.map(s => s.id).join(',')
    refs.stepsEl.className = `ws-dp-steps is-c${steps.length}`
    if (lastStepsSig !== sig) {
      lastStepsSig = sig
      refs.stepsEl.textContent = ''
      refs.stepItems = steps.map((step, idx) => {
        const li = el(doc, 'li', `ws-dp-step is-${step.state}`)
        const node = el(doc, 'span', 'ws-dp-node', { 'aria-hidden': 'true' })
        const label = el(doc, 'span', 'ws-dp-step-label')
        label.textContent = step.shortLabel
        let connector = null
        li.append(node, label)
        if (idx < steps.length - 1) {
          connector = el(doc, 'span', 'ws-dp-connector', { 'aria-hidden': 'true' })
          li.appendChild(connector)
        }
        refs.stepsEl.appendChild(li)
        return { li, node, label, connector, lastState: '' }
      })
    }
    steps.forEach((step, idx) => {
      const item = refs.stepItems[idx]
      if (!item) return
      if (item.lastState !== step.state) {
        item.lastState = step.state
        item.li.className = `ws-dp-step is-${step.state}`
        if (step.state === 'done') setChildren(item.node, checkSvg(doc, 9))
        else if (step.state === 'failed') setChildren(item.node, crossSvg(doc, 8))
        else if (step.state === 'active') setChildren(item.node, el(doc, 'i', 'ws-dp-node-core'))
        else {
          const num = el(doc, 'span', 'ws-dp-node-num')
          num.textContent = step.num
          setChildren(item.node, num)
        }
        if (item.connector) {
          item.connector.className = `ws-dp-connector${step.state === 'done' ? ' is-done' : ''}`
        }
      }
    })
  }

  function renderError(view) {
    const { isFailed, detail, whitelistIp } = view
    setVisible(refs.errorEl, isFailed)
    setVisible(refs.detailEl, !isFailed)
    if (!isFailed) {
      refs.detailEl.textContent = detail
      lastErrorSig = ''
      return
    }
    const sig = `${detail}\u0000${whitelistIp ?? ''}\u0000${copiedIp ? '1' : '0'}`
    if (lastErrorSig === sig) return
    lastErrorSig = sig
    refs.errorEl.textContent = ''

    const text = el(doc, 'p', 'ws-dp-error-text')
    text.textContent = detail
    refs.errorEl.appendChild(text)

    if ((whitelistIp && onCopyIp) || onRetry) {
      const actions = el(doc, 'div', 'ws-dp-actions')
      if (whitelistIp && onCopyIp) {
        const copyBtn = el(doc, 'button', 'ws-dp-action-sub', { type: 'button' })
        copyBtn.textContent = copiedIp ? '已复制 IP ✓' : `复制 IP · ${whitelistIp}`
        copyBtn.addEventListener('click', async () => {
          const ok = await onCopyIp(whitelistIp)
          if (!ok) return
          copiedIp = true
          clearCopiedTimer()
          if (currentJob) update(currentJob)
          copiedTimer = win.setTimeout(() => {
            copiedIp = false
            if (currentJob) update(currentJob)
          }, 1800)
        })
        actions.appendChild(copyBtn)
      }
      if (onRetry) {
        const retryBtn = el(doc, 'button', 'ws-dp-action-primary', { type: 'button' })
        retryBtn.textContent = '重新推送'
        retryBtn.addEventListener('click', () => onRetry(view.job))
        actions.appendChild(retryBtn)
      }
      refs.errorEl.appendChild(actions)
    }
  }

  function renderStats(view) {
    const show = view.isSucceeded && view.imageStats.total > 0
    setVisible(refs.statsEl, show)
    if (!show) return
    const { done, total, cached, compressed, retried } = view.imageStats
    refs.statsEl.textContent = ''
    const addCell = (label, value, suffix = '') => {
      const box = el(doc, 'div')
      const dt = el(doc, 'dt')
      dt.textContent = label
      const dd = el(doc, 'dd')
      dd.textContent = String(value)
      if (suffix) {
        const small = el(doc, 'small')
        small.textContent = suffix
        dd.appendChild(small)
      }
      box.append(dt, dd)
      refs.statsEl.appendChild(box)
    }
    addCell('转存成功', done, ` / ${total}`)
    addCell('复用', cached)
    addCell('压缩', compressed)
    if (retried > 0) addCell('重试恢复', retried)
  }

  function createTile(image, previewSrc) {
    const num = String(image.index + 1).padStart(2, '0')
    const root = el(doc, 'span', `ws-dp-tile is-${image.status}`)
    const fallbackEl = el(doc, 'span', 'ws-dp-tile-fallback', { 'aria-hidden': 'true' })
    fallbackEl.textContent = num
    const numEl = el(doc, 'span', 'ws-dp-tile-num', { 'aria-hidden': 'true' })
    numEl.textContent = num
    const scanEl = el(doc, 'span', 'ws-dp-tile-scan', { 'aria-hidden': 'true' })
    const markEl = el(doc, 'span', 'ws-dp-tile-mark', { 'aria-hidden': 'true' })
    let imgEl = null
    let broken = false
    let currentSrc = ''

    root.append(fallbackEl, numEl, scanEl, markEl)

    const setSrc = src => {
      if (!src || broken) {
        if (imgEl) imgEl.hidden = true
        fallbackEl.hidden = false
        numEl.hidden = true
        return
      }
      if (!imgEl) {
        imgEl = el(doc, 'img', 'ws-dp-tile-img', {
          alt: '',
          loading: 'lazy',
          decoding: 'async',
          referrerpolicy: 'no-referrer',
        })
        imgEl.addEventListener('error', () => {
          broken = true
          imgEl.hidden = true
          fallbackEl.hidden = false
          numEl.hidden = true
        })
        root.insertBefore(imgEl, fallbackEl)
      }
      if (currentSrc !== src) {
        currentSrc = src
        imgEl.src = src
      }
      imgEl.hidden = false
      fallbackEl.hidden = true
      numEl.hidden = false
    }

    setSrc(previewSrc)

    return {
      root,
      setSrc,
      sync(nextImage, nextSrc) {
        const isActive = ACTIVE_IMAGE_STATUSES.has(nextImage.status)
        const meta = IMAGE_STATUS_META[nextImage.status] ?? IMAGE_STATUS_META.pending
        const tooltip = formatImageTileTooltip(nextImage)
        root.className = `ws-dp-tile is-${nextImage.status}${isActive ? ' is-live' : ''}${nextImage.compressed ? ' is-compressed' : ''}`
        root.title = tooltip
        root.setAttribute('aria-label', tooltip)
        setSrc(nextSrc)
        scanEl.hidden = !isActive
        if (nextImage.status === 'failed') {
          markEl.hidden = false
          markEl.className = 'ws-dp-tile-mark is-failed'
          markEl.textContent = '!'
        } else if (isActive && meta.badge) {
          markEl.hidden = false
          markEl.className = 'ws-dp-tile-mark is-live'
          markEl.textContent = meta.badge
        } else {
          markEl.hidden = true
          markEl.textContent = ''
        }
      },
    }
  }

  function renderSheet(view, previewMap) {
    const { isSucceeded, imageStats, job } = view
    const canToggle = isSucceeded && imageStats.total > 0 && !imageStats.failed
    const showSheet = imageStats.total > 0 && (!canToggle || sheetExpanded)
    setVisible(refs.sheetEl, showSheet)
    if (!showSheet) return

    setVisible(refs.sheetHeadEl, !canToggle)
    if (!canToggle) {
      refs.sheetMetaEl.textContent = ''
      if (imageStats.failed > 0) {
        const warn = el(doc, 'span', 'is-warn')
        warn.textContent = `${imageStats.failed} 张失败`
        refs.sheetMetaEl.appendChild(warn)
      }
      if (!isSucceeded) {
        refs.sheetMetaEl.appendChild(doc.createTextNode(`${imageStats.settled} / ${imageStats.total}`))
      }
    }

    refs.gridEl.className = `ws-dp-grid${imageStats.total > 12 ? ' is-compact' : ''}`
    const gridKey = `${job.id ?? ''}:${job.images.map(i => i.url).join('|')}`
    if (refs.tileGridKey !== gridKey) {
      refs.tileGridKey = gridKey
      refs.gridEl.textContent = ''
      refs.tiles.clear()
      for (const image of job.images) {
        const tile = createTile(image, resolveTilePreviewSrc(image, previewMap))
        refs.tiles.set(image.index, tile)
        refs.gridEl.appendChild(tile.root)
      }
    }
    for (const image of job.images) {
      const tile = refs.tiles.get(image.index)
      tile?.sync(image, resolveTilePreviewSrc(image, previewMap))
    }

    const failedImages = job.images.filter(item => item.status === 'failed')
    setVisible(refs.failedListEl, failedImages.length > 0)
    if (failedImages.length > 0) {
      refs.failedListEl.textContent = ''
      for (const item of failedImages) {
        const li = el(doc, 'li')
        const b = el(doc, 'b')
        b.textContent = String(item.index + 1).padStart(2, '0')
        const span = el(doc, 'span')
        span.textContent = item.error || '转存失败，草稿里保留原链'
        li.append(b, span)
        refs.failedListEl.appendChild(li)
      }
    }
  }

  function renderWarningsAndTip(view) {
    const { isSucceeded, imageStats, job, recoveryHint } = view
    const canToggle = isSucceeded && imageStats.total > 0 && !imageStats.failed
    const showSheet = imageStats.total > 0 && (!canToggle || sheetExpanded)
    const failedCount = job.images.filter(item => item.status === 'failed').length
    const visibleWarnings = showSheet && failedCount
      ? job.warnings.filter(w => !/^第 \d+ 张图没能转存/.test(w))
      : job.warnings

    const showWarnings = isSucceeded && visibleWarnings.length > 0
    setVisible(refs.warningsEl, showWarnings)
    if (showWarnings) {
      refs.warningsEl.textContent = ''
      for (const warning of visibleWarnings) {
        const li = el(doc, 'li')
        li.textContent = warning
        refs.warningsEl.appendChild(li)
      }
    }

    const showTip = Boolean(isSucceeded && recoveryHint)
    setVisible(refs.tipEl, showTip)
    if (showTip) refs.tipEl.textContent = recoveryHint
  }

  function renderFooter(view) {
    const { isSucceeded, imageStats } = view
    const showProof = Boolean(isSucceeded && currentJob?.colophon && onOpenColophon)
    const canToggle = isSucceeded && imageStats.total > 0 && !imageStats.failed
    const showRetry = isSucceeded && imageStats.failed > 0 && Boolean(onRetryFailed || onRetry)
    const showFoot = showProof || canToggle || showRetry
    setVisible(refs.footEl, showFoot)
    if (!showFoot) return

    setVisible(refs.colophonBtn, showProof)

    setVisible(refs.toggleBtn, canToggle)
    if (canToggle) {
      refs.toggleBtn.setAttribute('aria-expanded', sheetExpanded ? 'true' : 'false')
      setChildren(refs.toggleBtn, doc.createTextNode(sheetExpanded ? '收起图片' : '图片明细'), chevronSvg(doc))
    }

    setVisible(refs.retryFailedBtn, showRetry)
    if (showRetry) {
      refs.retryFailedBtn.textContent = `补传 ${imageStats.failed} 张失败素材`
    }
  }

  function hide() {
    clearElapsedTimer()
    clearCopiedTimer()
    currentJob = null
    currentView = null
    lastJobKey = ''
    lastStatus = ''
    lastStepsSig = ''
    lastErrorSig = ''
    sheetExpanded = false
    copiedIp = false
    mountEl.hidden = true
    mountEl.textContent = ''
    refs = null
  }

  function update(rawJob) {
    const view = resolveDraftPushView(rawJob)
    if (!view) {
      hide()
      return null
    }
    const nextJobKey = `${view.job.id ?? ''}:${view.status}`
    if (nextJobKey !== lastJobKey) {
      lastJobKey = nextJobKey
      copiedIp = false
      sheetExpanded = false
      clearCopiedTimer()
    }
    currentJob = rawJob
    currentView = view

    ensureScaffold()
    mountEl.hidden = false

    refs.ledgerEl.className = `ws-dp-ledger is-${view.status}`
    refs.ledgerEl.setAttribute('role', view.isFailed ? 'alert' : 'status')
    refs.srEl.textContent = view.srText

    setVisible(refs.railEl, view.isRunning)
    if (view.isRunning) {
      refs.railFillEl.style.width = `${view.percent}%`
    }

    renderHeadIcon(view.status)
    refs.titleEl.textContent = view.headline
    setVisible(refs.closeBtn, !view.isRunning && Boolean(onDismiss))

    ensureElapsedTimer(view.isRunning, view.job.id)
    if (view.isRunning && !view.hasImages) {
      syncElapsedCounter()
    } else {
      refs.counterEl.textContent = view.counterText
    }

    renderSteps(view.steps, !view.isSucceeded)
    renderError(view)
    renderStats(view)
    renderSheet(view, rawJob?.previewMap)
    renderWarningsAndTip(view)
    renderFooter(view)

    return view
  }

  return {
    update,
    hide,
    destroy() {
      clearElapsedTimer()
      clearCopiedTimer()
    },
  }
}
