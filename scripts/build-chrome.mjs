#!/usr/bin/env node
// Chrome MV3 扩展打包：chrome/ + client/ + src/ → dist-chrome/（studio.js、layout-preview.js、background.js、
// manifest.json、两张页面、PNG 图标），--zip 额外产出 dist-chrome.zip。模块重定向只认 scripts/chrome-aliases.mjs。
// 打完跑自检（spec 5.8），任何一项不过就失败退出。
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import pngjs from 'pngjs'
import { CHROME_ALIASES, CHROME_DEFINE, REPO_ROOT as ROOT } from './chrome-aliases.mjs'
import { buildChromeManifest } from '../chrome/manifest.js'
import { createZip } from '../src/zip.js'

const OUT = join(ROOT, 'dist-chrome')
const ZIP = join(ROOT, 'dist-chrome.zip')
const BUDGET = { 'studio.js': 8 * 1024 * 1024, 'background.js': 1024 * 1024, 'layout-preview.js': 128 * 1024 }
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

const walk = dir => readdirSync(dir, { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
const fail = msg => { throw new Error(`build:chrome self-check: ${msg}`) }

// CHROME_ALIASES 对所有被打包代码生效：内置模块按说明符匹配，相对导入按解析后的绝对路径匹配。
const SKIP = Symbol('chrome-alias-skip')
const aliasPlugin = {
  name: 'chrome-aliases',
  setup(b) {
    b.onResolve({ filter: /.*/ }, args => {
      if (args.pluginData === SKIP) return undefined
      let target = CHROME_ALIASES[args.path]
      if (!target && args.path.startsWith('.') && args.resolveDir) {
        const abs = resolve(args.resolveDir, args.path)
        target = CHROME_ALIASES[abs] ?? CHROME_ALIASES[`${abs}.js`]
      }
      if (!target) {
        return args.path.startsWith('node:') ? { errors: [{ text: `no Chrome shim for ${args.path}` }] } : undefined
      }
      if (isAbsolute(target)) return { path: target }
      return b.resolve(target, { resolveDir: ROOT, kind: args.kind, pluginData: SKIP })
    })
  },
}

// virtual:chrome-bundled-files → { '/bundled/skills/<rel>': string | Uint8Array, '/bundled/package.json': string }
function bundledFilesSource() {
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const entry = (key, bytes) => {
    try {
      return `${JSON.stringify(key)}: ${JSON.stringify(utf8.decode(bytes))}`
    } catch {
      return `${JSON.stringify(key)}: b64(${JSON.stringify(Buffer.from(bytes).toString('base64'))})`
    }
  }
  const files = walk(join(ROOT, 'skills')).sort()
    .map(file => entry(`/bundled/skills/${relative(join(ROOT, 'skills'), file).split('\\').join('/')}`, readFileSync(file)))
  files.push(entry('/bundled/package.json', readFileSync(join(ROOT, 'package.json'))))
  return `const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))\nexport default {\n${files.join(',\n')}\n}\n`
}
const bundledFilesPlugin = {
  name: 'chrome-bundled-files',
  setup(b) {
    b.onResolve({ filter: /^virtual:chrome-bundled-files$/ }, () => ({ path: 'bundled-files', namespace: 'chrome-bundled' }))
    b.onLoad({ filter: /.*/, namespace: 'chrome-bundled' }, () => ({ contents: bundledFilesSource(), loader: 'js' }))
  },
}

// pdf.js（unpdf 内）的 eval 路径在构建期剔除，并断言每处替换次数：上游改了代码形状就让构建失败，人工复核。
const PDFJS_NO_EVAL = [
  // FeatureTest.isEvalSupported / isEvalSupported 探针（两处）→ 恒为 false
  ['new Function(""),!0', '!1', 2],
  // PostScript 函数编译成 new Function → 直接走解释器分支
  ['if(e.isEvalSupported&&FeatureTest.isEvalSupported){const e=(new PostScriptCompiler).compile(r,n,a);if(e)return new Function("src","srcOffset","dest","destOffset",e)}', '', 1],
  // 跨域 worker 的 CDN 包装（Blob 脚本里 await import(远程 URL)）→ 抛错，由 pdf.js 的 catch 回退到 fake worker
  ['this._createCDNWrapper=e=>{const t=`await import("${e}");`;return URL.createObjectURL(new Blob([t],{type:"text/javascript"}))}',
    'this._createCDNWrapper=()=>{throw new Error("pdf.js remote worker is disabled in the Chrome extension")}', 1],
]
const pdfjsNoEvalPlugin = {
  name: 'pdfjs-no-eval',
  setup(b) {
    b.onLoad({ filter: /[\\/]unpdf[\\/]dist[\\/]pdfjs\.mjs$/ }, args => {
      let code = readFileSync(args.path, 'utf8')
      for (const [from, to, count] of PDFJS_NO_EVAL) {
        const found = code.split(from).length - 1
        if (found !== count) return { errors: [{ text: `pdfjs no-eval patch expected ${count}x, found ${found}x: ${from.slice(0, 60)}` }] }
        code = code.replaceAll(from, to)
      }
      return { contents: code, loader: 'js' }
    })
  },
}

const common = {
  bundle: true,
  platform: 'browser',
  target: 'chrome120',
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  loader: { '.css': 'text', '.webp': 'dataurl', '.svg': 'dataurl', '.wasm': 'binary' },
  minify: true,
  legalComments: 'none',
  logLevel: 'silent',
  write: false,
}
const engineBundle = {
  ...common,
  format: 'esm',
  inject: [join(ROOT, 'chrome/shims/buffer-global.js')],
  define: {
    ...CHROME_DEFINE,
    'process.env.NODE_ENV': '"production"',
    // src/ 写临时文件和锁时读 process.pid / process.platform（浏览器无 process，会 ReferenceError）；DSH_HOME 在扩展里不存在。
    // 只放这里而不放进 CHROME_DEFINE：Node 测试加载器也用 CHROME_DEFINE，那里 process 是真的。
    'process.pid': '0',
    'process.platform': '"browser"',
    'process.env.DSH_HOME': 'undefined',
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [aliasPlugin, bundledFilesPlugin, pdfjsNoEvalPlugin],
}

async function bundle(options) {
  const result = await build(options)
  if (result.warnings.length) fail(`esbuild warnings:\n${result.warnings.map(w => `${w.location?.file ?? ''}: ${w.text}`).join('\n')}`)
  return result.outputFiles[0].contents
}

// 图标：按 icon.svg 的几何手工光栅化（墨黑渐变圆角底 + 象牙白笔尖 + 朱砂星芒 + 印章笔托），4x4 超采样。
function iconPng(size) {
  const cubic = (p0, p1, p2, p3, n = 16) => Array.from({ length: n }, (_, i) => {
    const t = (i + 1) / n, u = 1 - t
    return [0, 1].map(k => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k])
  })
  const path = (start, segs) => {
    const pts = [start]
    for (const [c1, c2, end] of segs) pts.push(...(c2 ? cubic(pts.at(-1), c1, c2, end) : [c1]))
    return pts
  }
  const inPoly = (pts, x, y) => {
    let inside = false
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j]
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
    return inside
  }
  const inRoundRect = (x, y, rx, ry, w, h, r) => {
    if (x < rx || y < ry || x > rx + w || y > ry + h) return false
    const cx = Math.min(Math.max(x, rx + r), rx + w - r), cy = Math.min(Math.max(y, ry + r), ry + h - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
  }
  const nib = path([128, 36], [
    [[153, 68], [185, 108], [189, 135]], [[191, 149], [179, 165], [165, 177]], [[91, 177]],
    [[77, 165], [65, 149], [67, 135]], [[71, 108], [103, 68], [128, 36]],
  ])
  const star = path([128, 102], [
    [[130.6, 116.5], [137.5, 123.4], [152, 126]], [[137.5, 128.6], [130.6, 135.5], [128, 150]],
    [[125.4, 135.5], [118.5, 128.6], [104, 126]], [[118.5, 123.4], [125.4, 116.5], [128, 102]],
  ])
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
  const [bg0, bg1, ivory, ink, red] = ['#272624', '#111110', '#FAF7F2', '#171716', '#FF5A2C'].map(hex)
  const sample = (x, y) => {
    if (!inRoundRect(x, y, 0, 0, 256, 256, 58)) return null
    // 渐变轴 (20,16)→(236,244)
    const t = Math.min(1, Math.max(0, ((x - 20) * 216 + (y - 16) * 228) / (216 * 216 + 228 * 228)))
    let c = mix(bg0, bg1, t)
    if (!inRoundRect(x, y, 2.5, 2.5, 251, 251, 55.5)) c = mix(c, [255, 255, 255], 0.1)
    if (inPoly(nib, x, y)) c = x >= 123 && x <= 133 && y <= 118 ? ink : ivory
    if (inPoly(star, x, y)) c = red
    if (inRoundRect(x, y, 86, 193, 84, 22, 11)) c = red
    return c
  }
  const SS = 4
  const png = new pngjs.PNG({ width: size, height: size })
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0]
      let hits = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample(((px + (sx + 0.5) / SS) * 256) / size, ((py + (sy + 0.5) / SS) * 256) / size)
          if (c) { hits++; c.forEach((v, i) => { acc[i] += v }) }
        }
      }
      const o = (py * size + px) * 4
      acc.forEach((v, i) => { png.data[o + i] = hits ? Math.round(v / hits) : 0 })
      png.data[o + 3] = Math.round((hits / (SS * SS)) * 255)
    }
  }
  return pngjs.PNG.sync.write(png)
}

