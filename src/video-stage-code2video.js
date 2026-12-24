// Phase 1A 纯 Canvas 2D Code2Video & DemoLab B-Roll 视觉引擎
// 严格约束：零外部运行时依赖、零动态代码求值、零非确定性随机/时钟/定时器，
// 全量自研圆角路径，兼容 Chrome MV3、OffscreenCanvas 与极简 Node Mock Context。

export function clamp(value, min = 0, max = 1) {
  const v = Number(value)
  if (!Number.isFinite(v)) return min
  if (v < min) return min
  if (v > max) return max
  return v
}

export function lerp(a, b, t) {
  return a + (b - a) * t
}

export function easeOutCubic(x) {
  const t = clamp(x, 0, 1)
  return 1 - Math.pow(1 - t, 3)
}

export function easeOutQuart(x) {
  const t = clamp(x, 0, 1)
  return 1 - Math.pow(1 - t, 4)
}

export function easeInOutCubic(x) {
  const t = clamp(x, 0, 1)
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

export function easeOutBack(x) {
  const t = clamp(x, 0, 1)
  const c1 = 1.45
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
}

/**
 * 纯 Canvas 2D 圆角矩形路径（支持统一半径或 [tl, tr, br, bl] 四角数组），全量使用基础 arcTo 路径。
 */
export function traceRoundedRect(ctx, x, y, w, h, radii = 0) {
  const safeW = Math.max(0, Number(w) || 0)
  const safeH = Math.max(0, Number(h) || 0)
  let tl = 0
  let tr = 0
  let br = 0
  let bl = 0
  if (Array.isArray(radii)) {
    tl = Number(radii[0]) || 0
    tr = Number(radii[1] ?? tl) || 0
    br = Number(radii[2] ?? tl) || 0
    bl = Number(radii[3] ?? tr) || 0
  } else {
    const r = Number(radii) || 0
    tl = r
    tr = r
    br = r
    bl = r
  }
  const maxR = Math.min(safeW / 2, safeH / 2)
  tl = clamp(tl, 0, maxR)
  tr = clamp(tr, 0, maxR)
  br = clamp(br, 0, maxR)
  bl = clamp(bl, 0, maxR)

  ctx.beginPath()
  ctx.moveTo(x + tl, y)
  ctx.lineTo(x + safeW - tr, y)
  if (tr > 0) ctx.arcTo(x + safeW, y, x + safeW, y + tr, tr)
  ctx.lineTo(x + safeW, y + safeH - br)
  if (br > 0) ctx.arcTo(x + safeW, y + safeH, x + safeW - br, y + safeH, br)
  ctx.lineTo(x + bl, y + safeH)
  if (bl > 0) ctx.arcTo(x, y + safeH, x, y + safeH - bl, bl)
  ctx.lineTo(x, y + tl)
  if (tl > 0) ctx.arcTo(x, y, x + tl, y, tl)
  ctx.closePath()
}

export function safeTranslate(ctx, x, y) {
  if (typeof ctx.translate === 'function') ctx.translate(x, y)
}

export function safeScale(ctx, sx, sy) {
  if (typeof ctx.scale === 'function') ctx.scale(sx, sy)
}

export function safeRotate(ctx, rad) {
  if (typeof ctx.rotate === 'function') ctx.rotate(rad)
}

export function safeTransform(ctx, a, b, c, d, e, f) {
  if (typeof ctx.transform === 'function') ctx.transform(a, b, c, d, e, f)
}

export function safeSetLineDash(ctx, segments) {
  if (typeof ctx.setLineDash === 'function') ctx.setLineDash(segments)
}

export function safeShadow(ctx, color, blur, offX = 0, offY = 0) {
  if ('shadowColor' in ctx) ctx.shadowColor = color
  if ('shadowBlur' in ctx) ctx.shadowBlur = blur
  if ('shadowOffsetX' in ctx) ctx.shadowOffsetX = offX
  if ('shadowOffsetY' in ctx) ctx.shadowOffsetY = offY
}

export function clearShadow(ctx) {
  safeShadow(ctx, 'transparent', 0, 0, 0)
}

export function safeLinearGrad(ctx, x0, y0, x1, y1, stops, fallback) {
  if (typeof ctx.createLinearGradient !== 'function') return fallback
  const g = ctx.createLinearGradient(x0, y0, x1, y1)
  if (!g || typeof g.addColorStop !== 'function') return fallback
  for (const [offset, color] of stops) {
    g.addColorStop(offset, color)
  }
  return g
}

export function safeRadialGrad(ctx, x0, y0, r0, x1, y1, r1, stops, fallback) {
  if (typeof ctx.createRadialGradient !== 'function') return fallback
  const g = ctx.createRadialGradient(x0, y0, r0, x1, y1, r1)
  if (!g || typeof g.addColorStop !== 'function') return fallback
  for (const [offset, color] of stops) {
    g.addColorStop(offset, color)
  }
  return g
}

export function traceEllipse(ctx, cx, cy, rx, ry, rot = 0) {
  ctx.beginPath()
  if (typeof ctx.ellipse === 'function') {
    ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), rot, 0, Math.PI * 2)
    return
  }
  const steps = 28
  const cosR = Math.cos(rot)
  const sinR = Math.sin(rot)
  for (let i = 0; i <= steps; i += 1) {
    const a = (i / steps) * Math.PI * 2
    const lx = Math.cos(a) * rx
    const ly = Math.sin(a) * ry
    const px = cx + lx * cosR - ly * sinR
    const py = cy + lx * sinR + ly * cosR
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
}

function safeQuadTo(ctx, cpx, cpy, x, y) {
  if (typeof ctx.quadraticCurveTo === 'function') {
    ctx.quadraticCurveTo(cpx, cpy, x, y)
  } else {
    ctx.lineTo(x, y)
  }
}

export function fillWarmPaper(ctx, W, H) {
  const g = safeRadialGrad(
    ctx,
    W / 2,
    H * 0.42,
    Math.min(W, H) * 0.05,
    W / 2,
    H * 0.45,
    Math.max(W, H) * 0.68,
    [
      [0, '#F3EFE6'],
      [0.62, '#E7DFD2'],
      [1, '#DDD3C3'],
    ],
    '#F1ECE2',
  )
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
}

export function fillWarmCharcoal(ctx, W, H, pure = false) {
  const stops = pure
    ? [
        [0, '#1D1815'],
        [0.6, '#0D0C0B'],
        [1, '#050505'],
      ]
    : [
        [0, '#23201C'],
        [0.65, '#141210'],
        [1, '#0A0A09'],
      ]
  const g = safeRadialGrad(
    ctx,
    W / 2,
    H * (pure ? 0.48 : 0.4),
    Math.min(W, H) * 0.04,
    W / 2,
    H * 0.46,
    Math.max(W, H) * 0.64,
    stops,
    '#1D1B18',
  )
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
}

export function drawBlueprintDots(ctx, W, H, color = 'rgba(29, 27, 24, 0.06)', spacing = 42) {
  const step = Math.max(24, Math.round(spacing))
  ctx.save()
  ctx.fillStyle = color
  const r = Math.max(1, step * 0.032)
  for (let y = step; y < H; y += step) {
    for (let x = step; x < W; x += step) {
      // 避开右上 44×44 同步测试块区域
      if (x >= W - 46 && y <= 46) continue
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()
}

// 确定性粒子缓存（零 Math.random）
const _particleCache = new Map()
function getDeterministicParticles(seed, count, W, H, palette) {
  const key = `${seed}:${count}:${Math.round(W)}:${Math.round(H)}`
  const cached = _particleCache.get(key)
  if (cached) return cached
  if (_particleCache.size > 24) _particleCache.clear()

  let s = (seed >>> 0) || 20261218
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }

  const pts = []
  for (let i = 0; i < count; i += 1) {
    const pick = rnd()
    const color = pick < 0.46 ? palette[0] : (pick < 0.76 ? palette[1] : palette[2])
    pts.push({
      x: rnd() * W,
      y: rnd() * H,
      r: 0.8 + rnd() * 2.1,
      a: 0.18 + rnd() * 0.68,
      sp: 4 + rnd() * 16,
      color,
    })
  }
  _particleCache.set(key, pts)
  return pts
}

function wrapTextLocal(ctx, text, maxWidth, maxLines = 3) {
  const str = String(text ?? '').trim()
  if (!str) return []
  const safeMaxW = Math.max(40, Number(maxWidth) || 200)
  const lines = []
  let current = ''

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i]
    if (ch === '\n') {
      lines.push(current)
      current = ''
      continue
    }
    const candidate = current + ch
    if (current.length > 0 && ctx.measureText(candidate).width > safeMaxW) {
      lines.push(current)
      current = ch === ' ' ? '' : ch
    } else {
      current = candidate
    }
  }
  if (current.length > 0 || lines.length === 0) lines.push(current)
  if (lines.length <= maxLines) return lines
  const clamped = lines.slice(0, maxLines)
  let tail = clamped[maxLines - 1]
  while (tail.length > 0 && ctx.measureText(`${tail}…`).width > safeMaxW) {
    tail = tail.slice(0, -1)
  }
  clamped[maxLines - 1] = `${tail}…`
  return clamped
}

/* ============================================================================
 * 1. Ambient & Tactile Motion Primitives
 * ============================================================================ */

