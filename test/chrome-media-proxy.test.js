import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installChromeNodeLoader } from './helpers/chrome-node-loader.mjs'

// src/ must resolve Node builtins to chrome/shims, so install the loader before importing anything from src/.
await installChromeNodeLoader()
const { createMemoryIdbBackend, createVfs, setDefaultVfs } = await import('../chrome/vfs.js')
const vfs = createVfs({
  backend: createMemoryIdbBackend(),
  bundledFiles: { '/bundled/package.json': readFileSync(new URL('../package.json', import.meta.url), 'utf8') },
})
await vfs.init()
setDefaultVfs(vfs)
const { buildChromeManifest, IMAGE_RESULT_ORIGINS } = await import('../chrome/manifest.js')
const { handleMediaRequest, isMediaRoutePath, MEDIA_ROUTE_PATHS, prepareMediaDownload } = await import('../chrome/media-proxy.js')
const { openStudioTab } = await import('../chrome/studio-tab.js')
const { Store } = await import('../src/store.js')
const { libraryStoreFor } = await import('../src/image-library.js')
const { createPersonalTemplate, resetPersonalTemplateCaches } = await import('../src/xhs-personal-templates.js')
const { renderTemplatePreviews } = await import('../src/xhs-template-preview.js')

const BASE = 'chrome-extension://test/wechat-studio/'
const opts = { storeRoot: '/workspace' }

test('buildChromeManifest: MV3 compliant, exact permissions, exact hosts only, zero <all_urls>', () => {
  const manifest = buildChromeManifest({ version: '0.4.8' })
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.version, '0.4.8')
  assert.deepEqual(manifest.permissions, ['storage', 'unlimitedStorage', 'sidePanel', 'contextMenus'])
  assert.ok(!manifest.host_permissions.includes('<all_urls>'))
  assert.ok(manifest.host_permissions.includes('https://api.deepseek.com/*'))
  assert.ok(manifest.host_permissions.includes('https://res.cloudinary.com/*'))
  assert.ok(manifest.host_permissions.includes('https://dashscope.aliyuncs.com/*'))
  assert.ok(manifest.host_permissions.includes('https://mmbiz.qpic.cn/*'))
  assert.ok(manifest.host_permissions.includes('https://mmbiz.qlogo.cn/*'))
  assert.ok(manifest.host_permissions.includes('https://mmecoa.qpic.cn/*'))
  assert.ok(manifest.host_permissions.includes('https://wx.qlogo.cn/*'))
  assert.ok(manifest.host_permissions.includes('https://thirdwx.qlogo.cn/*'))
  // wildcard-subdomain image CDNs stay optional to avoid broad install warnings / in-depth review
  assert.ok(manifest.host_permissions.every(h => !h.startsWith('https://*.')))
  assert.ok(manifest.host_permissions.includes('https://r2.cloudnative101.net/*'))
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'])
  assert.equal(manifest.side_panel.default_path, 'sidepanel.html')
  assert.equal(manifest.background.service_worker, 'background.js')
  assert.equal(manifest.background.type, 'module')
  // Static WebP conversion runs WebAssembly; MV3 requires the explicit opt-in.
  assert.equal(manifest.content_security_policy.extension_pages, "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';")
  assert.deepEqual(IMAGE_RESULT_ORIGINS.ark, ['https://*.volces.com/*'])
  assert.equal(manifest.name, '公众号成稿台')
  assert.equal(manifest.minimum_chrome_version, '120') // runtime.getContexts (116+) finds the studio tab without `tabs`
})

