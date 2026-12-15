import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createZip } from '../src/zip.js'
import { planThreeWayMerge } from '../src/cloud-merge.js'
import { createHandler } from '../src/host.js'
import { buildInsights, INSIGHTS_EMPTY } from '../src/insights.js'
import { runCli } from '../src/cli.js'
import { storeNewspicAsset } from '../src/newspic-assets.js'
import { BrandStore } from '../src/newspic-brand.js'
import { setWorkSchedule, targetKey } from '../src/newspic-delivery.js'
import { computePageFingerprints, planIncrementalRedraw } from '../src/newspic-diff.js'
import { ensureArticleNewspicDetached, migrateArticleLegacyXhs } from '../src/newspic-migrate.js'
import { canonicalizePage } from '../src/newspic-plan.js'
import { NewspicStore, nextRev } from '../src/newspic-store.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'
import { exportXhsDeckToDir } from '../src/xhs-cli-export.js'
import { createChromeEngine } from '../chrome/engine.js'
import { createMemoryIdbBackend, createVfs } from '../chrome/vfs.js'
import { fileURLToPath } from 'node:url'
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)
const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

function mockCtx() {
  return { get: name => (name === 'connection' ? { requestRejection: () => null } : null) }
}

async function call(handler, method, path, body = null, { contentType = 'application/json', rawBuffer = null } = {}) {
  const raw = rawBuffer ?? (body == null ? null : Buffer.from(JSON.stringify(body)))
  const headers = raw ? { 'content-type': contentType, 'content-length': String(raw.length) } : {}
  const req = {
    method,
    url: `/wechat-studio/${path}`,
    headers,
    async *[Symbol.asyncIterator]() { if (raw) yield raw },
  }
  const chunks = []
  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader() {},
    getHeader() {},
    writeHead(s) { res.statusCode = s; res.headersSent = true },
    end(d) { if (d != null) chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d))); res.writableEnded = true },
    on() {},
    off() {},
  }
  await handler(req, res)
  const text = Buffer.concat(chunks).toString('utf8')
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: res.statusCode, body: json, text }
}

test('Review C3 & I7: 锁文件在 .locks 外置、严禁绕过 CAS、patch 严格白名单、saveRunAndMutateWork 原子写入', async () => {
  const root = tmp('ws-fix-lock-')
  const store = new NewspicStore(root)

  // 缺省 expectedRev 不能静默绕过 CAS
  assert.throws(() => nextRev({ rev: 2 }, undefined), { status: 400 })
  assert.equal(nextRev({ rev: 2 }, undefined, { allowUnchecked: true }), 3)

  // 对不存在的 workId 调 save 不得残留空目录
  await assert.rejects(() => store.save('nw_missing', { expectedRev: 1, patch: { title: 'x' } }), { status: 404 })
  assert.equal(existsSync(join(root, 'newspic', 'works', 'nw_missing')), false)

  // 锁文件位于 newspic/.locks 下而非 works/<id>/ 内
  assert.match(store.workLockFile('nw_1'), /\.locks/)
  assert.equal(typeof store.saveRunAndMutateWork, 'function')

  // 路由 newspic/save 禁止篡改 deliveries/publications/jobs 或污染原型
  const handler = createHandler(mockCtx(), { store: new Store(root), newspicStore: store })
  const created = await call(handler, 'POST', 'newspic/create', { title: '原始' })
  const w = created.body.work
  const hacked = await call(handler, 'POST', 'newspic/save', {
    workId: w.id,
    expectedRev: w.rev,
    title: '合法改标题',
    deliveries: { fake: { mediaId: 'injected' } },
    publications: [{ id: 'fake_pub' }],
  })
  assert.equal(hacked.status, 200)
  assert.equal(hacked.body.work.title, '合法改标题')
  assert.deepEqual(hacked.body.work.deliveries, {})
  assert.deepEqual(hacked.body.work.publications, [])
  assert.equal(hacked.body.work.workId, undefined)
  assert.equal(hacked.body.work.expectedRev, undefined)
})

