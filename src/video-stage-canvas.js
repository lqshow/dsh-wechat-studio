// Phase 1A 纯 Canvas 2D 确定性生产舞台（零 node: / eval / 定时器 / Math.random，兼容浏览器与 OffscreenCanvas）。
import {
  DEFAULT_VIDEO_ASPECT_RATIO,
  DEFAULT_VIDEO_STYLE_PACK_ID,
  VIDEO_ASPECT_DIMENSIONS,
  getVideoDimensions,
  getVideoSafeZone,
  getVideoStylePack,
} from './video-style-packs.js'
import {
  easeOutBack,
  drawEmberStarfield,
  drawPlaqueOrbit,
  drawRibbonWave,
  drawMiniEq,
  drawArchivalStamp,
  drawHighlighterSweep,
  drawBlueprintDots,
  drawBrollSizzleBlock,
  drawCode2Video3DBlock,
  drawTerminalBrollBlock,
  drawDividerBeatBlock,
  safeShadow,
  clearShadow,
  safeLinearGrad,
  safeRadialGrad,
  safeSetLineDash,
  safeTranslate,
} from './video-stage-code2video.js'

export const VIDEO_STAGE_RENDERER_VERSION = 'canvas-1a-0.2'

const NO_LINE_START_PUNCT = new Set([
  '，', '。', '、', '；', '：', '！', '？', '）', '》', '】', '」', '』', '”', '’',
  '.', ',', ';', ':', '!', '?', ')', ']',
])

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min
  if (value < min) return min
  if (value > max) return max
  return value
}

