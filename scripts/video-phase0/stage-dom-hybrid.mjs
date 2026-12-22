const RENDERER_VERSION = 'dom-hybrid-0.1'
const SVG_NS = 'http://www.w3.org/2000/svg'
const XHTML_NS = 'http://www.w3.org/1999/xhtml'
const FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif'

const STAGE_CSS = `
.p0-dom-root {
  position: relative;
  width: 1080px;
  height: 1440px;
  overflow: hidden;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  padding: 68px 60px 248px 60px;
  background: linear-gradient(160deg, #0b1020 0%, #111b35 55%, #091326 100%);
  color: #f8fafc;
  font-family: ${FONT_STACK};
  -webkit-font-smoothing: antialiased;
}
.p0-dom-root *,
.p0-dom-root *::before,
.p0-dom-root *::after {
  box-sizing: border-box;
}
.p0-dom-glow {
  position: absolute;
  top: -180px;
  right: -120px;
  width: 620px;
  height: 620px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(56, 189, 248, 0.22) 0%, rgba(56, 189, 248, 0) 70%);
  pointer-events: none;
}
.p0-dom-grid {
  position: absolute;
  top: 0;
  left: 0;
  width: 1080px;
  height: 1440px;
  background-image:
    linear-gradient(rgba(148, 163, 184, 0.06) 1px, transparent 1px),
    linear-gradient(90deg, rgba(148, 163, 184, 0.06) 1px, transparent 1px);
  background-size: 60px 60px;
  pointer-events: none;
}
.p0-sync-flash {
  position: absolute;
  top: 0;
  right: 0;
  width: 40px;
  height: 40px;
  background: transparent;
  opacity: 0;
  z-index: 50;
  pointer-events: none;
}
.p0-header {
  position: relative;
  z-index: 2;
  padding-right: 210px;
  min-height: 224px;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 16px;
}
.p0-badge-row {
  display: flex;
  align-items: center;
  gap: 14px;
}
.p0-badge {
  display: inline-flex;
  align-items: center;
  padding: 6px 16px;
  border-radius: 999px;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.42);
  color: #7dd3fc;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: 0.03em;
}
.p0-project-title {
  color: #94a3b8;
  font-size: 22px;
  font-weight: 500;
}
.p0-headline {
  margin: 0;
  font-size: 52px;
  line-height: 1.2;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: #f8fafc;
}
.p0-attr-svg-wrap {
  position: absolute;
  z-index: 4;
  pointer-events: none;
}
.p0-metric-row {
  position: relative;
  z-index: 2;
  margin-top: 24px;
  display: flex;
  align-items: stretch;
  gap: 20px;
}
.p0-metric-card {
  flex: 0 0 360px;
  padding: 20px 26px;
  border-radius: 22px;
  background: rgba(15, 23, 42, 0.78);
  border: 1px solid rgba(148, 163, 184, 0.24);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
}
.p0-metric-label {
  font-size: 20px;
  color: #94a3b8;
  font-weight: 600;
}
.p0-metric-value-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.p0-metric-value {
  font-size: 68px;
  line-height: 1.05;
  font-weight: 800;
  color: #34d399;
  font-variant-numeric: tabular-nums;
}
.p0-metric-unit {
  font-size: 30px;
  font-weight: 700;
  color: #6ee7b7;
}
.p0-cue-panel {
  flex: 1;
  padding: 20px 24px;
  border-radius: 22px;
  background: rgba(15, 23, 42, 0.62);
  border: 1px solid rgba(148, 163, 184, 0.2);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
}
.p0-cue-title {
  font-size: 18px;
  font-weight: 600;
  color: #94a3b8;
  letter-spacing: 0.04em;
}
.p0-cue-list {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.p0-cue-chip {
  padding: 8px 16px;
  border-radius: 999px;
  font-size: 20px;
  font-weight: 600;
  color: #cbd5e1;
  background: rgba(30, 41, 59, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.24);
  /* Isolate rounded-pill AA from Chromium partial-damage Skia repaint drift */
  transform: translateZ(0);
}
.p0-cue-chip-active {
  color: #0b1020;
  background: #38bdf8;
  border-color: #7dd3fc;
}
.p0-evidence-card {
  position: relative;
  z-index: 2;
  margin-top: 28px;
  width: 960px;
  height: 500px;
  border-radius: 26px;
  overflow: hidden;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: #0f172a;
}
.p0-evidence-img {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform-origin: center center;
}
.p0-evidence-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 18px 24px 20px 24px;
  background: linear-gradient(180deg, rgba(11, 16, 32, 0) 0%, rgba(11, 16, 32, 0.88) 100%);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.p0-evidence-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 20px;
  color: #e2e8f0;
  font-variant-numeric: tabular-nums;
}
.p0-bar-track {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.26);
  overflow: hidden;
}
.p0-bar-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #38bdf8 0%, #34d399 100%);
}
.p0-smil-card {
  position: relative;
  z-index: 2;
  margin-top: 24px;
  width: 960px;
  padding: 14px 20px;
  border-radius: 18px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(245, 158, 11, 0.34);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.p0-smil-label {
  font-size: 16px;
  font-weight: 700;
  color: #fcd34d;
  letter-spacing: 0.04em;
}
.p0-smil-svg {
  display: block;
  width: 920px;
  height: 44px;
}
.p0-subtitle-capsule {
  position: absolute;
  left: 60px;
  right: 60px;
  bottom: 248px;
  z-index: 10;
  min-height: 76px;
  padding: 18px 28px;
  border-radius: 20px;
  background: rgba(15, 23, 42, 0.88);
  border: 1px solid rgba(148, 163, 184, 0.32);
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
}
.p0-subtitle-text {
  margin: 0;
  font-size: 30px;
  line-height: 1.35;
  font-weight: 600;
  color: #f8fafc;
}
`

