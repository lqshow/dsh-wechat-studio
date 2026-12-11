// 预览 iframe 用的两处字符串改写（纯函数）。
const BODY = '</style></head><body>'

/** 开启引擎自带的嵌入模式：隐藏页面工具栏、设置面板和复制按钮（vendor/layout/layout.js 的 body.studio-embedded）。 */
export function embedPreviewHtml(html) {
  if (!html.includes(BODY)) throw new Error('排版页面结构变了：找不到开启 studio-embedded 的位置')
  return html.replace(BODY, '</style></head><body class="studio-embedded">')
}

/** 本机图占位地址 → Obsidian 资源地址（括号转义，引擎图片正则不收括号）；找不到的图保持占位。 */
export function previewMarkdown(markdown, images, resourceUrl) {
  let out = markdown
  for (const image of images) {
    if (image.kind !== 'local') continue
    const url = resourceUrl(image).replace(/\(/g, '%28').replace(/\)/g, '%29')
    out = out.split(`](${image.url})`).join(`](${url})`)
  }
  return out
}

/** 每次刷新预览 iframe 都会重载：恢复上次的滚动位置，并把滚动回报给面板（滚动区是 .canvas）。 */
export function withScrollMemory(html, scrollTop) {
  const y = Number.isFinite(scrollTop) ? Math.max(0, Math.floor(scrollTop)) : 0
  const script = `<script>(()=>{const c=document.querySelector('.canvas');if(!c)return;const go=()=>{c.scrollTop=${y};};go();addEventListener('load',go);`
    + `c.addEventListener('scroll',()=>parent.postMessage({wsPreviewScroll:c.scrollTop},'*'),{passive:true})})()</script>`
  const at = html.lastIndexOf('</body>')
  return at < 0 ? html + script : html.slice(0, at) + script + html.slice(at)
}

/** 把预览 DOM 里的本机图占位地址换成 data URL（单份内联，不随 renderLayout 的 15 套样式重复，
 *  也绕开 sandbox="allow-scripts" iframe 对 app:// 资源协议的跨源拦截）。 */
export function withLocalImages(html, localUrls) {
  const entries = Object.entries(localUrls ?? {})
  if (!entries.length) return html
  const json = JSON.stringify(Object.fromEntries(entries)).replace(/</g, '\\u003c')
  const script = `<script>(()=>{const m=${json};for(const img of document.querySelectorAll('img')){const raw=img.getAttribute('src');if(raw&&m[raw]){img.setAttribute('data-ws-local','1');img.src=m[raw]}}})()</script>`
  const at = html.lastIndexOf('</body>')
  return at < 0 ? html + script : html.slice(0, at) + script + html.slice(at)
}

/** 预览里的本机图加虚线框，提示粘进公众号后需要补传。 */
export function markLocalImages(html) {
  const css = '<style>img[data-ws-local="1"],img[src^="app:"]{outline:3px dashed #E8A33D;outline-offset:-3px}</style>'
  return html.replace('</head>', `${css}</head>`)
}
