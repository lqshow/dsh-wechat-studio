#!/usr/bin/env node
// Obsidian 插件打包：obsidian/ + src/ 排版与发布模块 → dist-obsidian/（main.js、manifest.json、styles.css）。
// 桌面版 Obsidian 跑在 Electron 里，Node 内置模块与 obsidian、electron 都由宿主提供，标为 external。
import { builtinModules } from 'node:module'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'dist-obsidian')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const DIST_IMAGE_OPS = join(ROOT, 'dist/image-ops.mjs')
const DIST_WEBP_OPS = join(ROOT, 'dist/webp-ops.mjs')

// src/wechat.js 为裸 Node 宿主动态引入预打包的 dist/*-ops.mjs（含 createRequire(import.meta.url)）；
// CJS 打包进 Obsidian 时直接回指源码，避免 empty-import-meta 导致图片处理崩溃。
const imageOpsSourcePlugin = {
  name: 'obsidian-image-ops-source',
  setup(b) {
    b.onResolve({ filter: /(?:image|webp)-ops\.mjs$/ }, args => {
      if (!args.resolveDir) return undefined
      const target = resolve(args.resolveDir, args.path)
      if (target === DIST_IMAGE_OPS) return { path: join(ROOT, 'src/image-ops.js') }
      if (target === DIST_WEBP_OPS) {
        return { path: join(ROOT, 'src/webp-ops.js'), namespace: 'file' }
      }
      return undefined
    })
  },
}

// 只覆盖三个构建产物，绝不清空整个 dist-obsidian/：若用户把 dist-obsidian/ 软链接到 vault 插件目录，
// Obsidian 会在里面写入 data.json，清空目录会导致每次重新打包都丢失用户配置。
mkdirSync(OUT, { recursive: true })
await build({
  entryPoints: [join(ROOT, 'obsidian/main.js')],
  outfile: join(OUT, 'main.js'),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'chrome120',
  external: ['obsidian', 'electron', ...builtinModules, ...builtinModules.map(m => `node:${m}`)],
  plugins: [imageOpsSourcePlugin],
  loader: { '.wasm': 'binary' },
  logLevel: 'warning',
})
copyFileSync(join(ROOT, 'obsidian/styles.css'), join(OUT, 'styles.css'))
const manifest = JSON.parse(readFileSync(join(ROOT, 'obsidian/manifest.json'), 'utf8'))
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ ...manifest, version: pkg.version }, null, 2) + '\n')
