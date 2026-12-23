const cspViolations = []
window.__phase0CspViolations = cspViolations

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

async function bootStage() {
  const params = new URLSearchParams(window.location.search)
  const engine = params.get('engine') || 'canvas'
  if (engine !== 'canvas' && engine !== 'dom') {
    throw new Error(`Unsupported stage engine: "${engine}" (expected "canvas" or "dom")`)
  }

  const canvasRoot = document.getElementById('stage-canvas')
  const domRoot = document.getElementById('stage-dom')
  if (!canvasRoot || !domRoot) {
    throw new Error('Stage roots (#stage-canvas / #stage-dom) not found in stage-harness.html')
  }

  let stage
  if (engine === 'canvas') {
    domRoot.hidden = true
    domRoot.classList.add('is-hidden')
    canvasRoot.hidden = false
    canvasRoot.classList.remove('is-hidden')

    const mod = await import('./stage-canvas.mjs')
    stage = mod.createCanvasStage(canvasRoot)
  } else {
    canvasRoot.hidden = true
    canvasRoot.classList.add('is-hidden')
    domRoot.hidden = false
    domRoot.classList.remove('is-hidden')

    const mod = await import('./stage-dom-hybrid.mjs')
    stage = mod.createDomHybridStage(domRoot)
  }

  const api = {
    engine,
    rendererVersion: stage.rendererVersion,
    init: (project, resolvedAssets) => stage.init(project, resolvedAssets),
    renderSceneAt: (sceneId, localT, opts) => stage.renderSceneAt(sceneId, localT, opts),
    rasterizeToCanvas: typeof stage.rasterizeToCanvas === 'function'
      ? (targetCanvas = canvasRoot) => stage.rasterizeToCanvas(targetCanvas)
      : undefined,
    getMetrics: () => (
      typeof stage.getMetrics === 'function'
        ? stage.getMetrics()
        : {
            engine,
            rendererVersion: stage.rendererVersion,
            cspViolations: cspViolations.length,
          }
    ),
  }

  window.__phase0Stage = api
  return api
}

window.__phase0BootReady = bootStage()
