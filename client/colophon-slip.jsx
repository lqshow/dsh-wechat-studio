// 完稿落印与出刊小票弹窗：活字校样单 / 藏书票双版式、三纸色、SVG 寿山石朱砂落印与 2× PNG 导出。
import React from 'react'
import {
  buildColophonSlipData,
  formatColophonPlainText,
  PAPER_STOCKS,
  SLIP_LAYOUTS,
  wrapEditorialLines,
} from './colophon-model.js'
import { useDialogClose } from './motion.jsx'
import { coverUrl } from './schedule-shared.jsx'
import { isCraftSoundEnabled, playStampThud, primeCraftAudio, setCraftSoundEnabled } from './sound-craft.js'
import { closeColophonSlip, copyText, downloadBlob, toast } from './state.js'

const CANVAS_THEMES = {
  xuan: {
    bg: '#fbf9f4',
    border: '#ded7c8',
    hair: '#e5dfd2',
    ink: '#1b1a17',
    ink2: '#5d584f',
    ink3: '#80796d',
    seal: '#a84b2c',
    coverBg: '#1c1814',
    coverAccent: '#a84b2c',
  },
  kraft: {
    bg: '#efe5d2',
    border: '#d4c3a8',
    hair: '#dacbb2',
    ink: '#211c16',
    ink2: '#5a4e3f',
    ink3: '#7a6c5a',
    seal: '#9d3f22',
    coverBg: '#231d16',
    coverAccent: '#9d3f22',
  },
  darkroom: {
    bg: '#1d1b18',
    border: '#342f28',
    hair: '#2c2822',
    ink: '#ede8de',
    ink2: '#b3aca0',
    ink3: '#857e72',
    seal: '#d66846',
    coverBg: '#12100e',
    coverAccent: '#d66846',
  },
}

function wrapCanvasLines(ctx, text, maxWidth, maxLines = 2) {
  return wrapEditorialLines(text, value => ctx.measureText(value).width, maxWidth, maxLines)
}

function drawCropMarks(ctx, x, y, w, h, len, color) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  const corners = [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ]
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath()
    ctx.moveTo(cx, cy + dy * len)
    ctx.lineTo(cx, cy)
    ctx.lineTo(cx + dx * len, cy)
    ctx.stroke()
  }
  ctx.restore()
}

