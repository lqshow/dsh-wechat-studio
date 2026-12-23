const RENDERER_VERSION = 'canvas-0.1'

const FONT_STACK_SANS = '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", "Heiti SC", sans-serif'
const FONT_STACK_MONO = '"SF Mono", "Menlo", "Monaco", "Consolas", monospace'

const COLORS = Object.freeze({
  bg: '#181614',
  bgGlowA: 'rgba(217, 119, 6, 0.08)',
  bgGlowB: 'rgba(56, 189, 248, 0.05)',
  surface: '#231f1c',
  surfaceInset: '#121110',
  border: '#38322d',
  borderStrong: '#4f463e',
  textPrimary: '#f7f3eb',
  textSecondary: '#c7beb2',
  textMuted: '#8f8579',
  accent: '#f59e0b',
  accentWarm: '#ff6b4a',
  accentSoft: 'rgba(245, 158, 11, 0.16)',
  accentBorder: 'rgba(245, 158, 11, 0.42)',
  track: '#312c27',
  subtitleBg: 'rgba(15, 13, 12, 0.9)',
  subtitleBorder: 'rgba(245, 158, 11, 0.36)',
  syncWhite: '#FFFFFF',
})

const NO_LINE_START_PUNCT = new Set(['，', '。', '、', '；', '：', '！', '？', '）', '》', '】', '」', '』', '”', '’', '.', ',', ';', ':', '!', '?', ')', ']'])

function clamp01(value) {
  if (!Number.isFinite(value)) return 0
  if (value <= 0) return 0
  if (value >= 1) return 1
  return value
}

function easeOutCubic(t) {
  const x = clamp01(t)
  return 1 - Math.pow(1 - x, 3)
}

function easeInOutQuad(t) {
  const x = clamp01(t)
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2
}

function traceRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function tokenizeMixedText(text) {
  const tokens = []
  const str = String(text || '')
  let asciiBuf = ''

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i]
    if (ch === '\n') {
      if (asciiBuf) {
        tokens.push(asciiBuf)
        asciiBuf = ''
      }
      tokens.push('\n')
      continue
    }
    const isAsciiWordChar = /[A-Za-z0-9._%+\-/]/.test(ch)
    if (isAsciiWordChar) {
      asciiBuf += ch
    } else {
      if (asciiBuf) {
        tokens.push(asciiBuf)
        asciiBuf = ''
      }
      tokens.push(ch)
    }
  }
  if (asciiBuf) tokens.push(asciiBuf)
  return tokens
}

function wrapChineseText(ctx, text, maxWidth, maxLines = 3) {
  const tokens = tokenizeMixedText(text)
  const lines = []
  let current = ''

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token === '\n') {
      lines.push(current.trimEnd())
      current = ''
      continue
    }
    if (current.length === 0 && token === ' ') {
      continue
    }
    const candidate = current + token
    if (current.length > 0 && ctx.measureText(candidate).width > maxWidth) {
      if (token.length === 1 && NO_LINE_START_PUNCT.has(token)) {
        lines.push(candidate)
        current = ''
      } else if (token.length > 1 && ctx.measureText(token).width > maxWidth) {
        // Fallback character split for very long unbroken ASCII tokens.
        for (const ch of token) {
          const next = current + ch
          if (current.length > 0 && ctx.measureText(next).width > maxWidth) {
            lines.push(current.trimEnd())
            current = ch
          } else {
            current = next
          }
        }
      } else {
        lines.push(current.trimEnd())
        current = token === ' ' ? '' : token
      }
    } else {
      current = candidate
    }
  }

  if (current.length > 0 || lines.length === 0) {
    lines.push(current.trimEnd())
  }

  if (lines.length <= maxLines) return lines

  const clamped = lines.slice(0, maxLines)
  let tail = clamped[maxLines - 1]
  while (tail.length > 0 && ctx.measureText(`${tail}…`).width > maxWidth) {
    tail = tail.slice(0, -1)
  }
  clamped[maxLines - 1] = `${tail}…`
  return clamped
}

