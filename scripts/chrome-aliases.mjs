// Module redirects that run src/ unchanged inside the Chrome extension. Shared by the esbuild Chrome
// build and the Node test loader (test/helpers/chrome-node-loader.mjs). Keys are either the builtin
// specifier src/ writes or the absolute path a relative src/ import resolves to; values are absolute
// paths or bare package specifiers.
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
const at = rel => join(REPO_ROOT, rel)
const shim = name => at(`chrome/shims/${name}.js`)

export const CHROME_ALIASES = {
  'node:child_process': shim('child-process'),
  'node:crypto': shim('crypto'),
  'node:fs': shim('fs'),
  'node:fs/promises': shim('fs-promises'),
  'node:net': shim('net'),
  'node:os': shim('os'),
  'node:path': shim('path'),
  'node:timers/promises': shim('timers-promises'),
  'node:url': shim('url'),
  'node:zlib': shim('zlib'),
  // Bare builtins required by pngjs (node_modules): PNG.sync.* only.
  util: shim('util'),
  stream: at('chrome/shims/stream.cjs'),
  zlib: shim('zlib'),
  [at('node_modules/pngjs/lib/sync-inflate.js')]: at('chrome/shims/pngjs-sync-inflate.cjs'),
  [at('src/job-lease.js')]: shim('job-lease'),
  [at('src/chatgpt-sub.js')]: shim('chatgpt-sub'),
  [at('src/cloud-gdrive-oauth.js')]: shim('cloud-gdrive-oauth'),
  [at('src/version.js')]: shim('version'),
  [at('dist/unpdf.mjs')]: shim('unpdf'),
  [at('dist/image-crop.mjs')]: at('src/image-crop.js'),
  [at('dist/image-ops.mjs')]: at('src/image-ops.js'),
  [at('dist/webp-ops.mjs')]: at('src/webp-ops.js'),
  [at('dist/docx-text.mjs')]: shim('docx-text'),
}

// esbuild `define` for src/: bundled skills resolve to /bundled/skills, package.json to /bundled/package.json.
export const CHROME_DEFINE = { 'import.meta.url': '"file:///bundled/src/index.js"' }
