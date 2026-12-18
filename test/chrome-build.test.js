import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

test('build:chrome produces a valid MV3 dist-chrome bundle with zero node: leaks and untouched npm files', () => {
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-chrome.mjs'), '--zip'], { cwd: ROOT, stdio: 'pipe' })
  const outDir = join(ROOT, 'dist-chrome')
  for (const rel of ['manifest.json', 'studio.html', 'sidepanel.html', 'studio.js', 'layout-preview.js', 'background.js', 'icons/icon-128.png']) {
    assert.equal(existsSync(join(outDir, rel)), true, `missing ${rel}`)
  }
  assert.equal(existsSync(join(ROOT, 'dist-chrome.zip')), true)

  const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8'))
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.version, pkg.version)
  assert.ok(manifest.host_permissions.every(h => !h.startsWith('https://*.')))
  assert.ok(!JSON.stringify(manifest).includes('<all_urls>'))
  assert.ok(!pkg.files.includes('dist-chrome') && !pkg.files.includes('chrome'))
  assert.match(manifest.content_security_policy?.extension_pages || '', /script-src 'self' 'wasm-unsafe-eval'/)
  assert.doesNotMatch(manifest.content_security_policy.extension_pages, /'unsafe-(?:eval|inline)'/)

  for (const jsFile of ['studio.js', 'layout-preview.js', 'background.js']) {
    const code = readFileSync(join(outDir, jsFile), 'utf8')
    assert.doesNotMatch(code, /from\s*["']node:/)
    assert.doesNotMatch(code, /require\(["']node:/)
    assert.doesNotMatch(code, /import\.meta\.url/)
    // MV3 CSP: no eval paths and no remote-URL dynamic import (pdf.js inside unpdf is stripped at build time)
    assert.doesNotMatch(code, /\bnew Function\b/, `${jsFile} contains new Function`)
    assert.doesNotMatch(code, /\beval\s*\(/, `${jsFile} contains eval(`)
    assert.doesNotMatch(code, /\bimport\(\s*["'`](?:https?:|\$\{)/, `${jsFile} contains a remote import()`)
  }
  // bundled skills path resolves to /bundled/skills after the import.meta.url define
  assert.match(readFileSync(join(outDir, 'studio.js'), 'utf8'), /file:\/\/\/bundled\/src\/index\.js/)
  for (const htmlFile of ['studio.html', 'sidepanel.html']) {
    const html = readFileSync(join(outDir, htmlFile), 'utf8')
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i)
  }
})

// src/host.js reads /bundled/package.json while the bundle loads; the default VFS must already hold the
// bundled files then. Evaluate studio.js in Node (fake IndexedDB) until it reaches the React render.
test('built studio.js loads every module (host.js included) before rendering', () => {
  const script = `
    await import('fake-indexeddb/auto')
    globalThis.location = new URL('chrome-extension://x/studio.html')
    globalThis.document = { getElementById() { throw new Error('RENDER_REACHED') } }
    try { await import(${JSON.stringify(pathToFileURL(join(ROOT, 'dist-chrome', 'studio.js')).href)}) } catch (err) { console.log(err.message) }`
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' })
  assert.match(out, /RENDER_REACHED/)
})
