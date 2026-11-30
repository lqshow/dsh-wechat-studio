#!/usr/bin/env node
// 将 antigravity/app-entry.jsx + React + @modelcontextprotocol/ext-apps + client/ 打包为单文件
// antigravity/studio-app.html（供 MCP App ui://wechat-studio/studio.html 直接返回）。
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'antigravity', 'studio-app.html')
const MAX_BYTES = 10 * 1024 * 1024
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

const result = await build({
  entryPoints: [join(ROOT, 'antigravity', 'app-entry.jsx')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome120',
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  loader: { '.css': 'text', '.webp': 'dataurl' },
  define: {
    'process.env.NODE_ENV': '"production"',
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  minify: true,
  legalComments: 'none',
  write: false,
})

// 防止内联脚本中出现 `</script>` 提前闭合标签
const js = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>')

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>公众号成稿台</title>
  <style>
    html, body, #root { width: 100%; height: 100%; margin: 0; padding: 0; overflow: hidden; }
    body[data-ds-dark-theme] .ws-root.ws-antigravity {
      --dsw-alias-label-primary: var(--color-text-primary, #f3f2ef);
      --dsw-alias-label-secondary: var(--color-text-secondary, #a8a6a0);
      --dsw-alias-label-primary-inverted: #161615;
      --dsw-alias-button-primary-fill: #f3f2ef;
      --dsw-alias-border-l2: var(--color-border-primary, #2e2e2b);
      --dsw-alias-interactive-bg-hover: var(--color-background-tertiary, #282825);
      --dsw-alias-bg-base: var(--color-background-primary, #171716);
      --dsw-alias-bg-layer-1: var(--color-background-secondary, #1f1f1d);
      --dsw-alias-bg-layer-2: var(--color-background-tertiary, #262623);
      --dsw-alias-link: #7aa2f7;
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <script>${js}</script>
</body>
</html>
`

const bytes = Buffer.byteLength(html, 'utf8')
if (bytes > MAX_BYTES) {
  throw new Error(`antigravity/studio-app.html exceeds 10 MiB MCP App limit (${(bytes / 1024 / 1024).toFixed(2)} MiB)`)
}
writeFileSync(OUT, html, 'utf8')
console.log(`antigravity/studio-app.html ${(bytes / 1024).toFixed(1)} KB`)
