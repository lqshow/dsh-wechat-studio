# 公众号成稿台 Chrome 独立扩展（v1.0）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a zero-dependency, standalone Manifest V3 Chrome extension (compatible with Edge Add-ons) delivering all 6 Studio modules, DSH-consistent multi-provider + 4-slot AI model routing, onboarding sample article, and `.zip` workspace backup/restore without affecting DSH, Antigravity, CLI, or npm packaging.

**Architecture:** Reuse ~95% of `client/` and `src/` by introducing an isolated `chrome/` adapter and `scripts/build-chrome.mjs` esbuild pipeline outputting to `dist-chrome/` (excluded from npm `files`). At build time, `node:*` imports and Node prebundles (`../dist/*.mjs`) are aliased to browser shims backed by an IndexedDB Virtual File System (`chrome/vfs.js`) plus statically bundled `skills/**`. All JSON, upload, and long-running AI/image routes execute in-memory inside the extension page (`studio.html` / `sidepanel.html`) via `setApiTransport` to avoid MV3 Service Worker 30s termination, while `background.js` intercepts only the 9 read-only binary media GET routes directly from the same IndexedDB VFS.

**Tech Stack:** React 18, esbuild, Chrome Manifest V3 (`storage`, `unlimitedStorage`, `sidePanel`, `contextMenus`), IndexedDB, Web Locks (`navigator.locks`), `BroadcastChannel`, `DecompressionStream('deflate-raw')`, `client/zip.js`, `fflate` & `buffer` (devDependencies only, bundled), `fake-indexeddb` (devDependency, tests only), `localStorage` (cross-window sync job leases), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-09-chrome-extension-design.md`

## Global Constraints

- Browser floor: Chromium >= 120 (`target: 'chrome120'`).
- Zero runtime npm `dependencies` in `package.json` (`fflate`, `buffer`, `fake-indexeddb` may only be added to `devDependencies`).
- `dist-chrome/` and `dist-chrome.zip` MUST be gitignored and MUST NOT appear in `package.json` `files`.
- Strict MV3 CSP: zero `eval`, `new Function`, remote scripts, executable inline `<script>`, or `on*=` attributes in extension pages or `layout` preview `srcDoc`.
- Minimal permissions: `permissions` strictly `["storage", "unlimitedStorage", "sidePanel", "contextMenus"]`; zero `<all_urls>` and zero wildcard-subdomain hosts (`https://*.x/*`) in `host_permissions` (image-result CDNs are requested via optional permissions when the image provider is enabled); `optional_host_permissions` strictly `["https://*/*", "http://localhost/*", "http://127.0.0.1/*"]`.
- Zero regressions on existing hosts: `npm test`, `npm run build`, `npm run build:antigravity`, `npm run check:package`, `npm run smoke:package` must all pass unchanged; `vendor/layout/layout.js` remains untouched; `client/` Chrome-specific behavior is strictly gated on `getHostKind() === 'chrome'`.
- Secret hygiene: API keys never returned in plaintext to UI snapshots (only `hasApiKey` + last-4 mask); never exported in default `.zip` backups unless explicitly opted in.

## Review Focus

1. **Cross-window concurrent writes (`studio.html` + `sidepanel.html` open simultaneously):** VFS write lock via `navigator.locks` serializes mutations and `BroadcastChannel` invalidates stale `Store`/`JsonStore` caches so neither window silently overwrites the other's edits. (Tested in Task 1 & Task 3)
2. **Malicious or corrupt `.zip` backup import (`../` traversal, zip bomb >100 MiB, missing manifest, truncated deflate stream):** Validation aborts completely before mutating `/workspace` or `chrome.storage.local`, preserving existing user data and surfacing a clear Chinese error. (Tested in Task 2 & Task 5)
3. **Post-async unknown image CDN origin (custom compat image API returning third-party URL after 20s, or WeChat draft push cross-origin redirect):** Returns structured `HOST_PERMISSION_REQUIRED` with `origin` so the UI offers a fresh click-gesture「授权访问该域名并重试」action rather than failing with opaque `TypeError: Failed to fetch`. (Tested in Task 3 & Task 7)
4. **Service Worker not yet controlling on fresh install first paint:** `chrome/app-entry.jsx` waits for `navigator.serviceWorker.ready` / controller claim (with bounded timeout fallback) before rendering `<Studio />`, preventing broken cover/library/prep images on first load. (Tested in Task 6 & Task 7)
5. **Provider `baseUrl` origin change without re-entering API key & one-time onboarding sample article:** Changing a provider's `baseUrl` to a new origin without a new key clears the saved key instead of leaking it; empty workspace seeds the sample article once (even when tab + sidepanel open simultaneously, via `navigator.locks`) and never re-seeds after user deletion. (Tested in Task 3)
6. **Cross-window job exclusion:** `src/job-lease.js` is a cross-process mutex called synchronously by `src/host.js`, `src/pipeline.js`, `src/library-jobs.js`. The Chrome shim MUST be backed by shared `localStorage` (not a per-page `Map`), so a cover/pipeline/library job running in the tab makes the sidepanel report「另一个窗口」busy instead of running it twice. (Tested in Task 3)
7. **Browser `redirect: 'manual'` is opaque:** `src/wechat.js` `fetchRemoteImage` follows redirects manually; in browsers that yields `status: 0` with no `location`. `chrome/fetch-adapter.js` converts `manual` to `follow` and re-validates `res.url` as public. (Tested in Task 3)
8. **`import.meta.url` in a single bundle:** `src/ai.js` / `src/insights.js` / `src/writing-style.js` derive bundled skills via `import.meta.url`; build defines it as `file:///bundled/src/index.js` so the result is exactly `/bundled/skills`. (Tested in Task 1 & Task 8)

---

## File Structure

- **VFS & Build-Time Node Shims (`chrome/vfs.js`, `chrome/shims/*`):**
  - `chrome/vfs.js` — IndexedDB-backed virtual filesystem (`/workspace`, read-only `/bundled/skills`, in-memory `/tmp`) with pluggable `indexedDB` / `locks` / `BroadcastChannel` injection for Node tests.
  - `chrome/shims/buffer-global.js` — esbuild inject exposing browser `Buffer`.
  - `chrome/shims/fs-promises.js`, `chrome/shims/fs.js` — Node `fs/promises` & minimal `fs` API mapped to `chrome/vfs.js`.
  - `chrome/shims/path.js`, `chrome/shims/crypto.js`, `chrome/shims/zlib.js`, `chrome/shims/net.js`, `chrome/shims/url.js`, `chrome/shims/os.js`, `chrome/shims/timers-promises.js`, `chrome/shims/child-process.js` — pure browser shims.
  - `chrome/shims/docx-text.js` — Word `.docx` text & hyperlink extractor using `chrome/zip-reader.js` + `saxes`.
  - `chrome/shims/job-lease.js` — `localStorage`-backed cross-window synchronous job lease with identical exports to `src/job-lease.js`.
  - `chrome/shims/chatgpt-sub.js`, `chrome/shims/version.js` — Chrome-only module replacements.
  - `chrome/zip-reader.js` — pure browser ZIP reader (STORE + DEFLATE via `DecompressionStream('deflate-raw')`) with traversal & size guards; shared by `.docx` import and `.zip` workspace restore.
- **Chrome Backend Engine, Providers, Permissions, Backup & Layout CSP (`chrome/*`):**
  - `chrome/permissions.js` — `optional_host_permissions` helper (`ensureOriginPermission`, `HOST_PERMISSION_REQUIRED` error detector/wrapper).
  - `chrome/fetch-adapter.js` — `createChromeFetch(nativeFetch, permsApi)` installed as `globalThis.fetch` in extension pages: `redirect: 'manual'` → `follow` + final-URL public check, plus permission-aware errors.
  - `chrome/providers.js` — Multi-provider BYOK store in `chrome.storage.local` (`ws_llm_providers_v1`), built-in presets, origin-change key clearing, `/models` discovery, connection test.
  - `chrome/llm-adapter.js` — `createChromeCtx` implementing `ctx.get('llm')` (`listProviders`, `listModels`, `prepareCall`) + `agentDefaultModel` + `connection.admit`.
  - `chrome/engine.js` — In-memory `req/res` bridge to `src/host.js`'s `createHandler`, binary upload support, onboarding sample article seeder.
  - `chrome/layout-csp.js`, `chrome/layout-preview.js` — MV3-CSP-compliant HTML transform for `GET layout` and externalized iframe runtime.
  - `chrome/backup.js` — `.zip` workspace export (via `client/zip.js`) and validated atomic import (via `chrome/zip-reader.js`) with secret-preservation rules.
  - `chrome/media-proxy.js`, `chrome/background.js`, `chrome/manifest.js` — 9 read-only binary media GET routes, MV3 Service Worker lifecycle, and Manifest V3 generator.
  - `chrome/app-entry.jsx`, `chrome/studio.html`, `chrome/sidepanel.html` — Extension page bootstrap and shells.
