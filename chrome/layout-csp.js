// MV3 CSP transform for vendor/layout renderPage() HTML. Pure string function (no DOM).
// Extracts the `const D=...;` payload into a JSON data block, drops the executable inline
// <script>, rewrites static onclick= to data-ws-action, appends an external runtime script.
// Throws when the expected vendor shape is missing so vendor changes fail loudly.

const SCRIPT_OPEN = '<script>\nconst D='
const SCRIPT_CLOSE = '</script>'
const DATA_END = ';\nconst G=document.getElementById(\'gif\')'

const ONCLICK = [
  ['onclick="copyAll(this)"', 'data-ws-action="copy-all"'],
  ['onclick="copyPart(this,\'banner\')"', 'data-ws-action="copy-part" data-ws-arg="banner"'],
  ['onclick="copyPart(this,\'body\')"', 'data-ws-action="copy-part" data-ws-arg="body"'],
  ['onclick="copyMd(this)"', 'data-ws-action="copy-md"'],
  ['onclick="document.getElementById(\'manual\').style.display=\'none\'"', 'data-ws-action="close-manual"'],
]

// on* attributes only: tag text with quoted values blanked, so escaped article text ("onload = x") never matches.
const hasHandlerAttr = html => (html.match(/<[a-z][^>]*>/gi) ?? [])
  .some(tag => /\son[a-z]+\s*=/i.test(tag.replace(/"[^"]*"|'[^']*'/g, '""')))

export function transformLayoutHtmlForChrome(html, { scriptSrc = 'layout-preview.js' } = {}) {
  const start = html.indexOf(SCRIPT_OPEN)
  if (start < 0) throw new Error('layout-csp: inline script with "const D=" not found')
  const dataStart = start + SCRIPT_OPEN.length
  const dataEnd = html.indexOf(DATA_END, dataStart)
  if (dataEnd < 0) throw new Error('layout-csp: end of D payload not found')
  const scriptEnd = html.indexOf(SCRIPT_CLOSE, dataEnd)
  if (scriptEnd < 0) throw new Error('layout-csp: inline script end not found')
  const raw = html.slice(dataStart, dataEnd)
  JSON.parse(raw) // fail loudly if D is no longer plain JSON
  const json = raw.replace(/<!--/g, '\\u003c!--').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029').replace(/<\//g, '<\\/')

  let out = html.slice(0, start) + html.slice(scriptEnd + SCRIPT_CLOSE.length)
  for (const [from, to] of ONCLICK) {
    if (!out.includes(from)) throw new Error(`layout-csp: expected handler not found: ${from}`)
    out = out.split(from).join(to)
  }
  if (/<script\b/i.test(out) || hasHandlerAttr(out)) throw new Error('layout-csp: unexpected inline script or on* handler remains')
  const tags = `<script id="ws-layout-data" type="application/json">${json}</script><script src="${scriptSrc}"></script>`
  const i = out.lastIndexOf('</body>')
  if (i < 0) throw new Error('layout-csp: </body> not found')
  return out.slice(0, i) + tags + out.slice(i)
}
