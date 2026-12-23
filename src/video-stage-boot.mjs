import { VIDEO_STAGE_RENDERER_VERSION, createVideoCanvasStage } from './video-stage-canvas.js'

const cspViolations = []
window.__videoStudioCspViolations = cspViolations

document.addEventListener('securitypolicyviolation', (event) => {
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

function syncViewportSize(canvas, width, height) {
  const wPx = `${width}px`
  const hPx = `${height}px`
  canvas.style.width = wPx
  canvas.style.height = hPx
  if (document.documentElement) {
    document.documentElement.style.width = wPx
    document.documentElement.style.height = hPx
  }
  if (document.body) {
    document.body.style.width = wPx
    document.body.style.height = hPx
  }
}

async function bootVideoStage() {
  const canvas = document.getElementById('video-stage-canvas')
  if (!canvas) {
    throw new Error('Video stage canvas (#video-stage-canvas) not found in video-stage-shell.html')
  }

  const stage = createVideoCanvasStage(canvas)

  const api = {
    engine: 'canvas',
    rendererVersion: VIDEO_STAGE_RENDERER_VERSION,
    ready: false,
    async init(work, resolvedAssets) {
      api.ready = false
      const result = await stage.init(work, resolvedAssets)
      syncViewportSize(canvas, result.width, result.height)
      api.ready = true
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

  window.__videoStudioStage = api

  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready
  }
  api.ready = true
  return api
}

window.__videoStudioBootReady = bootVideoStage()