test('openStudioTab: focuses the existing studio tab via runtime.getContexts, else opens one (no tabs.query)', async () => {
  const calls = []
  const api = contexts => ({
    runtime: {
      getURL: p => `chrome-extension://id/${p}`,
      getContexts: async filter => { calls.push(['getContexts', filter]); return contexts },
    },
    tabs: {
      create: async o => calls.push(['create', o]), update: async (id, o) => calls.push(['update', id, o]),
      query: async () => { throw new Error('tabs.query needs the tabs permission') },
    },
    windows: { update: async (id, o) => calls.push(['windows', id, o]) },
  })
  await openStudioTab(api([{ tabId: 7, windowId: 3, documentUrl: 'chrome-extension://id/studio.html' }]))
  assert.deepEqual(calls, [
    ['getContexts', { contextTypes: ['TAB'], documentUrls: ['chrome-extension://id/studio.html'] }],
    ['update', 7, { active: true }], ['windows', 3, { focused: true }],
  ])
  calls.length = 0
  await openStudioTab(api([]))
  assert.deepEqual(calls.at(-1), ['create', { url: 'chrome-extension://id/studio.html' }])
})

test('media-proxy: covers all 12 binary GET routes and ignores JSON routes', () => {
  const expected = [
    'prep/assets', 'cover/image', 'inline-diagrams/image',
    'cover-styles/preview', 'cover-styles/draft-preview',
    'inline-styles/preview', 'inline-styles/style-ref', 'inline-styles/draft-preview',
    'library/file',
    'xhs-templates/preview', 'newspic/assets', 'wechat-image',
  ]
  assert.deepEqual([...MEDIA_ROUTE_PATHS].sort(), [...expected].sort())
  for (const route of expected) assert.equal(isMediaRoutePath(route), true)
  assert.equal(isMediaRoutePath('state'), false)
  assert.equal(isMediaRoutePath('library/job-mask'), false)
})

test('handleMediaRequest: serves binary bytes, headers, and 404 from VFS', async () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const assetId = '11111111-1111-4111-8111-111111111111'
  await vfs.mkdir('/workspace/prep-assets', { recursive: true })
  await vfs.writeFile(`/workspace/prep-assets/${assetId}.png`, pngBytes)

  const ok = await handleMediaRequest(`${BASE}prep/assets?id=${assetId}&ext=png`, opts)
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['content-type'], 'image/png')
  assert.equal(ok.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual([...ok.body], [...pngBytes])

  const missing = await handleMediaRequest(`${BASE}prep/assets?id=22222222-2222-4222-8222-222222222222&ext=png`, opts)
  assert.equal(missing.status, 404)
  assert.match(missing.headers['content-type'], /application\/json/)
  assert.ok(JSON.parse(new TextDecoder().decode(missing.body)).error)

  assert.equal(await handleMediaRequest(`${BASE}state`, opts), null)
})

test('handleMediaRequest: library/file serves bytes, ?download=1 Content-Disposition, validates id, 404 on unknown', async () => {
  const id = '33333333-3333-4333-8333-333333333333'
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
  await vfs.mkdir('/workspace/images', { recursive: true })
  await vfs.writeFile(`/workspace/images/${id}.png`, png)
  await libraryStoreFor(new Store('/workspace')).update(state => { state.assets.push({ id, format: 'png' }) })

  const plain = await handleMediaRequest(`${BASE}library/file?id=${id}`, opts)
  assert.equal(plain.status, 200)
  assert.equal(plain.headers['content-type'], 'image/png')
  assert.equal(plain.headers['cache-control'], 'private, max-age=31536000, immutable')
  assert.equal(plain.headers['x-content-type-options'], 'nosniff')
  assert.equal(plain.headers['content-disposition'], undefined)
  assert.deepEqual([...plain.body], [...png])

  const dl = await handleMediaRequest(`${BASE}library/file?id=${id}&download=1`, opts)
  assert.equal(dl.headers['content-disposition'], 'attachment; filename="library-33333333.png"')

  assert.equal((await handleMediaRequest(`${BASE}library/file?id=not-an-id`, opts)).status, 400)
  assert.equal((await handleMediaRequest(`${BASE}library/file?id=44444444-4444-4444-8444-444444444444`, opts)).status, 404)
})