export function drawEmberStarfield(ctx, W, H, lt, seed = 20261218) {
  const count = W * H > 1_200_000 ? 180 : 140
  const stars = getDeterministicParticles(seed, count, W, H, ['#E8A06E', '#F5EFE6', '#8FA9BC'])
  const t = Number.isFinite(Number(lt)) ? Number(lt) : 0

  ctx.save()
  for (let i = 0; i < stars.length; i += 1) {
    const st = stars[i]
    const y = (((st.y - t * st.sp) % H) + H) % H
    if (st.x >= W - 46 && y <= 46) continue
    const tw = 0.65 + 0.35 * Math.sin(t * 2.8 + st.x * 0.03 + i)
    ctx.globalAlpha = st.a * tw
    ctx.fillStyle = st.color
    ctx.beginPath()
    ctx.arc(st.x, y, st.r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

export function drawPlaqueOrbit(ctx, cx, cy, rx, ry, lt) {
  const t = Number.isFinite(Number(lt)) ? Number(lt) : 0
  ctx.save()
  safeTranslate(ctx, cx, cy)
  for (let k = 0; k < 2; k += 1) {
    ctx.save()
    safeRotate(ctx, (k === 0 ? -0.28 : 0.28) + t * (k === 0 ? 0.12 : -0.09))
    ctx.strokeStyle = k === 0 ? 'rgba(240, 146, 102, 0.32)' : 'rgba(130, 175, 206, 0.24)'
    ctx.lineWidth = 2
    traceEllipse(ctx, 0, 0, rx, ry, 0)
    ctx.stroke()

    const ang = t * (k === 0 ? 1.8 : -1.4) + k * 2.1
    const bx = Math.cos(ang) * rx
    const by = Math.sin(ang) * ry
    ctx.fillStyle = k === 0 ? '#F6A279' : '#8CC2E2'
    safeShadow(ctx, k === 0 ? 'rgba(246,162,121,0.55)' : 'rgba(140,194,226,0.55)', 10)
    ctx.beginPath()
    ctx.arc(bx, by, 5.5, 0, Math.PI * 2)
    ctx.fill()
    clearShadow(ctx)
    ctx.restore()
  }
  ctx.restore()
}

export function drawRibbonWave(ctx, x, y, w, h, lt) {
  const t = Number.isFinite(Number(lt)) ? Number(lt) : 0
  const curves = [
    { color: '#769FB8', amp: h * 0.28, freq: 0.018, speed: 3.4, width: 3.2, alpha: 0.88 },
    { color: '#E0724A', amp: h * 0.2, freq: 0.026, speed: 4.5, width: 2.6, alpha: 0.82 },
    { color: '#7FA688', amp: h * 0.14, freq: 0.012, speed: 2.3, width: 2.2, alpha: 0.72 },
  ]
  const pad = Math.min(20, w * 0.05)
  const span = Math.max(20, w - pad * 2)
  const step = Math.max(4, Math.floor(span / 80))

  for (const cv of curves) {
    ctx.save()
    ctx.strokeStyle = cv.color
    ctx.globalAlpha = cv.alpha
    ctx.lineWidth = cv.width
    ctx.lineCap = 'round'
    ctx.beginPath()
    for (let dx = 0; dx <= span; dx += step) {
      const env = Math.sin((dx / span) * Math.PI)
      const px = x + pad + dx
      const py = y + h * 0.5 + Math.sin(px * cv.freq - t * cv.speed) * Math.cos(px * 0.007 + t * 1.4) * cv.amp * env
      if (dx === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.stroke()
    ctx.restore()
  }
}

export function drawMiniEq(ctx, x, y, w, h, lt, dur, isLight = false) {
  const t = Number.isFinite(Number(lt)) ? Number(lt) : 0
  const safeDur = Math.max(0.1, Number(dur) || 1)
  const nBars = 24
  const step = w / nBars
  const barW = Math.max(2, step - Math.max(2, step * 0.34))
  const activeRatio = clamp(t / safeDur, 0, 1)

  ctx.save()
  for (let i = 0; i < nBars; i += 1) {
    const wave = Math.abs(Math.sin(t * 16 + i * 0.72) * Math.cos(t * 9 - i * 0.35))
    const barH = Math.max(3, 3 + wave * Math.max(4, h - 4))
    const bx = x + i * step + (step - barW) / 2
    const by = y + h - barH
    ctx.fillStyle = i < activeRatio * nBars
      ? '#C44D34'
      : (isLight ? 'rgba(31, 30, 28, 0.24)' : 'rgba(244, 239, 230, 0.28)')
    traceRoundedRect(ctx, bx, by, barW, barH, Math.min(3, barW / 2))
    ctx.fill()
  }
  ctx.restore()
}

export function drawArchivalStamp(ctx, cx, cy, text, progress, accentColor = null, isDarkSurface = false, scaleFactor = 1) {
  const p = clamp(progress, 0, 1)
  if (p <= 0.01) return
  const label = String(text || '实测核验').trim()
  if (!label) return

  const resolvedColor = (typeof accentColor === 'string' && accentColor.trim())
    ? accentColor.trim()
    : (isDarkSurface ? '#E06C5A' : '#A82E24')
  const tintBg = isDarkSurface ? 'rgba(224, 108, 90, 0.16)' : 'rgba(168, 46, 36, 0.10)'

  const slam = easeOutBack(p)
  const sc = lerp(1.85, 1.0, slam) * Math.max(0.55, Number(scaleFactor) || 1)
  const alpha = clamp(p * 2.4, 0, 0.94)
  const outerR = 54
  const innerR = 44

  ctx.save()
  ctx.globalAlpha = alpha
  safeTranslate(ctx, cx, cy)
  safeRotate(ctx, -0.17)
  safeScale(ctx, sc, sc)

  // 外圈实线印章框
  ctx.fillStyle = tintBg
  ctx.strokeStyle = resolvedColor
  ctx.lineWidth = 3.4
  ctx.beginPath()
  ctx.arc(0, 0, outerR, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  // 内圈虚线印章环
  safeSetLineDash(ctx, [5, 4])
  ctx.lineWidth = 1.9
  ctx.beginPath()
  ctx.arc(0, 0, innerR, 0, Math.PI * 2)
  ctx.stroke()
  safeSetLineDash(ctx, [])

  // 中央印章字
  ctx.fillStyle = resolvedColor
  ctx.font = '900 20px "PingFang SC", "Noto Sans SC", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label.slice(0, 6), 0, 1)
  ctx.restore()
}

export function drawHighlighterSweep(ctx, x, y, w, h, progress, color = 'rgba(212, 160, 106, 0.34)') {
  const p = easeOutCubic(clamp(progress, 0, 1))
  if (p <= 0.01 || w <= 1 || h <= 1) return
  const sweepW = Math.max(4, w * p)
  ctx.save()
  ctx.fillStyle = color
  traceRoundedRect(ctx, x, y, sweepW, h, Math.min(8, h / 2))
  ctx.fill()
  ctx.restore()
}

/* ============================================================================
 * 2. Template 5: DemoLab 8-Beat Pure Tactile Sizzle Reel (`broll-sizzle`)
 * ============================================================================ */

const SIZZLE_BEAT_NAMES = Object.freeze([
  'starCollision',
  'seesaw',
  'tornCard',
  'morandiPillars',
  'paperStack',
  'roadblock',
  'jigsawSnap',
  'metallicLockup',
])

function drawFourPointStar(ctx, x, y, rOuter, rInner, color, glowCol) {
  ctx.save()
  safeTranslate(ctx, x, y)
  if (glowCol) {
    const g = safeRadialGrad(
      ctx,
      0,
      0,
      rInner * 0.5,
      0,
      0,
      rOuter * 2.4,
      [
        [0, glowCol],
        [1, 'rgba(0,0,0,0)'],
      ],
      glowCol,
    )
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(0, 0, rOuter * 2.4, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = color
  ctx.beginPath()
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4
    const r = i % 2 === 0 ? rOuter : rInner
    const px = Math.cos(a) * r
    const py = Math.sin(a) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function resolveSizzleBeatList(beatsProp) {
  if (!Array.isArray(beatsProp) || beatsProp.length === 0) {
    return [...SIZZLE_BEAT_NAMES]
  }
  const resolved = []
  for (const item of beatsProp) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item < SIZZLE_BEAT_NAMES.length) {
      resolved.push(SIZZLE_BEAT_NAMES[item])
    } else if (typeof item === 'string' && SIZZLE_BEAT_NAMES.includes(item.trim())) {
      resolved.push(item.trim())
    }
  }
  return resolved.length > 0 ? resolved : [...SIZZLE_BEAT_NAMES]
}

function drawSizzleDust(ctx, W, H, alphaScale, seed = 20261224) {
  const dust = getDeterministicParticles(seed, 220, W, H, ['#F5B37E', '#F6F1E8', '#9CC7E3'])
  ctx.save()
  for (let i = 0; i < dust.length; i += 1) {
    const d = dust[i]
    ctx.globalAlpha = d.a * alphaScale
    ctx.fillStyle = d.color
    ctx.beginPath()
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

export function drawBrollSizzleBlock(ctx, scene, localT, duration, layout, _surface, stylePack) {
  const props = scene?.props || {}
  const W = layout.width
  const H = layout.height
  const beatList = resolveSizzleBeatList(props.beats)
  const safeDur = Math.max(0.2, Number(duration) || 4.0)
  const beatDur = safeDur / beatList.length
  const beatIdx = Math.min(beatList.length - 1, Math.max(0, Math.floor(localT / beatDur)))
  const bp = clamp((localT - beatIdx * beatDur) / beatDur, 0, 1)
  const beatName = beatList[beatIdx]
  const sans = stylePack?.typography?.sans || '"PingFang SC", sans-serif'
  const mono = stylePack?.typography?.mono || '"SF Mono", monospace'

  // 全画幅底色（避免 16:9 / 9:16 / 1:1 留黑边）
  const isPaperBeat = (
    beatName === 'seesaw'
    || beatName === 'morandiPillars'
    || beatName === 'roadblock'
    || beatName === 'jigsawSnap'
  )
  const isPureDarkBeat = beatName === 'starCollision' || beatName === 'metallicLockup'
  if (isPaperBeat) {
    fillWarmPaper(ctx, W, H)
  } else {
    fillWarmCharcoal(ctx, W, H, isPureDarkBeat)
  }

  // 等比居中映射到 1080×1440 虚拟舞台
  const VW = 1080
  const VH = 1440
  const scale = Math.min(W / VW, H / VH)
  const ox = (W - VW * scale) / 2
  const oy = (H - VH * scale) / 2

  ctx.save()
  safeTranslate(ctx, ox, oy)
  safeScale(ctx, scale, scale)
  ctx.textBaseline = 'alphabetic'

  if (beatName === 'starCollision') {
    drawSizzleDust(ctx, VW, VH, 0.5 + 0.5 * bp)
    const dist = lerp(290, 0, easeInOutCubic(clamp(bp / 0.62)))
    const ang = bp * 2.4
    if (bp < 0.68) {
      drawFourPointStar(ctx, VW / 2 - Math.cos(ang) * dist, VH / 2 - Math.sin(ang) * dist * 0.45, 118, 28, '#FFFFFF', 'rgba(224,114,74,0.52)')
      drawFourPointStar(ctx, VW / 2 + Math.cos(ang) * dist, VH / 2 + Math.sin(ang) * dist * 0.45, 118, 28, '#FFFFFF', 'rgba(118,159,184,0.52)')
    } else {
      const rp = easeOutQuart(clamp((bp - 0.62) / 0.38))
      ctx.strokeStyle = `rgba(246, 214, 174, ${1 - rp * 0.25})`
      ctx.lineWidth = 7 * (1 - rp * 0.4)
      ctx.beginPath()
      ctx.arc(VW / 2, VH / 2, 70 + rp * 290, 0, Math.PI * 2)
      ctx.stroke()
      const cg = safeRadialGrad(ctx, VW / 2, VH / 2, 10, VW / 2, VH / 2, 260, [
        [0, 'rgba(240,146,102,0.55)'],
        [1, 'rgba(0,0,0,0)'],
      ], 'rgba(240,146,102,0.22)')
      ctx.fillStyle = cg
      ctx.beginPath()
      ctx.arc(VW / 2, VH / 2, 260, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (beatName === 'seesaw') {
    const oldLabel = String(props.oldLabel || '旧玩法')
    const newBig = String(props.newBig || '2.74T')
    const newSub = String(props.newSub || '新范式')
    const e = easeOutBack(clamp(bp / 0.72))
    const tilt = lerp(-0.22, 0.22, e)

    ctx.strokeStyle = 'rgba(31,30,28,0.35)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(96, 1040)
    ctx.lineTo(VW - 96, 1040)
    ctx.stroke()

    ctx.fillStyle = '#1F323E'
    ctx.beginPath()
    ctx.moveTo(VW / 2, 780)
    ctx.lineTo(VW / 2 - 110, 1040)
    ctx.lineTo(VW / 2 + 110, 1040)
    ctx.closePath()
    ctx.fill()

    ctx.save()
    safeTranslate(ctx, VW / 2, 790)
    safeRotate(ctx, tilt)
    ctx.fillStyle = '#D8CFC0'
    safeShadow(ctx, 'rgba(24,20,15,0.16)', 24, 0, 12)
    traceRoundedRect(ctx, -430, -18, 860, 36, 18)
    ctx.fill()
    clearShadow(ctx)

    // 左侧尖刺旧方式星爆块（弹飞）
    ctx.save()
    safeTranslate(ctx, -290, -135 - Math.max(0, e - 0.5) * 90)
    safeRotate(ctx, -0.18 + bp * 0.25)
    ctx.fillStyle = '#9E332B'
    ctx.beginPath()
    for (let i = 0; i < 28; i += 1) {
      const a = (i * Math.PI * 2) / 28
      const r = i % 2 === 0 ? 156 : 122
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r)
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r)
    }
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = '#FAF6F0'
    ctx.font = `900 44px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText(oldLabel, 0, 14)
    ctx.restore()

    // 右侧重型新范式建筑块
    ctx.save()
    safeTranslate(ctx, 250, -145)
    ctx.fillStyle = '#D49B63'
    traceRoundedRect(ctx, -150, -125, 300, 250, 26)
    ctx.fill()
    ctx.fillStyle = '#9E332B'
    ctx.fillRect(62, -125, 34, 250)
    ctx.fillStyle = '#1F1E1C'
    ctx.font = `900 66px ${mono}`
    ctx.textAlign = 'left'
    ctx.fillText(newBig, -122, -2)
    ctx.font = `900 40px ${sans}`
    ctx.fillText(newSub, -122, 62)
    ctx.restore()
    ctx.restore()
  } else if (beatName === 'tornCard') {
    const tearTitle = String(props.tearTitle || '先删掉冗余规则')
    const tearLeft = String(props.tearLeft || 'RULES')
    const tearRight = String(props.tearRight || '.md')
    const tearSub = String(props.tearSub || '冗余脚手架')
    const tearP = easeOutBack(clamp((bp - 0.12) / 0.72))
    const split = tearP * 48
    const rot = tearP * 0.085

    ctx.fillStyle = '#FAF6F0'
    ctx.font = `900 62px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText(tearTitle, VW / 2, 290)

    // 左撕裂半张
    ctx.save()
    safeTranslate(ctx, VW / 2 - 210 - split, 700)
    safeRotate(ctx, -rot)
    ctx.fillStyle = '#F3EFE6'
    safeShadow(ctx, 'rgba(0,0,0,0.45)', 36)
    ctx.beginPath()
    ctx.moveTo(-200, -190)
    ctx.lineTo(190, -190)
    ctx.lineTo(165, -95)
    ctx.lineTo(205, 0)
    ctx.lineTo(160, 95)
    ctx.lineTo(195, 190)
    ctx.lineTo(-200, 190)
    ctx.closePath()
    ctx.fill()
    clearShadow(ctx)
    ctx.fillStyle = '#1F323E'
    traceRoundedRect(ctx, -155, -125, 220, 28, 10)
    ctx.fill()
    ctx.fillStyle = '#9E332B'
    traceRoundedRect(ctx, -155, -72, 160, 24, 10)
    ctx.fill()
    ctx.fillStyle = '#1F1E1C'
    ctx.font = `900 44px ${mono}`
    ctx.textAlign = 'left'
    ctx.fillText(tearLeft, -155, 68)
    ctx.restore()

    // 右撕裂半张
    ctx.save()
    safeTranslate(ctx, VW / 2 + 210 + split, 700)
    safeRotate(ctx, rot)
    ctx.fillStyle = '#F3EFE6'
    safeShadow(ctx, 'rgba(0,0,0,0.45)', 36)
    ctx.beginPath()
    ctx.moveTo(-190, -190)
    ctx.lineTo(200, -190)
    ctx.lineTo(200, 190)
    ctx.lineTo(-185, 190)
    ctx.lineTo(-220, 95)
    ctx.lineTo(-175, 0)
    ctx.lineTo(-215, -95)
    ctx.closePath()
    ctx.fill()
    clearShadow(ctx)
    ctx.fillStyle = '#D4A06A'
    traceRoundedRect(ctx, -110, -125, 250, 120, 18)
    ctx.fill()
    ctx.fillStyle = '#9E332B'
    ctx.font = `900 54px ${mono}`
    ctx.textAlign = 'left'
    ctx.fillText(tearRight, -110, 74)
    ctx.fillStyle = '#6B655D'
    ctx.font = `800 30px ${sans}`
    ctx.fillText(tearSub, -110, 126)
    ctx.restore()

    // 中央锯齿猩红闪电裂口
    ctx.strokeStyle = '#E05A40'
    ctx.lineWidth = 10
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(VW / 2 + 10, 445)
    ctx.lineTo(VW / 2 - 22, 585)
    ctx.lineTo(VW / 2 + 24, 700)
    ctx.lineTo(VW / 2 - 26, 825)
    ctx.lineTo(VW / 2 + 12, 965)
    ctx.stroke()
  } else if (beatName === 'morandiPillars') {
    const pillarsTitle = String(props.pillarsTitle || '五维实测拆解')
    const pillarsCount = String(props.pillarsCount || '5')
    const tags = Array.isArray(props.pillarsTags) && props.pillarsTags.length >= 5
      ? props.pillarsTags.slice(0, 5).map(t => String(t))
      : ['核', '效', '稳', '省', '闭']
    const cols = ['#1F323E', '#4E7B62', '#9E332B', '#CBC2B3', '#D49B63']

    ctx.fillStyle = '#1F1E1C'
    ctx.font = `900 72px ${sans}`
    ctx.textAlign = 'left'
    ctx.fillText(pillarsTitle, 86, 260)
    ctx.fillStyle = '#9E332B'
    ctx.font = `900 132px ${mono}`
    ctx.textAlign = 'right'
    ctx.fillText(pillarsCount, VW - 86, 286)

    const bw = 158
    const gap = 28
    const startX = (VW - (bw * 5 + gap * 4)) / 2
    for (let i = 0; i < 5; i += 1) {
      const sp = easeOutBack(clamp((bp - i * 0.08) / 0.55))
      const bh = Math.max(24, 640 * sp)
      const bx = startX + i * (bw + gap)
      const by = 1090 - bh
      ctx.fillStyle = cols[i]
      safeShadow(ctx, 'rgba(24,20,15,0.14)', 22, 0, 12)
      traceRoundedRect(ctx, bx, by, bw, bh, 26)
      ctx.fill()
      clearShadow(ctx)
      if (sp > 0.45) {
        ctx.fillStyle = i === 3 ? '#1F1E1C' : '#FAF6F0'
        ctx.font = `900 54px ${sans}`
        ctx.textAlign = 'center'
        ctx.fillText(tags[i], bx + bw / 2, by + 110)
      }
    }
  } else if (beatName === 'paperStack') {
    const stackPrefix = String(props.stackPrefix || 'pipeline/checks/')
    const stackFile = String(props.stackFile || 'verify.md')
    const stackSeal = String(props.stackSeal || '端到端自检')

    ctx.fillStyle = '#9BA6B2'
    ctx.font = `800 32px ${mono}`
    ctx.textAlign = 'left'
    ctx.fillText(stackPrefix, 96, 220)
    ctx.fillStyle = '#FAF6F0'
    ctx.font = `900 84px ${mono}`
    ctx.fillText(stackFile, 96, 316)

    ctx.strokeStyle = 'rgba(255,255,255,0.28)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(86, 1140)
    ctx.lineTo(VW - 86, 1140)
    ctx.stroke()

    for (let i = 0; i < 8; i += 1) {
      const sy = 1126 - i * 16
      ctx.fillStyle = i % 2 === 0 ? '#F3EFE6' : '#CFC7B8'
      traceRoundedRect(ctx, 110, sy, 390, 10, 4)
      ctx.fill()
    }
    for (let k = 0; k < 4; k += 1) {
      const dp = easeOutCubic(clamp((bp - k * 0.12) / 0.55))
      const y = lerp(420 + k * 55, 995 - k * 18, dp)
      const ang = (1 - dp) * (k % 2 === 0 ? -0.11 : 0.09)
      ctx.save()
      safeTranslate(ctx, 305, y)
      safeRotate(ctx, ang)
      ctx.fillStyle = '#FAF6F0'
      traceRoundedRect(ctx, -195, -6, 390, 12, 4)
      ctx.fill()
      ctx.restore()
    }

    const sealP = easeOutBack(clamp(bp / 0.6))
    ctx.save()
    safeTranslate(ctx, 770, 790)
    safeScale(ctx, 0.8 + 0.2 * sealP, 0.8 + 0.2 * sealP)
    ctx.fillStyle = 'rgba(127,166,136,0.18)'
    ctx.strokeStyle = '#7FA688'
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.arc(0, 0, 175, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#8EC49B'
    ctx.font = `900 132px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText('✓', 0, 32)
    ctx.fillStyle = '#FAF6F0'
    ctx.font = `800 32px ${sans}`
    ctx.fillText(stackSeal, 0, 108)
    ctx.restore()
  } else if (beatName === 'roadblock') {
    const gateTop = String(props.gateTop || 'Auto Gate')
    const gateBlocked = String(props.gateBlocked || '手动确认')
    const gatePass = String(props.gatePass || '自动放行 ✓')

    ctx.fillStyle = '#D49B63'
    safeShadow(ctx, 'rgba(24,20,15,0.14)', 24)
    traceRoundedRect(ctx, VW / 2 - 190, 210, 380, 170, 28)
    ctx.fill()
    clearShadow(ctx)
    ctx.fillStyle = '#1F323E'
    traceRoundedRect(ctx, VW / 2 - 190, 210, 380, 34, [28, 28, 0, 0])
    ctx.fill()
    ctx.fillStyle = '#1F1E1C'
    ctx.font = `900 50px ${mono}`
    ctx.textAlign = 'center'
    ctx.fillText(gateTop, VW / 2, 326)

    // 左拦截管道 vs 右畅通绿道
    ctx.strokeStyle = '#C7BFB2'
    ctx.lineWidth = 22
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(VW / 2, 380)
    safeQuadTo(ctx, VW / 2, 620, 290, 770)
    ctx.stroke()

    ctx.strokeStyle = '#4E7B62'
    ctx.lineWidth = 22
    ctx.beginPath()
    ctx.moveTo(VW / 2, 380)
    safeQuadTo(ctx, VW / 2, 620, 790, 770)
    ctx.stroke()

    // 红白斜纹机械拦杆落下
    const barP = easeOutBack(clamp(bp / 0.55))
    ctx.save()
    safeTranslate(ctx, 310, 650)
    safeRotate(ctx, lerp(-0.55, -0.14, barP))
    traceRoundedRect(ctx, -185, -24, 370, 48, 14)
    ctx.save()
    ctx.clip()
    ctx.fillStyle = '#FAF6F0'
    ctx.fillRect(-190, -30, 380, 60)
    ctx.fillStyle = '#9E332B'
    for (let sx = -220; sx < 240; sx += 56) {
      ctx.beginPath()
      ctx.moveTo(sx, -30)
      ctx.lineTo(sx + 28, -30)
      ctx.lineTo(sx + 8, 30)
      ctx.lineTo(sx - 20, 30)
      ctx.closePath()
      ctx.fill()
    }
    ctx.restore()
    ctx.strokeStyle = 'rgba(31,30,28,0.18)'
    ctx.lineWidth = 2
    traceRoundedRect(ctx, -185, -24, 370, 48, 14)
    ctx.stroke()
    ctx.restore()

    ctx.fillStyle = '#D4CCC0'
    traceRoundedRect(ctx, 110, 790, 360, 210, 24)
    ctx.fill()
    ctx.fillStyle = '#6B655D'
    ctx.font = `900 40px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText(gateBlocked, 290, 910)

    ctx.fillStyle = '#1F323E'
    traceRoundedRect(ctx, 610, 790, 360, 210, 24)
    ctx.fill()
    ctx.fillStyle = '#8EC49B'
    ctx.font = `900 42px ${sans}`
    ctx.fillText(gatePass, 790, 910)
  } else if (beatName === 'jigsawSnap') {
    const leftTop = String(props.jigsawLeftTop || 'Core')
    const leftBot = String(props.jigsawLeftBot || 'Engine')
    const rightTop = String(props.jigsawRightTop || 'Cloud')
    const rightBot = String(props.jigsawRightBot || 'Runtime')
    const sep = (1 - easeOutBack(clamp(bp / 0.65))) * 140
    const py = 720
    const pw = 420
    const ph = 330
    const tabR = 54

    // 左暖赭拼图块
    ctx.save()
    safeTranslate(ctx, VW / 2 - sep, py)
    ctx.fillStyle = '#DF9F64'
    safeShadow(ctx, 'rgba(24,20,15,0.16)', 28, 0, 14)
    ctx.beginPath()
    ctx.moveTo(-pw + 34, -ph / 2)
    ctx.lineTo(0, -ph / 2)
    ctx.lineTo(0, -tabR)
    ctx.arc(tabR * 0.72, 0, tabR, -Math.PI * 0.65, Math.PI * 0.65, false)
    ctx.lineTo(0, ph / 2)
    ctx.lineTo(-pw + 34, ph / 2)
    safeQuadTo(ctx, -pw, ph / 2, -pw, ph / 2 - 34)
    ctx.lineTo(-pw, -ph / 2 + 34)
    safeQuadTo(ctx, -pw, -ph / 2, -pw + 34, -ph / 2)
    ctx.closePath()
    ctx.fill()
    clearShadow(ctx)
    ctx.fillStyle = '#1F1E1C'
    ctx.font = `900 58px ${mono}`
    ctx.textAlign = 'left'
    ctx.fillText(leftTop, -pw + 46, -12)
    ctx.fillText(leftBot, -pw + 46, 66)
    ctx.restore()

    // 右深石板拼图块
    ctx.save()
    safeTranslate(ctx, VW / 2 + sep, py)
    ctx.fillStyle = '#161B22'
    safeShadow(ctx, 'rgba(24,20,15,0.20)', 28, 0, 14)
    ctx.beginPath()
    ctx.moveTo(0, -ph / 2)
    ctx.lineTo(pw - 34, -ph / 2)
    safeQuadTo(ctx, pw, -ph / 2, pw, -ph / 2 + 34)
    ctx.lineTo(pw, ph / 2 - 34)
    safeQuadTo(ctx, pw, ph / 2, pw - 34, ph / 2)
    ctx.lineTo(0, ph / 2)
    ctx.lineTo(0, tabR)
    ctx.arc(tabR * 0.72, 0, tabR, Math.PI * 0.65, -Math.PI * 0.65, true)
    ctx.closePath()
    ctx.fill()
    clearShadow(ctx)
    ctx.fillStyle = '#FAF6F0'
    ctx.font = `900 52px ${mono}`
    ctx.textAlign = 'left'
    ctx.fillText(rightTop, 124, -12)
    ctx.fillStyle = '#9CC7E3'
    ctx.fillText(rightBot, 124, 58)
    ctx.restore()
  } else {
    // metallicLockup
    const lockupTop = String(props.lockupTop || scene?.headline || '核心变化一图看懂')
    const lockupMain = String(props.lockupMain || props.subline || '效率跃迁 · 实战拆解')
    drawSizzleDust(ctx, VW, VH, 0.75)

    const sc = 0.92 + 0.08 * easeOutBack(clamp(bp / 0.55))
    ctx.save()
    safeTranslate(ctx, VW / 2, VH / 2)
    safeScale(ctx, sc, sc)

    ctx.fillStyle = '#FAF6F0'
    ctx.font = `800 62px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText(lockupTop, 0, -56)

    const tg = safeLinearGrad(ctx, -380, 0, 380, 0, [
      [0, '#9CC7E3'],
      [0.48, '#F5EFE6'],
      [1, '#E5784C'],
    ], '#F5EFE6')
    ctx.fillStyle = tg
    safeShadow(ctx, 'rgba(224,114,74,0.45)', 32)
    ctx.font = `900 84px ${sans}`
    ctx.fillText(lockupMain, 0, 72)
    clearShadow(ctx)

    const rp = easeOutQuart(bp)
    ctx.strokeStyle = `rgba(246, 210, 168, ${0.65 * (1 - rp * 0.5)})`
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(0, 0, 180 + rp * 260, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  ctx.restore()
  return {
    sizzleBeatIndex: beatIdx,
    sizzleBeatId: beatName,
    totalBeats: beatList.length,
  }
}

/* ============================================================================
 * 3. Template 6: 6 Sculpted 3D Code2Video Engines (`code2video-3d`)
 * ============================================================================ */

function draw3DDualFanHardware(ctx, W, _H, lt, p, opts, sans, mono) {
  const title = String(opts.title || '算力托管 · 持续运行')
  const subtitle = String(opts.subtitle || '零本地卡顿 · 24h 后台任务')
  const ticketKicker = String(opts.ticketKicker || '托管通行证')
  const ticketLine1 = String(opts.ticketLine1 || '核心工作流')
  const ticketLine2 = String(opts.ticketLine2 || '24h 无人值守')
  const coinLabel = String(opts.coinLabel || '远程遥控')
  const coinCaption = String(opts.coinCaption || 'Mobile · 随时合盖')

  const enter = easeOutBack(clamp(p / 0.28))
  const floatY = Math.sin(lt * 2.4) * 5

  ctx.save()
  safeTranslate(ctx, W / 2, 232 + floatY + (1 - enter) * 32)
  safeScale(ctx, 0.88 + 0.12 * enter, 0.88 + 0.12 * enter)

  const shGrad = safeRadialGrad(ctx, 0, 128, 20, 0, 128, 320, [
    [0, 'rgba(0,0,0,0.62)'],
    [1, 'rgba(0,0,0,0)'],
  ], 'rgba(0,0,0,0.28)')
  ctx.fillStyle = shGrad
  traceEllipse(ctx, 0, 128, 310, 26)
  ctx.fill()

  // PCI 挡板
  ctx.fillStyle = '#5B6168'
  traceRoundedRect(ctx, -314, -124, 24, 246, 5)
  ctx.fill()
  ctx.fillStyle = '#7D858E'
  traceRoundedRect(ctx, -314, -124, 52, 16, 4)
  ctx.fill()

  // PCIe 金手指
  ctx.fillStyle = '#2A241A'
  traceRoundedRect(ctx, -184, 96, 294, 30, 4)
  ctx.fill()
  for (let i = 0; i < 19; i += 1) {
    const fx = -174 + i * 14.5
    ctx.fillStyle = safeLinearGrad(ctx, fx, 98, fx, 124, [
      [0, '#D9AA4C'],
      [0.5, '#B6842D'],
      [1, '#7F5818'],
    ], '#C69850')
    ctx.fillRect(fx, 98, 8.5, 25)
  }

  // 3D 铝制机壳
  ctx.fillStyle = '#E6E9EC'
  traceRoundedRect(ctx, -292, -106, 594, 200, 24)
  ctx.fill()
  ctx.fillStyle = safeLinearGrad(ctx, -290, -98, 290, 98, [
    [0, '#CFD3D7'],
    [0.55, '#B9BEC3'],
    [1, '#9DA3AA'],
  ], '#B9BEC3')
  traceRoundedRect(ctx, -290, -98, 590, 196, 22)
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.45)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  // 中央暗桥 + 状态 LED
  ctx.fillStyle = safeLinearGrad(ctx, 0, -98, 0, 98, [
    [0, '#1E2125'],
    [1, '#111316'],
  ], '#181A1E')
  traceRoundedRect(ctx, -28, -98, 56, 196, 6)
  ctx.fill()

  const ledCol = clamp((p - 0.18) / 0.30) < 0.5 ? '#E06C5A' : '#7FA688'
  ctx.fillStyle = ledCol
  safeShadow(ctx, ledCol, 12)
  ctx.beginPath()
  ctx.arc(0, -68, 5.5, 0, Math.PI * 2)
  ctx.fill()
  clearShadow(ctx)

  // 双 9 叶反向旋转风扇
  ;[-156, 156].forEach((cx, fIdx) => {
    const r = 74
    ctx.fillStyle = '#14171A'
    ctx.beginPath()
    ctx.arc(cx, 0, r + 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.fillStyle = safeRadialGrad(ctx, cx, 0, 12, cx, 0, r, [
      [0, '#242A30'],
      [1, '#0B0D0F'],
    ], '#121519')
    ctx.beginPath()
    ctx.arc(cx, 0, r, 0, Math.PI * 2)
    ctx.fill()

    ctx.save()
    safeTranslate(ctx, cx, 0)
    safeRotate(ctx, lt * (fIdx === 0 ? 5.6 : -5.6) + fIdx * 0.4)
    for (let b = 0; b < 9; b += 1) {
      ctx.save()
      safeRotate(ctx, (b * Math.PI * 2) / 9)
      ctx.fillStyle = safeLinearGrad(ctx, 0, -10, 62, 18, [
        [0, '#50565E'],
        [0.5, '#8E969F'],
        [1, '#3A3F46'],
      ], '#6C737C')
      ctx.beginPath()
      ctx.moveTo(14, -4)
      safeQuadTo(ctx, 44, -22, 68, -6)
      safeQuadTo(ctx, 64, 14, 16, 10)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.34)'
      ctx.lineWidth = 1.1
      ctx.stroke()
      ctx.restore()
    }
    ctx.fillStyle = safeRadialGrad(ctx, -4, -4, 2, 0, 0, 19, [
      [0, '#8B939C'],
      [1, '#1D2126'],
    ], '#4E555E')
    ctx.beginPath()
    ctx.arc(0, 0, 18, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  })
  ctx.restore()

  ctx.fillStyle = '#F4EFE6'
  ctx.font = `900 30px ${sans}`
  ctx.textAlign = 'center'
  ctx.fillText(title, W / 2, 392)
  ctx.fillStyle = '#8FA6B8'
  ctx.font = `700 20px ${mono}`
  ctx.fillText(subtitle, W / 2, 424)

  // 左下：锯齿打孔档案凭证票券
  const tP = easeOutBack(clamp((p - 0.16) / 0.30))
  if (tP > 0.01) {
    ctx.save()
    ctx.globalAlpha = clamp(tP * 2)
    safeTranslate(ctx, 274, 574 + (1 - tP) * 34)
    safeScale(ctx, 0.92 + 0.08 * tP, 0.92 + 0.08 * tP)
    const tw = 416
    const th = 204
    const nr = 16
    ctx.fillStyle = '#F1ECE2'
    safeShadow(ctx, 'rgba(0,0,0,0.45)', 28, 0, 14)
    ctx.beginPath()
    ctx.moveTo(-tw / 2 + 20, -th / 2)
    ctx.lineTo(tw / 2 - 20, -th / 2)
    safeQuadTo(ctx, tw / 2, -th / 2, tw / 2, -th / 2 + 20)
    ctx.lineTo(tw / 2, -nr)
    ctx.arc(tw / 2, 0, nr, -Math.PI / 2, Math.PI / 2, true)
    ctx.lineTo(tw / 2, th / 2 - 20)
    safeQuadTo(ctx, tw / 2, th / 2, tw / 2 - 20, th / 2)
    ctx.lineTo(-tw / 2 + 20, th / 2)
    safeQuadTo(ctx, -tw / 2, th / 2, -tw / 2, th / 2 - 20)
    ctx.lineTo(-tw / 2, nr)
    ctx.arc(-tw / 2, 0, nr, Math.PI / 2, -Math.PI / 2, true)
    ctx.lineTo(-tw / 2, -th / 2 + 20)
    safeQuadTo(ctx, -tw / 2, -th / 2, -tw / 2 + 20, -th / 2)
    ctx.closePath()
    ctx.fill()
    clearShadow(ctx)

    ctx.strokeStyle = 'rgba(31,30,28,0.22)'
    ctx.lineWidth = 2.5
    safeSetLineDash(ctx, [6, 7])
    ctx.beginPath()
    ctx.moveTo(86, -th / 2 + 16)
    ctx.lineTo(86, th / 2 - 16)
    ctx.stroke()
    safeSetLineDash(ctx, [])

    ctx.textAlign = 'left'
    ctx.fillStyle = '#7C746A'
    ctx.font = `700 21px ${sans}`
    ctx.fillText(ticketKicker, -tw / 2 + 34, -42)
    ctx.fillStyle = '#1F1E1C'
    ctx.font = `900 32px ${sans}`
    ctx.fillText(ticketLine1, -tw / 2 + 34, 8)
    ctx.fillText(ticketLine2, -tw / 2 + 34, 52)

    ctx.strokeStyle = '#9E332B'
    ctx.lineWidth = 2.5
    safeSetLineDash(ctx, [4, 4])
    ctx.beginPath()
    ctx.arc(146, 0, 32, 0, Math.PI * 2)
    ctx.stroke()
    safeSetLineDash(ctx, [])
    ctx.fillStyle = '#9E332B'
    ctx.font = `900 30px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText('✓', 146, 11)
    ctx.restore()
  }

  // 右下：拉丝香槟金金属徽章 + 律动均衡器
  const cP = easeOutBack(clamp((p - 0.34) / 0.30))
  if (cP > 0.01) {
    ctx.save()
    ctx.globalAlpha = clamp(cP * 2)
    safeTranslate(ctx, 684, 566 + (1 - cP) * 32)
    safeScale(ctx, 0.88 + 0.12 * cP, 0.88 + 0.12 * cP)

    const pulse = 1 + 0.05 * Math.sin(lt * 5)
    ctx.strokeStyle = 'rgba(244,224,196,0.20)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(0, 0, 128 * pulse, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(244,224,196,0.10)'
    ctx.beginPath()
    ctx.arc(0, 0, 152, 0, Math.PI * 2)
    ctx.stroke()

    const sx = Math.cos(lt * 1.4) * 36
    const sy = Math.sin(lt * 1.4) * 24
    ctx.fillStyle = safeRadialGrad(ctx, -30 + sx * 0.4, -36 + sy * 0.4, 14, 0, 0, 108, [
      [0, '#FCEAD2'],
      [0.55, '#DFB282'],
      [1, '#A8794B'],
    ], '#DFB282')
    safeShadow(ctx, 'rgba(223,178,130,0.32)', 32)
    ctx.beginPath()
    ctx.arc(0, 0, 104, 0, Math.PI * 2)
    ctx.fill()
    clearShadow(ctx)

    const heights = [14, 28, 20, 38, 22, 32, 16]
    for (let i = 0; i < heights.length; i += 1) {
      const dyn = heights[i] * (0.7 + 0.35 * Math.abs(Math.sin(lt * 6 + i * 0.9)))
      ctx.fillStyle = '#1F1A15'
      traceRoundedRect(ctx, -45 + i * 14, -22 - dyn / 2, 6, dyn, 3)
      ctx.fill()
    }
    ctx.fillStyle = '#1F1A15'
    ctx.font = `900 25px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText(coinLabel, 0, 34)
    ctx.fillStyle = '#C9C1B6'
    ctx.font = `700 21px ${mono}`
    ctx.fillText(coinCaption, 0, 144)
    ctx.restore()
  }
}

function draw3DScannerGate(ctx, W, _H, lt, p, opts, sans, mono) {
  const archLabel = String(opts.archLabel || 'AUTO GATE')
  const statusPill = String(opts.statusPill || '默认开启 ✓')
  const cmds = Array.isArray(opts.cmds) && opts.cmds.length > 0
    ? opts.cmds.map(s => String(s))
    : ['npm test', 'git push', 'build run']
  const passLabel = String(opts.passLabel || 'ALLOW ✓')
  const switchCmd = String(opts.switchCmd || '/permissions')
  const switchTitle = String(opts.switchTitle || '偶发误拦？拨一次开关永久记住')
  const switchSub = String(opts.switchSub || '自动放行安全工具 · 越用越懂边界')

  const enter = easeOutBack(clamp(p / 0.28))
  ctx.save()
  ctx.globalAlpha = clamp(enter * 1.5)
  const beltY = 342

  ctx.fillStyle = safeRadialGrad(ctx, W / 2, beltY + 95, 40, W / 2, beltY + 95, 420, [
    [0, 'rgba(0,0,0,0.62)'],
    [1, 'rgba(0,0,0,0)'],
  ], 'rgba(0,0,0,0.3)')
  traceEllipse(ctx, W / 2, beltY + 95, 410, 32)
  ctx.fill()

  // 传送带
  ctx.fillStyle = safeLinearGrad(ctx, 60, beltY - 36, 60, beltY + 30, [
    [0, '#2A3038'],
    [1, '#1C2127'],
  ], '#242930')
  ctx.beginPath()
  ctx.moveTo(86, beltY - 34)
  ctx.lineTo(W - 86, beltY - 34)
  ctx.lineTo(W - 56, beltY + 26)
  ctx.lineTo(56, beltY + 26)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = safeLinearGrad(ctx, 0, beltY + 26, 0, beltY + 56, [
    [0, '#464D56'],
    [1, '#1E2228'],
  ], '#323840')
  traceRoundedRect(ctx, 56, beltY + 24, W - 112, 30, [0, 0, 14, 14])
  ctx.fill()

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(92, beltY - 30)
  ctx.lineTo(W - 92, beltY - 30)
  ctx.lineTo(W - 64, beltY + 22)
  ctx.lineTo(64, beltY + 22)
  ctx.closePath()
  ctx.clip()
  const offset = (lt * 115) % 64
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'
  ctx.lineWidth = 3
  for (let x = 20 + offset; x < W; x += 64) {
    ctx.beginPath()
    ctx.moveTo(x - 14, beltY - 26)
    ctx.lineTo(x + 8, beltY - 4)
    ctx.lineTo(x - 14, beltY + 18)
    ctx.stroke()
  }
  ctx.restore()

  // 铜色扫描拱门底影
  const archX = W / 2
  ctx.fillStyle = '#201915'
  traceRoundedRect(ctx, archX - 112, 134, 224, 200, [34, 34, 0, 0])
  ctx.fill()

  // 3D 挤压命令方块流
  cmds.forEach((cmd, idx) => {
    const cycle = (lt * 0.42 + idx / cmds.length) % 1
    const cx = lerp(130, W - 130, cycle)
    const passed = cx > archX + 16
    const scanning = Math.abs(cx - archX) <= 46
    const cy = beltY - 28
    const bw = 128
    const bh = 56
    const depth = 18

    ctx.fillStyle = 'rgba(0,0,0,0.38)'
    traceRoundedRect(ctx, cx - bw / 2 + 6, cy + 20, bw, 16, 8)
    ctx.fill()
    ctx.fillStyle = passed ? '#4B7A5D' : (scanning ? '#D98A4E' : '#385266')
    ctx.beginPath()
    ctx.moveTo(cx - bw / 2, cy - bh / 2)
    ctx.lineTo(cx - bw / 2 + depth, cy - bh / 2 - depth)
    ctx.lineTo(cx + bw / 2 + depth, cy - bh / 2 - depth)
    ctx.lineTo(cx + bw / 2, cy - bh / 2)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = passed ? '#223D2D' : (scanning ? '#7C4520' : '#182835')
    ctx.beginPath()
    ctx.moveTo(cx + bw / 2, cy - bh / 2)
    ctx.lineTo(cx + bw / 2 + depth, cy - bh / 2 - depth)
    ctx.lineTo(cx + bw / 2 + depth, cy + bh / 2 - depth)
    ctx.lineTo(cx + bw / 2, cy + bh / 2)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = passed ? '#2F543E' : (scanning ? '#B5622D' : '#24394A')
    ctx.strokeStyle = passed ? '#8EC49B' : (scanning ? '#F6B292' : '#769FB8')
    ctx.lineWidth = 2
    traceRoundedRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, 8)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#FAF6F0'
    ctx.font = `800 19px ${mono}`
    ctx.textAlign = 'center'
    ctx.fillText(passed ? passLabel : cmd, cx, cy + 7)
  })

  // 扫描激光幕
  const laserX = archX - 58 + (Math.sin(lt * 7.5) * 0.5 + 0.5) * 116
  ctx.fillStyle = safeLinearGrad(ctx, laserX - 24, 0, laserX + 24, 0, [
    [0, 'rgba(224,114,74,0)'],
    [0.5, 'rgba(246,162,121,0.52)'],
    [1, 'rgba(224,114,74,0)'],
  ], 'rgba(246,162,121,0.28)')
  ctx.fillRect(laserX - 24, 194, 48, 178)

  // 拉丝古铜扫描门框
  ctx.fillStyle = safeLinearGrad(ctx, archX - 122, 118, archX + 122, 360, [
    [0, '#E4B286'],
    [0.5, '#B87A4B'],
    [1, '#6E4427'],
  ], '#B87A4B')
  traceRoundedRect(ctx, archX - 124, 118, 248, 80, [26, 26, 8, 8])
  ctx.fill()
  traceRoundedRect(ctx, archX - 124, 188, 38, 198, [0, 0, 10, 10])
  ctx.fill()
  traceRoundedRect(ctx, archX + 86, 188, 38, 198, [0, 0, 10, 10])
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.42)'
  ctx.lineWidth = 1.5
  traceRoundedRect(ctx, archX - 124, 118, 248, 80, [26, 26, 8, 8])
  ctx.stroke()

  ctx.fillStyle = '#121519'
  traceRoundedRect(ctx, archX - 102, 134, 204, 48, 12)
  ctx.fill()
  ctx.fillStyle = '#8EC49B'
  ctx.beginPath()
  ctx.arc(archX - 78, 158, 6, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#FAF6F0'
  ctx.font = `900 20px ${mono}`
  ctx.textAlign = 'center'
  ctx.fillText(archLabel, archX + 12, 165)

  ctx.fillStyle = 'rgba(127,166,136,0.16)'
  ctx.strokeStyle = '#7FA688'
  ctx.lineWidth = 2
  traceRoundedRect(ctx, 646, 128, 224, 54, 14)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#8EC49B'
  ctx.font = `800 22px ${sans}`
  ctx.fillText(statusPill, 758, 163)

  // 底部博朗风格 3D 陶瓷拨动开关
  const swP = easeOutCubic(clamp((p - 0.36) / 0.28))
  const flipP = easeOutBack(clamp((p - 0.52) / 0.28))
  ctx.save()
  ctx.globalAlpha = Math.max(0.25, swP)
  const cy = 566 + (1 - swP) * 26
  ctx.fillStyle = safeLinearGrad(ctx, 58, cy - 84, 58, cy + 84, [
    [0, '#F3EFE6'],
    [1, '#D6CEC0'],
  ], '#EAE3D6')
  safeShadow(ctx, 'rgba(0,0,0,0.48)', 32, 0, 14)
  traceRoundedRect(ctx, 58, cy - 82, 816, 164, 26)
  ctx.fill()
  clearShadow(ctx)

  ctx.fillStyle = '#181C21'
  traceRoundedRect(ctx, 90, cy - 44, 212, 88, 44)
  ctx.fill()
  ctx.fillStyle = `rgba(127,166,136,${0.22 + 0.55 * clamp(flipP)})`
  traceRoundedRect(ctx, 96, cy - 38, 200, 76, 38)
  ctx.fill()

  const knobX = lerp(136, 256, clamp(flipP))
  ctx.fillStyle = safeRadialGrad(ctx, knobX - 10, cy - 10, 6, knobX, cy, 34, [
    [0, '#FFFFFF'],
    [0.65, '#DCD6CA'],
    [1, '#A69E90'],
  ], '#EAE3D6')
  safeShadow(ctx, 'rgba(0,0,0,0.45)', 12)
  ctx.beginPath()
  ctx.arc(knobX, cy, 32, 0, Math.PI * 2)
  ctx.fill()
  clearShadow(ctx)

  ctx.textAlign = 'left'
  ctx.fillStyle = '#9E332B'
  ctx.font = `900 28px ${mono}`
  ctx.fillText(switchCmd, 336, cy - 22)
  ctx.fillStyle = '#1F1E1C'
  ctx.font = `900 30px ${sans}`
  ctx.fillText(switchTitle, 336, cy + 20)
  ctx.fillStyle = '#6B655D'
  ctx.font = `700 21px ${sans}`
  ctx.fillText(switchSub, 336, cy + 54)
  ctx.restore()
  ctx.restore()
}

function draw3DCartridgeDock(ctx, W, _H, lt, _p, opts, sans, mono) {
  const defaultCartridges = [
    { prefix: 'docs/', file: 'PRODUCT.md', sub: '产品原则', bg1: '#F4EFE6', bg2: '#DFD7C8', ink: '#1F1E1C', stripe: '#1F323E', hero: false },
    { prefix: 'docs/', file: 'DESIGN.md', sub: '设计规范', bg1: '#8BB1C9', bg2: '#5F88A3', ink: '#FAF6F0', stripe: '#1F323E', hero: false },
    { prefix: 'docs/', file: 'SECURITY.md', sub: '边界校验 ★', bg1: '#C44D34', bg2: '#8E2B20', ink: '#FAF6F0', stripe: '#F5B37E', hero: true },
  ]
  const rawCarts = Array.isArray(opts.cartridges) && opts.cartridges.length > 0 ? opts.cartridges : defaultCartridges
  const cartridges = rawCarts.slice(0, 3).map((item, idx) => ({
    ...defaultCartridges[idx % defaultCartridges.length],
    ...(typeof item === 'string' ? { file: item } : item),
  }))
  const ports = Array.isArray(opts.ports) && opts.ports.length > 0
    ? opts.ports.slice(0, 5).map(p => String(p))
    : ['Git', 'Logs', 'Chat', 'Data', 'Docs']
  const dockHeader = String(opts.dockHeader || 'CONTEXT DOCK · 5 PORTS ACTIVE')
  const dockRight = String(opts.dockRight || '同频上下文 ✓')
  const footer = String(opts.footer || '把团队准则写进仓库 · 日常工具直连零盲区')

  ctx.fillStyle = safeRadialGrad(ctx, W / 2, 620, 60, W / 2, 620, 440, [
    [0, 'rgba(24,20,15,0.28)'],
    [1, 'rgba(24,20,15,0)'],
  ], 'rgba(24,20,15,0.16)')
  traceEllipse(ctx, W / 2, 620, 430, 44)
  ctx.fill()

  const dockX = 72
  const dockW = W - 144
  const deckTopY = 316
  const deckBotY = 414
  ctx.fillStyle = safeLinearGrad(ctx, 0, deckTopY, 0, deckBotY, [
    [0, '#374654'],
    [1, '#222E38'],
  ], '#2D3A46')
  ctx.beginPath()
  ctx.moveTo(dockX + 38, deckTopY)
  ctx.lineTo(dockX + dockW - 38, deckTopY)
  ctx.lineTo(dockX + dockW, deckBotY)
  ctx.lineTo(dockX, deckBotY)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.26)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  const slotCenters = [234, 466, 698]
  cartridges.forEach((sl, idx) => {
    const cx = slotCenters[idx]
    const delay = 0.06 + idx * 0.18
    ctx.fillStyle = '#0D1116'
    traceRoundedRect(ctx, cx - 102, 354, 204, 26, 8)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'
    ctx.lineWidth = 1.5
    ctx.stroke()

    const dropP = easeOutBack(clamp((lt - delay) / 0.52))
    const yBase = lerp(42, 132, dropP)
    const cw = 192
    const ch = 236
    ctx.save()
    ctx.globalAlpha = clamp((lt - delay + 0.08) * 5)
    ctx.beginPath()
    ctx.rect(cx - 120, 0, 240, 368)
    ctx.clip()

    ctx.fillStyle = sl.hero ? '#F6B292' : 'rgba(255,255,255,0.85)'
    traceRoundedRect(ctx, cx - cw / 2, yBase - 8, cw, ch, 18)
    ctx.fill()
    ctx.fillStyle = safeLinearGrad(ctx, cx - cw / 2, yBase, cx + cw / 2, yBase + ch, [
      [0, sl.bg1],
      [1, sl.bg2],
    ], sl.bg1)
    traceRoundedRect(ctx, cx - cw / 2, yBase, cw, ch, 16)
    ctx.fill()

    ctx.fillStyle = 'rgba(0,0,0,0.14)'
    for (let r = 0; r < 3; r += 1) {
      traceRoundedRect(ctx, cx - 46, yBase + 16 + r * 10, 92, 4, 2)
      ctx.fill()
    }
    ctx.fillStyle = sl.stripe
    ctx.fillRect(cx - cw / 2, yBase + 56, cw, 10)

    ctx.fillStyle = sl.hero ? '#FFE4C8' : (sl.ink === '#1F1E1C' ? '#6B655D' : 'rgba(255,255,255,0.78)')
    ctx.font = `800 17px ${mono}`
    ctx.textAlign = 'center'
    ctx.fillText(String(sl.prefix || ''), cx, yBase + 98)
    ctx.fillStyle = sl.ink
    ctx.font = `900 23px ${mono}`
    ctx.fillText(String(sl.file || ''), cx, yBase + 132)
    ctx.fillStyle = sl.hero ? 'rgba(255,255,255,0.20)' : 'rgba(0,0,0,0.12)'
    traceRoundedRect(ctx, cx - 72, yBase + 154, 144, 38, 10)
    ctx.fill()
    ctx.fillStyle = sl.ink
    ctx.font = `800 20px ${sans}`
    ctx.fillText(String(sl.sub || ''), cx, yBase + 180)
    ctx.restore()
  })

  ctx.fillStyle = safeLinearGrad(ctx, dockX, deckBotY, dockX, 616, [
    [0, '#1E2832'],
    [1, '#12171D'],
  ], '#182028')
  traceRoundedRect(ctx, dockX, deckBotY - 2, dockW, 206, [6, 6, 26, 26])
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = '#9CC7E3'
  ctx.font = `800 19px ${mono}`
  ctx.textAlign = 'left'
  ctx.fillText(dockHeader, dockX + 34, deckBotY + 42)
  ctx.fillStyle = '#8EC49B'
  ctx.textAlign = 'right'
  ctx.fillText(dockRight, dockX + dockW - 34, deckBotY + 42)

  const pw = 136
  const pgap = 14
  const pStart = dockX + (dockW - (pw * ports.length + pgap * (ports.length - 1))) / 2
  ports.forEach((nm, i) => {
    const on = lt >= 0.45 + i * 0.22
    const px = pStart + i * (pw + pgap)
    const py = deckBotY + 66
    ctx.fillStyle = on ? 'rgba(127,166,136,0.14)' : 'rgba(255,255,255,0.04)'
    ctx.strokeStyle = on ? '#7FA688' : 'rgba(255,255,255,0.10)'
    ctx.lineWidth = 1.8
    traceRoundedRect(ctx, px, py, pw, 110, 16)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = on ? '#7FA688' : '#444B54'
    if (on) safeShadow(ctx, '#7FA688', 12)
    ctx.beginPath()
    ctx.arc(px + pw / 2, py + 24, 6, 0, Math.PI * 2)
    ctx.fill()
    clearShadow(ctx)

    ctx.fillStyle = '#090B0E'
    ctx.strokeStyle = on ? '#B8C6D4' : '#565E68'
    ctx.lineWidth = 2.5
    traceRoundedRect(ctx, px + 34, py + 44, pw - 68, 22, 11)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = on ? '#D9AA4C' : '#3A4048'
    traceRoundedRect(ctx, px + 46, py + 53, pw - 92, 4, 2)
    ctx.fill()
    ctx.fillStyle = on ? '#FAF6F0' : '#8A95A5'
    ctx.font = `800 20px ${mono}`
    ctx.textAlign = 'center'
    ctx.fillText(nm, px + pw / 2, py + 94)
  })

  ctx.fillStyle = '#C9C1B6'
  ctx.font = `800 24px ${sans}`
  ctx.textAlign = 'center'
  ctx.fillText(footer, W / 2, 686)
}

function draw3DShredder(ctx, _W, _H, lt, p, opts, sans, mono) {
  const kicker = String(opts.kicker || 'CONTEXT HYGIENE SHREDDER')
  const defaultBricks = [
    { x: 146, w: 184, t: '冗长规则', s: '500行', delay: 0.0 },
    { x: 356, w: 162, t: '多余钩子', s: '噪声', delay: 0.14 },
    { x: 544, w: 172, t: '重复插件', s: '冗余', delay: 0.28 },
  ]
  const bricks = Array.isArray(opts.bricks) && opts.bricks.length > 0
    ? opts.bricks.slice(0, 3).map((b, i) => ({ ...defaultBricks[i], ...b }))
    : defaultBricks
  const headline = String(opts.headline || '先删掉脚手架 · 裸跑最新模型')
  const cmds = String(opts.cmds || '/context   ·   /check   ·   反复出错再加回来')
  const outTitle = String(opts.outTitle || '✓ 极简纯净上下文 · 零污染')
  const outSub = String(opts.outSub || '“现代模型对规则脚手架的需求少得多”')

  const feedP = easeInOutCubic(clamp((p - 0.08) / 0.68))
  const cleanP = easeOutBack(clamp((p - 0.54) / 0.30))

  ctx.fillStyle = '#F5B37E'
  ctx.font = `800 22px ${mono}`
  ctx.textAlign = 'left'
  ctx.fillText(kicker, 52, 58)

  bricks.forEach((bk) => {
    const bp = clamp((feedP - bk.delay) / 0.65)
    const by = lerp(96, 326, bp)
    ctx.save()
    ctx.beginPath()
    ctx.rect(80, 70, 680, 260)
    ctx.clip()
    ctx.fillStyle = '#E06C5A'
    traceRoundedRect(ctx, bk.x, by - 10, bk.w, 84, 14)
    ctx.fill()
    ctx.fillStyle = safeLinearGrad(ctx, bk.x, by, bk.x, by + 82, [
      [0, '#B33B2E'],
      [1, '#7E231A'],
    ], '#9E332B')
    traceRoundedRect(ctx, bk.x, by, bk.w, 82, 14)
    ctx.fill()
    ctx.fillStyle = '#FAF6F0'
    ctx.font = `900 23px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText(String(bk.t || ''), bk.x + bk.w / 2, by + 38)
    ctx.fillStyle = '#F6C2B5'
    ctx.font = `700 18px ${sans}`
    ctx.fillText(String(bk.s || ''), bk.x + bk.w / 2, by + 64)
    ctx.restore()
  })

  const shX = 96
  const shY = 326
  const shW = 640
  const shH = 148
  ctx.fillStyle = '#EFEAE0'
  traceRoundedRect(ctx, shX, shY - 12, shW, 44, [20, 20, 4, 4])
  ctx.fill()
  ctx.fillStyle = '#0B0D10'
  traceRoundedRect(ctx, shX + 28, shY - 4, shW - 56, 26, 8)
  ctx.fill()
  for (let t = 0; t < 24; t += 1) {
    const tx = shX + 38 + ((t * 24 + lt * 80) % (shW - 76))
    ctx.fillStyle = '#6F7883'
    ctx.fillRect(tx, shY, 8, 18)
  }

  ctx.fillStyle = safeLinearGrad(ctx, shX, shY + 24, shX, shY + shH, [
    [0, '#2A3540'],
    [1, '#182028'],
  ], '#222B34')
  safeShadow(ctx, 'rgba(0,0,0,0.52)', 32, 0, 14)
  traceRoundedRect(ctx, shX, shY + 24, shW, shH - 24, [6, 6, 24, 24])
  ctx.fill()
  clearShadow(ctx)
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = '#FAF6F0'
  ctx.font = `900 30px ${sans}`
  ctx.textAlign = 'center'
  ctx.fillText(headline, shX + shW / 2, shY + 78)
  ctx.fillStyle = '#9CC7E3'
  ctx.font = `700 21px ${mono}`
  ctx.fillText(cmds, shX + shW / 2, shY + 116)

  if (cleanP > 0.01) {
    ctx.save()
    ctx.globalAlpha = clamp(cleanP * 2)
    const oy = 532 + (1 - cleanP) * -40
    for (let i = 0; i < 14; i += 1) {
      ctx.fillStyle = 'rgba(196,77,52,0.35)'
      ctx.fillRect(shX + 80 + i * 36, 478 + ((lt * 70 + i * 23) % 44), 6, 18)
    }
    ctx.fillStyle = '#182A20'
    ctx.strokeStyle = '#7FA688'
    ctx.lineWidth = 2.5
    safeShadow(ctx, 'rgba(127,166,136,0.35)', 24)
    traceRoundedRect(ctx, 166, oy, 500, 128, 22)
    ctx.fill()
    ctx.stroke()
    clearShadow(ctx)
    ctx.fillStyle = '#8EC49B'
    ctx.font = `900 30px ${sans}`
    ctx.textAlign = 'center'
    ctx.fillText(outTitle, 416, oy + 54)
    ctx.fillStyle = '#CFE3D5'
    ctx.font = `700 22px ${sans}`
    ctx.fillText(outSub, 416, oy + 96)
    ctx.restore()
  }

  // 右侧玻璃柱状噪声计量表
  const gx = 782
  const gy = 112
  const gw = 98
  const gh = 544
  const fromPct = Number.isFinite(Number(opts.fromPct)) ? Number(opts.fromPct) : 92
  const toPct = Number.isFinite(Number(opts.toPct)) ? Number(opts.toPct) : 18
  const pct = Math.round(lerp(fromPct, toPct, easeOutCubic(clamp((p - 0.12) / 0.65))))
  ctx.fillStyle = 'rgba(255,255,255,0.06)'
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'
  ctx.lineWidth = 2
  traceRoundedRect(ctx, gx, gy, gw, gh, 49)
  ctx.fill()
  ctx.stroke()

  const fillH = Math.max(24, (gh - 24) * (clamp(pct, 0, 100) / 100))
  const col = pct > 45 ? '#C44D34' : '#6FA07B'
  ctx.fillStyle = safeLinearGrad(ctx, gx, 0, gx + gw, 0, [
    [0, col],
    [0.45, pct > 45 ? '#EB8068' : '#9ED4AA'],
    [1, col],
  ], col)
  traceRoundedRect(ctx, gx + 12, gy + gh - 12 - fillH, gw - 24, fillH, 37)
  ctx.fill()

  ctx.fillStyle = '#FAF6F0'
  ctx.font = `900 30px ${mono}`
  ctx.textAlign = 'center'
  ctx.fillText(`${pct}%`, gx + gw / 2, gy - 18)
  ctx.fillStyle = pct > 45 ? '#F5A190' : '#8EC49B'
  ctx.font = `800 20px ${sans}`
  ctx.fillText(pct > 45 ? '噪声污染' : '纯净 ✓', gx + gw / 2, gy + gh + 34)
}

function draw3DMagneticMerge(ctx, W, _H, lt, p, opts, sans, mono) {
  const leftK = String(opts.leftK || 'AGENT A')
  const leftM = String(opts.leftM || 'Builder')
  const rightK = String(opts.rightK || 'AGENT B')
  const rightM = String(opts.rightM || 'Verifier')
  const coreTitle = String(opts.coreTitle || 'Core Engine')
  const coreSub = String(opts.coreSub || '单核自主闭环 ✓')

  const snap = easeInOutCubic(clamp((p - 0.14) / 0.42))
  const fused = p >= 0.54
  const fuseP = easeOutBack(clamp((p - 0.52) / 0.30))
  const cx = W / 2
  const cy = Number.isFinite(Number(opts.cy)) ? Number(opts.cy) : 340

  ctx.fillStyle = safeRadialGrad(ctx, cx, cy + 168, 30, cx, cy + 168, 330, [
    [0, 'rgba(0,0,0,0.65)'],
    [1, 'rgba(0,0,0,0)'],
  ], 'rgba(0,0,0,0.3)')
  traceEllipse(ctx, cx, cy + 168, 320, 32)
  ctx.fill()

  const drawCube = (x, y, w, h, d, topC, sideC, frontC, borderC, kTxt, mTxt) => {
    ctx.save()
    safeTranslate(ctx, x, y)
    ctx.fillStyle = topC
    ctx.beginPath()
    ctx.moveTo(-w / 2, -h / 2)
    ctx.lineTo(-w / 2 + d, -h / 2 - d)
    ctx.lineTo(w / 2 + d, -h / 2 - d)
    ctx.lineTo(w / 2, -h / 2)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = sideC
    ctx.beginPath()
    ctx.moveTo(w / 2, -h / 2)
    ctx.lineTo(w / 2 + d, -h / 2 - d)
    ctx.lineTo(w / 2 + d, h / 2 - d)
    ctx.lineTo(w / 2, h / 2)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = frontC
    ctx.strokeStyle = borderC
    ctx.lineWidth = 2.5
    traceRoundedRect(ctx, -w / 2, -h / 2, w, h, 18)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#FAF6F0'
    ctx.font = `800 21px ${mono}`
    ctx.textAlign = 'center'
    ctx.fillText(kTxt, 0, -18)
    ctx.font = `900 34px ${sans}`
    ctx.fillText(mTxt, 0, 28)
    ctx.restore()
  }

  if (!fused) {
    const sep = lerp(225, 118, snap)
    for (let k = -1; k <= 1; k += 1) {
      ctx.strokeStyle = `rgba(246,162,121,${0.35 + 0.45 * snap})`
      ctx.lineWidth = 2.5
      safeSetLineDash(ctx, [7, 7])
      ctx.beginPath()
      ctx.moveTo(cx - sep + 100, cy + k * 34)
      safeQuadTo(ctx, cx, cy + k * 64 + Math.sin(lt * 16 + k) * 10, cx + sep - 100, cy + k * 34)
      ctx.stroke()
    }
    safeSetLineDash(ctx, [])
    drawCube(cx - sep, cy, 224, 210, 26, '#4A6980', '#1A2A36', '#263B4D', '#8FB6CF', leftK, leftM)
    drawCube(cx + sep, cy, 224, 210, 26, '#E3A772', '#7C4C25', '#B5723D', '#F6C89F', rightK, rightM)
  } else {
    const rp = easeOutQuart(clamp((p - 0.52) / 0.38))
    ctx.strokeStyle = `rgba(246,162,121,${0.85 * (1 - rp)})`
    ctx.lineWidth = 6 * (1 - rp * 0.6)
    ctx.beginPath()
    ctx.arc(cx, cy, 90 + rp * 260, 0, Math.PI * 2)
    ctx.stroke()

    ctx.save()
    safeTranslate(ctx, cx, cy)
    safeScale(ctx, 0.90 + 0.10 * fuseP, 0.90 + 0.10 * fuseP)
    const w = 440
    const h = 250
    const d = 30
    ctx.fillStyle = '#FAF6EE'
    ctx.beginPath()
    ctx.moveTo(-w / 2, -h / 2)
    ctx.lineTo(-w / 2 + d, -h / 2 - d)
    ctx.lineTo(w / 2 + d, -h / 2 - d)
    ctx.lineTo(w / 2, -h / 2)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = '#BFB7A8'
    ctx.beginPath()
    ctx.moveTo(w / 2, -h / 2)
    ctx.lineTo(w / 2 + d, -h / 2 - d)
    ctx.lineTo(w / 2 + d, h / 2 - d)
    ctx.lineTo(w / 2, h / 2)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = safeLinearGrad(ctx, -w / 2, -h / 2, w / 2, h / 2, [
      [0, '#F4EFE6'],
      [1, '#DED6C7'],
    ], '#EAE3D6')
    traceRoundedRect(ctx, -w / 2, -h / 2, w, h, 28)
    ctx.fill()
    ctx.fillStyle = '#14181E'
    traceRoundedRect(ctx, -w / 2 + 26, -h / 2 + 26, w - 52, h - 52, 18)
    ctx.fill()
    ctx.fillStyle = '#F6A279'
    safeShadow(ctx, 'rgba(246,162,121,0.65)', 24)
    ctx.font = `900 46px ${mono}`
    ctx.textAlign = 'center'
    ctx.fillText(coreTitle, 0, -4)
    clearShadow(ctx)
    ctx.fillStyle = '#8EC49B'
    ctx.font = `800 26px ${sans}`
    ctx.fillText(coreSub, 0, 48)
    ctx.restore()
  }
}

function draw3DOrchestratorMatrix(ctx, W, _H, lt, p, opts, sans, mono) {
  const cx = W / 2
  const originY = Number.isFinite(Number(opts.originY)) ? Number(opts.originY) : 474
  const tile = Number.isFinite(Number(opts.tile)) ? Number(opts.tile) : 94
  const orchLabel = String(opts.orchLabel || 'YOU · Orchestrator')
  const orchY = Number.isFinite(Number(opts.orchY)) ? Number(opts.orchY) : 114
  const cos30 = 0.8660254
  const sin30 = 0.5
  const iso = (gx, gy, gz) => ({
    x: cx + (gx - gy) * cos30 * tile,
    y: originY + (gx + gy) * sin30 * tile - gz,
  })

  const defaultHeroes = {
    '0,2': { num: '01', sym: 'Ar', lbl: '架构设计', targetH: 72, delay: 0.08, top: '#334C5E', left: '#213340', right: '#182630', ink: '#E6F0F7', rim: '#8FB6CF' },
    '1,1': { num: '02', sym: 'Dv', lbl: '云端开发', targetH: 88, delay: 0.16, top: '#453A33', left: '#2D2520', right: '#211B18', ink: '#F5ECE2', rim: '#D4A06A' },
    '2,2': { num: '03', sym: 'Pr', lbl: '自动审 PR', targetH: 64, delay: 0.24, top: '#2E4639', left: '#1F3127', right: '#16241C', ink: '#E3F2E8', rim: '#7FA688' },
    '3,0': { num: '04', sym: 'Vf', lbl: '自动自检', targetH: 132, delay: 0.32, top: '#F3EDE2', left: '#DDD4C5', right: '#C6BCAE', ink: '#1F1E1C', rim: '#C44D34' },
  }
  const heroes = (opts.heroes && typeof opts.heroes === 'object' && !Array.isArray(opts.heroes))
    ? opts.heroes
    : defaultHeroes

  const orchPop = easeOutBack(clamp(p / 0.25))
  ctx.save()
  safeTranslate(ctx, cx, orchY)
  safeScale(ctx, 0.86 + 0.14 * orchPop, 0.86 + 0.14 * orchPop)
  ctx.fillStyle = '#181C21'
  ctx.strokeStyle = 'rgba(244,239,230,0.78)'
  ctx.lineWidth = 2.5
  traceRoundedRect(ctx, -174, -30, 348, 60, 30)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#F6A279'
  ctx.beginPath()
  ctx.arc(-140, 0, 7, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#FAF6F0'
  ctx.font = `800 26px ${mono}`
  ctx.textAlign = 'center'
  ctx.fillText(orchLabel, 12, 9)
  ctx.restore()

  const cols = 4
  const rows = 4
  const cells = []
  const arcTargets = []
  for (let gx = 0; gx < cols; gx += 1) {
    for (let gy = 0; gy < rows; gy += 1) {
      cells.push({ gx, gy, depth: gx + gy })
    }
  }
  cells.sort((a, b) => a.depth - b.depth)

  const drawFace = (pts, fill, stroke) => {
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = 1.2
      ctx.stroke()
    }
  }

  for (const cell of cells) {
    const hero = heroes[`${cell.gx},${cell.gy}`]
    const baseH = 26
    const g0 = cell.gx - cols / 2
    const g1 = cell.gy - rows / 2
    const s = 0.88
    let h = baseH
    let rise = 0
    if (hero) {
      rise = easeOutBack(clamp((p - (hero.delay ?? 0.1)) / 0.38))
      h = baseH + (hero.targetH ?? 80) * rise
    }
    const xA = g0 + (1 - s) / 2
    const xB = g0 + 1 - (1 - s) / 2
    const yA = g1 + (1 - s) / 2
    const yB = g1 + 1 - (1 - s) / 2

    if (hero && rise > 0.08) {
      const pxA = g0 + 0.02
      const pxB = g0 + 0.98
      const pyA = g1 + 0.02
      const pyB = g1 + 0.98
      drawFace([iso(pxA, pyB, 0), iso(pxB, pyB, 0), iso(pxB, pyB, 9), iso(pxA, pyB, 9)], 'rgba(235,238,242,0.82)')
      drawFace([iso(pxB, pyA, 0), iso(pxB, pyB, 0), iso(pxB, pyB, 9), iso(pxB, pyA, 9)], 'rgba(200,206,214,0.65)')
    }
    const b00 = iso(xA, yA, 0)
    const b10 = iso(xB, yA, 0)
    const b11 = iso(xB, yB, 0)
    const b01 = iso(xA, yB, 0)
    const t00 = iso(xA, yA, h)
    const t10 = iso(xB, yA, h)
    const t11 = iso(xB, yB, h)
    const t01 = iso(xA, yB, h)
    drawFace([b01, b11, t11, t01], hero ? hero.left : '#262729', 'rgba(0,0,0,0.28)')
    drawFace([b10, b11, t11, t10], hero ? hero.right : '#1D1E20', 'rgba(0,0,0,0.34)')
    drawFace([t00, t10, t11, t01], hero ? hero.top : '#3B3C3E', hero ? hero.rim : 'rgba(255,255,255,0.06)')

    if (hero && rise > 0.15) {
      const tc = iso((xA + xB) / 2, (yA + yB) / 2, h)
      arcTargets.push({ x: tc.x, y: tc.y, col: hero.rim || '#F6A279', delay: hero.delay ?? 0.1 })
      ctx.save()
      const vx = (t10.x - t00.x) / 2
      const vy = (t10.y - t00.y) / 2
      const ux = (t01.x - t00.x) / 2
      const uy = (t01.y - t00.y) / 2
      safeTransform(ctx, vx / 46, vy / 46, ux / 46, uy / 46, tc.x, tc.y)
      ctx.fillStyle = hero.ink === '#1F1E1C' ? '#9E332B' : 'rgba(255,255,255,0.58)'
      ctx.font = `800 13px ${mono}`
      ctx.textAlign = 'left'
      ctx.fillText(String(hero.num || ''), -34, -22)
      ctx.fillStyle = hero.ink || '#FAF6F0'
      ctx.font = `900 34px ${mono}`
      ctx.textAlign = 'center'
      ctx.fillText(String(hero.sym || ''), 0, 8)
      ctx.fillStyle = hero.ink === '#1F1E1C' ? '#5C564E' : 'rgba(255,255,255,0.82)'
      ctx.font = `800 15px ${sans}`
      ctx.fillText(String(hero.lbl || ''), 0, 30)
      ctx.restore()
    }
  }

  arcTargets.forEach((tg, i) => {
    const ap = easeOutQuart(clamp((p - tg.delay - 0.08) / 0.34))
    if (ap <= 0.01) return
    const sx = cx
    const sy = orchY + 30
    const mx = lerp(sx, tg.x, 0.5) + (tg.x < sx ? -36 : 36)
    const my = Math.min(sy, tg.y) - 24
    ctx.save()
    ctx.strokeStyle = 'rgba(216,232,240,0.80)'
    ctx.lineWidth = 2.6
    ctx.beginPath()
    ctx.moveTo(sx, sy)
    const steps = 28
    const maxS = Math.max(1, Math.floor(steps * ap))
    for (let k = 1; k <= maxS; k += 1) {
      const u = k / steps
      const bx = (1 - u) * (1 - u) * sx + 2 * (1 - u) * u * mx + u * u * tg.x
      const by = (1 - u) * (1 - u) * sy + 2 * (1 - u) * u * my + u * u * tg.y
      ctx.lineTo(bx, by)
    }
    ctx.stroke()
    if (ap > 0.65) {
      const bt = (lt * 0.95 + i * 0.24) % 1
      const bx = (1 - bt) * (1 - bt) * sx + 2 * (1 - bt) * bt * mx + bt * bt * tg.x
      const by = (1 - bt) * (1 - bt) * sy + 2 * (1 - bt) * bt * my + bt * bt * tg.y
      ctx.fillStyle = '#FFFFFF'
      safeShadow(ctx, tg.col, 12)
      ctx.beginPath()
      ctx.arc(bx, by, 6, 0, Math.PI * 2)
      ctx.fill()
      clearShadow(ctx)
    }
    ctx.restore()
  })
}

const VALID_3D_VARIANTS = new Set(['hardware', 'scanner', 'dock', 'shredder', 'merge', 'matrix'])

export function drawCode2Video3DBlock(ctx, scene, localT, duration, layout, surface, stylePack) {
  const props = scene?.props || {}
  const rawVariant = typeof props.variant === 'string' ? props.variant.trim().toLowerCase() : 'hardware'
  const variant = VALID_3D_VARIANTS.has(rawVariant) ? rawVariant : 'hardware'
  const { unit, safeLeft, safeTop, contentW, contentBottom, width, height } = layout
  const sans = stylePack?.typography?.sans || '"PingFang SC", sans-serif'
  const mono = stylePack?.typography?.mono || '"SF Mono", monospace'
  const terracotta = stylePack?.palette?.terracotta || '#C26D53'

  if (surface?.id === 'charcoal') {
    drawEmberStarfield(ctx, width, height, localT, 20261221)
  }

  // 紧凑顶部标题区（位于安全区内，为 3D 视窗留出充裕空间）
  let bodyTop = safeTop
  const kicker = String(props.kicker || '').trim()
  const headline = String(scene?.headline || props.headline || '').trim()
  if (kicker) {
    const kFont = Math.round(20 * unit)
    const pillH = Math.round(36 * unit)
    ctx.save()
    ctx.font = `700 ${kFont}px ${mono}`
    const kw = Math.min(contentW, Math.ceil(ctx.measureText(kicker.toUpperCase()).width + 32 * unit))
    traceRoundedRect(ctx, safeLeft, bodyTop, kw, pillH, Math.round(9 * unit))
    ctx.fillStyle = terracotta
    ctx.fill()
    ctx.fillStyle = '#F8F4EC'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(kicker.toUpperCase(), safeLeft + Math.round(16 * unit), bodyTop + pillH / 2)
    ctx.restore()
    bodyTop += pillH + Math.round(16 * unit)
  }

  if (headline) {
    const headFont = Math.round((layout.isLandscape ? 42 : 46) * unit)
    const headLineH = Math.round(headFont * 1.22)
    ctx.save()
    ctx.font = `800 ${headFont}px ${sans}`
    ctx.fillStyle = surface.textPrimary
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    const lines = wrapTextLocal(ctx, headline, contentW, layout.isLandscape ? 1 : 2)
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i], safeLeft, bodyTop + i * headLineH)
    }
    ctx.restore()
    bodyTop += lines.length * headLineH + Math.round(16 * unit)
  }

  const bodyH = Math.max(Math.round(180 * unit), contentBottom - bodyTop - Math.round(10 * unit))
  const VW = 932
  const VH = 740
  const scale = Math.min(contentW / VW, bodyH / VH)
  const drawW = VW * scale
  const drawH = VH * scale
  const vx = safeLeft + (contentW - drawW) / 2
  const vy = bodyTop + (bodyH - drawH) / 2
  const progress = clamp(duration > 0 ? localT / duration : 0, 0, 1)

  ctx.save()
  // 严格裁剪在正文安全区内，绝不溢出到字幕区
  ctx.beginPath()
  ctx.rect(safeLeft, bodyTop, contentW, bodyH)
  ctx.clip()

  safeTranslate(ctx, vx, vy)
  safeScale(ctx, scale, scale)
  ctx.textBaseline = 'alphabetic'

  switch (variant) {
    case 'scanner':
      draw3DScannerGate(ctx, VW, VH, localT, progress, props, sans, mono)
      break
    case 'dock':
      draw3DCartridgeDock(ctx, VW, VH, localT, progress, props, sans, mono)
      break
    case 'shredder':
      draw3DShredder(ctx, VW, VH, localT, progress, props, sans, mono)
      break
    case 'merge':
      draw3DMagneticMerge(ctx, VW, VH, localT, progress, props, sans, mono)
      break
    case 'matrix':
      draw3DOrchestratorMatrix(ctx, VW, VH, localT, progress, props, sans, mono)
      break
    case 'hardware':
    default:
      draw3DDualFanHardware(ctx, VW, VH, localT, progress, props, sans, mono)
      break
  }
  ctx.restore()

  return {
    variant,
    viewportBounds: {
      x: vx,
      y: vy,
      w: drawW,
      h: drawH,
      bottomY: vy + drawH,
    },
  }
}

/* ============================================================================
 * 4. Template 7: Floating Dark Glass Terminal + Progressive Chips (`terminal-broll`)
 * ============================================================================ */

function normalizeTerminalCommands(props) {
  const raw = Array.isArray(props.commands) && props.commands.length > 0
    ? props.commands
    : (Array.isArray(props.terminalLines) && props.terminalLines.length > 0 ? props.terminalLines : null)
  if (!raw) {
    return [
      { prompt: '$', text: 'run benchmark --samples 10 --deterministic', tone: 'cmd' },
      { prompt: '>', text: 'checking latency & cache hits across pipeline...', tone: 'muted' },
      { prompt: '✓', text: '7/10 passed on first run · zero regressions', tone: 'pass' },
    ]
  }
  return raw.slice(0, 8).map((item) => {
    if (typeof item === 'string') return { prompt: '$', text: item, tone: 'cmd' }
    return {
      prompt: String(item?.prompt ?? '$'),
      text: String(item?.text ?? ''),
      tone: String(item?.tone ?? 'cmd'),
    }
  })
}

function normalizeTerminalChips(props) {
  const raw = Array.isArray(props.chips) && props.chips.length > 0 ? props.chips : null
  if (!raw) {
    return [
      { label: '执行状态', value: '实时监控中', tone: 'mist' },
      { label: '关键指标', value: '零报错通过', tone: 'sage' },
      { label: '复现环境', value: '确定性回放', tone: 'sand' },
    ]
  }
  return raw.slice(0, 3).map((chip) => ({
    label: String(chip?.label ?? '状态'),
    value: String(chip?.value ?? ''),
    tone: String(chip?.tone ?? 'mist'),
  }))
}

const CHIP_TONE_COLORS = Object.freeze({
  red: '#C44D34',
  terracotta: '#C26D53',
  sage: '#7FA688',
  pass: '#7FA688',
  mist: '#769FB8',
  sand: '#D4A06A',
  ochre: '#C69850',
})

export function drawTerminalBrollBlock(ctx, scene, localT, duration, layout, surface, stylePack) {
  const props = scene?.props || {}
  const { unit, safeLeft, safeTop, contentW, contentBottom, width, height } = layout
  const sans = stylePack?.typography?.sans || '"PingFang SC", sans-serif'
  const mono = stylePack?.typography?.mono || '"SF Mono", monospace'
  const safeDur = Math.max(0.5, Number(duration) || 3.5)

  if (surface?.id === 'charcoal') {
    drawEmberStarfield(ctx, width, height, localT, 20261229)
  }

  let cursorY = safeTop
  const headline = String(scene?.headline || props.headline || '').trim()
  if (headline) {
    const headFont = Math.round((layout.isLandscape ? 42 : 48) * unit)
    const headLineH = Math.round(headFont * 1.22)
    ctx.save()
    ctx.font = `800 ${headFont}px ${sans}`
    ctx.fillStyle = surface.textPrimary
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    const lines = wrapTextLocal(ctx, headline, contentW, layout.isLandscape ? 1 : 2)
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i], safeLeft, cursorY + i * headLineH)
    }
    ctx.restore()
    cursorY += lines.length * headLineH + Math.round(20 * unit)
  }

  const chips = normalizeTerminalChips(props)
  const chipH = Math.round((layout.isLandscape ? 92 : 108) * unit)
  const chipGap = Math.round(18 * unit)
  const totalAvailH = Math.max(Math.round(220 * unit), contentBottom - cursorY - Math.round(8 * unit))
  const termH = Math.max(Math.round(140 * unit), totalAvailH - chipH - chipGap)
  const termX = safeLeft
  const termY = cursorY
  const termW = contentW
  const termR = Math.round(22 * unit)

  // .floating-viewport 无框暗玻璃终端窗口
  const winEnter = easeOutCubic(clamp(localT / 0.35))
  const winOffsetY = Math.round((1 - winEnter) * 18 * unit)

  ctx.save()
  ctx.globalAlpha = 0.8 + 0.2 * winEnter
  safeShadow(ctx, 'rgba(0, 0, 0, 0.54)', Math.round(32 * unit), 0, Math.round(16 * unit))
  traceRoundedRect(ctx, termX, termY + winOffsetY, termW, termH, termR)
  ctx.fillStyle = 'rgba(18, 20, 24, 0.96)'
  ctx.fill()
  clearShadow(ctx)

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
  ctx.lineWidth = Math.max(1, 1.5 * unit)
  ctx.stroke()

  // 顶部标题栏 + macOS 三色圆点 + 实时 Mini EQ
  const barH = Math.round(52 * unit)
  traceRoundedRect(ctx, termX, termY + winOffsetY, termW, barH, [termR, termR, 0, 0])
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)'
  ctx.fill()

  const dotColors = ['#E06C5A', '#D4A06A', '#7FA688']
  const dotY = termY + winOffsetY + barH / 2
  for (let i = 0; i < 3; i += 1) {
    ctx.fillStyle = dotColors[i]
    ctx.beginPath()
    ctx.arc(termX + Math.round((28 + i * 22) * unit), dotY, Math.round(6.5 * unit), 0, Math.PI * 2)
    ctx.fill()
  }

  const termTitle = String(props.windowTitle || 'terminal · live session')
  ctx.fillStyle = 'rgba(244, 239, 230, 0.68)'
  ctx.font = `700 ${Math.round(20 * unit)}px ${mono}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(termTitle, termX + termW / 2, dotY)

  const eqW = Math.round(112 * unit)
  const eqH = Math.round(22 * unit)
  drawMiniEq(ctx, termX + termW - eqW - Math.round(22 * unit), dotY - eqH / 2, eqW, eqH, localT, safeDur, false)

  // 逐字符确定性打字动画（针对 5–8 行实测日志自适应字号与行距，让暗玻璃终端饱满真实）
  const commands = normalizeTerminalCommands(props)
  const totalCharsAll = commands.reduce((sum, item) => sum + item.text.length, 0)
  const typingWindow = Math.max(0.4, safeDur * 0.78)
  const typedBudget = Math.floor(clamp(localT / typingWindow, 0, 1) * totalCharsAll)
  let remaining = typedBudget
  let typedTotal = 0

  const lineCount = Math.max(1, commands.length)
  const innerPadTop = Math.round(28 * unit)
  const innerPadBot = Math.round(24 * unit)
  const availCodeH = Math.max(Math.round(100 * unit), termH - barH - innerPadTop - innerPadBot)
  const targetFontBase = lineCount >= 5 ? (layout.isLandscape ? 23 : 24) : (layout.isLandscape ? 25 : 26)
  const codeFont = Math.round(targetFontBase * unit)
  const idealLineH = Math.round((lineCount >= 5 ? 46 : 48) * unit)
  const fittedLineH = Math.floor(availCodeH / lineCount)
  const codeLineH = Math.max(Math.round(codeFont * 1.48), Math.min(Math.round(52 * unit), Math.max(idealLineH, Math.min(Math.round(54 * unit), fittedLineH))))
  const totalCodeH = lineCount * codeLineH
  const extraCenterOffset = availCodeH > totalCodeH + Math.round(28 * unit)
    ? Math.round((availCodeH - totalCodeH) * 0.28)
    : 0
  let lineY = termY + winOffsetY + barH + innerPadTop + extraCenterOffset
  const maxCodeY = termY + winOffsetY + termH - innerPadBot

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.font = `600 ${codeFont}px ${mono}`

  let cursorDrawn = false
  const blinkOn = Math.floor(localT * 3) % 2 === 0

  for (let i = 0; i < commands.length; i += 1) {
    if (lineY + codeFont > maxCodeY) break
    const cmd = commands[i]
    const visibleLen = Math.min(cmd.text.length, Math.max(0, remaining))
    const showLine = i === 0 || remaining > 0 || typedBudget >= totalCharsAll
    if (!showLine) break

    const visibleText = cmd.text.slice(0, visibleLen)
    remaining -= cmd.text.length
    typedTotal += visibleLen

    const isInfoPrompt = cmd.prompt === '>' && cmd.tone === 'muted'
    const promptColor = cmd.tone === 'pass' || cmd.prompt === '✓'
      ? '#7FA688'
      : (cmd.tone === 'warn' ? '#E06C5A' : (isInfoPrompt ? '#769FB8' : '#E8B968'))
    const textColor = cmd.tone === 'pass'
      ? '#9ED4AA'
      : (cmd.tone === 'muted' ? '#A6B4C2' : (cmd.tone === 'warn' ? '#F5A190' : '#F4EFE6'))

    const px = termX + Math.round(28 * unit)
    ctx.fillStyle = promptColor
    ctx.fillText(cmd.prompt, px, lineY)

    const textX = px + Math.round(32 * unit)
    const maxLineW = termW - Math.round(88 * unit)
    const displayLine = wrapTextLocal(ctx, visibleText, maxLineW, 1)[0] || ''
    ctx.fillStyle = textColor
    ctx.fillText(displayLine, textX, lineY)

    const isActiveLine = !cursorDrawn && (visibleLen < cmd.text.length || i === commands.length - 1)
    if (isActiveLine) {
      cursorDrawn = true
      if (blinkOn) {
        const curX = textX + ctx.measureText(displayLine).width + Math.round(4 * unit)
        ctx.fillStyle = '#F6A279'
        ctx.fillRect(curX, lineY + Math.round(2 * unit), Math.round(12 * unit), Math.round(codeFont * 0.96))
      }
    }

    lineY += codeLineH
  }
  ctx.restore()

  // 底部 2–3 张状态芯片：0.2s 柔和入场（杜绝 300px 空白空洞！），并按 cue / 节拍依次点亮
  const chipsY = termY + termH + chipGap
  const chipEnter = easeOutCubic(clamp((localT - 0.08) / 0.22))
  const cueTimes = Array.isArray(scene?.localCuePoints) && scene.localCuePoints.length >= chips.length
    ? scene.localCuePoints.slice(0, chips.length).map(c => Number(c?.atSec) || 0)
    : chips.map((_, i) => 0.25 + (i * (safeDur * 0.65)) / Math.max(1, chips.length))

  let activeChipIndex = 0
  for (let i = 0; i < cueTimes.length; i += 1) {
    if (localT >= cueTimes[i] - 1e-6) activeChipIndex = i
  }

  const gapX = Math.round(16 * unit)
  const chipW = Math.floor((contentW - gapX * (chips.length - 1)) / chips.length)

  for (let i = 0; i < chips.length; i += 1) {
    const ch = chips[i]
    const cx = safeLeft + i * (chipW + gapX)
    const lit = localT >= cueTimes[i] - 1e-6
    const accent = CHIP_TONE_COLORS[ch.tone] || '#769FB8'
    const lift = Math.round((1 - chipEnter) * 14 * unit)

    ctx.save()
    ctx.globalAlpha = 0.25 + 0.75 * chipEnter
    traceRoundedRect(ctx, cx, chipsY + lift, chipW, chipH, Math.round(16 * unit))
    ctx.fillStyle = lit ? 'rgba(30, 34, 40, 0.96)' : 'rgba(24, 26, 30, 0.82)'
    ctx.fill()
    ctx.lineWidth = lit ? Math.max(2, 2.2 * unit) : Math.max(1, 1.2 * unit)
    ctx.strokeStyle = lit ? accent : 'rgba(255, 255, 255, 0.12)'
    ctx.stroke()

    // 状态灯
    ctx.fillStyle = lit ? accent : '#565E68'
    if (lit) safeShadow(ctx, accent, 10)
    ctx.beginPath()
    ctx.arc(cx + Math.round(22 * unit), chipsY + lift + Math.round(28 * unit), Math.round(5.5 * unit), 0, Math.PI * 2)
    ctx.fill()
    clearShadow(ctx)

    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle = lit ? '#CBC2B3' : '#8E867A'
    ctx.font = `700 ${Math.round(19 * unit)}px ${sans}`
    ctx.fillText(wrapTextLocal(ctx, ch.label, chipW - Math.round(54 * unit), 1)[0] || '', cx + Math.round(38 * unit), chipsY + lift + Math.round(18 * unit))

    ctx.fillStyle = lit ? '#F8F4EC' : '#A39D94'
    ctx.font = `800 ${Math.round(24 * unit)}px ${mono}`
    ctx.fillText(wrapTextLocal(ctx, ch.value, chipW - Math.round(36 * unit), 1)[0] || '', cx + Math.round(20 * unit), chipsY + lift + Math.round(54 * unit))
    ctx.restore()
  }

  return {
    terminalBounds: { x: termX, y: termY, w: termW, h: termH, bottomY: termY + termH },
    chipsBounds: { x: safeLeft, y: chipsY, w: contentW, h: chipH, bottomY: chipsY + chipH },
    chipsCount: chips.length,
    typedChars: typedTotal,
    activeChipIndex,
  }
}

/* ============================================================================
 * 5. Template 8: Full-Screen Typographic Divider (`divider-beat`)
 * ============================================================================ */

export function drawDividerBeatBlock(ctx, scene, localT, duration, layout, surface, stylePack) {
  const props = scene?.props || {}
  const { unit, safeLeft, safeTop, contentW, contentBottom, width, height } = layout
  const sans = stylePack?.typography?.sans || '"PingFang SC", sans-serif'
  const mono = stylePack?.typography?.mono || '"SF Mono", monospace'
  const terracotta = stylePack?.palette?.terracotta || '#C26D53'
  const ochre = stylePack?.palette?.ochre || '#C69850'

  if (surface?.id === 'charcoal') {
    drawEmberStarfield(ctx, width, height, localT, 20261231)
  }

  const enter = easeOutCubic(clamp(localT / 0.42))
  const sweep = easeOutCubic(clamp((localT - 0.12) / 0.48))
  const kicker = String(props.kicker || scene?.role || 'CHAPTER').trim().toUpperCase()
  const headline = String(scene?.headline || props.headline || '核心转折').trim()
  const accentWord = String(props.accentWord || '').trim()
  const subline = String(props.subline || '').trim()

  const centerX = safeLeft + contentW / 2
  const centerY = safeTop + (contentBottom - safeTop) * 0.46
  const dy = Math.round((1 - enter) * 20 * unit)

  ctx.save()
  ctx.globalAlpha = 0.72 + 0.28 * enter
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // 顶部小号 Mono Kicker
  ctx.fillStyle = surface?.id === 'charcoal' ? ochre : terracotta
  ctx.font = `700 ${Math.round(22 * unit)}px ${mono}`
  ctx.fillText(kicker, centerX, centerY - Math.round(112 * unit) + dy)

  // 主标题（支持双色高亮 accentWord）
  const mainFontSize = Math.round((layout.isLandscape ? 68 : 66) * unit)
  const mainLineH = Math.round(mainFontSize * 1.32)
  ctx.font = `900 ${mainFontSize}px ${sans}`
  const mainLines = wrapTextLocal(ctx, headline, contentW * 0.92, 2)
  const blockStartY = centerY - ((mainLines.length - 1) * mainLineH) / 2 + dy

  for (let i = 0; i < mainLines.length; i += 1) {
    const line = mainLines[i]
    const ly = blockStartY + i * mainLineH
    if (accentWord && line.includes(accentWord)) {
      const idx = line.indexOf(accentWord)
      const before = line.slice(0, idx)
      const after = line.slice(idx + accentWord.length)
      const totalW = ctx.measureText(line).width
      let cx = centerX - totalW / 2
      ctx.textAlign = 'left'
      if (before) {
        ctx.fillStyle = surface.textPrimary
        ctx.fillText(before, cx, ly)
        cx += ctx.measureText(before).width
      }
      ctx.fillStyle = surface?.id === 'charcoal' ? '#F6A279' : '#9E332B'
      ctx.fillText(accentWord, cx, ly)
      cx += ctx.measureText(accentWord).width
      if (after) {
        ctx.fillStyle = surface.textPrimary
        ctx.fillText(after, cx, ly)
      }
      ctx.textAlign = 'center'
    } else {
      ctx.fillStyle = surface.textPrimary
      ctx.fillText(line, centerX, ly)
    }
  }

  // 横扫莫兰迪细下划线
  const underlineW = Math.round(Math.min(contentW * 0.56, 460 * unit) * sweep)
  const underlineY = blockStartY + mainLines.length * mainLineH * 0.5 + Math.round(44 * unit)
  if (underlineW > 4) {
    traceRoundedRect(ctx, centerX - underlineW / 2, underlineY, underlineW, Math.round(5 * unit), Math.round(3 * unit))
    ctx.fillStyle = surface?.id === 'charcoal' ? ochre : terracotta
    ctx.fill()
  }

  // 可选副标题
  if (subline) {
    ctx.fillStyle = surface.textSecondary
    ctx.font = `600 ${Math.round(30 * unit)}px ${sans}`
    const subLines = wrapTextLocal(ctx, subline, contentW * 0.84, 2)
    for (let i = 0; i < subLines.length; i += 1) {
      ctx.fillText(subLines[i], centerX, underlineY + Math.round(44 * unit) + i * Math.round(42 * unit))
    }
  }
  ctx.restore()

  // 底部克制莫兰迪丝带波（保持留白与呼吸感，严格在 contentBottom 之上）
  const waveH = Math.round(56 * unit)
  const waveY = Math.min(contentBottom - waveH - Math.round(12 * unit), underlineY + Math.round(124 * unit))
  if (waveY + waveH <= contentBottom) {
    drawRibbonWave(ctx, safeLeft + contentW * 0.16, waveY, contentW * 0.68, waveH, localT)
  }

  return {
    dividerSurface: surface?.id || 'paper',
    accentWord: accentWord || null,
    durationSec: duration,
  }
}

/* ============================================================================
 * 6. Anti-Template 0–3s Golden Hook Archetypes (`hook-hero`)
 *    - 'proof-whip': Editorial Proof Card Whip-Zoom-Out + Highlighters + Odometer + Stamp + Thread Rail
 *    - '3d-object': Sculpted 3D Dieter-Rams Ceramic Element Plaque + Lens Flare + Orbital Rings
 *    - 'kinetic-starburst': Obsidian Particle Typography + 4-Point Star Split → Cream Paper Hard-Cut
 * ============================================================================ */

const VALID_HOOK_STYLES = new Set(['proof-whip', '3d-object', 'kinetic-starburst'])

export function resolveHookHeroStyle(scene) {
  const props = scene?.props || {}
  const raw = typeof props.hookStyle === 'string' ? props.hookStyle.trim().toLowerCase() : ''
  if (VALID_HOOK_STYLES.has(raw)) return raw
  return '3d-object'
}

function traceEllipseArc(ctx, cx, cy, rx, ry, rot, startAngle, endAngle) {
  const safeRx = Math.max(0.5, rx)
  const safeRy = Math.max(0.5, ry)
  ctx.beginPath()
  if (typeof ctx.ellipse === 'function') {
    ctx.ellipse(cx, cy, safeRx, safeRy, rot, startAngle, endAngle)
    return
  }
  const steps = 24
  const cosR = Math.cos(rot)
  const sinR = Math.sin(rot)
  for (let i = 0; i <= steps; i += 1) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps
    const lx = Math.cos(a) * safeRx
    const ly = Math.sin(a) * safeRy
    const px = cx + lx * cosR - ly * sinR
    const py = cy + lx * sinR + ly * cosR
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
}

function countDecimalsLocal(num) {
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

function formatHookOdometer(metricProp, accentLabelProp, localT, startSec = 0, animDur = 0.85) {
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
      const safeDur = Math.max(0.35, Number(animDur) || 0.85)
      const p = easeOutCubic(clamp((localT - startSec) / safeDur, 0, 1))
      const decimals = Math.min(6, Math.max(countDecimalsLocal(fromVal), countDecimalsLocal(toVal)))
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

function splitDualHeadline(headline, topProp, accentProp) {
  const topExplicit = typeof topProp === 'string' ? topProp.trim() : ''
  const accentExplicit = typeof accentProp === 'string' ? accentProp.trim() : ''
  if (topExplicit || accentExplicit) {
    return {
      top: topExplicit || String(headline || '').trim(),
      accent: accentExplicit,
    }
  }
  const clean = String(headline || '').trim()
  if (!clean) return { top: '', accent: '' }
  for (const sep of ['：', ':', '，', ',', '—', '·']) {
    const idx = clean.indexOf(sep)
    if (idx >= 2 && idx <= clean.length - 3) {
      return {
        top: clean.slice(0, idx).trim(),
        accent: clean.slice(idx + 1).trim(),
      }
    }
  }
  if (clean.length >= 9) {
    const mid = Math.ceil(clean.length * 0.46)
    return {
      top: clean.slice(0, mid).trim(),
      accent: clean.slice(mid).trim(),
    }
  }
  return { top: clean, accent: '' }
}

function resolveHookCueSec(scene, cueIndex, fallbackSec) {
  if (Array.isArray(scene?.localCuePoints) && scene.localCuePoints.length > cueIndex) {
    const val = Number(scene.localCuePoints[cueIndex]?.atSec)
    if (Number.isFinite(val) && val > 0.3) return val
  }
  if (Array.isArray(scene?.lines) && scene.lines.length > cueIndex) {
    const val = Number(scene.lines[cueIndex]?.startLocalSec)
    if (Number.isFinite(val) && val > 0.3) return val
  }
  return fallbackSec
}

function normalizeThreadCards(props, scene) {
  if (Array.isArray(props.threadCards) && props.threadCards.length > 0) {
    return props.threadCards.slice(0, 3).map((item, idx) => {
      if (typeof item === 'string') {
        return {
          index: `0${idx + 1}`,
          tag: `核心实测 ${idx + 1}`,
          text: item.trim(),
        }
      }
      return {
        index: String(item?.index || `0${idx + 1}`),
        tag: String(item?.tag || `核心实测 ${idx + 1}`),
        text: String(item?.text || item?.title || '').trim(),
      }
    }).filter(c => c.text.length > 0)
  }
  if (Array.isArray(scene?.lines) && scene.lines.length >= 3) {
    return scene.lines.slice(0, 3).map((line, idx) => ({
      index: `0${idx + 1}`,
      tag: `要点 0${idx + 1}`,
      text: String(line?.text || '').trim().replace(/[，。：、！？]+$/, ''),
    })).filter(c => c.text.length > 0)
  }
  return []
}

function fitMonoFontSize(ctx, text, maxWidth, startSize, minSize, mono) {
  let size = startSize
  while (size > minSize) {
    ctx.font = `900 ${size}px ${mono}`
    if (ctx.measureText(text).width <= maxWidth) return size
    size = Math.max(minSize, Math.floor(size * 0.9))
  }
  return minSize
}

function drawProofWhipHook(ctx, scene, localT, duration, layout, surface, stylePack, opts = {}) {
  const props = scene?.props || {}
  const { unit, isLandscape, safeLeft, safeTop, contentW, contentBottom } = layout
  const sans = stylePack?.typography?.sans || '"PingFang SC", sans-serif'
  const mono = stylePack?.typography?.mono || '"SF Mono", monospace'
  const isDark = surface?.id === 'charcoal'
  const crimson = isDark ? '#F07A4B' : '#9E332B'
  const inkPrimary = isDark ? '#F5EFE6' : '#1F1E1C'
  const slateInk = isDark ? '#9CC7E3' : '#1F323E'

  const safeDur = Math.max(1.2, Number(duration) || 4.0)
  const cue1Raw = resolveHookCueSec(scene, 1, 2.15)
  const cue1 = clamp(cue1Raw, 1.4, Math.max(1.6, Math.min(3.4, safeDur * 0.45)))
  const cue2Default = Math.min(5.0, Math.max(cue1 + 2.1, safeDur * 0.56))
  const cue2Raw = resolveHookCueSec(scene, 2, cue2Default)
  const cue2 = clamp(cue2Raw, cue1 + 1.3, Math.max(cue1 + 1.4, safeDur - 1.0))

  const threadCards = normalizeThreadCards(props, scene)
  const hasThreadBeat = safeDur > 5.4 && threadCards.length > 0
  const panP = hasThreadBeat ? easeInOutCubic(clamp((localT - cue2) / 0.45, 0, 1)) : 0

  // 盖章时间点与 160ms 阻尼微震
  const showStamp = props.showStamp !== false
  const stampText = String(props.stampText || '实测核验').trim()
  const stampT = safeDur > 3.6
    ? Math.min(3.15, Math.max(cue1 + 0.65, Math.min(cue1 + 0.95, safeDur * 0.45)))
    : Math.min(1.1, safeDur * 0.36)
  const stampP = showStamp ? clamp((localT - stampT) / 0.24, 0, 1) : 0
  const shakeDt = localT - stampT
  const inShake = showStamp && shakeDt >= 0 && shakeDt <= 0.16
  const shakeDecay = inShake ? 1 - shakeDt / 0.16 : 0
  const shakeX = inShake ? Math.sin(shakeDt * 95) * 7 * unit * shakeDecay : 0
  const shakeY = inShake ? Math.cos(shakeDt * 76) * 4.5 * unit * shakeDecay : 0

  // 里程表动态数据（严格保留小数如 2.74T）
  const odoStart = safeDur >= 3.5 ? Math.min(2.15, cue1) : Math.min(0.6, safeDur * 0.22)
  const rawMetric = props.metric !== undefined ? props.metric : props.accentFigure
  const metricInfo = formatHookOdometer(rawMetric, props.accentLabel, localT, odoStart, 0.82)
  const secondaryFigure = String(props.secondaryFigure || '').trim()
  const secondaryLabel = String(props.secondaryLabel || '核心锚点').trim()

  const headlineText = String(scene?.headline || props.headline || opts.workTitle || '').trim()
  const dualHead = splitDualHeadline(headlineText, props.headlineTop, props.headlineAccent)

  const proofAuthor = String(props.proofAuthor || '实测手记').trim()
  const proofInitial = String(props.proofAuthorInitial || proofAuthor.slice(0, 1) || '林').trim()
  const proofMeta = String(props.proofMeta || '公众号实测长文').trim()
  const proofTag = String(props.kicker || '原文摘录').trim()
  const proofTitle = String(props.proofTitle || headlineText).trim()
  const proofQuote = String(props.proofQuote || props.subtitle || props.subline || '').trim()
  const proofFooter = String(props.proofFooter || '真实环境实测 · 原文溯源核验').trim()
  const proofStatBadge = String(props.proofStatBadge || '').trim()

  const refId = props.mediaRef || props.assetId || null
  const drawable = refId && opts.decodedAssets ? opts.decodedAssets.get(refId) : null

  // 判定当前所处节拍（供测试与调试观测）
  let hookBeat = 'whip-zoom'
  if (panP > 0.15) hookBeat = 'thread-rail'
  else if (localT >= odoStart - 0.05) hookBeat = 'odometer-stamp'
  else if (localT >= 0.82) hookBeat = 'highlighter'

  ctx.save()
  if (shakeX !== 0 || shakeY !== 0) {
    safeTranslate(ctx, shakeX, shakeY)
  }

  // Beat A (0.00s -> 0.78s): Extreme Close-Up Whip-Zoom-Out 变换参数
  const whipP = easeOutQuart(clamp(localT / 0.78, 0, 1))
  const cardScale = lerp(1.88, 1.0, whipP)
  const cardRot = lerp(-0.072, 0, whipP)
  const cardWhipY = lerp(130 * unit, 0, whipP)

  // Beat A2 (0.30s -> 0.72s): Giant Dual-Color Headline Slam（无橙色顶部胶囊！）
  const headP = easeOutBack(clamp((localT - 0.30) / 0.42, 0, 1))
  const headAlpha = clamp((localT - 0.24) / 0.22, 0, 1) * clamp(1 - panP * 1.45, 0, 1)

  const availH = Math.max(Math.round(300 * unit), contentBottom - safeTop)
  const headTopSize = Math.round((isLandscape ? 52 : (availH < 720 * unit ? 48 : 58)) * unit)
  const headAccSize = Math.round((isLandscape ? 56 : (availH < 720 * unit ? 52 : 62)) * unit)
  const headBlockH = dualHead.accent
    ? Math.round(headTopSize * 1.18 + headAccSize * 1.24 + 14 * unit)
    : Math.round(headTopSize * 1.28 + 10 * unit)

  const drawEditorialProofCard = (rect, dockedFactor) => {
    const { x, y, w, h } = rect
    const cx = x + w / 2
    const cy = y + h / 2
    const radius = Math.round(22 * unit)

    ctx.save()
    // 仅在开场 0..0.78s 应用极近景拉远矩阵
    if (whipP < 0.999) {
      safeTranslate(ctx, cx, cy + cardWhipY)
      safeRotate(ctx, cardRot)
      safeScale(ctx, cardScale, cardScale)
      safeTranslate(ctx, -cx, -cy)
    }

    // 柔影哑白编辑部证明卡
    safeShadow(ctx, 'rgba(24, 20, 15, 0.14)', Math.round(34 * unit), 0, Math.round(16 * unit))
    traceRoundedRect(ctx, x, y, w, h, radius)
    ctx.fillStyle = '#FFFFFF'
    ctx.fill()
    clearShadow(ctx)

    ctx.lineWidth = Math.max(1, Math.round(1.5 * unit))
    ctx.strokeStyle = 'rgba(31, 30, 28, 0.08)'
    ctx.stroke()

    const padX = Math.round(30 * unit)
    const padTop = Math.round((dockedFactor > 0.5 ? 20 : 26) * unit)
    const innerW = w - padX * 2

    // 1) Header Row: Avatar + Author + Meta + Subtle Stone Tag
    const avatarR = Math.round((dockedFactor > 0.5 ? 22 : 25) * unit)
    const headerCy = y + padTop + avatarR
    ctx.fillStyle = '#1F323E'
    ctx.beginPath()
    ctx.arc(x + padX + avatarR, headerCy, avatarR, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#F8F4EC'
    ctx.font = `800 ${Math.round(avatarR * 0.92)}px ${sans}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(proofInitial, x + padX + avatarR, headerCy + 1)

    const authorX = x + padX + avatarR * 2 + Math.round(16 * unit)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle = '#1F1E1C'
    ctx.font = `800 ${Math.round(24 * unit)}px ${sans}`
    ctx.fillText(wrapTextLocal(ctx, proofAuthor, innerW * 0.58, 1)[0] || proofAuthor, authorX, headerCy - Math.round(22 * unit))

    ctx.fillStyle = '#7C746A'
    ctx.font = `600 ${Math.round(18 * unit)}px ${sans}`
    ctx.fillText(wrapTextLocal(ctx, proofMeta, innerW * 0.58, 1)[0] || proofMeta, authorX, headerCy + Math.round(5 * unit))

    // 右上极淡石色摘录标签（绝非橙色胶囊）
    if (proofTag) {
      ctx.font = `700 ${Math.round(17 * unit)}px ${mono}`
      const tagW = Math.min(Math.round(innerW * 0.34), Math.ceil(ctx.measureText(proofTag).width + 24 * unit))
      const tagH = Math.round(32 * unit)
      const tagX = x + w - padX - tagW
      const tagY = headerCy - tagH / 2
      traceRoundedRect(ctx, tagX, tagY, tagW, tagH, Math.round(8 * unit))
      ctx.fillStyle = 'rgba(31, 30, 28, 0.06)'
      ctx.fill()
      ctx.fillStyle = '#6B655D'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(wrapTextLocal(ctx, proofTag, tagW - 10, 1)[0] || proofTag, tagX + tagW / 2, tagY + tagH / 2)
    }

    // 停靠为顶部 Header Strip 时的紧凑摘要行
    if (dockedFactor > 0.55) {
      const dockLineY = headerCy + avatarR + Math.round(14 * unit)
      if (dockLineY + Math.round(28 * unit) < y + h) {
        ctx.save()
        ctx.globalAlpha = clamp((dockedFactor - 0.55) / 0.45, 0, 1)
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        ctx.font = `800 ${Math.round(25 * unit)}px ${sans}`
        ctx.fillStyle = '#1F1E1C'
        const compactTitle = wrapTextLocal(ctx, proofTitle, innerW - Math.round(140 * unit), 1)[0] || proofTitle
        ctx.fillText(compactTitle, x + padX, dockLineY)
        if (metricInfo) {
          ctx.textAlign = 'right'
          ctx.font = `900 ${Math.round(28 * unit)}px ${mono}`
          ctx.fillStyle = '#9E332B'
          ctx.fillText(metricInfo.value, x + w - padX, dockLineY - Math.round(2 * unit))
        }
        ctx.restore()
      }
    }

    // 2) Card Body（在未完全停靠时展示文章配图或标题 + 荧光笔横扫原句 + 底部元数据）
    const bodyAlpha = clamp(1 - dockedFactor * 1.9, 0, 1)
    if (bodyAlpha > 0.02) {
      ctx.save()
      ctx.globalAlpha = bodyAlpha
      let curY = headerCy + avatarR + Math.round(20 * unit)
      const footerH = Math.round(48 * unit)
      const bodyLimitY = y + h - footerH - Math.round(14 * unit)

      // 可选 mediaRef 横幅
      if (drawable && bodyLimitY - curY > Math.round(190 * unit)) {
        const imgH = Math.min(Math.round(150 * unit), Math.round((bodyLimitY - curY) * 0.44))
        const imgW = innerW
        const imgX = x + padX
        ctx.save()
        traceRoundedRect(ctx, imgX, curY, imgW, imgH, Math.round(14 * unit))
        ctx.clip()
        const imgNaturalW = drawable.naturalWidth || drawable.width || 1600
        const imgNaturalH = drawable.naturalHeight || drawable.height || 900
        if (typeof opts.computeKenBurnsCrop === 'function') {
          const crop = opts.computeKenBurnsCrop({
            imageWidth: imgNaturalW,
            imageHeight: imgNaturalH,
            frameX: imgX,
            frameY: curY,
            frameW: imgW,
            frameH: imgH,
            progress: clamp(localT / safeDur, 0, 1),
            panDirection: 1,
          })
          ctx.drawImage(drawable, crop.drawX, crop.drawY, crop.drawW, crop.drawH)
        } else {
          ctx.drawImage(drawable, imgX, curY, imgW, imgH)
        }
        ctx.restore()
        curY += imgH + Math.round(16 * unit)
      }

      // 原文大标题（1–2 行）
      const pTitleSize = Math.round((h < 320 * unit ? 26 : 32) * unit)
      const pTitleLineH = Math.round(pTitleSize * 1.32)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.font = `800 ${pTitleSize}px ${sans}`
      ctx.fillStyle = '#1F1E1C'
      const ptLines = wrapTextLocal(ctx, proofTitle, innerW, drawable ? 1 : 2)
      for (let i = 0; i < ptLines.length; i += 1) {
        if (curY + pTitleLineH > bodyLimitY) break
        ctx.fillText(ptLines[i], x + padX, curY)
        curY += pTitleLineH
      }
      curY += Math.round(14 * unit)

      // 原文摘录段落 + Beat B (0.82s -> 2.15s) 荧光笔双行横扫 + 猩红下划线
      if (proofQuote && curY < bodyLimitY - Math.round(24 * unit)) {
        const qSize = Math.round((h < 320 * unit ? 23 : 27) * unit)
        const qLineH = Math.round(qSize * 1.54)
        ctx.font = `600 ${qSize}px ${sans}`
        const qLines = wrapTextLocal(ctx, proofQuote, innerW, 3)

        const hi1P = clamp((localT - 0.82) / 0.68, 0, 1)
        const hi2P = clamp((localT - 1.32) / 0.68, 0, 1)
        const underP = easeOutCubic(clamp((localT - 1.68) / 0.46, 0, 1))

        for (let i = 0; i < qLines.length; i += 1) {
          if (curY + qSize > bodyLimitY) break
          const lineTxt = qLines[i]
          const lineW = Math.min(innerW, Math.ceil(ctx.measureText(lineTxt).width + 12 * unit))
          if (i === 0 && hi1P > 0.01) {
            drawHighlighterSweep(
              ctx,
              x + padX - Math.round(4 * unit),
              curY + Math.round(2 * unit),
              lineW,
              Math.round(qSize * 1.12),
              hi1P,
              'rgba(242, 198, 92, 0.44)',
            )
          } else if (i === 1 && hi2P > 0.01) {
            drawHighlighterSweep(
              ctx,
              x + padX - Math.round(4 * unit),
              curY + Math.round(2 * unit),
              lineW,
              Math.round(qSize * 1.12),
              hi2P,
              'rgba(224, 114, 74, 0.30)',
            )
          }

          ctx.fillStyle = '#2B2825'
          ctx.fillText(lineTxt, x + padX, curY)

          // 末行下方猩红下划线扫出
          if (i === Math.min(qLines.length - 1, 1) && underP > 0.02) {
            const uW = Math.max(8, Math.round(lineW * 0.86 * underP))
            ctx.fillStyle = '#9E332B'
            traceRoundedRect(ctx, x + padX, curY + Math.round(qSize * 1.16), uW, Math.round(3.5 * unit), Math.round(2 * unit))
            ctx.fill()
          }
          curY += qLineH
        }
      }

      // 底部编辑部溯源条 + 可选脉冲红环统计胶囊
      const footerY = y + h - footerH
      ctx.fillStyle = 'rgba(31, 30, 28, 0.08)'
      ctx.fillRect(x + padX, footerY, innerW, Math.max(1, Math.round(1.2 * unit)))

      ctx.fillStyle = '#7C746A'
      ctx.font = `600 ${Math.round(18 * unit)}px ${sans}`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(wrapTextLocal(ctx, proofFooter, innerW * 0.65, 1)[0] || proofFooter, x + padX, footerY + footerH / 2)

      if (proofStatBadge) {
        ctx.font = `800 ${Math.round(18 * unit)}px ${mono}`
        const bW = Math.min(Math.round(innerW * 0.32), Math.ceil(ctx.measureText(proofStatBadge).width + 24 * unit))
        const bH = Math.round(30 * unit)
        const bX = x + w - padX - bW
        const bY = footerY + (footerH - bH) / 2
        const pulse = 0.55 + 0.45 * Math.sin(localT * 6.5)
        traceRoundedRect(ctx, bX - 3, bY - 3, bW + 6, bH + 6, Math.round(11 * unit))
        ctx.strokeStyle = `rgba(158, 51, 43, ${(0.35 + 0.35 * pulse).toFixed(2)})`
        ctx.lineWidth = Math.max(1.5, 2 * unit)
        ctx.stroke()

        traceRoundedRect(ctx, bX, bY, bW, bH, Math.round(8 * unit))
        ctx.fillStyle = 'rgba(158, 51, 43, 0.10)'
        ctx.fill()
        ctx.fillStyle = '#9E332B'
        ctx.textAlign = 'center'
        ctx.fillText(proofStatBadge, bX + bW / 2, bY + bH / 2)
      }
      ctx.restore()
    }

    ctx.restore()
  }

  const drawOdometerBand = (rect, alpha) => {
    if (alpha <= 0.01 || (!metricInfo && !secondaryFigure)) return
    const odoEnter = easeOutBack(clamp((localT - (odoStart - 0.18)) / 0.44, 0, 1))
    const liftY = Math.round((1 - odoEnter) * 26 * unit)
    const { x, y, w, h } = rect

    ctx.save()
    ctx.globalAlpha = alpha * clamp((localT - (odoStart - 0.24)) / 0.24, 0, 1)

    const hasBoth = Boolean(metricInfo && secondaryFigure)
    const leftW = hasBoth ? Math.round(w * 0.62) : w

    if (metricInfo) {
      const figMaxSize = Math.round((isLandscape ? 104 : (h < 165 * unit ? 86 : 118)) * unit)
      const figSize = fitMonoFontSize(ctx, metricInfo.value, leftW - Math.round(14 * unit), figMaxSize, Math.round(44 * unit), mono)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.font = `900 ${figSize}px ${mono}`
      ctx.fillStyle = crimson
      ctx.fillText(metricInfo.value, x, y + liftY)

      ctx.font = `800 ${Math.round(25 * unit)}px ${sans}`
      ctx.fillStyle = inkPrimary
      ctx.fillText(
        wrapTextLocal(ctx, metricInfo.label, leftW - Math.round(10 * unit), 1)[0] || metricInfo.label,
        x + Math.round(4 * unit),
        y + liftY + Math.round(figSize * 1.06),
      )
    }

    if (hasBoth) {
      const divX = x + leftW + Math.round(14 * unit)
      ctx.fillStyle = isDark ? 'rgba(241, 236, 226, 0.16)' : 'rgba(31, 30, 28, 0.14)'
      ctx.fillRect(divX, y + liftY + Math.round(12 * unit), Math.max(1.5, Math.round(2 * unit)), Math.min(h - Math.round(24 * unit), Math.round(124 * unit)))

      const rightX = divX + Math.round(24 * unit)
      const rightW = Math.max(80, x + w - rightX)
      const secSize = fitMonoFontSize(ctx, secondaryFigure, rightW, Math.round(54 * unit), Math.round(32 * unit), mono)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.font = `900 ${secSize}px ${mono}`
      ctx.fillStyle = slateInk
      ctx.fillText(secondaryFigure, rightX, y + liftY + Math.round(22 * unit))

      ctx.font = `700 ${Math.round(22 * unit)}px ${sans}`
      ctx.fillStyle = surface?.textSecondary || '#6B655D'
      ctx.fillText(
        wrapTextLocal(ctx, secondaryLabel, rightW, 1)[0] || secondaryLabel,
        rightX,
        y + liftY + Math.round(22 * unit + secSize * 1.18),
      )
    }

    ctx.restore()
  }

  const drawEditorialThreadRail = (rect, enterP) => {
    if (enterP <= 0.02 || threadCards.length === 0) return
    const { x, y, w, h } = rect
    const railX = x + Math.round(26 * unit)
    const cardX = x + Math.round(68 * unit)
    const cardW = Math.max(120, w - Math.round(68 * unit))
    const gap = Math.round(18 * unit)
    const count = threadCards.length
    const cardH = Math.min(Math.round(144 * unit), Math.floor((h - gap * (count - 1)) / count))
    const totalCardsH = cardH * count + gap * (count - 1)
    const startY = y + Math.max(0, Math.round((h - totalCardsH) * 0.25))

    const railDrawP = easeOutQuart(clamp((localT - (cue2 + 0.08)) / 0.65, 0, 1))
    const railEndY = startY + totalCardsH - cardH / 2
    const railCurY = lerp(startY + Math.round(12 * unit), railEndY, railDrawP)

    ctx.save()
    ctx.globalAlpha = clamp(enterP * 1.35, 0, 1)

    // 纵向猩红实测要点主轨
    ctx.fillStyle = crimson
    traceRoundedRect(ctx, railX - Math.round(2 * unit), startY + Math.round(12 * unit), Math.round(4 * unit), Math.max(8, railCurY - (startY + Math.round(12 * unit))), Math.round(2 * unit))
    ctx.fill()

    const triad = stylePack?.triad || ['#C26D53', '#6F8672', '#5D748A']
    for (let i = 0; i < count; i += 1) {
      const card = threadCards[i]
      const itemDelay = cue2 + 0.14 + i * 0.22
      const itemP = easeOutBack(clamp((localT - itemDelay) / 0.42, 0, 1))
      const itemAlpha = clamp((localT - (itemDelay - 0.06)) / 0.22, 0, 1)
      if (itemAlpha <= 0.01) continue

      const cy = startY + i * (cardH + gap) + Math.round((1 - itemP) * 28 * unit)
      const nodeY = cy + cardH / 2
      const accent = triad[i % triad.length]

      ctx.save()
      ctx.globalAlpha = clamp(enterP * 1.35, 0, 1) * itemAlpha

      // 轨道圆形编号节点
      ctx.fillStyle = i === 0 ? crimson : '#1F323E'
      ctx.beginPath()
      ctx.arc(railX, nodeY, Math.round(18 * unit), 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#F8F4EC'
      ctx.font = `800 ${Math.round(15 * unit)}px ${mono}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(card.index, railX, nodeY + 1)

      // 哑白圆角要点卡
      safeShadow(ctx, 'rgba(24, 20, 15, 0.11)', Math.round(22 * unit), 0, Math.round(10 * unit))
      traceRoundedRect(ctx, cardX, cy, cardW, cardH, Math.round(18 * unit))
      ctx.fillStyle = '#FFFFFF'
      ctx.fill()
      clearShadow(ctx)
      ctx.lineWidth = Math.max(1, Math.round(1.2 * unit))
      ctx.strokeStyle = 'rgba(31, 30, 28, 0.08)'
      ctx.stroke()

      // 左侧彩色细竖标
      traceRoundedRect(ctx, cardX + Math.round(14 * unit), cy + Math.round(18 * unit), Math.round(5 * unit), cardH - Math.round(36 * unit), Math.round(3 * unit))
      ctx.fillStyle = accent
      ctx.fill()

      const innerX = cardX + Math.round(34 * unit)
      const innerMaxW = cardW - Math.round(60 * unit)
      const textSize = Math.round((cardH < 108 * unit ? 24 : 29) * unit)
      const textLineH = Math.round(textSize * 1.32)
      ctx.font = `800 ${textSize}px ${sans}`
      const cardLines = wrapTextLocal(ctx, card.text, innerMaxW, 2)
      const textTotalH = cardLines.length * textLineH
      const textY = cy + Math.round((cardH - textTotalH) / 2)

      // 每卡滑过琥珀荧光笔
      const hiP = clamp((localT - (itemDelay + 0.24)) / 0.45, 0, 1)
      if (hiP > 0.01 && cardLines.length > 0) {
        const firstW = Math.min(innerMaxW, Math.ceil(ctx.measureText(cardLines[0]).width + 10 * unit))
        drawHighlighterSweep(
          ctx,
          innerX - Math.round(4 * unit),
          textY + Math.round(2 * unit),
          firstW,
          Math.round(textSize * 1.08),
          hiP,
          'rgba(242, 198, 92, 0.36)',
        )
      }

      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillStyle = '#1F1E1C'
      for (let li = 0; li < cardLines.length; li += 1) {
        ctx.fillText(cardLines[li], innerX, textY + li * textLineH)
      }
      ctx.restore()
    }
    ctx.restore()
  }

  let proofCardRect
  if (isLandscape) {
    // 16:9 横屏：左侧双色大标题 + 巨幅里程表，右侧证明卡（Beat D 右侧上推展开要点轨）
    const leftW = Math.round(contentW * 0.46)
    const rightX = safeLeft + leftW + Math.round(32 * unit)
    const rightW = contentW - leftW - Math.round(32 * unit)

    if (headAlpha > 0.01) {
      const hy = safeTop + Math.round(14 * unit) + Math.round((1 - headP) * -22 * unit)
      ctx.save()
      ctx.globalAlpha = clamp((localT - 0.24) / 0.22, 0, 1)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.font = `900 ${headTopSize}px ${sans}`
      ctx.fillStyle = inkPrimary
      const l1 = wrapTextLocal(ctx, dualHead.top, leftW, 2)
      let cy = hy
      for (const ln of l1) {
        ctx.fillText(ln, safeLeft, cy)
        cy += Math.round(headTopSize * 1.18)
      }
      if (dualHead.accent) {
        ctx.font = `900 ${headAccSize}px ${sans}`
        ctx.fillStyle = crimson
        const l2 = wrapTextLocal(ctx, dualHead.accent, leftW, 2)
        for (const ln of l2) {
          ctx.fillText(ln, safeLeft, cy + Math.round(6 * unit))
          cy += Math.round(headAccSize * 1.2)
        }
      }
      ctx.restore()
    }

    const odoRect = {
      x: safeLeft,
      y: Math.max(safeTop + headBlockH + Math.round(44 * unit), contentBottom - Math.round(210 * unit)),
      w: leftW,
      h: Math.round(190 * unit),
    }
    drawOdometerBand(odoRect, 1)

    const fullCardH = Math.min(Math.round(520 * unit), contentBottom - safeTop - Math.round(16 * unit))
    const dockedCardH = Math.round(138 * unit)
    const curCardH = Math.round(lerp(fullCardH, dockedCardH, panP))
    proofCardRect = { x: rightX, y: safeTop, w: rightW, h: curCardH }
    drawEditorialProofCard(proofCardRect, panP)

    if (hasThreadBeat && panP > 0.02) {
      drawEditorialThreadRail(
        {
          x: rightX,
          y: safeTop + curCardH + Math.round(20 * unit),
          w: rightW,
          h: Math.max(Math.round(180 * unit), contentBottom - (safeTop + curCardH + Math.round(20 * unit))),
        },
        panP,
      )
    }
  } else {
    // 竖屏 3:4 / 9:16 / 1:1：Beat A2 顶部双色标题 + Beat A 中央证明卡 + Beat C 底部巨幅里程表；Beat D 卡片上推停靠展开 3 卡轨
    if (headAlpha > 0.01) {
      const hy = safeTop + Math.round((1 - headP) * -24 * unit) - Math.round(panP * 90 * unit)
      ctx.save()
      ctx.globalAlpha = headAlpha
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.font = `900 ${headTopSize}px ${sans}`
      ctx.fillStyle = inkPrimary
      ctx.fillText(wrapTextLocal(ctx, dualHead.top, contentW, 1)[0] || dualHead.top, safeLeft, hy)
      if (dualHead.accent) {
        ctx.font = `900 ${headAccSize}px ${sans}`
        ctx.fillStyle = crimson
        ctx.fillText(
          wrapTextLocal(ctx, dualHead.accent, contentW, 1)[0] || dualHead.accent,
          safeLeft,
          hy + Math.round(headTopSize * 1.18 + 6 * unit),
        )
      }
      ctx.restore()
    }

    const hasOdo = Boolean(metricInfo || secondaryFigure)
    const odoReserve = hasOdo ? Math.round((availH < 720 * unit ? 156 : 196) * unit) : 0
    const cardGap = Math.round(22 * unit)
    const baseCardY = safeTop + headBlockH + Math.round(16 * unit)
    const maxFullCardH = Math.max(Math.round(220 * unit), contentBottom - baseCardY - odoReserve - (hasOdo ? cardGap : 0))
    const fullCardH = Math.min(Math.round(460 * unit), maxFullCardH)
    const dockedCardH = Math.round(142 * unit)

    const curCardY = Math.round(lerp(baseCardY, safeTop, panP))
    const curCardH = Math.round(lerp(fullCardH, dockedCardH, panP))
    proofCardRect = { x: safeLeft, y: curCardY, w: contentW, h: curCardH }
    drawEditorialProofCard(proofCardRect, panP)

    // Beat C: Odometer Row（在 Beat D 展开前显示，展开时柔和淡出）
    const odoAlpha = clamp(1 - panP * 1.65, 0, 1)
    if (hasOdo && odoAlpha > 0.01) {
      const odoY = Math.min(contentBottom - odoReserve, curCardY + fullCardH + cardGap)
      drawOdometerBand({ x: safeLeft, y: odoY, w: contentW, h: odoReserve }, odoAlpha)
    }

    // Beat D: Editorial Thread Rail（紧随停靠后的证明卡展开，严格位于 contentBottom 之上）
    if (hasThreadBeat && panP > 0.02) {
      const railTop = curCardY + curCardH + Math.round(24 * unit)
      const railH = Math.max(Math.round(200 * unit), contentBottom - railTop - Math.round(8 * unit))
      drawEditorialThreadRail({ x: safeLeft, y: railTop, w: contentW, h: railH }, panP)
    }
  }

  // Slamming Crimson Archival Stamp on top-right corner of the proof card
  if (showStamp && stampP > 0.01 && proofCardRect) {
    drawArchivalStamp(
      ctx,
      proofCardRect.x + proofCardRect.w - Math.round(74 * unit),
      proofCardRect.y + Math.round(66 * unit),
      stampText,
      stampP,
      isDark ? '#E06C5A' : '#A82E24',
      isDark,
      clamp(unit, 0.78, 1.05),
    )
  }

  ctx.restore()

  return {
    hookStyle: 'proof-whip',
    hookBeat,
    proofCardBounds: proofCardRect ? { ...proofCardRect, bottomY: proofCardRect.y + proofCardRect.h } : null,
    odometerValue: metricInfo?.value || null,
    threadCardCount: hasThreadBeat ? threadCards.length : 0,
    stampText: showStamp ? stampText : null,
  }
}

export function drawHook3DObject(ctx, scene, localT, duration, layout, surface, stylePack, opts = {}) {
  const props = scene?.props || {}
  const { unit, isLandscape, safeLeft, safeTop, contentW, contentBottom, width, height } = layout
  const sans = stylePack?.typography?.sans || '"PingFang SC", sans-serif'
  const mono = stylePack?.typography?.mono || '"SF Mono", monospace'
  const isDark = surface?.id === 'charcoal'

  // 严格保留字幕胶囊上方呼吸余量
  const subtitleTop = Number.isFinite(Number(layout.subtitleTop)) ? Number(layout.subtitleTop) : contentBottom
  const usableBottom = Math.min(contentBottom, subtitleTop - Math.round(12 * unit))
  const usableH = Math.max(Math.round(160 * unit), usableBottom - safeTop)

  // 1. 深暖黑曜石摄影棚背景 + 确定性余烬星尘 + 中央暖光聚光灯
  if (isDark) {
    const studio = safeRadialGrad(
      ctx,
      width * 0.5,
      height * 0.44,
      Math.min(width, height) * 0.04,
      width * 0.5,
      height * 0.48,
      Math.max(width, height) * 0.72,
      [
        [0, '#221D19'],
        [0.54, '#12100E'],
        [1, '#070707'],
      ],
      '#12100E',
    )
    ctx.fillStyle = studio
    ctx.fillRect(0, 0, width, height)
    drawEmberStarfield(ctx, width, height, localT, 20261218)

    const spotY = safeTop + usableH * 0.56
    const spotR = Math.min(width, height) * 0.48
    const spot = safeRadialGrad(
      ctx,
      width * 0.5,
      spotY,
      spotR * 0.06,
      width * 0.5,
      spotY,
      spotR,
      [
        [0, 'rgba(242, 122, 73, 0.16)'],
        [0.48, 'rgba(196, 98, 56, 0.06)'],
        [1, 'rgba(0, 0, 0, 0)'],
      ],
      'rgba(242, 122, 73, 0.05)',
    )
    ctx.fillStyle = spot
    ctx.beginPath()
    ctx.arc(width * 0.5, spotY, spotR, 0, Math.PI * 2)
    ctx.fill()
  }

  const safeDur = Math.max(1.0, Number(duration) || 3.4)
  const kicker = String(props.kicker || scene?.role || 'ELEMENT 04 · DEEP REVIEW').trim().toUpperCase()
  const headlineText = String(scene?.headline || props.headline || opts.workTitle || '').trim()
  const subline = String(props.subline ?? props.subtitle ?? '').trim()

  const rawMetric = props.metric !== undefined ? props.metric : props.accentFigure
  const odoAnimDur = Math.max(0.45, Math.min(1.25, safeDur * 0.36))
  const metricInfo = formatHookOdometer(rawMetric, props.accentLabel, localT, 0.12, odoAnimDur)

  const elementNumber = String(props.elementNumber || '04').trim()
  const hasExplicitSymbol = typeof props.elementSymbol === 'string' && props.elementSymbol.trim().length > 0
  const elementSymbol = hasExplicitSymbol ? props.elementSymbol.trim() : ''
  const glyphChar = String(props.glyph || '核').trim().slice(0, 2)

  // 标准化 Beat 3 遥测证明卡（支持 telemetryCards 与向后兼容 previewMetrics）
  const defaultKinds = ['gauge', 'bars', 'pulse']
  const defaultAccents = ['#E8744A', '#769FB8', '#7FA688']
  const rawTelemetry = Array.isArray(props.telemetryCards) && props.telemetryCards.length > 0
    ? props.telemetryCards
    : (Array.isArray(props.previewMetrics) && props.previewMetrics.length > 0 ? props.previewMetrics : [])
  const telemetryCards = rawTelemetry.slice(0, 3).map((item, idx) => ({
    kind: (item?.kind === 'gauge' || item?.kind === 'bars' || item?.kind === 'pulse')
      ? item.kind
      : defaultKinds[idx % defaultKinds.length],
    value: String(item?.value ?? '').trim() || '--',
    ratio: clamp(Number(item?.ratio ?? 0.85), 0.12, 1),
    label: String(item?.label ?? '').trim() || `维度 0${idx + 1}`,
    sub: String(item?.sub ?? '').trim(),
    accent: String(item?.accent || item?.color || defaultAccents[idx % defaultAccents.length]),
  }))

  // 3-Beat 节拍编排（零生硬闪烁、零 >2.5s 静止）
  const cue1Raw = resolveHookCueSec(scene, 1, 0)
  const cue2Raw = resolveHookCueSec(scene, 2, 0)
  const hasBeat2 = safeDur >= 4.2
  const beat2Start = hasBeat2
    ? (cue1Raw >= 1.5 && cue1Raw <= safeDur - 1.2 ? cue1Raw : Math.min(3.1, safeDur * 0.36))
    : safeDur + 10
  const hasBeat3 = safeDur >= 6.4 && telemetryCards.length > 0
  const beat3Start = hasBeat3
    ? (cue2Raw >= beat2Start + 1.4 && cue2Raw <= safeDur - 1.0
      ? cue2Raw
      : Math.min(5.9, Math.max(beat2Start + 1.8, safeDur * 0.68)))
    : safeDur + 10

  const transDur = 0.26
  const t12 = hasBeat2 ? easeInOutCubic(clamp((localT - beat2Start) / transDur, 0, 1)) : 0
  const t23 = hasBeat3 ? easeInOutCubic(clamp((localT - beat3Start) / transDur, 0, 1)) : 0
  const w1 = 1 - t12
  const w2 = hasBeat2 ? t12 * (1 - t23) : 0
  const w3 = hasBeat3 ? t23 : 0

  let hookBeat = 'ceramic-cube'
  if (hasBeat3 && localT >= beat3Start) hookBeat = 'telemetry-strip'
  else if (hasBeat2 && localT >= beat2Start) hookBeat = 'energy-compare'

  // 仅当显式传入 stampText 或 showStamp: true 时绘制暗面朱红核验印，保持默认博朗立方体纯粹度
  const showStamp = props.showStamp !== false && (Boolean(props.stampText) || props.showStamp === true)
  const stampText = String(props.stampText || '实测核验').trim()
  const stampP = showStamp ? clamp((localT - 0.28) / 0.24, 0, 1) : 0

  /* --------------------------------------------------------------------------
   * Beat 1: Heroic Square 3D Dieter-Rams Ceramic Element Cube + Depth-Sorted Orbits
   * -------------------------------------------------------------------------- */
  const drawBeat1Header = (x, y, maxW, centered, maxTitleLines) => {
    const cx = centered ? x + maxW / 2 : x
    const align = centered ? 'center' : 'left'
    let curY = y

    if (kicker) {
      const kSize = Math.round(18 * unit)
      ctx.save()
      ctx.font = `700 ${kSize}px ${mono}`
      ctx.textAlign = align
      ctx.textBaseline = 'top'
      const kText = wrapTextLocal(ctx, kicker, maxW - Math.round(28 * unit), 1)[0] || kicker
      const kW = ctx.measureText(kText).width
      const dotX = centered ? cx - kW / 2 - Math.round(12 * unit) : x + Math.round(5 * unit)
      ctx.fillStyle = '#F27A49'
      ctx.beginPath()
      ctx.arc(dotX, curY + Math.round(kSize * 0.52), Math.round(4 * unit), 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = isDark ? '#9C948A' : '#6B655D'
      ctx.fillText(kText, centered ? cx + Math.round(4 * unit) : x + Math.round(18 * unit), curY)
      ctx.restore()
      curY += Math.round(kSize * 1.55)
    }

    const explicitDual = Boolean(
      (typeof props.headlineTop === 'string' && props.headlineTop.trim())
      || (typeof props.headlineAccent === 'string' && props.headlineAccent.trim()),
    )

    if (explicitDual) {
      const topStr = String(props.headlineTop || headlineText).trim()
      const accStr = String(props.headlineAccent || '').trim()
      const topSize = Math.round((isLandscape ? 52 : (usableH < 700 * unit ? 46 : 54)) * unit)
      const accSize = Math.round((isLandscape ? 56 : (usableH < 700 * unit ? 50 : 60)) * unit)
      const topLineH = Math.round(topSize * 1.18)
      const accLineH = Math.round(accSize * 1.20)

      ctx.save()
      ctx.textAlign = align
      ctx.textBaseline = 'top'

      if (topStr) {
        ctx.font = `900 ${topSize}px ${sans}`
        const topLines = wrapTextLocal(ctx, topStr, maxW, isLandscape ? 2 : 1)
        const totalChars = topLines.reduce((s, l) => s + l.length, 0)
        const pTop = localT <= 0.02 ? 1 : clamp((localT + 0.12) / 0.85, 0.52, 1)
        let budget = Math.ceil(totalChars * pTop)
        ctx.fillStyle = isDark ? '#F5EFE6' : '#1F1E1C'
        for (let i = 0; i < topLines.length; i += 1) {
          const vis = topLines[i].slice(0, Math.max(0, Math.min(topLines[i].length, budget)))
          budget -= topLines[i].length
          if (vis) ctx.fillText(vis, cx, curY + i * topLineH)
        }
        curY += topLines.length * topLineH + Math.round(6 * unit)
      }

      if (accStr) {
        ctx.font = `900 ${accSize}px ${sans}`
        const accLines = wrapTextLocal(ctx, accStr, maxW, isLandscape ? 2 : 1)
        const totalChars = accLines.reduce((s, l) => s + l.length, 0)
        const pAcc = localT <= 0.02 ? 1 : clamp((localT - 0.12) / 0.95, 0.42, 1)
        const accLift = localT <= 0.02 ? 0 : Math.round((1 - easeOutBack(clamp((localT - 0.10) / 0.55, 0, 1))) * 14 * unit)
        let budget = Math.ceil(totalChars * pAcc)
        ctx.fillStyle = isDark ? '#F27A49' : '#9E332B'
        if (isDark) safeShadow(ctx, 'rgba(242, 122, 73, 0.36)', Math.round(22 * unit))
        for (let i = 0; i < accLines.length; i += 1) {
          const vis = accLines[i].slice(0, Math.max(0, Math.min(accLines[i].length, budget)))
          budget -= accLines[i].length
          if (vis) ctx.fillText(vis, cx, curY + accLift + i * accLineH)
        }
        clearShadow(ctx)
        curY += accLines.length * accLineH + Math.round(10 * unit)
      }
      ctx.restore()
    } else if (headlineText) {
      const titleSize = Math.round((isLandscape ? 54 : (usableH < 720 * unit ? 46 : 56)) * unit)
      const titleLineH = Math.round(titleSize * 1.20)
      ctx.save()
      ctx.font = `900 ${titleSize}px ${sans}`
      ctx.textAlign = align
      ctx.textBaseline = 'top'
      const rawLines = wrapTextLocal(ctx, headlineText, maxW, maxTitleLines)
      const totalChars = rawLines.reduce((s, l) => s + l.length, 0)
      const revealChars = localT <= 0.02
        ? totalChars
        : Math.max(Math.ceil(totalChars * 0.48), Math.ceil(clamp((localT + 0.15) / 0.80, 0, 1) * totalChars))
      let budget = revealChars
      for (let i = 0; i < rawLines.length; i += 1) {
        const ln = rawLines[i]
        const vis = ln.slice(0, Math.max(0, Math.min(ln.length, budget)))
        budget -= ln.length
        if (!vis) continue
        const isAccentLine = rawLines.length >= 2 && i === rawLines.length - 1
        ctx.fillStyle = isAccentLine ? (isDark ? '#F27A49' : '#9E332B') : (isDark ? '#F5EFE6' : '#1F1E1C')
        if (isAccentLine && isDark) safeShadow(ctx, 'rgba(242, 122, 73, 0.34)', Math.round(20 * unit))
        ctx.fillText(vis, cx, curY + i * titleLineH)
        clearShadow(ctx)
      }
      ctx.restore()
      curY += rawLines.length * titleLineH + Math.round(10 * unit)
    }

    if (subline) {
      const subSize = Math.round((usableH < 720 * unit ? 23 : 26) * unit)
      const subLineH = Math.round(subSize * 1.34)
      ctx.save()
      ctx.font = `500 ${subSize}px ${sans}`
      ctx.fillStyle = isDark ? '#BDB3A4' : '#544E46'
      ctx.textAlign = align
      ctx.textBaseline = 'top'
      const subLines = wrapTextLocal(ctx, subline, maxW, usableH < 720 * unit ? 2 : 1)
      for (let i = 0; i < subLines.length; i += 1) {
        ctx.fillText(subLines[i], cx, curY + i * subLineH)
      }
      ctx.restore()
      curY += subLines.length * subLineH + Math.round(10 * unit)
    }

    return curY
  }

  const drawSculptedCeramicCube = (x, y, cubeW, cubeH) => {
    const cx = x + cubeW / 2
    const cy = y + cubeH / 2
    const enterP = localT <= 0.001 ? 1 : easeOutBack(clamp(localT / 0.65, 0, 1))
    const cubeScale = localT <= 0.001 ? 1 : lerp(0.84, 1.0, enterP)
    const floatY = localT <= 0.001 ? 0 : Math.sin(localT * 2.2) * 5 * unit

    const depthX = Math.round(Math.min(20 * unit, cubeW * 0.042))
    const depthY = Math.round(Math.min(26 * unit, cubeH * 0.052))
    const faceW = Math.max(80, cubeW - depthX)
    const faceH = Math.max(80, cubeH - depthY)
    const faceX = x
    const faceY = y
    const faceCx = faceX + faceW / 2
    const faceCy = faceY + faceH / 2
    const radius = Math.round(Math.min(38 * unit, Math.min(faceW, faceH) * 0.14))

    // 2 tilted 3D orbital rings (depth-sorted: back π..2π behind cube, front 0..π in front!)
    const orbitConfigs = [
      {
        rx: Math.min(contentW * 0.49, cubeW * 0.72),
        ry: Math.min(cubeH * 0.24, 118 * unit),
        rot: -0.28 + Math.sin(localT * 0.55) * 0.03,
        backColor: 'rgba(232, 116, 74, 0.34)',
        frontColor: 'rgba(242, 138, 91, 0.80)',
        beadColor: '#FFD2B3',
        beadGlow: 'rgba(242, 122, 73, 0.85)',
        lineW: Math.max(1.8, 2.8 * unit),
        ang: localT * 1.65 + 0.5,
      },
      {
        rx: Math.min(contentW * 0.51, cubeW * 0.78),
        ry: Math.min(cubeH * 0.21, 104 * unit),
        rot: 0.24 - Math.sin(localT * 0.48) * 0.03,
        backColor: 'rgba(126, 170, 196, 0.28)',
        frontColor: 'rgba(150, 196, 223, 0.72)',
        beadColor: '#D4EEFF',
        beadGlow: 'rgba(126, 170, 196, 0.82)',
        lineW: Math.max(1.5, 2.2 * unit),
        ang: -localT * 1.32 + 2.35,
      },
    ]

    const drawOrbitHalf = (isFront) => {
      for (const orb of orbitConfigs) {
        const startA = isFront ? 0 : Math.PI
        const endA = isFront ? Math.PI : Math.PI * 2
        ctx.save()
        ctx.strokeStyle = isFront ? orb.frontColor : orb.backColor
        ctx.lineWidth = isFront ? orb.lineW : orb.lineW * 0.82
        if (isFront) safeShadow(ctx, orb.beadGlow, Math.round(12 * unit))
        traceEllipseArc(ctx, faceCx, faceCy + Math.round(faceH * 0.06), orb.rx, orb.ry, orb.rot, startA, endA)
        ctx.stroke()
        clearShadow(ctx)

        // 沿 3D 轨道运行的高亮发光珠（按 sin(ang) >= 0 自动分前后遮挡层）
        const beadIsFront = Math.sin(orb.ang) >= 0
        if (beadIsFront === isFront) {
          const lx = Math.cos(orb.ang) * orb.rx
          const ly = Math.sin(orb.ang) * orb.ry
          const cosR = Math.cos(orb.rot)
          const sinR = Math.sin(orb.rot)
          const bx = faceCx + lx * cosR - ly * sinR
          const by = faceCy + Math.round(faceH * 0.06) + lx * sinR + ly * cosR
          const beadR = Math.max(4, (isFront ? 6.5 : 5) * unit)

          const halo = safeRadialGrad(ctx, bx, by, 1, bx, by, beadR * 3.2, [
            [0, orb.beadGlow],
            [1, 'rgba(0,0,0,0)'],
          ], orb.beadGlow)
          ctx.fillStyle = halo
          ctx.beginPath()
          ctx.arc(bx, by, beadR * 3.2, 0, Math.PI * 2)
          ctx.fill()

          ctx.fillStyle = orb.beadColor
          ctx.beginPath()
          ctx.arc(bx, by, beadR, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }
    }

    ctx.save()
    if (cubeScale !== 1 || floatY !== 0) {
      safeTranslate(ctx, cx, cy + floatY)
      safeScale(ctx, cubeScale, cubeScale)
      safeTranslate(ctx, -cx, -cy)
    }

    // === BACK DEPTH LAYER (behind the 3D ceramic cube) ===
    const radarPulse = 0.985 + 0.025 * Math.sin(localT * 2.5)
    const radarR = Math.min(contentW * 0.46, Math.max(cubeW, cubeH) * 0.66) * radarPulse
    ctx.save()
    ctx.strokeStyle = 'rgba(224, 114, 74, 0.22)'
    ctx.lineWidth = Math.max(1.5, 2.2 * unit)
    ctx.beginPath()
    ctx.arc(faceCx, faceCy, radarR, 0, Math.PI * 2)
    ctx.stroke()

    safeSetLineDash(ctx, [6, 10])
    ctx.strokeStyle = 'rgba(224, 114, 74, 0.11)'
    ctx.lineWidth = Math.max(1, 1.4 * unit)
    ctx.beginPath()
    ctx.arc(faceCx, faceCy, radarR * 1.12, 0, Math.PI * 2)
    ctx.stroke()
    safeSetLineDash(ctx, [])
    ctx.restore()

    drawOrbitHalf(false)

    // === STUDIO FLOOR DROP SHADOW ===
    const shadowCy = y + cubeH + Math.round(12 * unit)
    const floorGrad = safeRadialGrad(ctx, cx, shadowCy, Math.round(18 * unit), cx, shadowCy, cubeW * 0.56, [
      [0, 'rgba(0, 0, 0, 0.68)'],
      [0.65, 'rgba(0, 0, 0, 0.26)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ], 'rgba(0, 0, 0, 0.28)')
    ctx.fillStyle = floorGrad
    traceEllipse(ctx, cx, shadowCy, cubeW * 0.52, Math.round(18 * unit))
    ctx.fill()

    // === MIDDLE LAYER: TRUE 3D EXTRUDED DIETER-RAMS CERAMIC CUBE ===
    // 5 层连续斜向倒角挤压实体侧壁 + 底壁，呈现厚重陶瓷物理块感
    const extrudeSteps = 5
    for (let s = extrudeSteps; s >= 1; s -= 1) {
      const f = s / extrudeSteps
      const sx = faceX + depthX * f
      const sy = faceY + depthY * f
      const wallGrad = safeLinearGrad(ctx, sx, sy, sx + faceW, sy + faceH, [
        [0, '#D4CCBE'],
        [0.48, '#BEB5A6'],
        [1, '#988F81'],
      ], '#BEB5A6')
      traceRoundedRect(ctx, sx, sy, faceW, faceH, radius)
      ctx.fillStyle = wallGrad
      ctx.fill()
    }
    // 3D 外壳底边微弱暗角边线
    traceRoundedRect(ctx, faceX + depthX, faceY + depthY, faceW, faceH, radius)
    ctx.strokeStyle = 'rgba(30, 26, 22, 0.36)'
    ctx.lineWidth = Math.max(1, 1.4 * unit)
    ctx.stroke()

    // 正面哑光米白陶瓷面板
    const frontGrad = safeLinearGrad(ctx, faceX, faceY, faceX + faceW, faceY + faceH, [
      [0, '#F7F3EB'],
      [0.52, '#EBE3D5'],
      [1, '#DED5C4'],
    ], '#EAE3D6')
    traceRoundedRect(ctx, faceX, faceY, faceW, faceH, radius)
    ctx.fillStyle = frontGrad
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.80)'
    ctx.lineWidth = Math.max(1.5, 2.2 * unit)
    ctx.stroke()

    // 陶瓷面板内嵌深黑光泽玻璃屏（顶部/左右统一留边，底部留出博朗陶瓷下巴）
    const bezelPad = Math.round(Math.min(28 * unit, Math.max(12 * unit, Math.min(faceW, faceH) * 0.06)))
    const showChin = faceH >= Math.round(230 * unit)
    const chinH = showChin ? Math.round(Math.min(66 * unit, Math.max(40 * unit, faceH * 0.14))) : bezelPad
    const scrX = faceX + bezelPad
    const scrY = faceY + bezelPad
    const scrW = Math.max(60, faceW - bezelPad * 2)
    const scrH = Math.max(60, faceH - bezelPad - chinH)
    const scrR = Math.round(Math.min(22 * unit, Math.min(scrW, scrH) * 0.10))

    // 玻璃屏外凹槽暗圈
    traceRoundedRect(ctx, scrX - 2, scrY - 2, scrW + 4, scrH + 4, scrR + 2)
    ctx.fillStyle = 'rgba(35, 30, 25, 0.26)'
    ctx.fill()

    // 深邃黑曜石光泽玻璃屏
    traceRoundedRect(ctx, scrX, scrY, scrW, scrH, scrR)
    const glassGrad = safeLinearGrad(ctx, scrX, scrY, scrX + scrW, scrY + scrH, [
      [0, '#1B1E25'],
      [0.44, '#111318'],
      [1, '#08090C'],
    ], '#101216')
    ctx.fillStyle = glassGrad
    ctx.fill()

    // 玻璃屏左上对角镜面高光 + 0.08s..1.05s 横向变宽镜眩光
    ctx.save()
    traceRoundedRect(ctx, scrX, scrY, scrW, scrH, scrR)
    ctx.clip()

    const sheenGrad = safeLinearGrad(ctx, scrX, scrY, scrX + scrW * 0.65, scrY + scrH * 0.55, [
      [0, 'rgba(255, 255, 255, 0.085)'],
      [0.52, 'rgba(255, 255, 255, 0.025)'],
      [1, 'rgba(255, 255, 255, 0)'],
    ], 'rgba(255, 255, 255, 0.04)')
    ctx.fillStyle = sheenGrad
    ctx.beginPath()
    ctx.moveTo(scrX, scrY)
    ctx.lineTo(scrX + scrW * 0.72, scrY)
    ctx.lineTo(scrX + scrW * 0.28, scrY + scrH * 0.62)
    ctx.lineTo(scrX, scrY + scrH * 0.62)
    ctx.closePath()
    ctx.fill()

    // 玻璃屏内部微妙微点阵质感
    ctx.fillStyle = 'rgba(255, 255, 255, 0.024)'
    const dotStep = Math.max(24, Math.round(32 * unit))
    for (let gy = scrY + dotStep; gy < scrY + scrH - 8; gy += dotStep) {
      for (let gx = scrX + dotStep; gx < scrX + scrW - 8; gx += dotStep) {
        ctx.fillRect(gx, gy, 1.5, 1.5)
      }
    }

    // 屏幕顶部金属序号（左上）+ 小数精度里程表（右上）
    const showTopMeta = scrH >= Math.round(138 * unit)
    const metaTopPad = Math.round(Math.min(20 * unit, Math.max(10 * unit, scrH * 0.055)))
    const metaFontSize = Math.round(Math.min(24 * unit, Math.max(15 * unit, scrH * 0.075)))
    let figureBounds
    let labelBounds

    if (showTopMeta) {
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.font = `700 ${metaFontSize}px ${mono}`
      ctx.fillStyle = '#9EA6B0'
      ctx.fillText(elementNumber, scrX + Math.round(20 * unit), scrY + metaTopPad)
    }

    const bottomPad = Math.round(Math.min(22 * unit, Math.max(8 * unit, scrH * 0.065)))
    const labelSize = Math.round(Math.min(24 * unit, Math.max(15 * unit, scrH * 0.085)))
    const labelLineH = Math.round(labelSize * 1.24)
    const maxLabelLines = scrH < Math.round(145 * unit) ? 1 : 2
    const labelText = metricInfo ? metricInfo.label : (subline || headlineText)

    ctx.font = `600 ${labelSize}px ${sans}`
    const labelLines = labelText ? wrapTextLocal(ctx, labelText, scrW - Math.round(36 * unit), maxLabelLines) : []
    const labelBlockH = labelLines.length * labelLineH
    const labelBaseY = scrY + scrH - bottomPad - labelBlockH

    const topMetaBottom = showTopMeta ? scrY + metaTopPad + Math.round(metaFontSize * 1.35) : scrY + Math.round(8 * unit)

    if (hasExplicitSymbol) {
      // 英雄元素模式（如 M4）：右上角滚屏里程表 (2.74T) + 中央巨型金属香槟铜符号 (M4) + 底部指标标签
      const odoSize = Math.round(Math.min(26 * unit, Math.max(16 * unit, scrH * 0.085)))
      if (metricInfo && showTopMeta) {
        ctx.textAlign = 'right'
        ctx.textBaseline = 'top'
        ctx.font = `800 ${odoSize}px ${mono}`
        ctx.fillStyle = '#E8B968'
        ctx.fillText(metricInfo.value, scrX + scrW - Math.round(20 * unit), scrY + metaTopPad - Math.round(1 * unit))
        figureBounds = {
          y: scrY + metaTopPad - Math.round(1 * unit),
          height: odoSize,
          bottomY: scrY + metaTopPad - Math.round(1 * unit) + odoSize,
        }
      }

      const symGap = Math.round(Math.max(6 * unit, scrH * 0.03))
      const symTopLimit = topMetaBottom + symGap
      const symAvailH = Math.max(Math.round(32 * unit), labelBaseY - symGap - symTopLimit)
      const maxSymSize = Math.floor(Math.min(186 * unit, scrH * 0.54, symAvailH * 0.96))
      const symSize = fitMonoFontSize(ctx, elementSymbol, scrW - Math.round(36 * unit), maxSymSize, Math.round(32 * unit), mono)
      const symY = symTopLimit + Math.max(0, Math.floor((symAvailH - symSize) * 0.45))

      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.font = `900 ${symSize}px ${mono}`
      ctx.fillStyle = safeLinearGrad(ctx, scrX, symY, scrX, symY + symSize, [
        [0, '#FCE4C4'],
        [0.52, '#E69E68'],
        [1, '#B86538'],
      ], '#E69E68')
      safeShadow(ctx, 'rgba(230, 158, 104, 0.42)', Math.round(26 * unit))
      ctx.fillText(elementSymbol, scrX + scrW / 2, symY)
      clearShadow(ctx)

      if (!figureBounds) {
        figureBounds = { y: symY, height: symSize, bottomY: symY + symSize }
      }
    } else {
      // 数据主角模式（无显式 elementSymbol，如 2.74T / 285% / 7/10）：中央巨型金属指标 + 底部标签（严格零碰撞）
      const heroVal = metricInfo ? metricInfo.value : 'M4'
      const figGap = Math.round(Math.max(8 * unit, scrH * 0.05))
      const figTopLimit = topMetaBottom + Math.round(Math.max(4 * unit, scrH * 0.03))
      const figAvailH = Math.max(Math.round(20 * unit), labelBaseY - figGap - figTopLimit)
      const maxFigSize = Math.floor(Math.min(148 * unit, scrH * 0.48, figAvailH * 0.94))
      const figSize = fitMonoFontSize(ctx, heroVal, scrW - Math.round(36 * unit), maxFigSize, Math.round(18 * unit), mono)
      const figY = figTopLimit + Math.max(0, Math.floor((figAvailH - figSize) * 0.45))

      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.font = `900 ${figSize}px ${mono}`
      ctx.fillStyle = safeLinearGrad(ctx, scrX, figY, scrX, figY + figSize, [
        [0, '#FCE4C4'],
        [0.52, '#E69E68'],
        [1, '#B86538'],
      ], '#E69E68')
      safeShadow(ctx, 'rgba(230, 158, 104, 0.38)', Math.round(20 * unit))
      ctx.fillText(heroVal, scrX + scrW / 2, figY)
      clearShadow(ctx)

      figureBounds = { y: figY, height: figSize, bottomY: figY + figSize }
    }

    // 玻璃屏底部说明文字
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.font = `600 ${labelSize}px ${sans}`
    ctx.fillStyle = '#CFC7B9'
    for (let i = 0; i < labelLines.length; i += 1) {
      ctx.fillText(labelLines[i], scrX + scrW / 2, labelBaseY + i * labelLineH)
    }
    labelBounds = { y: labelBaseY, height: labelBlockH, bottomY: labelBaseY + labelBlockH }

    // 0.08s -> 1.05s 横向变宽镜眩光光束扫过玻璃屏（含高光核心热斑）
    const flareP = clamp((localT - 0.08) / 0.97, 0, 1)
    if (localT >= 0.08 && localT <= 1.08) {
      const flareAlpha = Math.sin(flareP * Math.PI)
      const flareX = lerp(scrX - scrW * 0.12, scrX + scrW * 1.12, easeOutQuart(flareP))
      const flareY = scrY + scrH * 0.44
      ctx.save()
      ctx.globalAlpha = flareAlpha * 0.92
      const beamW = scrW * 0.96
      const outerH = Math.max(10, Math.round(26 * unit))
      ctx.fillStyle = safeLinearGrad(ctx, flareX - beamW / 2, flareY, flareX + beamW / 2, flareY, [
        [0, 'rgba(255, 240, 214, 0)'],
        [0.35, 'rgba(246, 178, 124, 0.42)'],
        [0.5, 'rgba(255, 252, 244, 0.92)'],
        [0.65, 'rgba(246, 178, 124, 0.42)'],
        [1, 'rgba(255, 240, 214, 0)'],
      ], 'rgba(255, 246, 228, 0.45)')
      ctx.fillRect(flareX - beamW / 2, flareY - outerH / 2, beamW, outerH)

      const coreH = Math.max(2, Math.round(4 * unit))
      ctx.fillStyle = safeLinearGrad(ctx, flareX - beamW * 0.4, flareY, flareX + beamW * 0.4, flareY, [
        [0, 'rgba(255, 255, 255, 0)'],
        [0.5, 'rgba(255, 255, 255, 0.98)'],
        [1, 'rgba(255, 255, 255, 0)'],
      ], '#FFFFFF')
      ctx.fillRect(flareX - beamW * 0.4, flareY - coreH / 2, beamW * 0.8, coreH)

      const hotR = Math.round(36 * unit)
      const hotGrad = safeRadialGrad(ctx, flareX, flareY, 2, flareX, flareY, hotR, [
        [0, 'rgba(255, 254, 248, 0.95)'],
        [0.45, 'rgba(246, 188, 132, 0.45)'],
        [1, 'rgba(246, 188, 132, 0)'],
      ], 'rgba(255, 250, 240, 0.55)')
      ctx.fillStyle = hotGrad
      ctx.beginPath()
      ctx.arc(flareX, flareY, hotR, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }

    ctx.restore() // 结束玻璃屏裁剪

    // 玻璃屏细高光描边
    traceRoundedRect(ctx, scrX, scrY, scrW, scrH, scrR)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.lineWidth = Math.max(1, 1.3 * unit)
    ctx.stroke()

    // 博朗陶瓷下巴区：左下双音孔 + 中央雕刻中文微标 + 右下脉冲状态灯
    if (showChin) {
      const chinCy = scrY + scrH + chinH * 0.52
      ctx.fillStyle = '#4B453F'
      const dotR = Math.max(2.5, 4 * unit)
      ctx.beginPath()
      ctx.arc(scrX + Math.round(14 * unit), chinCy, dotR, 0, Math.PI * 2)
      ctx.arc(scrX + Math.round(28 * unit), chinCy, dotR, 0, Math.PI * 2)
      ctx.fill()

      if (glyphChar) {
        ctx.fillStyle = '#3B3732'
        ctx.font = `800 ${Math.round(Math.min(30 * unit, chinH * 0.48))}px ${sans}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(glyphChar, faceCx, chinCy + Math.round(1 * unit))
      }

      const ledPulse = 0.65 + 0.35 * Math.sin(localT * 5.2)
      const ledX = scrX + scrW - Math.round(16 * unit)
      ctx.save()
      ctx.globalAlpha = ledPulse
      ctx.fillStyle = '#E8744A'
      safeShadow(ctx, 'rgba(232, 116, 74, 0.78)', Math.round(8 * unit))
      ctx.beginPath()
      ctx.arc(ledX, chinCy, Math.max(3, 4.2 * unit), 0, Math.PI * 2)
      ctx.fill()
      clearShadow(ctx)
      ctx.restore()
    }

    // === FRONT DEPTH LAYER (drawn IN FRONT of the 3D ceramic cube!) ===
    drawOrbitHalf(true)

    ctx.restore()

    return {
      plaqueBounds: { x, y, w: cubeW, h: cubeH, bottomY: y + cubeH },
      figureBounds,
      labelBounds,
    }
  }

  /* --------------------------------------------------------------------------
   * Beat 2: Code2Video 3D Segmented Energy Pillar & White-Ceramic Active Core
   * -------------------------------------------------------------------------- */
  const drawChapterPill = (centerX, pillY, pillText, progressRatio, showDots = true) => {
    const pillH = Math.round(40 * unit)
    ctx.save()
    ctx.font = `700 ${Math.round(19 * unit)}px ${mono}`
    const txtW = ctx.measureText(pillText).width
    const pillW = Math.min(contentW * 0.76, Math.ceil(txtW + 52 * unit))
    const px = Math.round(centerX - pillW / 2)

    traceRoundedRect(ctx, px, pillY, pillW, pillH, Math.round(20 * unit))
    ctx.fillStyle = 'rgba(24, 26, 30, 0.92)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.lineWidth = Math.max(1, 1.2 * unit)
    ctx.stroke()

    ctx.fillStyle = '#F27A49'
    ctx.beginPath()
    ctx.arc(px + Math.round(20 * unit), pillY + pillH / 2, Math.round(4.5 * unit), 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#EFE8DC'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(pillText, px + Math.round(34 * unit), pillY + pillH / 2 + 0.5)

    if (showDots) {
      const nDots = 12
      const dotGap = Math.round(12 * unit)
      const dotsW = (nDots - 1) * dotGap
      const dotStartX = centerX - dotsW / 2
      const dotY = pillY + pillH + Math.round(14 * unit)
      const litDots = Math.max(1, Math.round(clamp(progressRatio, 0, 1) * nDots))
      for (let i = 0; i < nDots; i += 1) {
        ctx.fillStyle = i < litDots ? '#F27A49' : 'rgba(255, 255, 255, 0.18)'
        ctx.beginPath()
        ctx.arc(dotStartX + i * dotGap, dotY, Math.round(2.8 * unit), 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
  }

  const drawBeat2EnergyCompare = (alpha) => {
    const bt2 = Math.max(0, localT - beat2Start)
    const enter2 = easeOutCubic(clamp(bt2 / 0.34, 0, 1))
    const beat2Title = String(props.beat2Title || '稀疏架构 · 算力效率反差').trim()
    const eLeft = {
      value: String(props.energyLeft?.value || metricInfo?.value || '2.74T'),
      label: String(props.energyLeft?.label || metricInfo?.label || '总参数容量'),
      sub: String(props.energyLeft?.sub || subline || '原生多模态 MoE'),
      segments: Math.max(5, Math.min(16, Math.round(Number(props.energyLeft?.segments) || 10))),
      lit: Math.max(1, Math.min(16, Math.round(Number(props.energyLeft?.lit) || 10))),
    }
    const eRight = {
      value: String(props.energyRight?.value || '66B'),
      label: String(props.energyRight?.label || '单次稀疏激活'),
      sub: String(props.energyRight?.sub || '仅激活 2.4% · 推理飙速'),
      segments: Math.max(6, Math.min(16, Math.round(Number(props.energyRight?.segments) || 12))),
      lit: Math.max(1, Math.min(16, Math.round(Number(props.energyRight?.lit) || 4))),
    }

    const scale2 = lerp(1.04, 1.0, enter2) * lerp(1.0, 0.94, t23)
    const stageCx = safeLeft + contentW / 2
    const stageCy = safeTop + usableH / 2

    ctx.save()
    ctx.globalAlpha = alpha
    if (scale2 !== 1) {
      safeTranslate(ctx, stageCx, stageCy)
      safeScale(ctx, scale2, scale2)
      safeTranslate(ctx, -stageCx, -stageCy)
    }

    // 顶部章节标题 + 右上微标
    const headSize = Math.round((isLandscape ? 42 : 44) * unit)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.font = `900 ${headSize}px ${sans}`
    ctx.fillStyle = isDark ? '#F5EFE6' : '#1F1E1C'
    const headLines = wrapTextLocal(ctx, beat2Title, contentW - Math.round(140 * unit), 2)
    const headLineH = Math.round(headSize * 1.20)
    for (let i = 0; i < headLines.length; i += 1) {
      ctx.fillText(headLines[i], safeLeft, safeTop + i * headLineH)
    }

    const tagText = 'SPARSE MOE'
    ctx.font = `700 ${Math.round(17 * unit)}px ${mono}`
    const tagW = Math.ceil(ctx.measureText(tagText).width + 24 * unit)
    const tagH = Math.round(32 * unit)
    traceRoundedRect(ctx, safeLeft + contentW - tagW, safeTop + Math.round(6 * unit), tagW, tagH, Math.round(10 * unit))
    ctx.fillStyle = 'rgba(242, 122, 73, 0.16)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(242, 122, 73, 0.42)'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.fillStyle = '#F29A6E'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(tagText, safeLeft + contentW - tagW / 2, safeTop + Math.round(6 * unit) + tagH / 2)

    // 底部章节进度条预留
    const pillReserve = Math.round(72 * unit)
    const colTop = safeTop + headLines.length * headLineH + Math.round(24 * unit)
    const colH = Math.max(Math.round(260 * unit), usableBottom - pillReserve - colTop - Math.round(16 * unit))
    const centerGap = Math.round((isLandscape ? 110 : 68) * unit)
    const colW = Math.floor((contentW - centerGap) / 2)
    const leftX = safeLeft
    const rightX = safeLeft + colW + centerGap

    // --- Left Column: Dark Matte Architectural Energy Pillar (e.g. 2.74T) ---
    const colR = Math.round(24 * unit)
    const depth = Math.round(10 * unit)
    traceRoundedRect(ctx, leftX + depth * 0.5, colTop + depth, colW, colH - depth, colR)
    ctx.fillStyle = '#0A0B0E'
    ctx.fill()

    const leftBodyH = colH - depth
    const leftGrad = safeLinearGrad(ctx, leftX, colTop, leftX, colTop + leftBodyH, [
      [0, '#1E2128'],
      [1, '#121418'],
    ], '#181B20')
    traceRoundedRect(ctx, leftX, colTop, colW, leftBodyH, colR)
    ctx.fillStyle = leftGrad
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
    ctx.lineWidth = Math.max(1.2, 1.5 * unit)
    ctx.stroke()

    const lPad = Math.round(24 * unit)
    const lInnerW = colW - lPad * 2
    const valSize = fitMonoFontSize(ctx, eLeft.value, lInnerW, Math.round(54 * unit), Math.round(32 * unit), mono)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.font = `900 ${valSize}px ${mono}`
    ctx.fillStyle = '#F6B07B'
    ctx.fillText(eLeft.value, leftX + lPad, colTop + Math.round(20 * unit))

    const lblSize = Math.round(22 * unit)
    ctx.font = `700 ${lblSize}px ${sans}`
    ctx.fillStyle = '#F2ECE2'
    ctx.fillText(
      wrapTextLocal(ctx, eLeft.label, lInnerW, 1)[0] || eLeft.label,
      leftX + lPad,
      colTop + Math.round(20 * unit) + Math.round(valSize * 1.12),
    )

    const segAreaTop = colTop + Math.round(24 * unit) + Math.round(valSize * 1.12) + Math.round(lblSize * 1.65)
    const subReserve = Math.round(44 * unit)
    const segAreaH = Math.max(Math.round(90 * unit), colTop + leftBodyH - subReserve - segAreaTop)
    const segGap = Math.round(Math.max(5 * unit, segAreaH * 0.025))
    const segH = Math.max(6, Math.floor((segAreaH - segGap * (eLeft.segments - 1)) / eLeft.segments))

    for (let i = 0; i < eLeft.segments; i += 1) {
      // 从下往上逐节爆发点亮
      const fromBottomIdx = eLeft.segments - 1 - i
      const sy = segAreaTop + i * (segH + segGap)
      const isTargetLit = fromBottomIdx < eLeft.lit
      const segDelay = 0.08 + fromBottomIdx * 0.085
      const segP = isTargetLit ? easeOutCubic(clamp((bt2 - segDelay) / 0.24, 0, 1)) : 0

      traceRoundedRect(ctx, leftX + lPad, sy, lInnerW, segH, Math.round(6 * unit))
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
      ctx.fill()

      if (segP > 0.01) {
        const barW = Math.max(8, lInnerW * segP)
        traceRoundedRect(ctx, leftX + lPad, sy, barW, segH, Math.round(6 * unit))
        ctx.fillStyle = safeLinearGrad(ctx, leftX + lPad, sy, leftX + lPad + lInnerW, sy, [
          [0, '#F6A76A'],
          [0.6, '#E87C4C'],
          [1, '#C95436'],
        ], '#E88252')
        ctx.fill()
      }
    }

    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.font = `600 ${Math.round(18 * unit)}px ${sans}`
    ctx.fillStyle = '#A69E92'
    ctx.fillText(
      wrapTextLocal(ctx, eLeft.sub, lInnerW, 1)[0] || eLeft.sub,
      leftX + lPad,
      colTop + leftBodyH - Math.round(subReserve * 0.5),
    )

    // --- Right Column: 3D White-Ceramic Beveled Battery / Core Housing (e.g. 66B) ---
    const capH = Math.round(14 * unit)
    const capW = Math.round(colW * 0.34)
    const batTop = colTop + capH
    const batH = leftBodyH - capH
    const batDepth = Math.round(12 * unit)

    // 电池顶部陶瓷电极帽
    traceRoundedRect(ctx, rightX + (colW - capW) / 2, colTop, capW, capH + 4, [Math.round(7 * unit), Math.round(7 * unit), 0, 0])
    ctx.fillStyle = '#D5CCBD'
    ctx.fill()

    // 3D 陶瓷厚度挤压层
    traceRoundedRect(ctx, rightX + batDepth * 0.6, batTop + batDepth * 0.85, colW - batDepth * 0.6, batH, colR)
    ctx.fillStyle = '#B5ACA0'
    ctx.fill()

    // 白色博朗哑光陶瓷电池壳体
    const ceramW = colW - batDepth * 0.6
    const ceramGrad = safeLinearGrad(ctx, rightX, batTop, rightX + ceramW, batTop + batH, [
      [0, '#F8F4EC'],
      [0.52, '#EAE2D4'],
      [1, '#D8CEBD'],
    ], '#EAE2D4')
    traceRoundedRect(ctx, rightX, batTop, ceramW, batH, colR)
    ctx.fillStyle = ceramGrad
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
    ctx.lineWidth = Math.max(1.5, 2 * unit)
    ctx.stroke()

    const rPad = Math.round(22 * unit)
    const rInnerW = ceramW - rPad * 2
    const rValSize = fitMonoFontSize(ctx, eRight.value, rInnerW, Math.round(54 * unit), Math.round(32 * unit), mono)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.font = `900 ${rValSize}px ${mono}`
    ctx.fillStyle = '#1E313D'
    ctx.fillText(eRight.value, rightX + rPad, batTop + Math.round(18 * unit))

    ctx.font = `800 ${lblSize}px ${sans}`
    ctx.fillStyle = '#3B3732'
    ctx.fillText(
      wrapTextLocal(ctx, eRight.label, rInnerW, 1)[0] || eRight.label,
      rightX + rPad,
      batTop + Math.round(18 * unit) + Math.round(rValSize * 1.10),
    )

    // 深色内嵌电池核心仓（雾霾蓝/鼠尾草绿脉冲激活格 + 磨砂玻璃闲置格）
    const bayTop = batTop + Math.round(22 * unit) + Math.round(rValSize * 1.10) + Math.round(lblSize * 1.55)
    const bayBottom = batTop + batH - Math.round(subReserve)
    const bayH = Math.max(Math.round(84 * unit), bayBottom - bayTop)
    traceRoundedRect(ctx, rightX + rPad, bayTop, rInnerW, bayH, Math.round(14 * unit))
    ctx.fillStyle = '#12161B'
    ctx.fill()

    const cellPad = Math.round(10 * unit)
    const cellW = rInnerW - cellPad * 2
    const cellAreaH = Math.max(40, bayH - cellPad * 2)
    const cellGap = Math.round(Math.max(4 * unit, cellAreaH * 0.022))
    const cellH = Math.max(5, Math.floor((cellAreaH - cellGap * (eRight.segments - 1)) / eRight.segments))

    for (let i = 0; i < eRight.segments; i += 1) {
      const fromBottomIdx = eRight.segments - 1 - i
      const cyCell = bayTop + cellPad + i * (cellH + cellGap)
      const isLit = fromBottomIdx < eRight.lit
      const cellDelay = 0.24 + fromBottomIdx * 0.11
      const cellP = isLit ? easeOutCubic(clamp((bt2 - cellDelay) / 0.26, 0, 1)) : 0

      traceRoundedRect(ctx, rightX + rPad + cellPad, cyCell, cellW, cellH, Math.round(4 * unit))
      ctx.fillStyle = 'rgba(212, 228, 240, 0.10)'
      ctx.fill()

      if (cellP > 0.01) {
        const pulse = 0.86 + 0.14 * Math.sin(bt2 * 5.4 + fromBottomIdx * 0.7)
        ctx.save()
        ctx.globalAlpha = alpha * pulse
        traceRoundedRect(ctx, rightX + rPad + cellPad, cyCell, Math.max(6, cellW * cellP), cellH, Math.round(4 * unit))
        ctx.fillStyle = safeLinearGrad(ctx, rightX + rPad + cellPad, cyCell, rightX + rPad + cellPad + cellW, cyCell, [
          [0, '#8AD0EC'],
          [0.55, '#6EB4C4'],
          [1, '#7FC29B'],
        ], '#76B8C8')
        safeShadow(ctx, 'rgba(122, 198, 224, 0.65)', Math.round(10 * unit))
        ctx.fill()
        clearShadow(ctx)
        ctx.restore()
      }
    }

    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.font = `700 ${Math.round(18 * unit)}px ${sans}`
    ctx.fillStyle = '#544E46'
    ctx.fillText(
      wrapTextLocal(ctx, eRight.sub, rInnerW, 1)[0] || eRight.sub,
      rightX + rPad,
      batTop + batH - Math.round(subReserve * 0.5),
    )

    // --- Animated Luminous Energy Transfer Arcs (Left -> Right) ---
    const arcX0 = leftX + colW - Math.round(4 * unit)
    const arcX1 = rightX + Math.round(4 * unit)
    const arcMidX = (arcX0 + arcX1) / 2
    const arcYs = [colTop + leftBodyH * 0.42, colTop + leftBodyH * 0.66]

    for (let k = 0; k < arcYs.length; k += 1) {
      const y0 = arcYs[k]
      const y1 = arcYs[k] + (k === 0 ? -12 : 12) * unit
      const cpy = (y0 + y1) / 2 + (k === 0 ? -24 : 24) * unit

      ctx.save()
      safeSetLineDash(ctx, [6, 6])
      ctx.strokeStyle = k === 0 ? 'rgba(242, 154, 94, 0.68)' : 'rgba(134, 194, 223, 0.68)'
      ctx.lineWidth = Math.max(1.8, 2.4 * unit)
      ctx.beginPath()
      ctx.moveTo(arcX0, y0)
      safeQuadTo(ctx, arcMidX, cpy, arcX1, y1)
      ctx.stroke()
      safeSetLineDash(ctx, [])

      // 沿二次贝塞尔能量弧高速传输的光珠
      const u = (bt2 * 0.95 + k * 0.5) % 1
      const inv = 1 - u
      const bx = inv * inv * arcX0 + 2 * inv * u * arcMidX + u * u * arcX1
      const by = inv * inv * y0 + 2 * inv * u * cpy + u * u * y1
      ctx.fillStyle = k === 0 ? '#FFD4A8' : '#BCEBFF'
      safeShadow(ctx, k === 0 ? 'rgba(242, 154, 94, 0.9)' : 'rgba(134, 194, 223, 0.9)', Math.round(10 * unit))
      ctx.beginPath()
      ctx.arc(bx, by, Math.round(5 * unit), 0, Math.PI * 2)
      ctx.fill()
      clearShadow(ctx)
      ctx.restore()
    }

    // 底部章节指示胶囊 + 12 点进度条
    const b2Span = Math.max(1.2, (hasBeat3 ? beat3Start : safeDur) - beat2Start)
    drawChapterPill(stageCx, usableBottom - pillReserve + Math.round(8 * unit), '01 · 架构拆解', clamp(bt2 / b2Span, 0, 1), true)

    ctx.restore()
  }

  /* --------------------------------------------------------------------------
   * Beat 3: Code2Video Live 3-Widget Telemetry Proof Strip
   * -------------------------------------------------------------------------- */
  const drawBeat3TelemetryStrip = (alpha) => {
    const bt3 = Math.max(0, localT - beat3Start)
    const enter3 = easeOutCubic(clamp(bt3 / 0.34, 0, 1))
    const beat3Title = String(props.beat3Title || '实测数据 · 长板直接拉满').trim()
    const beat3Footer = String(props.beat3Footer || '速度 · 审美 · 性价比，三条长板同时拉满').trim()

    const scale3 = lerp(1.04, 1.0, enter3)
    const stageCx = safeLeft + contentW / 2
    const stageCy = safeTop + usableH / 2

    ctx.save()
    ctx.globalAlpha = alpha
    if (scale3 !== 1) {
      safeTranslate(ctx, stageCx, stageCy)
      safeScale(ctx, scale3, scale3)
      safeTranslate(ctx, -stageCx, -stageCy)
    }

    // 顶部微标 + 核心实证大标题
    const subKicker = 'TELEMETRY · HANDS-ON PROOF'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.font = `700 ${Math.round(17 * unit)}px ${mono}`
    ctx.fillStyle = '#9C948A'
    ctx.fillText(subKicker, stageCx, safeTop)

    const headSize = Math.round((isLandscape ? 44 : 46) * unit)
    ctx.font = `900 ${headSize}px ${sans}`
    ctx.fillStyle = isDark ? '#F5EFE6' : '#1F1E1C'
    const headLines = wrapTextLocal(ctx, beat3Title, contentW, 2)
    const headLineH = Math.round(headSize * 1.20)
    const headY = safeTop + Math.round(28 * unit)
    for (let i = 0; i < headLines.length; i += 1) {
      ctx.fillText(headLines[i], stageCx, headY + i * headLineH)
    }

    const footerPillH = Math.round(44 * unit)
    const conclusionH = Math.round(70 * unit)
    const footerGap = Math.round(14 * unit)
    const cardsTop = headY + headLines.length * headLineH + Math.round(24 * unit)
    const cardsBottomLimit = usableBottom - footerPillH - conclusionH - footerGap * 2
    const cardsH = Math.max(Math.round(240 * unit), Math.min(Math.round(470 * unit), cardsBottomLimit - cardsTop))

    const count = Math.max(1, telemetryCards.length)
    const cardGap = Math.round(18 * unit)
    const cardW = Math.floor((contentW - cardGap * (count - 1)) / count)

    for (let i = 0; i < count; i += 1) {
      const card = telemetryCards[i]
      const delay = i * 0.16
      const cardP = easeOutBack(clamp((bt3 - delay) / 0.44, 0, 1))
      const cardAlpha = clamp((bt3 - delay + 0.04) / 0.24, 0, 1)
      const animP = easeOutQuart(clamp((bt3 - delay - 0.08) / 0.72, 0, 1))
      const cxCard = safeLeft + i * (cardW + cardGap)
      const cyCard = cardsTop + Math.round((1 - cardP) * 28 * unit)
      const cardCenterX = cxCard + cardW / 2

      ctx.save()
      ctx.globalAlpha = alpha * Math.max(0.18, cardAlpha)

      // 暗玻璃卡片主体
      safeShadow(ctx, 'rgba(0, 0, 0, 0.42)', Math.round(24 * unit), 0, Math.round(12 * unit))
      traceRoundedRect(ctx, cxCard, cyCard, cardW, cardsH, Math.round(22 * unit))
      ctx.fillStyle = safeLinearGrad(ctx, cxCard, cyCard, cxCard, cyCard + cardsH, [
        [0, '#1B1E24'],
        [1, '#111318'],
      ], '#16181D')
      ctx.fill()
      clearShadow(ctx)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.lineWidth = Math.max(1.2, 1.5 * unit)
      ctx.stroke()

      // 顶部彩色细强调条
      traceRoundedRect(ctx, cxCard + Math.round(22 * unit), cyCard + Math.round(14 * unit), cardW - Math.round(44 * unit), Math.round(5 * unit), Math.round(3 * unit))
      ctx.fillStyle = card.accent
      ctx.fill()

      const vizTop = cyCard + Math.round(34 * unit)
      const textAreaH = Math.round(Math.min(110 * unit, cardsH * 0.30))
      const vizH = Math.max(Math.round(110 * unit), cardsH - textAreaH - Math.round(44 * unit))
      const vizCy = vizTop + vizH / 2

      if (card.kind === 'gauge') {
        // 环形发光进度仪表盘
        const r = Math.max(Math.round(38 * unit), Math.min(cardW * 0.34, vizH * 0.42))
        const ringW = Math.max(6, Math.round(11 * unit))

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)'
        ctx.lineWidth = ringW
        ctx.beginPath()
        ctx.arc(cardCenterX, vizCy, r, 0, Math.PI * 2)
        ctx.stroke()

        const startA = -Math.PI / 2
        const endA = startA + Math.PI * 2 * card.ratio * animP
        ctx.strokeStyle = card.accent
        ctx.lineCap = 'round'
        safeShadow(ctx, card.accent, Math.round(14 * unit))
        ctx.beginPath()
        ctx.arc(cardCenterX, vizCy, r, startA, endA)
        ctx.stroke()
        clearShadow(ctx)
        ctx.lineCap = 'butt'

        // 环形末端高亮珠
        const tipX = cardCenterX + Math.cos(endA) * r
        const tipY = vizCy + Math.sin(endA) * r
        ctx.fillStyle = '#FFF9F0'
        ctx.beginPath()
        ctx.arc(tipX, tipY, Math.round(4.5 * unit), 0, Math.PI * 2)
        ctx.fill()

        const valSize = fitMonoFontSize(ctx, card.value, r * 1.65, Math.round(42 * unit), Math.round(22 * unit), mono)
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = `900 ${valSize}px ${mono}`
        ctx.fillStyle = '#FAF6F0'
        ctx.fillText(card.value, cardCenterX, vizCy + 1)
      } else if (card.kind === 'bars') {
        // 顶部大号数值 + 6 根动态升起莫兰迪柱形图
        const valSize = fitMonoFontSize(ctx, card.value, cardW - Math.round(28 * unit), Math.round(44 * unit), Math.round(24 * unit), mono)
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        ctx.font = `900 ${valSize}px ${mono}`
        ctx.fillStyle = '#FAF6F0'
        ctx.fillText(card.value, cardCenterX, vizTop + Math.round(4 * unit))

        const chartTop = vizTop + Math.round(valSize * 1.28)
        const chartH = Math.max(Math.round(52 * unit), vizTop + vizH - chartTop - Math.round(8 * unit))
        const nBars = 6
        const chartPad = Math.round(24 * unit)
        const chartW = Math.max(60, cardW - chartPad * 2)
        const barGap = Math.round(8 * unit)
        const barW = Math.max(8, Math.floor((chartW - barGap * (nBars - 1)) / nBars))
        const heights = [0.42, 0.64, 0.56, 0.82, 0.94, 1.0]

        // 微弱参考底线
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
        ctx.fillRect(cxCard + chartPad, chartTop + chartH, chartW, 1.5)

        for (let b = 0; b < nBars; b += 1) {
          const bp = easeOutQuart(clamp((bt3 - delay - b * 0.06) / 0.48, 0, 1))
          const bh = Math.max(6, Math.round(chartH * heights[b] * card.ratio * bp))
          const bx = cxCard + chartPad + b * (barW + barGap)
          const by = chartTop + chartH - bh
          const isPeak = b >= nBars - 2
          traceRoundedRect(ctx, bx, by, barW, bh, [Math.round(5 * unit), Math.round(5 * unit), 0, 0])
          ctx.fillStyle = isPeak
            ? (b === nBars - 1 ? '#E8B968' : card.accent)
            : 'rgba(118, 159, 184, 0.34)'
          ctx.fill()
        }
      } else {
        // 脉冲雷达核心徽章（适合价格/速度极致长板）
        const coreR = Math.max(Math.round(36 * unit), Math.min(cardW * 0.28, vizH * 0.34))
        for (let ring = 0; ring < 3; ring += 1) {
          const rp = (bt3 * 0.72 + ring * 0.33) % 1
          const rr = coreR + rp * Math.round(34 * unit)
          ctx.save()
          ctx.globalAlpha = alpha * Math.max(0, (1 - rp) * 0.55)
          ctx.strokeStyle = card.accent
          ctx.lineWidth = Math.max(1.4, 2 * unit)
          ctx.beginPath()
          ctx.arc(cardCenterX, vizCy, rr, 0, Math.PI * 2)
          ctx.stroke()
          ctx.restore()
        }

        const discGrad = safeRadialGrad(ctx, cardCenterX, vizCy - coreR * 0.25, coreR * 0.1, cardCenterX, vizCy, coreR, [
          [0, 'rgba(127, 166, 136, 0.38)'],
          [0.7, 'rgba(232, 185, 104, 0.16)'],
          [1, 'rgba(20, 24, 22, 0.85)'],
        ], 'rgba(127, 166, 136, 0.24)')
        ctx.fillStyle = discGrad
        ctx.beginPath()
        ctx.arc(cardCenterX, vizCy, coreR, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = card.accent
        ctx.lineWidth = Math.max(2, 2.5 * unit)
        ctx.stroke()

        const valSize = fitMonoFontSize(ctx, card.value, coreR * 1.72, Math.round(40 * unit), Math.round(22 * unit), mono)
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = `900 ${valSize}px ${mono}`
        ctx.fillStyle = '#F8E6BD'
        ctx.fillText(card.value, cardCenterX, vizCy + 1)
      }

      // 卡片底部主标签 + 副说明
      const labelY = cyCard + cardsH - textAreaH + Math.round(6 * unit)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.font = `800 ${Math.round((cardW < 260 * unit ? 21 : 25) * unit)}px ${sans}`
      ctx.fillStyle = '#F5EFE6'
      ctx.fillText(
        wrapTextLocal(ctx, card.label, cardW - Math.round(24 * unit), 1)[0] || card.label,
        cardCenterX,
        labelY,
      )

      if (card.sub) {
        ctx.font = `500 ${Math.round((cardW < 260 * unit ? 16 : 18) * unit)}px ${sans}`
        ctx.fillStyle = '#9E968B'
        const subLines = wrapTextLocal(ctx, card.sub, cardW - Math.round(24 * unit), 2)
        for (let si = 0; si < subLines.length; si += 1) {
          ctx.fillText(subLines[si], cardCenterX, labelY + Math.round(34 * unit) + si * Math.round(22 * unit))
        }
      }

      ctx.restore()
    }

    // 底部结论玻璃条（左侧珊瑚橙发光竖条 + 一句话核心收束）
    const concY = cardsTop + cardsH + footerGap
    if (concY + conclusionH <= usableBottom - footerPillH) {
      traceRoundedRect(ctx, safeLeft, concY, contentW, conclusionH, Math.round(16 * unit))
      ctx.fillStyle = 'rgba(27, 29, 34, 0.94)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.lineWidth = Math.max(1.2, 1.5 * unit)
      ctx.stroke()

      traceRoundedRect(ctx, safeLeft + Math.round(16 * unit), concY + Math.round(14 * unit), Math.round(6 * unit), conclusionH - Math.round(28 * unit), Math.round(3 * unit))
      ctx.fillStyle = '#F27A49'
      ctx.fill()

      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = `800 ${Math.round(24 * unit)}px ${sans}`
      ctx.fillStyle = '#F5EFE6'
      ctx.fillText(
        wrapTextLocal(ctx, beat3Footer, contentW - Math.round(58 * unit), 1)[0] || beat3Footer,
        safeLeft + Math.round(36 * unit),
        concY + conclusionH / 2 + 1,
      )
    }

    // 底部章节胶囊
    drawChapterPill(stageCx, usableBottom - footerPillH + Math.round(4 * unit), '02 · 核心实证', 1, false)

    ctx.restore()
  }

  /* --------------------------------------------------------------------------
   * Render Active Beats with Smooth Cross-Dissolve Transitions
   * -------------------------------------------------------------------------- */
  let cubeMeta = { plaqueBounds: null, figureBounds: null, labelBounds: null }

  if (w1 > 0.01) {
    ctx.save()
    ctx.globalAlpha = w1
    if (t12 > 0.001) {
      const outScale = lerp(1.0, 0.94, t12)
      const scx = safeLeft + contentW / 2
      const scy = safeTop + usableH / 2
      safeTranslate(ctx, scx, scy)
      safeScale(ctx, outScale, outScale)
      safeTranslate(ctx, -scx, -scy)
    }

    if (isLandscape) {
      const leftW = Math.round(contentW * 0.50)
      drawBeat1Header(safeLeft, safeTop + Math.round(16 * unit), leftW, false, 3)

      const rightX = safeLeft + leftW + Math.round(36 * unit)
      const rightW = contentW - leftW - Math.round(36 * unit)
      const maxSquare = Math.min(rightW * 0.82, usableH * 0.86, Math.round(480 * unit))
      const cubeSize = Math.max(Math.round(180 * unit), Math.round(maxSquare))
      const cubeX = rightX + Math.round((rightW - cubeSize) / 2)
      const cubeY = safeTop + Math.round((usableH - cubeSize) / 2)

      cubeMeta = drawSculptedCeramicCube(cubeX, cubeY, cubeSize, cubeSize)
      if (showStamp && stampP > 0.01) {
        drawArchivalStamp(ctx, cubeX + cubeSize - Math.round(52 * unit), cubeY + Math.round(52 * unit), stampText, stampP, null, isDark, clamp(unit, 0.78, 1.0))
      }
    } else {
      const headerEndY = drawBeat1Header(safeLeft, safeTop, contentW, true, 3)
      const availableH = Math.max(0, usableBottom - headerEndY - Math.round(12 * unit))
      if (availableH >= Math.round(108 * unit)) {
        // 标准画幅优先呈现 510×510px 级正方体博朗陶瓷立方体；极限紧凑 1:1 优雅放宽确保数字与标签零碰撞
        const idealSquare = Math.min(Math.round(contentW * 0.56), Math.round(layout.contentH * 0.55), Math.round(516 * unit))
        const cubeH = Math.min(idealSquare, Math.max(Math.round(108 * unit), availableH - Math.round(18 * unit)))
        const cubeW = cubeH >= Math.round(280 * unit)
          ? cubeH
          : Math.min(contentW, Math.max(cubeH, Math.round(Math.min(contentW * 0.82, Math.max(cubeH * 1.65, 360 * unit)))))
        const cubeX = safeLeft + Math.round((contentW - cubeW) / 2)
        const cubeY = headerEndY + Math.round((availableH - cubeH) / 2)

        cubeMeta = drawSculptedCeramicCube(cubeX, cubeY, cubeW, cubeH)

        if (showStamp && stampP > 0.01) {
          const stampCy = cubeH < Math.round(170 * unit)
            ? safeTop + Math.round(58 * unit)
            : cubeY + Math.max(Math.round(54 * unit), Math.round(cubeH * 0.18))
          drawArchivalStamp(
            ctx,
            Math.min(safeLeft + contentW - Math.round(62 * unit), cubeX + cubeW - Math.round(32 * unit)),
            stampCy,
            stampText,
            stampP,
            null,
            isDark,
            clamp(unit, 0.78, 1.0),
          )
        }
      } else if (showStamp && stampP > 0.01) {
        drawArchivalStamp(ctx, safeLeft + contentW - Math.round(64 * unit), safeTop + Math.round(62 * unit), stampText, stampP, null, isDark, clamp(unit, 0.78, 1.0))
      }
    }
    ctx.restore()
  }

  if (w2 > 0.01) {
    drawBeat2EnergyCompare(w2)
  }

  if (w3 > 0.01) {
    drawBeat3TelemetryStrip(w3)
  }

  return {
    hookStyle: '3d-object',
    hookBeat,
    ...cubeMeta,
    cubeBounds: cubeMeta.plaqueBounds,
    odometerValue: metricInfo?.value || null,
    hasEnergyCompare: hasBeat2 && w2 > 0.05,
    hasTelemetryStrip: hasBeat3 && w3 > 0.05,
    hasPreviewStrip: hasBeat3 && w3 > 0.05,
    telemetryCount: telemetryCards.length,
    stampText: showStamp ? stampText : null,
  }
}

function drawKineticStarburstHook(ctx, scene, localT, duration, layout, _surface, stylePack, opts = {}) {
  const props = scene?.props || {}
  const { unit, isLandscape, safeLeft, safeTop, contentW, contentBottom, width, height } = layout
  const sans = stylePack?.typography?.sans || '"PingFang SC", sans-serif'
  const mono = stylePack?.typography?.mono || '"SF Mono", monospace'

  const safeDur = Math.max(1.2, Number(duration) || 4.6)
  const headlineText = String(scene?.headline || props.headline || opts.workTitle || '').trim()
  const subline = String(props.subline ?? props.subtitle ?? '').trim()
  const kicker = String(props.kicker || '深度实测').trim()
  const rawMetric = props.metric !== undefined ? props.metric : props.accentFigure
  const metricInfo = formatHookOdometer(rawMetric, props.accentLabel, localT, 0, Math.min(1.1, safeDur * 0.4))
  const heroWord = String(props.heroWord || metricInfo?.value || headlineText.slice(0, 8) || 'LIVE').trim()
  const elementSymbol = String(props.elementSymbol || '').trim()
  const showStamp = props.showStamp === true
  const stampText = String(props.stampText || '实测核验').trim()

  const centerX = safeLeft + contentW / 2
  const centerY = safeTop + (contentBottom - safeTop) * 0.46
  const isPaperHardCut = safeDur > 4.2 && localT >= 3.80

  let hookBeat = 'particle-hero'
  if (isPaperHardCut) hookBeat = 'paper-snap'
  else if (localT >= 2.10) hookBeat = 'metallic-punchline'
  else if (localT >= 0.90) hookBeat = 'star-split'

  if (isPaperHardCut) {
    // Beat D (3.80s -> end, duration > 4.2s): Instant High-Contrast Hard-Cut to Warm Cream Paper (#F1ECE2)
    fillWarmPaper(ctx, width, height)
    drawBlueprintDots(ctx, width, height, 'rgba(29, 27, 24, 0.055)', Math.round(44 * unit))

    const snapP = easeOutBack(clamp((localT - 3.80) / 0.36, 0, 1))
    const tileSize = Math.round((isLandscape ? 164 : 196) * unit)
    const tileY = Math.max(safeTop + Math.round(28 * unit), centerY - Math.round(tileSize * 0.92))
    const tileCx = centerX
    const tileCy = tileY + tileSize / 2

    ctx.save()
    safeShadow(ctx, 'rgba(24, 20, 15, 0.24)', Math.round(32 * unit), 0, Math.round(14 * unit))
    const scaledSize = Math.round(tileSize * (0.86 + 0.14 * snapP))
    traceRoundedRect(ctx, tileCx - scaledSize / 2, tileCy - scaledSize / 2, scaledSize, scaledSize, Math.round(scaledSize * 0.22))
    ctx.fillStyle = '#161513'
    ctx.fill()
    clearShadow(ctx)

    // 图标瓦片内部：发光四角星或元素符号
    if (elementSymbol) {
      ctx.fillStyle = '#E8B968'
      ctx.font = `900 ${Math.round(scaledSize * 0.40)}px ${mono}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(elementSymbol, tileCx, tileCy + 2)
    } else {
      drawFourPointStar(ctx, tileCx, tileCy, Math.round(scaledSize * 0.32), Math.round(scaledSize * 0.09), '#FAF6F0', 'rgba(232, 185, 104, 0.55)')
    }

    // 绕瓦片公转的雾霾蓝光点 (#769FB8)
    const orbitR = scaledSize * 0.68
    const orbitA = (localT - 3.80) * 2.4 - 0.6
    ctx.strokeStyle = 'rgba(118, 159, 184, 0.26)'
    ctx.lineWidth = Math.max(1.2, 1.8 * unit)
    ctx.beginPath()
    ctx.arc(tileCx, tileCy, orbitR, 0, Math.PI * 2)
    ctx.stroke()

    const dotX = tileCx + Math.cos(orbitA) * orbitR
    const dotY = tileCy + Math.sin(orbitA) * orbitR
    ctx.fillStyle = '#769FB8'
    safeShadow(ctx, 'rgba(118, 159, 184, 0.65)', 12)
    ctx.beginPath()
    ctx.arc(dotX, dotY, Math.round(8.5 * unit), 0, Math.PI * 2)
    ctx.fill()
    clearShadow(ctx)

    // 下方利落深墨锁版
    const lockY = tileCy + orbitR + Math.round(34 * unit)
    const headSize = Math.round((isLandscape ? 50 : 54) * unit)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.font = `900 ${headSize}px ${sans}`
    ctx.fillStyle = '#1F1E1C'
    const lockLines = wrapTextLocal(ctx, headlineText, contentW * 0.92, 2)
    const lockLineH = Math.round(headSize * 1.24)
    for (let i = 0; i < lockLines.length; i += 1) {
      if (lockY + (i + 1) * lockLineH > contentBottom) break
      ctx.fillText(lockLines[i], centerX, lockY + i * lockLineH)
    }

    const subText = subline || (metricInfo ? `${metricInfo.value} · ${metricInfo.label}` : '')
    const subY = lockY + lockLines.length * lockLineH + Math.round(16 * unit)
    if (subText && subY + Math.round(32 * unit) <= contentBottom) {
      ctx.font = `700 ${Math.round(26 * unit)}px ${sans}`
      ctx.fillStyle = '#9E332B'
      ctx.fillText(wrapTextLocal(ctx, subText, contentW * 0.88, 1)[0] || subText, centerX, subY)
    }
    ctx.restore()

    return {
      hookStyle: 'kinetic-starburst',
      hookBeat,
      hardCutPaper: true,
      stampText: showStamp ? stampText : null,
    }
  }

  // Beats A / B / C: Pure Obsidian Starfield (#050505)
  fillWarmCharcoal(ctx, width, height, true)
  drawEmberStarfield(ctx, width, height, localT, 20261240)

  if (localT < 0.90) {
    // Beat A (0.00s -> 0.90s): White Pre-Title + Metallic Particle-Stippled Hero Word
    const pA = easeOutBack(clamp(localT / 0.48, 0, 1))
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    ctx.fillStyle = '#FAF6F0'
    ctx.font = `800 ${Math.round(36 * unit)}px ${sans}`
    ctx.fillText(kicker, centerX, centerY - Math.round(112 * unit))

    const heroSize = fitMonoFontSize(ctx, heroWord, contentW * 0.90, Math.round((isLandscape ? 124 : 132) * unit), Math.round(54 * unit), mono)
    ctx.font = `900 ${heroSize}px ${mono}`
    const metalGrad = safeLinearGrad(ctx, centerX - contentW * 0.35, centerY, centerX + contentW * 0.35, centerY, [
      [0, '#9CC7E3'],
      [0.48, '#FAF6F0'],
      [1, '#E5784C'],
    ], '#FAF6F0')
    ctx.fillStyle = metalGrad
    safeShadow(ctx, 'rgba(229, 120, 76, 0.42)', Math.round(28 * unit))
    ctx.fillText(heroWord, centerX, centerY + Math.round((1 - pA) * 24 * unit))
    clearShadow(ctx)

    // 确定性金属粒子点画星尘环绕主词
    const stipples = getDeterministicParticles(20261241, 64, Math.round(contentW * 0.72), Math.round(heroSize * 1.4), ['#FAF6F0', '#F5B37E', '#9CC7E3'])
    const bx0 = centerX - contentW * 0.36
    const by0 = centerY - heroSize * 0.7
    for (let i = 0; i < stipples.length; i += 1) {
      const sp = stipples[i]
      ctx.globalAlpha = sp.a * (0.45 + 0.55 * Math.sin(localT * 8 + i))
      ctx.fillStyle = sp.color
      ctx.beginPath()
      ctx.arc(bx0 + sp.x, by0 + sp.y, Math.max(1.2, sp.r * unit), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  } else if (localT < 2.10) {
    // Beat B (0.90s -> 2.10s): Center 4-Point Star Explosion → Splits into Coral & Mist-Blue Orbiting Stars
    const bp = clamp((localT - 0.90) / 1.20, 0, 1)
    const burstP = easeOutQuart(clamp(bp / 0.32, 0, 1))
    const splitP = easeInOutCubic(clamp((bp - 0.24) / 0.76, 0, 1))

    // 冲击波光环
    ctx.save()
    ctx.strokeStyle = `rgba(246, 214, 174, ${(0.82 * (1 - burstP * 0.7)).toFixed(2)})`
    ctx.lineWidth = Math.max(2, (6 - burstP * 3.5) * unit)
    ctx.beginPath()
    ctx.arc(centerX, centerY, Math.round((46 + burstP * 240) * unit), 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()

    const maxSep = Math.min(contentW * 0.30, 260 * unit)
    const sep = lerp(0, maxSep, splitP)
    const orbitAng = splitP * 0.65
    const lx = centerX - Math.cos(orbitAng) * sep
    const ly = centerY - Math.sin(orbitAng) * sep * 0.36
    const rx = centerX + Math.cos(orbitAng) * sep
    const ry = centerY + Math.sin(orbitAng) * sep * 0.36

    // 连接双星的微光能量桥
    if (splitP > 0.1) {
      ctx.save()
      ctx.strokeStyle = 'rgba(245, 239, 230, 0.24)'
      ctx.lineWidth = Math.max(1.5, 2.2 * unit)
      ctx.beginPath()
      ctx.moveTo(lx, ly)
      ctx.lineTo(rx, ry)
      ctx.stroke()
      ctx.restore()
    }

    const rOuter = Math.round((78 + 26 * (1 - splitP)) * unit)
    const rInner = Math.round(rOuter * 0.25)
    drawFourPointStar(ctx, lx, ly, rOuter, rInner, '#FFFFFF', 'rgba(224, 114, 74, 0.58)')
    drawFourPointStar(ctx, rx, ry, rOuter, rInner, '#FFFFFF', 'rgba(118, 159, 184, 0.58)')
  } else {
    // Beat C (2.10s -> 3.80s): High-Impact Metallic Gradient 2-Line Punchline + Warm Golden Halo
    const cp = easeOutBack(clamp((localT - 2.10) / 0.42, 0, 1))
    const halo = safeRadialGrad(ctx, centerX, centerY, Math.round(20 * unit), centerX, centerY, Math.round(340 * unit), [
      [0, 'rgba(232, 185, 104, 0.34)'],
      [0.55, 'rgba(224, 114, 74, 0.14)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ], 'rgba(232, 185, 104, 0.18)')
    ctx.fillStyle = halo
    ctx.beginPath()
    ctx.arc(centerX, centerY, Math.round(340 * unit), 0, Math.PI * 2)
    ctx.fill()

    // 两侧微缩伴飞双星
    const flankX = Math.min(contentW * 0.42, 370 * unit)
    drawFourPointStar(ctx, centerX - flankX, centerY - Math.round(130 * unit), Math.round(36 * unit), Math.round(10 * unit), '#FAF6F0', 'rgba(224, 114, 74, 0.48)')
    drawFourPointStar(ctx, centerX + flankX, centerY + Math.round(124 * unit), Math.round(36 * unit), Math.round(10 * unit), '#FAF6F0', 'rgba(118, 159, 184, 0.48)')

    const dual = splitDualHeadline(headlineText, props.headlineTop, props.headlineAccent)
    const punchSize = Math.round((isLandscape ? 64 : 68) * unit)
    const punchLineH = Math.round(punchSize * 1.28)
    const lines = dual.accent ? [dual.top, dual.accent] : wrapTextLocal(ctx, headlineText, contentW * 0.92, 2)
    const startY = centerY - ((lines.length - 1) * punchLineH) / 2 + Math.round((1 - cp) * 26 * unit)

    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 ${punchSize}px ${sans}`
    const metalTextGrad = safeLinearGrad(ctx, centerX - contentW * 0.4, startY, centerX + contentW * 0.4, startY + punchLineH, [
      [0, '#9CC7E3'],
      [0.45, '#FAF6F0'],
      [1, '#F07A4B'],
    ], '#FAF6F0')
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillStyle = i === 0 ? '#FAF6F0' : metalTextGrad
      safeShadow(ctx, 'rgba(232, 185, 104, 0.32)', Math.round(22 * unit))
      ctx.fillText(wrapTextLocal(ctx, lines[i], contentW * 0.92, 1)[0] || lines[i], centerX, startY + i * punchLineH)
      clearShadow(ctx)
    }

    if (metricInfo) {
      const mY = startY + lines.length * punchLineH + Math.round(28 * unit)
      if (mY + Math.round(36 * unit) <= contentBottom) {
        ctx.font = `800 ${Math.round(32 * unit)}px ${mono}`
        ctx.fillStyle = '#E8B968'
        ctx.fillText(`${metricInfo.value} · ${metricInfo.label}`, centerX, mY)
      }
    }
    ctx.restore()
  }

  return {
    hookStyle: 'kinetic-starburst',
    hookBeat,
    hardCutPaper: false,
    stampText: showStamp ? stampText : null,
  }
}

export function drawHookHeroArchetype(ctx, scene, localT, duration, layout, surface, stylePack, opts = {}) {
  const hookStyle = resolveHookHeroStyle(scene)
  if (hookStyle === 'proof-whip') {
    return drawProofWhipHook(ctx, scene, localT, duration, layout, surface, stylePack, opts)
  }
  if (hookStyle === 'kinetic-starburst') {
    return drawKineticStarburstHook(ctx, scene, localT, duration, layout, surface, stylePack, opts)
  }
  return drawHook3DObject(ctx, scene, localT, duration, layout, surface, stylePack, opts)
}
