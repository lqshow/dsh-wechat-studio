#!/usr/bin/env node
// Obsidian 插件打包：obsidian/ + src/ 排版与发布模块 → dist-obsidian/（main.js、manifest.json、styles.css）。
// 桌面版 Obsidian 跑在 Electron 里，Node 内置模块与 obsidian、electron 都由宿主提供，标为 external。
import { builtinModules } from 'node:module'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'dist-obsidian')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
await build({
  entryPoints: [join(ROOT, 'obsidian/main.js')],
  outfile: join(OUT, 'main.js'),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'chrome120',
  external: ['obsidian', 'electron', ...builtinModules, ...builtinModules.map(m => `node:${m}`)],
  logLevel: 'warning',
})
copyFileSync(join(ROOT, 'obsidian/styles.css'), join(OUT, 'styles.css'))
const manifest = JSON.parse(readFileSync(join(ROOT, 'obsidian/manifest.json'), 'utf8'))
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ ...manifest, version: pkg.version }, null, 2) + '\n')