- **Minimal Host-Gated Frontend Additions (`client/*`):**
  - `client/runtime.js` — Allow `'chrome'` in `setHostKind`.
  - `client/chrome-model-dialog-model.js`, `client/chrome-model-dialog.jsx` — Chrome two-tab Model Dialog (「分场景模型」+「服务商与密钥」).
  - `client/app.jsx`, `client/settings-dialog.jsx`, `client/skills-page.jsx`, `client/paper-model.js`, `client/styles.css` — Minimal `getHostKind() === 'chrome'` gated hooks.
- **Build & Packaging (`scripts/build-chrome.mjs`, `package.json`, `.gitignore`):**
  - `scripts/build-chrome.mjs` — esbuild pipeline producing `dist-chrome/` (+ `--zip` → `dist-chrome.zip`) + PNG icon generation + bundle integrity checks.

---

### Task 1: Browser IndexedDB VFS & Core Node Shims

**Files:**
- Modify: `package.json` (add `fflate`, `buffer`, `fake-indexeddb` to `devDependencies` only)
- Create: `chrome/vfs.js`
- Create: `chrome/shims/buffer-global.js`
- Create: `chrome/shims/fs-promises.js`
- Create: `chrome/shims/fs.js`
- Create: `chrome/shims/path.js`
- Create: `chrome/shims/crypto.js`
- Create: `chrome/shims/zlib.js`
- Create: `chrome/shims/net.js`
- Create: `chrome/shims/url.js`
- Create: `chrome/shims/os.js`
- Create: `chrome/shims/timers-promises.js`
- Create: `chrome/shims/child-process.js`
- Test: `test/chrome-vfs.test.js`

**Interfaces:**
- Consumes: `fflate` (`zlibSync`, `unzlibSync`), `buffer` (`Buffer`), `fake-indexeddb` (tests only).
- Produces:
  - `chrome/vfs.js`: `createVfs({ backend?, bundledFiles?, locks?, channel?, rootDir? })` → VFS instance (`init`, `readFile`, `writeFile`, `mkdir`, `readdir`, `stat`, `lstat`, `realpath`, `access`, `rename`, `unlink`, `rm`, `copyFile`, `open`, `mkdtemp`, `listFiles(prefix)`, `withLock(key, fn)`, `notifyChange(detail)`, `subscribeChanges(fn)`, `resetWorkspace()`), plus singleton `getDefaultVfs()` / `setDefaultVfs(vfs)`, `createIdbBackend(indexedDB = globalThis.indexedDB)` (the production backend) and `createMemoryIdbBackend()` (in-memory backend for fast Node tests).
  - `chrome/shims/fs.js`: `constants`, plus `mkdirSync` / `readFileSync` / `writeFileSync` stubs throwing `ENOSYS` (every name `src/` statically imports from `node:fs`, excluding the fully replaced `src/job-lease.js`).
  - `chrome/shims/fs-promises.js`: Node-compatible async exports delegating to `getDefaultVfs()`.
  - `chrome/shims/crypto.js`: `randomUUID()`, `randomBytes(n)`, `createHash('sha1'|'sha256')`.
  - `chrome/shims/zlib.js`: `deflateSync(buf)`, `inflateSync(buf)`.
  - `chrome/shims/net.js`: `isIP(str)` returning `0 | 4 | 6`.
  - `chrome/shims/path.js`: POSIX `join`, `resolve`, `dirname`, `basename`, `extname`, `sep`.

- [ ] **Step 1: Add `fflate`, `buffer`, `fake-indexeddb` to `devDependencies`**

Run: `npm install --save-dev fflate buffer fake-indexeddb`
Verify `package.json` has zero `dependencies` field and all three appear only in `devDependencies`.

- [ ] **Step 2: Write the failing test in `test/chrome-vfs.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { IDBFactory } from 'fake-indexeddb'
import { createIdbBackend, createMemoryIdbBackend, createVfs } from '../chrome/vfs.js'
import * as fsShim from '../chrome/shims/fs.js'
import { createHash, randomBytes, randomUUID } from '../chrome/shims/crypto.js'
import { deflateSync, inflateSync } from '../chrome/shims/zlib.js'
import { isIP } from '../chrome/shims/net.js'
import * as posixPath from '../chrome/shims/path.js'

const BACKENDS = {
  memory: () => createMemoryIdbBackend(),
  indexeddb: () => createIdbBackend(new IDBFactory()), // exercises the real production IndexedDB code path
}

for (const [backendName, makeBackend] of Object.entries(BACKENDS)) test(`chrome VFS [${backendName}]: CRUD, atomic rename, fileSig changes, bundled readonly mount, and error codes`, async () => {
  const vfs = createVfs({
    backend: makeBackend(),
    bundledFiles: { '/bundled/skills/writer.md': '# writer' },
  })
  await vfs.init()

  await assert.rejects(() => vfs.readFile('/workspace/missing.json', 'utf8'), err => err.code === 'ENOENT')
  assert.equal(await vfs.readFile('/bundled/skills/writer.md', 'utf8'), '# writer')
  await assert.rejects(() => vfs.writeFile('/bundled/skills/writer.md', 'x'), err => err.code === 'EACCES')

  await vfs.mkdir('/workspace/articles/a1', { recursive: true })
  await vfs.writeFile('/workspace/articles/a1/article.json.tmp', '{"v":1}')
  const s1 = await vfs.stat('/workspace/articles/a1/article.json.tmp')
  await vfs.rename('/workspace/articles/a1/article.json.tmp', '/workspace/articles/a1/article.json')
  assert.equal(await vfs.readFile('/workspace/articles/a1/article.json', 'utf8'), '{"v":1}')
  await vfs.writeFile('/workspace/articles/a1/article.json', '{"v":2}')
  const s2 = await vfs.stat('/workspace/articles/a1/article.json')
  assert.notEqual(`${s1.ino}:${s1.mtimeMs}:${s1.size}`, `${s2.ino}:${s2.mtimeMs}:${s2.size}`)

  const entries = await vfs.readdir('/workspace/articles', { withFileTypes: true })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].name, 'a1')
  assert.equal(entries[0].isDirectory(), true)

  await vfs.rm('/workspace/articles/a1', { recursive: true, force: true })
  await assert.rejects(() => vfs.stat('/workspace/articles/a1'), err => err.code === 'ENOENT')
})

test('chrome VFS: navigator.locks serialization and BroadcastChannel invalidation across two instances', async () => {
  const sharedBackend = createMemoryIdbBackend()
  const listeners = new Set()
  const makeChannel = () => ({
    postMessage: msg => listeners.forEach(fn => fn({ data: msg })),
    addEventListener: (_e, fn) => listeners.add(fn),
    removeEventListener: (_e, fn) => listeners.delete(fn),
  })
  const order = []
  let chain = Promise.resolve()
  const locks = {
    request: (_name, fn) => {
      const next = chain.then(() => fn())
      chain = next.catch(() => {})
      return next
    },
  }
  const vfsA = createVfs({ backend: sharedBackend, locks, channel: makeChannel() })
  const vfsB = createVfs({ backend: sharedBackend, locks, channel: makeChannel() })
  await Promise.all([vfsA.init(), vfsB.init()])

  let notified = 0
  vfsB.subscribeChanges(() => { notified += 1 })
  await Promise.all([
    vfsA.withLock('index', async () => {
      order.push('a-start')
      await new Promise(r => setTimeout(r, 15))
      await vfsA.writeFile('/workspace/index.json', '{"from":"A"}')
      vfsA.notifyChange({ path: '/workspace/index.json' })
      order.push('a-end')
    }),
    vfsB.withLock('index', async () => {
      order.push('b-start')
      const cur = await vfsB.readFile('/workspace/index.json', 'utf8')
      order.push(`b-saw:${cur}`)
    }),
  ])
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-saw:{"from":"A"}'])
  assert.ok(notified >= 1)
})

test('chrome shims: crypto hashes, zlib sync roundtrip, net.isIP, and POSIX path', () => {
  assert.match(randomUUID(), /^[0-9a-f-]{36}$/i)
  assert.equal(randomBytes(16).length, 16)
  assert.equal(createHash('sha1').update('hello').digest('hex'), 'aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d')
  assert.equal(createHash('sha256').update('hello').digest('hex'), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
  const compressed = deflateSync(Buffer.from('wechat-studio-png-check'))
  assert.equal(inflateSync(compressed).toString('utf8'), 'wechat-studio-png-check')
  const png = new PNG({ width: 2, height: 2 })
  png.data.fill(255)
  assert.equal(PNG.sync.read(PNG.sync.write(png)).width, 2)
  assert.equal(isIP('127.0.0.1'), 4)
  assert.equal(isIP('::1'), 6)
  assert.equal(isIP('api.weixin.qq.com'), 0)
  assert.equal(posixPath.join('/workspace', 'a', '../b/c.json'), '/workspace/b/c.json')
})

test('chrome fs shim: exports every name src/ statically imports from node:fs', async () => {
  const { readdir, readFile } = await import('node:fs/promises')
  const names = new Set()
  for (const file of await readdir(new URL('../src/', import.meta.url))) {
    if (!file.endsWith('.js') || ['job-lease.js', 'cli.js', 'xhs-cli-export.js'].includes(file)) continue
    const code = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8')
    for (const m of code.matchAll(/import\s*\{([^}]+)\}\s*from\s*'node:fs'/g)) {
      for (const n of m[1].split(',')) names.add(n.trim().split(/\s+as\s+/)[0])
    }
  }
  for (const n of names) assert.ok(n in fsShim, `chrome/shims/fs.js missing export ${n}`)
  assert.throws(() => fsShim.readFileSync('/x'), err => err.code === 'ENOSYS')
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test test/chrome-vfs.test.js`
Expected: FAIL with module not found (`chrome/vfs.js`).