// pngjs 经 bare-builtin shims 打进浏览器包后，PNG.sync 读写必须仍可往返。
async function probePngInBundle() {
  const code = await bundle({
    ...engineBundle,
    stdin: {
      contents: `import { PNG } from 'pngjs'
export default () => {
  const data = Buffer.alloc(4 * 3 * 2, 0); data[0] = 255; data[23] = 7
  const out = PNG.sync.read(PNG.sync.write({ width: 3, height: 2, data }))
  return [out.width, out.height, out.data[0], out.data[23]].join(',')
}`,
      resolveDir: ROOT,
    },
  })
  const probe = (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).default
  if (probe() !== '3,2,255,7') fail(`pngjs round-trip inside the bundle returned ${probe()}`)
}

// 打包后的 unpdf（经 chrome/shims/unpdf.js、剔除 eval 的 pdf.js）仍能从 PDF 读出文字。
const TINY_PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 42>>stream
BT /F1 12 Tf 20 50 Td (chrome pdf ok) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF
`
async function probePdfInBundle() {
  const code = await bundle({
    ...engineBundle,
    stdin: {
      contents: `import { extractText, getDocumentProxy } from './dist/unpdf.mjs'
export default async bytes => (await extractText(await getDocumentProxy(bytes, { verbosity: 0 }), { mergePages: true })).text`,
      resolveDir: ROOT,
    },
  })
  const probe = (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).default
  const text = await probe(new TextEncoder().encode(TINY_PDF))
  if (!String(text).includes('chrome pdf ok')) fail(`bundled unpdf extracted ${JSON.stringify(text)}`)
}

function selfCheck(files) {
  const manifest = JSON.parse(files['manifest.json'])
  if (manifest.manifest_version !== 3) fail('manifest_version must be 3')
  if (manifest.version !== pkg.version) fail('manifest version must match package.json')
  if (manifest.background?.service_worker !== 'background.js' || manifest.background?.type !== 'module') fail('background must be a module service worker')
  for (const ref of [manifest.background.service_worker, manifest.side_panel?.default_path, ...Object.values(manifest.icons)]) {
    if (!files[ref]) fail(`manifest references missing file ${ref}`)
  }
  if (JSON.stringify(manifest).includes('<all_urls>')) fail('<all_urls> is not allowed')
  if (manifest.host_permissions.some(h => h.startsWith('https://*.'))) fail('wildcard-subdomain required hosts are not allowed')
  for (const [name, budget] of Object.entries(BUDGET)) {
    const code = Buffer.from(files[name]).toString('utf8')
    if (/(?:from\s*|import\s*\(\s*|require\(\s*)["']node:/.test(code)) fail(`${name} still imports node:*`)
    if (code.includes('import.meta.url')) fail(`${name} still contains import.meta.url`)
    if (/process\.(?:pid|env|platform)\b/.test(code)) fail(`${name} still reads process.pid / process.env / process.platform`)
    if (/\bnew Function\b/.test(code)) fail(`${name} contains new Function`)
    if (/\beval\s*\(/.test(code)) fail(`${name} contains eval(`)
    if (/\bimport\(\s*["'`](?:https?:|\$\{)/.test(code)) fail(`${name} contains a remote/dynamic-URL import()`)
    if (files[name].length > budget) fail(`${name} ${files[name].length} bytes exceeds budget ${budget}`)
  }
  for (const name of ['studio.html', 'sidepanel.html']) {
    if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(files[name])) fail(`${name} has an inline <script>`)
  }
}