function isDrawableAsset(value) {
  if (!value || typeof value !== 'object') return false
  if (typeof ImageBitmap === 'function' && value instanceof ImageBitmap) return true
  if (typeof OffscreenCanvas === 'function' && value instanceof OffscreenCanvas) return true
  if (typeof HTMLCanvasElement === 'function' && value instanceof HTMLCanvasElement) return true
  if (typeof HTMLImageElement === 'function' && value instanceof HTMLImageElement) {
    return value.complete && value.naturalWidth > 0
  }
  return false
}

function extractAssetSource(entry) {
  if (!entry) return null
  if (isDrawableAsset(entry)) return { drawable: entry }
  if (typeof entry === 'string') return { url: entry }
  if (typeof entry === 'object') {
    if (isDrawableAsset(entry.bitmap)) return { drawable: entry.bitmap }
    if (isDrawableAsset(entry.image)) return { drawable: entry.image }
    const url = entry.dataUri || entry.dataUrl || entry.src || entry.url
    if (typeof url === 'string' && url.length > 0) return { url }
  }
  return null
}

function dataUriToBlob(dataUri) {
  const commaIdx = dataUri.indexOf(',')
  if (commaIdx < 0) {
    throw new Error('Malformed data URI asset')
  }
  const meta = dataUri.slice(5, commaIdx)
  const payload = dataUri.slice(commaIdx + 1)
  const isBase64 = /;base64$/i.test(meta)
  const mimeType = meta.replace(/;base64$/i, '') || 'application/octet-stream'

  if (!isBase64) {
    return new Blob([decodeURIComponent(payload)], { type: mimeType })
  }
  const binary = atob(payload)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mimeType })
}

async function decodeImageSource(source) {
  if (source.drawable) {
    return source.drawable
  }
  const url = source.url
  if (typeof Image === 'function') {
    const img = new Image()
    img.decoding = 'sync'
    const loadPromise = new Promise((resolvePromise, rejectPromise) => {
      img.onload = () => resolvePromise()
      img.onerror = () => rejectPromise(new Error(`Failed to load image asset: ${url.slice(0, 64)}`))
    })
    img.src = url
    if (typeof img.decode === 'function') {
      try {
        await img.decode()
        return img
      } catch {
        // Some headless builds reject decode() before onload settles; fall back to load event.
        await loadPromise
        if (img.naturalWidth > 0) return img
      }
    }
    await loadPromise
    return img
  }
  if (typeof createImageBitmap === 'function') {
    let blob
    if (url.startsWith('data:')) {
      blob = dataUriToBlob(url)
    } else {
      const response = await fetch(url)
      if (!response.ok) {
        throw new Error(`Failed to fetch image asset (${response.status}): ${url.slice(0, 64)}`)
      }
      blob = await response.blob()
    }
    return await createImageBitmap(blob)
  }
  throw new Error('No image decoding API (Image or createImageBitmap) is available')
}

function getAssetDimensions(drawable) {
  const width = drawable?.naturalWidth || drawable?.videoWidth || drawable?.width || 0
  const height = drawable?.naturalHeight || drawable?.videoHeight || drawable?.height || 0
  return { width, height }
}

function collectAssetEntries(projectAssets, resolvedAssets) {
  const merged = new Map()
  const addFrom = (container) => {
    if (!container) return
    if (container instanceof Map) {
      for (const [id, value] of container.entries()) {
        merged.set(id, value)
      }
      return
    }
    if (typeof container === 'object') {
      for (const [id, value] of Object.entries(container)) {
        merged.set(id, value)
      }
    }
  }
  addFrom(projectAssets)
  addFrom(resolvedAssets)
  return merged
}

function computeActiveCueIndex(cues, localT) {
  if (!Array.isArray(cues) || cues.length === 0) return -1
  let active = -1
  for (let i = 0; i < cues.length; i += 1) {
    const atSec = Number(cues[i]?.atSec)
    if (Number.isFinite(atSec) && atSec <= localT + 1e-6) {
      active = i
    }
  }
  return active
}