function drawCoverFallback(ctx, x, y, w, h, slip, palette) {
  ctx.save()
  const grad = ctx.createLinearGradient(x, y, x + w, y + h)
  grad.addColorStop(0, palette.coverBg)
  grad.addColorStop(0.55, '#2b221a')
  grad.addColorStop(1, '#181410')
  ctx.fillStyle = grad
  ctx.fillRect(x, y, w, h)

  // 细暗房格线
  const splitX = Math.round(x + w * 0.6)
  const baseLineY = Math.round(y + h * 0.78)
  ctx.strokeStyle = 'rgba(244, 241, 234, 0.08)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(splitX + 0.5, y)
  ctx.lineTo(splitX + 0.5, y + h)
  ctx.moveTo(x, baseLineY + 0.5)
  ctx.lineTo(x + w, baseLineY + 0.5)
  ctx.stroke()

  // 左侧暗房印样标牌（不再重复截断标题，所有元素严格约束在左栏内）
  const leftPad = Math.round(Math.min(30, w * 0.075))
  const leftMaxW = splitX - x - leftPad * 1.6
  ctx.fillStyle = 'rgba(244, 241, 234, 0.46)'
  ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(slip.mode === 'published' ? 'COLOPHON EDITION' : 'PROOF SPECIMEN', x + leftPad, y + h * 0.25)

  ctx.fillStyle = '#f4f1ea'
  ctx.font = `600 ${Math.round(Math.min(34, Math.max(24, w * 0.068)))}px "Songti SC", "Noto Serif SC", Georgia, serif`
  ctx.fillText(slip.issueNo, x + leftPad, y + h * 0.51)

  ctx.fillStyle = 'rgba(244, 241, 234, 0.72)'
  ctx.font = '400 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  const colophonLines = wrapCanvasLines(ctx, slip.colophon, leftMaxW, 1)
  if (colophonLines[0]) {
    ctx.fillText(colophonLines[0], x + leftPad, y + h * 0.66)
  }

  ctx.fillStyle = 'rgba(244, 241, 234, 0.45)'
  ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(`${slip.shortDate} · PRESS`, x + leftPad, y + h * 0.9)

  // 右侧微缩纸页与朱砂小印（居中置于右格）
  const rightW = x + w - splitX
  const cardW = Math.round(Math.min(116, rightW * 0.64))
  const cardH = Math.round(Math.min(144, h * 0.66))
  const cardX = Math.round(splitX + (rightW - cardW) / 2)
  const cardY = Math.round(y + (h - cardH) / 2)
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.34)'
  ctx.shadowBlur = 18
  ctx.shadowOffsetY = 8
  ctx.fillStyle = '#ebe6dc'
  ctx.fillRect(cardX, cardY, cardW, cardH)
  ctx.restore()

  ctx.fillStyle = '#c5bdb0'
  const lineGap = Math.max(11, Math.round(cardH * 0.095))
  for (let i = 0; i < 4; i += 1) {
    const lineW = cardW - 28 - (i === 3 ? Math.round(cardW * 0.24) : 0)
    ctx.fillRect(cardX + 14, cardY + 20 + i * lineGap, lineW, 3.5)
  }
  const sealBox = Math.max(20, Math.round(cardW * 0.22))
  ctx.fillStyle = palette.coverAccent
  ctx.fillRect(cardX + cardW - sealBox - 14, cardY + cardH - sealBox - 14, sealBox, sealBox)
  ctx.fillStyle = '#fbf9f4'
  ctx.font = `600 ${Math.round(sealBox * 0.56)}px "Songti SC", "Noto Serif SC", serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(slip.seal.bottom, cardX + cardW - 14 - sealBox / 2, cardY + cardH - 14 - sealBox / 2 + 0.5)
  ctx.restore()
}

function drawCoverImage(ctx, img, x, y, w, h) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight)
  const dw = img.naturalWidth * scale
  const dh = img.naturalHeight * scale
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  ctx.restore()
}

function traceOrganicRoundedRect(ctx, x, y, w, h, r, wobble, seed) {
  const pts = []
  const step = 4.5
  const jitter = (t, k) => (
    Math.sin(t * 0.37 + seed * 1.7 + k) * 0.58 +
    Math.cos(t * 0.89 + seed * 3.1 - k * 1.3) * 0.42
  ) * wobble

  const addLine = (x1, y1, x2, y2, nx, ny, k) => {
    const dist = Math.hypot(x2 - x1, y2 - y1)
    const n = Math.max(2, Math.round(dist / step))
    for (let i = 0; i < n; i += 1) {
      const u = i / n
      const j = jitter(i, k)
      pts.push([x1 + (x2 - x1) * u + nx * j, y1 + (y2 - y1) * u + ny * j])
    }
  }
  const addArc = (cx, cy, a0, a1, k) => {
    const n = 5
    for (let i = 0; i < n; i += 1) {
      const a = a0 + ((a1 - a0) * i) / n
      const rr = r + jitter(i, k) * 0.65
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr])
    }
  }

  addLine(x + r, y, x + w - r, y, 0, -1, 1)
  addArc(x + w - r, y + r, -Math.PI / 2, 0, 2)
  addLine(x + w, y + r, x + w, y + h - r, 1, 0, 3)
  addArc(x + w - r, y + h - r, 0, Math.PI / 2, 4)
  addLine(x + w - r, y + h, x + r, y + h, 0, 1, 5)
  addArc(x + r, y + h - r, Math.PI / 2, Math.PI, 6)
  addLine(x, y + h - r, x, y + r, -1, 0, 7)
  addArc(x + r, y + r, Math.PI, Math.PI * 1.5, 8)

  ctx.beginPath()
  pts.forEach(([px, py], idx) => {
    if (idx === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  })
  ctx.closePath()
}

function drawSealStamp(ctx, cx, cy, size, seal, color, bgColor) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-5 * Math.PI) / 180)
  const half = size / 2
  const outerR = Math.round(size * 0.088)
  const innerInset = Math.round(size * 0.078)
  const innerR = Math.round(size * 0.048)

  // 外粗框 + 内细框（圆角寿山石手刻刀味）
  ctx.strokeStyle = color
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.globalAlpha = 0.94
  ctx.lineWidth = Math.max(3.6, size * 0.044)
  traceOrganicRoundedRect(ctx, -half, -half, size, size, outerR, 0.55, 7)
  ctx.stroke()

  ctx.globalAlpha = 0.82
  ctx.lineWidth = 1.4
  traceOrganicRoundedRect(
    ctx,
    -half + innerInset,
    -half + innerInset,
    size - innerInset * 2,
    size - innerInset * 2,
    innerR,
    0.35,
    19,
  )
  ctx.stroke()

  // 朱文印字
  ctx.fillStyle = color
  ctx.globalAlpha = 0.92
  ctx.font = `700 ${Math.round(size * 0.35)}px "Songti SC", "Noto Serif SC", "STSong", serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(seal.top, 0, -size * 0.175)
  ctx.fillText(seal.bottom, 0, size * 0.205)

  // 纸纹飞白微斑点（固定确定性散点，呈现宣纸吃墨的颗粒感）
  ctx.fillStyle = bgColor
  let s = 1337
  const rand = () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
  for (let i = 0; i < 42; i += 1) {
    const px = (rand() - 0.5) * (size - 2)
    const py = (rand() - 0.5) * (size - 2)
    const rw = 0.9 + rand() * 1.4
    const rh = 0.8 + rand() * 1.3
    ctx.globalAlpha = 0.22 + rand() * 0.32
    ctx.fillRect(px, py, rw, rh)
  }
  ctx.restore()
}