test('handleMediaRequest: xhs-templates/preview serves safe SVG bytes, MIME, nosniff, CSP and .svg download ext without heavy imports', async () => {
  const proxySrc = readFileSync(new URL('../chrome/media-proxy.js', import.meta.url), 'utf8')
  const tplSrc = readFileSync(new URL('../src/xhs-personal-templates.js', import.meta.url), 'utf8')
  assert.doesNotMatch(proxySrc, /src\/ai\.js|unpdf/)
  assert.doesNotMatch(tplSrc, /\.\/ai\.js|unpdf/)

  const spec = {
    deckStyle: 'editorial',
    tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif' },
    palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
    layouts: [{
      role: 'cover',
      pattern: 'cover-hero',
      regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.22] }],
    }],
  }
  const saved = await createPersonalTemplate('/workspace', {
    operationId: 'op_media_proxy_1',
    onSourceConflict: 'check',
    source: { articleId: 'a1', runId: 'r1' },
    extraction: { eligiblePages: 2, totalPages: 3 },
    spec,
    previews: renderTemplatePreviews(spec),
  })
  try {
    const res = await handleMediaRequest(`${BASE}xhs-templates/preview?id=${saved.id}&role=cover&v=r1`, opts)
    assert.equal(res.status, 200)
    assert.match(res.headers['content-type'], /^image\/svg\+xml/)
    assert.equal(res.headers['x-content-type-options'], 'nosniff')
    assert.equal(res.headers['content-security-policy'], "default-src 'none'; style-src 'unsafe-inline'")
    const svg = new TextDecoder().decode(res.body)
    assert.match(svg, /viewBox="0 0 1080 1440"/)

    const dl = await prepareMediaDownload(`${BASE}xhs-templates/preview?id=${saved.id}&role=cover&v=r1`, opts)
    assert.equal(dl.filename, 'download.svg')

    assert.equal((await handleMediaRequest(`${BASE}xhs-templates/preview?id=${saved.id}&role=bad`, opts)).status, 400)
    assert.equal((await handleMediaRequest(`${BASE}xhs-templates/preview?id=${saved.id}&role=end`, opts)).status, 404)
    assert.equal((await handleMediaRequest(`${BASE}xhs-templates/preview?id=xpt_00000000&role=cover`, opts)).status, 404)
  } finally {
    resetPersonalTemplateCaches('/workspace')
  }
})

test('handleMediaRequest: newspic/assets serves content-addressed bytes and validates sha256', async () => {
  const { storeNewspicAsset } = await import('../src/newspic-assets.js')
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
    'hex',
  )
  const stored = await storeNewspicAsset('/workspace', png, { filename: 'shot.png' })
  const res = await handleMediaRequest(`${BASE}newspic/assets?hash=${stored.hash}`, opts)
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual([...res.body], [...png])

  assert.equal((await handleMediaRequest(`${BASE}newspic/assets?hash=../bad`, opts)).status, 400)
  assert.equal((await handleMediaRequest(`${BASE}newspic/assets?hash=${'b'.repeat(64)}`, opts)).status, 404)
})

test('handleMediaRequest: wechat-image proxies qpic bytes through the background fetch implementation', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return new Response(png, { status: 200, headers: { 'content-type': 'text/html' } })
  }
  const source = 'https://mmbiz.qpic.cn/mmbiz_png/demo/0?wx_fmt=png&from=appmsg'
  const res = await handleMediaRequest(`${BASE}wechat-image?url=${encodeURIComponent(source)}`, { ...opts, fetchImpl })

  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(res.headers['cache-control'], 'private, max-age=86400')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual([...res.body], [...png])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, source)
  assert.equal(calls[0].init.redirect, 'manual')
  assert.equal(calls[0].init.headers.referer, undefined)

  assert.equal((await handleMediaRequest(`${BASE}wechat-image?url=${encodeURIComponent('https://example.com/a.png')}`, { ...opts, fetchImpl })).status, 400)
  assert.equal(calls.length, 1)
})