function computeMetricProgress(scene, localT) {
  const cues = Array.isArray(scene.localCuePoints) ? scene.localCuePoints : []
  const startAt = Number.isFinite(cues[0]?.atSec) ? cues[0].atSec : 0
  const lastCueAt = cues.length > 0 && Number.isFinite(cues[cues.length - 1]?.atSec)
    ? cues[cues.length - 1].atSec
    : scene.localDuration * 0.6
  const endAt = Math.max(startAt + 0.2, Math.min(scene.localDuration, lastCueAt + Math.min(1.0, scene.localDuration * 0.25)))
  return easeOutCubic((localT - startAt) / (endAt - startAt))
}

function computeSyncFlashOn(scene, localT, fps) {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 24
  const frameDuration = 1 / safeFps
  const markers = Array.isArray(scene.syncMarkersLocalSec) ? scene.syncMarkersLocalSec : []
  const eps = 1e-6
  for (let i = 0; i < markers.length; i += 1) {
    const marker = Number(markers[i])
    if (!Number.isFinite(marker)) continue
    if (localT >= marker - eps && localT < marker + frameDuration - eps) {
      return true
    }
  }
  return false
}

export function createCanvasStage(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new TypeError('createCanvasStage requires a valid HTMLCanvasElement or OffscreenCanvas')
  }

  let projectState = null
  let scenesById = new Map()
  let sceneStartSecById = new Map()
  let decodedAssets = new Map()
  let fontsLoaded = false
  let imagesDecoded = 0
  let renderCount = 0
  let ctx = null

  function resetContextDefaults(targetCtx) {
    targetCtx.setTransform(1, 0, 0, 1, 0, 0)
    targetCtx.globalAlpha = 1
    targetCtx.globalCompositeOperation = 'source-over'
    targetCtx.filter = 'none'
    targetCtx.shadowBlur = 0
    targetCtx.shadowColor = 'transparent'
    targetCtx.shadowOffsetX = 0
    targetCtx.shadowOffsetY = 0
    targetCtx.setLineDash([])
    targetCtx.lineDashOffset = 0
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'top'
  }

  async function init(project, resolvedAssets) {
    if (!project || !Array.isArray(project.scenes) || project.scenes.length === 0) {
      throw new TypeError('stage.init requires a project with a non-empty scenes array')
    }

    const width = Number.isFinite(project.width) && project.width > 0 ? Math.round(project.width) : 1080
    const height = Number.isFinite(project.height) && project.height > 0 ? Math.round(project.height) : 1440
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height

    ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas rendering context')
    }

    projectState = project
    scenesById = new Map()
    sceneStartSecById = new Map()
    let offsetSec = 0
    for (const scene of project.scenes) {
      scenesById.set(scene.id, scene)
      sceneStartSecById.set(scene.id, offsetSec)
      offsetSec += Number.isFinite(scene.localDuration) ? scene.localDuration : 0
    }

    // Await font readiness before resolving init() so Frame 0 matches later seeks.
    const fontSet = (typeof document !== 'undefined' && document.fonts)
      ? document.fonts
      : (typeof globalThis !== 'undefined' && globalThis.fonts ? globalThis.fonts : null)
    if (fontSet && fontSet.ready) {
      await fontSet.ready
      fontsLoaded = fontSet.status !== 'unloaded'
    } else {
      fontsLoaded = true
    }

    // Decode all image assets upfront.
    const nextAssets = new Map()
    const entries = collectAssetEntries(project.assets, resolvedAssets)
    let decodedCount = 0
    for (const [assetId, rawAsset] of entries.entries()) {
      const source = extractAssetSource(rawAsset)
      if (!source) continue
      const drawable = await decodeImageSource(source)
      nextAssets.set(assetId, drawable)
      decodedCount += 1
    }
    decodedAssets = nextAssets
    imagesDecoded = decodedCount

    return {
      fontsLoaded,
      imagesDecoded,
    }
  }

  function drawBackground(targetCtx, width, height) {
    targetCtx.fillStyle = COLORS.bg
    targetCtx.fillRect(0, 0, width, height)

    // Keep glows strictly away from the top-right sync-flash corner (x >= width - 40, y <= 40).
    const glowA = targetCtx.createRadialGradient(
      width * 0.16,
      height * 0.24,
      0,
      width * 0.16,
      height * 0.24,
      width * 0.62,
    )
    glowA.addColorStop(0, COLORS.bgGlowA)
    glowA.addColorStop(1, 'rgba(24, 22, 20, 0)')
    targetCtx.fillStyle = glowA
    targetCtx.fillRect(0, 0, width, height)

    const glowB = targetCtx.createRadialGradient(
      width * 0.28,
      height * 0.72,
      0,
      width * 0.28,
      height * 0.72,
      width * 0.56,
    )
    glowB.addColorStop(0, COLORS.bgGlowB)
    glowB.addColorStop(1, 'rgba(24, 22, 20, 0)')
    targetCtx.fillStyle = glowB
    targetCtx.fillRect(0, 0, width, height)

    // Faint warm editorial top rule left of progress ring & sync square.
    targetCtx.fillStyle = COLORS.border
    targetCtx.fillRect(72, 134, 748, 1)
  }

  function drawHeader(targetCtx, scene, totalScenes) {
    targetCtx.fillStyle = COLORS.accent
    targetCtx.fillRect(72, 82, 34, 5)

    targetCtx.font = `600 22px ${FONT_STACK_MONO}`
    targetCtx.fillStyle = COLORS.textSecondary
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'top'
    const sceneNumber = String((scene.index ?? 0) + 1).padStart(2, '0')
    const sceneTotal = String(totalScenes).padStart(2, '0')
    targetCtx.fillText(`PHASE 0  ·  SCENE ${sceneNumber} / ${sceneTotal}`, 122, 74)

    targetCtx.font = `500 20px ${FONT_STACK_MONO}`
    targetCtx.fillStyle = COLORS.textMuted
    targetCtx.fillText(scene.id, 72, 152)
  }

  function drawProgressArc(targetCtx, progressArcCfg, globalProgress) {
    const cx = Number.isFinite(progressArcCfg?.cx) ? progressArcCfg.cx : 920
    const cy = Number.isFinite(progressArcCfg?.cy) ? progressArcCfg.cy : 180
    const r = Number.isFinite(progressArcCfg?.r) ? progressArcCfg.r : 54
    const strokeWidth = Number.isFinite(progressArcCfg?.strokeWidth) ? progressArcCfg.strokeWidth : 10
    const startDeg = Number.isFinite(progressArcCfg?.startAngleDeg) ? progressArcCfg.startAngleDeg : -90
    const sweepDeg = Number.isFinite(progressArcCfg?.sweepDeg) ? progressArcCfg.sweepDeg : 360

    const startRad = (startDeg * Math.PI) / 180
    const fullEndRad = startRad + (sweepDeg * Math.PI) / 180
    const progressEndRad = startRad + (sweepDeg * clamp01(globalProgress) * Math.PI) / 180

    targetCtx.save()
    targetCtx.lineCap = 'round'
    targetCtx.lineWidth = strokeWidth

    targetCtx.beginPath()
    targetCtx.arc(cx, cy, r, startRad, fullEndRad)
    targetCtx.strokeStyle = COLORS.track
    targetCtx.stroke()

    if (globalProgress > 0.001) {
      targetCtx.beginPath()
      targetCtx.arc(cx, cy, r, startRad, progressEndRad)
      targetCtx.strokeStyle = COLORS.accent
      targetCtx.stroke()
    }

    targetCtx.font = `700 24px ${FONT_STACK_MONO}`
    targetCtx.fillStyle = COLORS.textPrimary
    targetCtx.textAlign = 'center'
    targetCtx.textBaseline = 'middle'
    targetCtx.fillText(`${Math.round(clamp01(globalProgress) * 100)}%`, cx, cy + 1)
    targetCtx.restore()
  }

  function drawHeadline(targetCtx, scene, localT) {
    const enter = easeOutCubic(localT / 0.45)
    const offsetY = Math.round((1 - enter) * 18)

    targetCtx.save()
    targetCtx.globalAlpha = 0.78 + 0.22 * enter
    targetCtx.font = `700 60px ${FONT_STACK_SANS}`
    targetCtx.fillStyle = COLORS.textPrimary
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'top'

    const lines = wrapChineseText(targetCtx, scene.headline || '', 936, 2)
    const lineHeight = 80
    const baseY = 264 + offsetY
    for (let i = 0; i < lines.length; i += 1) {
      targetCtx.fillText(lines[i], 72, baseY + i * lineHeight)
    }
    targetCtx.restore()
  }

  function drawMetricCard(targetCtx, project, scene, localT, activeCueIndex) {
    const x = 72
    const y = 458
    const w = 936
    const h = 152

    targetCtx.save()
    traceRoundedRect(targetCtx, x, y, w, h, 20)
    targetCtx.fillStyle = COLORS.surface
    targetCtx.fill()
    targetCtx.lineWidth = 1
    targetCtx.strokeStyle = COLORS.border
    targetCtx.stroke()

    const metric = project.metric || { label: '实测指标', from: 0, to: 285, unit: '%' }
    const fromVal = Number.isFinite(metric.from) ? metric.from : 0
    const toVal = Number.isFinite(metric.to) ? metric.to : 285
    const progress = computeMetricProgress(scene, localT)
    const currentValue = Math.round(fromVal + (toVal - fromVal) * progress)

    // Left: label + animated numeric counter
    targetCtx.font = `500 22px ${FONT_STACK_SANS}`
    targetCtx.fillStyle = COLORS.textSecondary
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'top'
    targetCtx.fillText(metric.label || '实测指标', x + 32, y + 26)

    targetCtx.font = `700 68px ${FONT_STACK_MONO}`
    targetCtx.fillStyle = COLORS.accent
    targetCtx.fillText(`${currentValue}${metric.unit || ''}`, x + 30, y + 60)

    // Right: localCuePoints status chips
    const cues = Array.isArray(scene.localCuePoints) ? scene.localCuePoints : []
    const chipStartX = x + 380
    const chipWidth = 166
    const chipGap = 14
    const chipY = y + 54
    const chipH = 56
    for (let i = 0; i < Math.min(3, cues.length); i += 1) {
      const cue = cues[i]
      const cx = chipStartX + i * (chipWidth + chipGap)
      const isActive = i === activeCueIndex
      const isPassed = i < activeCueIndex

      traceRoundedRect(targetCtx, cx, chipY, chipWidth, chipH, 12)
      targetCtx.fillStyle = isActive ? COLORS.accentSoft : COLORS.surfaceInset
      targetCtx.fill()
      targetCtx.lineWidth = isActive ? 1.5 : 1
      targetCtx.strokeStyle = isActive ? COLORS.accentBorder : (isPassed ? COLORS.borderStrong : COLORS.border)
      targetCtx.stroke()

      targetCtx.font = `600 18px ${FONT_STACK_SANS}`
      targetCtx.fillStyle = isActive ? COLORS.accent : (isPassed ? COLORS.textPrimary : COLORS.textMuted)
      targetCtx.textAlign = 'center'
      targetCtx.textBaseline = 'middle'
      targetCtx.fillText(cue.label || cue.id || '', cx + chipWidth / 2, chipY + chipH / 2 - 7)

      targetCtx.font = `500 14px ${FONT_STACK_MONO}`
      targetCtx.fillStyle = isActive ? COLORS.textPrimary : COLORS.textMuted
      targetCtx.fillText(`${Number(cue.atSec || 0).toFixed(1)}s`, cx + chipWidth / 2, chipY + chipH / 2 + 13)
    }

    targetCtx.restore()
  }

  function drawScreenshotKenBurns(targetCtx, scene, sceneProgress, localT) {
    const frameX = 72
    const frameY = 640
    const frameW = 936
    const frameH = 408
    const asset = decodedAssets.get(scene.assetId || 'screenshot')

    targetCtx.save()
    traceRoundedRect(targetCtx, frameX, frameY, frameW, frameH, 24)
    targetCtx.fillStyle = COLORS.surfaceInset
    targetCtx.fill()
    targetCtx.clip()

    if (asset) {
      const dims = getAssetDimensions(asset)
      if (dims.width > 0 && dims.height > 0) {
        const eased = easeInOutQuad(sceneProgress)
        const baseScale = Math.max(frameW / dims.width, frameH / dims.height)
        // Overscan by 6% so ±16px horizontal and ±9px vertical Ken Burns pan never expose frame edges.
        const kenBurnsScale = baseScale * (1.06 + 0.12 * eased)
        const drawW = dims.width * kenBurnsScale
        const drawH = dims.height * kenBurnsScale
        const maxPanX = Math.max(0, (drawW - frameW) / 2)
        const maxPanY = Math.max(0, (drawH - frameH) / 2)
        const panDir = (scene.index ?? 0) % 2 === 0 ? 1 : -1
        const rawPanX = panDir * (eased - 0.5) * 32
        const rawPanY = (0.5 - eased) * 18
        const panX = Math.max(-maxPanX, Math.min(maxPanX, rawPanX))
        const panY = Math.max(-maxPanY, Math.min(maxPanY, rawPanY))
        const drawX = frameX + (frameW - drawW) / 2 + panX
        const drawY = frameY + (frameH - drawH) / 2 + panY
        targetCtx.drawImage(asset, drawX, drawY, drawW, drawH)
      }
    }

    // Subtle bottom scrim inside screenshot frame for telemetry badge readability.
    const scrim = targetCtx.createLinearGradient(0, frameY + frameH - 84, 0, frameY + frameH)
    scrim.addColorStop(0, 'rgba(18, 17, 16, 0)')
    scrim.addColorStop(1, 'rgba(18, 17, 16, 0.78)')
    targetCtx.fillStyle = scrim
    targetCtx.fillRect(frameX, frameY + frameH - 84, frameW, 84)

    traceRoundedRect(targetCtx, frameX + 20, frameY + frameH - 52, 232, 34, 10)
    targetCtx.fillStyle = 'rgba(24, 22, 20, 0.85)'
    targetCtx.fill()
    targetCtx.font = `600 17px ${FONT_STACK_MONO}`
    targetCtx.fillStyle = COLORS.textSecondary
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'middle'
    targetCtx.fillText(`CANVAS 2D · t=${localT.toFixed(2)}s`, frameX + 34, frameY + frameH - 35)

    targetCtx.restore()

    // Crisp outer border after clip restore
    targetCtx.save()
    traceRoundedRect(targetCtx, frameX, frameY, frameW, frameH, 24)
    targetCtx.lineWidth = 1.5
    targetCtx.strokeStyle = COLORS.borderStrong
    targetCtx.stroke()
    targetCtx.restore()
  }

  function drawSubtitleCapsule(targetCtx, width, height, subtitle) {
    const text = String(subtitle || '').trim()
    if (!text) return

    const safeBottomY = Math.floor(height * 0.84) // 1209px on 1080×1440 (<= 1440 * 0.84)
    const maxCapsuleWidth = width - 144
    const padX = 34
    const padY = 18
    const lineHeight = 42

    targetCtx.save()
    targetCtx.font = `500 30px ${FONT_STACK_SANS}`
    const lines = wrapChineseText(targetCtx, text, maxCapsuleWidth - padX * 2, 2)
    let widest = 0
    for (const line of lines) {
      widest = Math.max(widest, targetCtx.measureText(line).width)
    }

    const capsuleW = Math.min(maxCapsuleWidth, Math.ceil(widest + padX * 2))
    const capsuleH = lines.length * lineHeight + padY * 2
    const capsuleX = Math.round((width - capsuleW) / 2)
    const capsuleY = safeBottomY - 12 - capsuleH

    traceRoundedRect(targetCtx, capsuleX, capsuleY, capsuleW, capsuleH, 20)
    targetCtx.fillStyle = COLORS.subtitleBg
    targetCtx.fill()
    targetCtx.lineWidth = 1
    targetCtx.strokeStyle = COLORS.subtitleBorder
    targetCtx.stroke()

    targetCtx.fillStyle = COLORS.textPrimary
    targetCtx.textAlign = 'center'
    targetCtx.textBaseline = 'middle'
    for (let i = 0; i < lines.length; i += 1) {
      const lineCenterY = capsuleY + padY + lineHeight * i + lineHeight / 2
      targetCtx.fillText(lines[i], capsuleX + capsuleW / 2, lineCenterY)
    }
    targetCtx.restore()
  }

  function drawSyncFlashSquare(targetCtx, width) {
    targetCtx.fillStyle = COLORS.syncWhite
    targetCtx.fillRect(width - 40, 0, 40, 40)
  }

  function renderSceneAt(sceneId, localT, opts = { showSubtitles: true }) {
    if (!projectState || !ctx) {
      throw new Error('stage.renderSceneAt called before stage.init()')
    }
    const scene = scenesById.get(sceneId)
    if (!scene) {
      throw new Error(`Unknown sceneId: "${sceneId}"`)
    }

    const width = canvas.width
    const height = canvas.height
    const rawT = Number.isFinite(localT) ? localT : 0
    const duration = Number.isFinite(scene.localDuration) && scene.localDuration > 0 ? scene.localDuration : 1
    const clampedT = Math.max(0, Math.min(duration, rawT))
    const sceneStartSec = sceneStartSecById.get(sceneId) || 0
    const totalDuration = Number.isFinite(projectState.durationSec) && projectState.durationSec > 0
      ? projectState.durationSec
      : projectState.scenes.reduce((sum, item) => sum + (Number(item.localDuration) || 0), 0)
    const sceneProgress = clamp01(clampedT / duration)
    const globalProgress = totalDuration > 0 ? clamp01((sceneStartSec + clampedT) / totalDuration) : 0
    const activeCueIndex = computeActiveCueIndex(scene.localCuePoints, clampedT)
    const syncFlashOn = computeSyncFlashOn(scene, clampedT, projectState.fps)
    const showSubtitles = opts?.showSubtitles !== false

    ctx.save()
    resetContextDefaults(ctx)

    drawBackground(ctx, width, height)
    drawHeader(ctx, scene, projectState.scenes.length)
    drawProgressArc(ctx, projectState.progressArc, globalProgress)
    drawHeadline(ctx, scene, clampedT)
    drawMetricCard(ctx, projectState, scene, clampedT, activeCueIndex)
    drawScreenshotKenBurns(ctx, scene, sceneProgress, clampedT)
    if (showSubtitles) {
      drawSubtitleCapsule(ctx, width, height, scene.subtitle)
    }
    if (syncFlashOn) {
      drawSyncFlashSquare(ctx, width)
    }

    ctx.restore()
    renderCount += 1

    return {
      sceneId: scene.id,
      localT: clampedT,
      activeCueIndex,
      syncFlashOn,
    }
  }

  function getMetrics() {
    const cspCount = (
      typeof window !== 'undefined' && Array.isArray(window.__phase0CspViolations)
        ? window.__phase0CspViolations.length
        : 0
    )
    return {
      engine: 'canvas',
      rendererVersion: RENDERER_VERSION,
      fontsLoaded,
      imagesDecoded,
      renderCount,
      cspViolations: cspCount,
    }
  }

  return {
    rendererVersion: RENDERER_VERSION,
    init,
    renderSceneAt,
    getMetrics,
  }
}