function loadImgElement(src, withCors) {
  return new Promise(resolve => {
    const img = new Image()
    if (withCors) img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

async function loadImageSafe(src) {
  if (!src) return null
  const direct = await loadImgElement(src, true)
  if (direct) return direct
  try {
    const res = await fetch(src)
    if (!res.ok) return null
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    const fromBlob = await loadImgElement(objUrl, false)
    URL.revokeObjectURL(objUrl)
    return fromBlob
  } catch {
    return null
  }
}

async function renderSlipToCanvas(slip, { stock = 'xuan', layout = 'slip', coverSrc = null } = {}) {
  const palette = CANVAS_THEMES[stock] ?? CANVAS_THEMES.xuan
  const scale = 2
  const wide = layout === 'exlibris'
  const W = wide ? 960 : 620
  const padX = 48

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')

  const coverImg = await loadImageSafe(coverSrc)

  // 先测量长票排版高度，避免中部留出过大的空洞；横笺固定 960×540（2× 为标准 1920×1080）
  let H = 540
  let tallLayout = null
  if (!wide) {
    const coverW = W - padX * 2
    const coverH = Math.round(coverW / 2.35)
    const coverY = 104
    ctx.font = '600 30px "Songti SC", "Noto Serif SC", "STSong", Georgia, serif'
    const titleLines = wrapCanvasLines(ctx, slip.title, coverW, 2)
    ctx.font = '400 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    const subLines = wrapCanvasLines(ctx, slip.subline, coverW, 2)
    const titleStartY = coverY + coverH + 50
    const subStartY = titleStartY + titleLines.length * 42 + 4
    const statsTop = subStartY + Math.max(1, subLines.length) * 24 + 22
    const footY = statsTop + 138
    const tearY = footY + 94
    H = tearY + 62
    tallLayout = { coverW, coverH, coverY, titleLines, subLines, titleStartY, subStartY, statsTop, footY, tearY }
  }

  canvas.width = W * scale
  canvas.height = H * scale
  ctx.scale(scale, scale)

  // 纸底
  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, W, H)

  // 极淡纸纹点阵
  ctx.fillStyle = stock === 'darkroom' ? 'rgba(255,255,255,0.025)' : 'rgba(27,26,23,0.024)'
  for (let gx = 12; gx < W; gx += 18) {
    for (let gy = 12; gy < H; gy += 18) {
      ctx.fillRect(gx, gy, 1, 1)
    }
  }

  // 外框线 + 四角套准线
  ctx.strokeStyle = palette.border
  ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, W - 1, H - 1)
  drawCropMarks(ctx, 20, 20, W - 40, H - 40, 14, palette.ink3)

  const coverFrameStroke = stock === 'darkroom' ? 'rgba(255,255,255,0.12)' : 'rgba(27,26,23,0.12)'

  if (!wide && tallLayout) {
    // === 长票 · 校样单 ===
    const { coverW, coverH, coverY, titleLines, subLines, titleStartY, subStartY, statsTop, footY, tearY } = tallLayout

    ctx.fillStyle = palette.ink2
    ctx.font = '500 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(slip.kindLabel, padX, 64)
    ctx.textAlign = 'right'
    ctx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText(`${slip.issueNo} · ${slip.shortDate}`, W - padX, 64)
    ctx.textAlign = 'left'

    // 刊头粗线
    ctx.fillStyle = palette.ink
    ctx.fillRect(padX, 80, W - padX * 2, 2.5)

    // 封面区（2.35:1 公众号原生比例）
    if (coverImg) drawCoverImage(ctx, coverImg, padX, coverY, coverW, coverH)
    else drawCoverFallback(ctx, padX, coverY, coverW, coverH, slip, palette)
    ctx.strokeStyle = coverFrameStroke
    ctx.lineWidth = 1
    ctx.strokeRect(padX + 0.5, coverY + 0.5, coverW - 1, coverH - 1)

    // 标题
    ctx.fillStyle = palette.ink
    ctx.font = '600 30px "Songti SC", "Noto Serif SC", "STSong", Georgia, serif'
    titleLines.forEach((line, idx) => {
      ctx.fillText(line, padX, titleStartY + idx * 42)
    })

    // 导语 / 副文
    ctx.fillStyle = palette.ink2
    ctx.font = '400 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    subLines.forEach((line, idx) => {
      ctx.fillText(line, padX, subStartY + idx * 24)
    })

    // 四格工艺数据
    ctx.strokeStyle = palette.hair
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(padX, statsTop)
    ctx.lineTo(W - padX, statsTop)
    ctx.moveTo(padX, statsTop + 88)
    ctx.lineTo(W - padX, statsTop + 88)
    ctx.stroke()

    const metrics = [
      { label: '字数', val: slip.chars.toLocaleString('zh-CN'), unit: '字' },
      { label: '打磨', val: String(slip.draftRounds), unit: '稿' },
      { label: '历时', val: slip.span.value, unit: slip.span.unit },
      { label: '今年序次', val: `第 ${slip.sequence}`, unit: '篇' },
    ]
    const colW = (W - padX * 2) / 4
    metrics.forEach((m, i) => {
      const mx = padX + i * colW
      ctx.fillStyle = palette.ink3
      ctx.font = '400 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.fillText(m.label, mx, statsTop + 28)
      ctx.fillStyle = palette.ink
      ctx.font = '600 22px "Songti SC", "Noto Serif SC", Georgia, serif'
      ctx.fillText(m.val, mx, statsTop + 63)
      const valW = ctx.measureText(m.val).width
      ctx.fillStyle = palette.ink3
      ctx.font = '400 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.fillText(` ${m.unit}`, mx + valW + 2, statsTop + 62)
    })

    // 底部落款 + 寿山石朱砂印
    ctx.fillStyle = palette.ink
    ctx.font = '600 18px "Songti SC", "Noto Serif SC", Georgia, serif'
    ctx.fillText(slip.colophon, padX, footY)
    ctx.fillStyle = palette.ink2
    ctx.font = '400 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(slip.stampedAtLabel, padX, footY + 29)
    ctx.fillStyle = palette.ink3
    ctx.fillText('公众号成稿台 · 纸本压印', padX, footY + 54)

    drawSealStamp(ctx, W - padX - 56, footY + 18, 92, slip.seal, palette.seal, palette.bg)

    // 撕裂虚线与底脚
    ctx.save()
    ctx.setLineDash([5, 5])
    ctx.strokeStyle = palette.border
    ctx.beginPath()
    ctx.moveTo(20, tearY)
    ctx.lineTo(W - 20, tearY)
    ctx.stroke()
    ctx.restore()

    ctx.fillStyle = palette.ink3
    ctx.font = '500 12px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText('WECHAT STUDIO · COLOPHON', padX, H - 32)
    ctx.textAlign = 'right'
    ctx.font = '400 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(slip.footerNote, W - padX, H - 32)
    ctx.textAlign = 'left'
  } else {
    // === 横笺 · 藏书票（左栏 2.35:1 完整封面 + 落款；右栏标题 + 导语 + 四格数据 + 印章） ===
    ctx.fillStyle = palette.ink2
    ctx.font = '500 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(slip.kindLabel, padX, 58)
    ctx.textAlign = 'right'
    ctx.font = '500 12.5px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText(`${slip.issueNo} · ${slip.shortDate}`, W - padX, 58)
    ctx.textAlign = 'left'
    ctx.fillStyle = palette.ink
    ctx.fillRect(padX, 72, W - padX * 2, 2)

    // 左栏：2.35:1 原生完整封面（零裁切）
    const leftW = 428
    const leftH = Math.round(leftW / 2.35)
    const contentTop = 102
    if (coverImg) drawCoverImage(ctx, coverImg, padX, contentTop, leftW, leftH)
    else drawCoverFallback(ctx, padX, contentTop, leftW, leftH, slip, palette)
    ctx.strokeStyle = coverFrameStroke
    ctx.lineWidth = 1
    ctx.strokeRect(padX + 0.5, contentTop + 0.5, leftW - 1, leftH - 1)

    // 左栏下方：落款与压印时间
    const footTop = contentTop + leftH + 72
    ctx.fillStyle = palette.ink
    ctx.font = '600 18.5px "Songti SC", "Noto Serif SC", Georgia, serif'
    ctx.fillText(slip.colophon, padX, footTop)
    ctx.fillStyle = palette.ink2
    ctx.font = '400 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(slip.stampedAtLabel, padX, footTop + 30)
    ctx.fillStyle = palette.ink3
    ctx.font = '400 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText('公众号成稿台 · 纸本压印', padX, footTop + 56)

    // 右栏：标题 + 导语 + 四格工艺数据 + 右下朱砂印
    const rx = padX + leftW + 38
    const rw = W - rx - padX
    ctx.fillStyle = palette.ink
    ctx.font = '600 26px "Songti SC", "Noto Serif SC", Georgia, serif'
    const titleLines = wrapCanvasLines(ctx, slip.title, rw, 2)
    let ry = contentTop + 28
    titleLines.forEach(line => {
      ctx.fillText(line, rx, ry)
      ry += 38
    })

    ctx.fillStyle = palette.ink2
    ctx.font = '400 14.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    const subLines = wrapCanvasLines(ctx, slip.subline, rw, 2)
    ry += 4
    subLines.forEach(line => {
      ctx.fillText(line, rx, ry)
      ry += 23
    })

    const mTop = Math.max(ry + 16, 224)
    ctx.strokeStyle = palette.hair
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(rx, mTop)
    ctx.lineTo(rx + rw, mTop)
    ctx.moveTo(rx, mTop + 80)
    ctx.lineTo(rx + rw, mTop + 80)
    ctx.stroke()

    const metrics = [
      { label: '字数', val: slip.chars.toLocaleString('zh-CN'), unit: '字' },
      { label: '打磨', val: String(slip.draftRounds), unit: '稿' },
      { label: '历时', val: slip.span.value, unit: slip.span.unit },
      { label: '今年序次', val: `第 ${slip.sequence}`, unit: '篇' },
    ]
    const cw = rw / 4
    metrics.forEach((m, i) => {
      const mx = rx + i * cw
      ctx.fillStyle = palette.ink3
      ctx.font = '400 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.fillText(m.label, mx, mTop + 26)
      ctx.fillStyle = palette.ink
      ctx.font = '600 19px "Songti SC", "Noto Serif SC", Georgia, serif'
      ctx.fillText(m.val, mx, mTop + 58)
      const vw = ctx.measureText(m.val).width
      ctx.fillStyle = palette.ink3
      ctx.font = '400 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.fillText(m.unit, mx + vw + 3, mTop + 57)
    })

    drawSealStamp(ctx, W - padX - 50, Math.max(footTop + 24, mTop + 132), 88, slip.seal, palette.seal, palette.bg)

    // 底部通栏撕裂虚线与底脚（与长票保持同一套纸本语言）
    const tearY = H - 62
    ctx.save()
    ctx.setLineDash([5, 5])
    ctx.strokeStyle = palette.border
    ctx.beginPath()
    ctx.moveTo(20, tearY)
    ctx.lineTo(W - 20, tearY)
    ctx.stroke()
    ctx.restore()

    ctx.fillStyle = palette.ink3
    ctx.font = '500 12px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText('WECHAT STUDIO · COLOPHON', padX, H - 30)
    ctx.textAlign = 'right'
    ctx.font = '400 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(slip.footerNote, W - padX, H - 30)
    ctx.textAlign = 'left'
  }

  return canvas
}