function easeOutCubic(x) {
  const t = Math.max(0, Math.min(1, x))
  return 1 - (1 - t) ** 3
}

function resolveAssetUri(project, resolvedAssets, assetId) {
  if (!assetId) return ''
  const ext = resolvedAssets?.[assetId]
  if (typeof ext === 'string') return ext
  if (ext && typeof ext.dataUri === 'string') return ext.dataUri
  if (ext && typeof ext.dataUrl === 'string') return ext.dataUrl
  const fallback = project?.assets?.[assetId]
  if (typeof fallback === 'string') return fallback
  if (fallback && typeof fallback.dataUri === 'string') return fallback.dataUri
  if (fallback && typeof fallback.dataUrl === 'string') return fallback.dataUrl
  return ''
}

function computeCueDrivenProgress(localT, localDuration, cuePoints) {
  const duration = Math.max(0, Number(localDuration) || 0)
  if (duration <= 0) return 0
  const t = Math.max(0, Math.min(duration, Number(localT) || 0))
  if (t <= 0) return 0
  if (t >= duration) return 1

  const cues = Array.isArray(cuePoints)
    ? cuePoints
        .filter(c => c && Number.isFinite(c.atSec))
        .slice()
        .sort((a, b) => a.atSec - b.atSec)
    : []

  if (cues.length === 0) return easeOutCubic(t / duration)

  const syncCue = cues.find(c => c.id === 'sync_beat')
  const highlightCue = cues.find(c => c.id === 'highlight')
  const tSync = syncCue ? Math.max(0.001, Math.min(duration, syncCue.atSec)) : Math.min(duration, 0.5)
  const tHigh = highlightCue
    ? Math.max(tSync + 0.001, Math.min(duration, highlightCue.atSec))
    : Math.max(tSync + 0.001, duration * 0.5)

  if (t <= tSync) {
    return 0.25 * easeOutCubic(t / tSync)
  }
  if (t <= tHigh) {
    return 0.25 + 0.6 * easeOutCubic((t - tSync) / (tHigh - tSync))
  }
  return 0.85 + 0.15 * easeOutCubic((t - tHigh) / Math.max(0.001, duration - tHigh))
}

function createEl(tag, className, text) {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v))
  }
  return el
}

function hasNonBlankPixels(imageData, width, height) {
  const data = imageData.data
  const totalPixels = width * height
  const step = Math.max(1, Math.floor(totalPixels / 12000))
  let alphaPixels = 0
  let firstColor = null
  let hasColorVariance = false

  for (let i = 0; i < totalPixels; i += step) {
    const idx = i * 4
    const a = data[idx + 3]
    if (a > 0) {
      alphaPixels += 1
      const key = (data[idx] << 16) | (data[idx + 1] << 8) | data[idx + 2]
      if (firstColor === null) {
        firstColor = key
      } else if (key !== firstColor) {
        hasColorVariance = true
        break
      }
    }
  }
  return alphaPixels > 0 && hasColorVariance
}