const files = {
  'studio.js': await bundle({ ...engineBundle, entryPoints: [join(ROOT, 'chrome/app-entry.jsx')] }),
  'background.js': await bundle({ ...engineBundle, entryPoints: [join(ROOT, 'chrome/background.js')] }),
  'layout-preview.js': await bundle({ ...common, format: 'iife', entryPoints: [join(ROOT, 'chrome/layout-preview.js')] }),
  'studio.html': readFileSync(join(ROOT, 'chrome/studio.html'), 'utf8'),
  'sidepanel.html': readFileSync(join(ROOT, 'chrome/sidepanel.html'), 'utf8'),
  'manifest.json': `${JSON.stringify(buildChromeManifest({
    version: pkg.version,
    gdriveClientId: process.env.WECHAT_STUDIO_GDRIVE_CLIENT_ID || '',
  }), null, 2)}\n`,
}
for (const size of [16, 32, 48, 128]) files[`icons/icon-${size}.png`] = iconPng(size)
selfCheck(files)
await probePngInBundle()
await probePdfInBundle()

rmSync(OUT, { recursive: true, force: true })
rmSync(ZIP, { force: true })
for (const [name, data] of Object.entries(files)) {
  mkdirSync(dirname(join(OUT, name)), { recursive: true })
  writeFileSync(join(OUT, name), data)
}
for (const name of Object.keys(BUDGET)) console.log(`dist-chrome/${name} ${(files[name].length / 1024).toFixed(1)} KB`)

if (process.argv.includes('--zip')) {
  const encoder = new TextEncoder()
  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b))
    .map(([name, data]) => ({ name, data: typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data) }))
  const zip = createZip(entries, { mtime: new Date(2020, 0, 1) })
  writeFileSync(ZIP, zip)
  console.log(`dist-chrome.zip ${(zip.length / 1024).toFixed(1)} KB`)
}