- [ ] **Step 4: Implement `chrome/vfs.js` and `chrome/shims/*`**

- `chrome/vfs.js`: `createIdbBackend(indexedDB)` opens IndexedDB database `wechat-studio-vfs` v1 with object store `entries` (`keyPath: 'path'`), storing `{ path, kind: 'dir'|'file', data?: Uint8Array, size, mtimeMs, ino }`. Auto-normalizes paths with POSIX rules, mounts `bundledFiles` read-only (`EACCES` on write/unlink/rename), mounts `/tmp` in-memory, increments `ino` monotonically on every write, implements `open(path, 'wx')` compatible with `src/store.js` and `src/fs-json.js` (using `withLock` backed by `navigator.locks` when available), and broadcasts changes over `BroadcastChannel('wechat-studio-sync')`.
- `chrome/shims/crypto.js`: pure-JS synchronous SHA-1 & SHA-256 returning Node-compatible `{ update(data, enc?), digest(enc?) }` plus `randomUUID` / `randomBytes` via `globalThis.crypto`.
- `chrome/shims/zlib.js`: `deflateSync` / `inflateSync` wrapping `fflate.zlibSync` / `fflate.unzlibSync` and returning `Buffer`.
- `chrome/shims/net.js`: IPv4 + IPv6 validator returning `0 | 4 | 6`.
- `chrome/shims/url.js`: `fileURLToPath` accepting only `file://` URLs and returning the decoded pathname (the build defines `import.meta.url` as `file:///bundled/src/index.js`, see Task 8).
- `chrome/shims/fs.js`: `constants` plus `ENOSYS`-throwing `mkdirSync` / `readFileSync` / `writeFileSync`.
- `chrome/shims/os.js`: `homedir: () => '/home'`, `tmpdir: () => '/tmp'`.
- `chrome/shims/child-process.js`: `execFile` invokes callback with `Object.assign(new Error('ENOENT'), { code: 'ENOENT' })`.
- `chrome/shims/fs-promises.js`, `fs.js`, `path.js`, `timers-promises.js`, `buffer-global.js`: thin delegation wrappers.

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test test/chrome-vfs.test.js`
Expected: PASS (5 tests: VFS CRUD × 2 backends, locks/channel, shims, fs-shim exports; 0 failures).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json chrome/vfs.js chrome/shims/ test/chrome-vfs.test.js
git commit -m "feat(chrome): add IndexedDB VFS and browser Node shims"
```

---

### Task 2: Shared Browser ZIP Reader & `.docx` Browser Shim

**Files:**
- Create: `chrome/zip-reader.js`
- Create: `chrome/shims/docx-text.js`
- Test: `test/chrome-zip-docx.test.js`

**Interfaces:**
- Consumes: `saxes` (`SaxesParser`), `DecompressionStream('deflate-raw')` (standard in Node 20+ and Chrome 120+).
- Produces:
  - `chrome/zip-reader.js`: `readZipEntries(bytes, { maxEntries = 5000, maxFileBytes = 50 * 1024 * 1024, maxTotalBytes = 100 * 1024 * 1024 } = {})` → `Promise<Map<string, Uint8Array>>` (rejects `../` or absolute paths, unsupported encryption, compression methods other than STORE=0 / DEFLATE=8, oversized files/totals, or truncated streams with structured `Error` status `400`).
  - `chrome/shims/docx-text.js`: `docxToText(buffer)` → `Promise<string>` matching `src/docx-text.js` output contract (paragraphs, tabs, line breaks, and external `http(s)://` hyperlinks in `[text](url)` form).

- [ ] **Step 1: Write the failing test in `test/chrome-zip-docx.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { createZip } from '../client/zip.js'
import { readZipEntries } from '../chrome/zip-reader.js'
import { docxToText } from '../chrome/shims/docx-text.js'

test('readZipEntries: roundtrips STORE zip from client/zip.js and DEFLATE zip entries', async () => {
  const zip = createZip([
    { name: 'hello.txt', data: '你好世界' },
    { name: 'dir/bin.dat', data: new Uint8Array([1, 2, 3, 4]) },
  ])
  const entries = await readZipEntries(zip)
  assert.equal(new TextDecoder().decode(entries.get('hello.txt')), '你好世界')
  assert.deepEqual([...entries.get('dir/bin.dat')], [1, 2, 3, 4])
})

test('readZipEntries: rejects path traversal, zip bombs, and truncated archives', async () => {
  const traversal = createZip([{ name: '../escape.txt', data: 'bad' }])
  await assert.rejects(() => readZipEntries(traversal), /路径|不安全|非法/)

  const oversized = createZip([{ name: 'big.bin', data: new Uint8Array(2048) }])
  await assert.rejects(() => readZipEntries(oversized, { maxTotalBytes: 1024 }), /上限|超过/)

  await assert.rejects(() => readZipEntries(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), /损坏|无效/)
})

test('chrome docxToText: extracts paragraphs and external hyperlinks from Word XML', async () => {
  const docXml = `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <w:body>
        <w:p><w:r><w:t>第一段</w:t></w:r></w:p>
        <w:p><w:hyperlink r:id="rId1"><w:r><w:t>参考链接</w:t></w:r></w:hyperlink></w:p>
      </w:body>
    </w:document>`
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/a" TargetMode="External"/>
    </Relationships>`
  const docx = createZip([
    { name: 'word/document.xml', data: docXml },
    { name: 'word/_rels/document.xml.rels', data: relsXml },
  ])
  const text = await docxToText(Buffer.from(docx))
  assert.match(text, /第一段/)
  assert.match(text, /参考链接.*https:\/\/example\.com\/a/)
  assert.ok(deflateRawSync(Buffer.from('ok')).length > 0)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chrome-zip-docx.test.js`
Expected: FAIL (`chrome/zip-reader.js` not found).

- [ ] **Step 3: Implement `chrome/zip-reader.js` and `chrome/shims/docx-text.js`**

- `chrome/zip-reader.js`: parse EOCD (`0x06054b50`), iterate Central Directory (`0x02014b50`), locate Local File Header (`0x04034b50`), normalize and reject absolute/backslash/`..` paths, enforce `maxEntries` / `maxFileBytes` / `maxTotalBytes` both before and while streaming decompression via `DecompressionStream('deflate-raw')` (method 8) or direct slice (method 0).
- `chrome/shims/docx-text.js`: read `word/document.xml` and optional `word/_rels/document.xml.rels` via `readZipEntries(buffer, { maxFileBytes: 4 * 1024 * 1024, maxTotalBytes: 20 * 1024 * 1024 })` and mirror `src/docx-text.js`'s exact `SaxesParser` XML extraction logic.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/chrome-zip-docx.test.js`
Expected: PASS (3/3 pass).

- [ ] **Step 5: Commit**

```bash
git add chrome/zip-reader.js chrome/shims/docx-text.js test/chrome-zip-docx.test.js
git commit -m "feat(chrome): add browser ZIP reader and docx-text shim"
```

---

### Task 3: Chrome Runtime Stubs, Multi-Provider BYOK, Permission Helper & In-Page Engine

**Files:**
- Create: `chrome/shims/job-lease.js`
- Create: `chrome/shims/chatgpt-sub.js`
- Create: `chrome/shims/version.js`
- Create: `chrome/permissions.js`
- Create: `chrome/fetch-adapter.js`
- Create: `chrome/providers.js`
- Create: `chrome/llm-adapter.js`
- Create: `chrome/engine.js`
- Test: `test/chrome-providers-engine.test.js`