function StoneSealSvg({ seal, filterId }) {
  return (
    <svg className="ws-colophon-seal-svg" viewBox="0 0 112 112" aria-hidden="true">
      <defs>
        <filter id={filterId} x="-12%" y="-12%" width="124%" height="124%">
          <feTurbulence type="fractalNoise" baseFrequency="0.14" numOctaves="3" seed="7" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="2.4" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <g filter={`url(#${filterId})`}>
        <rect x="7" y="7" width="98" height="98" rx="9" fill="none" stroke="currentColor" strokeWidth="4.5" />
        <rect x="14" y="14" width="84" height="84" rx="5" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.82" />
        <text x="56" y="45" textAnchor="middle" dominantBaseline="central" className="ws-colophon-seal-char">
          {seal.top}
        </text>
        <text x="56" y="76" textAnchor="middle" dominantBaseline="central" className="ws-colophon-seal-char">
          {seal.bottom}
        </text>
      </g>
    </svg>
  )
}

export function ColophonSlipModal({ req, data }) {
  const [stock, setStock] = React.useState('xuan')
  const [layout, setLayout] = React.useState('slip')
  const [stampEpoch, setStampEpoch] = React.useState(1)
  const [soundOn, setSoundOn] = React.useState(() => isCraftSoundEnabled())
  const [exporting, setExporting] = React.useState(false)
  const [coverBroken, setCoverBroken] = React.useState(false)
  const dialogRef = React.useRef(null)
  const filterId = React.useId()

  const { closing, requestClose } = useDialogClose(() => closeColophonSlip())

  const meta = React.useMemo(
    () => (data?.articles ?? []).find(item => item.id === req?.articleId) ?? null,
    [data?.articles, req?.articleId],
  )
  const article = data?.current?.id === req?.articleId ? data.current : null

  const slip = React.useMemo(
    () => buildColophonSlipData({
      article,
      meta,
      articles: data?.articles ?? [],
      colophonName: data?.colophonName ?? '',
      mode: req?.mode ?? (meta?.publishedAt ? 'published' : 'draft'),
      styleName: req?.styleName ?? '',
      paletteName: req?.paletteName ?? '',
      stampedAt: req?.stampedAt ?? null,
    }),
    [article, meta, data?.articles, data?.colophonName, req?.mode, req?.styleName, req?.paletteName, req?.stampedAt],
  )

  const coverSrc = slip.coverId && slip.articleId ? coverUrl({ id: slip.articleId, coverId: slip.coverId }) : null

  React.useEffect(() => {
    setCoverBroken(false)
  }, [coverSrc])

  // 落印声效与视觉落下同步（~190ms 接触纸面瞬间）
  React.useEffect(() => {
    const timer = setTimeout(() => {
      playStampThud()
    }, 185)
    return () => clearTimeout(timer)
  }, [stampEpoch])

  // 打开时接管焦点到小票弹窗内，关闭后还原到原先聚焦元素
  React.useEffect(() => {
    const prevFocus = document.activeElement
    const container = dialogRef.current
    if (container && !container.contains(document.activeElement)) {
      container.focus({ preventScroll: true })
    }
    return () => {
      if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
        window.requestAnimationFrame(() => {
          if (prevFocus.isConnected) prevFocus.focus({ preventScroll: true })
        })
      }
    }
  }, [])

  React.useEffect(() => {
    const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    const onKeyDown = event => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        requestClose()
        return
      }
      if (event.key === 'Tab') {
        const container = dialogRef.current
        if (!container) return
        const focusables = Array.from(container.querySelectorAll(FOCUSABLE))
          .filter(el => el.offsetParent !== null || el === document.activeElement)
        if (!focusables.length) {
          event.preventDefault()
          container.focus({ preventScroll: true })
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement
        if (!container.contains(active)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (event.shiftKey && (active === first || active === container)) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [requestClose])

  const replayStamp = () => {
    primeCraftAudio()
    setStampEpoch(n => n + 1)
  }

  const toggleSound = () => {
    const next = !soundOn
    setSoundOn(next)
    setCraftSoundEnabled(next)
    if (next) {
      primeCraftAudio()
      playStampThud()
    }
  }

  const exportPng = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const canvas = await renderSlipToCanvas(slip, { stock, layout, coverSrc: coverBroken ? null : coverSrc })
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('生成图片失败')
      const safeTitle = slip.title.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 28) || 'colophon'
      const filename = `${safeTitle}-${slip.mode === 'published' ? '已刊' : '付梓'}-${layout === 'exlibris' ? '横笺' : '长票'}.png`
      await downloadBlob(blob, filename)
      toast('已导出 2× 高清出刊小票')
    } catch (err) {
      toast(err?.message || '导出图片失败，请重试', true)
    } finally {
      setExporting(false)
    }
  }

  const copySlipImage = async () => {
    if (exporting) return
    setExporting(true)
    try {
      if (navigator.clipboard && typeof window !== 'undefined' && window.ClipboardItem) {
        const canvas = await renderSlipToCanvas(slip, { stock, layout, coverSrc: coverBroken ? null : coverSrc })
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
        if (blob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
          toast('已复制出刊小票图片，可直接粘贴分享')
          return
        }
      }
      await copyText(formatColophonPlainText(slip), '当前环境暂不支持复制图片，已改为复制印记文本')
    } catch {
      await copyText(formatColophonPlainText(slip), '当前环境暂不支持复制图片，已改为复制印记文本')
    } finally {
      setExporting(false)
    }
  }

  const showCoverImg = Boolean(coverSrc && !coverBroken)

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      style={{ outline: 'none' }}
      className={`ws-colophon-backdrop${closing ? ' is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${slip.kindLabel}：${slip.title}`}
      onMouseDown={event => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <div className="ws-colophon-stage">
        <article
          key={`slip-${stampEpoch}`}
          className={`ws-colophon-slip is-stock-${stock} is-layout-${layout} is-stamping`}
        >
          <span className="ws-colophon-crop is-tl" aria-hidden="true" />
          <span className="ws-colophon-crop is-tr" aria-hidden="true" />
          <span className="ws-colophon-crop is-bl" aria-hidden="true" />
          <span className="ws-colophon-crop is-br" aria-hidden="true" />

          <header className="ws-colophon-head">
            <span className="ws-colophon-kind">{slip.kindLabel}</span>
            <span className="ws-colophon-issue">{slip.issueNo} · {slip.shortDate}</span>
          </header>

          <div className="ws-colophon-main">
            <div className="ws-colophon-cover">
              {showCoverImg ? (
                <img
                  src={coverSrc}
                  alt={slip.title}
                  onError={() => setCoverBroken(true)}
                />
              ) : (
                <div className="ws-colophon-cover-specimen" aria-hidden="true">
                  <div className="ws-colophon-cover-copy">
                    <small>{slip.mode === 'published' ? 'COLOPHON EDITION' : 'PROOF SPECIMEN'}</small>
                    <strong>{slip.issueNo}</strong>
                    <em>{slip.colophon}</em>
                    <span>{slip.shortDate} · PRESS</span>
                  </div>
                  <div className="ws-colophon-cover-sheet">
                    <i /><i /><i /><i className="is-short" />
                    <em>{slip.seal.bottom}</em>
                  </div>
                </div>
              )}
            </div>

            <div className="ws-colophon-body">
              <h2 className="ws-colophon-title">{slip.title}</h2>
              <p className="ws-colophon-sub">{slip.subline}</p>

              <dl className="ws-colophon-metrics" aria-label="成稿工艺记录">
                <div>
                  <dt>字数</dt>
                  <dd><strong>{slip.chars.toLocaleString('zh-CN')}</strong><small>字</small></dd>
                </div>
                <div>
                  <dt>打磨</dt>
                  <dd><strong>{slip.draftRounds}</strong><small>稿</small></dd>
                </div>
                <div>
                  <dt>历时</dt>
                  <dd><strong>{slip.span.value}</strong><small>{slip.span.unit}</small></dd>
                </div>
                <div>
                  <dt>今年序次</dt>
                  <dd><strong>第 {slip.sequence}</strong><small>篇</small></dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="ws-colophon-sign">
            <div className="ws-colophon-sign-copy">
              <strong>{slip.colophon}</strong>
              <span>{slip.stampedAtLabel}</span>
              <small>公众号成稿台 · 纸本压印</small>
            </div>
            <div className="ws-colophon-seal-wrap" aria-label={`朱砂印：${slip.seal.top}${slip.seal.bottom}`}>
              <span className="ws-colophon-seal-halo" aria-hidden="true" />
              <div className="ws-colophon-seal">
                <StoneSealSvg seal={slip.seal} filterId={filterId} />
              </div>
            </div>
          </div>

          <footer className="ws-colophon-tear">
            <span>WECHAT STUDIO · COLOPHON</span>
            <span>{slip.footerNote}</span>
          </footer>
        </article>

        <div className="ws-colophon-bar" role="toolbar" aria-label="小票选项与导出">
          <div className="ws-colophon-group" role="group" aria-label="纸张底色">
            {PAPER_STOCKS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`ws-colophon-swatch${stock === item.id ? ' is-on' : ''}`}
                aria-pressed={stock === item.id}
                title={item.label}
                onClick={() => setStock(item.id)}
              >
                <i style={{ background: item.swatch }} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <span className="ws-colophon-sep" aria-hidden="true" />

          <div className="ws-colophon-group" role="group" aria-label="版式">
            {SLIP_LAYOUTS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`ws-colophon-pill${layout === item.id ? ' is-on' : ''}`}
                aria-pressed={layout === item.id}
                onClick={() => setLayout(item.id)}
              >
                {item.id === 'slip' ? '长票' : '横笺'}
              </button>
            ))}
          </div>

          <span className="ws-colophon-sep" aria-hidden="true" />

          <button type="button" className="ws-colophon-pill" onClick={replayStamp}>
            重演落印
          </button>
          <button
            type="button"
            className={`ws-colophon-pill${soundOn ? ' is-on' : ''}`}
            aria-pressed={soundOn}
            onClick={toggleSound}
          >
            {soundOn ? '印声开' : '静音'}
          </button>

          <span className="ws-colophon-sep" aria-hidden="true" />

          <button type="button" className="ws-colophon-pill" disabled={exporting} onClick={() => void copySlipImage()}>
            复制图片
          </button>
          <button type="button" className="ws-colophon-pill is-primary" disabled={exporting} onClick={() => void exportPng()}>
            {exporting ? '导出中…' : '导出 2× PNG'}
          </button>
          <button type="button" className="ws-colophon-pill is-quiet" onClick={requestClose}>
            收起
          </button>
        </div>
      </div>
    </div>
  )
}