test('Review C4: 归档作品受删文保护，且识别无前导斜杠的 wechat-studio/... 本地图片地址', async () => {
  const root = tmp('ws-fix-mig-')
  const store = new NewspicStore(root)
  const prepId = '11111111-1111-4111-8111-111111111111'
  mkdirSync(join(root, 'prep-assets'), { recursive: true })
  writeFileSync(join(root, 'prep-assets', `${prepId}.png`), TINY_PNG)

  const article = {
    id: 'art_rel',
    title: '相对路径测试',
    blocks: [],
    derivatives: {
      xhs: {
        id: 'xr_1',
        payload: {
          title: '相对路径',
          body: '正文',
          cards: [{ id: 'c1', html: `<img src="wechat-studio/prep/assets?id=${prepId}&ext=png" />` }],
        },
      },
    },
    xhsRuns: [{
      id: 'xr_1',
      payload: {
        title: '相对路径',
        body: '正文',
        cards: [{ id: 'c1', html: `<img src="wechat-studio/prep/assets?id=${prepId}&ext=png" />` }],
      },
    }],
  }

  const migrated = await migrateArticleLegacyXhs({ root, newspicStore: store, article })
  const detail = await store.get(migrated.work.id, { includeRuns: true })
  assert.match(detail.runs[0].payload.cards[0].html, /\/wechat-studio\/newspic\/assets\?hash=[a-f0-9]{64}/)

  const archivedWork = await store.create({ title: '已归档作品', source: { kind: 'article', id: 'art_arch' } })
  const savedRun = await store.saveRun(archivedWork.id, {
    expectedRev: archivedWork.rev,
    run: { id: 'r1', payload: { cards: [{ id: 'p1', html: '<img src="wechat-studio/prep/assets?id=99999999-9999-4999-8999-999999999999&ext=png" />' }] } },
  })
  await store.archive(archivedWork.id, { expectedRev: savedRun.work.rev })

  await assert.rejects(
    () => ensureArticleNewspicDetached({ root, newspicStore: store, article: { id: 'art_arch', blocks: [] } }),
    /依赖/,
  )
})

test('Review C5: 云端 3-way 合并支持 brands.json 与 assets/manifest.json 实体级合并', async () => {
  const brandsPath = 'newspic/brands.json'
  const manifestPath = 'newspic/assets/manifest.json'
  const baseBrands = { v: 1, defaultBrandId: 'b1', profiles: [{ id: 'b1', rev: 1, name: '主品牌' }] }
  const localBrands = { v: 1, defaultBrandId: 'b1', profiles: [{ id: 'b1', rev: 1, name: '主品牌' }, { id: 'b_local', rev: 1, name: '本机新建品牌' }] }
  const remoteBrands = { v: 1, defaultBrandId: 'b1', profiles: [{ id: 'b1', rev: 1, name: '主品牌' }, { id: 'b_remote', rev: 1, name: '远端新建品牌' }] }

  const baseManifest = { v: 1, assets: {} }
  const localManifest = { v: 1, assets: { ['a'.repeat(64)]: { hash: 'a'.repeat(64), mimeType: 'image/png' } } }
  const remoteManifest = { v: 1, assets: { ['b'.repeat(64)]: { hash: 'b'.repeat(64), mimeType: 'image/jpeg' } } }

  const plan = await planThreeWayMerge({
    baseFiles: {
      [brandsPath]: { sha256: '1'.repeat(64), size: 50 },
      [manifestPath]: { sha256: '2'.repeat(64), size: 50 },
    },
    localFiles: {
      [brandsPath]: { sha256: '3'.repeat(64), size: 80 },
      [manifestPath]: { sha256: '4'.repeat(64), size: 80 },
    },
    remoteFiles: {
      [brandsPath]: { sha256: '5'.repeat(64), size: 80 },
      [manifestPath]: { sha256: '6'.repeat(64), size: 80 },
    },
    readBaseJson: async p => (p === brandsPath ? baseBrands : baseManifest),
    readLocalJson: async p => (p === brandsPath ? localBrands : localManifest),
    readRemoteJson: async p => (p === brandsPath ? remoteBrands : remoteManifest),
  })

  const mergedBrands = plan.mergedJson.get(brandsPath)
  assert.ok(mergedBrands)
  assert.deepEqual(mergedBrands.profiles.map(p => p.id).sort(), ['b1', 'b_local', 'b_remote'])

  const mergedManifest = plan.mergedJson.get(manifestPath)
  assert.ok(mergedManifest)
  assert.ok(mergedManifest.assets['a'.repeat(64)])
  assert.ok(mergedManifest.assets['b'.repeat(64)])
})

