import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  VIDEO_ASPECT_DIMENSIONS,
  VIDEO_SAFE_ZONES,
  VIDEO_STYLE_PACKS,
  getVideoDimensions,
  getVideoSafeZone,
  getVideoStylePack,
} from '../src/video-style-packs.js'
import {
  VIDEO_STAGE_RENDERER_VERSION,
  computeKenBurnsCrop,
  createVideoCanvasStage,
} from '../src/video-stage-canvas.js'
import { bootVideoStage } from '../src/video-stage-boot.mjs'

const ALL_ASPECT_RATIOS = ['3:4', '9:16', '16:9', '1:1']

function createRecordingContext2D(canvas) {
  const ops = []
  const stack = []
  let currentPathBounds = null
  const state = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    font: '400 24px sans-serif',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    filter: 'none',
    shadowBlur: 0,
    shadowColor: 'transparent',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    lineDash: [],
    lineDashOffset: 0,
    textAlign: 'left',
    textBaseline: 'top',
    clipBounds: null,
  }

  function updatePathPoint(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (!currentPathBounds) {
      currentPathBounds = { minX: x, minY: y, maxX: x, maxY: y }
    } else {
      currentPathBounds.minX = Math.min(currentPathBounds.minX, x)
      currentPathBounds.minY = Math.min(currentPathBounds.minY, y)
      currentPathBounds.maxX = Math.max(currentPathBounds.maxX, x)
      currentPathBounds.maxY = Math.max(currentPathBounds.maxY, y)
    }
  }

  function parseFontSize(fontStr) {
    const match = /(\d+(?:\.\d+)?)px/.exec(String(fontStr || ''))
    return match ? Number(match[1]) : 24
  }

  const ctx = {
    canvas,
    ops,
    get fillStyle() { return state.fillStyle },
    set fillStyle(v) { state.fillStyle = v },
    get strokeStyle() { return state.strokeStyle },
    set strokeStyle(v) { state.strokeStyle = v },
    get font() { return state.font },
    set font(v) { state.font = v },
    get globalAlpha() { return state.globalAlpha },
    set globalAlpha(v) { state.globalAlpha = v },
    get globalCompositeOperation() { return state.globalCompositeOperation },
    set globalCompositeOperation(v) { state.globalCompositeOperation = v },
    get filter() { return state.filter },
    set filter(v) { state.filter = v },
    get shadowBlur() { return state.shadowBlur },
    set shadowBlur(v) { state.shadowBlur = v },
    get shadowColor() { return state.shadowColor },
    set shadowColor(v) { state.shadowColor = v },
    get shadowOffsetX() { return state.shadowOffsetX },
    set shadowOffsetX(v) { state.shadowOffsetX = v },
    get shadowOffsetY() { return state.shadowOffsetY },
    set shadowOffsetY(v) { state.shadowOffsetY = v },
    get lineWidth() { return state.lineWidth },
    set lineWidth(v) { state.lineWidth = v },
    get lineCap() { return state.lineCap },
    set lineCap(v) { state.lineCap = v },
    get lineJoin() { return state.lineJoin },
    set lineJoin(v) { state.lineJoin = v },
    get lineDashOffset() { return state.lineDashOffset },
    set lineDashOffset(v) { state.lineDashOffset = v },
    get textAlign() { return state.textAlign },
    set textAlign(v) { state.textAlign = v },
    get textBaseline() { return state.textBaseline },
    set textBaseline(v) { state.textBaseline = v },

    save() {
      stack.push({ ...state, lineDash: [...state.lineDash], clipBounds: state.clipBounds ? { ...state.clipBounds } : null })
    },
    restore() {
      const prev = stack.pop()
      if (prev) Object.assign(state, prev)
    },
    setTransform(a, b, c, d, e, f) {
      ops.push({ op: 'setTransform', args: [a, b, c, d, e, f] })
    },
    setLineDash(segments) {
      state.lineDash = Array.isArray(segments) ? [...segments] : []
    },
    clearRect(x, y, w, h) {
      ops.push({ op: 'clearRect', x, y, w, h })
    },
    fillRect(x, y, w, h) {
      ops.push({ op: 'fillRect', x, y, w, h, fillStyle: state.fillStyle, globalAlpha: state.globalAlpha })
    },
    strokeRect(x, y, w, h) {
      ops.push({ op: 'strokeRect', x, y, w, h, strokeStyle: state.strokeStyle, lineWidth: state.lineWidth })
    },
    beginPath() {
      currentPathBounds = null
    },
    moveTo(x, y) {
      updatePathPoint(x, y)
    },
    lineTo(x, y) {
      updatePathPoint(x, y)
    },
    rect(x, y, w, h) {
      updatePathPoint(x, y)
      updatePathPoint(x + w, y + h)
    },
    arc(cx, cy, r) {
      updatePathPoint(cx - r, cy - r)
      updatePathPoint(cx + r, cy + r)
    },
    arcTo(x1, y1, x2, y2) {
      updatePathPoint(x1, y1)
      updatePathPoint(x2, y2)
    },
    closePath() {},
    clip() {
      if (currentPathBounds) {
        state.clipBounds = {
          x: currentPathBounds.minX,
          y: currentPathBounds.minY,
          w: currentPathBounds.maxX - currentPathBounds.minX,
          h: currentPathBounds.maxY - currentPathBounds.minY,
        }
        ops.push({ op: 'clip', bounds: { ...state.clipBounds } })
      }
    },
    fill() {
      ops.push({
        op: 'fill',
        fillStyle: state.fillStyle,
        globalAlpha: state.globalAlpha,
        bounds: currentPathBounds
          ? {
              x: currentPathBounds.minX,
              y: currentPathBounds.minY,
              w: currentPathBounds.maxX - currentPathBounds.minX,
              h: currentPathBounds.maxY - currentPathBounds.minY,
            }
          : null,
      })
    },
    stroke() {
      ops.push({
        op: 'stroke',
        strokeStyle: state.strokeStyle,
        lineWidth: state.lineWidth,
        globalAlpha: state.globalAlpha,
        bounds: currentPathBounds
          ? {
              x: currentPathBounds.minX,
              y: currentPathBounds.minY,
              w: currentPathBounds.maxX - currentPathBounds.minX,
              h: currentPathBounds.maxY - currentPathBounds.minY,
            }
          : null,
      })
    },
    fillText(text, x, y) {
      ops.push({
        op: 'fillText',
        text: String(text),
        x,
        y,
        fillStyle: state.fillStyle,
        font: state.font,
        textAlign: state.textAlign,
        textBaseline: state.textBaseline,
        globalAlpha: state.globalAlpha,
      })
    },
    drawImage(image, x, y, w, h) {
      ops.push({
        op: 'drawImage',
        image,
        x,
        y,
        w,
        h,
        clipBounds: state.clipBounds ? { ...state.clipBounds } : null,
      })
    },
    measureText(text) {
      const size = parseFontSize(state.font)
      let width = 0
      for (const ch of String(text || '')) {
        width += /[\u0000-\u007f]/.test(ch) ? size * 0.56 : size * 1.0
      }
      return { width }
    },
    createLinearGradient(x0, y0, x1, y1) {
      const stops = []
      return {
        type: 'linearGradient',
        coords: [x0, y0, x1, y1],
        stops,
        addColorStop(offset, color) {
          stops.push([offset, color])
        },
      }
    },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      const stops = []
      return {
        type: 'radialGradient',
        coords: [x0, y0, r0, x1, y1, r1],
        stops,
        addColorStop(offset, color) {
          stops.push([offset, color])
        },
      }
    },
  }
  return ctx
}

function createMockCanvas(width = 1080, height = 1440) {
  let ctx = null
  const canvas = {
    width,
    height,
    getContext(kind) {
      if (kind !== '2d') return null
      if (!ctx) ctx = createRecordingContext2D(canvas)
      return ctx
    },
  }
  return canvas
}

function createMockDrawable(width = 1600, height = 1000) {
  // Duck-typed drawable accepted by stage canvas in Node mock tests
  return {
    naturalWidth: width,
    naturalHeight: height,
    width,
    height,
    complete: true,
  }
}

function createSampleWork(aspectRatio = '3:4') {
  return {
    schemaVersion: 1,
    workId: 'vid_stage1atest01',
    rev: 1,
    title: '实测 MiniMax M4：10 次样本背后的真实变化',
    aspectRatio,
    stylePackId: 'storm-retro',
    fps: 24,
    brief: {
      cta: '评论区留下你的实测体验',
    },
    scenes: [
      {
        id: 's01',
        templateId: 'hook-hero',
        role: 'hook',
        headline: '10 次实测，7 次一次跑通',
        props: {
          kicker: '实测快报',
          subline: '作者个人 M4 Mac 环境默认参数样本',
          metric: { value: '7/10', label: '首轮成功样本' },
        },
        lines: [
          {
            id: 's01_l1',
            text: '我实测10次里7次一次跑通',
            highlight: '7次一次跑通',
            startLocalSec: 0,
            endLocalSec: 3.2,
            durationSec: 3.2,
          },
        ],
        localDuration: 3.6,
        syncMarkersLocalSec: [0.5],
      },
      {
        id: 's02',
        templateId: 'media-focus',
        role: 'evidence',
        headline: '关键截图与耗时变化',
        props: {
          mediaRef: 'asset_img_01',
          caption: '原生执行日志与响应耗时实拍',
          callout: '首字延迟下降',
          highlightBox: { x: 0.14, y: 0.22, w: 0.48, h: 0.32, label: '重点区域' },
        },
        lines: [
          {
            id: 's02_l1',
            text: '看这张实拍截图里的关键耗时',
            highlight: '关键耗时',
            startLocalSec: 0,
            endLocalSec: 4.0,
            durationSec: 4.0,
          },
        ],
        localDuration: 4.4,
        syncMarkersLocalSec: [0.5],
      },
      {
        id: 's03',
        templateId: 'compare-split',
        role: 'comparison',
        headline: '串行等待 vs 并行拆分',
        props: {
          leftTitle: '旧串行链路',
          leftPoints: ['整段重绘耗时高', '改一句字幕全片重编'],
          rightTitle: '新局部缓存链路',
          rightPoints: ['单镜独立缓存复用', '改字幕零重绘秒级合片'],
          verdict: '局部改动不再牵连整片',
          focusCueSec: 1.8,
        },
        lines: [
          {
            id: 's03_l1',
            text: '以前改一句就得整片重新渲染',
            highlight: '整片重新渲染',
            startLocalSec: 0,
            endLocalSec: 1.8,
            durationSec: 1.8,
          },
          {
            id: 's03_l2',
            text: '现在单镜缓存直接秒级复用',
            highlight: '秒级复用',
            startLocalSec: 1.8,
            endLocalSec: 3.8,
            durationSec: 2.0,
          },
        ],
        localDuration: 4.2,
        syncMarkersLocalSec: [0.5],
      },
      {
        id: 's04',
        templateId: 'quote-outro',
        role: 'conclusion',
        headline: '先拿真实样本验证再下结论',
        props: {
          quote: '好工具不是跑分有多高，而是改第十稿时依然不崩。',
          authorNote: '林月半子 · 实测笔记',
          cta: '你平时剪片最卡哪一步？评论区聊聊',
          badges: ['实测样本', '局部缓存', '人声克隆'],
        },
        lines: [
          {
            id: 's04_l1',
            text: '好工具看的是改第十稿稳不稳',
            highlight: '改第十稿',
            startLocalSec: 0,
            endLocalSec: 3.1,
            durationSec: 3.1,
          },
        ],
        localDuration: 3.5,
        syncMarkersLocalSec: [0.5],
      },
    ],
  }
}

