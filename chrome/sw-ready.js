// First-start readiness: wait until the background service worker controls this page, so the
// same-origin wechat-studio/<media> GETs it proxies do not 404 on first install. Bounded by timeoutMs.
export function waitForServiceWorkerReady(sw = globalThis.navigator?.serviceWorker, { timeoutMs = 1500 } = {}) {
  if (!sw) return Promise.resolve(false)
  if (sw.controller) return Promise.resolve(true)
  return new Promise(resolve => {
    let timer
    const done = ok => {
      clearTimeout(timer)
      sw.removeEventListener('controllerchange', onChange)
      resolve(ok)
    }
    const onChange = () => { if (sw.controller) done(true) }
    sw.addEventListener('controllerchange', onChange)
    timer = setTimeout(() => done(Boolean(sw.controller)), timeoutMs)
    Promise.resolve(sw.ready).then(onChange, () => {})
  })
}