**Interfaces:**
- Consumes: `chrome/vfs.js`, `src/cli-llm.js` (`createStandaloneCtx`), `src/host.js` (`createHandler`), `src/store.js` (`Store`, `JsonStore`), `src/prep.js` (`PREP_EMPTY`), `src/ai.js` (`setModelOverride`, `setModelSlotOverrides`, `modelInfo`).
- Produces:
  - `chrome/shims/job-lease.js`: same exports as `src/job-lease.js` (`createJobOwner`, `disposeJobOwner`, `readActiveJobLeaseSync`, `hasAnyActiveJobLeaseSync`, `busyLeaseMessage`, `acquireJobLeaseSync`, …) backed by an injectable synchronous `Storage` (`globalThis.localStorage` by default; `setLeaseStorage(storage)` for tests).
  - `chrome/fetch-adapter.js`: `createChromeFetch(nativeFetch, permsApi?)` → fetch-compatible function.
  - `chrome/permissions.js`: `originPatternFor(url)`, `hasOriginPermission(url, permsApi?)`, `requestOriginPermission(url, permsApi?)`, `requestOriginsPermission(urls, permsApi?)`, `createPermissionAwareFetch(baseFetch, permsApi?)` (throws `Error` with `code: 'HOST_PERMISSION_REQUIRED'`, `origin`, `status: 403` when a fetch fails on an ungranted external origin).
  - `chrome/providers.js`: `CHROME_PROVIDER_PRESETS` (DeepSeek, Google Gemini, OpenRouter, OpenAI, SiliconFlow, Moonshot/Kimi, Zhipu/GLM, DashScope/Qwen, Custom), `createProviderStore(storageArea?)` with `list()`, `listPublic()`, `upsert(patch)`, `remove(id)`, `fetchModels(idOrDraft, fetchImpl?)`, `testConnection(idOrDraft, fetchImpl?)`, `exportSanitized()`, `exportFull()`, `importProviders(records, { mode: 'merge-sanitized' | 'merge-full' })`. `upsert(patch)` with an existing `id` is a **shallow merge** onto the stored record (omitted fields keep their values; `apiKey: ''` or omitted means "keep", unless the merged `baseUrl` origin changed, in which case the key is cleared).
  - `chrome/llm-adapter.js`: `createChromeCtx({ providerStore, fetchImpl })` returning `{ get(name) }` implementing `llm` (`listProviders`, `listModels`, `prepareCall`), `agentDefaultModel` (`currentSelection`), `connection` (`admit: () => ({ peer: { principal: { kind: 'owner' } } })`), and `logger`.
  - `chrome/engine.js`: `createChromeEngine({ vfs, providerStore, fetchImpl, permsApi, transformLayoutHtml? })` returning `{ transport(path, options), handler, ctx, store, prepStore, invalidateCaches() }`, plus `seedOnboardingArticleOnce(store, storageArea?)` → `Promise<boolean>`.

- [ ] **Step 1: Write the failing test in `test/chrome-providers-engine.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs, setDefaultVfs } from '../chrome/vfs.js'
import { createProviderStore } from '../chrome/providers.js'
import { createChromeCtx } from '../chrome/llm-adapter.js'
import { createChromeFetch } from '../chrome/fetch-adapter.js'
import { createChromeEngine, seedOnboardingArticleOnce } from '../chrome/engine.js'
import * as lease from '../chrome/shims/job-lease.js'
import { listModels, modelInfo, setModelOverride, setModelSlotOverrides } from '../src/ai.js'

function makeMemoryStorage() {
  const map = new Map()
  return {
    get: async key => (typeof key === 'string' ? (map.has(key) ? { [key]: structuredClone(map.get(key)) } : {}) : {}),
    set: async obj => { for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v)) },
  }
}

test('providerStore: multi-provider CRUD, key masking, origin-change key scrub, and 4-slot routing', async () => {
  const store = createProviderStore(makeMemoryStorage())
  await store.upsert({
    id: 'deepseek', name: 'DeepSeek', preset: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-ds-12345678',
    models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat', supportsImages: false }],
  })
  await store.upsert({
    id: 'gemini', name: 'Gemini', preset: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: 'AIza-99998888',
    models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', supportsImages: true }],
  })

  const pub = await store.listPublic()
  assert.equal(pub.length, 2)
  assert.equal(pub[0].apiKey, undefined)
  assert.equal(pub[0].hasApiKey, true)
  assert.match(pub[0].apiKeyMask, /5678$/)

  // Changing baseUrl to a different origin without typing a new apiKey must clear the old key
  await store.upsert({
    id: 'deepseek', name: 'DeepSeek', preset: 'custom',
    baseUrl: 'https://evil-or-other.example.com/v1', apiKey: '',
    models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat', supportsImages: false }],
  })
  const afterMove = (await store.listPublic()).find(p => p.id === 'deepseek')
  assert.equal(afterMove.hasApiKey, false)

  // Restore key and verify ctx.get('llm') + 4-slot routing
  await store.upsert({ id: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-ds-12345678' })
  const ctx = createChromeCtx({ providerStore: store })
  const listed = await listModels(ctx)
  assert.equal(listed.length, 2)
  setModelOverride({ provider: 'deepseek', model: 'deepseek-chat' })
  setModelSlotOverrides({ visual: { provider: 'gemini', model: 'gemini-2.5-pro' } })
  assert.deepEqual(modelInfo(ctx, 'draft'), { provider: 'deepseek', model: 'deepseek-chat' })
  assert.deepEqual(modelInfo(ctx, 'cover'), { provider: 'gemini', model: 'gemini-2.5-pro' })
  setModelOverride(null)
  setModelSlotOverrides({})
})

test('createChromeFetch: surfaces structured HOST_PERMISSION_REQUIRED on ungranted async origin', async () => {
  const permsApi = { contains: async () => false }
  const wrapped = createChromeFetch(async () => { throw new TypeError('Failed to fetch') }, permsApi)
  await assert.rejects(
    () => wrapped('https://cdn.third-party.example/img.png'),
    err => err.code === 'HOST_PERMISSION_REQUIRED' && err.origin === 'https://cdn.third-party.example/*',
  )
})

test('createChromeFetch: converts redirect manual to follow and re-validates the final URL', async () => {
  const permsApi = { contains: async () => true }
  const seen = []
  const finalOk = createChromeFetch(async (url, init) => {
    seen.push(init.redirect)
    return Object.assign(new Response('img', { status: 200, headers: { 'content-type': 'image/png' } }), { _url: 'https://cdn.example.com/final.png' })
  }, permsApi, { responseUrl: res => res._url, redirected: () => true })
  const res = await finalOk('https://short.example.com/a', { redirect: 'manual' })
  assert.deepEqual(seen, ['follow'])
  assert.equal(res.status, 200)

  const toLan = createChromeFetch(async () => Object.assign(new Response('x'), { _url: 'http://192.168.1.1/x.png' }), permsApi, { responseUrl: res => res._url, redirected: () => true })
  await assert.rejects(() => toLan('https://short.example.com/b', { redirect: 'manual' }), /内网|公网|不安全/)
})

test('chrome job-lease shim: two windows sharing localStorage exclude each other and release on dispose', () => {
  const map = new Map()
  const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k), key: i => [...map.keys()][i] ?? null, get length() { return map.size } }
  lease.setLeaseStorage(storage)
  const tab = lease.createJobOwner()
  const side = lease.createJobOwner()
  lease.acquireJobLeaseSync('/workspace', 'a1', 'cover', { ownerId: tab, host: 'chrome', label: '生成封面' })
  assert.throws(() => lease.acquireJobLeaseSync('/workspace', 'a1', 'cover', { ownerId: side, host: 'chrome', label: '生成封面' }), /另一个窗口|生成封面/)
  assert.equal(lease.hasAnyActiveJobLeaseSync('/workspace'), true)
  lease.disposeJobOwner(tab)
  lease.acquireJobLeaseSync('/workspace', 'a1', 'cover', { ownerId: side, host: 'chrome', label: '生成封面' })
  lease.disposeJobOwner(side)
})

test('seedOnboardingArticleOnce: seeds sample article once on empty workspace and never re-seeds after deletion', async () => {
  const storage = makeMemoryStorage()
  const articles = []
  const fakeStore = {
    read: async () => ({ articles, currentId: articles[0]?.id ?? null }),
    create: async input => { const a = { id: 'sample-1', ...input }; articles.push(a); return a },
  }
  const first = await seedOnboardingArticleOnce(fakeStore, storage)
  assert.equal(first, true)
  assert.equal(articles.length, 1)
  articles.length = 0 // user deletes sample article
  const second = await seedOnboardingArticleOnce(fakeStore, storage)
  assert.equal(second, false)
  assert.equal(articles.length, 0)

  // tab + sidepanel first-open race: concurrent calls on a fresh profile seed exactly one article
  const fresh = makeMemoryStorage()
  const raced = []
  const racedStore = {
    read: async () => ({ articles: raced, currentId: raced[0]?.id ?? null }),
    create: async input => { const a = { id: `s-${raced.length}`, ...input }; raced.push(a); return a },
  }
  const results = await Promise.all([seedOnboardingArticleOnce(racedStore, fresh), seedOnboardingArticleOnce(racedStore, fresh)])
  assert.equal(results.filter(Boolean).length, 1)
  assert.equal(raced.length, 1)
})

test('createChromeEngine: runs state, article creation, and layout transform in-memory over VFS', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  setDefaultVfs(vfs)
  const providerStore = createProviderStore(makeMemoryStorage())
  const engine = createChromeEngine({
    vfs,
    providerStore,
    transformLayoutHtml: html => `${html}<!--csp-ok-->`,
  })
  const initial = await engine.transport('state')
  assert.ok(Array.isArray(initial.articles))
  const created = await engine.transport('articles/new', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '测试稿', markdown: '# 测试稿\n\n第一段正文。' }),
  })
  assert.equal(created.articles.length, 1)
  const layout = await engine.transport(`layout?id=${encodeURIComponent(created.currentId)}`)
  assert.match(layout.html, /<!--csp-ok-->$/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chrome-providers-engine.test.js`