test('Review C1: 独立作品通过 wechat/newspic/start 推送草稿箱校验完整度并记录 work.deliveries', async () => {
  const root = tmp('ws-fix-c1-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  await updateSettings(root, { mp: { appId: 'wx1234567890abcdef', appSecret: '0123456789abcdef0123456789abcdef' } })

  const mockFetch = async url => {
    const u = String(url)
    if (u.includes('cgi-bin/token')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'tok_1', expires_in: 7200 }) }
    }
    if (u.includes('material/add_material')) {
      return { ok: true, status: 200, json: async () => ({ media_id: 'img_m1', url: 'https://mmbiz.qpic.cn/1' }) }
    }
    if (u.includes('draft/add')) {
      return { ok: true, status: 200, json: async () => ({ media_id: 'draft_m1' }) }
    }
    throw new Error(`unexpected url: ${u}`)
  }

  const handler = createHandler(mockCtx(), { store, newspicStore, fetchImpl: mockFetch })
  const work = await newspicStore.create({ title: '纯独立作品' })
  const saved = await newspicStore.saveRun(work.id, {
    expectedRev: work.rev,
    run: { id: 'run_1', payload: { title: '纯独立作品', body: '正文', tags: ['测试'], cards: [{ id: 'p1', html: '<div>ok</div>' }] } },
  })
  // 先设为不完整状态，应被 409 拦截
  await newspicStore.updateJob(work.id, () => ({ id: 'j1', status: 'partial', pages: { p1: { state: 'failed' } } }))
  const zipBytes = Buffer.from(createZip([
    {
      name: 'manifest.json',
      data: new TextEncoder().encode(JSON.stringify({
        workId: work.id,
        runId: 'run_1',
        title: '纯独立作品',
        content: '正文',
        cards: [{ file: 'card-01.png', label: '01', cardKey: 'k1' }],
      })),
    },
    { name: 'card-01.png', data: TINY_PNG },
  ]))

  const blocked = await call(handler, 'POST', `wechat/newspic/start?workId=${work.id}`, null, {
    contentType: 'application/zip',
    rawBuffer: zipBytes,
  })
  assert.equal(blocked.status, 409)

  // 改为 completed 后允许推送，并在异步完成后写入 work.deliveries
  await newspicStore.updateJob(work.id, () => ({ id: 'j1', status: 'completed', pages: { p1: { state: 'ready' } } }))

  const pushed = await call(handler, 'POST', `wechat/newspic/start?workId=${work.id}`, null, {
    contentType: 'application/zip',
    rawBuffer: zipBytes,
  })
  assert.equal(pushed.status, 200)
  assert.equal(pushed.body.ok, true)

  // 等待后台推送写回 deliveries
  let delivered = null
  for (let i = 0; i < 30; i++) {
    const latest = await newspicStore.get(work.id)
    delivered = latest.deliveries?.[targetKey(work.id, 'run_1', 'wx1234567890abcdef')] ?? null
    if (delivered?.mediaId) break
    await new Promise(r => setTimeout(r, 20))
  }
  assert.equal(delivered?.mediaId, 'draft_m1')
})

