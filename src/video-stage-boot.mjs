import { VIDEO_STAGE_RENDERER_VERSION, createVideoCanvasStage } from './video-stage-canvas.js'

function syncViewportSize(doc, canvas, width, height) {
  const wPx = `${width}px`
  const hPx = `${height}px`
  if (canvas.style) {
    canvas.style.width = wPx
    canvas.style.height = hPx
  }
  if (doc?.documentElement?.style) {
    doc.documentElement.style.width = wPx
    doc.documentElement.style.height = hPx
  }
  if (doc?.body?.style) {
    doc.body.style.width = wPx
    doc.body.style.height = hPx
  }
}

export async function bootVideoStage({
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  createStage = createVideoCanvasStage,
} = {}) {
  if (!win || !doc) {
    throw new Error('bootVideoStage requires browser window and document objects')
  }

  const cspViolations = []
  win.__videoStudioCspViolations = cspViolations

  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('securitypolicyviolation', (event) => {
      cspViolations.push({
        violatedDirective: event.violatedDirective,
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
        columnNumber: event.columnNumber,
        sample: event.sample,
      })
    })
  }

  const canvas = doc.getElementById('video-stage-canvas')
  if (!canvas) {
    throw new Error('Video stage canvas (#video-stage-canvas) not found in video-stage-shell.html')
  }

  const stage = createStage(canvas)
  let initStarted = false
  let initSeq = 0

  const api = {
    engine: 'canvas',
    rendererVersion: VIDEO_STAGE_RENDERER_VERSION,
    ready: false,
    async init(work, resolvedAssets) {
      initStarted = true
      const seq = initSeq + 1
      initSeq = seq
      api.ready = false
      const result = await stage.init(work, resolvedAssets)
      if (seq === initSeq) {
        syncViewportSize(doc, canvas, result.width, result.height)
        api.ready = true
      }
      return result
    },
    renderSceneAt(sceneId, localT, opts) {
      return stage.renderSceneAt(sceneId, localT, opts)
    },
    renderSubtitleAt(sceneId, localT) {
      return stage.renderSubtitleAt(sceneId, localT)
    },
    getDimensions() {
      return stage.getDimensions()
    },
    getMetrics() {
      return stage.getMetrics()
    },
  }

  const fontSet = doc.fonts ?? (typeof document !== 'undefined' ? document.fonts : null)
  if (fontSet && fontSet.ready) {
    await fontSet.ready
  }

  if (!initStarted) {
    api.ready = true
  }
  win.__videoStudioStage = api
  return api
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.__videoStudioBootReady = bootVideoStage()
}