function clamp01(value) {
  return clamp(value, 0, 1)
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
  const str = String(text ?? '')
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

function wrapText(ctx, text, maxWidth, maxLines = 3) {
  const tokens = tokenizeMixedText(text)
  const lines = []
  let current = ''
  const safeMaxWidth = Math.max(40, Number(maxWidth) || 200)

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
    if (current.length > 0 && ctx.measureText(candidate).width > safeMaxWidth) {
      if (token.length === 1 && NO_LINE_START_PUNCT.has(token)) {
        lines.push(candidate)
        current = ''
      } else if (token.length > 1 && ctx.measureText(token).width > safeMaxWidth) {
        for (const ch of token) {
          const next = current + ch
          if (current.length > 0 && ctx.measureText(next).width > safeMaxWidth) {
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
  while (tail.length > 0 && ctx.measureText(`${tail}…`).width > safeMaxWidth) {
    tail = tail.slice(0, -1)
  }
  clamped[maxLines - 1] = `${tail}…`
  return clamped
}

/**
 * 纯几何 Ken Burns 裁剪计算：通过过扫（overscan >= 1.06）与边界硬钳制，
 * 保证任意画幅、任意源图比例、任意局部进度下零露边：
 * `drawX <= frameX`, `drawX + drawW >= frameX + frameW`, `drawY <= frameY`, `drawY + drawH >= frameY + frameH`。
 */
export function computeKenBurnsCrop({
  imageWidth,
  imageHeight,
  frameX,
  frameY,
  frameW,
  frameH,
  progress = 0,
  panDirection = 1,
  overscan = 1.06,
  zoomSpan = 0.10,
  maxPanShiftX = 30,
  maxPanShiftY = 18,
}) {
  const safeImgW = Math.max(1, Number(imageWidth) || 1)
  const safeImgH = Math.max(1, Number(imageHeight) || 1)
  const safeFrameX = Number.isFinite(Number(frameX)) ? Number(frameX) : 0
  const safeFrameY = Number.isFinite(Number(frameY)) ? Number(frameY) : 0
  const safeFrameW = Math.max(1, Number(frameW) || 1)
  const safeFrameH = Math.max(1, Number(frameH) || 1)

  const eased = easeInOutQuad(progress)
  const safeOverscan = Math.max(1.0, Number(overscan) || 1.06)
  const safeZoomSpan = Math.max(0, Number(zoomSpan) || 0)

  const baseScale = Math.max(safeFrameW / safeImgW, safeFrameH / safeImgH)
  const scale = baseScale * (safeOverscan + safeZoomSpan * eased)
  let drawW = Math.max(safeFrameW, safeImgW * scale)
  let drawH = Math.max(safeFrameH, safeImgH * scale)

  const maxPanX = Math.max(0, (drawW - safeFrameW) / 2)
  const maxPanY = Math.max(0, (drawH - safeFrameH) / 2)
  const dir = panDirection < 0 ? -1 : 1
  const rawPanX = dir * (eased - 0.5) * (Number.isFinite(Number(maxPanShiftX)) ? Number(maxPanShiftX) : 30)
  const rawPanY = (0.5 - eased) * (Number.isFinite(Number(maxPanShiftY)) ? Number(maxPanShiftY) : 18)
  const panX = clamp(rawPanX, -maxPanX, maxPanX)
  const panY = clamp(rawPanY, -maxPanY, maxPanY)

  const minDrawX = safeFrameX + safeFrameW - drawW
  const maxDrawX = safeFrameX
  const drawX = clamp(safeFrameX + (safeFrameW - drawW) / 2 + panX, minDrawX, maxDrawX)

  const minDrawY = safeFrameY + safeFrameH - drawH
  const maxDrawY = safeFrameY
  const drawY = clamp(safeFrameY + (safeFrameH - drawH) / 2 + panY, minDrawY, maxDrawY)

  if (drawX + drawW < safeFrameX + safeFrameW) {
    drawW = safeFrameX + safeFrameW - drawX
  }
  if (drawY + drawH < safeFrameY + safeFrameH) {
    drawH = safeFrameY + safeFrameH - drawY
  }

  return {
    drawX,
    drawY,
    drawW,
    drawH,
    scale,
    panX,
    panY,
  }
}

function isDrawableAsset(value) {
  if (!value || typeof value !== 'object') return false
  if (typeof ImageBitmap === 'function' && value instanceof ImageBitmap) return true
  if (typeof OffscreenCanvas === 'function' && value instanceof OffscreenCanvas) return true
  if (typeof HTMLCanvasElement === 'function' && value instanceof HTMLCanvasElement) return true
  if (typeof HTMLImageElement === 'function' && value instanceof HTMLImageElement) {
    return value.complete && value.naturalWidth > 0
  }
  // 支持纯 Node 单元测试传入 duck-typed drawable（非 URL 描述包装对象）
  const isWrapper = (
    typeof value.url === 'string'
    || typeof value.src === 'string'
    || typeof value.dataUri === 'string'
    || typeof value.dataUrl === 'string'
    || Boolean(value.bitmap)
    || Boolean(value.image)
  )
  if (
    !isWrapper
    && Number.isFinite(value.naturalWidth) && value.naturalWidth > 0
    && Number.isFinite(value.naturalHeight) && value.naturalHeight > 0
    && (value.complete === undefined || value.complete === true)
  ) {
    return true
  }
  return false
}

function extractAssetSource(entry) {
  if (!entry) return null
  if (isDrawableAsset(entry)) return { drawable: entry }
  if (typeof entry === 'string' && entry.length > 0) return { url: entry }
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

function collectAssetEntries(workAssets, resolvedAssets) {
  const merged = new Map()
  const addFrom = (container) => {
    if (!container) return
    if (container instanceof Map) {
      for (const [id, value] of container.entries()) {
        merged.set(id, value)
      }
      return
    }
    if (typeof container === 'object' && !Array.isArray(container)) {
      for (const [id, value] of Object.entries(container)) {
        merged.set(id, value)
      }
    }
  }
  addFrom(workAssets)
  addFrom(resolvedAssets)
  return merged
}

function computeSceneDuration(scene) {
  if (Number.isFinite(Number(scene?.localDuration)) && Number(scene.localDuration) > 0) {
    return Number(scene.localDuration)
  }
  if (Number.isFinite(Number(scene?.visualDurationSec)) && Number(scene.visualDurationSec) > 0) {
    return Number(scene.visualDurationSec)
  }
  if (Array.isArray(scene?.lines) && scene.lines.length > 0) {
    const lastEnd = Number(scene.lines[scene.lines.length - 1]?.endLocalSec)
    if (Number.isFinite(lastEnd) && lastEnd > 0) {
      return lastEnd + (Number.isFinite(Number(scene.tailPadSec)) ? Number(scene.tailPadSec) : 0.35)
    }
  }
  return 3.0
}

/**
 * 根据镜头局部时间 `localT` 解析当前应展示的字幕行（含 `highlight` 关键词）。
 */
export function resolveActiveSubtitleLine(scene, localT) {
  const t = Number.isFinite(Number(localT)) ? Math.max(0, Number(localT)) : 0
  const eps = 1e-6

  if (Array.isArray(scene?.lines) && scene.lines.length > 0) {
    const validLines = scene.lines.filter(line => typeof line?.text === 'string' && line.text.trim().length > 0)
    if (validLines.length === 0) return null

    const hasTiming = validLines.some(line => (
      (Number.isFinite(Number(line.endLocalSec)) && Number(line.endLocalSec) > Number(line.startLocalSec || 0))
      || (Number.isFinite(Number(line.durationSec)) && Number(line.durationSec) > 0)
    ))

    if (hasTiming) {
      let cursor = 0
      for (let i = 0; i < validLines.length; i += 1) {
        const line = validLines[i]
        const rawStart = Number(line.startLocalSec)
        const rawEnd = Number(line.endLocalSec)
        const dur = Number.isFinite(Number(line.durationSec)) ? Math.max(0, Number(line.durationSec)) : 0
        const start = Number.isFinite(rawStart) && rawEnd > rawStart
          ? rawStart
          : cursor + (Number.isFinite(Number(line.pauseBeforeSec)) ? Math.max(0, Number(line.pauseBeforeSec)) : 0)
        const end = Number.isFinite(rawEnd) && rawEnd > start ? rawEnd : start + dur
        cursor = end

        const isLast = i === validLines.length - 1
        if (t >= start - eps && (isLast ? t <= end + eps : t < end - eps)) {
          return {
            id: line.id || null,
            text: line.text.trim(),
            highlight: typeof line.highlight === 'string' && line.highlight.trim() ? line.highlight.trim() : null,
          }
        }
      }
      return null
    }

    // 未执行 TTS 定时的草稿阶段：按字符数等比分配局部时间窗口，便于即时预览
    const totalDur = computeSceneDuration(scene)
    const totalChars = validLines.reduce((sum, l) => sum + Math.max(1, l.text.trim().length), 0)
    let cursor = 0
    for (let i = 0; i < validLines.length; i += 1) {
      const line = validLines[i]
      const span = totalDur * (Math.max(1, line.text.trim().length) / totalChars)
      const end = cursor + span
      const isLast = i === validLines.length - 1
      if (t >= cursor - eps && (isLast ? t <= totalDur + eps : t < end - eps)) {
        return {
          id: line.id || null,
          text: line.text.trim(),
          highlight: typeof line.highlight === 'string' && line.highlight.trim() ? line.highlight.trim() : null,
        }
      }
      cursor = end
    }
    return null
  }

  if (typeof scene?.subtitle === 'string' && scene.subtitle.trim()) {
    return {
      id: null,
      text: scene.subtitle.trim(),
      highlight: typeof scene.subtitleHighlight === 'string' && scene.subtitleHighlight.trim()
        ? scene.subtitleHighlight.trim()
        : null,
    }
  }

  return null
}

function splitWrappedLinesWithHighlight(wrappedLines, fullText, highlight) {
  const needle = typeof highlight === 'string' ? highlight.trim() : ''
  if (!needle) {
    return wrappedLines.map(line => [{ text: line, highlighted: false }])
  }

  // 直接单行命中时快速返回；若高亮词跨行折断，则回退到全文偏移映射逐行切分
  const full = String(fullText ?? '')
  const matchSpans = []
  let searchFrom = 0
  while (searchFrom < full.length) {
    const idx = full.indexOf(needle, searchFrom)
    if (idx < 0) break
    matchSpans.push([idx, idx + needle.length])
    searchFrom = idx + needle.length
  }
  if (matchSpans.length === 0) {
    return wrappedLines.map(line => [{ text: line, highlighted: false }])
  }

  let cursor = 0
  return wrappedLines.map((line) => {
    const hasEllipsis = line.endsWith('…') && !full.slice(cursor, cursor + line.length).endsWith('…')
    const core = hasEllipsis ? line.slice(0, -1) : line
    while (cursor < full.length && (full[cursor] === ' ' || full[cursor] === '\n')) {
      cursor += 1
    }
    const lineStart = cursor
    const lineEnd = lineStart + core.length
    cursor = lineEnd

    const segments = []
    let pos = lineStart
    for (const [mStart, mEnd] of matchSpans) {
      if (mEnd <= lineStart || mStart >= lineEnd) continue
      const hStart = Math.max(lineStart, mStart)
      const hEnd = Math.min(lineEnd, mEnd)
      if (hStart > pos) {
        segments.push({ text: core.slice(pos - lineStart, hStart - lineStart), highlighted: false })
      }
      if (hEnd > hStart) {
        segments.push({ text: core.slice(hStart - lineStart, hEnd - lineStart), highlighted: true })
      }
      pos = hEnd
    }
    if (pos < lineEnd) {
      segments.push({ text: core.slice(pos - lineStart), highlighted: false })
    }
    if (hasEllipsis) {
      segments.push({ text: '…', highlighted: false })
    }
    return segments.length > 0 ? segments : [{ text: line, highlighted: false }]
  })
}

function computeSyncMarkerOn(scene, localT, fps, showSyncMarker) {
  if (!showSyncMarker) return false
  if (!Array.isArray(scene?.syncMarkersLocalSec)) return true
  const safeFps = Number.isFinite(Number(fps)) && Number(fps) > 0 ? Number(fps) : 24
  const frameDuration = 1 / safeFps
  const eps = 1e-6
  for (const rawMarker of scene.syncMarkersLocalSec) {
    const marker = Number(rawMarker)
    if (!Number.isFinite(marker)) continue
    if (localT >= marker - eps && localT < marker + frameDuration - eps) {
      return true
    }
  }
  return false
}

function resolveAspectRatio(work) {
  const raw = typeof work?.aspectRatio === 'string' ? work.aspectRatio.trim() : ''
  if (raw && Object.hasOwn(VIDEO_ASPECT_DIMENSIONS, raw)) return raw
  return DEFAULT_VIDEO_ASPECT_RATIO
}

function resolveSceneSurface(pack, scene) {
  const explicit = typeof scene?.props?.surface === 'string' ? scene.props.surface.trim() : ''
  if (explicit && Object.hasOwn(pack.surfaces, explicit)) {
    return pack.surfaces[explicit]
  }
  const byTemplate = pack.defaultSurfaceByTemplate?.[scene?.templateId]
  if (byTemplate && Object.hasOwn(pack.surfaces, byTemplate)) {
    return pack.surfaces[byTemplate]
  }
  return pack.surfaces.paper
}

function resolveCompareFocusSec(scene, duration) {
  const explicit = Number(scene?.props?.focusCueSec)
  if (Number.isFinite(explicit) && explicit >= 0) return explicit
  if (Array.isArray(scene?.localCuePoints) && scene.localCuePoints.length > 0) {
    const secondCue = scene.localCuePoints.find(c => Number.isFinite(Number(c?.atSec)) && Number(c.atSec) > 0)
    if (secondCue) return Number(secondCue.atSec)
  }
  if (Array.isArray(scene?.lines) && scene.lines.length >= 2) {
    const secondLineStart = Number(scene.lines[1]?.startLocalSec)
    if (Number.isFinite(secondLineStart) && secondLineStart > 0) return secondLineStart
  }
  return duration * 0.45
}

function countDecimalPlaces(num) {
  if (!Number.isFinite(num)) return 0
  const str = String(num)
  if (str.includes('e') || str.includes('E')) {
    const fixed = num.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
    const dot = fixed.indexOf('.')
    return dot >= 0 ? fixed.length - dot - 1 : 0
  }
  const dot = str.indexOf('.')
  return dot >= 0 ? Math.min(6, str.length - dot - 1) : 0
}

function formatMetricDisplay(metricProp, accentLabelProp, localT, duration) {
  if (metricProp === null || metricProp === undefined || metricProp === '') return null
  if (typeof metricProp === 'string' || typeof metricProp === 'number') {
    const value = String(metricProp).trim()
    if (!value) return null
    return {
      value,
      label: typeof accentLabelProp === 'string' && accentLabelProp.trim() ? accentLabelProp.trim() : '核心数据样本',
    }
  }
  if (typeof metricProp === 'object') {
    const label = typeof metricProp.label === 'string' && metricProp.label.trim()
      ? metricProp.label.trim()
      : (typeof accentLabelProp === 'string' && accentLabelProp.trim() ? accentLabelProp.trim() : '核心数据样本')
    if (metricProp.value !== undefined && metricProp.value !== null && String(metricProp.value).trim()) {
      return {
        value: `${String(metricProp.value).trim()}${metricProp.unit || ''}`,
        label,
      }
    }
    const fromVal = Number(metricProp.from)
    const toVal = Number(metricProp.to)
    if (Number.isFinite(fromVal) && Number.isFinite(toVal)) {
      const animDur = Math.max(0.4, Math.min(1.2, duration * 0.55))
      const p = easeOutCubic(localT / animDur)
      const decimals = Math.min(6, Math.max(countDecimalPlaces(fromVal), countDecimalPlaces(toVal)))
      const raw = fromVal + (toVal - fromVal) * p
      const safeRaw = Math.abs(raw) < 1e-12 ? 0 : raw
      const current = decimals > 0 ? safeRaw.toFixed(decimals) : String(Math.round(safeRaw))
      return {
        value: `${current}${metricProp.unit || ''}`,
        label,
      }
    }
  }
  return null
}

function stringHashParity(str) {
  let hash = 0
  const text = String(str ?? '')
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0
  }
  return (hash & 1) === 0 ? 1 : -1
}

export function createVideoCanvasStage(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new TypeError('createVideoCanvasStage requires a valid HTMLCanvasElement or OffscreenCanvas')
  }

  let workState = null
  let aspectRatio = DEFAULT_VIDEO_ASPECT_RATIO
  let stylePack = getVideoStylePack(DEFAULT_VIDEO_STYLE_PACK_ID)
  let safeZone = getVideoSafeZone(DEFAULT_VIDEO_ASPECT_RATIO)
  let scenesById = new Map()
  let sceneOrderById = new Map()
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
    targetCtx.lineCap = 'butt'
    targetCtx.lineJoin = 'miter'
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'top'
  }

  function computeLayoutMetrics(width, height) {
    const unit = Math.min(width, height) / 1080
    const isLandscape = width > height
    const isTall = height / width >= 1.6
    const safeTop = Math.round(height * safeZone.top)
    const safeBottomY = Math.floor(height * (1 - safeZone.bottom))
    const safeLeft = Math.round(width * safeZone.left)
    const safeRight = Math.round(width * (1 - safeZone.right))
    const contentW = safeRight - safeLeft
    const subtitleReserve = Math.round((isLandscape ? 156 : 162) * unit)
    const contentBottom = safeBottomY - subtitleReserve
    const contentH = Math.max(120, contentBottom - safeTop)
    return {
      width,
      height,
      unit,
      isLandscape,
      isTall,
      safeTop,
      safeBottomY,
      safeLeft,
      safeRight,
      contentW,
      contentBottom,
      contentH,
    }
  }

  async function init(work, resolvedAssets) {
    if (!work || !Array.isArray(work.scenes) || work.scenes.length === 0) {
      throw new TypeError('stage.init requires a VideoWork with a non-empty scenes array')
    }

    aspectRatio = resolveAspectRatio(work)
    const dims = getVideoDimensions(aspectRatio)
    const width = Number.isFinite(Number(work.width)) && Number(work.width) > 0 ? Math.round(Number(work.width)) : dims.width
    const height = Number.isFinite(Number(work.height)) && Number(work.height) > 0 ? Math.round(Number(work.height)) : dims.height

    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height

    ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas rendering context')
    }

    stylePack = getVideoStylePack(work.stylePackId || DEFAULT_VIDEO_STYLE_PACK_ID)
    safeZone = getVideoSafeZone(aspectRatio)
    workState = work

    scenesById = new Map()
    sceneOrderById = new Map()
    work.scenes.forEach((scene, idx) => {
      scenesById.set(scene.id, scene)
      sceneOrderById.set(scene.id, idx)
    })

    const fontSet = (typeof document !== 'undefined' && document.fonts)
      ? document.fonts
      : (typeof globalThis !== 'undefined' && globalThis.fonts ? globalThis.fonts : null)
    if (fontSet && fontSet.ready) {
      await fontSet.ready
      fontsLoaded = fontSet.status !== 'unloaded'
    } else {
      fontsLoaded = true
    }

    const nextAssets = new Map()
    const entries = collectAssetEntries(work.assets, resolvedAssets)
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
      width,
      height,
      aspectRatio,
      stylePackId: stylePack.id,
      rendererVersion: VIDEO_STAGE_RENDERER_VERSION,
      fontsLoaded,
      imagesDecoded,
    }
  }

  function drawSurfaceBackground(targetCtx, layout, surface) {
    const { width, height, unit, safeLeft, safeTop, contentW } = layout
    // 基础实色铺底（同时保持测试对表面主色 Token 的确定性观测）
    targetCtx.fillStyle = surface.bg
    targetCtx.fillRect(0, 0, width, height)

    // lin-video-studio 温润径向光晕渐变（纸墨米纸 / 暗房炭黑，严格避开右上 40×40 同步测试块语义干扰）
    const isPaper = surface.id === 'paper'
    const radialStops = isPaper
      ? [
          [0, '#F3EFE6'],
          [0.62, '#E7DFD2'],
          [1, '#DDD3C3'],
        ]
      : [
          [0, '#23201C'],
          [0.65, '#141210'],
          [1, '#0A0A09'],
        ]
    const radial = safeRadialGrad(
      targetCtx,
      width * 0.5,
      height * (isPaper ? 0.40 : 0.38),
      Math.min(width, height) * 0.04,
      width * 0.5,
      height * 0.44,
      Math.max(width, height) * 0.68,
      radialStops,
      surface.bg,
    )
    targetCtx.fillStyle = radial
    targetCtx.fillRect(0, 0, width, height)

    // 克制的建筑蓝图微点阵
    drawBlueprintDots(targetCtx, width, height, surface.gridDot, Math.round(44 * unit))

    // 编辑部顶部细标尺线 + 左上三色莫兰迪微型印记
    const ruleY = safeTop - Math.round(18 * unit)
    if (ruleY > 44 * unit) {
      targetCtx.fillStyle = surface.border
      targetCtx.fillRect(safeLeft, ruleY, contentW, Math.max(1, Math.round(1.5 * unit)))
      const triad = stylePack.triad
      for (let i = 0; i < triad.length; i += 1) {
        targetCtx.fillStyle = triad[i]
        targetCtx.fillRect(safeLeft + i * Math.round(18 * unit), ruleY - Math.round(8 * unit), Math.round(12 * unit), Math.round(4 * unit))
      }
    }
  }

  function drawTopBadge(targetCtx, layout, surface, text, accentColor) {
    const { unit, safeLeft, safeTop } = layout
    const label = String(text || '').trim().toUpperCase()
    if (!label) return 0

    const fontSize = Math.round(22 * unit)
    const padX = Math.round(20 * unit)
    const pillH = Math.round(44 * unit)
    targetCtx.save()
    targetCtx.font = `700 ${fontSize}px ${stylePack.typography.sans}`
    const textW = targetCtx.measureText(label).width
    const pillW = Math.min(layout.contentW, Math.ceil(textW + padX * 2 + 16 * unit))

    traceRoundedRect(targetCtx, safeLeft, safeTop, pillW, pillH, Math.round(10 * unit))
    targetCtx.fillStyle = accentColor
    targetCtx.fill()

    targetCtx.fillStyle = '#F8F4EC'
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'middle'
    targetCtx.fillText(label, safeLeft + padX, safeTop + pillH / 2)
    targetCtx.restore()
    return pillH
  }

  function drawHookHeroBlock(targetCtx, scene, localT, duration, layout, surface) {
    const props = scene.props || {}
    const { unit, isLandscape, safeLeft, safeTop, contentW, contentBottom, width, height } = layout
    const enter = easeOutCubic(localT / stylePack.motion.enterSec)
    const offsetY = Math.round((1 - enter) * 22 * unit)
    const { terracotta, ochre, sage } = stylePack.palette

    // 暗面余烬星尘氛围（零 Math.random，严格确定性）
    if (surface.id === 'charcoal') {
      drawEmberStarfield(targetCtx, width, height, localT, 20261218)
    }

    // 盖章瞬间的克制微震动（0.28s..0.46s，幅度 <= 3px，绝不越界）
    const showStamp = props.showStamp !== false
    const stampText = String(props.stampText || '实测核验').trim()
    const stampDelay = 0.28
    const stampP = showStamp ? clamp01((localT - stampDelay) / 0.22) : 0
    const shakeWin = showStamp && localT >= stampDelay && localT <= stampDelay + 0.18
    const shakeDecay = shakeWin ? 1 - (localT - stampDelay) / 0.18 : 0
    const shakeX = shakeWin ? Math.sin(localT * 64) * 3 * unit * shakeDecay : 0
    const shakeY = shakeWin ? Math.cos(localT * 52) * 2 * unit * shakeDecay : 0

    // 多阶段呼吸与高亮推进（避免长镜静态凝固）
    const cuePhase = Array.isArray(scene.localCuePoints) && scene.localCuePoints.length > 0
      ? scene.localCuePoints.filter(c => Number(c?.atSec) <= localT).length
      : (localT > duration * 0.5 ? 1 : 0)
    const breatheBarW = Math.round((88 + Math.sin(localT * 2.4) * 14 + cuePhase * 12) * unit)

    const headlineText = String(scene.headline || props.headline || workState?.title || '').trim()
    const kicker = props.kicker || scene.role || '实测观察'

    targetCtx.save()
    if (shakeX !== 0 || shakeY !== 0) {
      safeTranslate(targetCtx, shakeX, shakeY)
    }

    const badgeH = drawTopBadge(targetCtx, layout, surface, kicker, terracotta)

    const metricInfo = formatMetricDisplay(
      props.metric !== undefined ? props.metric : props.accentFigure,
      props.accentLabel,
      localT,
      duration,
    )
    const subline = String(props.subline ?? props.subtitle ?? '').trim()

    if (isLandscape) {
      const leftW = metricInfo ? Math.round(contentW * 0.60) : Math.round(contentW * 0.86)
      const headlineY = safeTop + badgeH + Math.round(34 * unit) + offsetY

      targetCtx.save()
      targetCtx.globalAlpha = 0.8 + 0.2 * enter
      const titleFontSize = Math.round(72 * unit)
      targetCtx.font = `800 ${titleFontSize}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = surface.textPrimary
      const lines = wrapText(targetCtx, headlineText, leftW, 3)
      const lineH = Math.round(titleFontSize * 1.24)
      for (let i = 0; i < lines.length; i += 1) {
        targetCtx.fillText(lines[i], safeLeft, headlineY + i * lineH)
      }

      const afterTitleY = headlineY + lines.length * lineH + Math.round(24 * unit)
      targetCtx.fillStyle = ochre
      targetCtx.fillRect(safeLeft, afterTitleY, breatheBarW, Math.round(5 * unit))

      if (subline) {
        targetCtx.font = `500 ${Math.round(32 * unit)}px ${stylePack.typography.sans}`
        targetCtx.fillStyle = surface.textSecondary
        const subLines = wrapText(targetCtx, subline, leftW, 2)
        for (let i = 0; i < subLines.length; i += 1) {
          targetCtx.fillText(subLines[i], safeLeft, afterTitleY + Math.round(24 * unit) + i * Math.round(44 * unit))
        }
      }
      targetCtx.restore()

      let meta = { plaqueBounds: null, stampText: showStamp ? stampText : null }
      if (metricInfo) {
        const cardX = safeLeft + leftW + Math.round(40 * unit)
        const cardW = contentW - leftW - Math.round(40 * unit)
        const cardH = Math.min(Math.round(420 * unit), Math.max(0, contentBottom - safeTop - Math.round(24 * unit)))
        const cardY = safeTop + Math.round((contentBottom - safeTop - cardH) / 2)
        if (cardH >= Math.round(96 * unit)) {
          drawPlaqueOrbit(targetCtx, cardX + cardW / 2, cardY + cardH / 2, cardW * 0.54, cardH * 0.24, localT)
          const plaqueMeta = drawCeramicMetricPlaque(targetCtx, cardX, cardY, cardW, cardH, metricInfo, unit, surface, terracotta, ochre)
          if (showStamp && stampP > 0.01) {
            drawArchivalStamp(
              targetCtx,
              cardX + cardW - Math.round(68 * unit),
              cardY + Math.round(64 * unit),
              stampText,
              stampP,
              '#9E332B',
            )
          }
          meta = { ...plaqueMeta, stampText: showStamp ? stampText : null }
        }
      } else if (showStamp && stampP > 0.01) {
        drawArchivalStamp(
          targetCtx,
          safeLeft + contentW - Math.round(74 * unit),
          safeTop + Math.round(78 * unit),
          stampText,
          stampP,
          '#9E332B',
        )
      }
      targetCtx.restore()
      return meta
    }

    // 竖屏 / 方形布局：自上而下均衡填充，且严格钳制在 contentBottom 之上，绝不侵入字幕安全区
    const headlineY = safeTop + badgeH + Math.round(38 * unit) + offsetY
    const titleFontSize = Math.round((layout.isTall ? 74 : 68) * unit)
    targetCtx.save()
    targetCtx.globalAlpha = 0.8 + 0.2 * enter
    targetCtx.font = `800 ${titleFontSize}px ${stylePack.typography.sans}`
    targetCtx.fillStyle = surface.textPrimary
    const lines = wrapText(targetCtx, headlineText, contentW, 3)
    const lineH = Math.round(titleFontSize * 1.24)
    for (let i = 0; i < lines.length; i += 1) {
      targetCtx.fillText(lines[i], safeLeft, headlineY + i * lineH)
    }

    let cursorY = headlineY + lines.length * lineH + Math.round(28 * unit)
    targetCtx.fillStyle = ochre
    targetCtx.fillRect(safeLeft, cursorY, breatheBarW, Math.round(5 * unit))
    cursorY += Math.round(28 * unit)

    if (subline) {
      const subFontSize = Math.round(32 * unit)
      targetCtx.font = `500 ${subFontSize}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = surface.textSecondary
      const subLines = wrapText(targetCtx, subline, contentW, 2)
      const subLineH = Math.round(subFontSize * 1.42)
      for (let i = 0; i < subLines.length; i += 1) {
        targetCtx.fillText(subLines[i], safeLeft, cursorY + i * subLineH)
      }
      cursorY += subLines.length * subLineH + Math.round(24 * unit)
    }
    targetCtx.restore()

    const availableH = Math.max(0, contentBottom - cursorY - Math.round(12 * unit))
    if (availableH < Math.round(96 * unit)) {
      if (showStamp && stampP > 0.01) {
        drawArchivalStamp(
          targetCtx,
          safeLeft + contentW - Math.round(68 * unit),
          safeTop + Math.round(66 * unit),
          stampText,
          stampP,
          '#9E332B',
        )
      }
      targetCtx.restore()
      return { plaqueBounds: null, stampText: showStamp ? stampText : null }
    }

    const plaqueH = Math.min(Math.round(340 * unit), availableH)
    const plaqueY = cursorY + Math.round((availableH - plaqueH) / 2)

    if (metricInfo) {
      // 双倾斜发光轨道环衬托核心陶瓷铭牌
      drawPlaqueOrbit(
        targetCtx,
        safeLeft + contentW / 2,
        plaqueY + plaqueH / 2,
        contentW * 0.48,
        Math.min(plaqueH * 0.42, 110 * unit),
        localT,
      )
      const plaqueMeta = drawCeramicMetricPlaque(targetCtx, safeLeft, plaqueY, contentW, plaqueH, metricInfo, unit, surface, terracotta, ochre)
      if (showStamp && stampP > 0.01) {
        const stampR = Math.round(54 * unit)
        const stampCy = plaqueH < Math.round(170 * unit)
          ? safeTop + Math.round(64 * unit)
          : plaqueY + Math.max(stampR + 6, Math.round(plaqueH * 0.36))
        drawArchivalStamp(
          targetCtx,
          safeLeft + contentW - Math.round(76 * unit),
          stampCy,
          stampText,
          stampP,
          '#9E332B',
        )
      }
      targetCtx.restore()
      return { ...plaqueMeta, stampText: showStamp ? stampText : null }
    }

    // 无数字指标时以编辑部观点卡片填实视觉重心，且自适应紧凑高度
    const angleText = String(workState?.brief?.angle || workState?.title || scene.headline || '').trim()
    const padV = Math.round(Math.min(34 * unit, plaqueH * 0.2))
    const cardFontSize = Math.round(Math.min(34 * unit, Math.max(22 * unit, plaqueH * 0.22)))
    const cardLineH = Math.round(cardFontSize * 1.42)
    const maxBodyLines = Math.max(1, Math.min(3, Math.floor((plaqueH - padV * 2) / cardLineH)))

    targetCtx.save()
    traceRoundedRect(targetCtx, safeLeft, plaqueY, contentW, plaqueH, Math.round(24 * unit))
    targetCtx.fillStyle = surface.surface
    targetCtx.fill()
    targetCtx.lineWidth = Math.max(1.5, Math.round(2 * unit))
    targetCtx.strokeStyle = surface.borderStrong
    targetCtx.stroke()

    targetCtx.fillStyle = sage
    targetCtx.fillRect(safeLeft + Math.round(32 * unit), plaqueY + padV, Math.round(8 * unit), Math.max(12 * unit, plaqueH - padV * 2))

    targetCtx.font = `600 ${cardFontSize}px ${stylePack.typography.serif}`
    targetCtx.fillStyle = surface.textPrimary
    const bodyLines = wrapText(targetCtx, angleText, contentW - Math.round(100 * unit), maxBodyLines)
    const textBlockH = bodyLines.length * cardLineH
    const textStartY = plaqueY + Math.round((plaqueH - textBlockH) / 2)
    for (let i = 0; i < bodyLines.length; i += 1) {
      targetCtx.fillText(bodyLines[i], safeLeft + Math.round(64 * unit), textStartY + i * cardLineH)
    }
    targetCtx.restore()

    if (showStamp && stampP > 0.01) {
      drawArchivalStamp(
        targetCtx,
        safeLeft + contentW - Math.round(76 * unit),
        plaqueY + Math.round(64 * unit),
        stampText,
        stampP,
        '#9E332B',
      )
    }
    targetCtx.restore()
    return {
      plaqueBounds: { x: safeLeft, y: plaqueY, w: contentW, h: plaqueH, bottomY: plaqueY + plaqueH },
      stampText: showStamp ? stampText : null,
    }
  }

  function drawCeramicMetricPlaque(targetCtx, x, y, w, h, metricInfo, unit, surface, accentColor, secondaryColor) {
    targetCtx.save()
    traceRoundedRect(targetCtx, x, y, w, h, Math.round(24 * unit))
    targetCtx.fillStyle = surface.surface
    targetCtx.fill()
    targetCtx.lineWidth = Math.max(1.5, Math.round(2 * unit))
    targetCtx.strokeStyle = surface.borderStrong
    targetCtx.stroke()

    // 顶部陶土陶瓷色条（随高度自适应压缩，避免紧凑画幅溢出）
    const barY = y + Math.round(Math.min(24 * unit, Math.max(12 * unit, h * 0.11)))
    const barH = Math.round(Math.min(8 * unit, Math.max(4 * unit, h * 0.04)))
    traceRoundedRect(targetCtx, x + Math.round(28 * unit), barY, Math.round(72 * unit), barH, Math.round(barH / 2))
    targetCtx.fillStyle = accentColor
    targetCtx.fill()

    // 先测算底部说明文字所需高度，再反推核心数字可用高度，确保两者绝不碰撞
    const bottomPad = Math.round(Math.min(32 * unit, Math.max(12 * unit, h * 0.11)))
    const labelSize = Math.round(Math.min(28 * unit, Math.max(18 * unit, h * 0.14)))
    const labelLineH = Math.round(labelSize * 1.28)
    const maxLabelLines = h < Math.round(180 * unit) ? 1 : 2

    targetCtx.font = `600 ${labelSize}px ${stylePack.typography.sans}`
    const labelLines = wrapText(targetCtx, metricInfo.label, w - Math.round(64 * unit), maxLabelLines)
    const labelBlockH = labelLines.length * labelLineH
    const labelBaseY = y + h - bottomPad - labelBlockH

    const figureGap = Math.round(12 * unit)
    const figureY = barY + barH + Math.round(Math.min(24 * unit, Math.max(10 * unit, h * 0.08)))
    const availableFigureH = Math.max(Math.round(20 * unit), labelBaseY - figureGap - figureY)
    const figureSize = Math.floor(Math.min(112 * unit, h * 0.42, availableFigureH))

    // 核心数字
    targetCtx.font = `800 ${figureSize}px ${stylePack.typography.mono}`
    targetCtx.fillStyle = secondaryColor
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'top'
    targetCtx.fillText(metricInfo.value, x + Math.round(32 * unit), figureY)

    // 说明文字
    targetCtx.font = `600 ${labelSize}px ${stylePack.typography.sans}`
    targetCtx.fillStyle = surface.textSecondary
    for (let i = 0; i < labelLines.length; i += 1) {
      targetCtx.fillText(labelLines[i], x + Math.round(32 * unit), labelBaseY + i * labelLineH)
    }
    targetCtx.restore()

    return {
      plaqueBounds: { x, y, w, h, bottomY: y + h },
      figureBounds: { y: figureY, height: figureSize, bottomY: figureY + figureSize },
      labelBounds: { y: labelBaseY, height: labelBlockH, bottomY: labelBaseY + labelBlockH },
    }
  }

  function drawMediaFocusBlock(targetCtx, scene, localT, duration, layout, surface) {
    const props = scene.props || {}
    const { unit, isLandscape, safeLeft, safeTop, contentW, contentBottom } = layout
    const { terracotta, slateBlue } = stylePack.palette
    const progress = clamp01(duration > 0 ? localT / duration : 0)

    const refId = props.mediaRef || props.assetId || scene.assetId || (Array.isArray(props.assetIds) ? props.assetIds[0] : null)
    const drawable = refId ? decodedAssets.get(refId) : null
    const caption = String(props.caption ?? '').trim()
    const callout = String(props.callout ?? props.annotation ?? '').trim()

    let frameX
    let frameY
    let frameW
    let frameH

    if (isLandscape) {
      // 16:9 横屏：左侧 63% 实拍图主视窗，右侧 33% 标题 + 批注说明
      frameW = Math.round(contentW * 0.63)
      frameH = Math.max(Math.round(360 * unit), contentBottom - safeTop - Math.round(20 * unit))
      frameX = safeLeft
      frameY = safeTop + Math.round(8 * unit)

      const sideX = frameX + frameW + Math.round(36 * unit)
      const sideW = contentW - frameW - Math.round(36 * unit)

      targetCtx.save()
      const badgeW = Math.min(sideW, Math.round(168 * unit))
      traceRoundedRect(targetCtx, sideX, frameY, badgeW, Math.round(40 * unit), Math.round(10 * unit))
      targetCtx.fillStyle = slateBlue
      targetCtx.fill()
      targetCtx.font = `700 ${Math.round(20 * unit)}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = '#F8F4EC'
      targetCtx.textAlign = 'center'
      targetCtx.textBaseline = 'middle'
      targetCtx.fillText(scene.role ? scene.role.toUpperCase() : 'EVIDENCE', sideX + badgeW / 2, frameY + Math.round(20 * unit))

      targetCtx.textAlign = 'left'
      targetCtx.textBaseline = 'top'
      targetCtx.font = `800 ${Math.round(48 * unit)}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = surface.textPrimary
      const headLines = wrapText(targetCtx, scene.headline || '', sideW, 3)
      let sideY = frameY + Math.round(62 * unit)
      for (let i = 0; i < headLines.length; i += 1) {
        targetCtx.fillText(headLines[i], sideX, sideY + i * Math.round(62 * unit))
      }
      sideY += headLines.length * Math.round(62 * unit) + Math.round(24 * unit)

      if (callout) {
        drawHighlighterSweep(
          targetCtx,
          sideX,
          sideY,
          sideW,
          Math.round(58 * unit),
          clamp01((localT - 0.16) / 0.5),
          'rgba(212, 160, 106, 0.26)',
        )
        traceRoundedRect(targetCtx, sideX, sideY, sideW, Math.round(58 * unit), Math.round(12 * unit))
        targetCtx.fillStyle = terracotta
        targetCtx.fill()
        targetCtx.font = `700 ${Math.round(24 * unit)}px ${stylePack.typography.sans}`
        targetCtx.fillStyle = '#F8F4EC'
        targetCtx.textBaseline = 'middle'
        targetCtx.fillText(wrapText(targetCtx, callout, sideW - Math.round(32 * unit), 1)[0], sideX + Math.round(18 * unit), sideY + Math.round(29 * unit))
        sideY += Math.round(80 * unit)
      }

      if (caption) {
        targetCtx.textBaseline = 'top'
        targetCtx.font = `500 ${Math.round(26 * unit)}px ${stylePack.typography.sans}`
        targetCtx.fillStyle = surface.textSecondary
        const capLines = wrapText(targetCtx, caption, sideW, 4)
        for (let i = 0; i < capLines.length; i += 1) {
          targetCtx.fillText(capLines[i], sideX, sideY + i * Math.round(38 * unit))
        }
      }
      targetCtx.restore()
    } else {
      // 3:4 / 9:16 / 1:1：顶部紧凑标题 → 中央高占比暗房图框 → 底部标注条
      targetCtx.save()
      const headSize = Math.round((layout.isTall ? 54 : 50) * unit)
      targetCtx.font = `800 ${headSize}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = surface.textPrimary
      const headLines = wrapText(targetCtx, scene.headline || '', contentW, 2)
      const headLineH = Math.round(headSize * 1.24)
      for (let i = 0; i < headLines.length; i += 1) {
        targetCtx.fillText(headLines[i], safeLeft, safeTop + i * headLineH)
      }
      targetCtx.restore()

      const headerBottom = safeTop + headLines.length * headLineH + Math.round(22 * unit)
      const captionBarH = (caption || callout) ? Math.round(84 * unit) : 0
      const captionGap = captionBarH > 0 ? Math.round(20 * unit) : 0
      frameX = safeLeft
      frameY = headerBottom
      frameW = contentW
      frameH = Math.max(Math.round(240 * unit), contentBottom - frameY - captionBarH - captionGap)

      if (captionBarH > 0) {
        const barY = frameY + frameH + captionGap
        targetCtx.save()
        traceRoundedRect(targetCtx, safeLeft, barY, contentW, captionBarH, Math.round(16 * unit))
        targetCtx.fillStyle = surface.surface
        targetCtx.fill()
        targetCtx.lineWidth = Math.max(1, Math.round(1.5 * unit))
        targetCtx.strokeStyle = surface.border
        targetCtx.stroke()

        // 编辑部荧光笔横扫标注条（左→右）
        drawHighlighterSweep(
          targetCtx,
          safeLeft + Math.round(28 * unit),
          barY + Math.round(14 * unit),
          contentW - Math.round(52 * unit),
          captionBarH - Math.round(28 * unit),
          clamp01((localT - 0.16) / 0.52),
          'rgba(212, 160, 106, 0.20)',
        )

        targetCtx.fillStyle = terracotta
        targetCtx.fillRect(safeLeft + Math.round(18 * unit), barY + Math.round(18 * unit), Math.round(6 * unit), captionBarH - Math.round(36 * unit))

        let textStartX = safeLeft + Math.round(38 * unit)
        if (callout) {
          targetCtx.font = `700 ${Math.round(22 * unit)}px ${stylePack.typography.sans}`
          const calloutW = Math.min(Math.round(contentW * 0.36), Math.ceil(targetCtx.measureText(callout).width + 28 * unit))
          traceRoundedRect(targetCtx, textStartX, barY + Math.round(20 * unit), calloutW, Math.round(44 * unit), Math.round(10 * unit))
          targetCtx.fillStyle = terracotta
          targetCtx.fill()
          targetCtx.fillStyle = '#F8F4EC'
          targetCtx.textAlign = 'center'
          targetCtx.textBaseline = 'middle'
          targetCtx.fillText(callout, textStartX + calloutW / 2, barY + Math.round(42 * unit))
          textStartX += calloutW + Math.round(18 * unit)
        }

        if (caption) {
          targetCtx.textAlign = 'left'
          targetCtx.textBaseline = 'middle'
          targetCtx.font = `500 ${Math.round(24 * unit)}px ${stylePack.typography.sans}`
          targetCtx.fillStyle = surface.textSecondary
          const capLine = wrapText(targetCtx, caption, safeLeft + contentW - textStartX - Math.round(20 * unit), 1)[0]
          targetCtx.fillText(capLine, textStartX, barY + captionBarH / 2)
        }
        targetCtx.restore()
      }
    }

    // 绘制截图主视窗（.floating-viewport 柔影 + 严格裁剪 + 0..0.45s 入场拉远衔接 Ken Burns 零露边）
    const radius = Math.round(22 * unit)
    let kenBurnsCrop = null

    targetCtx.save()
    safeShadow(
      targetCtx,
      surface.id === 'paper' ? 'rgba(24, 20, 15, 0.16)' : 'rgba(0, 0, 0, 0.54)',
      Math.round(36 * unit),
      0,
      Math.round(18 * unit),
    )
    traceRoundedRect(targetCtx, frameX, frameY, frameW, frameH, radius)
    targetCtx.fillStyle = stylePack.surfaces.charcoal.surfaceMuted
    targetCtx.fill()
    clearShadow(targetCtx)
    targetCtx.clip()

    if (drawable) {
      const dims = getAssetDimensions(drawable)
      if (dims.width > 0 && dims.height > 0) {
        // 入场 0..0.45s 轻度 whip-zoom-out（+0.04 -> 0），同时保证终点 zoomSpan(0.10) 依然大于起点
        const whipBoost = 0.04 * (1 - easeOutCubic(localT / 0.45))
        kenBurnsCrop = computeKenBurnsCrop({
          imageWidth: dims.width,
          imageHeight: dims.height,
          frameX,
          frameY,
          frameW,
          frameH,
          progress,
          panDirection: stringHashParity(scene.id),
          overscan: stylePack.motion.kenBurnsOverscan + whipBoost,
          zoomSpan: stylePack.motion.kenBurnsZoomSpan,
          maxPanShiftX: stylePack.motion.kenBurnsPanX * unit,
          maxPanShiftY: stylePack.motion.kenBurnsPanY * unit,
        })
        targetCtx.drawImage(drawable, kenBurnsCrop.drawX, kenBurnsCrop.drawY, kenBurnsCrop.drawW, kenBurnsCrop.drawH)
      }
    } else {
      // 无截图时的暗房网格兜底卡片
      targetCtx.fillStyle = stylePack.surfaces.charcoal.bg
      targetCtx.fillRect(frameX, frameY, frameW, frameH)
      targetCtx.font = `600 ${Math.round(28 * unit)}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = stylePack.surfaces.charcoal.textSecondary
      targetCtx.textAlign = 'center'
      targetCtx.textBaseline = 'middle'
      targetCtx.fillText(caption || scene.headline || '证据视图', frameX + frameW / 2, frameY + frameH / 2)
    }

    // 顶部极细暗玻璃 .floating-viewport 顶条 + 实时 Mini EQ
    const chromeH = Math.round(36 * unit)
    targetCtx.save()
    targetCtx.fillStyle = 'rgba(18, 20, 24, 0.72)'
    targetCtx.fillRect(frameX, frameY, frameW, chromeH)
    const chromeDots = ['#E06C5A', '#D4A06A', '#7FA688']
    for (let i = 0; i < 3; i += 1) {
      targetCtx.fillStyle = chromeDots[i]
      targetCtx.beginPath()
      targetCtx.arc(frameX + Math.round((20 + i * 16) * unit), frameY + chromeH / 2, Math.round(4.5 * unit), 0, Math.PI * 2)
      targetCtx.fill()
    }
    const eqW = Math.round(86 * unit)
    const eqH = Math.round(16 * unit)
    drawMiniEq(targetCtx, frameX + frameW - eqW - Math.round(16 * unit), frameY + (chromeH - eqH) / 2, eqW, eqH, localT, duration, false)
    targetCtx.restore()

    // 视窗四角动效对焦标尺
    const retLen = Math.round(22 * unit)
    const retPad = Math.round(16 * unit)
    const retPulse = 0.55 + 0.35 * Math.sin(localT * 4.2)
    targetCtx.save()
    targetCtx.strokeStyle = `rgba(246, 162, 121, ${retPulse.toFixed(2)})`
    targetCtx.lineWidth = Math.max(1.5, Math.round(2.5 * unit))
    const rx0 = frameX + retPad
    const ry0 = frameY + chromeH + retPad
    const rx1 = frameX + frameW - retPad
    const ry1 = frameY + frameH - retPad
    targetCtx.beginPath()
    targetCtx.moveTo(rx0, ry0 + retLen); targetCtx.lineTo(rx0, ry0); targetCtx.lineTo(rx0 + retLen, ry0)
    targetCtx.moveTo(rx1 - retLen, ry0); targetCtx.lineTo(rx1, ry0); targetCtx.lineTo(rx1, ry0 + retLen)
    targetCtx.moveTo(rx0, ry1 - retLen); targetCtx.lineTo(rx0, ry1); targetCtx.lineTo(rx0 + retLen, ry1)
    targetCtx.moveTo(rx1 - retLen, ry1); targetCtx.lineTo(rx1, ry1); targetCtx.lineTo(rx1, ry1 - retLen)
    targetCtx.stroke()
    targetCtx.restore()

    // 可选红框标注 highlightBox（归一化 0..1 坐标）
    if (props.highlightBox && typeof props.highlightBox === 'object') {
      const box = props.highlightBox
      const bx = Number(box.x)
      const by = Number(box.y)
      const bw = Number(box.w)
      const bh = Number(box.h)
      if (Number.isFinite(bx) && Number.isFinite(by) && Number.isFinite(bw) && Number.isFinite(bh) && bw > 0 && bh > 0) {
        const normX = bx <= 1 ? frameX + frameW * clamp01(bx) : frameX + bx
        const normY = by <= 1 ? frameY + frameH * clamp01(by) : frameY + by
        const normW = bw <= 1 ? frameW * clamp01(bw) : bw
        const normH = bh <= 1 ? frameH * clamp01(bh) : bh
        const boxEnter = easeOutCubic(localT / 0.5)

        targetCtx.save()
        targetCtx.globalAlpha = 0.85 * boxEnter
        traceRoundedRect(targetCtx, normX, normY, normW, normH, Math.round(10 * unit))
        targetCtx.fillStyle = 'rgba(194, 109, 83, 0.16)'
        targetCtx.fill()
        targetCtx.lineWidth = Math.max(2, Math.round(3.5 * unit))
        targetCtx.strokeStyle = terracotta
        targetCtx.stroke()

        if (typeof box.label === 'string' && box.label.trim()) {
          targetCtx.font = `700 ${Math.round(20 * unit)}px ${stylePack.typography.sans}`
          const tagW = Math.ceil(targetCtx.measureText(box.label.trim()).width + 24 * unit)
          const tagH = Math.round(34 * unit)
          const tagY = Math.max(frameY + chromeH + Math.round(6 * unit), normY - tagH - Math.round(6 * unit))
          traceRoundedRect(targetCtx, normX, tagY, tagW, tagH, Math.round(8 * unit))
          targetCtx.fillStyle = terracotta
          targetCtx.fill()
          targetCtx.fillStyle = '#F8F4EC'
          targetCtx.textAlign = 'center'
          targetCtx.textBaseline = 'middle'
          targetCtx.fillText(box.label.trim(), normX + tagW / 2, tagY + tagH / 2)
        }
        targetCtx.restore()
      }
    }

    targetCtx.restore()

    // 暗房极细高光外框描边
    targetCtx.save()
    traceRoundedRect(targetCtx, frameX, frameY, frameW, frameH, radius)
    targetCtx.lineWidth = Math.max(1.2, Math.round(1.5 * unit))
    targetCtx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    targetCtx.stroke()
    targetCtx.restore()

    return {
      frameBounds: { x: frameX, y: frameY, w: frameW, h: frameH },
      kenBurnsCrop,
    }
  }

  function drawCompareCard(targetCtx, rect, { title, points, accentColor, isFocused, focusWeight, tagLabel, surface, unit }) {
    const { x, y, w, h } = rect
    targetCtx.save()
    targetCtx.globalAlpha = 0.72 + 0.28 * focusWeight

    traceRoundedRect(targetCtx, x, y, w, h, Math.round(22 * unit))
    targetCtx.fillStyle = surface.surface
    targetCtx.fill()
    targetCtx.lineWidth = isFocused ? Math.max(2.5, Math.round(3 * unit)) : Math.max(1, Math.round(1.5 * unit))
    targetCtx.strokeStyle = isFocused ? accentColor : surface.border
    targetCtx.stroke()

    // 顶部莫兰迪渐变强调色带
    traceRoundedRect(targetCtx, x + Math.round(24 * unit), y + Math.round(22 * unit), w - Math.round(48 * unit), Math.round(8 * unit), Math.round(4 * unit))
    targetCtx.fillStyle = safeLinearGrad(
      targetCtx,
      x + Math.round(24 * unit),
      y + Math.round(22 * unit),
      x + w - Math.round(24 * unit),
      y + Math.round(22 * unit),
      [
        [0, accentColor],
        [1, stylePack.palette.ochre],
      ],
      accentColor,
    )
    targetCtx.fill()

    // 状态标签
    const tagSize = Math.round(18 * unit)
    targetCtx.font = `700 ${tagSize}px ${stylePack.typography.mono}`
    targetCtx.fillStyle = isFocused ? accentColor : surface.textMuted
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'top'
    targetCtx.fillText(tagLabel, x + Math.round(26 * unit), y + Math.round(44 * unit))

    // 栏标题
    const titleSize = Math.round(36 * unit)
    targetCtx.font = `800 ${titleSize}px ${stylePack.typography.sans}`
    targetCtx.fillStyle = surface.textPrimary
    const titleLines = wrapText(targetCtx, title, w - Math.round(52 * unit), 2)
    let curY = y + Math.round(74 * unit)
    for (let i = 0; i < titleLines.length; i += 1) {
      targetCtx.fillText(titleLines[i], x + Math.round(26 * unit), curY + i * Math.round(titleSize * 1.26))
    }
    curY += titleLines.length * Math.round(titleSize * 1.26) + Math.round(18 * unit)

    // 分隔线
    targetCtx.fillStyle = surface.border
    targetCtx.fillRect(x + Math.round(26 * unit), curY, w - Math.round(52 * unit), Math.max(1, Math.round(1.5 * unit)))
    curY += Math.round(22 * unit)

    // 要点列表
    const safePoints = Array.isArray(points) ? points.filter(p => String(p ?? '').trim().length > 0) : []
    const itemFontSize = Math.round(26 * unit)
    const itemLineH = Math.round(itemFontSize * 1.38)
    targetCtx.font = `500 ${itemFontSize}px ${stylePack.typography.sans}`

    for (const point of safePoints.slice(0, 4)) {
      if (curY + itemLineH > y + h - Math.round(18 * unit)) break
      targetCtx.fillStyle = accentColor
      targetCtx.beginPath()
      targetCtx.arc(x + Math.round(34 * unit), curY + Math.round(itemFontSize * 0.56), Math.round(5 * unit), 0, Math.PI * 2)
      targetCtx.fill()

      targetCtx.fillStyle = surface.textSecondary
      const pLines = wrapText(targetCtx, String(point), w - Math.round(78 * unit), 2)
      for (let i = 0; i < pLines.length; i += 1) {
        if (curY + itemLineH > y + h - Math.round(16 * unit)) break
        targetCtx.fillText(pLines[i], x + Math.round(52 * unit), curY)
        curY += itemLineH
      }
      curY += Math.round(10 * unit)
    }

    targetCtx.restore()
  }

  function drawCompareSplitBlock(targetCtx, scene, localT, duration, layout, surface) {
    const props = scene.props || {}
    const { unit, isTall, safeLeft, safeTop, contentW, contentBottom } = layout
    const { terracotta, sage, ochre } = stylePack.palette

    const focusCueSec = resolveCompareFocusSec(scene, duration)
    const activeSide = localT >= focusCueSec - 1e-6 ? 'right' : 'left'
    const transitionProgress = easeOutCubic((localT - focusCueSec) / 0.3)
    const leftFocusWeight = activeSide === 'left' ? 1 : 1 - transitionProgress
    const rightFocusWeight = activeSide === 'right' ? transitionProgress : 0

    // 顶部标题
    targetCtx.save()
    const headSize = Math.round(52 * unit)
    targetCtx.font = `800 ${headSize}px ${stylePack.typography.sans}`
    targetCtx.fillStyle = surface.textPrimary
    const headLines = wrapText(targetCtx, scene.headline || '对比分析', contentW, 2)
    const headLineH = Math.round(headSize * 1.22)
    for (let i = 0; i < headLines.length; i += 1) {
      targetCtx.fillText(headLines[i], safeLeft, safeTop + i * headLineH)
    }
    targetCtx.restore()

    const verdict = String(props.verdict ?? '').trim()
    const verdictH = verdict ? Math.round(64 * unit) : 0
    const verdictGap = verdict ? Math.round(18 * unit) : 0
    const cardsTop = safeTop + headLines.length * headLineH + Math.round(28 * unit)
    const cardsAreaH = Math.max(Math.round(280 * unit), contentBottom - cardsTop - verdictH - verdictGap)

    const leftTitle = String(props.leftTitle || '改造前')
    const rightTitle = String(props.rightTitle || '改造后')
    const resolveSidePoints = (pointsProp, metricProp, detailProp) => {
      if (Array.isArray(pointsProp) && pointsProp.length > 0) return pointsProp
      return [metricProp, detailProp].filter(v => v !== null && v !== undefined && String(v).trim().length > 0)
    }
    const leftPoints = resolveSidePoints(props.leftPoints, props.leftMetric, props.leftDetail)
    const rightPoints = resolveSidePoints(props.rightPoints, props.rightMetric, props.rightDetail)

    const shouldSlashLeft = props.slashLeft !== false && activeSide === 'right'
    const slashProgress = shouldSlashLeft ? easeOutCubic((localT - focusCueSec) / 0.36) : 0
    let leftCardRect = null

    if (isTall) {
      // 9:16 竖屏：上下双卡布局，填满高画幅并保持大号中文可读性
      const gap = Math.round(24 * unit)
      const cardH = Math.floor((cardsAreaH - gap) / 2)
      leftCardRect = { x: safeLeft, y: cardsTop, w: contentW, h: cardH }
      drawCompareCard(
        targetCtx,
        leftCardRect,
        {
          title: leftTitle,
          points: leftPoints,
          accentColor: terracotta,
          isFocused: activeSide === 'left',
          focusWeight: leftFocusWeight,
          tagLabel: 'OPTION A · BEFORE',
          surface,
          unit,
        },
      )
      drawCompareCard(
        targetCtx,
        { x: safeLeft, y: cardsTop + cardH + gap, w: contentW, h: cardH },
        {
          title: rightTitle,
          points: rightPoints,
          accentColor: sage,
          isFocused: activeSide === 'right',
          focusWeight: rightFocusWeight,
          tagLabel: 'OPTION B · AFTER',
          surface,
          unit,
        },
      )
    } else {
      // 3:4 / 1:1 / 16:9：左右并排双栏 + 中央 VS 徽章
      const gap = Math.round(28 * unit)
      const cardW = Math.floor((contentW - gap) / 2)
      leftCardRect = { x: safeLeft, y: cardsTop, w: cardW, h: cardsAreaH }
      drawCompareCard(
        targetCtx,
        leftCardRect,
        {
          title: leftTitle,
          points: leftPoints,
          accentColor: terracotta,
          isFocused: activeSide === 'left',
          focusWeight: leftFocusWeight,
          tagLabel: 'BEFORE',
          surface,
          unit,
        },
      )
      drawCompareCard(
        targetCtx,
        { x: safeLeft + cardW + gap, y: cardsTop, w: cardW, h: cardsAreaH },
        {
          title: rightTitle,
          points: rightPoints,
          accentColor: sage,
          isFocused: activeSide === 'right',
          focusWeight: rightFocusWeight,
          tagLabel: 'AFTER',
          surface,
          unit,
        },
      )

      // 中央 VS 徽章
      const vsR = Math.round(24 * unit)
      const vsX = safeLeft + cardW + gap / 2
      const vsY = cardsTop + Math.round(62 * unit)
      targetCtx.save()
      targetCtx.beginPath()
      targetCtx.arc(vsX, vsY, vsR, 0, Math.PI * 2)
      targetCtx.fillStyle = surface.bg
      targetCtx.fill()
      targetCtx.lineWidth = Math.max(1.5, Math.round(2 * unit))
      targetCtx.strokeStyle = ochre
      targetCtx.stroke()
      targetCtx.font = `800 ${Math.round(18 * unit)}px ${stylePack.typography.mono}`
      targetCtx.fillStyle = ochre
      targetCtx.textAlign = 'center'
      targetCtx.textBaseline = 'middle'
      targetCtx.fillText('VS', vsX, vsY + 1)
      targetCtx.restore()
    }

    // 焦点切到右侧新方案后，在旧方案卡上划出动画猩红斜杠
    if (leftCardRect && slashProgress > 0.02) {
      const pad = Math.round(26 * unit)
      const sx0 = leftCardRect.x + pad
      const sy0 = leftCardRect.y + pad
      const sx1 = leftCardRect.x + leftCardRect.w - pad
      const sy1 = leftCardRect.y + leftCardRect.h - pad
      const curX = sx0 + (sx1 - sx0) * slashProgress
      const curY = sy0 + (sy1 - sy0) * slashProgress
      targetCtx.save()
      targetCtx.strokeStyle = 'rgba(158, 51, 43, 0.82)'
      targetCtx.lineWidth = Math.max(4, Math.round(6 * unit))
      targetCtx.lineCap = 'round'
      targetCtx.beginPath()
      targetCtx.moveTo(sx0, sy0)
      targetCtx.lineTo(curX, curY)
      targetCtx.stroke()
      targetCtx.restore()
    }

    if (verdict) {
      const vy = cardsTop + cardsAreaH + verdictGap
      const pop = activeSide === 'right' ? easeOutBack(clamp01((localT - focusCueSec) / 0.35)) : 1
      const scaleLift = activeSide === 'right' ? Math.round((1 - pop) * 10 * unit) : 0
      targetCtx.save()
      targetCtx.globalAlpha = activeSide === 'right' ? 0.85 + 0.15 * clamp01(pop) : 0.78
      traceRoundedRect(targetCtx, safeLeft, vy + scaleLift, contentW, verdictH, Math.round(14 * unit))
      targetCtx.fillStyle = surface.surface
      targetCtx.fill()
      targetCtx.lineWidth = activeSide === 'right' ? Math.max(2, Math.round(2.5 * unit)) : Math.max(1, Math.round(1.5 * unit))
      targetCtx.strokeStyle = ochre
      targetCtx.stroke()
      targetCtx.font = `700 ${Math.round(24 * unit)}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = ochre
      targetCtx.textAlign = 'center'
      targetCtx.textBaseline = 'middle'
      targetCtx.fillText(wrapText(targetCtx, verdict, contentW - Math.round(48 * unit), 1)[0], safeLeft + contentW / 2, vy + scaleLift + verdictH / 2)
      targetCtx.restore()
    }

    return {
      activeSide,
      focusCueSec,
      slashedLeft: slashProgress > 0.02,
    }
  }

  function drawQuoteOutroBlock(targetCtx, scene, localT, duration, layout, surface) {
    const props = scene.props || {}
    const { unit, isLandscape, safeLeft, safeTop, contentW, contentBottom, width, height } = layout
    const { terracotta, ochre } = stylePack.palette
    const enter = easeOutCubic(localT / stylePack.motion.enterSec)

    // 暗面余烬星尘或米纸双线档案外框
    if (surface.id === 'charcoal') {
      drawEmberStarfield(targetCtx, width, height, localT, 20261230)
    }

    const quote = String(props.quote || scene.headline || '').trim()
    const authorNote = String(props.authorNote || workState?.title || '').trim()
    const discussionPrompt = String(props.discussionPrompt || props.cta || workState?.brief?.cta || '评论区聊聊你的看法').trim()
    const bannedBaitPattern = /(点赞|收藏|关注|一键三连)/
    const sanitizeBadges = (list) => list
      .map(b => String(b ?? '').trim())
      .filter(b => b.length > 0 && !bannedBaitPattern.test(b))
    const filteredCustomBadges = Array.isArray(props.badges) ? sanitizeBadges(props.badges).slice(0, 3) : []
    const rawBadges = filteredCustomBadges.length > 0
      ? filteredCustomBadges
      : ['实测结论', '方法复盘', '欢迎讨论']

    // 三色莫兰迪主题标签高度预留 + 纯讨论引导条高度预留（严禁点赞/收藏/关注诱导按钮）
    const badgesH = Math.round(52 * unit)
    const ctaH = Math.round(72 * unit)
    const sectionGap = Math.round(22 * unit)
    const quoteCardH = Math.max(
      Math.round(260 * unit),
      contentBottom - safeTop - badgesH - ctaH - sectionGap * 2,
    )

    // 1. 核心金句主卡
    targetCtx.save()
    safeShadow(
      targetCtx,
      surface.id === 'paper' ? 'rgba(24, 20, 15, 0.11)' : 'rgba(0, 0, 0, 0.45)',
      Math.round(28 * unit),
      0,
      Math.round(14 * unit),
    )
    traceRoundedRect(targetCtx, safeLeft, safeTop, contentW, quoteCardH, Math.round(26 * unit))
    targetCtx.fillStyle = surface.surface
    targetCtx.fill()
    clearShadow(targetCtx)
    targetCtx.lineWidth = Math.max(1.5, Math.round(2 * unit))
    targetCtx.strokeStyle = surface.borderStrong
    targetCtx.stroke()

    // 温润米纸双线档案细内框
    if (surface.id === 'paper') {
      targetCtx.save()
      safeSetLineDash(targetCtx, [6, 6])
      traceRoundedRect(
        targetCtx,
        safeLeft + Math.round(12 * unit),
        safeTop + Math.round(12 * unit),
        contentW - Math.round(24 * unit),
        quoteCardH - Math.round(24 * unit),
        Math.round(18 * unit),
      )
      targetCtx.lineWidth = 1
      targetCtx.strokeStyle = surface.border
      targetCtx.stroke()
      safeSetLineDash(targetCtx, [])
      targetCtx.restore()
    }

    // 顶部大引号装饰
    targetCtx.font = `800 ${Math.round(120 * unit)}px ${stylePack.typography.serif}`
    targetCtx.fillStyle = terracotta
    targetCtx.globalAlpha = 0.28 + 0.12 * enter
    targetCtx.fillText('“', safeLeft + Math.round(32 * unit), safeTop + Math.round(16 * unit))

    // 金句正文（编辑部衬线大字）
    targetCtx.globalAlpha = 0.8 + 0.2 * enter
    const quoteFontSize = Math.round((isLandscape ? 52 : 48) * unit)
    targetCtx.font = `700 ${quoteFontSize}px ${stylePack.typography.serif}`
    targetCtx.fillStyle = surface.textPrimary
    const quoteLines = wrapText(targetCtx, quote, contentW - Math.round(96 * unit), isLandscape ? 3 : 4)
    const quoteLineH = Math.round(quoteFontSize * 1.42)
    const totalQuoteTextH = quoteLines.length * quoteLineH
    const ribbonSpace = Math.round(52 * unit)
    const quoteStartY = safeTop + Math.round((quoteCardH - totalQuoteTextH - Math.round(64 * unit) - ribbonSpace) / 2) + Math.round(10 * unit)
    for (let i = 0; i < quoteLines.length; i += 1) {
      targetCtx.fillText(quoteLines[i], safeLeft + Math.round(48 * unit), quoteStartY + i * quoteLineH)
    }

    // 三曲线莫兰迪动态丝带波
    const noteY = safeTop + quoteCardH - Math.round(62 * unit)
    const ribbonY = noteY - Math.round(64 * unit)
    if (ribbonY > quoteStartY + totalQuoteTextH) {
      drawRibbonWave(
        targetCtx,
        safeLeft + Math.round(44 * unit),
        ribbonY,
        contentW - Math.round(88 * unit),
        Math.round(40 * unit),
        localT,
      )
    }

    // 底部分隔与作者注记
    targetCtx.fillStyle = ochre
    targetCtx.fillRect(safeLeft + Math.round(48 * unit), noteY - Math.round(16 * unit), Math.round(56 * unit), Math.round(4 * unit))
    if (authorNote) {
      targetCtx.font = `600 ${Math.round(24 * unit)}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = surface.textSecondary
      targetCtx.fillText(
        wrapText(targetCtx, authorNote, contentW - Math.round(96 * unit), 1)[0],
        safeLeft + Math.round(48 * unit),
        noteY,
      )
    }
    targetCtx.restore()

    // 2. 纯讨论引导条（零点赞/收藏/关注按钮）
    const ctaY = safeTop + quoteCardH + sectionGap
    targetCtx.save()
    traceRoundedRect(targetCtx, safeLeft, ctaY, contentW, ctaH, Math.round(16 * unit))
    targetCtx.fillStyle = stylePack.surfaces.charcoal.bg
    targetCtx.fill()

    targetCtx.fillStyle = terracotta
    targetCtx.beginPath()
    targetCtx.arc(safeLeft + Math.round(36 * unit), ctaY + ctaH / 2, Math.round(8 * unit), 0, Math.PI * 2)
    targetCtx.fill()

    targetCtx.font = `700 ${Math.round(28 * unit)}px ${stylePack.typography.sans}`
    targetCtx.fillStyle = '#F8F4EC'
    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'middle'
    targetCtx.fillText(
      wrapText(targetCtx, discussionPrompt, contentW - Math.round(96 * unit), 1)[0],
      safeLeft + Math.round(60 * unit),
      ctaY + ctaH / 2,
    )
    targetCtx.restore()

    // 3. 三色莫兰迪 Triad 主题标签
    const badgesY = ctaY + ctaH + sectionGap
    const badgeGap = Math.round(16 * unit)
    const count = rawBadges.length
    const badgeW = Math.floor((contentW - badgeGap * (count - 1)) / count)
    const triad = stylePack.triad

    for (let i = 0; i < count; i += 1) {
      const bx = safeLeft + i * (badgeW + badgeGap)
      const badgeEnter = easeOutCubic((localT - i * 0.12) / 0.35)
      const color = triad[i % triad.length]

      targetCtx.save()
      targetCtx.globalAlpha = 0.7 + 0.3 * badgeEnter
      traceRoundedRect(targetCtx, bx, badgesY, badgeW, badgesH, Math.round(14 * unit))
      targetCtx.fillStyle = color
      targetCtx.fill()

      targetCtx.font = `700 ${Math.round(24 * unit)}px ${stylePack.typography.sans}`
      targetCtx.fillStyle = '#F8F4EC'
      targetCtx.textAlign = 'center'
      targetCtx.textBaseline = 'middle'
      targetCtx.fillText(
        wrapText(targetCtx, rawBadges[i], badgeW - Math.round(24 * unit), 1)[0],
        bx + badgeW / 2,
        badgesY + badgesH / 2,
      )
      targetCtx.restore()
    }

    return {
      badgesCount: count,
    }
  }

  function drawSubtitleCapsule(targetCtx, layout, subtitleLine) {
    if (!subtitleLine || !subtitleLine.text) return null
    const rawText = String(subtitleLine.text).trim()
    const cleanText = rawText.replace(/[，。：、！？]+$/, '') || rawText
    const cleanHighlight = typeof subtitleLine.highlight === 'string'
      ? subtitleLine.highlight.trim().replace(/[，。：、！？]+$/, '')
      : ''
    const { width, unit, safeBottomY, isLandscape } = layout
    const subTokens = stylePack.subtitle

    const fontSize = Math.round((isLandscape ? 32 : 34) * unit)
    const lineHeight = Math.round(fontSize * 1.38)
    const padX = Math.round(32 * unit)
    const padY = Math.round(16 * unit)
    const sideMargin = Math.round(56 * unit)
    const maxCapsuleW = width - sideMargin * 2

    targetCtx.save()
    const normalFont = `600 ${fontSize}px ${stylePack.typography.sans}`
    const highlightFont = `800 ${fontSize}px ${stylePack.typography.sans}`
    targetCtx.font = cleanHighlight ? highlightFont : normalFont

    const wrapLimitW = maxCapsuleW - padX * 2 - (cleanHighlight ? Math.round(12 * unit) : 0)
    const lines = wrapText(targetCtx, cleanText, wrapLimitW, 2)
    const lineSegments = splitWrappedLinesWithHighlight(lines, cleanText, cleanHighlight)
    const lineWidths = lineSegments.map(segments => {
      let total = 0
      for (const seg of segments) {
        targetCtx.font = seg.highlighted ? highlightFont : normalFont
        total += targetCtx.measureText(seg.text).width
      }
      return total
    })

    const widest = lineWidths.reduce((m, w) => Math.max(m, w), 0)
    const capsuleW = Math.min(maxCapsuleW, Math.ceil(widest + padX * 2))
    const capsuleH = lines.length * lineHeight + padY * 2
    const capsuleX = Math.round((width - capsuleW) / 2)
    const marginAboveSafe = Math.max(8, Math.round(subTokens.marginAboveSafeBottom * unit))
    const capsuleY = safeBottomY - marginAboveSafe - capsuleH

    traceRoundedRect(targetCtx, capsuleX, capsuleY, capsuleW, capsuleH, Math.round(subTokens.radius * unit))
    targetCtx.fillStyle = subTokens.bg
    targetCtx.fill()
    targetCtx.lineWidth = Math.max(1, Math.round(1.5 * unit))
    targetCtx.strokeStyle = subTokens.border
    targetCtx.stroke()

    targetCtx.textAlign = 'left'
    targetCtx.textBaseline = 'middle'

    for (let i = 0; i < lineSegments.length; i += 1) {
      const segments = lineSegments[i]
      const lineCenterY = capsuleY + padY + i * lineHeight + lineHeight / 2
      let cursorX = capsuleX + (capsuleW - lineWidths[i]) / 2

      for (const seg of segments) {
        targetCtx.font = seg.highlighted ? highlightFont : normalFont
        const segW = targetCtx.measureText(seg.text).width

        if (seg.highlighted && segW > 0) {
          traceRoundedRect(
            targetCtx,
            cursorX - Math.round(4 * unit),
            lineCenterY - fontSize * 0.62,
            segW + Math.round(8 * unit),
            fontSize * 1.24,
            Math.round(8 * unit),
          )
          targetCtx.fillStyle = subTokens.highlightBg
          targetCtx.fill()
        }

        targetCtx.fillStyle = seg.highlighted ? subTokens.highlight : subTokens.text
        targetCtx.fillText(seg.text, cursorX, lineCenterY)
        cursorX += segW
      }
    }

    targetCtx.restore()

    return {
      x: capsuleX,
      y: capsuleY,
      width: capsuleW,
      height: capsuleH,
      bottomY: capsuleY + capsuleH,
      safeBottomY,
    }
  }

  function drawSyncMarkerSquare(targetCtx, width) {
    targetCtx.fillStyle = stylePack.syncMarkerColor
    targetCtx.fillRect(width - 40, 0, 40, 40)
  }

  function renderSceneAt(sceneId, localT, opts = {}) {
    if (!workState || !ctx) {
      throw new Error('stage.renderSceneAt called before stage.init()')
    }
    const scene = scenesById.get(sceneId)
    if (!scene) {
      throw new Error(`Unknown sceneId: "${sceneId}"`)
    }

    const width = canvas.width
    const height = canvas.height
    const duration = computeSceneDuration(scene)
    const rawT = Number.isFinite(Number(localT)) ? Number(localT) : 0
    const clampedT = clamp(rawT, 0, duration)
    const showSubtitles = opts?.showSubtitles !== false
    const showSyncMarker = opts?.showSyncMarker === true
    const subtitlesOnly = opts?.subtitlesOnly === true
    const layout = computeLayoutMetrics(width, height)
    const activeSubtitle = showSubtitles || subtitlesOnly
      ? resolveActiveSubtitleLine(scene, clampedT)
      : null

    ctx.save()
    resetContextDefaults(ctx)

    if (subtitlesOnly) {
      ctx.clearRect(0, 0, width, height)
      const subtitleBounds = activeSubtitle
        ? drawSubtitleCapsule(ctx, layout, activeSubtitle)
        : null
      ctx.restore()
      renderCount += 1
      return {
        sceneId: scene.id,
        templateId: scene.templateId,
        localT: clampedT,
        subtitlesOnly: true,
        activeSubtitle,
        subtitleBounds,
        syncMarkerOn: false,
      }
    }

    const surface = resolveSceneSurface(stylePack, scene)
    const isSizzle = scene.templateId === 'broll-sizzle'
    if (!isSizzle) {
      drawSurfaceBackground(ctx, layout, surface)
    }

    let blockMeta = {}
    switch (scene.templateId) {
      case 'hook-hero':
        blockMeta = drawHookHeroBlock(ctx, scene, clampedT, duration, layout, surface)
        break
      case 'media-focus':
        blockMeta = drawMediaFocusBlock(ctx, scene, clampedT, duration, layout, surface)
        break
      case 'compare-split':
        blockMeta = drawCompareSplitBlock(ctx, scene, clampedT, duration, layout, surface)
        break
      case 'quote-outro':
        blockMeta = drawQuoteOutroBlock(ctx, scene, clampedT, duration, layout, surface)
        break
      case 'broll-sizzle':
        blockMeta = drawBrollSizzleBlock(ctx, scene, clampedT, duration, layout, surface, stylePack)
        break
      case 'code2video-3d':
        blockMeta = drawCode2Video3DBlock(ctx, scene, clampedT, duration, layout, surface, stylePack)
        break
      case 'terminal-broll':
        blockMeta = drawTerminalBrollBlock(ctx, scene, clampedT, duration, layout, surface, stylePack)
        break
      case 'divider-beat':
        blockMeta = drawDividerBeatBlock(ctx, scene, clampedT, duration, layout, surface, stylePack)
        break
      default:
        blockMeta = drawHookHeroBlock(ctx, scene, clampedT, duration, layout, surface)
        break
    }

    const effectiveShowSubtitles = showSubtitles && !isSizzle
    const subtitleBounds = effectiveShowSubtitles && activeSubtitle
      ? drawSubtitleCapsule(ctx, layout, activeSubtitle)
      : null

    const syncMarkerOn = computeSyncMarkerOn(scene, clampedT, workState.fps, showSyncMarker)
    if (syncMarkerOn) {
      drawSyncMarkerSquare(ctx, width)
    }

    ctx.restore()
    renderCount += 1

    return {
      sceneId: scene.id,
      sceneIndex: sceneOrderById.get(scene.id) ?? 0,
      templateId: scene.templateId,
      surfaceId: surface.id,
      localT: clampedT,
      subtitlesOnly: false,
      contentBottom: layout.contentBottom,
      activeSubtitle,
      subtitleBounds,
      syncMarkerOn,
      ...blockMeta,
    }
  }

  function renderSubtitleAt(sceneId, localT) {
    return renderSceneAt(sceneId, localT, {
      showSubtitles: true,
      showSyncMarker: false,
      subtitlesOnly: true,
    })
  }

  function getDimensions() {
    return {
      width: canvas.width,
      height: canvas.height,
      aspectRatio,
      safeZone,
    }
  }

  function getMetrics() {
    const cspCount = (
      typeof window !== 'undefined' && Array.isArray(window.__videoStudioCspViolations)
        ? window.__videoStudioCspViolations.length
        : 0
    )
    return {
      engine: 'canvas',
      rendererVersion: VIDEO_STAGE_RENDERER_VERSION,
      stylePackId: stylePack.id,
      aspectRatio,
      width: canvas.width,
      height: canvas.height,
      fontsLoaded,
      imagesDecoded,
      renderCount,
      cspViolations: cspCount,
    }
  }

  return {
    rendererVersion: VIDEO_STAGE_RENDERER_VERSION,
    init,
    renderSceneAt,
    renderSubtitleAt,
    getDimensions,
    getMetrics,
  }
}