export function createDomHybridStage(container) {
  if (!container) {
    throw new Error('createDomHybridStage requires a valid container HTMLElement')
  }

  let project = null
  let resolvedAssets = null
  let sceneById = new Map()
  let stageWidth = 1080
  let stageHeight = 1440
  let fps = 24
  let arcCircumference = 0
  let renderCalls = 0
  let currentAssetUri = ''

  let rootEl = null
  let flashEl = null
  let badgeEl = null
  let projectTitleEl = null
  let headlineEl = null
  let attrRingEl = null
  let attrTextEl = null
  let metricLabelEl = null
  let metricValueEl = null
  let metricUnitEl = null
  let cueListEl = null
  let cueChipEls = []
  let evidenceImgEl = null
  let evidenceMetaLeftEl = null
  let evidenceMetaRightEl = null
  let evidenceBarFillEl = null
  let smilSvgEl = null
  let subtitleCapsuleEl = null
  let subtitleTextEl = null

  function clearContainer() {
    while (container.firstChild) {
      container.removeChild(container.firstChild)
    }
  }

  function buildDom() {
    clearContainer()

    const root = createEl('div', 'p0-dom-root')
    root.setAttribute('data-renderer-version', RENDERER_VERSION)
    root.style.width = `${stageWidth}px`
    root.style.height = `${stageHeight}px`

    const styleEl = document.createElement('style')
    styleEl.textContent = STAGE_CSS
    root.appendChild(styleEl)

    root.appendChild(createEl('div', 'p0-dom-glow'))
    root.appendChild(createEl('div', 'p0-dom-grid'))

    // Top-right 40x40 white sync-flash indicator
    const syncFlash = createEl('div', 'p0-sync-flash')
    syncFlash.id = 'dom-sync-flash'
    syncFlash.setAttribute('data-role', 'sync-flash')
    root.appendChild(syncFlash)

    // Attribute-driven inline SVG progress ring at fixture.progressArc coordinates
    const arc = project.progressArc || {
      cx: 920,
      cy: 180,
      r: 54,
      strokeWidth: 10,
      startAngleDeg: -90,
      sweepDeg: 360,
    }
    const r = Number(arc.r) || 54
    const strokeWidth = Number(arc.strokeWidth) || 10
    const startAngleDeg = Number.isFinite(arc.startAngleDeg) ? arc.startAngleDeg : -90
    const boxSize = Math.ceil((r + strokeWidth) * 2 + 24)
    const localCenter = boxSize / 2
    arcCircumference = 2 * Math.PI * r

    const attrWrap = createEl('div', 'p0-attr-svg-wrap')
    attrWrap.style.left = `${Math.round((Number(arc.cx) || 920) - localCenter)}px`
    attrWrap.style.top = `${Math.round((Number(arc.cy) || 180) - localCenter)}px`
    attrWrap.style.width = `${boxSize}px`
    attrWrap.style.height = `${boxSize}px`

    const attrSvg = createSvgEl('svg', {
      id: 'attr-progress-svg',
      xmlns: SVG_NS,
      width: boxSize,
      height: boxSize,
      viewBox: `0 0 ${boxSize} ${boxSize}`,
    })
    attrSvg.appendChild(createSvgEl('circle', {
      cx: localCenter,
      cy: localCenter,
      r,
      fill: 'rgba(15, 23, 42, 0.72)',
      stroke: 'rgba(148, 163, 184, 0.24)',
      'stroke-width': strokeWidth,
    }))
    const ring = createSvgEl('circle', {
      id: 'attr-progress-ring',
      cx: localCenter,
      cy: localCenter,
      r,
      fill: 'none',
      stroke: '#38bdf8',
      'stroke-width': strokeWidth,
      'stroke-linecap': 'round',
      'stroke-dasharray': arcCircumference.toFixed(4),
      'stroke-dashoffset': arcCircumference.toFixed(4),
      transform: `rotate(${startAngleDeg} ${localCenter} ${localCenter})`,
    })
    attrSvg.appendChild(ring)

    const pctText = createSvgEl('text', {
      id: 'attr-progress-text',
      x: localCenter,
      y: localCenter + 9,
      'text-anchor': 'middle',
      fill: '#f8fafc',
      'font-size': 26,
      'font-weight': 700,
      'font-family': FONT_STACK,
    })
    pctText.textContent = '0%'
    attrSvg.appendChild(pctText)

    attrWrap.appendChild(attrSvg)
    root.appendChild(attrWrap)

    // Header
    const header = createEl('div', 'p0-header')
    const badgeRow = createEl('div', 'p0-badge-row')
    const badge = createEl('span', 'p0-badge', '01 / 03')
    const projectTitle = createEl('span', 'p0-project-title', project.title || '')
    badgeRow.appendChild(badge)
    badgeRow.appendChild(projectTitle)

    const headline = createEl('h1', 'p0-headline', '')
    header.appendChild(badgeRow)
    header.appendChild(headline)
    root.appendChild(header)

    // Metric counter + cue chips
    const metricRow = createEl('div', 'p0-metric-row')
    const metricCard = createEl('div', 'p0-metric-card')
    const metricLabel = createEl('div', 'p0-metric-label', project.metric?.label || '核心指标')
    const metricValueRow = createEl('div', 'p0-metric-value-row')
    const metricValue = createEl('span', 'p0-metric-value', String(project.metric?.from ?? 0))
    const metricUnit = createEl('span', 'p0-metric-unit', project.metric?.unit || '')
    metricValueRow.appendChild(metricValue)
    metricValueRow.appendChild(metricUnit)
    metricCard.appendChild(metricLabel)
    metricCard.appendChild(metricValueRow)

    const cuePanel = createEl('div', 'p0-cue-panel')
    cuePanel.appendChild(createEl('div', 'p0-cue-title', 'LOCAL CUE POINTS'))
    const cueList = createEl('div', 'p0-cue-list')
    cuePanel.appendChild(cueList)

    metricRow.appendChild(metricCard)
    metricRow.appendChild(cuePanel)
    root.appendChild(metricRow)

    // Evidence screenshot card with Ken Burns transform
    const evidenceCard = createEl('div', 'p0-evidence-card')
    const img = document.createElement('img')
    img.className = 'p0-evidence-img'
    img.setAttribute('data-role', 'scene-image')
    img.setAttribute('alt', 'scene evidence')
    evidenceCard.appendChild(img)

    const overlay = createEl('div', 'p0-evidence-overlay')
    const metaRow = createEl('div', 'p0-evidence-meta')
    const metaLeft = createEl('span', '', 's01_hook')
    const metaRight = createEl('span', '', '0.00s / 3.00s')
    metaRow.appendChild(metaLeft)
    metaRow.appendChild(metaRight)
    const barTrack = createEl('div', 'p0-bar-track')
    const barFill = createEl('div', 'p0-bar-fill')
    barTrack.appendChild(barFill)
    overlay.appendChild(metaRow)
    overlay.appendChild(barTrack)
    evidenceCard.appendChild(overlay)
    root.appendChild(evidenceCard)

    // Isolated SMIL probe driven strictly via pauseAnimations() + setCurrentTime(localT)
    const smilCard = createEl('div', 'p0-smil-card')
    smilCard.appendChild(createEl('div', 'p0-smil-label', 'SMIL PROBE · pauseAnimations() + setCurrentTime(localT) · dur=4s'))

    const smilSvg = createSvgEl('svg', {
      id: 'smil-probe',
      class: 'p0-smil-svg',
      xmlns: SVG_NS,
      width: 920,
      height: 44,
      viewBox: '0 0 920 44',
    })
    smilSvg.appendChild(createSvgEl('rect', {
      x: 0,
      y: 12,
      width: 920,
      height: 20,
      rx: 10,
      fill: 'rgba(148, 163, 184, 0.22)',
    }))
    const smilBar = createSvgEl('rect', {
      id: 'smil-probe-bar',
      x: 0,
      y: 12,
      width: 40,
      height: 20,
      rx: 10,
      fill: '#f59e0b',
    })
    smilBar.appendChild(createSvgEl('animate', {
      id: 'smil-probe-bar-anim',
      attributeName: 'width',
      from: 40,
      to: 900,
      dur: '4s',
      begin: '0s',
      fill: 'freeze',
    }))
    smilSvg.appendChild(smilBar)

    const smilDot = createSvgEl('circle', {
      id: 'smil-probe-dot',
      cx: 40,
      cy: 22,
      r: 12,
      fill: '#fbbf24',
    })
    smilDot.appendChild(createSvgEl('animate', {
      id: 'smil-probe-dot-anim',
      attributeName: 'cx',
      from: 40,
      to: 900,
      dur: '4s',
      begin: '0s',
      fill: 'freeze',
    }))
    smilSvg.appendChild(smilDot)

    smilCard.appendChild(smilSvg)
    root.appendChild(smilCard)

    // Subtitle capsule placed above the 16% bottom safe zone (230.4px)
    const subtitleCapsule = createEl('div', 'p0-subtitle-capsule')
    subtitleCapsule.setAttribute('data-role', 'subtitle-capsule')
    const subtitleText = createEl('p', 'p0-subtitle-text', '')
    subtitleCapsule.appendChild(subtitleText)
    root.appendChild(subtitleCapsule)

    container.appendChild(root)

    rootEl = root
    flashEl = syncFlash
    badgeEl = badge
    projectTitleEl = projectTitle
    headlineEl = headline
    attrRingEl = ring
    attrTextEl = pctText
    metricLabelEl = metricLabel
    metricValueEl = metricValue
    metricUnitEl = metricUnit
    cueListEl = cueList
    cueChipEls = []
    evidenceImgEl = img
    evidenceMetaLeftEl = metaLeft
    evidenceMetaRightEl = metaRight
    evidenceBarFillEl = barFill
    smilSvgEl = smilSvg
    subtitleCapsuleEl = subtitleCapsule
    subtitleTextEl = subtitleText
  }

  function syncCueChips(cuePoints, localT) {
    const cues = Array.isArray(cuePoints) ? cuePoints : []
    while (cueChipEls.length > cues.length) {
      const removed = cueChipEls.pop()
      removed.parentNode?.removeChild(removed)
    }
    while (cueChipEls.length < cues.length) {
      const chip = createEl('span', 'p0-cue-chip', '')
      cueListEl.appendChild(chip)
      cueChipEls.push(chip)
    }
    for (let i = 0; i < cues.length; i += 1) {
      const cue = cues[i]
      const chip = cueChipEls[i]
      chip.textContent = `${cue.label || cue.id} · ${Number(cue.atSec || 0).toFixed(1)}s`
      const active = localT >= Number(cue.atSec || 0) - 1e-6
      chip.className = active ? 'p0-cue-chip p0-cue-chip-active' : 'p0-cue-chip'
    }
  }

  async function init(nextProject, nextResolvedAssets = null) {
    if (!nextProject || !Array.isArray(nextProject.scenes) || nextProject.scenes.length === 0) {
      throw new Error('init(project) requires a project with a non-empty scenes array')
    }
    project = nextProject
    resolvedAssets = nextResolvedAssets || nextProject.assets || {}
    stageWidth = Number(project.width) || 1080
    stageHeight = Number(project.height) || 1440
    fps = Number(project.fps) || 24
    sceneById = new Map(project.scenes.map(scene => [scene.id, scene]))
    currentAssetUri = ''
    renderCalls = 0

    buildDom()

    // Gate on font readiness and explicit img.decode() for all referenced assets
    const assetIds = new Set()
    for (const scene of project.scenes) {
      if (scene.assetId) assetIds.add(scene.assetId)
    }
    const urisToDecode = [...assetIds]
      .map(id => resolveAssetUri(project, resolvedAssets, id))
      .filter(Boolean)

    let imagesDecoded = 0
    if (urisToDecode.length > 0) {
      const primaryUri = urisToDecode[0]
      evidenceImgEl.src = primaryUri
      currentAssetUri = primaryUri

      for (let i = 0; i < urisToDecode.length; i += 1) {
        const uri = urisToDecode[i]
        const target = i === 0 ? evidenceImgEl : new Image()
        if (i > 0) target.src = uri
        if (typeof target.decode === 'function') {
          await target.decode()
        } else if (!target.complete) {
          await new Promise((resolvePromise, rejectPromise) => {
            target.addEventListener('load', resolvePromise, { once: true })
            target.addEventListener('error', () => rejectPromise(new Error(`Failed to decode asset ${i}`)), { once: true })
          })
        }
        imagesDecoded += 1
      }
    }

    let fontsLoaded = true
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready
      fontsLoaded = document.fonts.status === 'loaded'
    }

    // Pause SMIL clock at 0 before first render
    if (typeof smilSvgEl.pauseAnimations === 'function') {
      smilSvgEl.pauseAnimations()
      smilSvgEl.setCurrentTime(0)
    }

    renderSceneAt(project.scenes[0].id, 0, { showSubtitles: true })

    return {
      fontsLoaded,
      imagesDecoded,
    }
  }

  function renderSceneAt(sceneId, localT, opts = { showSubtitles: true }) {
    if (!project || !rootEl) {
      throw new Error('Stage not initialized; call init(project, resolvedAssets) first')
    }
    const scene = sceneById.get(sceneId)
    if (!scene) {
      throw new Error(`Unknown sceneId: "${sceneId}"`)
    }

    const rawT = Number.isFinite(Number(localT)) ? Number(localT) : 0
    const duration = Math.max(0, Number(scene.localDuration) || 0)
    const clampedT = Math.max(0, Math.min(duration, rawT))
    const progress = duration > 0 ? clampedT / duration : 0

    const sceneNum = String((Number(scene.index) || 0) + 1).padStart(2, '0')
    const sceneTotal = String(project.scenes.length).padStart(2, '0')
    badgeEl.textContent = `${sceneNum} / ${sceneTotal} · ${scene.id}`
    projectTitleEl.textContent = project.title || ''
    headlineEl.textContent = scene.headline || ''

    // Metric counter driven deterministically by localCuePoints
    const metricFrom = Number(project.metric?.from ?? 0)
    const metricTo = Number(project.metric?.to ?? 100)
    const metricProgress = computeCueDrivenProgress(clampedT, duration, scene.localCuePoints)
    const metricValue = Math.round(metricFrom + (metricTo - metricFrom) * metricProgress)
    metricLabelEl.textContent = project.metric?.label || '核心指标'
    metricValueEl.textContent = String(metricValue)
    metricUnitEl.textContent = project.metric?.unit || ''

    syncCueChips(scene.localCuePoints, clampedT)

    // Evidence screenshot + Ken Burns CSS transform
    const assetUri = resolveAssetUri(project, resolvedAssets, scene.assetId)
    if (assetUri && assetUri !== currentAssetUri) {
      evidenceImgEl.src = assetUri
      currentAssetUri = assetUri
    }
    const kbScale = 1 + 0.08 * progress
    const kbTx = -18 * progress
    const kbTy = -10 * progress
    evidenceImgEl.style.transform = `scale(${kbScale.toFixed(5)}) translate3d(${kbTx.toFixed(3)}px, ${kbTy.toFixed(3)}px, 0px)`

    evidenceMetaLeftEl.textContent = `${scene.id} · Frame ${Math.round(clampedT * fps)} / ${Math.round(duration * fps)}`
    evidenceMetaRightEl.textContent = `${clampedT.toFixed(2)}s / ${duration.toFixed(2)}s`
    evidenceBarFillEl.style.width = `${(progress * 100).toFixed(3)}%`

    // Attribute-driven SVG progress ring
    const dashOffset = arcCircumference * (1 - progress)
    attrRingEl.setAttribute('stroke-dashoffset', dashOffset.toFixed(4))
    attrTextEl.textContent = `${Math.round(progress * 100)}%`

    // Isolated SMIL probe: strictly native SMIL timeline control (no attribute overrides)
    if (typeof smilSvgEl.pauseAnimations === 'function') {
      smilSvgEl.pauseAnimations()
      smilSvgEl.setCurrentTime(Math.max(0, rawT))
    }

    // Subtitle capsule above 16% bottom safe zone
    const showSubtitles = opts?.showSubtitles !== false
    subtitleTextEl.textContent = scene.subtitle || ''
    subtitleCapsuleEl.style.display = showSubtitles ? 'flex' : 'none'

    // Top-right 40x40 white sync-flash indicator
    const markers = Array.isArray(scene.syncMarkersLocalSec) ? scene.syncMarkersLocalSec : []
    const frameDur = 1 / fps
    const flashActive = markers.some(marker => rawT >= marker - 1e-6 && rawT < marker + frameDur - 1e-6)
    flashEl.style.backgroundColor = flashActive ? '#FFFFFF' : 'transparent'
    flashEl.style.opacity = flashActive ? '1' : '0'

    rootEl.setAttribute('data-scene-id', scene.id)
    rootEl.setAttribute('data-local-t', rawT.toFixed(4))
    rootEl.setAttribute('data-sync-flash', flashActive ? '1' : '0')
    renderCalls += 1

    return {
      sceneId: scene.id,
      localT: rawT,
      progress,
      metricValue,
      flashActive,
    }
  }

  async function rasterizeToCanvas(canvas) {
    const t0 = performance.now()
    if (!rootEl) {
      return {
        ok: false,
        tainted: false,
        elapsedMs: Math.round((performance.now() - t0) * 1000) / 1000,
        nonBlank: false,
        error: 'Stage not initialized',
      }
    }
    if (!canvas || typeof canvas.getContext !== 'function') {
      return {
        ok: false,
        tainted: false,
        elapsedMs: Math.round((performance.now() - t0) * 1000) / 1000,
        nonBlank: false,
        error: 'Invalid target canvas element',
      }
    }

    try {
      canvas.width = stageWidth
      canvas.height = stageHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        throw new Error('Could not acquire 2D context on target canvas')
      }

      const clone = rootEl.cloneNode(true)
      clone.setAttribute('xmlns', XHTML_NS)
      const serializer = new XMLSerializer()
      const serializedRoot = serializer.serializeToString(clone)
      const svgMarkup = `<svg xmlns="${SVG_NS}" width="${stageWidth}" height="${stageHeight}" viewBox="0 0 ${stageWidth} ${stageHeight}"><foreignObject x="0" y="0" width="100%" height="100%">${serializedRoot}</foreignObject></svg>`
      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`

      const img = new Image()
      await new Promise((resolvePromise, rejectPromise) => {
        img.addEventListener('load', () => resolvePromise(), { once: true })
        img.addEventListener('error', () => rejectPromise(new Error('Failed to load SVG foreignObject data URI')), { once: true })
        img.src = dataUrl
      })
      if (typeof img.decode === 'function') {
        try {
          await img.decode()
        } catch {
          // Some browsers resolve load for SVG without full decode support
        }
      }

      ctx.clearRect(0, 0, stageWidth, stageHeight)
      ctx.drawImage(img, 0, 0, stageWidth, stageHeight)

      // Truthfully test canvas taint via getImageData(0, 0, 1, 1)
      let tainted = false
      try {
        ctx.getImageData(0, 0, 1, 1)
      } catch (taintErr) {
        tainted = true
        return {
          ok: false,
          tainted: true,
          elapsedMs: Math.round((performance.now() - t0) * 1000) / 1000,
          nonBlank: false,
          error: taintErr?.message || String(taintErr),
        }
      }

      const fullData = ctx.getImageData(0, 0, stageWidth, stageHeight)
      const nonBlank = hasNonBlankPixels(fullData, stageWidth, stageHeight)
      const elapsedMs = Math.round((performance.now() - t0) * 1000) / 1000

      return {
        ok: nonBlank,
        tainted,
        elapsedMs,
        nonBlank,
        ...(nonBlank ? {} : { error: 'foreignObject rasterized to blank or uniform pixels' }),
      }
    } catch (err) {
      return {
        ok: false,
        tainted: false,
        elapsedMs: Math.round((performance.now() - t0) * 1000) / 1000,
        nonBlank: false,
        error: err?.message || String(err),
      }
    }
  }

  function getMetrics() {
    const violations = Array.isArray(globalThis.__phase0CspViolations)
      ? globalThis.__phase0CspViolations.length
      : 0
    return {
      engine: 'dom',
      rendererVersion: RENDERER_VERSION,
      cspViolations: violations,
      renderCalls,
    }
  }

  return {
    rendererVersion: RENDERER_VERSION,
    init,
    renderSceneAt,
    rasterizeToCanvas,
    getMetrics,
  }
}