test('Review C2, C6, I10, I11: 默认策划/渲染器、受控原图与品牌标记导出阻断、排期快照与 Chrome onboarding 透传', async () => {
  // I11: canonicalizePage 保留 showPageNumber / dependsOnPosition / crossPageDeps
  const page = canonicalizePage({
    id: 'p2',
    kind: 'list',
    heading: '页2',
    body: '内容',
    showPageNumber: true,
    dependsOnPosition: true,
    crossPageDeps: ['p1'],
  })
  assert.equal(page.showPageNumber, true)
  assert.equal(page.dependsOnPosition, true)
  assert.deepEqual(page.crossPageDeps, ['p1'])

  // I11: planIncrementalRedraw 透传 assetCrops 变化
  const outline = { title: '测试', pages: [{ id: 'p1', kind: 'cover', heading: '封面', body: '正文', assetIds: ['a1'] }] }
  const fp1 = computePageFingerprints(outline, { assetCrops: { a1: { x: 0 } } })
  const diff = planIncrementalRedraw({
    prevOutline: outline,
    nextOutline: outline,
    prevFingerprints: fp1,
    nextAssetCrops: { a1: { x: 50 } },
  })
  assert.deepEqual(diff.redrawPageIds, ['p1'])

  // C2 + C6: 默认策划器 & 默认渲染器接入，且原图与固定品牌元素生成 data-trusted-original / data-fixed-brand
  const root = tmp('ws-fix-wiring-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  const storedOrig = await storeNewspicAsset(root, TINY_PNG, { filename: 'orig.png', declaredMime: 'image/png' })
  const storedQr = await storeNewspicAsset(root, TINY_PNG, { filename: 'qr.png', declaredMime: 'image/png' })
  // 默认策划/渲染器经 callModelFn 调模型：策划返回大纲 JSON，单页返回卡片标记
  const fakeModel = async (_ctx, { task, user }) => (task === 'newspic-plan'
    ? JSON.stringify({ title: '三步', pages: [{ kind: 'cover', heading: '三个步骤', body: '拆成一套贴图' }, { kind: 'end', heading: '收尾', body: '收藏备用' }] })
    : `<xhs-card page="1" kind="cover"><div><h1>${JSON.parse(user).targetCard.heading}</h1><p>正文</p></div></xhs-card>`)
  const handler = createHandler(mockCtx(), { store, newspicStore, callModelFn: fakeModel })
  // 品牌经作品输入选择，由服务端在策划时冻结快照（客户端改大纲不能注入品牌快照）
  const brand = await new BrandStore(root).saveProfile({
    name: '测试品牌',
    elements: [{ id: 'el_qr', kind: 'qrcode', hash: storedQr.hash, scope: 'first' }],
  })

  const created = await call(handler, 'POST', 'newspic/create', {
    title: '默认策划与渲染',
    input: {
      prompt: '把 3 个步骤拆成一套贴图',
      refs: [{ id: 'ref_orig', hash: storedOrig.hash, originalName: '实拍图.png', roles: ['original'] }],
      brandId: brand.id,
      useBrand: true,
    },
  })
  const w = created.body.work

  const planned = await call(handler, 'POST', 'newspic/plan', {
    workId: w.id,
    expectedRev: w.rev,
    mode: 'review',
  })
  assert.equal(planned.status, 200)
  assert.ok(planned.body.outline?.pages?.length >= 1)

  assert.equal(planned.body.outline.brandSnapshot?.name, '测试品牌')
  // 给第一页绑定原图再渲染
  const outlineWithMedia = {
    ...planned.body.outline,
    pages: planned.body.outline.pages.map((p, idx) => (idx === 0 ? { ...p, assetIds: ['ref_orig'] } : p)),
  }
  await call(handler, 'POST', 'newspic/outline/revise', {
    workId: w.id,
    expectedRev: planned.body.work.rev,
    outline: outlineWithMedia,
  })

  const rendered = await call(handler, 'POST', 'newspic/render', { workId: w.id, wait: true })
  assert.equal(rendered.status, 200)
  assert.equal(rendered.body.status, 'completed')
  const detail = await newspicStore.get(w.id, { includeRuns: true })
  const firstHtml = detail.runs[0].payload.cards[0].html
  assert.match(firstHtml, /data-trusted-original="1"/)
  assert.match(firstHtml, /data-fixed-brand="1"/)

  // C6: 离线导出遇空/破损 data-trusted-original 或 data-fixed-brand 必须阻断
  const outDir = tmp('ws-fix-exp-')
  await assert.rejects(
    () => exportXhsDeckToDir({
      payload: {
        title: '缺图阻断',
        body: '正文',
        tags: [],
        cards: [{ id: 'p1', kind: 'cover', heading: '封面', html: '<div class="xhs-artboard"><img data-trusted-original="1" src="" /></div>' }],
      },
      outDir,
      root,
      renderPng: false,
    }),
    /原图|品牌|素材/,
  )

  // I10: state 快照包含 newspicSchedules，且 insights/match 接受 work:<id>
  const latestWork = await newspicStore.get(w.id)
  await setWorkSchedule({
    newspicStore,
    workId: w.id,
    expectedRev: latestWork.rev,
    runId: latestWork.activeRunId,
    appId: 'wx_app1',
    at: '2026-12-20T12:00:00.000Z',
  })
  const stateRes = await call(handler, 'GET', 'state')
  assert.equal(stateRes.status, 200)
  assert.ok(Array.isArray(stateRes.body.newspicSchedules))
  assert.equal(stateRes.body.newspicSchedules.length, 1)

  const matched = await call(handler, 'POST', 'insights/match', {
    key: '2026-12-15|默认策划与渲染',
    articleId: `work:${w.id}`,
  })
  // 若无 tendency 数据会 404「没有这篇导出文章」，先注入一条 tendency 再测
  assert.equal(matched.status, 404)
  writeFileSync(join(root, 'insights.json'), JSON.stringify({
    ...INSIGHTS_EMPTY,
    tendency: {
      fileName: 't.xls',
      importedAt: '2026-12-15T00:00:00Z',
      window: { from: '2026-12-01', to: '2026-12-15' },
      daily: [],
      articles: [{ key: '2026-12-15|默认策划与渲染', publishedAt: '2026-12-15', title: '默认策划与渲染', reads: 120 }],
    },
  }))
  const handler2 = createHandler(mockCtx(), { store: new Store(root), newspicStore })
  const matched2 = await call(handler2, 'POST', 'insights/match', {
    key: '2026-12-15|默认策划与渲染',
    articleId: `work:${w.id}`,
  })
  assert.equal(matched2.status, 200)

  // I11: Chrome engine.seedOnboarding 透传 { skipIfTargetModule: 'newspic' }
  const mem = new Map()
  const storageArea = {
    async get(k) { return { [k]: mem.get(k) } },
    async set(obj) { for (const [k, v] of Object.entries(obj)) mem.set(k, v) },
  }
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  const engine = createChromeEngine({ vfs, providerStore: { listPublic: async () => [] } })
  const seeded = await engine.seedOnboarding(storageArea, { skipIfTargetModule: 'newspic' })
  assert.equal(seeded, false)
})

test('Review I8 & I9: CLI 支持独立作品 history/render，Antigravity app-entry/mcp-server 接入 newspic 与 workId', async () => {
  // I9: CLI derive xhs history / render 支持无文章的独立作品 ID
  const root = tmp('ws-fix-cli-')
  const newspicStore = new NewspicStore(root)
  const w = await newspicStore.create({ title: 'CLI 独立作品' })
  await newspicStore.saveRun(w.id, {
    expectedRev: w.rev,
    run: {
      id: 'run_cli_1',
      styleLabel: '独立杂志',
      payload: {
        title: 'CLI 独立作品',
        body: '发布正文',
        tags: ['效率'],
        cards: [{ id: 'p1', kind: 'cover', heading: '封面', html: '<div class="xhs-artboard"><h1>封面</h1></div>' }],
      },
    },
  })

  const outLines = []
  const errLines = []
  const io = {
    stdout: { write: s => outLines.push(s) },
    stderr: { write: s => errLines.push(s) },
    env: {},
  }
  const code1 = await runCli(['derive', 'xhs', 'history', w.id, '--data-dir', root, '--json'], io)
  assert.equal(code1, 0, errLines.join(''))
  const hist = JSON.parse(outLines.join(''))
  assert.equal(hist.count, 1)
  assert.equal(hist.runs[0].id, 'run_cli_1')

  outLines.length = 0
  const exportDir = tmp('ws-fix-cli-out-')
  const code2 = await runCli(['derive', 'xhs', 'render', w.id, '--data-dir', root, '--out-dir', exportDir, '--no-png', '--json'], io)
  assert.equal(code2, 0, errLines.join(''))
  assert.equal(existsSync(join(exportDir, 'preview.html')), true)

  // I8: Antigravity app-entry 与 mcp-server 契约校验
  const appEntrySrc = readFileSync(join(REPO_ROOT, 'antigravity', 'app-entry.jsx'), 'utf8')
  assert.match(appEntrySrc, /VALID_MODULES\s*=\s*new Set\(\[[^\]]*'newspic'/)
  assert.match(appEntrySrc, /target\.workId/)

  const mcpSrc = readFileSync(join(REPO_ROOT, 'antigravity', 'mcp-server.mjs'), 'utf8')
  const agyRunSection = mcpSrc.slice(mcpSrc.indexOf("name: 'studio_agy_run'"), mcpSrc.indexOf("name: 'studio_api'"))
  assert.match(agyRunSection, /workId\s*:/)
})