test('1. Static purity: stage runtime & style packs have zero node:*, eval, new Function, Math.random, or timers', () => {
  const files = [
    '../src/video-stage-canvas.js',
    '../src/video-style-packs.js',
    '../src/video-stage-boot.mjs',
  ]
  for (const rel of files) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8')
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${rel} must not import node:*`)
    assert.equal(/\bimport\s*\(\s*['"]node:/.test(src), false, `${rel} must not dynamically import node:*`)
    assert.equal(/\beval\s*\(/.test(src), false, `${rel} must not call eval()`)
    assert.equal(/\bnew\s+Function\b/.test(src), false, `${rel} must not call new Function`)
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${rel} must not call Math.random()`)
    assert.equal(/\bsetTimeout\s*\(/.test(src), false, `${rel} must not call setTimeout()`)
    assert.equal(/\bsetInterval\s*\(/.test(src), false, `${rel} must not call setInterval()`)
    assert.equal(/\brequestAnimationFrame\s*\(/.test(src), false, `${rel} must not call requestAnimationFrame()`)
    assert.equal(/\bBuffer\b/.test(src), false, `${rel} must not reference Node Buffer`)
  }
})

test('2. CSP shell & boot: video-stage-shell.html enforces exact MV3 CSP with zero inline scripts', () => {
  const html = readFileSync(new URL('../src/video-stage-shell.html', import.meta.url), 'utf8')
  assert.ok(
    html.includes('<meta http-equiv="Content-Security-Policy" content="script-src \'self\' \'wasm-unsafe-eval\'; object-src \'self\';">'),
    'must include exact strict MV3 CSP meta tag',
  )

  const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  assert.equal(scriptMatches.length, 1, 'must have exactly one external module script tag')
  const [, attrs, body] = scriptMatches[0]
  assert.match(attrs, /\btype=["']module["']/)
  assert.match(attrs, /\bsrc=["']\.\/video-stage-boot\.mjs["']/)
  assert.equal(body.trim(), '', 'script tag must have zero inline script body')
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'must have zero inline event handlers')
  assert.match(html, /<canvas\b[^>]*\bid=["']video-stage-canvas["']/)

  const bootSrc = readFileSync(new URL('../src/video-stage-boot.mjs', import.meta.url), 'utf8')
  assert.match(bootSrc, /securitypolicyviolation/)
  assert.match(bootSrc, /__videoStudioCspViolations/)
  assert.match(bootSrc, /__videoStudioStage/)
  assert.match(bootSrc, /renderSubtitleAt/)
  assert.match(bootSrc, /getDimensions/)
  assert.match(bootSrc, /document\.fonts/)
})

test('3. Style packs & safe zones expose exact Phase 1A tokens and dimensions', () => {
  assert.equal(VIDEO_STAGE_RENDERER_VERSION, 'canvas-1a-0.3')
  assert.deepEqual(VIDEO_ASPECT_DIMENSIONS, {
    '3:4': { width: 1080, height: 1440 },
    '9:16': { width: 1080, height: 1920 },
    '16:9': { width: 1920, height: 1080 },
    '1:1': { width: 1080, height: 1080 },
  })
  assert.equal(VIDEO_SAFE_ZONES['9:16'].top, 0.12)
  assert.equal(VIDEO_SAFE_ZONES['9:16'].bottom, 0.20)
  assert.equal(VIDEO_SAFE_ZONES['3:4'].top, 0.08)
  assert.equal(VIDEO_SAFE_ZONES['3:4'].bottom, 0.16)
  assert.equal(VIDEO_SAFE_ZONES['16:9'].top, 0.06)
  assert.equal(VIDEO_SAFE_ZONES['16:9'].bottom, 0.12)
  assert.equal(VIDEO_SAFE_ZONES['1:1'].top, 0.08)
  assert.equal(VIDEO_SAFE_ZONES['1:1'].bottom, 0.14)

  const pack = getVideoStylePack('storm-retro')
  assert.equal(pack, VIDEO_STYLE_PACKS['storm-retro'])
  assert.equal(pack.surfaces.paper.bg, '#F1ECE2')
  assert.equal(pack.surfaces.charcoal.bg, '#1D1B18')
  assert.equal(Object.keys(pack.palette).length, 5)
  assert.equal(pack.triad.length, 3)
  assert.deepEqual(getVideoDimensions('9:16'), { width: 1080, height: 1920 })
  assert.equal(getVideoSafeZone('16:9').bottom, 0.12)
})

test('4. All 4 core blocks render cleanly across all 4 aspect ratios with subtitles strictly above bottom safe zone', async () => {
  const pack = getVideoStylePack('storm-retro')

  for (const aspectRatio of ALL_ASPECT_RATIOS) {
    const dims = getVideoDimensions(aspectRatio)
    const safeZone = getVideoSafeZone(aspectRatio)
    const safeBottomLimitY = dims.height * (1 - safeZone.bottom)

    const canvas = createMockCanvas()
    const stage = createVideoCanvasStage(canvas)
    assert.equal(stage.rendererVersion, VIDEO_STAGE_RENDERER_VERSION)

    const work = createSampleWork(aspectRatio)
    const initInfo = await stage.init(work, {
      asset_img_01: createMockDrawable(1600, 1000),
    })
    assert.equal(initInfo.width, dims.width)
    assert.equal(initInfo.height, dims.height)
    assert.equal(initInfo.imagesDecoded, 1)
    assert.equal(canvas.width, dims.width)
    assert.equal(canvas.height, dims.height)

    const ctx = canvas.getContext('2d')
    const seenBgColors = new Set()

    for (const scene of work.scenes) {
      ctx.ops.length = 0
      const midT = scene.id === 's03' ? 2.4 : scene.localDuration * 0.45
      const result = stage.renderSceneAt(scene.id, midT, { showSubtitles: true, showSyncMarker: false })

      assert.equal(result.sceneId, scene.id)
      assert.equal(result.templateId, scene.templateId)
      assert.ok(result.subtitleBounds, `${aspectRatio} ${scene.templateId} must render active subtitle capsule`)
      assert.ok(
        result.subtitleBounds.y + result.subtitleBounds.height < safeBottomLimitY,
        `${aspectRatio} ${scene.templateId} subtitle bottom (${result.subtitleBounds.y + result.subtitleBounds.height}) must be strictly above safe bottom (${safeBottomLimitY})`,
      )

      const bgOp = ctx.ops.find(o => o.op === 'fillRect' && o.x === 0 && o.y === 0 && o.w === dims.width && o.h === dims.height)
      assert.ok(bgOp, `${aspectRatio} ${scene.templateId} must paint full canvas background`)
      seenBgColors.add(bgOp.fillStyle)

      // Verify headline & highlighted subtitle text are drawn
      const textOps = ctx.ops.filter(o => o.op === 'fillText')
      assert.ok(textOps.length >= 3, `${aspectRatio} ${scene.templateId} must draw headline, body, and subtitle`)

      const highlightColorOps = textOps.filter(o => o.fillStyle === pack.subtitle.highlight)
      assert.ok(
        highlightColorOps.length >= 1,
        `${aspectRatio} ${scene.templateId} must highlight subtitle keyword in ${pack.subtitle.highlight}`,
      )
      for (const op of highlightColorOps) {
        assert.ok(
          op.y < safeBottomLimitY,
          `${aspectRatio} ${scene.templateId} subtitle text Y (${op.y}) must be strictly above ${safeBottomLimitY}`,
        )
      }

      // Clean mode (showSubtitles: false) must omit subtitle capsule
      ctx.ops.length = 0
      const cleanRes = stage.renderSceneAt(scene.id, midT, { showSubtitles: false })
      assert.equal(cleanRes.subtitleBounds, null, `${aspectRatio} ${scene.templateId} clean render must not draw subtitle`)
    }

    assert.ok(seenBgColors.has('#F1ECE2'), `${aspectRatio} must use warm paper surface #F1ECE2`)
    assert.ok(seenBgColors.has('#1D1B18'), `${aspectRatio} must use warm charcoal surface #1D1B18`)
  }
})

test('5. media-focus Ken Burns crop guarantees zero bare edges across all 4 aspect ratios at t=0, mid, end', async () => {
  // 5A. Pure geometry helper stress test across extreme source image shapes
  const imageShapes = [
    { w: 2400, h: 600 },
    { w: 600, h: 2400 },
    { w: 1920, h: 1080 },
    { w: 1080, h: 1920 },
    { w: 800, h: 800 },
    { w: 320, h: 200 },
  ]
  const frames = [
    { frameX: 64, frameY: 220, frameW: 952, frameH: 540 },
    { frameX: 64, frameY: 320, frameW: 952, frameH: 920 },
    { frameX: 96, frameY: 120, frameW: 1120, frameH: 720 },
    { frameX: 64, frameY: 200, frameW: 952, frameH: 480 },
  ]
  for (const img of imageShapes) {
    for (const frame of frames) {
      for (const panDirection of [1, -1]) {
        for (const progress of [0, 0.5, 1]) {
          const crop = computeKenBurnsCrop({
            imageWidth: img.w,
            imageHeight: img.h,
            ...frame,
            progress,
            panDirection,
          })
          assert.ok(crop.drawX <= frame.frameX, `drawX ${crop.drawX} > frameX ${frame.frameX}`)
          assert.ok(
            crop.drawX + crop.drawW >= frame.frameX + frame.frameW,
            `drawX+drawW ${crop.drawX + crop.drawW} < frameRight ${frame.frameX + frame.frameW}`,
          )
          assert.ok(crop.drawY <= frame.frameY, `drawY ${crop.drawY} > frameY ${frame.frameY}`)
          assert.ok(
            crop.drawY + crop.drawH >= frame.frameY + frame.frameH,
            `drawY+drawH ${crop.drawY + crop.drawH} < frameBottom ${frame.frameY + frame.frameH}`,
          )
        }
      }
    }
  }

  // 5B. Rendered media-focus stage verification across all 4 aspect ratios at localT = 0, mid, end
  for (const aspectRatio of ALL_ASPECT_RATIOS) {
    const canvas = createMockCanvas()
    const stage = createVideoCanvasStage(canvas)
    const work = createSampleWork(aspectRatio)
    await stage.init(work, {
      asset_img_01: createMockDrawable(1440, 900),
    })

    const ctx = canvas.getContext('2d')
    const scene = work.scenes.find(s => s.templateId === 'media-focus')
    const times = [0, scene.localDuration / 2, scene.localDuration]
    const drawSnapshots = []

    for (const t of times) {
      ctx.ops.length = 0
      stage.renderSceneAt(scene.id, t, { showSubtitles: true })
      const drawOp = ctx.ops.find(o => o.op === 'drawImage')
      assert.ok(drawOp, `${aspectRatio} t=${t}: media-focus must call drawImage`)
      assert.ok(drawOp.clipBounds, `${aspectRatio} t=${t}: media-focus must clip image to frame`)

      const frame = drawOp.clipBounds
      assert.ok(
        drawOp.x <= frame.x,
        `${aspectRatio} t=${t}: drawX (${drawOp.x}) must be <= frameX (${frame.x})`,
      )
      assert.ok(
        drawOp.x + drawOp.w >= frame.x + frame.w,
        `${aspectRatio} t=${t}: drawRight (${drawOp.x + drawOp.w}) must be >= frameRight (${frame.x + frame.w})`,
      )
      assert.ok(
        drawOp.y <= frame.y,
        `${aspectRatio} t=${t}: drawY (${drawOp.y}) must be <= frameY (${frame.y})`,
      )
      assert.ok(
        drawOp.y + drawOp.h >= frame.y + frame.h,
        `${aspectRatio} t=${t}: drawBottom (${drawOp.y + drawOp.h}) must be >= frameBottom (${frame.y + frame.h})`,
      )
      drawSnapshots.push({ x: drawOp.x, y: drawOp.y, w: drawOp.w, h: drawOp.h })
    }

    // Confirm Ken Burns actually zooms/pans deterministically from start to end
    assert.ok(
      drawSnapshots[2].w > drawSnapshots[0].w,
      `${aspectRatio}: Ken Burns must scale up from t=0 to end`,
    )
  }
})

test('6. subtitlesOnly overlay, showSyncMarker, compare-split focus cue, and determinism work cleanly', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const work = createSampleWork('3:4')
  await stage.init(work, {
    asset_img_01: createMockDrawable(1600, 1000),
  })
  const ctx = canvas.getContext('2d')
  const safeBottomLimitY = 1440 * (1 - VIDEO_SAFE_ZONES['3:4'].bottom)

  // 6A. subtitlesOnly clears to transparent and draws ONLY subtitle capsule
  ctx.ops.length = 0
  const subOnly = stage.renderSubtitleAt('s01', 1.0)
  assert.equal(subOnly.subtitlesOnly, true)
  assert.ok(subOnly.subtitleBounds)
  assert.ok(subOnly.subtitleBounds.y + subOnly.subtitleBounds.height < safeBottomLimitY)
  assert.ok(ctx.ops.some(o => o.op === 'clearRect' && o.x === 0 && o.y === 0 && o.w === 1080 && o.h === 1440))
  assert.equal(
    ctx.ops.some(o => o.op === 'fillRect' && o.x === 0 && o.y === 0 && o.w === 1080 && o.h === 1440),
    false,
    'subtitlesOnly must NOT paint an opaque background fillRect',
  )

  // 6B. showSyncMarker flashes 40x40 white square at top-right ONLY on marker frame
  ctx.ops.length = 0
  const onRes = stage.renderSceneAt('s01', 0.5, { showSubtitles: false, showSyncMarker: true })
  assert.equal(onRes.syncMarkerOn, true)
  assert.ok(
    ctx.ops.some(o => o.op === 'fillRect' && o.x === 1040 && o.y === 0 && o.w === 40 && o.h === 40 && o.fillStyle === '#FFFFFF'),
    'must draw 40x40 #FFFFFF sync marker at top-right when on marker frame',
  )

  ctx.ops.length = 0
  const offRes = stage.renderSceneAt('s01', 1.2, { showSubtitles: false, showSyncMarker: true })
  assert.equal(offRes.syncMarkerOn, false)
  assert.equal(
    ctx.ops.some(o => o.op === 'fillRect' && o.x === 1040 && o.y === 0 && o.w === 40 && o.h === 40 && o.fillStyle === '#FFFFFF'),
    false,
    'must NOT draw sync marker outside marker frame window',
  )

  // 6C. compare-split transitions focus across focusCueSec
  const beforeCue = stage.renderSceneAt('s03', 0.8, { showSubtitles: true })
  const afterCue = stage.renderSceneAt('s03', 2.4, { showSubtitles: true })
  assert.equal(beforeCue.activeSide, 'left')
  assert.equal(afterCue.activeSide, 'right')

  // 6D. Strict determinism: identical inputs yield identical draw op logs
  ctx.ops.length = 0
  stage.renderSceneAt('s02', 1.75, { showSubtitles: true })
  const firstRun = JSON.stringify(ctx.ops)

  ctx.ops.length = 0
  stage.renderSceneAt('s02', 1.75, { showSubtitles: true })
  const secondRun = JSON.stringify(ctx.ops)
  assert.equal(secondRun, firstRun)
})

test('7. Director alias props (subtitle/accentFigure/accentLabel) and untimed draft lines render cleanly', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const pack = getVideoStylePack('storm-retro')

  const work = {
    schemaVersion: 1,
    workId: 'vid_aliascheck01',
    rev: 1,
    title: 'Director Alias Test',
    aspectRatio: '3:4',
    stylePackId: 'storm-retro',
    scenes: [
      {
        id: 's01',
        templateId: 'hook-hero',
        role: 'hook',
        headline: '先看结论再看细节',
        props: {
          kicker: '真实样本',
          subtitle: '来自 repurpose-video.md 的别名字段',
          accentFigure: '285%',
          accentLabel: '吞吐实测提升',
        },
        lines: [
          {
            id: 's01_l1',
            text: '这句超长未定时字幕会在中文换行处依然高亮关键短语词组测试',
            highlight: '高亮关键短语词组',
            startLocalSec: 0,
            endLocalSec: 0,
            durationSec: 0,
          },
        ],
        localDuration: 3.0,
      },
    ],
  }

  await stage.init(work, {})
  const ctx = canvas.getContext('2d')
  ctx.ops.length = 0
  const res = stage.renderSceneAt('s01', 1.0, { showSubtitles: true })

  assert.ok(res.subtitleBounds)
  const textOps = ctx.ops.filter(o => o.op === 'fillText')
  assert.ok(textOps.some(o => o.text.includes('285%')), 'must render accentFigure alias')
  assert.ok(textOps.some(o => o.text.includes('吞吐实测提升')), 'must render accentLabel alias')
  assert.ok(textOps.some(o => o.text.includes('repurpose-video.md')), 'must render subtitle alias')
  assert.ok(
    textOps.some(o => o.fillStyle === pack.subtitle.highlight),
    'must highlight keyword even on untimed draft lines or wrapped boundaries',
  )
})

test('8. 16:9 2-line subtitle capsule never overlaps block content across all 4 blocks', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const work = createSampleWork('16:9')
  const twoLineSubtitle = '这是一句足够长到在16比9横屏下明确折成两行显示的中文测试字幕，用来校验底部内容区与字幕胶囊绝不发生任何重叠覆盖情况'
  for (const scene of work.scenes) {
    for (const line of scene.lines) {
      line.text = twoLineSubtitle
      line.highlight = '绝不发生任何重叠'
    }
  }

  await stage.init(work, {
    asset_img_01: createMockDrawable(1600, 1000),
  })
  const ctx = canvas.getContext('2d')

  for (const scene of work.scenes) {
    ctx.ops.length = 0
    const res = stage.renderSceneAt(scene.id, scene.id === 's03' ? 2.4 : 1.2, { showSubtitles: true })
    assert.ok(res.subtitleBounds, `${scene.templateId}: must render 2-line subtitle`)
    assert.ok(res.subtitleBounds.height >= 110, `${scene.templateId}: expected 2-line capsule height >= 110, got ${res.subtitleBounds.height}`)
    assert.ok(
      res.contentBottom < res.subtitleBounds.y,
      `16:9 ${scene.templateId}: contentBottom (${res.contentBottom}) must be strictly above 2-line subtitle top (${res.subtitleBounds.y})`,
    )
    if (res.frameBounds) {
      assert.ok(
        res.frameBounds.y + res.frameBounds.h < res.subtitleBounds.y,
        `16:9 media-focus frame bottom (${res.frameBounds.y + res.frameBounds.h}) must be above subtitle top (${res.subtitleBounds.y})`,
      )
    }
  }
})

test('9. 1:1 compact hook-hero plaque stays strictly above contentBottom and never collides figure with label', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)

  const compactWork = {
    schemaVersion: 1,
    workId: 'vid_compact1x101',
    rev: 1,
    title: 'Compact 1:1 Hook Hero',
    aspectRatio: '1:1',
    stylePackId: 'storm-retro',
    scenes: [
      {
        id: 's01_compact_3line',
        templateId: 'hook-hero',
        role: 'hook',
        headline: '这是一条非常长到会折成三行的大号中文主标题用于压测一比一紧凑画幅边界',
        props: {
          kicker: '极限压测',
          subline: '副标题同样很长会折成两行来把竖向剩余空间压缩到极限情况测试安全边界',
          metric: {
            value: '7/10',
            label: '非常长的两行核心指标说明文字用于验证数字和说明之间绝不会重叠',
          },
        },
        lines: [
          {
            id: 'l1',
            text: '一比一画幅三行标题加两行副标题不能压到字幕',
            highlight: '不能压到字幕',
            startLocalSec: 0,
            endLocalSec: 3.0,
            durationSec: 3.0,
          },
        ],
        localDuration: 3.4,
      },
      {
        id: 's02_compact_2line',
        templateId: 'hook-hero',
        role: 'hook',
        headline: '两行中文主标题在方形画幅下的卡片空间实测验证',
        props: {
          kicker: '中度紧凑',
          subline: '副标题折成两行测试两百四十像素高度下的陶瓷卡片内部间距',
          metric: {
            value: '285%',
            label: '实测吞吐提升的两行说明文案用于校验紧凑高度下的数字与标签间距',
          },
        },
        lines: [
          {
            id: 'l2',
            text: '校验紧凑陶瓷指标卡片内部数字与说明无碰撞',
            highlight: '无碰撞',
            startLocalSec: 0,
            endLocalSec: 3.0,
            durationSec: 3.0,
          },
        ],
        localDuration: 3.4,
      },
    ],
  }

  await stage.init(compactWork, {})
  const ctx = canvas.getContext('2d')
  for (const scene of compactWork.scenes) {
    for (const t of [0, 1.5]) {
      ctx.ops.length = 0
      const res = stage.renderSceneAt(scene.id, t, { showSubtitles: true })
      assert.ok(res.subtitleBounds, `${scene.id} t=${t} must render subtitle`)
      assert.ok(res.contentBottom < res.subtitleBounds.y)
      if (scene.id === 's02_compact_2line') {
        assert.ok(res.plaqueBounds, `${scene.id} t=${t} must render compact ceramic plaque`)
      }
      if (res.plaqueBounds) {
        assert.ok(
          res.plaqueBounds.bottomY <= res.contentBottom,
          `${scene.id} t=${t}: plaque bottom (${res.plaqueBounds.bottomY}) must be <= contentBottom (${res.contentBottom})`,
        )
        assert.ok(
          res.plaqueBounds.bottomY < res.subtitleBounds.y,
          `${scene.id} t=${t}: plaque bottom (${res.plaqueBounds.bottomY}) must be strictly above subtitle top (${res.subtitleBounds.y})`,
        )
        assert.ok(
          res.figureBounds.bottomY < res.labelBounds.y,
          `${scene.id} t=${t}: figure bottom (${res.figureBounds.bottomY}) must be strictly above label top (${res.labelBounds.y})`,
        )
        const figOp = ctx.ops.find(o => o.op === 'fillText' && o.text === scene.props.metric.value)
        const labelOp = ctx.ops.find(o => o.op === 'fillText' && scene.props.metric.label.startsWith(o.text.replace(/…$/, '')))
        assert.ok(figOp && labelOp, `${scene.id} t=${t} must emit fillText ops for metric value and label`)
        const figFontSize = Number(/(\d+(?:\.\d+)?)px/.exec(figOp.font)?.[1] || 0)
        assert.ok(
          figOp.y + figFontSize < labelOp.y,
          `${scene.id} t=${t}: actual fillText figure bottom (${figOp.y + figFontSize}) must be < label Y (${labelOp.y})`,
        )
      }
    }
  }
})

test('10. bootVideoStage defers __videoStudioStage until fonts.ready and guards ready against overlapping init() races', async () => {
  let resolveFonts
  const fontsReadyPromise = new Promise(r => { resolveFonts = r })
  const listeners = new Map()
  const mockCanvas = Object.assign(createMockCanvas(), { style: {} })
  const mockWin = {}
  const mockDoc = {
    documentElement: { style: {} },
    body: { style: {} },
    fonts: { ready: fontsReadyPromise, status: 'loaded' },
    getElementById(id) {
      return id === 'video-stage-canvas' ? mockCanvas : null
    },
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
  }

  let resolveInit1
  let resolveInit2
  const init1Promise = new Promise(r => { resolveInit1 = r })
  const init2Promise = new Promise(r => { resolveInit2 = r })
  let initCalls = 0
  const fakeStage = {
    async init() {
      initCalls += 1
      if (initCalls === 1) return await init1Promise
      return await init2Promise
    },
    renderSceneAt: () => ({}),
    renderSubtitleAt: () => ({}),
    getDimensions: () => ({ width: 1080, height: 1440 }),
    getMetrics: () => ({}),
  }

  const bootPromise = bootVideoStage({
    win: mockWin,
    doc: mockDoc,
    createStage: () => fakeStage,
  })

  // Before fonts.ready settles: CSP listener is active, but __videoStudioStage is NOT exposed yet
  assert.equal(mockWin.__videoStudioStage, undefined, '__videoStudioStage must not be exposed before fonts.ready')
  assert.ok(listeners.has('securitypolicyviolation'), 'CSP listener must be attached immediately')
  listeners.get('securitypolicyviolation')({ violatedDirective: 'script-src', blockedURI: 'inline' })
  assert.equal(mockWin.__videoStudioCspViolations.length, 1)

  resolveFonts()
  const api = await bootPromise
  assert.equal(mockWin.__videoStudioStage, api)
  assert.equal(api.ready, true)

  // Overlapping init() calls: earlier init completing must NOT flip ready=true while latest init is still pending
  const p1 = api.init({ scenes: [{ id: 's1' }] }, {})
  assert.equal(api.ready, false)
  const p2 = api.init({ scenes: [{ id: 's2' }] }, {})
  assert.equal(api.ready, false)

  resolveInit1({ width: 1080, height: 1440 })
  await p1
  assert.equal(api.ready, false, 'stale init #1 completing must NOT flip api.ready to true')

  resolveInit2({ width: 1920, height: 1080 })
  await p2
  assert.equal(api.ready, true, 'latest init #2 completing must flip api.ready to true')
  assert.equal(mockCanvas.style.width, '1920px')
  assert.equal(mockCanvas.style.height, '1080px')
})

test('11. formatMetricDisplay preserves decimal precision (2.74T) and integer metrics, and compare-split falls back to legacy metric/detail props', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const work = {
    schemaVersion: 1,
    workId: 'vid_decimalcmp01',
    rev: 1,
    title: 'Decimal Metric & Compare Fallback',
    aspectRatio: '3:4',
    stylePackId: 'storm-retro',
    scenes: [
      {
        id: 's01_decimal',
        templateId: 'hook-hero',
        role: 'hook',
        headline: '2.74T 参数规模实测',
        props: {
          kicker: 'LOCKED FACT',
          metric: { label: '总参数规模', from: 0, to: 2.74, unit: 'T' },
        },
        lines: [{ id: 'l1', text: '2.74T 参数', startLocalSec: 0, endLocalSec: 3.0, durationSec: 3.0 }],
        localDuration: 3.0,
      },
      {
        id: 's02_integer',
        templateId: 'hook-hero',
        role: 'hook',
        headline: '整数指标不带小数',
        props: {
          kicker: 'INT FACT',
          metric: { label: '开源评测', from: 0, to: 27, unit: '项' },
        },
        lines: [{ id: 'l2', text: '27项第一', startLocalSec: 0, endLocalSec: 3.0, durationSec: 3.0 }],
        localDuration: 3.0,
      },
      {
        id: 's03_legacy_compare',
        templateId: 'compare-split',
        role: 'comparison',
        headline: '旧字段兜底渲染测试',
        props: {
          leftTitle: '输入与输出定价',
          leftMetric: '5 / 20 元',
          leftDetail: '每百万 Token 输入 5 元、输出 20 元',
          rightTitle: '缓存命中定价',
          rightMetric: '0.3 元',
          rightDetail: '每百万 Token 缓存命中仅需 0.3 元',
        },
        lines: [{ id: 'l3', text: '定价对比', startLocalSec: 0, endLocalSec: 3.0, durationSec: 3.0 }],
        localDuration: 3.0,
      },
    ],
  }

  await stage.init(work, {})
  const ctx = canvas.getContext('2d')

  // Decimal metric at p = 1 (localT >= animDur) must render exact 2.74T, never rounded 3T
  ctx.ops.length = 0
  stage.renderSceneAt('s01_decimal', 2.5, { showSubtitles: false })
  const decTexts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
  assert.ok(decTexts.includes('2.74T'), `expected 2.74T in fillText ops, got: ${JSON.stringify(decTexts)}`)
  assert.equal(decTexts.includes('3T'), false, 'must not round 2.74T to 3T')

  // Integer metric at p = 1 must remain integer without trailing decimals
  ctx.ops.length = 0
  stage.renderSceneAt('s02_integer', 2.5, { showSubtitles: false })
  const intTexts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
  assert.ok(intTexts.includes('27项'), `expected 27项 in fillText ops, got: ${JSON.stringify(intTexts)}`)

  // Legacy compare-split props (leftMetric/leftDetail/rightMetric/rightDetail) must populate both cards
  ctx.ops.length = 0
  stage.renderSceneAt('s03_legacy_compare', 1.0, { showSubtitles: false })
  const cmpTexts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
  assert.ok(cmpTexts.some(t => t.includes('5 / 20 元')), 'must fall back to leftMetric')
  assert.ok(cmpTexts.some(t => t.includes('每百万 Token 输入 5 元')), 'must fall back to leftDetail')
  assert.ok(cmpTexts.some(t => t.includes('0.3 元')), 'must fall back to rightMetric')
  assert.ok(cmpTexts.some(t => t.includes('缓存命中')), 'must fall back to rightDetail')
})