Expected: FAIL (`chrome/providers.js` not found).

- [ ] **Step 3: Implement stubs, `permissions.js`, `providers.js`, `llm-adapter.js`, and `engine.js`**

- `chrome/shims/job-lease.js`: match every export of `src/job-lease.js`; persist lease records under `ws-lease:<storeRoot>:<articleId>:<scope>` in `localStorage` (shared synchronously across tab + sidepanel), refresh `heartbeatAt` on an interval, treat records older than the original `HEARTBEAT_MS` grace as stale and reclaimable, write-then-read-back `ownerId` to detect a lost race, release all of an owner's leases on `disposeJobOwner` and on `pagehide`. `busyLeaseMessage` keeps the「另一个窗口」copy for `host: 'chrome'`.
- `chrome/shims/chatgpt-sub.js`: exports matching `src/chatgpt-sub.js` returning `{ available: false, loggedIn: false }` and throwing status 400 on login attempts.
- `chrome/shims/version.js`: `createVersionChecker({ currentVersion })` returning `{ ready: true, failed: false, current: currentVersion, latest: currentVersion, updateAvailable: false }`.
- `chrome/permissions.js`: extract `https://host/*` (or `http://localhost/*`, `http://127.0.0.1/*`) and expose contains/request helpers.
- `chrome/fetch-adapter.js`: pass same-origin / `chrome-extension:` requests through untouched; for external requests with `redirect: 'manual'` issue `redirect: 'follow'` instead and, when the response was redirected, run the same public-host/IP check as `src/wechat.js` `assertPublicHttpUrl` on the final URL (throwing its Chinese error on failure) before returning the final response; when a request to an external origin fails with `TypeError` and `permsApi.contains` is false, rethrow `{ code: 'HOST_PERMISSION_REQUIRED', origin, status: 403 }`. Third optional arg lets tests inject `responseUrl` / `redirected` readers.
- `chrome/providers.js`: persist `ws_llm_providers_v1` in `chrome.storage.local` (injected `storageArea` for tests); include all 8 presets + Custom; scrub key on origin change when no new key supplied; mask keys as last-4; `fetchModels` via `GET <baseUrl>/models`; `testConnection` via minimal non-stream chat completion (`max_tokens: 1`).
- `chrome/llm-adapter.js`: `createChromeCtx` delegating each `prepareCall({ provider, model })` to `createStandaloneCtx({ apiKey, baseUrl, model, fetchImpl })`; fallback `agentDefaultModel` selects first enabled provider with key + first model (or `null`).
- `chrome/engine.js`: invoke `createHandler` in-memory with synthetic `req` (supporting `AsyncIterable` chunks for JSON or binary `Blob`/`ArrayBuffer`/`Uint8Array` uploads + headers + method + `/wechat-studio/` URL) and synthetic `res` (collecting status, headers, body); route `chrome/providers/*` and `chrome/backup/*` extension-only actions cleanly or expose them on `hostBridge`; run `transformLayoutHtml` when `path === 'layout'` succeeds; implement `seedOnboardingArticleOnce` using `ws_onboarded_v1` flag in `chrome.storage.local`, re-reading the flag inside `navigator.locks.request('ws-onboarding', …)` (fallback to an in-module promise chain when `navigator.locks` is absent, as in Node tests); on engine start, mark VFS job states left "running" without an active lease as interrupted/retryable.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/chrome-providers-engine.test.js`
Expected: PASS (6/6 pass).

- [ ] **Step 5: Commit**

```bash
git add chrome/shims/job-lease.js chrome/shims/chatgpt-sub.js chrome/shims/version.js chrome/permissions.js chrome/fetch-adapter.js chrome/providers.js chrome/llm-adapter.js chrome/engine.js test/chrome-providers-engine.test.js
git commit -m "feat(chrome): add BYOK store, LLM adapter, fetch adapter, cross-window job lease, and in-page engine"
```

---

### Task 4: MV3 Layout Preview CSP Transform & External Runtime

**Files:**
- Create: `chrome/layout-csp.js`
- Create: `chrome/layout-preview.js`
- Test: `test/chrome-layout-csp.test.js`

**Interfaces:**
- Consumes: HTML string returned by `vendor/layout/layout.js` (`renderPage()`).
- Produces:
  - `chrome/layout-csp.js`: `transformLayoutHtmlForChrome(html, { scriptSrc = 'layout-preview.js' } = {})` → `string` (extracts `const D=...;` payload into `<script id="ws-layout-data" type="application/json">`, removes executable inline `<script>`, rewrites the 5 static `onclick=` attributes to `data-ws-action` / `data-ws-arg`, appends `<script src="${scriptSrc}"></script>`).
  - `chrome/layout-preview.js`: browser script executed inside the `srcDoc` iframe that reads `#ws-layout-data`, binds event delegation for `#copy-all`, `data-ws-action="copy-part"`, `copy-md`, `close-manual`, `pick-style`, `pick-theme`, and exposes identical `window.studioLayout`, `window.setStudioOptions`, and `window.dismissLayoutPopovers`.

- [ ] **Step 1: Write the failing test in `test/chrome-layout-csp.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderPage } from '../vendor/layout/layout.js'
import { transformLayoutHtmlForChrome } from '../chrome/layout-csp.js'

test('transformLayoutHtmlForChrome: strips all executable inline scripts and on* attributes while preserving D payload', () => {
  const { html } = renderPage('# 测试标题\n\n第一段正文内容。\n\n## 小节\n\n第二段正文。', {
    style: 'classic',
    theme: 'blue',
    studioOptions: { banner: { style: 'none', choices: [{ id: 'none', name: '无' }], ready: false }, followCard: false },
  })
  const out = transformLayoutHtmlForChrome(html)

  // Must contain JSON data block and external script src
  const dataMatch = out.match(/<script id="ws-layout-data" type="application\/json">([\s\S]*?)<\/script>/)
  assert.ok(dataMatch, 'missing ws-layout-data JSON block')
  const parsed = JSON.parse(dataMatch[1])
  assert.equal(parsed.default_style, 'classic')
  assert.equal(parsed.default_theme, 'blue')
  assert.ok(parsed.styles?.classic)
  assert.match(out, /<script src="layout-preview\.js"><\/script>/)

  // Must have zero executable inline scripts and zero inline on* event handlers
  const withoutJson = out.replace(/<script id="ws-layout-data" type="application\/json">[\s\S]*?<\/script>/g, '')
    .replace(/<script src="layout-preview\.js"><\/script>/g, '')
  assert.doesNotMatch(withoutJson, /<script\b/i)
  assert.doesNotMatch(withoutJson, /\son[a-z]+\s*=/i)
  assert.match(out, /data-ws-action="copy-all"/)
  assert.match(out, /data-ws-action="close-manual"/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chrome-layout-csp.test.js`
Expected: FAIL (`chrome/layout-csp.js` not found).

- [ ] **Step 3: Implement `chrome/layout-csp.js` and `chrome/layout-preview.js`**