test('12. Static purity: video-stage-code2video.js has zero node:*, eval, new Function, Math.random, Date.now, timers, or ctx.roundRect', () => {
  const src = readFileSync(new URL('../src/video-stage-code2video.js', import.meta.url), 'utf8')
  assert.equal(/\bfrom\s+['"]node:/.test(src), false, 'must not import node:*')
  assert.equal(/\bimport\s*\(\s*['"]node:/.test(src), false, 'must not dynamically import node:*')
  assert.equal(/\beval\s*\(/.test(src), false, 'must not call eval()')
  assert.equal(/\bnew\s+Function\b/.test(src), false, 'must not call new Function')
  assert.equal(/\bMath\.random\s*\(/.test(src), false, 'must not call Math.random()')
  assert.equal(/\bDate\.now\s*\(/.test(src), false, 'must not call Date.now()')
  assert.equal(/\bsetTimeout\s*\(/.test(src), false, 'must not call setTimeout()')
  assert.equal(/\bsetInterval\s*\(/.test(src), false, 'must not call setInterval()')
  assert.equal(/\brequestAnimationFrame\s*\(/.test(src), false, 'must not call requestAnimationFrame()')
  assert.equal(/\bBuffer\b/.test(src), false, 'must not reference Buffer')
  assert.equal(/\.roundRect\s*\(/.test(src), false, 'must never call ctx.roundRect(); use traceRoundedRect')
})

test('13. broll-sizzle renders all 8 beats deterministically across all 4 aspect ratios with custom props and suppressed subtitles', async () => {
  const expectedBeats = [
    'starCollision',
    'seesaw',
    'tornCard',
    'morandiPillars',
    'paperStack',
    'roadblock',
    'jigsawSnap',
    'metallicLockup',
  ]

  for (const aspectRatio of ALL_ASPECT_RATIOS) {
    const canvas = createMockCanvas()
    const stage = createVideoCanvasStage(canvas)
    const work = {
      schemaVersion: 1,
      workId: `vid_sizzle_${aspectRatio.replace(':', 'x')}`,
      rev: 1,
      title: 'Sizzle Reel Test',
      aspectRatio,
      stylePackId: 'storm-retro',
      scenes: [
        {
          id: 's_sizzle',
          templateId: 'broll-sizzle',
          role: 'sizzle',
          headline: '全链路实测快剪',
          props: {
            oldLabel: '手写流程',
            newBig: '2.74T',
            newSub: '新架构',
            tearTitle: '清理冗余配置',
            tearLeft: 'CONFIG',
            tearRight: '.yml',
            tearSub: '历史包袱',
            pillarsTitle: '核心指标拆解',
            pillarsCount: '5',
            pillarsTags: ['快', '稳', '准', '省', '全'],
            stackPrefix: 'checks/',
            stackFile: 'gate.md',
            stackSeal: '自动核验',
            gateTop: 'Policy Gate',
            gateBlocked: '人工审批',
            gatePass: '自动放行 ✓',
            jigsawLeftTop: 'Model',
            jigsawLeftBot: 'Core',
            jigsawRightTop: 'Edge',
            jigsawRightBot: 'Cache',
            lockupTop: '新版本关键跃迁',
            lockupMain: '全栈加速 · 实测拆解',
          },
          lines: [],
          localDuration: 4.0,
        },
      ],
    }

    await stage.init(work, {})
    const ctx = canvas.getContext('2d')
    const seenBeatIds = []

    for (let i = 0; i < 8; i += 1) {
      const t = i * 0.5 + 0.25
      ctx.ops.length = 0
      const res = stage.renderSceneAt('s_sizzle', t, { showSubtitles: true })
      assert.equal(res.sizzleBeatIndex, i)
      assert.equal(res.sizzleBeatId, expectedBeats[i])
      assert.equal(res.subtitleBounds, null, `${aspectRatio} beat ${i} must suppress subtitles`)
      assert.ok(ctx.ops.length > 5, `${aspectRatio} beat ${i} must emit draw ops`)
      seenBeatIds.push(res.sizzleBeatId)

      const textJoined = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text).join(' ')
      assert.equal(/boris|claude/i.test(textJoined), false, `${aspectRatio} beat ${i} must not hardcode Boris/Claude`)

      // Determinism check on same beat
      const firstLog = JSON.stringify(ctx.ops)
      ctx.ops.length = 0
      stage.renderSceneAt('s_sizzle', t, { showSubtitles: true })
      assert.equal(JSON.stringify(ctx.ops), firstLog, `${aspectRatio} beat ${i} must be deterministic`)
    }

    assert.deepEqual(seenBeatIds, expectedBeats)
  }
})

test('14. code2video-3d renders all 6 sculpted variants deterministically with custom props and safe-zone compliance', async () => {
  const variants = [
    {
      variant: 'hardware',
      props: {
        variant: 'hardware',
        kicker: 'COMPUTE',
        title: '双风扇算力节点',
        subtitle: '全天候异步执行',
        ticketKicker: '算力凭证',
        ticketLine1: '核心引擎',
        ticketLine2: '零阻塞队列',
        coinLabel: '远程看板',
        coinCaption: '随时巡检',
      },
      expectText: '双风扇算力节点',
    },
    {
      variant: 'scanner',
      props: {
        variant: 'scanner',
        kicker: 'SECURITY',
        archLabel: 'RULE GATE',
        statusPill: '实时放行 ✓',
        cmds: ['lint', 'test', 'build'],
        passLabel: 'PASS ✓',
        switchCmd: '/policy',
        switchTitle: '一次授权持续生效',
        switchSub: '安全边界自动记忆',
      },
      expectText: 'RULE GATE',
    },
    {
      variant: 'dock',
      props: {
        variant: 'dock',
        kicker: 'CONTEXT',
        cartridges: [
          { prefix: 'spec/', file: 'ARCH.md', sub: '架构约定' },
          { prefix: 'spec/', file: 'UI.md', sub: '视觉标准' },
          { prefix: 'spec/', file: 'SEC.md', sub: '风控基线 ★', hero: true },
        ],
        ports: ['Repo', 'Trace', 'Alert', 'SQL', 'Wiki'],
        dockHeader: 'TOOL DOCK · 5 PORTS',
        dockRight: '已同步 ✓',
        footer: '规则直连工具链',
      },
      expectText: 'ARCH.md',
    },
    {
      variant: 'shredder',
      props: {
        variant: 'shredder',
        kicker: 'PRUNE',
        bricks: [
          { t: '过期提示词', s: '400行' },
          { t: '冗余脚本', s: '噪声' },
          { t: '无效插件', s: '慢' },
        ],
        headline: '精简上下文噪声',
        cmds: '/prune · /verify',
        outTitle: '✓ 轻装核心态',
        outSub: '高信噪比执行',
        fromPct: 88,
        toPct: 16,
      },
      expectText: '精简上下文噪声',
    },
    {
      variant: 'merge',
      props: {
        variant: 'merge',
        kicker: 'FUSION',
        leftK: 'PLAN',
        leftM: '规划器',
        rightK: 'CHECK',
        rightM: '校验器',
        coreTitle: 'Unified V2',
        coreSub: '单核闭环 ✓',
      },
      expectText: 'Unified V2',
    },
    {
      variant: 'matrix',
      props: {
        variant: 'matrix',
        kicker: 'MATRIX',
        orchLabel: 'CORE · 调度中枢',
        heroes: {
          '0,2': { num: '01', sym: 'Pl', lbl: '任务拆解', targetH: 70, delay: 0.05, top: '#334C5E', left: '#213340', right: '#182630', ink: '#E6F0F7', rim: '#8FB6CF' },
          '3,0': { num: '02', sym: 'Ck', lbl: '自动验收', targetH: 120, delay: 0.2, top: '#F3EDE2', left: '#DDD4C5', right: '#C6BCAE', ink: '#1F1E1C', rim: '#C44D34' },
        },
      },
      expectText: 'CORE · 调度中枢',
    },
  ]

  for (const aspectRatio of ['3:4', '16:9']) {
    const canvas = createMockCanvas()
    const stage = createVideoCanvasStage(canvas)
    const work = {
      schemaVersion: 1,
      workId: `vid_3d_${aspectRatio.replace(':', 'x')}`,
      rev: 1,
      title: 'Code2Video 3D Suite',
      aspectRatio,
      stylePackId: 'storm-retro',
      scenes: variants.map((v, idx) => ({
        id: `s3d_${idx}`,
        templateId: 'code2video-3d',
        role: 'explainer',
        headline: `三维视觉引擎 · ${v.variant}`,
        props: v.props,
        lines: [
          {
            id: `l_${idx}`,
            text: `这是第${idx + 1}个三维引擎测试字幕`,
            highlight: '三维引擎',
            startLocalSec: 0,
            endLocalSec: 3.6,
            durationSec: 3.6,
          },
        ],
        localDuration: 4.0,
      })),
    }

    await stage.init(work, {})
    const ctx = canvas.getContext('2d')

    for (let i = 0; i < variants.length; i += 1) {
      const scene = work.scenes[i]
      ctx.ops.length = 0
      const res = stage.renderSceneAt(scene.id, 2.8, { showSubtitles: true })
      assert.equal(res.variant, variants[i].variant)
      assert.ok(res.viewportBounds, `${aspectRatio} ${variants[i].variant} must report viewportBounds`)
      assert.ok(res.subtitleBounds, `${aspectRatio} ${variants[i].variant} must render subtitle`)
      assert.ok(
        res.viewportBounds.bottomY <= res.contentBottom,
        `${aspectRatio} ${variants[i].variant}: viewport bottom (${res.viewportBounds.bottomY}) must be <= contentBottom (${res.contentBottom})`,
      )
      assert.ok(
        res.viewportBounds.bottomY < res.subtitleBounds.y,
        `${aspectRatio} ${variants[i].variant}: viewport bottom must stay above subtitle top`,
      )

      const allTexts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
      assert.ok(
        allTexts.some(t => t.includes(variants[i].expectText)),
        `${aspectRatio} ${variants[i].variant} must draw custom prop "${variants[i].expectText}"`,
      )
      assert.equal(
        /boris|claude/i.test(allTexts.join(' ')),
        false,
        `${aspectRatio} ${variants[i].variant} must not emit hardcoded Boris/Claude strings`,
      )

      // Determinism verification
      const firstRun = JSON.stringify(ctx.ops)
      ctx.ops.length = 0
      stage.renderSceneAt(scene.id, 2.8, { showSubtitles: true })
      assert.equal(JSON.stringify(ctx.ops), firstRun)
    }
  }
})

test('15. terminal-broll types commands progressively over localT and renders status chips early without empty voids', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const work = {
    schemaVersion: 1,
    workId: 'vid_term01',
    rev: 1,
    title: 'Terminal B-roll Test',
    aspectRatio: '3:4',
    stylePackId: 'storm-retro',
    scenes: [
      {
        id: 's_term',
        templateId: 'terminal-broll',
        role: 'demo',
        headline: '命令行实拍复现流程',
        props: {
          windowTitle: 'zsh · benchmark',
          commands: [
            { prompt: '$', text: 'node scripts/bench.mjs --runs 10', tone: 'cmd' },
            { prompt: '>', text: 'warming deterministic cache...', tone: 'muted' },
            { prompt: '✓', text: '10/10 verified in 1.42s', tone: 'pass' },
          ],
          chips: [
            { label: '样本数', value: '10 次', tone: 'mist' },
            { label: '通过率', value: '100%', tone: 'sage' },
            { label: '耗时', value: '1.42s', tone: 'sand' },
          ],
        },
        localCuePoints: [{ atSec: 0.2 }, { atSec: 1.2 }, { atSec: 2.2 }],
        lines: [
          {
            id: 'lt1',
            text: '命令行里可以直接看到每一步真实耗时',
            highlight: '真实耗时',
            startLocalSec: 0,
            endLocalSec: 3.2,
            durationSec: 3.2,
          },
        ],
        localDuration: 3.6,
      },
    ],
  }

  await stage.init(work, {})
  const ctx = canvas.getContext('2d')

  ctx.ops.length = 0
  const early = stage.renderSceneAt('s_term', 0.3, { showSubtitles: true })
  const earlyTexts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
  assert.equal(early.chipsCount, 3)
  assert.ok(early.chipsBounds.bottomY <= early.contentBottom)
  assert.ok(early.chipsBounds.bottomY < early.subtitleBounds.y)
  assert.ok(earlyTexts.some(t => t.includes('样本数')), 'status chips must be visible at localT=0.3s')
  assert.ok(earlyTexts.some(t => t.includes('100%')), 'all chips must appear softly early to prevent empty void')

  const mid = stage.renderSceneAt('s_term', 1.4, { showSubtitles: true })
  const late = stage.renderSceneAt('s_term', 3.0, { showSubtitles: true })
  assert.ok(early.typedChars < mid.typedChars, `typedChars must grow from 0.3s (${early.typedChars}) to 1.4s (${mid.typedChars})`)
  assert.ok(mid.typedChars < late.typedChars, `typedChars must grow from 1.4s (${mid.typedChars}) to 3.0s (${late.typedChars})`)
  assert.equal(late.activeChipIndex, 2)
})

test('16. divider-beat renders cleanly on both paper and charcoal surfaces with accent highlight above subtitles', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const work = {
    schemaVersion: 1,
    workId: 'vid_div01',
    rev: 1,
    title: 'Divider Beat Test',
    aspectRatio: '9:16',
    stylePackId: 'storm-retro',
    scenes: [
      {
        id: 's_div_paper',
        templateId: 'divider-beat',
        role: 'divider',
        headline: '真正的变化发生在架构层',
        props: {
          surface: 'paper',
          kicker: 'PART 01',
          accentWord: '架构层',
          subline: '不是换个提示词那么简单',
        },
        lines: [
          { id: 'ld1', text: '真正的变化在底层架构', highlight: '底层架构', startLocalSec: 0, endLocalSec: 2.0, durationSec: 2.0 },
        ],
        localDuration: 2.2,
      },
      {
        id: 's_div_dark',
        templateId: 'divider-beat',
        role: 'divider',
        headline: '第二阶段进入并行校验',
        props: {
          surface: 'charcoal',
          kicker: 'PART 02',
          accentWord: '并行校验',
        },
        lines: [
          { id: 'ld2', text: '并行校验把返工压到最低', highlight: '并行校验', startLocalSec: 0, endLocalSec: 2.0, durationSec: 2.0 },
        ],
        localDuration: 2.2,
      },
    ],
  }

  await stage.init(work, {})
  const ctx = canvas.getContext('2d')

  for (const scene of work.scenes) {
    ctx.ops.length = 0
    const res = stage.renderSceneAt(scene.id, 1.0, { showSubtitles: true })
    assert.equal(res.dividerSurface, scene.props.surface)
    assert.ok(res.subtitleBounds)
    assert.ok(res.contentBottom < res.subtitleBounds.y)
    const texts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
    assert.ok(texts.includes(scene.props.accentWord), `${scene.id} must highlight accentWord "${scene.props.accentWord}"`)
  }
})

test('17. Upgraded hook-hero archival stamp, compare-split slash, quote-outro bait guard, and subtitle trailing-punctuation strip work cleanly', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const work = {
    schemaVersion: 1,
    workId: 'vid_upgrades01',
    rev: 1,
    title: 'Upgraded Visual Craft Test',
    aspectRatio: '3:4',
    stylePackId: 'storm-retro',
    scenes: [
      {
        id: 's_hook_stamp',
        templateId: 'hook-hero',
        role: 'hook',
        headline: '新版本吞吐实测核验',
        props: {
          kicker: '实测快报',
          stampText: '一手实测',
          metric: { value: '2.74T', label: '总参数规模' },
        },
        lines: [
          {
            id: 'lh1',
            text: '实测结果比官方跑分更有参考价值。',
            highlight: '实测结果',
            startLocalSec: 0,
            endLocalSec: 3.0,
            durationSec: 3.0,
          },
        ],
        localDuration: 3.4,
      },
      {
        id: 's_outro_guard',
        templateId: 'quote-outro',
        role: 'conclusion',
        headline: '好工具经得起反复改稿',
        props: {
          quote: '工具值不值得用，看的是连续迭代十轮后稳不稳。',
          discussionPrompt: '你最想先用哪一个模板？评论区说说',
          badges: ['点赞关注', '实测样本', '收藏备用', '方法复盘'],
        },
        lines: [
          {
            id: 'lo1',
            text: '欢迎在评论区聊聊你的真实体验！',
            highlight: '真实体验',
            startLocalSec: 0,
            endLocalSec: 3.0,
            durationSec: 3.0,
          },
        ],
        localDuration: 3.4,
      },
    ],
  }

  await stage.init(work, {})
  const ctx = canvas.getContext('2d')

  // Hook-hero archival stamp + trailing Chinese period stripped in subtitle
  ctx.ops.length = 0
  const hookRes = stage.renderSceneAt('s_hook_stamp', 1.2, { showSubtitles: true })
  assert.equal(hookRes.stampText, '一手实测')
  const hookTexts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
  assert.ok(hookTexts.includes('一手实测'), 'hook-hero must render slamming archival stamp text')
  assert.equal(hookTexts.some(t => /[，。：、！？]$/.test(t) && t.includes('更有参考价值')), false, 'subtitle must strip trailing Chinese punctuation')

  // Quote-outro must strip engagement-bait badges (点赞/收藏/关注) and strip trailing '！' in subtitle
  ctx.ops.length = 0
  stage.renderSceneAt('s_outro_guard', 1.2, { showSubtitles: true })
  const outroTexts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
  assert.equal(outroTexts.some(t => /(点赞|收藏|关注)/.test(t)), false, 'quote-outro must NEVER render 点赞/收藏/关注 engagement-bait buttons')
  assert.ok(outroTexts.some(t => t.includes('实测样本')), 'quote-outro must preserve valid topic badges')
  assert.equal(outroTexts.some(t => t.endsWith('！')), false, 'subtitle must strip trailing Chinese exclamation mark')
})

test('18. hookStyle proof-whip defaults to paper, choreographs all 4 beats (0.15s/1.4s/3.2s/6.0s), preserves 2.74T decimal, stamp, and thread rail', async () => {
  for (const aspectRatio of ALL_ASPECT_RATIOS) {
    const canvas = createMockCanvas()
    const stage = createVideoCanvasStage(canvas)
    const work = {
      schemaVersion: 1,
      workId: `vid_proofwhip_${aspectRatio.replace(':', 'x')}`,
      rev: 1,
      title: '实测 MiniMax M4',
      aspectRatio,
      stylePackId: 'storm-retro',
      scenes: [
        {
          id: 's01_proof',
          templateId: 'hook-hero',
          role: 'hook',
          headline: '2.74T 参数：MiniMax M4 实测',
          props: {
            hookStyle: 'proof-whip',
            proofAuthor: '林月半子 · 实测手记',
            proofTitle: '实测 MiniMax 2.74 万亿大模型 M4',
            proofQuote: '总参数 2.74T、每次仅激活 66B；我实测完只想说，它的长板够长。',
            headlineTop: '2.74T 参数实测',
            headlineAccent: 'MiniMax M4 至暗后见曙光',
            metric: { label: '总参数规模', from: 0, to: 2.74, unit: 'T' },
            secondaryFigure: '66B',
            secondaryLabel: '单次稀疏激活',
            stampText: '实测核验',
            threadCards: [
              '30 项基准 27 项开源第一',
              'Coding 11 项实测 10 项登顶',
              '缓存命中每百万 Token 仅 0.3 元',
            ],
          },
          lines: [
            { id: 'l1', text: '沉寂太久的 MiniMax 拿出旗舰 M4', highlight: 'M4', startLocalSec: 0, endLocalSec: 2.2, durationSec: 2.2 },
            { id: 'l2', text: '总参数 2.74T 也就是 2.74 万亿', highlight: '2.74T', startLocalSec: 2.2, endLocalSec: 4.8, durationSec: 2.6 },
            { id: 'l3', text: '实测完只想说它的长板够长', highlight: '长板够长', startLocalSec: 4.8, endLocalSec: 7.4, durationSec: 2.6 },
          ],
          localDuration: 7.6,
        },
        {
          id: 's02_proof_dark_override',
          templateId: 'hook-hero',
          role: 'hook',
          headline: '显式炭黑覆盖测试',
          props: {
            hookStyle: 'proof-whip',
            surface: 'charcoal',
            proofQuote: '显式指定 surface 必须保留炭黑底色',
          },
          lines: [{ id: 'l4', text: '保留炭黑覆盖', startLocalSec: 0, endLocalSec: 3.0, durationSec: 3.0 }],
          localDuration: 3.2,
        },
      ],
    }

    await stage.init(work, {})
    const ctx = canvas.getContext('2d')

    // Beat A (0.15s): whip-zoom on default warm paper surface
    ctx.ops.length = 0
    const bA = stage.renderSceneAt('s01_proof', 0.15, { showSubtitles: true })
    assert.equal(bA.hookStyle, 'proof-whip')
    assert.equal(bA.surfaceId, 'paper')
    assert.equal(bA.hookBeat, 'whip-zoom')
    assert.ok(bA.subtitleBounds && bA.contentBottom < bA.subtitleBounds.y)
    const textsA = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
    assert.ok(textsA.some(t => t.includes('林月半子')), `${aspectRatio} Beat A must render proofAuthor`)

    // Beat B (1.4s): fluorescent highlighter sweep + dual headline slam
    ctx.ops.length = 0
    const bB = stage.renderSceneAt('s01_proof', 1.4, { showSubtitles: true })
    assert.equal(bB.hookBeat, 'highlighter')
    const textsB = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
    assert.ok(textsB.some(t => t.includes('2.74T 参数实测')), `${aspectRatio} Beat B must render headlineTop`)
    assert.ok(textsB.some(t => t.includes('MiniMax M4')), `${aspectRatio} Beat B must render headlineAccent`)

    // Beat C (3.2s): decimal-preserving 2.74T odometer + 66B anchor + slamming archival stamp
    ctx.ops.length = 0
    const bC = stage.renderSceneAt('s01_proof', 3.2, { showSubtitles: true })
    assert.equal(bC.hookBeat, 'odometer-stamp')
    assert.equal(bC.odometerValue, '2.74T')
    assert.equal(bC.stampText, '实测核验')
    const textsC = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
    assert.ok(textsC.includes('2.74T'), `${aspectRatio} Beat C must preserve decimal 2.74T`)
    assert.equal(textsC.includes('3T'), false, `${aspectRatio} Beat C must never round 2.74T to 3T`)
    assert.ok(textsC.includes('66B'), `${aspectRatio} Beat C must render secondaryFigure 66B`)
    assert.ok(textsC.includes('实测核验'), `${aspectRatio} Beat C must render slamming archival stamp`)

    // Beat D (6.0s): docked header + 3-card Editorial Thread Rail
    ctx.ops.length = 0
    const bD = stage.renderSceneAt('s01_proof', 6.0, { showSubtitles: true })
    assert.equal(bD.hookBeat, 'thread-rail')
    assert.equal(bD.threadCardCount, 3)
    const textsD = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
    assert.ok(textsD.some(t => t.includes('30 项基准')), `${aspectRatio} Beat D must render threadCard 1`)
    assert.ok(textsD.some(t => t.includes('Coding 11 项')), `${aspectRatio} Beat D must render threadCard 2`)
    assert.ok(textsD.some(t => t.includes('0.3 元')), `${aspectRatio} Beat D must render threadCard 3`)

    // Determinism check on Beat C
    const firstLog = JSON.stringify(ctx.ops)
    ctx.ops.length = 0
    stage.renderSceneAt('s01_proof', 6.0, { showSubtitles: true })
    assert.equal(JSON.stringify(ctx.ops), firstLog)

    // Explicit surface override must be preserved, and omitting threadCards must NOT bake lines[].text into Beat D
    const darkOverride = stage.renderSceneAt('s02_proof_dark_override', 1.2, { showSubtitles: false })
    assert.equal(darkOverride.surfaceId, 'charcoal')
    assert.equal(darkOverride.threadCardCount, 0)
  }
})

test('19. hookStyle 3d-object defaults for hook-hero and renders 3-beat Dieter-Rams square ceramic cube, segmented energy comparison, and 3-widget telemetry strip', async () => {
  for (const aspectRatio of ALL_ASPECT_RATIOS) {
    const canvas = createMockCanvas()
    const stage = createVideoCanvasStage(canvas)
    const work = {
      schemaVersion: 1,
      workId: `vid_3dobj_${aspectRatio.replace(':', 'x')}`,
      rev: 1,
      title: 'Dieter Rams 3D Ceramic 3-Beat Hook',
      aspectRatio,
      stylePackId: 'storm-retro',
      scenes: [
        {
          id: 's_3d_hook',
          templateId: 'hook-hero',
          role: 'hook',
          headline: '2.74T 参数：MiniMax M4 实测',
          props: {
            hookStyle: '3d-object',
            kicker: 'ELEMENT 04 · MINIMAX M4',
            headlineTop: '沉寂太久的 MiniMax',
            headlineAccent: '2.74T 旗舰 M4 到底多强？',
            elementNumber: '04',
            elementSymbol: 'M4',
            glyph: '核',
            metric: { label: '总参数规模', from: 0, to: 2.74, unit: 'T' },
            stampText: '实测核验',
            beat2Title: '2.74 万亿总参，每次只激活 66B',
            energyLeft: { value: '2.74T', label: '原生多模态 MoE', sub: '100 万 Token 上下文', segments: 10, lit: 10 },
            energyRight: { value: '66B', label: '单次稀疏激活', sub: '实测输出稳过 100 Token/s', segments: 12, lit: 4 },
            beat3Title: '实测核心长板一览',
            telemetryCards: [
              { kind: 'gauge', value: '27/30', ratio: 0.9, label: '开源第一', sub: '技术报告综合基准', accent: '#E8744A' },
              { kind: 'bars', value: '10/11', ratio: 0.91, label: 'Coding 登顶', sub: '编程评测表现突出', accent: '#769FB8' },
              { kind: 'pulse', value: '¥0.3', ratio: 0.95, label: '缓存命中/M', sub: '输入5元 / 输出20元', accent: '#7FA688' },
            ],
            beat3Footer: '速度、审美、性价比三条长板同时在线',
          },
          lines: [
            { id: 'l1', text: '沉寂太久的 MiniMax 拿出旗舰 M4', highlight: 'M4', startLocalSec: 0, endLocalSec: 2.8, durationSec: 2.8 },
            { id: 'l2', text: '总参数 2.74T 每次只激活 66B', highlight: '2.74T', startLocalSec: 2.8, endLocalSec: 5.6, durationSec: 2.8 },
            { id: 'l3', text: '实测完只想说它的长板够长', highlight: '长板够长', startLocalSec: 5.6, endLocalSec: 8.2, durationSec: 2.6 },
          ],
          localDuration: 8.4,
        },
        {
          id: 's_default_no_auto_proof',
          templateId: 'hook-hero',
          role: 'hook',
          headline: '未显式指定 proof-whip 仍默认 3d-object',
          props: {
            proofQuote: '即使带了摘录或配图也不应自动切换成白卡',
            mediaRef: 'asset_img_01',
            elementSymbol: 'M4',
          },
          lines: [{ id: 'l4', text: '默认走 3D 陶瓷开场', startLocalSec: 0, endLocalSec: 3.0, durationSec: 3.0 }],
          localDuration: 3.2,
        },
      ],
    }

    await stage.init(work, {})
    const ctx = canvas.getContext('2d')

    // Default routing check: hook-hero without explicit hookStyle:'proof-whip' must stay '3d-object' on charcoal
    ctx.ops.length = 0
    const defRes = stage.renderSceneAt('s_default_no_auto_proof', 1.0, { showSubtitles: false })
    assert.equal(defRes.hookStyle, '3d-object', `${aspectRatio}: hook-hero must default to 3d-object unless proof-whip is explicit`)
    assert.equal(defRes.surfaceId, 'charcoal', `${aspectRatio}: default 3d-object must use charcoal surface`)

    // Beat 1 (1.65s): square 3D ceramic cube + anamorphic flare + depth-sorted orbital rings + exact 2.74T odometer + vermilion stamp
    ctx.ops.length = 0
    const b1 = stage.renderSceneAt('s_3d_hook', 1.65, { showSubtitles: true })
    assert.equal(b1.hookStyle, '3d-object')
    assert.equal(b1.surfaceId, 'charcoal')
    assert.equal(b1.hookBeat, 'ceramic-cube')
    assert.equal(b1.odometerValue, '2.74T')
    assert.ok(b1.cubeBounds && b1.cubeBounds.bottomY <= b1.contentBottom)
    assert.ok(b1.subtitleBounds && b1.cubeBounds.bottomY < b1.subtitleBounds.y)
    assert.ok(b1.figureBounds.bottomY < b1.labelBounds.y)
    if (aspectRatio === '3:4' || aspectRatio === '9:16') {
      assert.equal(b1.cubeBounds.w, b1.cubeBounds.h, `${aspectRatio}: Beat 1 ceramic cube must be a true square`)
      assert.ok(b1.cubeBounds.w >= 440, `${aspectRatio}: Beat 1 ceramic cube must be heroic (>=440px), got ${b1.cubeBounds.w}`)
    }
    const b1Texts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
    assert.ok(b1Texts.includes('04'), `${aspectRatio} Beat 1 must render elementNumber`)
    assert.ok(b1Texts.includes('M4'), `${aspectRatio} Beat 1 must render elementSymbol`)
    assert.ok(b1Texts.includes('核'), `${aspectRatio} Beat 1 must render ceramic chin glyph`)
    assert.ok(b1Texts.includes('2.74T'), `${aspectRatio} Beat 1 must preserve exact 2.74T decimal odometer`)
    assert.equal(b1Texts.includes('3T'), false, `${aspectRatio} Beat 1 must never round 2.74T to 3T`)
    assert.ok(
      ctx.ops.some(o => o.op === 'fillText' && o.text === '实测核验' && o.fillStyle === '#E06C5A'),
      `${aspectRatio} Beat 1 dark charcoal surface archival stamp must use bright vermilion #E06C5A`,
    )
    // Early anamorphic flare sweep (0.45s) + depth-sorted orbital strokes
    ctx.ops.length = 0
    stage.renderSceneAt('s_3d_hook', 0.45, { showSubtitles: true })
    assert.ok(
      ctx.ops.filter(o => o.op === 'stroke').length >= 6,
      `${aspectRatio} Beat 1 must render radar + depth-sorted back/front 3D orbital arcs`,
    )

    // Beat 2 (4.2s): 3D segmented energy pillar (2.74T) vs white ceramic active core battery (66B)
    ctx.ops.length = 0
    const b2 = stage.renderSceneAt('s_3d_hook', 4.2, { showSubtitles: true })
    assert.equal(b2.hookBeat, 'energy-compare')
    assert.equal(b2.hasEnergyCompare, true)
    assert.ok(b2.subtitleBounds && b2.contentBottom < b2.subtitleBounds.y)
    const b2Texts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
    assert.ok(b2Texts.includes('2.74T'), `${aspectRatio} Beat 2 must render energyLeft value 2.74T`)
    assert.ok(b2Texts.includes('66B'), `${aspectRatio} Beat 2 must render energyRight value 66B`)
    assert.ok(b2Texts.some(t => t.includes('01 · 架构拆解')), `${aspectRatio} Beat 2 must render chapter pill`)

    // Beat 3 (7.2s): live 3-widget telemetry proof strip (gauge 27/30, bars 10/11, pulse ¥0.3)
    ctx.ops.length = 0
    const b3 = stage.renderSceneAt('s_3d_hook', 7.2, { showSubtitles: true })
    assert.equal(b3.hookBeat, 'telemetry-strip')
    assert.equal(b3.hasTelemetryStrip, true)
    assert.equal(b3.telemetryCount, 3)
    assert.ok(b3.subtitleBounds && b3.contentBottom < b3.subtitleBounds.y)
    const b3Texts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
    assert.ok(b3Texts.includes('27/30'), `${aspectRatio} Beat 3 must render gauge value 27/30`)
    assert.ok(b3Texts.includes('10/11'), `${aspectRatio} Beat 3 must render bars value 10/11`)
    assert.ok(b3Texts.includes('¥0.3'), `${aspectRatio} Beat 3 must render pulse value ¥0.3`)
    assert.ok(b3Texts.some(t => t.includes('02 · 核心实证')), `${aspectRatio} Beat 3 must render chapter pill`)
    assert.ok(b3Texts.some(t => t.includes('三条长板')), `${aspectRatio} Beat 3 must render footer takeaway`)

    // Strict determinism check on Beat 3
    const firstLog = JSON.stringify(ctx.ops)
    ctx.ops.length = 0
    stage.renderSceneAt('s_3d_hook', 7.2, { showSubtitles: true })
    assert.equal(JSON.stringify(ctx.ops), firstLog, `${aspectRatio} Beat 3 must be deterministic`)
  }
})

test('20. hookStyle kinetic-starburst progresses obsidian particle hero -> star split -> metallic punchline -> cream paper hard-cut', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const work = {
    schemaVersion: 1,
    workId: 'vid_starburst01',
    rev: 1,
    title: 'Kinetic Starburst Hook',
    aspectRatio: '3:4',
    stylePackId: 'storm-retro',
    scenes: [
      {
        id: 's_star',
        templateId: 'hook-hero',
        role: 'hook',
        headline: '两个 Skill：彻底重构你的工作流',
        props: {
          hookStyle: 'kinetic-starburst',
          kicker: '深度实测',
          heroWord: '2.74T',
          elementSymbol: 'M4',
          subline: '全链路零模板感开场',
        },
        lines: [
          { id: 'l1', text: '三秒钟直接切入核心观点', startLocalSec: 0, endLocalSec: 4.5, durationSec: 4.5 },
        ],
        localDuration: 4.8,
      },
    ],
  }

  await stage.init(work, {})
  const ctx = canvas.getContext('2d')

  // Beat A (0.35s): particle hero word on obsidian
  ctx.ops.length = 0
  const bA = stage.renderSceneAt('s_star', 0.35, { showSubtitles: true })
  assert.equal(bA.hookStyle, 'kinetic-starburst')
  assert.equal(bA.hookBeat, 'particle-hero')
  assert.equal(bA.hardCutPaper, false)
  assert.ok(ctx.ops.some(o => o.op === 'fillText' && o.text === '2.74T'))

  // Beat B (1.5s): glowing 4-point star split
  ctx.ops.length = 0
  const bB = stage.renderSceneAt('s_star', 1.5, { showSubtitles: true })
  assert.equal(bB.hookBeat, 'star-split')
  assert.equal(bB.hardCutPaper, false)

  // Beat C (2.8s): metallic 2-line punchline
  ctx.ops.length = 0
  const bC = stage.renderSceneAt('s_star', 2.8, { showSubtitles: true })
  assert.equal(bC.hookBeat, 'metallic-punchline')
  assert.ok(ctx.ops.some(o => o.op === 'fillText' && o.text.includes('两个 Skill')))

  // Beat D (4.15s): instant cream paper hard-cut + dark icon tile + orbiting mist-blue dot
  ctx.ops.length = 0
  const bD = stage.renderSceneAt('s_star', 4.15, { showSubtitles: true })
  assert.equal(bD.hookBeat, 'paper-snap')
  assert.equal(bD.hardCutPaper, true)
  const textsD = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
  assert.ok(textsD.includes('M4'), 'paper hard-cut icon tile must render elementSymbol')
  assert.ok(ctx.ops.some(o => o.op === 'fill' && o.fillStyle === '#769FB8'), 'paper hard-cut must render orbiting mist-blue dot #769FB8')
})

test('21. compare-split renders bold leftHero/rightHero anchors without tag overlap, and terminal-broll renders all 6+ lines cleanly', async () => {
  const canvas = createMockCanvas()
  const stage = createVideoCanvasStage(canvas)
  const work = {
    schemaVersion: 1,
    workId: 'vid_polish01',
    rev: 1,
    title: 'Compare Hero & 6-Line Terminal Polish',
    aspectRatio: '3:4',
    stylePackId: 'storm-retro',
    scenes: [
      {
        id: 's_cmp_hero',
        templateId: 'compare-split',
        role: 'comparison',
        headline: '2.74T 模型定价打到新低',
        props: {
          surface: 'charcoal',
          slashLeft: true,
          leftTag: 'STANDARD API',
          rightTag: 'CACHE HIT',
          leftTitle: '输入与输出定价',
          leftHero: '¥5 / ¥20',
          leftPoints: ['每百万 Token 输入 5 元', '每百万 Token 输出 20 元'],
          rightTitle: '缓存命中定价',
          rightHero: '¥0.3',
          rightPoints: ['每百万 Token 缓存命中 0.3 元', '高频写代码成本明显更低'],
          verdict: '高频缓存命中 0.3 元，个人日常编码调用更可控',
          focusCueSec: 1.5,
        },
        lines: [
          { id: 'c1', text: '输入 5 元输出 20 元', startLocalSec: 0, endLocalSec: 1.5, durationSec: 1.5 },
          { id: 'c2', text: '缓存命中只要 0.3 元', startLocalSec: 1.5, endLocalSec: 3.4, durationSec: 1.9 },
        ],
        localDuration: 3.6,
      },
      {
        id: 's_term_6',
        templateId: 'terminal-broll',
        role: 'evidence',
        headline: '国产卡实测稳过 100Token/s',
        props: {
          surface: 'charcoal',
          windowTitle: 'minimax-m4 · hands-on eval',
          commands: [
            { prompt: '$', text: 'eval --model minimax-m4 --params 2.74T --active 66B', tone: 'cmd' },
            { prompt: '>', text: 'context: 1M tokens · MSA2 sparse attn + MFlashKV SSD', tone: 'muted' },
            { prompt: '>', text: 'ascend-950dt throughput: 1589 tok/s per chip', tone: 'muted' },
            { prompt: '>', text: 'hands-on coding output: > 100 Token/s steady', tone: 'cmd' },
            { prompt: '✓', text: 'benchmarks: 27/30 open-source #1 · coding 10/11', tone: 'pass' },
            { prompt: '✓', text: '10 agent tasks avg 17 min · cache hit 0.3 RMB/M', tone: 'pass' },
          ],
          chips: [
            { label: '总参数', value: '2.74T', tone: 'mist' },
            { label: '激活参数', value: '66B', tone: 'sand' },
            { label: '缓存命中', value: '0.3元', tone: 'sage' },
          ],
        },
        lines: [
          { id: 't1', text: '速度稳在 100Token/s 以上', startLocalSec: 0, endLocalSec: 3.6, durationSec: 3.6 },
        ],
        localDuration: 3.8,
      },
    ],
  }

  await stage.init(work, {})
  const ctx = canvas.getContext('2d')

  // Compare-split with hero metrics + custom tags + slash
  ctx.ops.length = 0
  const cmpRes = stage.renderSceneAt('s_cmp_hero', 2.4, { showSubtitles: true })
  assert.equal(cmpRes.leftHero, '¥5 / ¥20')
  assert.equal(cmpRes.rightHero, '¥0.3')
  assert.equal(cmpRes.slashedLeft, true)
  const cmpTexts = ctx.ops.filter(o => o.op === 'fillText')
  assert.ok(cmpTexts.some(o => o.text === '¥5 / ¥20'), 'compare-split must render leftHero')
  assert.ok(cmpTexts.some(o => o.text === '¥0.3'), 'compare-split must render rightHero')
  assert.ok(cmpTexts.some(o => o.text === 'STANDARD API'), 'compare-split must render custom leftTag')
  assert.ok(cmpTexts.some(o => o.text === 'CACHE HIT'), 'compare-split must render custom rightTag')

  // 6-line terminal-broll at end of typing window must display all 6 lines including line 6
  ctx.ops.length = 0
  const termRes = stage.renderSceneAt('s_term_6', 3.4, { showSubtitles: true })
  assert.ok(termRes.chipsBounds.bottomY <= termRes.contentBottom)
  const termTexts = ctx.ops.filter(o => o.op === 'fillText').map(o => o.text)
  assert.ok(termTexts.some(t => t.includes('MSA2 sparse attn')), 'terminal-broll must render line 2')
  assert.ok(termTexts.some(t => t.includes('27/30 open-source')), 'terminal-broll must render line 5')
  assert.ok(termTexts.some(t => t.includes('10 agent tasks avg 17 min')), 'terminal-broll must render line 6')
})