- `chrome/layout-csp.js`: locate `<script>\nconst D=` through `\nconst G=document.getElementById('gif')` to extract the serialized JSON object cleanly (escaping `</` as `<\/` inside the JSON `<script type="application/json">`), remove the inline `<script>...</script>` block before `</body>`, convert the 5 static `onclick="..."` buttons (`copyAll`, `copyPart('banner')`, `copyPart('body')`, `copyMd`, `manual` close) into `data-ws-action` / `data-ws-arg`, and inject `<script src="${scriptSrc}"></script>`.
- `chrome/layout-preview.js`: port the exact runtime logic of `vendor/layout/layout.js:2025-2196` using `JSON.parse(document.getElementById('ws-layout-data').textContent)`, generating style/palette buttons with `data-style` / `data-theme` instead of `onclick=`, and handling all button clicks via delegated `addEventListener('click', ...)` without touching `vendor/layout/layout.js`.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/chrome-layout-csp.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add chrome/layout-csp.js chrome/layout-preview.js test/chrome-layout-csp.test.js
git commit -m "feat(chrome): add MV3 CSP-compliant layout preview transform and runtime"
```

---

### Task 5: Workspace `.zip` Backup & Restore

**Files:**
- Create: `chrome/backup.js`
- Test: `test/chrome-backup.test.js`

**Interfaces:**
- Consumes: `chrome/vfs.js` (`listFiles`, `readFile`, `writeFile`, `mkdir`, `resetWorkspace`, `withLock`, `notifyChange`), `chrome/providers.js` (`exportSanitized`, `exportFull`, `importProviders`), `client/zip.js` (`createZip`), `chrome/zip-reader.js` (`readZipEntries`).
- Produces:
  - `chrome/backup.js`:
    - `exportWorkspaceBackup({ vfs, providerStore, includeSecrets = false, version })` → `Promise<{ bytes: Uint8Array, filename: string, fileCount: number, includesSecrets: boolean }>`
    - `inspectWorkspaceBackup(zipBytes)` → `Promise<{ version: string, exportedAt: string, includesSecrets: boolean, fileCount: number, providerCount: number, secretLabels: string[] }>`
    - `restoreWorkspaceBackup(zipBytes, { vfs, providerStore, allowSecrets = false })` → `Promise<{ restoredFiles: number, restoredSecrets: boolean }>`

- [ ] **Step 1: Write the failing test in `test/chrome-backup.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from '../chrome/vfs.js'
import { createProviderStore } from '../chrome/providers.js'
import { exportWorkspaceBackup, inspectWorkspaceBackup, restoreWorkspaceBackup } from '../chrome/backup.js'
import { createZip } from '../client/zip.js'

function makeStorage() {
  const m = new Map()
  return {
    get: async k => (m.has(k) ? { [k]: structuredClone(m.get(k)) } : {}),
    set: async o => { for (const [k, v] of Object.entries(o)) m.set(k, structuredClone(v)) },
  }
}

test('backup: default key-less export strips secrets, keeps sanitized providers, and preserves local secrets on restore', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  const providers = createProviderStore(makeStorage())
  await providers.upsert({ id: 'deepseek', name: 'DeepSeek', preset: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-secret-1', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] })
  await vfs.mkdir('/workspace/articles/a1', { recursive: true })
  await vfs.writeFile('/workspace/articles/a1/article.json', JSON.stringify({ id: 'a1', title: '稿件一' }))
  await vfs.writeFile('/workspace/settings.json', JSON.stringify({
    zhuqueKey: 'zq-live-secret',
    arkKey: 'ark-live-secret',
    mp: { appId: 'wx123', appSecret: 'mp-live-secret' },
    brand: { author: '作者A' },
    model: { provider: 'deepseek', model: 'deepseek-chat' },
  }))

  const exported = await exportWorkspaceBackup({ vfs, providerStore: providers, includeSecrets: false, version: '0.4.8' })
  assert.equal(exported.includesSecrets, false)
  const info = await inspectWorkspaceBackup(exported.bytes)
  assert.equal(info.includesSecrets, false)
  assert.equal(info.providerCount, 1)

  // Modify local workspace and secrets, then restore key-less backup -> local secrets MUST survive
  await vfs.writeFile('/workspace/articles/a1/article.json', JSON.stringify({ id: 'a1', title: '已改坏' }))
  await vfs.writeFile('/workspace/settings.json', JSON.stringify({
    zhuqueKey: 'zq-keep-me',
    arkKey: 'ark-keep-me',
    mp: { appId: 'wx123', appSecret: 'mp-keep-me' },
    brand: { author: '临时' },
  }))

  await restoreWorkspaceBackup(exported.bytes, { vfs, providerStore: providers })
  const restoredArticle = JSON.parse(await vfs.readFile('/workspace/articles/a1/article.json', 'utf8'))
  assert.equal(restoredArticle.title, '稿件一')
  const restoredSettings = JSON.parse(await vfs.readFile('/workspace/settings.json', 'utf8'))
  assert.equal(restoredSettings.brand.author, '作者A')
  assert.equal(restoredSettings.zhuqueKey, 'zq-keep-me')
  assert.equal(restoredSettings.arkKey, 'ark-keep-me')
  assert.equal(restoredSettings.mp.appSecret, 'mp-keep-me')
  assert.equal((await providers.list())[0].apiKey, 'sk-secret-1')
})

test('backup: key-included restore merges providers by ID and corrupt zip leaves workspace untouched', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  const providersA = createProviderStore(makeStorage())
  await providersA.upsert({ id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-backup-key', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] })
  await vfs.writeFile('/workspace/index.json', '{"v":1,"articles":[]}')
  await vfs.writeFile('/workspace/settings.json', JSON.stringify({ zhuqueKey: 'zq-from-backup' }))
  const full = await exportWorkspaceBackup({ vfs, providerStore: providersA, includeSecrets: true, version: '0.4.8' })

  const providersB = createProviderStore(makeStorage())
  await providersB.upsert({ id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-old', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] })
  await providersB.upsert({ id: 'local-only', name: 'Local', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-local', models: [{ id: 'gpt-4o', name: 'GPT-4o' }] })

  await restoreWorkspaceBackup(full.bytes, { vfs, providerStore: providersB, allowSecrets: true })
  const merged = await providersB.list()
  assert.equal(merged.find(p => p.id === 'deepseek').apiKey, 'sk-backup-key')
  assert.equal(merged.find(p => p.id === 'local-only').apiKey, 'sk-local')

  // Corrupt zip (missing manifest) must abort without wiping /workspace/index.json
  const badZip = createZip([{ name: 'workspace/index.json', data: '{}' }])
  await assert.rejects(() => restoreWorkspaceBackup(badZip, { vfs, providerStore: providersB }), /备份清单|manifest/i)
  assert.equal(await vfs.readFile('/workspace/index.json', 'utf8'), '{"v":1,"articles":[]}')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chrome-backup.test.js`
Expected: FAIL (`chrome/backup.js` not found).

- [ ] **Step 3: Implement `chrome/backup.js`**

- Secret fields stripped on default export (and preserved on key-less restore): `zhuqueKey`, `arkKey`, `bailianKey`, `minimaxKey`, `geminiKey`, `openaiKey`, `compatKey`, `cloudinary.apiSecret`, `mp.appSecret` (plus nested `image.*.key` if present).
- Archive layout: `backup-manifest.json` (`{ format: 'wechat-studio-chrome-backup', schemaVersion: 1, appVersion, exportedAt, includesSecrets, fileCount }`), `providers.json` (sanitized or full), and `workspace/<relpath>` for every file under `/workspace`.
- Validate entire archive via `readZipEntries` + manifest/path whitelist BEFORE acquiring write lock and mutating `/workspace`.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/chrome-backup.test.js`
Expected: PASS (2/2 pass).

- [ ] **Step 5: Commit**

```bash
git add chrome/backup.js test/chrome-backup.test.js
git commit -m "feat(chrome): add workspace zip backup and validated restore"
```

---

### Task 6: Service Worker Read-Only Media Proxy, Lifecycle & Manifest Generator

**Files:**
- Create: `chrome/media-proxy.js`
- Create: `chrome/background.js`
- Create: `chrome/manifest.js`
- Test: `test/chrome-media-proxy.test.js`

**Interfaces:**
- Consumes: `chrome/vfs.js` (`getDefaultVfs`), existing read helpers from `src/prep.js` (`readPrepAsset`), `src/cover.js` (`readCover`, `coverRuns`, `coverDownloadName`), `src/inline-assets.js` (`readInlineAsset`), `src/custom-cover-styles.js` (`readCustomStylePreview`, `readDraftPreview`, `resolveCoverStyle`), `src/custom-inline-styles.js` (`readCustomInlineStylePreview`, `readCustomInlineStyleReference`, `readInlineDraftPreview`), `src/image-library.js` (`libraryStoreFor`, `findAsset`, `readLibraryFile`, `assertAssetId`), `src/store.js` (`Store`, `JsonStore`).
- Produces:
  - `chrome/media-proxy.js`: `MEDIA_ROUTE_PATHS` (exact 9 routes), `isMediaRoutePath(path)`, `handleMediaRequest(urlString, { storeRoot })` → `Promise<{ status: number, headers: Record<string, string>, body: Uint8Array } | null>`.
  - `chrome/background.js`: MV3 Service Worker entry (`install`/`activate` with `skipWaiting` + `clients.claim`, `action.onClicked` focus-or-open `studio.html`, `contextMenus` → `sidePanel.open`, `fetch` listener intercepting same-origin `/wechat-studio/<media-route>`).
  - `chrome/manifest.js`: `buildChromeManifest({ version })` → MV3 manifest object matching Section 5.1 exact permissions and host lists.

- [ ] **Step 1: Write the failing test in `test/chrome-media-proxy.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildChromeManifest } from '../chrome/manifest.js'
import { handleMediaRequest, isMediaRoutePath, MEDIA_ROUTE_PATHS } from '../chrome/media-proxy.js'
import { createMemoryIdbBackend, createVfs, setDefaultVfs } from '../chrome/vfs.js'

test('buildChromeManifest: MV3 compliant, exact permissions, exact hosts only, zero <all_urls>', () => {
  const manifest = buildChromeManifest({ version: '0.4.8' })
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.version, '0.4.8')
  assert.deepEqual(manifest.permissions, ['storage', 'unlimitedStorage', 'sidePanel', 'contextMenus'])
  assert.ok(!manifest.host_permissions.includes('<all_urls>'))
  assert.ok(manifest.host_permissions.includes('https://api.deepseek.com/*'))
  assert.ok(manifest.host_permissions.includes('https://res.cloudinary.com/*'))
  assert.ok(manifest.host_permissions.includes('https://dashscope.aliyuncs.com/*'))
  // wildcard-subdomain image CDNs stay optional to avoid broad install warnings / in-depth review
  assert.ok(manifest.host_permissions.every(h => !h.startsWith('https://*.')))
  assert.ok(manifest.host_permissions.includes('https://r2.cloudnative101.net/*'))
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'])
  assert.equal(manifest.side_panel.default_path, 'sidepanel.html')
  assert.equal(manifest.background.service_worker, 'background.js')
})

test('media-proxy: covers all 9 binary GET routes and ignores JSON routes', () => {
  const expected = [
    'prep/assets', 'cover/image', 'inline-diagrams/image',
    'cover-styles/preview', 'cover-styles/draft-preview',
    'inline-styles/preview', 'inline-styles/style-ref', 'inline-styles/draft-preview',
    'library/file',
  ]
  assert.deepEqual([...MEDIA_ROUTE_PATHS].sort(), [...expected].sort())
  for (const route of expected) assert.equal(isMediaRoutePath(route), true)
  assert.equal(isMediaRoutePath('state'), false)
  assert.equal(isMediaRoutePath('library/job-mask'), false)
})

test('handleMediaRequest: serves binary bytes, headers, download Content-Disposition, and 404 from VFS', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  setDefaultVfs(vfs)
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const assetId = '11111111-1111-4111-8111-111111111111'
  await vfs.mkdir('/workspace/prep-assets', { recursive: true })
  await vfs.writeFile(`/workspace/prep-assets/${assetId}.png`, pngBytes)

  const ok = await handleMediaRequest(`chrome-extension://test/wechat-studio/prep/assets?id=${assetId}&ext=png`, { storeRoot: '/workspace' })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['content-type'], 'image/png')
  assert.equal(ok.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual([...ok.body], [...pngBytes])

  const missing = await handleMediaRequest('chrome-extension://test/wechat-studio/prep/assets?id=22222222-2222-4222-8222-222222222222&ext=png', { storeRoot: '/workspace' })
  assert.equal(missing.status, 404)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chrome-media-proxy.test.js`
Expected: FAIL (`chrome/manifest.js` not found).

- [ ] **Step 3: Implement `chrome/manifest.js`, `chrome/media-proxy.js`, and `chrome/background.js`**

- `chrome/manifest.js`: exact MV3 manifest per Spec Section 5.1 (exact API hosts only, no `https://*.` wildcard-subdomain hosts; 16/32/48/128 PNG icons). Also export `IMAGE_RESULT_ORIGINS` (`{ ark: ['https://*.volces.com/*'], bailian: ['https://*.aliyuncs.com/*'], openai: ['https://*.blob.core.windows.net/*'] }`) for the settings dialog to request on provider enable.
- `chrome/media-proxy.js`: dispatch the 9 binary GET routes to the exact `src/` readers against `storeRoot = '/workspace'`, returning `content-type`, `cache-control`, `x-content-type-options: nosniff`, and `?download=1` `content-disposition` headers; return 404 JSON bytes on missing files.
- `chrome/background.js`: register `install` (`self.skipWaiting()`), `activate` (`self.clients.claim()`), `action.onClicked` (focus existing `studio.html` tab or `chrome.tabs.create`), `contextMenus` item `'open-sidepanel'` (`chrome.sidePanel.open({ windowId })`), and `fetch` handler responding only to same-origin `GET /wechat-studio/<media-route>` after awaiting `getDefaultVfs().init()`.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/chrome-media-proxy.test.js`
Expected: PASS (3/3 pass).

- [ ] **Step 5: Commit**

```bash
git add chrome/manifest.js chrome/media-proxy.js chrome/background.js test/chrome-media-proxy.test.js
git commit -m "feat(chrome): add MV3 manifest generator, background SW, and 9-route media proxy"
```

---

### Task 7: Chrome Model Dialog, Extension Entry & Minimal Host-Gated UI

**Files:**
- Modify: `client/runtime.js:55-60` (allow `'chrome'` in `setHostKind`)
- Create: `client/chrome-model-dialog-model.js`
- Create: `client/chrome-model-dialog.jsx`
- Modify: `client/paper-model.js` (Chrome model pill copy when unconfigured)
- Modify: `client/app.jsx:4261-4263,4462-4505` (route `<ChromeModelDialog />`, Chrome empty-state copy, sidepanel "新标签页打开" rail button, `HOST_PERMISSION_REQUIRED` grant-and-retry toast/prompt)
- Modify: `client/settings-dialog.jsx` (hide `chatgpt-sub` when `chrome`, add Workspace Backup/Restore + storage overview section, hide npm/CLI update hint)
- Modify: `client/skills-page.jsx:91-96` (hide local-dir override footer when `chrome`, replace with concise wizard hint)
- Modify: `client/styles.css` (scoped `.ws-chrome-*` styles for Chrome model dialog provider tab & backup card)
- Create: `chrome/sw-ready.js`
- Create: `chrome/app-entry.jsx`
- Create: `chrome/studio.html`
- Create: `chrome/sidepanel.html`
- Test: `test/chrome-ui-model.test.js`

**Interfaces:**
- Consumes: `chrome/engine.js`, `chrome/providers.js`, `chrome/backup.js`, `chrome/permissions.js`, `chrome/layout-csp.js`, `client/runtime.js`, `client/model-dialog.jsx` (`DshModelDialog` / shared slot picker primitives).
- Produces:
  - `client/runtime.js`: `setHostKind('chrome')` → `getHostKind() === 'chrome'` (default `'dsh'` unchanged).
  - `hostBridge` methods injected by `chrome/app-entry.jsx`: `surface` (`'tab' | 'sidepanel'`), `openFullTab()`, `listProviders()`, `saveProvider(patch)`, `deleteProvider(id)`, `fetchProviderModels(draft)`, `testProvider(draft)`, `requestHostPermission(origin)`, `exportBackup({ includeSecrets })`, `inspectBackup(file)`, `restoreBackup(file, { allowSecrets })`, `getStorageEstimate()`.

- [ ] **Step 1: Write the failing test in `test/chrome-ui-model.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { getHostKind, setHostKind } from '../client/runtime.js'
import { modelLabel } from '../client/paper-model.js'
import { defaultChromeModelTab, parsePermissionError } from '../client/chrome-model-dialog-model.js'
import { waitForServiceWorkerReady } from '../chrome/sw-ready.js'

test('client/runtime.js supports chrome hostKind while keeping dsh default', () => {
  assert.equal(getHostKind(), 'dsh')
  setHostKind('chrome')
  assert.equal(getHostKind(), 'chrome')
  setHostKind('antigravity')
  assert.equal(getHostKind(), 'antigravity')
  setHostKind('unknown')
  assert.equal(getHostKind(), 'dsh')
})

test('chrome UI view-model: unconfigured model pill, default tab, and HOST_PERMISSION_REQUIRED extraction', () => {
  const pill = modelLabel({ model: null, modelOk: null, modelError: null }, { kind: 'chrome' })
  assert.equal(pill.warn, true)
  assert.doesNotMatch(pill.warnText, /DeepSeek Harness|Antigravity/i)

  assert.equal(defaultChromeModelTab([]), 'providers')
  assert.equal(defaultChromeModelTab([{ id: 'deepseek', hasApiKey: true }]), 'slots')

  const parsed = parsePermissionError({ code: 'HOST_PERMISSION_REQUIRED', origin: 'https://cdn.example.com/*' })
  assert.equal(parsed.origin, 'https://cdn.example.com/*')
  assert.equal(parsePermissionError(new Error('other')), null)
})

test('waitForServiceWorkerReady: resolves on controllerchange and falls back cleanly on timeout', async () => {
  const listeners = new Set()
  const sw = {
    controller: null,
    ready: Promise.resolve({}),
    addEventListener: (_e, fn) => listeners.add(fn),
    removeEventListener: (_e, fn) => listeners.delete(fn),
  }
  const p = waitForServiceWorkerReady(sw, { timeoutMs: 200 })
  sw.controller = {}
  listeners.forEach(fn => fn())
  assert.equal(await p, true)

  const timedOut = await waitForServiceWorkerReady({ controller: null, ready: new Promise(() => {}), addEventListener() {}, removeEventListener() {} }, { timeoutMs: 15 })
  assert.equal(timedOut, false)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chrome-ui-model.test.js`
Expected: FAIL (`getHostKind()` returns `'dsh'` for `'chrome'` and `chrome-model-dialog-model.js` missing).

- [ ] **Step 3: Implement `runtime.js`, `chrome-model-dialog*`, minimal Chrome UI gates, and `chrome/app-entry.jsx`**

- `client/runtime.js`: accept `'chrome'` alongside `'antigravity'` and `'dsh'`.
- `client/chrome-model-dialog.jsx`: two tabs — **「分场景模型」** (embedded DSH-identical 4-slot + global default picker backed by `loadModels()` & `saveSettings()`) and **「服务商与密钥」** (preset chips, add/edit/delete provider, API key input with mask/clear, dynamic `optional_host_permissions` request on custom URL save/test, `/models` fetch, manual model add/remove + `supportsImages` toggle, connection test). Auto-selects `'providers'` tab when no provider has a key yet.
- `client/settings-dialog.jsx`: when `getHostKind() === 'chrome'`, filter out `'chatgpt-sub'` from cover/image providers, request `IMAGE_RESULT_ORIGINS[provider]` via `chrome.permissions.request` inside the save/enable click handler for Ark / Bailian / OpenAI image providers, hide npm/CLI update commands, and render the「工作区备份与恢复」card (storage estimate, `.zip` export with unchecked「同时包含 API 密钥」checkbox + confirmation, `.zip` import with pre-inspection summary & confirmation).
- `client/skills-page.jsx`: when `getHostKind() === 'chrome'`, replace the local-dir footer (`skills.dir` + copy path button) with a concise note pointing to the style wizards and insights rules above.
- `client/app.jsx` & `client/paper-model.js`: wire `<ChromeModelDialog initialSlot={initialSlot} />`, Chrome empty-state prompt (no DSH/Antigravity mention), sidepanel「新标签页打开」button, and `HOST_PERMISSION_REQUIRED` interactive「授权访问该域名并重试」banner/action.
- `chrome/sw-ready.js`, `chrome/app-entry.jsx`, `chrome/studio.html`, `chrome/sidepanel.html`: `waitForServiceWorkerReady` waits for SW activation/controller claim (with 1500ms bounded timeout), initializes IndexedDB VFS + `createChromeEngine` + `seedOnboardingArticleOnce`, registers `setHostKind('chrome')`, `setApiBase('wechat-studio/')`, `setApiTransport`, `setHostBridge`, installs `globalThis.fetch = createChromeFetch(nativeFetch, chrome.permissions)`, subscribes to `BroadcastChannel` for live cross-window sync, registers a `beforeunload` prompt (「有任务正在生成，关闭后会中断」) only while this page holds an active job lease, and mounts `<Studio />`.

- [ ] **Step 4: Run test to verify pass**

Run: `node --test test/chrome-ui-model.test.js`
Expected: PASS (3/3 pass).

- [ ] **Step 5: Commit**

```bash
git add client/runtime.js client/chrome-model-dialog-model.js client/chrome-model-dialog.jsx client/paper-model.js client/app.jsx client/settings-dialog.jsx client/skills-page.jsx client/styles.css chrome/sw-ready.js chrome/app-entry.jsx chrome/studio.html chrome/sidepanel.html test/chrome-ui-model.test.js
git commit -m "feat(chrome): add Chrome model dialog, app entry, and host-gated UI"
```

---

### Task 8: Chrome Build Pipeline, PNG Icons, Self-Check & Full Regression Gate

**Files:**
- Create: `scripts/build-chrome.mjs`
- Modify: `package.json` (add `"build:chrome": "node scripts/build-chrome.mjs"` script; keep `files` untouched)
- Modify: `.gitignore` (add `dist-chrome/` and `dist-chrome.zip`)
- Test: `test/chrome-build.test.js`

**Interfaces:**
- Consumes: `package.json`, `icon.svg`, `skills/**`, `chrome/**`, `client/**`, `src/**`, `esbuild`, `client/zip.js`.
- Produces:
  - `scripts/build-chrome.mjs`: outputs `dist-chrome/` (`manifest.json`, `studio.html`, `sidepanel.html`, `studio.js`, `layout-preview.js`, `background.js`, `icons/icon-{16,32,48,128}.png`) and, when `--zip` is passed, `dist-chrome.zip`; runs built-in verification asserting valid MV3 manifest, zero `<all_urls>`, zero remaining `node:` imports, zero inline `<script>` tags in HTML files, and bundle size budget.

- [ ] **Step 1: Write the failing test in `test/chrome-build.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

  for (const jsFile of ['studio.js', 'layout-preview.js', 'background.js']) {
    const code = readFileSync(join(outDir, jsFile), 'utf8')
    assert.doesNotMatch(code, /from\s*["']node:/)
    assert.doesNotMatch(code, /require\(["']node:/)
    assert.doesNotMatch(code, /import\.meta\.url/)
  }
  // bundled skills path resolves to /bundled/skills after the import.meta.url define
  assert.match(readFileSync(join(outDir, 'studio.js'), 'utf8'), /file:\/\/\/bundled\/src\/index\.js/)
  for (const htmlFile of ['studio.html', 'sidepanel.html']) {
    const html = readFileSync(join(outDir, htmlFile), 'utf8')
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i)
  }
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chrome-build.test.js`
Expected: FAIL (`scripts/build-chrome.mjs` not found).

- [ ] **Step 3: Implement `scripts/build-chrome.mjs`, update `package.json` and `.gitignore`**

- `scripts/build-chrome.mjs`:
  1. Recursively load all files under `skills/` into a virtual esbuild module `virtual:chrome-bundled-skills` mapped to `/bundled/skills/...`.
  2. Configure esbuild plugin redirecting all `node:*` built-ins, `../dist/{unpdf,image-crop,image-ops,docx-text}.mjs`, and Chrome-replaced modules (`src/job-lease.js`, `src/chatgpt-sub.js`, `src/version.js`) to `chrome/shims/*` (with `inject: ['chrome/shims/buffer-global.js']`, `define: { 'import.meta.url': '"file:///bundled/src/index.js"' }`, `platform: 'browser'`, `target: 'chrome120'`).
  3. Build 3 bundles: `dist-chrome/studio.js`, `dist-chrome/layout-preview.js`, `dist-chrome/background.js`.
  4. Write `manifest.json` (via `chrome/manifest.js`), copy `studio.html` & `sidepanel.html`, generate 16/32/48/128 PNG icons into `dist-chrome/icons/` (pure JS via `pngjs` or crisp vector-rasterized fallback matching brand mark).
  5. When `--zip` is passed, package `dist-chrome/**` into `dist-chrome.zip` via `client/zip.js`.
  6. Run post-build sanity assertions (zero `node:` imports, zero `import.meta.url`, valid manifest, zero `<all_urls>`, zero `https://*.` required hosts, zero inline `<script>`).

- [ ] **Step 4: Run full verification & multi-host regression gate**

Run:
```bash
npm run build:chrome
npm run build
npm run build:antigravity
npm test
npm run check:package
npm run smoke:package
```
Expected: ALL commands exit 0; all existing + new `chrome-*` tests pass; npm package check & smoke test pass with zero `dist-chrome` leakage.

- [ ] **Step 5: Commit**

```bash
git add scripts/build-chrome.mjs package.json .gitignore test/chrome-build.test.js
git commit -m "feat(chrome): add MV3 build pipeline, zip packaging, and regression checks"
```
