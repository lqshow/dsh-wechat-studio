import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createMcpRuntime, detectLegacyIsolatedData, invokeHandler, resolveAntigravityDataDir, sanitizeDownloadFilename } from '../antigravity/mcp-server.mjs'
import { detectAgyBinary, parseAgyModelsOutput, parseAgyStreamLine } from '../antigravity/agy-runner.mjs'
import { createAntigravityDownloader, parseContentDispositionFilename } from '../antigravity/download.mjs'
import { rewritePreviewFields } from '../antigravity/rewrite.mjs'
import { apiUrl, getApiBase, getApiTransport, getHostBridge, getHostKind, normalizeApiUrl, normalizeHtmlAssetUrls, resolveHtmlAssetUrls, setApiBase, setApiTransport, setHostBridge, setHostKind, wechatImageFetchUrl } from '../client/runtime.js'
import { createHandler } from '../src/host.js'
import { acquireJobLeaseSync, createJobOwner, disposeJobOwner, readActiveJobLeaseSync } from '../src/job-lease.js'
import { PREP_EMPTY } from '../src/prep.js'
import { dshHome, JsonStore, Store } from '../src/store.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

test('Antigravity 插件清单、MCP 配置与规则文件合法且与 package.json 版本一致', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const plugin = JSON.parse(readFileSync(join(ROOT, '.antigravity-plugin/plugin.json'), 'utf8'))
  const mcp = JSON.parse(readFileSync(join(ROOT, 'mcp_config.json'), 'utf8'))

  assert.equal(plugin.name, 'wechat-studio')
  assert.equal(plugin.author?.name, '林月半子')
  assert.equal(plugin.version, pkg.version)
  assert.equal(plugin.logo, 'icon.svg')
  assert.ok(existsSync(join(ROOT, plugin.logo)), 'logo file must exist')
  assert.ok(existsSync(join(ROOT, 'rules/AGENTS.md')), 'rules/AGENTS.md must exist')
  assert.ok(existsSync(join(ROOT, 'antigravity/studio-app.html')), 'antigravity/studio-app.html must exist')
  assert.equal(mcp.mcpServers.app.command, 'node')
  assert.deepEqual(mcp.mcpServers.app.args, ['${PLUGIN_ROOT}/antigravity/mcp-server.mjs'])
  assert.equal(mcp.mcpServers.app.tools.open_studio.eager, true)
})

test('resolveAntigravityDataDir 默认共享 DSH 工作区，支持 WECHAT_STUDIO_DATA_DIR 与 --data-dir 按需隔离', () => {
  assert.equal(
    resolveAntigravityDataDir({ env: { PLUGIN_DATA: '/tmp/agy-plugin-data' } }),
    join(dshHome(), 'wechat-studio'),
  )
  assert.equal(
    resolveAntigravityDataDir({ cliDataDir: '/tmp/cli-data', env: { PLUGIN_DATA: '/tmp/agy-plugin-data' } }),
    '/tmp/cli-data',
  )
  assert.equal(
    resolveAntigravityDataDir({
      cliDataDir: '/tmp/cli-data',
      env: { WECHAT_STUDIO_DATA_DIR: '/tmp/explicit-isolated', PLUGIN_DATA: '/tmp/agy-plugin-data' },
    }),
    '/tmp/explicit-isolated',
  )
})

test('detectLegacyIsolatedData 检测旧独立目录残留稿件与备稿并在升级切换到默认共享后提示', async () => {
  const sharedDir = await mkdtemp(join(tmpdir(), 'ws-shared-'))
  const legacyPluginData = await mkdtemp(join(tmpdir(), 'ws-legacy-plugin-'))
  try {
    mkdirSync(join(legacyPluginData, 'articles', 'a_old_1'), { recursive: true })
    writeFileSync(join(legacyPluginData, 'articles', 'a_old_1', 'article.json'), JSON.stringify({ id: 'a_old_1', title: '旧独立目录稿件' }))
    writeFileSync(join(legacyPluginData, 'prep.json'), JSON.stringify({ v: 1, notes: [{ id: 'n1', text: '旧纸条' }], bags: [] }))

    const found = detectLegacyIsolatedData(sharedDir, { PLUGIN_DATA: legacyPluginData })
    assert.equal(found.length, 1)
    assert.equal(found[0].dir, legacyPluginData)
    assert.equal(found[0].articles, 1)
    assert.equal(found[0].notes, 1)

    const runtime = await createMcpRuntime({ dataDir: sharedDir, env: { PLUGIN_DATA: legacyPluginData } })
    try {
      const boot = await runtime.handleRequest({ method: 'tools/call', params: { name: 'studio_bootstrap', arguments: {} } })
      assert.equal(boot.structuredContent.legacyIsolatedData.length, 1)
      assert.equal(boot.structuredContent.legacyIsolatedData[0].articles, 1)

      const opened = await runtime.handleRequest({ method: 'tools/call', params: { name: 'open_studio', arguments: {} } })
      assert.match(opened.content[0].text, /检测到历史独立目录中仍有数据/)
      assert.match(opened.content[0].text, /1 篇稿件/)
    } finally {
      await runtime.close()
    }
  } finally {
    await rm(sharedDir, { recursive: true, force: true })
    await rm(legacyPluginData, { recursive: true, force: true })
  }
})

test('rewritePreviewFields 只改写纯预览资源地址，严格保留稿件正文与可持久化内容', () => {
  const base = 'http://127.0.0.1:43210/tok/wechat-studio/'

  const statePayload = {
    current: {
      id: 'a1',
      title: '演示',
      blocks: [
        { id: 'b1', text: '![插图](wechat-studio/inline-diagrams/image?id=a1&asset=1)' },
        { id: 'b2', text: '<img src="wechat-studio/cover/image?id=a1&asset=2">' },
      ],
      articleImages: [
        { url: 'wechat-studio/cover/image?id=a1&asset=2', caption: '封面', kind: 'cover' },
      ],
    },
    markdown: '![插图](wechat-studio/inline-diagrams/image?id=a1&asset=1)',
  }
  const stateOut = rewritePreviewFields('state', statePayload, base)
  assert.equal(stateOut.current.blocks[0].text, statePayload.current.blocks[0].text)
  assert.equal(stateOut.current.blocks[1].text, statePayload.current.blocks[1].text)
  assert.equal(stateOut.current.articleImages[0].url, 'wechat-studio/cover/image?id=a1&asset=2')
  assert.equal(stateOut.markdown, statePayload.markdown)

  const stylesOut = rewritePreviewFields('inline-styles', {
    styles: [
      {
        id: 'custom-1',
        previewUrl: 'wechat-studio/inline-styles/preview?id=custom-1',
        styleReferenceUrl: 'wechat-studio/inline-styles/style-ref?id=custom-1',
        promptTemplate: '保留原文 wechat-studio/inline-styles/preview?id=custom-1 不改',
      },
    ],
  }, base)
  assert.equal(stylesOut.styles[0].previewUrl, `${base}inline-styles/preview?id=custom-1`)
  assert.equal(stylesOut.styles[0].styleReferenceUrl, `${base}inline-styles/style-ref?id=custom-1`)
  assert.equal(stylesOut.styles[0].promptTemplate, '保留原文 wechat-studio/inline-styles/preview?id=custom-1 不改')

  const prepUploadOut = rewritePreviewFields('prep/assets?name=shot.png', {
    assetId: 'p1',
    ext: 'png',
    url: 'wechat-studio/prep/assets?id=p1&ext=png',
  }, base)
  assert.equal(prepUploadOut.url, `${base}prep/assets?id=p1&ext=png`)

  const layoutOut = rewritePreviewFields('layout?id=a1', {
    html: '<section><img src="wechat-studio/inline-diagrams/image?id=a1&asset=1"><p>wechat-studio/plain-text</p></section>',
  }, base)
  assert.equal(
    layoutOut.html,
    `<section><img src="${base}inline-diagrams/image?id=a1&asset=1"><p>wechat-studio/plain-text</p></section>`,
  )
})

test('client/runtime.js 默认保持 DSH 相对路径与原生 fetch 行为完全不变', () => {
  try {
    assert.equal(getApiBase(), 'wechat-studio/')
    assert.equal(getApiTransport(), null)
    assert.equal(apiUrl('state'), 'wechat-studio/state')
    assert.equal(apiUrl('cover/image?id=1&asset=2'), 'wechat-studio/cover/image?id=1&asset=2')
    assert.equal(apiUrl('wechat-studio/cover/image?id=1'), 'wechat-studio/cover/image?id=1')
    assert.equal(apiUrl('https://res.cloudinary.com/demo/image.png'), 'https://res.cloudinary.com/demo/image.png')
    assert.equal(apiUrl('data:image/png;base64,AAA'), 'data:image/png;base64,AAA')
    const qpic = 'https://mmbiz.qpic.cn/mmbiz_png/demo/0?wx_fmt=png&from=appmsg'
    assert.equal(wechatImageFetchUrl(qpic), `wechat-studio/wechat-image?url=${encodeURIComponent(qpic)}`)
    assert.equal(wechatImageFetchUrl('https://res.cloudinary.com/demo/image.png'), 'https://res.cloudinary.com/demo/image.png')

    setApiBase('http://127.0.0.1:43210/abc/wechat-studio/')
    assert.equal(apiUrl('cover/image?id=1'), 'http://127.0.0.1:43210/abc/wechat-studio/cover/image?id=1')
    assert.equal(apiUrl('wechat-studio/prep/assets?id=x'), 'http://127.0.0.1:43210/abc/wechat-studio/prep/assets?id=x')
    assert.equal(wechatImageFetchUrl(qpic), `http://127.0.0.1:43210/abc/wechat-studio/wechat-image?url=${encodeURIComponent(qpic)}`)
    assert.equal(normalizeApiUrl('http://127.0.0.1:43210/abc/wechat-studio/cover/image?id=1'), 'wechat-studio/cover/image?id=1')

    const rawCardHtml = '<div class="cd-shot"><img src="wechat-studio/cover/image?id=a1&amp;asset=c1" alt="封面" /></div>'
    const renderedCardHtml = resolveHtmlAssetUrls(rawCardHtml)
    assert.equal(
      renderedCardHtml,
      '<div class="cd-shot"><img src="http://127.0.0.1:43210/abc/wechat-studio/cover/image?id=a1&amp;asset=c1" alt="封面" /></div>',
    )
    assert.equal(normalizeHtmlAssetUrls(renderedCardHtml), rawCardHtml)

    const fn = async () => ({})
    setApiTransport(fn)
    assert.equal(getApiTransport(), fn)
  } finally {
    setApiBase('')
    setApiTransport(null)
  }
})

test('双宿主共享同一工作区：独立选稿、跨进程任务互斥、死锁自动清理与正文版本冲突保护', async () => {
  const sharedDir = await mkdtemp(join(tmpdir(), 'ws-dual-host-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-dual-sel-'))
  const dshCtx = { get: name => (name === 'connection' ? { requestRejection: () => undefined } : null) }
  const dshStore = new Store(sharedDir)
  const dshPrepStore = new JsonStore(sharedDir, { file: 'prep.json', empty: PREP_EMPTY })
  const dshHandler = createHandler(dshCtx, { store: dshStore, prepStore: dshPrepStore, hostLabel: 'dsh' })
  const agyRuntime = await createMcpRuntime({ dataDir: sharedDir, env: { PLUGIN_DATA: pluginDataDir } })

  try {
    // 1. DSH 创建两篇稿件 A 和 B，并选中 A
    const createA = await invokeHandler(dshHandler, {
      method: 'POST',
      path: 'articles/new',
      body: { markdown: '# 稿件 A\n\n第一段原始正文。\n', titles: false },
    })
    assert.equal(createA.ok, true)
    const idA = createA.body.current.id

    const createB = await invokeHandler(dshHandler, {
      method: 'POST',
      path: 'articles/new',
      body: { markdown: '# 稿件 B\n\n这是第二篇稿件的正文。\n', titles: false },
    })
    assert.equal(createB.ok, true)
    const idB = createB.body.current.id

    await invokeHandler(dshHandler, { method: 'POST', path: 'articles/select', body: { id: idA } })

    // 2. Antigravity 直接看到 DSH 的两篇稿件，切换选中 B 后，DSH 仍停留在 A（互不抢焦点）
    const agySelB = await agyRuntime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'POST', path: 'articles/select', body: { id: idB } } },
    })
    assert.equal(agySelB.structuredContent.ok, true)
    assert.equal(agySelB.structuredContent.body.current.id, idB)

    const dshState = await invokeHandler(dshHandler, { method: 'GET', path: 'state' })
    assert.equal(dshState.body.current.id, idA)

    const agyState = await agyRuntime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
    })
    assert.equal(agyState.structuredContent.body.current.id, idB)

    // 2.1 在 Antigravity 对 B 执行全文替换，响应里的 current 必须仍是 B（不会跳回 DSH 的 A）
    const agyReplaceB = await agyRuntime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_api',
        arguments: {
          method: 'POST',
          path: 'block/replace-all',
          body: { id: idB, find: '第二篇稿件', replace: '稿件乙' },
        },
      },
    })
    assert.equal(agyReplaceB.structuredContent.ok, true)
    assert.equal(agyReplaceB.structuredContent.body.current.id, idB)
    assert.equal(agyReplaceB.structuredContent.body.replaced.count, 1)
    assert.match(agyReplaceB.structuredContent.body.current.blocks[0].text, /稿件乙/)
    const dshStillA = await invokeHandler(dshHandler, { method: 'GET', path: 'state' })
    assert.equal(dshStillA.body.current.id, idA)

    // 3. 跨宿主任务互斥：模拟 DSH 正在给稿件 A 生成封面，Antigravity 可见进行中状态且拒绝重复触发或删除
    const dshJobOwner = createJobOwner()
    const coverLease = acquireJobLeaseSync(sharedDir, idA, 'cover', {
      ownerId: dshJobOwner,
      host: 'dsh',
      label: '封面生成',
      kind: 'cover',
      jobId: 'run-live-1',
    })
    try {
      const agyDupCover = await agyRuntime.handleRequest({
        method: 'tools/call',
        params: { name: 'studio_api', arguments: { method: 'POST', path: 'cover/generate', body: { id: idA, style: 'classic' } } },
      })
      assert.equal(agyDupCover.structuredContent.status, 409)
      assert.equal(agyDupCover.structuredContent.body.code, 'CROSS_HOST_JOB_BUSY')
      assert.match(agyDupCover.structuredContent.body.error, /DSH.*封面生成/)

      const agyDelWhileCover = await agyRuntime.handleRequest({
        method: 'tools/call',
        params: { name: 'studio_api', arguments: { method: 'POST', path: 'articles/delete', body: { id: idA } } },
      })
      assert.equal(agyDelWhileCover.structuredContent.status, 409)

      await agyRuntime.handleRequest({
        method: 'tools/call',
        params: { name: 'studio_api', arguments: { method: 'POST', path: 'articles/select', body: { id: idA } } },
      })
      const agyStateA = await agyRuntime.handleRequest({
        method: 'tools/call',
        params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
      })
      assert.equal(agyStateA.structuredContent.body.current.coverJob?.remote, true)
      assert.equal(agyStateA.structuredContent.body.current.coverJob?.id, 'run-live-1')
    } finally {
      coverLease.release()
      disposeJobOwner(dshJobOwner)
    }

    // 4. 崩溃遗留租约自动恢复（死 PID 租约不阻塞）
    mkdirSync(join(sharedDir, '.jobs'), { recursive: true })
    writeFileSync(join(sharedDir, '.jobs', `${idA}.cover.json`), JSON.stringify({
      articleId: idA,
      scope: 'cover',
      jobId: 'dead-run',
      label: '封面生成',
      host: 'dsh',
      ownerId: 'dead-owner',
      pid: 99999999,
      startedAt: new Date().toISOString(),
      heartbeatAt: Date.now(),
    }))
    assert.equal(readActiveJobLeaseSync(sharedDir, idA, 'cover'), null)

    // 5. 跨端正文版本冲突：DSH 先改第 1 段，Antigravity 带旧 expectedText 保存时返回 409 且保留 DSH 新版本
    const blockId = dshState.body.current.blocks[0].id
    const originalText = dshState.body.current.blocks[0].text

    const dshEdit = await invokeHandler(dshHandler, {
      method: 'POST',
      path: 'block/update',
      body: { id: idA, blockId, text: 'DSH 已经先保存的新正文。', expectedText: originalText },
    })
    assert.equal(dshEdit.ok, true)

    const agyStaleEdit = await agyRuntime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_api',
        arguments: {
          method: 'POST',
          path: 'block/update',
          body: { id: idA, blockId, text: 'Antigravity 尚未提交的修改。', expectedText: originalText },
        },
      },
    })
    assert.equal(agyStaleEdit.structuredContent.ok, false)
    assert.equal(agyStaleEdit.structuredContent.status, 409)
    assert.match(agyStaleEdit.structuredContent.body.error, /新版本/)

    const verifyAfter = await invokeHandler(dshHandler, { method: 'GET', path: 'state' })
    assert.equal(verifyAfter.body.current.blocks[0].text, 'DSH 已经先保存的新正文。')
  } finally {
    dshHandler.dispose?.()
    await agyRuntime.close()
    await rm(sharedDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  }
})

test('job-lease 多进程竞争：两个独立 Node 进程同时抢锁与高频心跳互不误删，释放后可立即重试', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-lease-mp-'))
  const leaseModuleUrl = new URL('../src/job-lease.js', import.meta.url).href
  const workerScript = `
    import { acquireJobLeaseSync, readActiveJobLeaseSync } from ${JSON.stringify(leaseModuleUrl)}
    const [dir, host] = process.argv.slice(1)
    try {
      const handle = acquireJobLeaseSync(dir, 'a_race', 'cover', { host, label: '封面生成', heartbeatMs: 50 })
      process.stdout.write(JSON.stringify({ won: true, pid: process.pid, jobId: handle.lease.jobId }) + '\\n')
      await new Promise(r => setTimeout(r, 280))
      handle.release()
      process.stdout.write(JSON.stringify({ released: true }) + '\\n')
    } catch (err) {
      const seen = readActiveJobLeaseSync(dir, 'a_race', 'cover')
      process.stdout.write(JSON.stringify({ won: false, status: err.status, code: err.code, seenLive: Boolean(seen) }) + '\\n')
    }
  `
  const runWorker = host => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', workerScript, dir, host], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    child.stdout.on('data', c => { out += c.toString('utf8') })
    child.stderr.on('data', c => { err += c.toString('utf8') })
    child.once('error', reject)
    child.once('exit', code => {
      if (code !== 0) return reject(new Error(`worker ${host} exit ${code}: ${err}`))
      resolve(out.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)))
    })
  })

  try {
    // 并发启动两个独立进程抢同一把锁，同时父进程在心跳窗口内持续高频读取，验证绝不误删有效锁
    let sawCorruptDrop = false
    const poller = setInterval(() => {
      const active = readActiveJobLeaseSync(dir, 'a_race', 'cover')
      if (active && active.corrupt) sawCorruptDrop = true
    }, 15)
    const [r1, r2] = await Promise.all([runWorker('dsh'), runWorker('antigravity')])
    clearInterval(poller)

    const winners = [r1[0], r2[0]].filter(item => item.won)
    const losers = [r1[0], r2[0]].filter(item => !item.won)
    assert.equal(winners.length, 1, 'exactly one process must win the lease')
    assert.equal(losers.length, 1, 'the other process must be rejected with 409')
    assert.equal(losers[0].status, 409)
    assert.equal(losers[0].code, 'CROSS_HOST_JOB_BUSY')
    assert.equal(losers[0].seenLive, true)
    assert.equal(sawCorruptDrop, false)
    assert.equal(readActiveJobLeaseSync(dir, 'a_race', 'cover'), null, 'lease must be clean after winner releases')

    // 释放后可立即重新取锁
    const owner = createJobOwner()
    const next = acquireJobLeaseSync(dir, 'a_race', 'cover', { ownerId: owner, host: 'dsh', label: '封面生成' })
    next.release()
    disposeJobOwner(owner)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('job-lease 同机休眠/暂停恢复与双进程同时接管崩溃遗留锁均不误删有效锁', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-lease-reclaim-'))
  const leaseModuleUrl = new URL('../src/job-lease.js', import.meta.url).href

  try {
    // 场景 1：持锁进程存活但心跳已滞后超过 91 秒（模拟电脑休眠恢复或进程暂停），另一独立进程不得抢锁
    const holderScript = `
      import { readFileSync, writeFileSync } from 'node:fs'
      import { join } from 'node:path'
      import { acquireJobLeaseSync } from ${JSON.stringify(leaseModuleUrl)}
      const dir = process.argv[1]
      const handle = acquireJobLeaseSync(dir, 'a_sleep', 'cover', { host: 'dsh', label: '封面生成', heartbeatMs: 60_000 })
      // 人为将心跳拨回 120 秒前，模拟休眠恢复后心跳尚未刷新
      const file = join(dir, '.jobs', 'a_sleep.cover.json')
      const data = JSON.parse(readFileSync(file, 'utf8'))
      data.heartbeatAt = Date.now() - 120_000
      writeFileSync(file, JSON.stringify(data))
      process.stdout.write('READY\\n')
      process.stdin.resume()
      process.stdin.on('end', () => { handle.release(); process.exit(0) })
    `
    const holder = spawn(process.execPath, ['--input-type=module', '-e', holderScript, dir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    await new Promise((resolve, reject) => {
      let buf = ''
      holder.stdout.on('data', chunk => {
        buf += chunk.toString('utf8')
        if (buf.includes('READY')) resolve()
      })
      holder.once('error', reject)
      holder.once('exit', code => reject(new Error(`holder exited early: ${code}`)))
    })

    // 另一独立进程在持锁进程存活期间抢锁，必须返回 409
    const contenderScript = `
      import { acquireJobLeaseSync } from ${JSON.stringify(leaseModuleUrl)}
      const dir = process.argv[1]
      try {
        const h = acquireJobLeaseSync(dir, 'a_sleep', 'cover', { host: 'antigravity', label: '封面生成' })
        h.release()
        process.stdout.write(JSON.stringify({ won: true }))
      } catch (err) {
        process.stdout.write(JSON.stringify({ won: false, status: err.status, code: err.code }))
      }
    `
    const contenderOut = await new Promise((resolve, reject) => {
      const c = spawn(process.execPath, ['--input-type=module', '-e', contenderScript, dir], { stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      c.stdout.on('data', d => { out += d.toString('utf8') })
      c.stderr.on('data', d => { err += d.toString('utf8') })
      c.once('error', reject)
      c.once('exit', code => code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err)))
    })
    assert.equal(contenderOut.won, false)
    assert.equal(contenderOut.status, 409)
    assert.equal(contenderOut.code, 'CROSS_HOST_JOB_BUSY')

    // 结束持锁进程后立即恢复可抢锁
    holder.stdin.end()
    await new Promise(resolve => holder.once('exit', resolve))

    // 场景 2：预先写入一份崩溃遗留锁（死 PID），两个独立进程并发同时回收并接管，必须严格只有 1 个成功且新锁不被另一方误删
    mkdirSync(join(dir, '.jobs'), { recursive: true })
    writeFileSync(join(dir, '.jobs', 'a_crash.cover.json'), JSON.stringify({
      articleId: 'a_crash',
      scope: 'cover',
      jobId: 'dead-job',
      label: '封面生成',
      host: 'dsh',
      ownerId: 'dead-owner',
      pid: 99999999,
      startedAt: new Date(Date.now() - 10_000).toISOString(),
      heartbeatAt: Date.now() - 10_000,
    }))

    const takeoverScript = `
      import { existsSync } from 'node:fs'
      import { join } from 'node:path'
      import { acquireJobLeaseSync, readActiveJobLeaseSync } from ${JSON.stringify(leaseModuleUrl)}
      const [dir, host] = process.argv.slice(1)
      try {
        const handle = acquireJobLeaseSync(dir, 'a_crash', 'cover', { host, label: '封面生成', heartbeatMs: 60 })
        await new Promise(r => setTimeout(r, 220))
        const stillExists = existsSync(join(dir, '.jobs', 'a_crash.cover.json'))
        const current = readActiveJobLeaseSync(dir, 'a_crash', 'cover')
        const stillMine = current?.jobId === handle.lease.jobId && current?.pid === process.pid
        handle.release()
        process.stdout.write(JSON.stringify({ won: true, stillExists, stillMine }))
      } catch (err) {
        const current = readActiveJobLeaseSync(dir, 'a_crash', 'cover')
        process.stdout.write(JSON.stringify({ won: false, status: err.status, code: err.code, sawLiveWinner: Boolean(current) }))
      }
    `
    const runTakeover = host => new Promise((resolve, reject) => {
      const c = spawn(process.execPath, ['--input-type=module', '-e', takeoverScript, dir, host], { stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      c.stdout.on('data', d => { out += d.toString('utf8') })
      c.stderr.on('data', d => { err += d.toString('utf8') })
      c.once('error', reject)
      c.once('exit', code => code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err)))
    })

    const [t1, t2] = await Promise.all([runTakeover('dsh'), runTakeover('antigravity')])
    const winners = [t1, t2].filter(r => r.won)
    const losers = [t1, t2].filter(r => !r.won)
    assert.equal(winners.length, 1, 'exactly one process must reclaim and win the crashed lease')
    assert.equal(winners[0].stillExists, true, 'winner lease file must not be unlinked by loser')
    assert.equal(winners[0].stillMine, true, 'winner lease must still belong to winner before release')
    assert.equal(losers.length, 1)
    assert.equal(losers[0].status, 409)
    assert.equal(losers[0].code, 'CROSS_HOST_JOB_BUSY')
    assert.equal(losers[0].sawLiveWinner, true)
    assert.equal(readActiveJobLeaseSync(dir, 'a_crash', 'cover'), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('小红书异步生成初始化 store.update 失败时立即释放任务锁并允许重试', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-xhs-init-fail-'))
  const ctx = { get: name => (name === 'connection' ? { requestRejection: () => undefined } : null) }
  const store = new Store(dir)
  const prepStore = new JsonStore(dir, { file: 'prep.json', empty: PREP_EMPTY })
  const handler = createHandler(ctx, { store, prepStore, hostLabel: 'dsh' })
  try {
    const created = await invokeHandler(handler, {
      method: 'POST',
      path: 'articles/new',
      body: { markdown: '# 初始化失败清理验证\n\n第一段正文内容。\n', titles: false },
    })
    const articleId = created.body.current.id

    // 注入一次 store.update 失败，模拟工作区锁超时或磁盘异常
    const origUpdate = store.update.bind(store)
    let failOnce = true
    store.update = (...args) => {
      if (failOnce) {
        failOnce = false
        return Promise.reject(Object.assign(new Error('模拟磁盘写入失败'), { status: 500 }))
      }
      return origUpdate(...args)
    }

    const failed = await invokeHandler(handler, {
      method: 'POST',
      path: 'derive/generate',
      body: { id: articleId, platform: 'xhs', async: true },
    })
    assert.equal(failed.status, 500)
    assert.equal(readActiveJobLeaseSync(dir, articleId, 'xhs'), null, 'xhs lease must be released on init failure')

    const stateAfter = await invokeHandler(handler, { method: 'GET', path: 'state' })
    assert.equal(stateAfter.body.current.xhsJob, null, 'xhsJob progress must be cleared on init failure')

    // 确认可以重新获取租约并重试（未被永久锁死）
    const owner = createJobOwner()
    const retryLease = acquireJobLeaseSync(dir, articleId, 'xhs', { ownerId: owner, host: 'antigravity', label: '小红书图文生成' })
    retryLease.release()
    disposeJobOwner(owner)
  } finally {
    handler.dispose?.()
    await rm(dir, { recursive: true, force: true })
  }
})

test('createMcpRuntime：完整覆盖 MCP 协议、aux_pane/global 入口、GET/POST/PATCH 内存路由与 Token 桥接鉴权', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-agy-mcp-'))
  const runtime = await createMcpRuntime({ dataDir: dir })
  try {
    const init = await runtime.handleRequest({
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    })
    assert.equal(init.protocolVersion, '2025-06-18')
    assert.equal(init.serverInfo.name, 'wechat-studio')

    const { tools } = await runtime.handleRequest({ method: 'tools/list' })
    const openTool = tools.find(t => t.name === 'open_studio')
    const bootTool = tools.find(t => t.name === 'studio_bootstrap')
    const apiTool = tools.find(t => t.name === 'studio_api')
    assert.ok(openTool)
    assert.deepEqual(
      openTool._meta['com.google.antigravity/ui'].entrypoints.map(e => e.type),
      ['aux_pane', 'global'],
    )
    assert.deepEqual(bootTool._meta.ui.visibility, ['app'])
    assert.deepEqual(apiTool._meta.ui.visibility, ['app'])
    assert.deepEqual(apiTool.inputSchema.properties.method.enum, ['GET', 'POST', 'PATCH'])

    const { resources } = await runtime.handleRequest({ method: 'resources/list' })
    assert.equal(resources.length, 1)
    assert.equal(resources[0].uri, 'ui://wechat-studio/studio.html')
    assert.equal(resources[0].mimeType, 'text/html;profile=mcp-app')
    assert.ok(resources[0]._meta.ui.csp.resourceDomains.includes(runtime.bridge.origin))
    assert.ok(resources[0]._meta.ui.csp.connectDomains.includes(runtime.bridge.origin))

    const read = await runtime.handleRequest({
      method: 'resources/read',
      params: { uri: 'ui://wechat-studio/studio.html' },
    })
    assert.match(read.contents[0].text, /<!doctype html>/i)

    const boot = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_bootstrap', arguments: {} },
    })
    assert.equal(boot.structuredContent.previewBaseUrl, runtime.bridge.baseUrl)
    assert.equal(boot.structuredContent.dataDir, dir)

    // POST 创建稿件
    const created = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_api',
        arguments: {
          method: 'POST',
          path: 'articles/new',
          body: { markdown: '# Antigravity 集成验证\n\n第一段测试正文，确保读写完全正常。\n', titles: false },
        },
      },
    })
    assert.equal(created.structuredContent.ok, true)
    assert.equal(created.structuredContent.body.current.title, 'Antigravity 集成验证')

    // POST 新建备稿纸条 + PATCH 编辑备稿纸条
    const createdNote = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_api',
        arguments: {
          method: 'POST',
          path: 'prep/notes',
          body: { text: '初始备稿灵感' },
        },
      },
    })
    assert.equal(createdNote.structuredContent.ok, true)
    const noteId = createdNote.structuredContent.body.note.id

    const updatedNote = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_api',
        arguments: {
          method: 'PATCH',
          path: 'prep/notes/update',
          body: { id: noteId, text: '通过 PATCH 更新后的备稿灵感' },
        },
      },
    })
    assert.equal(updatedNote.structuredContent.ok, true)
    assert.equal(updatedNote.structuredContent.body.note.text, '通过 PATCH 更新后的备稿灵感')

    const ws = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_workspace', arguments: {} },
    })
    assert.equal(ws.structuredContent.dataDir, dir)
    assert.equal(ws.structuredContent.cliPath, join(ROOT, 'bin', 'wechat-studio.js'))
    assert.ok(ws.structuredContent.commandPrefix.includes('--data-dir'))

    // 使用 studio_workspace 返回的 cliPath 与 --data-dir 调用 CLI，写入直接同步到面板工作区
    const cliOut = await new Promise((resolve, reject) => {
      const cli = spawn(
        process.execPath,
        [ws.structuredContent.cliPath, 'prep', 'note', '来自 Antigravity CLI 的纸条', '--data-dir', ws.structuredContent.dataDir, '--json'],
        { env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] },
      )
      let out = ''
      let err = ''
      cli.stdout.on('data', c => { out += c.toString('utf8') })
      cli.stderr.on('data', c => { err += c.toString('utf8') })
      cli.once('error', reject)
      cli.once('exit', code => code === 0 ? resolve(out) : reject(new Error(`cli exit ${code}: ${err}`)))
    })
    assert.equal(JSON.parse(cliOut).ok, true)

    const prepRes = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'prep' } },
    })
    assert.ok(prepRes.structuredContent.body.notes.some(n => n.text === '来自 Antigravity CLI 的纸条'))

    const opened = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'open_studio', arguments: { module: 'prep' } },
    })
    assert.match(opened.content[0].text, /稿件 1 篇/)
    assert.match(opened.content[0].text, /备稿纸条 2 条/)
    assert.deepEqual(opened.structuredContent, { module: 'prep' })

    // Token 桥接服务：无 Token 或错 Token 拒绝，正确 Token 返回 200 且带 CORS 头
    const badRes = await fetch(`${runtime.bridge.origin}/wechat-studio/state`)
    assert.equal(badRes.status, 404)

    const optRes = await fetch(`${runtime.bridge.baseUrl}/wechat-studio/state`, { method: 'OPTIONS' })
    assert.equal(optRes.status, 204)
    assert.equal(optRes.headers.get('access-control-allow-origin'), '*')
    assert.match(optRes.headers.get('access-control-allow-methods') || '', /PATCH/)

    const okRes = await fetch(`${runtime.bridge.baseUrl}/wechat-studio/state`)
    assert.equal(okRes.status, 200)
    const stateJson = await okRes.json()
    assert.equal(stateJson.articles.length, 1)
    assert.equal(stateJson.current.title, 'Antigravity 集成验证')
  } finally {
    await runtime.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('antigravity/mcp-server.mjs 可作为独立 stdio 子进程启动并响应 JSON-RPC', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-agy-stdio-'))
  try {
    const child = spawn(process.execPath, [join(ROOT, 'antigravity/mcp-server.mjs'), '--data-dir', dir], {
      env: { ...process.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8') })
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8') })

    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n')
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'studio_bootstrap', arguments: {} } }) + '\n')
    child.stdin.end()

    const code = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', resolve)
    })
    assert.equal(code, 0, `unexpected exit code ${code}, stderr: ${stderr}`)
    const replies = stdout.trim().split('\n').map(line => JSON.parse(line))
    assert.equal(replies.length, 2)
    assert.equal(replies[0].id, 1)
    assert.equal(replies[0].result.serverInfo.name, 'wechat-studio')
    assert.equal(replies[1].id, 2)
    assert.equal(replies[1].result.structuredContent.dataDir, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('client/runtime.js 宿主类型与桥接默认值保持 DSH 零影响', () => {
  assert.equal(getHostKind(), 'dsh')
  assert.equal(getHostBridge(), null)
  try {
    setHostKind('antigravity')
    const bridge = { canSendMessage: () => true }
    setHostBridge(bridge)
    assert.equal(getHostKind(), 'antigravity')
    assert.equal(getHostBridge(), bridge)
  } finally {
    setHostKind('dsh')
    setHostBridge(null)
  }
  assert.equal(getHostKind(), 'dsh')
  assert.equal(getHostBridge(), null)
})

test('Antigravity 双轨模型配置完全隔离于 DSH，支持 studio_llm_config 与 studio_apply_edits', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-dual-data-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-agy-dual-plugin-'))
  // 模拟 DSH 已在共享目录写入了模型配置
  writeFileSync(
    join(dataDir, 'settings.json'),
    JSON.stringify({ model: { provider: 'deepseek', model: 'deepseek-chat' } }),
  )
  const cleanEnv = { PLUGIN_DATA: pluginDataDir }
  const runtime = await createMcpRuntime({ dataDir, env: cleanEnv })
  try {
    const { tools } = await runtime.handleRequest({ method: 'tools/list' })
    const llmTool = tools.find(t => t.name === 'studio_llm_config')
    const editsTool = tools.find(t => t.name === 'studio_apply_edits')
    assert.ok(llmTool)
    assert.deepEqual(llmTool._meta.ui.visibility, ['app'])
    assert.ok(editsTool)
    assert.equal(editsTool._meta, undefined, 'studio_apply_edits must be callable by the Antigravity model')

    // 1. 默认无 Key：不读取 DSH 的 deepseek-chat，返回 null（UI 显示「Antigravity 对话」）
    const boot = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_bootstrap', arguments: {} },
    })
    assert.equal(boot.structuredContent.llm.configured, false)
    assert.equal(boot.structuredContent.llm.source, 'none')

    const initialState = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
    })
    assert.equal(initialState.structuredContent.body.model, null)

    // Antigravity 侧 POST settings 传入 model 时不得篡改共享目录的 DSH settings.json.model
    const settingsRes = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_api',
        arguments: {
          method: 'POST',
          path: 'settings',
          body: { model: { provider: 'openai', model: 'hijack-model' } },
        },
      },
    })
    assert.equal(settingsRes.structuredContent.ok, true)
    const savedSettings = JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8'))
    assert.deepEqual(savedSettings.model, { provider: 'deepseek', model: 'deepseek-chat' })

    // 2. studio_llm_config：校验失败、保存直连 Key（0600 权限 + 脱敏）、保留原 Key 改模型、清除回退
    const badCfg = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_llm_config',
        arguments: { action: 'set', baseUrl: 'not-a-url', model: 'gpt-4o', apiKey: 'sk-test-1234567890' },
      },
    })
    assert.equal(badCfg.isError, true)

    const setCfg = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_llm_config',
        arguments: { action: 'set', baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-secret-99887766' },
      },
    })
    assert.equal(setCfg.isError, undefined)
    assert.equal(setCfg.structuredContent.configured, true)
    assert.equal(setCfg.structuredContent.model, 'gpt-4o-mini')
    assert.equal(setCfg.structuredContent.hasSavedKey, true)
    assert.ok(setCfg.structuredContent.apiKeyHint.includes('7766'))
    assert.ok(!setCfg.structuredContent.apiKeyHint.includes('secret'))

    const llmFile = join(pluginDataDir, 'antigravity-llm.json')
    assert.ok(existsSync(llmFile))
    if (process.platform !== 'win32') {
      assert.equal(statSync(llmFile).mode & 0o777, 0o600)
    }

    const directState = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
    })
    assert.equal(directState.structuredContent.body.model, 'gpt-4o-mini')

    // 留空 apiKey 更新模型名，应保留原密钥
    const updateModelOnly = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_llm_config',
        arguments: { action: 'set', baseUrl: 'https://api.example.com/v1', model: 'gemini-2.5-pro', apiKey: '' },
      },
    })
    assert.equal(updateModelOnly.structuredContent.configured, true)
    assert.equal(updateModelOnly.structuredContent.model, 'gemini-2.5-pro')

    // 清除直连配置后恢复对话协作模式（model 重新为 null），且 DSH settings.json 依然完好
    const cleared = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_llm_config', arguments: { action: 'clear' } },
    })
    assert.equal(cleared.structuredContent.configured, false)
    assert.equal(existsSync(llmFile), false)

    const afterClearState = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
    })
    assert.equal(afterClearState.structuredContent.body.model, null)
    assert.deepEqual(
      JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8')).model,
      { provider: 'deepseek', model: 'deepseek-chat' },
    )

    // 3. studio_apply_edits：新建稿件、乐观锁改段、冲突拦截与选定标题
    const created = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_edits',
        arguments: {
          action: 'new',
          markdown: '# 对话协作初稿\n\n第一段原始文案。\n\n第二段原始文案。\n',
        },
      },
    })
    assert.equal(created.isError, undefined)
    const articleId = created.structuredContent.articleId
    assert.ok(articleId)

    const curState = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
    })
    const firstBlock = curState.structuredContent.body.current.blocks.find(b => b.text.includes('第一段原始文案'))
    assert.ok(firstBlock)

    // 使用过期 expectedText 写回必须返回冲突错误，不覆盖正文
    const conflict = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_edits',
        arguments: {
          action: 'update_block',
          articleId,
          blockId: firstBlock.id,
          expectedText: '已经被改过的旧内容',
          text: '不应该写入的覆盖文本',
        },
      },
    })
    assert.equal(conflict.isError, true)
    assert.equal(conflict.structuredContent.status, 409)

    // 使用正确 expectedText 写回成功
    const updated = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_edits',
        arguments: {
          action: 'update_block',
          articleId,
          blockId: firstBlock.id,
          expectedText: firstBlock.text,
          text: '第一段经 Antigravity 对话协作润色后的文案。',
        },
      },
    })
    assert.equal(updated.isError, undefined)
    assert.equal(updated.structuredContent.ok, true)

    // pick_title 更新标题
    const picked = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_edits',
        arguments: {
          action: 'pick_title',
          articleId,
          text: '对话协作终稿标题',
        },
      },
    })
    assert.equal(picked.isError, undefined)
    assert.equal(picked.structuredContent.title, '对话协作终稿标题')

    const finalState = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
    })
    assert.equal(finalState.structuredContent.body.current.title, '对话协作终稿标题')
    assert.ok(
      finalState.structuredContent.body.current.blocks.some(b => b.text.includes('润色后的文案')),
    )
  } finally {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  }
})

test('零额外 Key 对话协作闭环：studio_get_prompt + studio_apply_result 覆盖小红书/单页重设计/串推/标题/横幅/副标题/去 AI 味/改稿，且无 Key 报错不泄露 DeepSeek Harness', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-collab-data-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-agy-collab-plugin-'))
  const runtime = await createMcpRuntime({ dataDir, env: { PLUGIN_DATA: pluginDataDir } })
  try {
    const { tools } = await runtime.handleRequest({ method: 'tools/list' })
    const getPromptTool = tools.find(t => t.name === 'studio_get_prompt')
    const applyResultTool = tools.find(t => t.name === 'studio_apply_result')
    assert.ok(getPromptTool)
    assert.ok(applyResultTool)
    assert.equal(getPromptTool._meta, undefined, 'studio_get_prompt must be callable by the Antigravity model')
    assert.equal(applyResultTool._meta, undefined, 'studio_apply_result must be callable by the Antigravity model')

    // 1. draft：免 Key 起草并落盘
    const draftPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'draft', params: { title: 'LLM Wiki 实测', brief: '整理 3 步沉淀流程与真实对比。' } } },
    })
    assert.equal(draftPrompt.isError, undefined)
    assert.match(draftPrompt.structuredContent.user, /LLM Wiki 实测/)

    const draftApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'draft',
          result: {
            markdown: [
              '# Karpathy 的 LLM Wiki 实测',
              '',
              '## 为什么传统笔记越记越乱',
              '',
              '很多人记了上千条笔记，最后根本找不到，因为缺少持续整理与交叉链接机制。',
              '',
              '## 三步跑通自动编译知识库',
              '',
              '第一步收集原始资料，第二步自动提炼概念卡片，第三步持续做增量修订和双向引用。',
            ].join('\n'),
          },
        },
      },
    })
    assert.equal(draftApplied.isError, undefined)
    const articleId = draftApplied.structuredContent.articleId
    assert.ok(articleId)

    // 验证未配直连 Key 时直接打后端 AI 路由会返回干净的 Antigravity 提示（不含 DeepSeek Harness）
    const noKeyDerive = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_api',
        arguments: { method: 'POST', path: 'derive/generate', body: { id: articleId, platform: 'thread', variant: 'jike' } },
      },
    })
    assert.equal(noKeyDerive.structuredContent.ok, false)
    assert.doesNotMatch(noKeyDerive.structuredContent.body.error || '', /DeepSeek Harness/)
    assert.match(noKeyDerive.structuredContent.body.error || '', /Antigravity/)

    // 2. titles：出标题候选
    const titlesPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'titles', articleId } },
    })
    assert.equal(titlesPrompt.isError, undefined)
    const titlesApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'titles',
          articleId,
          result: {
            titles: [
              { text: '把 LLM Wiki 做成产品后，我不再手动整理笔记了', hook: 'D' },
              { text: '传统笔记越记越乱？试试三步自动编译知识库', hook: 'B' },
            ],
            summary: '实测三步自动编译知识库流程。',
            recommendationReason: '更具体且直接点出实测收益',
          },
        },
      },
    })
    assert.equal(titlesApplied.isError, undefined)
    assert.equal(titlesApplied.structuredContent.count, 2)

    // 3. subtitles：生成小节英文副标题
    const subPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'subtitles', articleId } },
    })
    assert.equal(subPrompt.isError, undefined)
    assert.equal(subPrompt.structuredContent.sectionCount, 2)
    const subApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'subtitles',
          articleId,
          result: {
            subtitles: [
              { index: 1, subtitle: 'NOTE CHAOS · LINKING' },
              { index: 2, subtitle: 'THREE-STEP · AUTO COMPILE' },
            ],
          },
        },
      },
    })
    assert.equal(subApplied.isError, undefined)
    assert.equal(subApplied.structuredContent.updated, 2)

    // 4. banner：生成开头横幅规格
    const bannerPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'banner', articleId, params: { style: 'card' } } },
    })
    assert.equal(bannerPrompt.isError, undefined)
    const bannerApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'banner',
          articleId,
          params: { style: 'card' },
          result: {
            slug: 'llm-wiki',
            title: '开头横幅 · 标题卡 · LLM Wiki',
            style: 'card',
            card: {
              tag: '实测笔记',
              title: '三步跑通 LLM Wiki',
              sub: '从零散资料到自动维护的活知识库',
            },
          },
        },
      },
    })
    assert.equal(bannerApplied.isError, undefined)
    assert.equal(bannerApplied.structuredContent.style, 'card')

    // 5. chat：对话改稿并记录可撤销回执
    const chatPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'chat', articleId, params: { message: '把第 2 段写得更直接一点' } } },
    })
    assert.equal(chatPrompt.isError, undefined)
    const chatApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'chat',
          articleId,
          params: { message: '把第 2 段写得更直接一点' },
          result: {
            reply: '已把第 2 段收紧，直接点出检索和整理痛点。',
            ops: [{ op: 'rewrite', block: 2, text: '记了上千条笔记却总是找不到，核心原因在于只存不整理、缺少持续交叉链接。' }],
          },
        },
      },
    })
    assert.equal(chatApplied.isError, undefined)
    assert.equal(chatApplied.structuredContent.receipts.length, 1)

    // 6. fix_block：单段去 AI 味 + expectedText 冲突保护
    const stateBeforeFix = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
    })
    const targetBlock = stateBeforeFix.structuredContent.body.current.blocks[1]
    const fixPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'fix_block', articleId, params: { blockId: targetBlock.id } } },
    })
    assert.equal(fixPrompt.isError, undefined)

    const fixConflict = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'fix_block',
          articleId,
          params: { blockId: targetBlock.id, expectedText: '过期的原文' },
          result: { text: '不应该被覆盖写入。' },
        },
      },
    })
    assert.equal(fixConflict.isError, true)

    const fixApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'fix_block',
          articleId,
          params: { blockId: targetBlock.id, expectedText: targetBlock.text },
          result: { text: '上千条笔记翻不到，多半是因为平时只往里塞、从不做交叉整理。' },
        },
      },
    })
    assert.equal(fixApplied.isError, undefined)

    // 7. thread：串推生成并落盘
    const threadPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'thread', articleId, params: { variant: 'jike' } } },
    })
    assert.equal(threadPrompt.isError, undefined)
    const threadApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'thread',
          articleId,
          params: { variant: 'jike' },
          result: {
            posts: [
              { text: '把 Karpathy 的 LLM Wiki 跑了一遍，最大的变化是不用再手动维护目录了。' },
              { text: '传统笔记越记越乱，核心原因在于只存不整理、缺少持续交叉链接。' },
              { text: '核心就三步：原始资料入库 → 自动提炼概念卡片 → 增量修订和双向引用。' },
            ],
          },
        },
      },
    })
    assert.equal(threadApplied.isError, undefined, threadApplied.content?.[0]?.text)
    assert.equal(threadApplied.structuredContent.count, 3)

    // 8. xhs：完整小红书自由设计画布生成与写回 + 单页重设计（含冲突保护）
    const xhsPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'xhs', articleId, params: { designPrompt: '瑞士大字报 + 荧光笔' } } },
    })
    assert.equal(xhsPrompt.isError, undefined)
    assert.match(xhsPrompt.structuredContent.system, /studio_apply_result/)

    const xhsApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'xhs',
          articleId,
          params: { designPrompt: '瑞士大字报 + 荧光笔' },
          result: {
            title: '3步跑通自动知识库',
            body: '很多人记了上千条笔记却总是翻不到，核心原因在于平时只往里塞资料、从不做交叉整理。这次实测把 Karpathy 提到的 LLM Wiki 思路做成了一套自动化流程：第一步收集原始资料，第二步自动提炼概念卡片，第三步持续做增量修订和双向引用，让知识库自己长起来，告别手工归类。',
            tags: ['AI工具', '知识管理', '效率'],
            deckStyle: 'editorial',
            cards: [
              {
                kind: 'cover',
                kicker: '01 · COVER',
                heading: 'LLM Wiki 实测',
                html: '<div class="xhs-artboard"><h1>LLM Wiki 实测</h1><p>三步跑通自动编译知识库</p></div>',
              },
              {
                kind: 'steps',
                kicker: '02 · FLOW',
                heading: '三步自动维护',
                html: '<div class="xhs-artboard"><h2>三步自动维护</h2><p>资料入库、概念卡片、增量修订</p></div>',
              },
              {
                kind: 'compare',
                kicker: '03 · WHY',
                heading: '告别传统笔记混乱',
                html: '<div class="xhs-artboard"><h2>告别传统笔记混乱</h2><p>从只存不整理到持续交叉链接</p></div>',
              },
              {
                kind: 'list',
                kicker: '04 · TIPS',
                heading: '落地关键点',
                html: '<div class="xhs-artboard"><h2>落地关键点</h2><p>保留原始素材与双向引用</p></div>',
              },
              {
                kind: 'end',
                kicker: '05 · END',
                heading: '现在就试试',
                html: '<div class="xhs-artboard"><h2>现在就试试</h2><p>收藏备用</p></div>',
              },
            ],
          },
        },
      },
    })
    assert.equal(xhsApplied.isError, undefined)
    assert.equal(xhsApplied.structuredContent.cardCount, 5)

    const redesignPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_get_prompt',
        arguments: { task: 'xhs_redesign_card', articleId, params: { cardIndex: 1, cardPrompt: '强化三步编号层级' } },
      },
    })
    assert.equal(redesignPrompt.isError, undefined)
    const baseCardHash = redesignPrompt.structuredContent.baseCardHash
    assert.ok(baseCardHash)

    // 错误 baseCardHash 必须返回冲突
    const redesignConflict = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'xhs_redesign_card',
          articleId,
          params: { cardIndex: 1, baseCardHash: 'stale-hash' },
          result: { html: '<div class="xhs-artboard"><h2>冲突不应写入</h2></div>' },
        },
      },
    })
    assert.equal(redesignConflict.isError, true)

    // 正确 baseCardHash 写回成功
    const redesignApplied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'xhs_redesign_card',
          articleId,
          params: { cardIndex: 1, baseCardHash, cardPrompt: '强化三步编号层级' },
          result: {
            html: '<div class="xhs-artboard"><h2>01 / 02 / 03 自动编译流程</h2><p>结构化三步卡片</p></div>',
          },
        },
      },
    })
    assert.equal(redesignApplied.isError, undefined)

    // 验证最终工作台状态全部生效
    const finalState = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
    })
    const cur = finalState.structuredContent.body.current
    assert.equal(cur.titles.length, 2)
    assert.ok(cur.blocks.some(b => b.text.includes('NOTE CHAOS · LINKING')))
    assert.ok(cur.blocks.some(b => b.text.includes('只往里塞')))
    const xhsRecord = cur.derivatives.find(d => d.platform === 'xhs')
    const threadRecord = cur.derivatives.find(d => d.platform === 'thread')
    assert.equal(xhsRecord.payload.cards.length, 5)
    assert.match(xhsRecord.payload.cards[1].html, /01 \/ 02 \/ 03 自动编译流程/)
    assert.equal(threadRecord.payload.posts.length, 3)
  } finally {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  }
})

test('已打开的面板在没有发起协作的情况下同步另一 MCP 实例的写回', async t => {
  const { getState, setState, syncArticleChanges } = await import('../client/state.js')
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-pane-sync-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const pane = await createMcpRuntime({ dataDir, env: {} })
  const chat = await createMcpRuntime({ dataDir, env: {} })
  t.after(() => Promise.all([pane.close(), chat.close()]))
  const call = async (runtime, name, args) => {
    const result = await runtime.handleRequest({ method: 'tools/call', params: { name, arguments: args } })
    assert.ok(!result.isError, result.content?.[0]?.text)
    return result.structuredContent
  }
  const before = getState()
  const transport = getApiTransport()
  t.after(() => { setApiTransport(transport); setState(before) })
  setApiTransport(async path => {
    const response = await call(pane, 'studio_api', { method: 'GET', path })
    assert.equal(response.ok, true)
    return response.body
  })
  let revision = await syncArticleChanges(undefined, () => true)
  const { articleId } = await call(chat, 'studio_apply_result', {
    task: 'draft', result: { markdown: '# 对话新稿\n\n原始段落。' },
  })
  const sync = () => syncArticleChanges(revision, () => true)
  revision = await sync()
  const current = getState().data.current
  assert.equal(current.id, articleId)
  const block = current.blocks.find(item => item.text === '原始段落。')
  setState({ editing: block.id })
  await call(chat, 'studio_apply_edits', {
    action: 'update_block', articleId, blockId: block.id, expectedText: block.text, text: '对话写回的新段落。',
  })
  // 隐藏或卸载期间到达的响应不能消耗版本，恢复后仍可同步。
  assert.equal(await syncArticleChanges(revision, () => false), revision)
  assert.equal(getState().data.current, current)
  revision = await sync()
  assert.equal(getState().data.current.blocks.find(b => b.id === block.id).text, '对话写回的新段落。')
  assert.equal(getState().editing, block.id)
  const synced = getState()
  assert.equal(await sync(), revision)
  assert.equal(getState(), synced)
  assert.equal(synced.collabWatch, null)
})

test('回归 Bug 1 & 2：update_block 漏传或空 text 严禁删段；连续新建 A/B 后省略 articleId 命中 Antigravity 选稿 B', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug12-data-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug12-plugin-'))
  const runtime = await createMcpRuntime({ dataDir, env: { PLUGIN_DATA: pluginDataDir } })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  })

  const createA = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_apply_edits', arguments: { action: 'new', markdown: '# 稿件 A\n\n这是稿件 A 的第一段。' } },
  })
  const createB = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_apply_edits', arguments: { action: 'new', markdown: '# 稿件 B\n\n这是稿件 B 的第一段。' } },
  })
  assert.equal(createA.isError, undefined)
  assert.equal(createB.isError, undefined)
  const idA = createA.structuredContent.articleId
  const idB = createB.structuredContent.articleId
  assert.notEqual(idA, idB)

  // Bug 1：update_block 漏传 text 或传空白字符串必须拒绝，原段落完好保留
  const stateBefore = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  const blockB = stateBefore.structuredContent.body.current.blocks[0]
  assert.equal(stateBefore.structuredContent.body.current.id, idB)

  const omitted = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_apply_edits', arguments: { action: 'update_block', articleId: idB, blockId: blockB.id } },
  })
  assert.equal(omitted.isError, true)
  const blank = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_apply_edits', arguments: { action: 'update_block', articleId: idB, blockId: blockB.id, text: '   ' } },
  })
  assert.equal(blank.isError, true)

  const stateAfterBadEdit = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  assert.equal(stateAfterBadEdit.structuredContent.body.current.blocks.length, 1)
  assert.equal(stateAfterBadEdit.structuredContent.body.current.blocks[0].text, '这是稿件 B 的第一段。')

  // Bug 2：省略 articleId 时必须命中 Antigravity 当前选稿 B（而非共享 state.currentId 指向的 A）
  const promptTitles = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'titles' } },
  })
  assert.equal(promptTitles.isError, undefined)
  assert.equal(promptTitles.structuredContent.articleId, idB)
  assert.match(promptTitles.structuredContent.user, /稿件 B/)

  const appliedTitles = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'titles',
        result: { titles: [{ text: '给稿件 B 的新标题', hook: 'C' }] },
      },
    },
  })
  assert.equal(appliedTitles.isError, undefined)
  assert.equal(appliedTitles.structuredContent.articleId, idB)

  const disk = await runtime.store.read()
  assert.equal(disk.articles.find(a => a.id === idA).titles.length, 0)
  assert.equal(disk.articles.find(a => a.id === idB).titles[0].text, '给稿件 B 的新标题')
})

test('回归 Bug 3 & 5：chat/fix_all 并发编辑冲突保护，且协作写回遵守跨宿主后台任务互斥', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug35-data-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug35-plugin-'))
  const runtime = await createMcpRuntime({ dataDir, env: { PLUGIN_DATA: pluginDataDir } })
  const dshOwner = createJobOwner('dsh-other')
  t.after(async () => {
    disposeJobOwner(dshOwner)
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  })

  const created = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: { action: 'new', markdown: '# 冲突保护测试\n\n第一段原话。\n\n第二段原话。' },
    },
  })
  const articleId = created.structuredContent.articleId
  const cur = (await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })).structuredContent.body.current
  const firstBlock = cur.blocks[0]

  // 1. chat：对话先读取旧稿，用户随后手动保存第一段，对话提交旧稿 chat（即使未回传 baseVersion）必须被 409 拒绝
  const chatPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'chat', articleId, params: { message: '润色第一段' } } },
  })
  assert.ok(chatPrompt.structuredContent.baseVersion)

  const manualEdit = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: { method: 'POST', path: 'block/update', body: { id: articleId, blockId: firstBlock.id, text: '用户刚刚保存的新第一段。' } },
    },
  })
  assert.equal(manualEdit.structuredContent.ok, true)

  const staleChat = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'chat',
        articleId,
        params: { message: '润色第一段' },
        result: { reply: '改好了', ops: [{ op: 'rewrite', block: 1, text: '旧稿生成的覆盖文本' }] },
      },
    },
  })
  assert.equal(staleChat.isError, true)
  assert.match(staleChat.content[0].text, /修改|调整顺序/)
  const afterStaleChat = (await runtime.store.read()).articles.find(a => a.id === articleId)
  assert.equal(afterStaleChat.blocks[0].text, '用户刚刚保存的新第一段。')

  // 2. fix_all：标红后读取提示词，期间插入新段落导致段号偏移，提交 fix_all 必须被拒绝
  await runtime.store.update(state => {
    const a = state.articles.find(x => x.id === articleId)
    a.blocks[0].check = { status: 'flag', score: 0.9 }
  })
  const fixAllPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'fix_all', articleId } },
  })
  assert.equal(fixAllPrompt.isError, undefined)
  assert.ok(fixAllPrompt.structuredContent.baseVersion)

  await runtime.store.update(state => {
    const a = state.articles.find(x => x.id === articleId)
    a.blocks.unshift({ id: 'b_inserted', text: '用户中途插在最前面的新段落。', check: null })
  })
  const staleFixAll = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'fix_all',
        articleId,
        result: { paragraphs: [{ block: 1, text: '错位覆盖到新插段落的文字' }] },
      },
    },
  })
  assert.equal(staleFixAll.isError, true)
  assert.match(staleFixAll.content[0].text, /修改|调整顺序/)
  assert.equal(
    (await runtime.store.read()).articles.find(a => a.id === articleId).blocks[0].text,
    '用户中途插在最前面的新段落。',
  )

  // 3. Bug 5：另一个宿主正在跑 pipeline 后台任务时，studio_apply_result(chat / titles) 必须拒绝
  const lease = acquireJobLeaseSync(dataDir, articleId, 'pipeline', {
    ownerId: dshOwner,
    host: 'dsh',
    label: '对话改稿',
    kind: 'chat',
  })
  try {
    const freshChatPrompt = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_get_prompt', arguments: { task: 'chat', articleId, params: { message: '小改一下' } } },
    })
    const blockedChat = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'chat',
          articleId,
          params: { message: '小改一下', baseVersion: freshChatPrompt.structuredContent.baseVersion },
          result: { reply: '改好了', ops: [{ op: 'rewrite', block: 1, text: '不应写入' }] },
        },
      },
    })
    assert.equal(blockedChat.isError, true)
    assert.match(blockedChat.content[0].text, /DSH|正在/)
  } finally {
    lease.release()
  }
})

test('回归 Bug 4：独立 stdio 子进程在发送 open_studio 后立刻关闭 stdin 仍完整输出响应', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug4-data-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))

  const child = spawn(process.execPath, [join(ROOT, 'antigravity/mcp-server.mjs'), '--data-dir', dataDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk.toString('utf8') })
  child.stderr.on('data', chunk => { stderr += chunk.toString('utf8') })

  const req = JSON.stringify({
    jsonrpc: '2.0',
    id: 42,
    method: 'tools/call',
    params: { name: 'open_studio', arguments: {} },
  })
  child.stdin.end(req + '\n')

  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`stdio 子进程超时未退出；stderr=${stderr}`))
    }, 10_000)
    child.once('exit', exitCode => {
      clearTimeout(timer)
      resolve(exitCode)
    })
  })
  assert.equal(code, 0, `stderr=${stderr}`)
  assert.ok(stdout.trim().length > 0, '关闭 stdin 后在途请求响应不应被吞掉')
  const parsed = JSON.parse(stdout.trim().split('\n').at(-1))
  assert.equal(parsed.id, 42)
  assert.match(parsed.result.content[0].text, /公众号成稿台/)
})

test('回归 Bug 6 & 7：小红书参考图与目标版本在协作中完整保留；旧母稿派生的串推与小红书正确标为过期', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug67-data-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug67-plugin-'))
  const runtime = await createMcpRuntime({ dataDir, env: { PLUGIN_DATA: pluginDataDir } })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  })

  const created = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: {
        action: 'new',
        markdown: '# 派生与参考图测试\n\n第一段用于测试参考图传递与旧母稿过期检测。\n\n第二段补充更多细节与结论。',
      },
    },
  })
  const articleId = created.structuredContent.articleId
  const tinyPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='

  // 1. 通过 studio_api 暂存参考图，再通过 studio_get_prompt(xhs) 获取带 MCP image 块的提示词
  const staged = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: { method: 'POST', path: 'collab/refs', body: { referenceImages: [tinyPngDataUrl] } },
    },
  })
  assert.equal(staged.structuredContent.ok, true)
  const refToken = staged.structuredContent.body.refToken
  assert.ok(refToken)

  const xhsPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_get_prompt',
      arguments: { task: 'xhs', articleId, params: { designPrompt: '手账风格', refToken } },
    },
  })
  assert.equal(xhsPrompt.isError, undefined)
  assert.equal(xhsPrompt.structuredContent.referenceImageCount, 1)
  assert.ok(xhsPrompt.content.some(block => block.type === 'image' && block.mimeType === 'image/png'))
  const oldSourceHash = xhsPrompt.structuredContent.sourceHash
  assert.ok(oldSourceHash)

  // 同时先取一份旧母稿的 thread 提示词
  const threadPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'thread', articleId, params: { variant: 'jike' } } },
  })
  assert.equal(threadPrompt.structuredContent.sourceHash, oldSourceHash)

  // 2. 在模型写回前，用户修改了母稿正文
  const cur = (await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })).structuredContent.body.current
  await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: { method: 'POST', path: 'block/update', body: { id: articleId, blockId: cur.blocks[0].id, text: '母稿已经被用户改成全新内容。' } },
    },
  })

  // 3. 模型提交基于旧母稿生成的 thread 与 xhs（即使未手工回传 sourceHash，也会用快照里的旧 hash）
  const threadApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'thread',
        articleId,
        params: { variant: 'jike' },
        result: {
          posts: [
            { text: '旧母稿生成的串推第一条，记录参考图与过期检测核心要点。' },
            { text: '旧母稿生成的串推第二条，补充方法与关键步骤说明。' },
            { text: '旧母稿生成的串推第三条，收尾总结与欢迎交流。' },
          ],
        },
      },
    },
  })
  assert.equal(threadApplied.isError, undefined, threadApplied.content?.[0]?.text)

  const makeCards = label => [
    { kind: 'cover', heading: `${label}封面`, points: ['要点一'], html: `<div class="xhs-artboard"><h1>${label}封面</h1></div>` },
    { kind: 'list', heading: '相同内容页', points: ['一致正文'], html: '<div class="xhs-artboard"><h2>相同内容页</h2><p>两版内容一致</p></div>' },
    { kind: 'list', heading: `${label}第三页`, points: ['要点三'], html: `<div class="xhs-artboard"><h2>${label}三</h2></div>` },
    { kind: 'list', heading: `${label}第四页`, points: ['要点四'], html: `<div class="xhs-artboard"><h2>${label}四</h2></div>` },
    { kind: 'end', heading: `${label}收尾`, points: ['收藏'], html: `<div class="xhs-artboard"><h2>${label}收尾</h2></div>` },
  ]
  const xhsRun1 = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'xhs',
        articleId,
        params: { designPrompt: '手账风格' },
        result: {
          title: '第一版卡片',
          body: '这是一套第一版小红书自由设计卡片，用来验证旧母稿过期检测与参考图透传。',
          tags: ['实测', '笔记', '方法'],
          deckStyle: 'editorial',
          cards: makeCards('第一版'),
        },
      },
    },
  })
  assert.equal(xhsRun1.isError, undefined, xhsRun1.content?.[0]?.text)
  const run1Id = xhsRun1.structuredContent.runId

  const stateAfterStale = (await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })).structuredContent.body.current
  const threadView = stateAfterStale.derivatives.find(d => d.platform === 'thread')
  const xhsView = stateAfterStale.derivatives.find(d => d.platform === 'xhs')
  assert.equal(threadView.stale, true, '基于旧母稿生成的串推必须标为 stale')
  assert.equal(xhsView.stale, true, '基于旧母稿生成的小红书卡片必须标为 stale')
  assert.equal(xhsView.referenceImageCount, 1)

  // 4. 再生成第二版小红书（两版第 2 页内容完全相同以验证 runId 精准定位），然后对第一版发起单页重设计
  const xhsRun2 = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'xhs',
        articleId,
        params: { designPrompt: '工程风格' },
        result: {
          title: '第二版卡片',
          body: '这是一套第二版小红书自由设计卡片，用来验证重设计单页按版本精准写回。',
          tags: ['实测', '工程', '复盘'],
          deckStyle: 'tech',
          cards: makeCards('第二版'),
        },
      },
    },
  })
  const run2Id = xhsRun2.structuredContent.runId
  assert.notEqual(run1Id, run2Id)

  // 当前激活的是 run2，但协作请求明确指定重设计 run1 的第 2 页（带参考图）
  const redesignPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_get_prompt',
      arguments: {
        task: 'xhs_redesign_card',
        articleId,
        params: { cardIndex: 1, runId: run1Id, cardPrompt: '改成双栏布局', refToken },
      },
    },
  })
  assert.equal(redesignPrompt.isError, undefined)
  assert.equal(redesignPrompt.structuredContent.runId, run1Id)
  assert.ok(redesignPrompt.content.some(block => block.type === 'image' && block.mimeType === 'image/png'))

  const redesignApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'xhs_redesign_card',
        articleId,
        params: {
          cardIndex: 1,
          runId: run1Id,
          baseCardHash: redesignPrompt.structuredContent.baseCardHash,
          cardPrompt: '改成双栏布局',
        },
        result: { html: '<div class="xhs-artboard"><h2>只属于第一版的双栏重设计</h2></div>' },
      },
    },
  })
  assert.equal(redesignApplied.isError, undefined)
  assert.equal(redesignApplied.structuredContent.runId, run1Id)

  const stored = (await runtime.store.read()).articles.find(a => a.id === articleId)
  const storedRun1 = stored.xhsRuns.find(r => r.id === run1Id)
  const storedRun2 = stored.xhsRuns.find(r => r.id === run2Id)
  assert.match(storedRun1.payload.cards[1].html, /只属于第一版的双栏重设计/)
  assert.match(storedRun2.payload.cards[1].html, /两版内容一致/, '未选中的第二版卡片绝不能被误改')
  assert.equal(stored.derivatives.xhs.id, run2Id, '当前激活版本仍保持为第二版')
})

test('回归 Bug 8 & 9：collabWatch 不因无关编辑误报完成，仅在对应协作写回后结束；英文副标题走专用 subtasks 协作工具', async t => {
  const { act, generateDerivative, getState, redesignXhsCard, refresh, setState, stopCollabWatch } = await import('../client/state.js')
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug89-data-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-agy-bug89-plugin-'))
  const runtime = await createMcpRuntime({ dataDir, env: { PLUGIN_DATA: pluginDataDir } })

  const prevHostKind = getHostKind()
  const prevBridge = getHostBridge()
  const prevTransport = getApiTransport()
  const prevSnap = getState()

  t.after(async () => {
    stopCollabWatch()
    setHostKind(prevHostKind)
    setHostBridge(prevBridge)
    setApiTransport(prevTransport)
    setState(prevSnap)
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  })

  const sentMessages = []
  setHostKind('antigravity')
  setHostBridge({
    canSendMessage: () => true,
    async sendMessage(text, opts = {}) {
      sentMessages.push({ text, opts })
      return { sent: true, copied: false }
    },
  })
  setApiTransport(async (path, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase()
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body
    const res = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method, path, ...(body !== undefined ? { body } : {}) } },
    })
    assert.equal(res.structuredContent.ok, true, res.structuredContent?.body?.error)
    return res.structuredContent.body
  })

  await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: { action: 'new', markdown: '# 协作完成判定测试\n\n## 第一小节\n\n原始正文内容。' },
    },
  })
  await refresh()
  const articleId = getState().data.current.id
  const blockId = getState().data.current.blocks.find(b => b.text.includes('原始正文')).id

  // Bug 9：英文副标题入口必须走 headings/subtitles -> studio_get_prompt(task: "subtitles")
  const subOk = await act('headings/subtitles', { id: articleId })
  assert.equal(subOk, true)
  assert.equal(sentMessages.length, 1)
  assert.match(sentMessages[0].text, /studio_get_prompt/)
  assert.match(sentMessages[0].text, /"task":"subtitles"/)
  assert.doesNotMatch(sentMessages[0].text, /studio_workspace/)
  assert.equal(getState().collabWatch?.task, 'subtitles')

  // Bug 8：等待协作期间用户自己保存正文，或新建另一篇稿件，均不得误报“协作已完成”
  await act('block/update', { id: articleId, blockId, text: '用户自己在等待期间改了一句。' })
  assert.ok(getState().collabWatch, '用户手动保存正文不应提前结束 collabWatch')
  assert.notEqual(getState().toast?.text, '已同步 Antigravity 完成的「生成小节英文副标题」')

  await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_apply_edits', arguments: { action: 'new', markdown: '# 另一篇无关稿件\n\n不影响前一篇等待。' } },
  })
  await refresh()
  assert.ok(getState().collabWatch, '新建另一篇稿件不应误报协作已完成')

  // 切回原稿并真正通过 studio_apply_result 完成 subtitles，此时才应结束等待并提示完成
  // 写回必须有版本基线，所以和真实流程一样先读提示词
  await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'subtitles', articleId } },
  })
  await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'subtitles',
        articleId,
        result: { subtitles: [{ heading: '第一小节', subtitle: 'FIRST SECTION' }] },
      },
    },
  })
  await refresh()
  assert.equal(getState().collabWatch, null, '对应协作任务真实写回后应结束等待')
  assert.equal(getState().toast?.text, '已同步 Antigravity 完成的「生成小节英文副标题」')

  // Bug 6 客户端透传验证：generateDerivative(xhs) 与 redesignXhsCard 在协作模式下均传递 refToken、runId 与 images
  const tinyPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
  await generateDerivative({ id: articleId, platform: 'xhs', designPrompt: '黑胶风', referenceImages: [tinyPngDataUrl] })
  const xhsMsg = sentMessages.at(-1)
  assert.match(xhsMsg.text, /"refToken":/)
  assert.equal(xhsMsg.opts.images?.length, 1)
  stopCollabWatch()

  await redesignXhsCard({
    id: articleId,
    cardIndex: 2,
    cardPrompt: '加大留白',
    runId: 'xr_target_99',
    baseCardHash: 'hash_abc',
    referenceImages: [tinyPngDataUrl],
  })
  const redesignMsg = sentMessages.at(-1)
  assert.match(redesignMsg.text, /"runId":"xr_target_99"/)
  assert.match(redesignMsg.text, /"refToken":/)
  assert.equal(redesignMsg.opts.images?.length, 1)
  stopCollabWatch()
})

test('零文本 Key 两段协作：封面填词自动触发已配生图 Key 出图、无生图 Key 本地导图裁切入库、正文插图分析协作与前端路由', async t => {
  const { PNG } = await import('pngjs')
  const { updateSettings } = await import('../src/settings.js')
  const { isPersonSegmentSlot, PERSON_SEGMENTS } = await import('../src/cover-persona.js')
  const { act, getState, refresh, setState, stopCollabWatch } = await import('../client/state.js')

  const makePng = (width = 480, height = 240) => {
    const png = new PNG({ width, height })
    for (let i = 0; i < png.data.length; i += 4) {
      png.data[i] = 28
      png.data[i + 1] = 74
      png.data[i + 2] = 62
      png.data[i + 3] = 255
    }
    return PNG.sync.write(png)
  }
  const samplePng = makePng()

  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-cover-collab-data-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-agy-cover-collab-plugin-'))
  const arkCalls = []
  const fetchImpl = async (url, init) => {
    arkCalls.push({ url: String(url), body: JSON.parse(String(init?.body || '{}')) })
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      async json() {
        return { data: [{ b64_json: samplePng.toString('base64') }] }
      },
    }
  }
  await updateSettings(dataDir, { coverProvider: 'ark', arkKey: 'ark-test-key' })
  const runtime = await createMcpRuntime({ dataDir, fetchImpl, env: { PLUGIN_DATA: pluginDataDir } })

  const prevHostKind = getHostKind()
  const prevBridge = getHostBridge()
  const prevTransport = getApiTransport()
  const prevSnap = getState()
  t.after(async () => {
    stopCollabWatch()
    setHostKind(prevHostKind)
    setHostBridge(prevBridge)
    setApiTransport(prevTransport)
    setState(prevSnap)
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  })

  const sentMessages = []
  setHostKind('antigravity')
  setHostBridge({
    canSendMessage: () => true,
    async sendMessage(text, opts = {}) {
      sentMessages.push({ text, opts })
      return { sent: true, copied: false }
    },
  })
  setApiTransport(async (path, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase()
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body
    const res = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method, path, ...(body !== undefined ? { body } : {}) } },
    })
    assert.equal(res.structuredContent.ok, true, res.structuredContent?.body?.error)
    return res.structuredContent.body
  })

  const created = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: {
        action: 'new',
        markdown: '# 两段式封面与插图协作实测\n\n第一段介绍把文本模型填词与生图 API 出图拆开的核心思路。\n\n第二段对比传统单步阻塞流程与两段协作的差异。',
      },
    },
  })
  const articleId = created.structuredContent.articleId
  await refresh()

  // 1. 前端在 Antigravity 无文本直连 Key 模式下点击「生成封面」与「分析正文」，应走协作路由而非报无 Key 错误
  const coverAct = await act('cover/generate', { id: articleId, style: 'classic', resolution: '2K', count: 1, format: 'png' })
  assert.equal(coverAct, true)
  assert.match(sentMessages.at(-1).text, /"task":"cover"/)
  assert.equal(getState().collabWatch?.task, 'cover')
  stopCollabWatch()

  const diagAct = await act('inline-diagrams/analyze', { id: articleId })
  assert.equal(diagAct, true)
  assert.match(sentMessages.at(-1).text, /"task":"inline_diagrams"/)
  assert.equal(getState().collabWatch?.task, 'inline_diagrams')
  stopCollabWatch()

  // 2. 封面两段协作：studio_get_prompt(cover) -> 校验拦截非法槽位 -> 合法槽位触发后端自动调火山方舟出图
  const coverPromptRes = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_get_prompt',
      arguments: { task: 'cover', articleId, params: { style: 'classic', resolution: '2K', count: 1, format: 'png' } },
    },
  })
  assert.equal(coverPromptRes.isError, undefined, coverPromptRes.content?.[0]?.text)
  assert.equal(coverPromptRes.structuredContent.hasImageKey, true)
  const slots = coverPromptRes.structuredContent.slots
  assert.ok(Array.isArray(slots) && slots.length > 0)

  const badCover = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: { task: 'cover', articleId, result: { values: ['不够数量'] } },
    },
  })
  assert.equal(badCover.isError, true)
  assert.match(badCover.content[0].text, /校验未通过/)

  const personKey = Object.keys(PERSON_SEGMENTS)[0]
  const validValues = slots.map((name, idx) => (isPersonSegmentSlot(name) ? personKey : `简洁测试短语${idx + 1}`))
  const appliedCover = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'cover',
        articleId,
        params: { style: 'classic', resolution: '2K', count: 1, format: 'png' },
        result: { values: validValues },
      },
    },
  })
  assert.equal(appliedCover.isError, undefined, appliedCover.content?.[0]?.text)
  assert.ok(appliedCover.structuredContent.prompt.includes('简洁测试短语1'))
  assert.equal(appliedCover.structuredContent.generatedCount, 1)
  assert.equal(appliedCover.structuredContent.status, 'succeeded')

  // 写回返回瞬间封面必须已完成落盘并释放任务锁（防止 agy -p 短生命周期 MCP 子进程提前退出导致封面「已中断」）
  const afterCover = (await runtime.store.read()).articles.find(item => item.id === articleId)
  assert.ok(afterCover?.cover?.id, 'studio_apply_result(cover) 返回时封面应已完成落盘')
  assert.equal(afterCover.coverRuns?.at(-1)?.status, 'succeeded')
  assert.equal(readActiveJobLeaseSync(dataDir, articleId, 'cover'), null)
  assert.equal(arkCalls.length, 1)
  assert.ok(arkCalls[0].body.prompt.includes('简洁测试短语1'))
  assert.equal(existsSync(join(dataDir, 'covers', `${afterCover.cover.id}.png`)), true)

  // 3. 无生图 Key 兜底：dryRun 输出合规提示词 + cover_image 直接裁切本地 PNG 入库
  await updateSettings(dataDir, { arkKey: '' })
  const noKeyPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'cover', articleId, params: { style: 'classic' } } },
  })
  assert.equal(noKeyPrompt.structuredContent.hasImageKey, false)
  assert.match(noKeyPrompt.structuredContent.applyHint, /cover_image/)

  const dryRunRes = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: { task: 'cover', articleId, params: { style: 'classic', dryRun: true }, result: { values: validValues } },
    },
  })
  assert.equal(dryRunRes.isError, undefined, dryRunRes.content?.[0]?.text)
  assert.equal(dryRunRes.structuredContent.dryRun, true)
  assert.ok(dryRunRes.structuredContent.prompt.includes('简洁测试短语1'))

  const localPngPath = join(dataDir, 'local-generated-cover.png')
  writeFileSync(localPngPath, samplePng)
  const importedCover = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'cover_image',
        articleId,
        params: { style: 'classic' },
        result: { filePath: localPngPath, prompt: dryRunRes.structuredContent.prompt },
      },
    },
  })
  assert.equal(importedCover.isError, undefined, importedCover.content?.[0]?.text)
  assert.ok(importedCover.structuredContent.coverId)
  assert.equal(existsSync(join(dataDir, 'covers', `${importedCover.structuredContent.coverId}.png`)), true)
  const afterImport = (await runtime.store.read()).articles.find(a => a.id === articleId)
  assert.equal(afterImport.cover.id, importedCover.structuredContent.coverId)
  assert.equal(afterImport.coverRuns.length, 2)

  // 4. 正文插图分析协作：studio_get_prompt(inline_diagrams) -> 写回建议 -> 正文变动冲突拦截
  const diagPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'inline_diagrams', articleId } },
  })
  assert.equal(diagPrompt.isError, undefined, diagPrompt.content?.[0]?.text)
  const firstBlockId = (await runtime.store.read()).articles.find(a => a.id === articleId).blocks[0].id
  const diagApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'inline_diagrams',
        articleId,
        params: { fingerprint: diagPrompt.structuredContent.fingerprint },
        result: {
          suggestions: [
            {
              anchorId: firstBlockId,
              kind: 'flow',
              title: '两段式封面协作流程图',
              reason: '用流程箭头一眼看清对话填词与生图 API 的解耦关系。',
              brief: '左侧 Antigravity 对话模型填写模板槽位 → 中间后端校验与禁用词检查 → 右侧火山方舟生图 API 出图裁切落盘。',
            },
          ],
        },
      },
    },
  })
  assert.equal(diagApplied.isError, undefined, diagApplied.content?.[0]?.text)
  assert.equal(diagApplied.structuredContent.count, 1)
  const afterDiag = (await runtime.store.read()).articles.find(a => a.id === articleId)
  assert.equal(afterDiag.inlineDiagrams.length, 1)
  assert.equal(afterDiag.inlineDiagrams[0].status, 'suggested')

  // 正文改动后，旧 fingerprint 写回必须返回 409 冲突
  await runtime.store.update(state => {
    const a = state.articles.find(item => item.id === articleId)
    a.blocks[0].text = '正文在分析期间被改写。'
  })
  const staleDiag = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'inline_diagrams',
        articleId,
        params: { fingerprint: diagPrompt.structuredContent.fingerprint },
        result: { suggestions: [] },
      },
    },
  })
  assert.equal(staleDiag.isError, true)
  assert.match(staleDiag.content[0].text, /改动/)
})

test('零文本 Key 动画卡片协作：studio_get_prompt + studio_apply_result 写回候选、自动同步面板预览与插入并拦截段落并发变动', async t => {
  const { act, dispatchAntigravityCollab, getState, postJson, refresh, setState, stopCollabWatch } = await import('../client/state.js')

  const dataDir = await mkdtemp(join(tmpdir(), 'ws-agy-svg-collab-data-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-agy-svg-collab-plugin-'))
  const runtime = await createMcpRuntime({ dataDir, env: { PLUGIN_DATA: pluginDataDir } })

  const prevHostKind = getHostKind()
  const prevBridge = getHostBridge()
  const prevTransport = getApiTransport()
  const prevSnap = getState()
  t.after(async () => {
    stopCollabWatch()
    setHostKind(prevHostKind)
    setHostBridge(prevBridge)
    setApiTransport(prevTransport)
    setState(prevSnap)
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  })

  const sentMessages = []
  setHostKind('antigravity')
  setHostBridge({
    canSendMessage: () => true,
    async sendMessage(text, opts = {}) {
      sentMessages.push({ text, opts })
      return { sent: true, copied: false }
    },
  })
  setApiTransport(async (path, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase()
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body
    const res = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method, path, ...(body !== undefined ? { body } : {}) } },
    })
    assert.equal(res.structuredContent.ok, true, res.structuredContent?.body?.error)
    return res.structuredContent.body
  })

  const created = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: {
        action: 'new',
        markdown: '# 动画卡片协作测试\n\n第一步先选好目标段落和卡型，第二步交给对话模型生成结构化卡片，第三步在侧栏预览并一键插入正文。',
      },
    },
  })
  const articleId = created.structuredContent.articleId
  await refresh()
  const blockId = getState().data.current.blocks[0].id

  // 1. 面板触发协作派发
  await dispatchAntigravityCollab({
    task: 'svg_card',
    label: '生成动画卡片（步骤流程）',
    articleId,
    params: { blockId, kind: 'svg-steps' },
  })
  assert.match(sentMessages.at(-1).text, /"task":"svg_card"/)
  assert.equal(getState().collabWatch?.task, 'svg_card')

  // 2. studio_get_prompt(svg_card) 返回规范与 sourceHash
  const svgPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'svg_card', articleId, params: { blockId, kind: 'svg-steps' } } },
  })
  assert.equal(svgPrompt.isError, undefined, svgPrompt.content?.[0]?.text)
  assert.equal(svgPrompt.structuredContent.blockId, blockId)
  assert.equal(svgPrompt.structuredContent.kind, 'svg-steps')
  assert.ok(svgPrompt.structuredContent.sourceHash)

  // 3. 非法格式（步骤不足 3 行）被严格校验拒绝
  const invalidSvg = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'svg_card',
        articleId,
        params: { blockId, kind: 'svg-steps', sourceHash: svgPrompt.structuredContent.sourceHash },
        result: { title: '两步不够', lines: ['第一步 | 选段', '第二步 | 结束'] },
      },
    },
  })
  assert.equal(invalidSvg.isError, true)
  assert.match(invalidSvg.content[0].text, /3–5 行/)

  // 4. 合法候选写回后，面板 refresh 自动填充 svgCardCandidate 并结束 collabWatch
  const appliedSvg = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'svg_card',
        articleId,
        params: { blockId, kind: 'svg-steps', sourceHash: svgPrompt.structuredContent.sourceHash },
        result: {
          title: '三步生成动画卡片',
          lines: [
            '选段与卡型 | 确定落点与视觉形态',
            '对话生成候选 | 零额外 Key 结构化出卡',
            '预览并插入 | 侧栏实时播放确认后入稿',
          ],
        },
      },
    },
  })
  assert.equal(appliedSvg.isError, undefined, appliedSvg.content?.[0]?.text)
  assert.ok(appliedSvg.structuredContent.draftId)

  await refresh()
  const candidate = getState().svgCardCandidate
  assert.ok(candidate, '面板刷新后应自动加载动画卡片候选')
  assert.equal(candidate.draftId, appliedSvg.structuredContent.draftId)
  assert.equal(candidate.card.title, '三步生成动画卡片')
  assert.equal(getState().collabWatch, null)

  // 5. 面板零 LLM 直接渲染预览 + 插入正文，插入后自动清空 svgCardDraft
  const preview = await postJson('svg-cards/preview', { ...candidate, card: candidate.card })
  assert.match(preview.html, /<svg/)
  assert.match(preview.html, /viewBox="0 0 750/)

  const inserted = await act('svg-cards/insert', { ...candidate, card: candidate.card, operationId: candidate.operationId })
  assert.equal(inserted, true)
  const stored = (await runtime.store.read()).articles.find(a => a.id === articleId)
  assert.equal(stored.blocks.length, 2)
  assert.match(stored.blocks[1].text, /^```svg-steps 三步生成动画卡片/)
  assert.equal(stored.svgCardDraft, undefined)

  // 6. 生成期间目标段落被修改，写回必须返回 409 冲突
  const prompt2 = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'svg_card', articleId, params: { blockId, kind: 'svg-steps' } } },
  })
  await runtime.store.update(state => {
    const a = state.articles.find(item => item.id === articleId)
    a.blocks[0].text = '目标段落在生成动画卡片期间已经被改写。'
  })
  const staleSvg = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'svg_card',
        articleId,
        params: { blockId, kind: 'svg-steps', sourceHash: prompt2.structuredContent.sourceHash },
        result: {
          title: '过期候选',
          lines: ['一 | 甲', '二 | 乙', '三 | 丙'],
        },
      },
    },
  })
  assert.equal(staleSvg.isError, true)
  assert.match(staleSvg.content[0].text, /发生变化/)
})

test('sanitizeDownloadFilename 与 parseContentDispositionFilename 阻断路径穿越并保留中文文件名', () => {
  assert.equal(sanitizeDownloadFilename('../../etc/passwd'), 'passwd')
  assert.equal(sanitizeDownloadFilename('C:\\Users\\evil\\..\\secret.zip'), 'secret.zip')
  assert.equal(sanitizeDownloadFilename('.env'), 'env')
  assert.equal(sanitizeDownloadFilename('..'), 'wechat-studio-export')
  assert.equal(sanitizeDownloadFilename('测试文章:小红书?卡片*01.png'), '测试文章_小红书_卡片_01.png')
  const longName = `${'汉'.repeat(100)}.zip`
  const shortened = sanitizeDownloadFilename(longName)
  assert.ok(shortened.endsWith('.zip'))
  assert.ok(Buffer.byteLength(shortened, 'utf8') <= 196)

  assert.equal(
    parseContentDispositionFilename('attachment; filename="cover.png"; filename*=UTF-8\'\'%E5%B0%81%E9%9D%A2-%E7%BB%8F%E5%85%B8.png'),
    '封面-经典.png',
  )
  assert.equal(
    parseContentDispositionFilename('attachment; filename="diagram.png"'),
    'diagram.png',
  )
})

test('Antigravity 沙箱下载：优先走 ui/download-file，不支持或失败时兜底写入本地目录且自动避让重名', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-dl-data-'))
  const downloadsDir = await mkdtemp(join(tmpdir(), 'ws-ag-dl-out-'))
  const runtime = await createMcpRuntime({ dataDir, downloadsDir, env: {} })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(downloadsDir, { recursive: true, force: true })
  })

  const boot = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_bootstrap', arguments: {} },
  })
  const baseUrl = boot.structuredContent.previewBaseUrl
  const getApiUrl = p => `${baseUrl}/wechat-studio/${p}`

  // 1. 宿主支持 ui/download-file 时，二进制走 base64 blob，文本走 text
  const hostCalls = []
  const hostDownloader = createAntigravityDownloader({
    app: {
      async downloadFile(params) {
        hostCalls.push(params)
        return { isError: false }
      },
    },
    hostCaps: { downloadFile: {} },
    getApiUrl,
  })

  const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const hostPng = await hostDownloader.downloadBlob(new Blob([pngBytes], { type: 'image/png' }), '测试卡片-01.png')
  assert.equal(hostPng.method, 'host')
  assert.equal(hostCalls.length, 1)
  assert.equal(hostCalls[0].contents[0].resource.mimeType, 'image/png')
  assert.equal(hostCalls[0].contents[0].resource.blob, Buffer.from(pngBytes).toString('base64'))
  assert.equal(hostCalls[0].contents[0].resource.uri, `file:///${encodeURIComponent('测试卡片-01.png')}`)

  const hostMd = await hostDownloader.downloadBlob(new Blob(['# 标题\n\n正文'], { type: 'text/markdown;charset=utf-8' }), '文章.md')
  assert.equal(hostMd.method, 'host')
  assert.equal(hostCalls[1].contents[0].resource.text, '# 标题\n\n正文')

  // 2. 宿主返回 isError: true（用户取消）时，不静默写盘
  const cancelDownloader = createAntigravityDownloader({
    app: { async downloadFile() { return { isError: true } } },
    hostCaps: { downloadFile: {} },
    getApiUrl,
  })
  const cancelled = await cancelDownloader.downloadBlob(new Blob([pngBytes], { type: 'image/png' }), 'cancelled.png')
  assert.equal(cancelled.method, 'host')
  assert.equal(cancelled.cancelled, true)
  assert.equal(existsSync(join(downloadsDir, 'cancelled.png')), false)

  // 3. 宿主不支持 downloadFile 或调用抛错时，兜底写入 downloadsDir，且同名文件自动避让为 (1)
  const fallbackDownloader = createAntigravityDownloader({
    app: { async downloadFile() { throw new Error('Method not found') } },
    hostCaps: { downloadFile: {} },
    getApiUrl,
  })
  const zipBytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4])
  const first = await fallbackDownloader.downloadBlob(new Blob([zipBytes], { type: 'application/zip' }), '测试文章-小红书卡片.zip')
  assert.equal(first.method, 'local-downloads')
  assert.equal(first.filename, '测试文章-小红书卡片.zip')
  assert.equal(first.bytes, zipBytes.length)
  assert.deepEqual(new Uint8Array(readFileSync(first.path)), zipBytes)

  const second = await fallbackDownloader.downloadBlob(new Blob([zipBytes], { type: 'application/zip' }), '测试文章-小红书卡片.zip')
  assert.equal(second.method, 'local-downloads')
  assert.equal(second.filename, '测试文章-小红书卡片 (1).zip')
  assert.notEqual(second.path, first.path)
  assert.deepEqual(new Uint8Array(readFileSync(second.path)), zipBytes)

  // 4. downloadUrl 能从 Content-Disposition 提取中文文件名并走同一套下载落盘
  const urlSaved = await createAntigravityDownloader({
    app: {},
    hostCaps: {},
    getApiUrl,
    fetchImpl: async (url, init) => {
      if (!init?.method || init.method === 'GET') {
        return new Response(pngBytes, {
          status: 200,
          headers: {
            'content-type': 'image/png',
            'content-disposition': 'attachment; filename="cover.png"; filename*=UTF-8\'\'%E5%B0%81%E9%9D%A2%E5%9B%BE.png',
          },
        })
      }
      return fetch(url, init)
    },
  }).downloadUrl('http://127.0.0.1/fake-cover?download=1', '')
  assert.equal(urlSaved.method, 'local-downloads')
  assert.equal(urlSaved.filename, '封面图.png')
  assert.deepEqual(new Uint8Array(readFileSync(urlSaved.path)), pngBytes)

  // 5. 未携带正确随机 Token 的 save-download 请求必须 404
  const badRes = await fetch(`${runtime.bridge.origin}/wrong-token/wechat-studio/antigravity/save-download?filename=a.png`, {
    method: 'POST',
    body: pngBytes,
  })
  assert.equal(badRes.status, 404)

  // 6. client/state.js downloadBlob 在 Antigravity 宿主下委托给 hostBridge.downloadBlob
  const { downloadBlob } = await import('../client/state.js')
  const prevKind = getHostKind()
  const prevBridge = getHostBridge()
  let delegated = null
  setHostKind('antigravity')
  setHostBridge({
    async downloadBlob(blob, filename) {
      delegated = { size: blob.size, filename }
      return { method: 'local-downloads', filename, displayPath: `~/Downloads/${filename}` }
    },
  })
  try {
    const out = await downloadBlob(new Blob([zipBytes], { type: 'application/zip' }), 'cards.zip')
    assert.deepEqual(delegated, { size: zipBytes.length, filename: 'cards.zip' })
    assert.equal(out.displayPath, '~/Downloads/cards.zip')
  } finally {
    setHostKind(prevKind)
    setHostBridge(prevBridge)
  }
})

test('detectAgyBinary、parseAgyModelsOutput 与 parseAgyStreamLine 覆盖常见路径探测与流式阶段解析', () => {
  const fakeHome = '/Users/tester'
  const foundInLocalBin = detectAgyBinary({
    env: { PATH: '/usr/bin:/bin' },
    home: fakeHome,
    platform: 'darwin',
    checkExecutable: p => p === '/Users/tester/.local/bin/agy',
  })
  assert.deepEqual(foundInLocalBin, { available: true, bin: '/Users/tester/.local/bin/agy' })

  const foundOnWin32 = detectAgyBinary({
    env: { Path: 'C:\\Windows\\System32;C:\\Tools' },
    home: 'C:\\Users\\tester',
    platform: 'win32',
    checkExecutable: p => p === 'C:\\Users\\tester\\.local\\bin\\agy.exe',
  })
  assert.deepEqual(foundOnWin32, { available: true, bin: 'C:\\Users\\tester\\.local\\bin\\agy.exe' })

  const disabled = detectAgyBinary({
    env: { WECHAT_STUDIO_AGY_BIN: 'none', PATH: '/usr/bin' },
    home: fakeHome,
    platform: 'darwin',
    checkExecutable: () => true,
  })
  assert.deepEqual(disabled, { available: false, bin: null })

  const models = parseAgyModelsOutput([
    'Fetching available models...',
    'gemini-4-neon-high\tGemini 4 Neon (High)',
    'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
    '',
  ].join('\n'))
  assert.deepEqual(models, [
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
  ])

  const initPatch = parseAgyStreamLine(JSON.stringify({
    event: 'init',
    conversation_id: 'conv-1',
    init: { model: 'gemini-4-neon-high' },
  }), {})
  assert.equal(initPatch.model, 'gemini-4-neon-high')
  assert.match(initPatch.phase, /已连接 Antigravity/)

  const getPromptPatch = parseAgyStreamLine(JSON.stringify({
    event: 'step_update',
    step_update: {
      step_type: 'tool',
      state: 'ACTIVE',
      tool_name: 'call_mcp_tool',
      tool_info: { parameters: { ToolName: 'studio_get_prompt' } },
    },
  }), {})
  assert.match(getPromptPatch.phase, /读取稿件/)

  const applyDonePatch = parseAgyStreamLine(JSON.stringify({
    event: 'step_update',
    step_update: {
      step_type: 'tool',
      state: 'DONE',
      tool_name: 'call_mcp_tool',
      tool_info: { parameters: { ToolName: 'studio_apply_result' } },
    },
  }), {})
  assert.equal(applyDonePatch.applied, true)
})

test('Antigravity agy CLI 无头直跑：有 agy 时自动免复制后台执行，无 agy 时无缝回退到复制协作指令', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-headless-'))
  const { EventEmitter } = await import('node:events')
  const { PassThrough } = await import('node:stream')

  // 1. 无 agy 环境：studio_bootstrap 报告 available=false，前端全屏视图自动回退到协作指令弹窗
  const noAgyRuntime = await createMcpRuntime({
    dataDir,
    env: { WECHAT_STUDIO_AGY_BIN: 'none' },
  })
  t.after(async () => {
    await noAgyRuntime.close()
  })

  const bootNoAgy = await noAgyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_bootstrap', arguments: {} },
  })
  assert.equal(bootNoAgy.structuredContent.agy.available, false)

  const failStart = await noAgyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_agy_run', arguments: { action: 'start', prompt: '生成标题', label: '生成候选标题', task: 'titles' } },
  })
  assert.equal(failStart.isError, true)
  assert.match(failStart.content[0].text, /未检测到本机 agy CLI/)

  // 2. 有 agy 环境：mock spawn/execFile 验证 --settings 最小权限、WECHAT_STUDIO_DATA_DIR 透传、agyModel 持久化、进度与取消
  const spawned = []
  const fakeSpawn = (bin, args, opts) => {
    const child = new EventEmitter()
    child.stdout = new PassThrough()
    child.stderr = new PassThrough()
    child.killed = false
    child.kill = sig => {
      child.killed = sig || true
      child.emit('close', null, sig || 'SIGTERM')
    }
    spawned.push({ bin, args, opts, child })
    return child
  }
  const fakeExecFile = (bin, args, opts, cb) => {
    cb(null, 'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nclaude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)\n', '')
  }

  const agyRuntime = await createMcpRuntime({
    dataDir,
    env: {},
    agyRunnerOptions: {
      detectImpl: () => ({ available: true, bin: '/mock/bin/agy' }),
      spawnImpl: fakeSpawn,
      execFileImpl: fakeExecFile,
    },
  })
  t.after(async () => {
    await agyRuntime.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  const bootWithAgy = await agyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_bootstrap', arguments: {} },
  })
  assert.equal(bootWithAgy.structuredContent.agy.available, true)
  assert.equal(bootWithAgy.structuredContent.agy.model, '')

  // 读取订阅模型列表 + 保存订阅模型偏好（不触发直连 API Key 模式）
  const modelListRes = await agyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_llm_config', arguments: { action: 'list_agy_models' } },
  })
  assert.equal(modelListRes.structuredContent.available, true)
  assert.equal(modelListRes.structuredContent.models.length, 2)

  const setModelRes = await agyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_llm_config', arguments: { action: 'set_agy_model', agyModel: 'gemini-4-neon-high' } },
  })
  assert.equal(setModelRes.structuredContent.configured, false)
  assert.equal(setModelRes.structuredContent.agyModel, 'gemini-4-neon-high')
  assert.equal(setModelRes.structuredContent.agyAvailable, true)

  // 清除直连配置时保留 agyModel
  const clearedRes = await agyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_llm_config', arguments: { action: 'clear' } },
  })
  assert.equal(clearedRes.structuredContent.agyModel, 'gemini-4-neon-high')

  // 启动无头后台任务
  const startRes = await agyRuntime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_agy_run',
      arguments: {
        action: 'start',
        prompt: '请调用 studio_get_prompt 生成候选标题并写回',
        label: '生成候选标题',
        task: 'titles',
        articleId: 'art-1',
      },
    },
  })
  assert.equal(startRes.isError, undefined)
  const jobId = startRes.structuredContent.job.id
  assert.equal(spawned.length, 1)
  assert.equal(spawned[0].bin, '/mock/bin/agy')
  assert.equal(spawned[0].opts.env.WECHAT_STUDIO_DATA_DIR, dataDir)
  assert.ok(spawned[0].args.includes('--model'))
  assert.ok(spawned[0].args.includes('gemini-4-neon-high'))
  assert.ok(spawned[0].args.includes('stream-json'))
  const settingsIdx = spawned[0].args.indexOf('--settings')
  assert.ok(settingsIdx >= 0)
  const settingsJson = JSON.parse(spawned[0].args[settingsIdx + 1])
  assert.deepEqual(settingsJson.permissions.allow, ['mcp(wechat-studio_app/*)', 'mcp(app/*)'])

  // 推送流式事件并检查状态更新
  spawned[0].child.stdout.write(`${JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-neon-high' } })}\n`)
  spawned[0].child.stdout.write(`${JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', state: 'DONE', tool_name: 'call_mcp_tool', tool_info: { parameters: { ToolName: 'studio_apply_result' } } } })}\n`)
  spawned[0].child.stdout.write(`${JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '已写回 5 个标题', duration_seconds: 8.2 } })}\n`)
  spawned[0].child.stdout.end()
  await new Promise(resolve => setTimeout(resolve, 20))
  spawned[0].child.emit('close', 0, null)

  const statusRes = await agyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_agy_run', arguments: { action: 'status', jobId } },
  })
  assert.equal(statusRes.structuredContent.job.status, 'succeeded')
  assert.equal(statusRes.structuredContent.job.applied, true)
  assert.equal(statusRes.structuredContent.job.durationSeconds, 8.2)

  // 验证取消运行中任务
  const startRes2 = await agyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_agy_run', arguments: { action: 'start', prompt: '生成小红书', label: '生成小红书卡片', task: 'xhs', articleId: 'art-1' } },
  })
  const jobId2 = startRes2.structuredContent.job.id
  const cancelRes = await agyRuntime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_agy_run', arguments: { action: 'cancel', jobId: jobId2 } },
  })
  assert.equal(cancelRes.structuredContent.job.status, 'cancelled')
  assert.equal(spawned[1].child.killed, 'SIGTERM')

  // 3. 验证前端 dispatchAntigravityCollab 自动分流：
  //    a) 全屏 + 无 agy -> 弹协作指令复制框
  //    b) 全屏 + 有 agy -> 自动走 headless 直跑，不弹复制框
  //    c) 侧边栏（canSendMessage=true）-> 仍优先走对话直发
  const { dispatchAntigravityCollab, getState, setState, stopCollabWatch } = await import('../client/state.js')
  const prevKind = getHostKind()
  const prevBridge = getHostBridge()
  setHostKind('antigravity')
  try {
    setState({ collabDialog: null, collabWatch: null })
    setHostBridge({ canSendMessage: () => false, canRunHeadless: () => false })
    const resFallback = await dispatchAntigravityCollab({ task: 'titles', label: '生成候选标题', articleId: 'art-1' })
    assert.equal(resFallback.dispatched, 'dialog')
    assert.ok(getState().collabDialog)

    setState({ collabDialog: null, collabWatch: null })
    let startedPayload = null
    setHostBridge({
      canSendMessage: () => false,
      canRunHeadless: () => true,
      startHeadlessJob: async payload => {
        startedPayload = payload
        return { id: 'job-headless-1', status: 'running', phase: '正在启动 Antigravity…', model: 'gemini-4-neon-high' }
      },
      getHeadlessJob: async () => ({ id: 'job-headless-1', status: 'running', phase: '正在创作…', model: 'gemini-4-neon-high' }),
      cancelHeadlessJob: async () => ({ id: 'job-headless-1', status: 'cancelled' }),
    })
    const resHeadless = await dispatchAntigravityCollab({ task: 'xhs', label: '生成小红书卡片', articleId: 'art-1' })
    assert.equal(resHeadless.dispatched, 'headless')
    assert.equal(resHeadless.jobId, 'job-headless-1')
    assert.equal(getState().collabDialog, null)
    assert.equal(getState().collabWatch?.jobId, 'job-headless-1')
    assert.equal(startedPayload.task, 'xhs')
    stopCollabWatch({ cancelJob: false })

    let sentText = ''
    setHostBridge({
      canSendMessage: () => true,
      canRunHeadless: () => true,
      sendMessage: async text => {
        sentText = text
        return { sent: true, copied: false }
      },
    })
    const resSide = await dispatchAntigravityCollab({ task: 'titles', label: '生成候选标题', articleId: 'art-1' })
    assert.equal(resSide.dispatched, 'sent')
    assert.match(sentText, /studio_get_prompt/)
    stopCollabWatch({ cancelJob: false })
  } finally {
    setHostKind(prevKind)
    setHostBridge(prevBridge)
    setState({ collabDialog: null, collabWatch: null })
  }
})

test('Antigravity 小红书两阶段渐进生成：xhs_plan 落盘骨架并驱动画布 xhsJob，xhs_card 逐页亮起并在结束/取消后自动清理', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-xhs2-'))
  const { EventEmitter } = await import('node:events')
  const { PassThrough } = await import('node:stream')
  let spawnedChild = null
  const runtime = await createMcpRuntime({
    dataDir,
    env: {},
    agyRunnerOptions: {
      detectImpl: () => ({ available: true, bin: '/mock/bin/agy' }),
      spawnImpl: () => {
        const child = new EventEmitter()
        child.stdout = new PassThrough()
        child.stderr = new PassThrough()
        child.kill = sig => child.emit('close', null, sig || 'SIGTERM')
        spawnedChild = child
        return child
      },
    },
  })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  // 1. 创建一篇带正文的稿件
  const created = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: {
        action: 'new',
        markdown: '# 两阶段小红书渐进画布实测\n\n第一段介绍把整套卡片拆成蓝图策划和逐页精绘两步。\n\n第二段说明每画完一页就立即写回工作区，画布上的进度条与骨架卡片实时更新。\n\n第三段总结为什么这种方式成图质量更稳、不会因为输出过长截断。',
      },
    },
  })
  assert.equal(created.isError, undefined)
  const articleId = created.structuredContent.articleId

  // 2. 验证前端生成的协作提示词默认走 xhs_plan -> xhs_card 两阶段
  const { buildAntigravityCollabPrompt } = await import('../client/state.js')
  const collabText = buildAntigravityCollabPrompt({
    task: 'xhs',
    label: '生成小红书图文',
    articleId,
    articleTitle: '两阶段小红书渐进画布实测',
    params: { designPrompt: '复古科技报纸' },
  })
  assert.match(collabText, /"task":"xhs_plan"/)
  assert.match(collabText, /task:\s*"xhs_card"/)

  // 3. 阶段 1：studio_get_prompt(xhs_plan) -> studio_apply_result(xhs_plan)
  const planPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_get_prompt',
      arguments: { task: 'xhs_plan', articleId, params: { designPrompt: '复古科技报纸' } },
    },
  })
  assert.equal(planPrompt.isError, undefined, planPrompt.content?.[0]?.text)
  assert.match(planPrompt.structuredContent.system, /阶段 1/)

  const stateRes0 = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  const bIds = stateRes0.structuredContent.body.current.blocks.map(b => b.id)

  const planMarkup = [
    '<xhs-meta>',
    JSON.stringify({
      title: '小红书两阶段渐进画布实测',
      body: '把小红书卡片拆成两步：先落蓝图骨架，再逐页精绘亮起，画布体验跟 DSH 对齐。',
      tags: ['小红书排版', 'AI工作流', '设计工具'],
      deckStyle: 'editorial',
      artDirection: { styleName: '复古科技报纸', endMood: 'light' },
      cards: [
        { kind: 'cover', heading: '两阶段渐进画布实测', lines: ['先出骨架，再一张张亮起'], layoutArchetype: 'newspaper-hero', sourceBlockIds: [bIds[0]] },
        { kind: 'list', heading: '拆成两步为什么更稳', lines: ['阶段一先定视觉蓝图与骨架', '阶段二逐页精绘不截断'], layoutArchetype: 'two-col-brief', sourceBlockIds: [bIds[1]] },
        { kind: 'compare', heading: '单次输出对比两阶段', lines: ['单次易截断后页敷衍', '两阶段每页独立精绘'], layoutArchetype: 'split-compare', sourceBlockIds: [bIds[1]] },
        { kind: 'quote', heading: '画布所见即所得', lines: ['写回一页立刻亮起一页'], layoutArchetype: 'editorial-quote', sourceBlockIds: [bIds[2]] },
        { kind: 'end', heading: '总结与建议', lines: ['每画完一页立刻亮起，所见即所得。'], layoutArchetype: 'clean-epilogue', sourceBlockIds: [bIds[2]] },
      ],
    }),
    '</xhs-meta>',
    '<xhs-style>.cd-main { gap: 24px; }</xhs-style>',
  ].join('\n')

  const planApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'xhs_plan',
        articleId,
        params: { designPrompt: '复古科技报纸', sourceHash: planPrompt.structuredContent.sourceHash },
        result: planMarkup,
      },
    },
  })
  assert.equal(planApplied.isError, undefined, planApplied.content?.[0]?.text)
  assert.equal(planApplied.structuredContent.done, false)
  assert.equal(planApplied.structuredContent.totalCards, 5)
  assert.equal(planApplied.structuredContent.nextCardIndex, 0)
  assert.equal(planApplied.structuredContent.nextCardPrompt.page, 1)
  assert.match(planApplied.content[0].text, /阶段 2 · 第 1 \/ 5 页精绘提示词/)
  const runId = planApplied.structuredContent.runId

  // 画布 state 应立即呈现阶段 2 进度条（0 / 5 页已完成）且 lastCollab 尚未结束
  const stateAfterPlan = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  const curAfterPlan = stateAfterPlan.structuredContent.body.current
  assert.equal(curAfterPlan.xhsJob?.stage, 'designing')
  assert.equal(curAfterPlan.xhsJob?.totalCards, 5)
  assert.deepEqual(curAfterPlan.xhsJob?.completedCards, [])
  assert.deepEqual(curAfterPlan.xhsJob?.activeCardIndices, [0])
  assert.equal(stateAfterPlan.structuredContent.body.lastCollab, null)

  // 4. 阶段 2：逐页调用 studio_apply_result(xhs_card) 写回第 1..5 页
  for (let i = 0; i < 5; i += 1) {
    const page = i + 1
    const applied = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_apply_result',
        arguments: {
          task: 'xhs_card',
          articleId,
          params: { runId, cardIndex: i },
          result: `<xhs-page-style page="${page}">.p-${page} { padding: 32px; }</xhs-page-style><xhs-card page="${page}"><div class="cd-header">PAGE 0${page}</div><div class="cd-main p-${page}"><h2>第 ${page} 页精绘内容</h2><p>两阶段渐进精绘实时亮起。</p></div><div class="cd-footer">0${page} / 05</div></xhs-card>`,
        },
      },
    })
    assert.equal(applied.isError, undefined, applied.content?.[0]?.text)
    if (i < 4) {
      assert.equal(applied.structuredContent.done, false)
      assert.equal(applied.structuredContent.nextCardIndex, i + 1)
      assert.equal(applied.structuredContent.nextCardPrompt.page, page + 1)
      const st = await runtime.handleRequest({
        method: 'tools/call',
        params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
      })
      assert.equal(st.structuredContent.body.current.xhsJob?.completedCards.length, page)
      assert.deepEqual(st.structuredContent.body.current.xhsJob?.activeCardIndices, [i + 1])
    } else {
      assert.equal(applied.structuredContent.done, true)
      assert.equal(applied.structuredContent.completedCount, 5)
    }
  }

  // 全部完成后 xhsJob 清空，lastCollab 记录 task='xhs'，5 页 HTML 全部就位
  const stateFinal = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  assert.equal(stateFinal.structuredContent.body.current.xhsJob, null)
  assert.equal(stateFinal.structuredContent.body.lastCollab?.task, 'xhs')
  const xhsRec = stateFinal.structuredContent.body.current.derivatives.find(d => d.platform === 'xhs')
  assert.equal(xhsRec.payload.cards.every(c => Boolean(c.html)), true)

  // 5. 若 agy -p 在阶段 2 中途被取消，onJobEnd 自动清理残留 xhsCollabJob
  const startJobRes = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_agy_run', arguments: { action: 'start', prompt: collabText, label: '生成小红书图文', task: 'xhs', articleId } },
  })
  await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_apply_result', arguments: { task: 'xhs_plan', articleId, result: planMarkup } },
  })
  const stateMid = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  assert.equal(stateMid.structuredContent.body.current.xhsJob?.stage, 'designing')
  await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_agy_run', arguments: { action: 'cancel', jobId: startJobRes.structuredContent.job.id } },
  })
  assert.ok(spawnedChild)
  await new Promise(resolve => setTimeout(resolve, 40))
  const stateAfterCancel = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  assert.equal(stateAfterCancel.structuredContent.body.current.xhsJob, null)

  // 6. 验证 agy-runner 对 xhs_plan / xhs_card 工具事件的阶段文案解析
  const pPlan = parseAgyStreamLine(JSON.stringify({
    event: 'step_update',
    step_update: { step_type: 'tool', state: 'ACTIVE', tool_name: 'call_mcp_tool', tool_info: { parameters: { ToolName: 'studio_apply_result', Arguments: { task: 'xhs_plan' } } } },
  }), { task: 'xhs' })
  assert.match(pPlan.phase, /阶段 1 \/ 2/)
  const pCard = parseAgyStreamLine(JSON.stringify({
    event: 'step_update',
    step_update: { step_type: 'tool', state: 'ACTIVE', tool_name: 'call_mcp_tool', tool_info: { parameters: { ToolName: 'studio_apply_result', Arguments: { task: 'xhs_card', params: { cardIndex: 2 } } } } },
  }), { task: 'xhs' })
  assert.match(pCard.phase, /阶段 2 \/ 2.*第 3 页/)
})

test('Antigravity 自定义插图/封面风格零 Key 拆解闭环与沙箱安全 confirmAction', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-style-collab-'))
  const runtime = await createMcpRuntime({ dataDir, env: { WECHAT_STUDIO_AGY_BIN: 'none' } })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  // 1. 自定义插图风格：暂存请求 -> studio_get_prompt(inline_style) -> studio_apply_result(inline_style) -> 读取结果
  const stagedInline = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'inline_style',
          payload: {
            requirement: '欧洲复古博物学图鉴风格，温润古籍米色底面配双层细线外框与暗红印章点缀',
            referenceImages: [],
          },
        },
      },
    },
  })
  assert.equal(stagedInline.isError, undefined)
  const inlineReqId = stagedInline.structuredContent.body.requestId
  assert.ok(inlineReqId)

  const inlinePrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'inline_style', params: { requestId: inlineReqId } } },
  })
  assert.equal(inlinePrompt.isError, undefined, inlinePrompt.content?.[0]?.text)
  assert.match(inlinePrompt.structuredContent.system, /16:9/)
  assert.match(inlinePrompt.structuredContent.user, /欧洲复古博物学图鉴/)

  const inlineApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'inline_style',
        params: { requestId: inlineReqId },
        result: {
          name: '复古博物学图鉴',
          description: '温润古籍米色底面搭配双层细线外框与暗红火漆点缀的策展信息图风格。',
          template: 'A 16:9 landscape explanatory diagram in vintage European natural history museum exhibition style. Warm archival cream paper background #F6F1E6, crisp deep ink #1D1A16 linework, muted vermilion red #9E2A2B wax seal accents, fine double-line outer border, clean editorial Chinese labels with generous margins, no watermarks, no garbled text, no logos.',
          guidance: '使用双层细线外框与编号引线标注关键模块，深墨色文字与暗红点缀保持克制，留白充足。',
        },
      },
    },
  })
  assert.equal(inlineApplied.isError, undefined, inlineApplied.content?.[0]?.text)
  assert.equal(inlineApplied.structuredContent.draft.name, '复古博物学图鉴')

  const inlineResult = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: `collab/style-result?requestId=${inlineReqId}` } },
  })
  assert.equal(inlineResult.structuredContent.body.status, 'done')
  assert.equal(inlineResult.structuredContent.body.draft.name, '复古博物学图鉴')

  // 2. 自定义封面风格：暂存请求 -> studio_get_prompt(cover_style) -> studio_apply_result(cover_style)
  const stagedCover = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'cover_style',
          payload: {
            requirement: '复古博物学策展海报，米色古籍纸底色 + 高反差大标题 + 暗红印章',
            referenceImages: [],
          },
        },
      },
    },
  })
  const coverReqId = stagedCover.structuredContent.body.requestId
  const coverPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'cover_style', params: { requestId: coverReqId } } },
  })
  assert.equal(coverPrompt.isError, undefined, coverPrompt.content?.[0]?.text)
  assert.match(coverPrompt.structuredContent.system, /21:9/)

  const coverApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'cover_style',
        params: { requestId: coverReqId },
        result: {
          name: '复古博物策展海报',
          description: '米色古籍纸底色配双层细线外框与暗红火漆印章的 21:9 策展封面。',
          usePortrait: false,
          template: 'A wide-format 21:9 article cover banner in vintage European natural history exhibition poster style. COLOR SYSTEM: archival cream background #F6F1E6, deep charcoal ink #1D1A16 primary type, muted crimson seal #9E2A2B accent. LAYOUT: balanced museum placard with generous safe margins on all edges. VISUAL SUBJECT: {{核心博物标本或器物插画}} framed by fine engraving lines. TEXT IN THE IMAGE: 1. "{{主标题}}" in bold dark serif 2. "{{副标题短语}}" in small crimson accent. STYLE & NEGATIVES: flat archival print texture, no watermark, no gibberish text. ASPECT RATIO: 21:9',
          guidance: '主标题控制在 10 字内，核心标本插画根据文章主题自由具象化。',
        },
      },
    },
  })
  assert.equal(coverApplied.isError, undefined, coverApplied.content?.[0]?.text)
  assert.equal(coverApplied.structuredContent.draft.name, '复古博物策展海报')
  assert.ok(coverApplied.structuredContent.draft.slots.length >= 2)

  // 3. confirmAction 在 Antigravity 宿主下走内置 confirmDialog，彻底绕开沙箱禁用的 window.confirm
  const { confirmAction, getState } = await import('../client/state.js')
  const prevKind = getHostKind()
  setHostKind('antigravity')
  try {
    const p1 = confirmAction('当前自定义风格尚未保存，确认放弃修改？', { title: '关闭向导', confirmText: '放弃修改', danger: true })
    assert.equal(getState().confirmDialog?.title, '关闭向导')
    getState().confirmDialog.resolve(true)
    assert.equal(await p1, true)
    assert.equal(getState().confirmDialog, null)

    const p2 = confirmAction('确认删除？')
    getState().confirmDialog.resolve(false)
    assert.equal(await p2, false)
    assert.equal(getState().confirmDialog, null)
  } finally {
    setHostKind(prevKind)
  }
})

test('Antigravity 零额外文本 Key 支持自定义插图风格与封面风格「试生成样图」（inline_style_test / cover_style_test）', async t => {
  const { deflateSync } = await import('node:zlib')
  const makeTestPng = (w, h) => {
    const crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
      crcTable[n] = c >>> 0
    }
    const crc32 = buf => {
      let c = 0xffffffff
      for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
      return (c ^ 0xffffffff) >>> 0
    }
    const chunk = (type, data) => {
      const tBuf = Buffer.from(type, 'ascii')
      const len = Buffer.alloc(4)
      len.writeUInt32BE(data.length, 0)
      const crc = Buffer.alloc(4)
      crc.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0)
      return Buffer.concat([len, tBuf, data, crc])
    }
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(w, 0)
    ihdr.writeUInt32BE(h, 4)
    ihdr[8] = 8 // bit depth
    ihdr[9] = 2 // RGB
    const rows = []
    for (let y = 0; y < h; y++) {
      const row = Buffer.alloc(1 + w * 3)
      for (let x = 0; x < w; x++) {
        row[1 + x * 3] = 246
        row[1 + x * 3 + 1] = 241
        row[1 + x * 3 + 2] = 230
      }
      rows.push(row)
    }
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(Buffer.concat(rows))),
      chunk('IEND', Buffer.alloc(0)),
    ])
  }

  const samplePng = makeTestPng(96, 48)
  let failNextImageCall = false
  let imageCalls = 0
  const mockFetch = async url => {
    const href = String(url)
    if (href.includes('/images/generations')) {
      imageCalls++
      if (failNextImageCall) {
        failNextImageCall = false
        return new Response(JSON.stringify({ error: { message: 'mock ark quota exceeded' } }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ data: [{ b64_json: samplePng.toString('base64') }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    throw new Error(`unexpected fetch url: ${href}`)
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-style-test-'))
  const runtime = await createMcpRuntime({ dataDir, env: {}, fetchImpl: mockFetch })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  const inlineDraft = {
    name: '复古博物学图鉴',
    description: '古籍米色底配双层细线外框与暗红火漆点缀',
    template: 'A 16:9 landscape explanatory diagram in vintage European natural history museum exhibition style. Warm archival cream paper background #F6F1E6, crisp deep ink #1D1A16 linework, muted vermilion red #9E2A2B accents, fine double-line outer border, clean Chinese labels, no watermarks.',
    guidance: '使用双层细线外框与编号引线标注关键模块。',
    useStyleReference: false,
  }
  const coverDraft = {
    name: '复古博物策展海报',
    description: '米色古籍纸底色配双层细线外框与暗红火漆印章的 21:9 策展封面',
    template: 'A wide-format 21:9 article cover banner in vintage European natural history exhibition poster style. COLOR SYSTEM: archival cream background #F6F1E6, deep charcoal ink #1D1A16 primary type, muted crimson seal #9E2A2B accent. VISUAL SUBJECT: {{核心博物标本}} framed by engraving lines. TEXT IN THE IMAGE: 1. "{{主标题}}" in bold serif 2. "{{副标题}}" in crimson accent. ASPECT RATIO: 21:9',
    guidance: '主标题控制在 10 字内。',
    usePortrait: false,
    useStyleReference: false,
  }

  // 1. 未配置生图 API Key 时，暂存试生成请求应立即返回 400 友好提示（不白跑订阅模型）
  const missingKeyRes = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'inline_style_test',
          payload: { draft: inlineDraft, testMarkdown: '测试一段工作流对比正文。' },
        },
      },
    },
  })
  assert.equal(missingKeyRes.structuredContent.ok, false)
  assert.equal(missingKeyRes.structuredContent.status, 400)
  assert.match(missingKeyRes.structuredContent.body.error, /火山方舟|Key/)

  // 2. 配置火山方舟生图 Key（无任何文本 LLM API Key）
  const savedSettings = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'settings',
        body: { coverProvider: 'ark', arkKey: 'test-ark-key' },
      },
    },
  })
  assert.equal(savedSettings.structuredContent.ok, true)

  // 3. 自定义插图风格试生成样图完整闭环：stage -> studio_get_prompt -> studio_apply_result -> style-result -> draft-preview -> save
  const stagedInline = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'inline_style_test',
          payload: { draft: inlineDraft, testMarkdown: '把公众号长文拆成三步：提炼骨架、逐页精绘、统一导出。' },
        },
      },
    },
  })
  assert.equal(stagedInline.structuredContent.ok, true, stagedInline.structuredContent?.body?.error)
  const inlineReqId = stagedInline.structuredContent.body.requestId
  assert.ok(inlineReqId)

  const inlinePrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'inline_style_test', params: { requestId: inlineReqId } } },
  })
  assert.equal(inlinePrompt.isError, undefined, inlinePrompt.content?.[0]?.text)
  assert.match(inlinePrompt.structuredContent.system, /16:9/)
  assert.match(inlinePrompt.structuredContent.user, /提炼骨架/)

  const inlineApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'inline_style_test',
        params: { requestId: inlineReqId },
        result: {
          kind: 'flow',
          title: '公众号长文三步拆解流程',
          brief: '从左到右三个编号节点：01 提炼骨架 → 02 逐页精绘 → 03 统一导出，节点间以细线箭头连接。',
        },
      },
    },
  })
  assert.equal(inlineApplied.isError, undefined, inlineApplied.content?.[0]?.text)
  assert.equal(inlineApplied.structuredContent.job.status, 'succeeded')
  const inlineDraftToken = inlineApplied.structuredContent.job.result.draftToken
  assert.ok(inlineDraftToken)

  const inlineStyleResult = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: `collab/style-result?requestId=${inlineReqId}` } },
  })
  assert.equal(inlineStyleResult.structuredContent.body.status, 'done')
  assert.equal(inlineStyleResult.structuredContent.body.job.result.draftToken, inlineDraftToken)
  assert.match(inlineStyleResult.structuredContent.body.job.result.previewUrl, /inline-styles\/draft-preview/)

  // 通过 bridge 验证样图 PNG 可直接读取
  const inlinePngRes = await fetch(`${runtime.bridge.baseUrl}/${inlineStyleResult.structuredContent.body.job.result.previewUrl}`)
  assert.equal(inlinePngRes.status, 200)
  assert.equal(inlinePngRes.headers.get('content-type'), 'image/png')

  // 使用返回的 draftToken 持久化保存自定义插图风格
  const savedInline = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'inline-styles/save',
        body: {
          name: inlineDraft.name,
          description: inlineDraft.description,
          template: inlineDraft.template,
          guidance: inlineDraft.guidance,
          previewDraftToken: inlineDraftToken,
        },
      },
    },
  })
  assert.equal(savedInline.structuredContent.ok, true, savedInline.structuredContent?.body?.error)
  assert.equal(savedInline.structuredContent.body.style.name, '复古博物学图鉴')
  assert.ok(savedInline.structuredContent.body.style.previewUrl)

  // 4. 自定义封面风格试生成样图完整闭环：stage -> studio_get_prompt -> studio_apply_result -> style-result -> draft-preview -> save
  const stagedCover = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'cover_style_test',
          payload: {
            draft: coverDraft,
            testTitle: '重构写作流水线实录',
            testMarkdown: '# 重构写作流水线实录\n\n从零搭建一套可复用工具链。',
            resolution: '1K',
          },
        },
      },
    },
  })
  assert.equal(stagedCover.structuredContent.ok, true, stagedCover.structuredContent?.body?.error)
  const coverReqId = stagedCover.structuredContent.body.requestId

  const coverPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'cover_style_test', params: { requestId: coverReqId } } },
  })
  assert.equal(coverPrompt.isError, undefined, coverPrompt.content?.[0]?.text)
  assert.equal(coverPrompt.structuredContent.slots.length, 3)

  const coverApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'cover_style_test',
        params: { requestId: coverReqId },
        result: { values: ['精密黄铜星盘与手绘标本卷轴', '重构写作流水线', '可复用工具链实录'] },
      },
    },
  })
  assert.equal(coverApplied.isError, undefined, coverApplied.content?.[0]?.text)
  assert.equal(coverApplied.structuredContent.job.status, 'succeeded')
  const coverDraftToken = coverApplied.structuredContent.job.result.draftToken
  assert.ok(coverDraftToken)

  const coverStyleResult = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: `collab/style-result?requestId=${coverReqId}` } },
  })
  assert.equal(coverStyleResult.structuredContent.body.status, 'done')
  assert.equal(coverStyleResult.structuredContent.body.job.result.draftToken, coverDraftToken)
  const coverPngRes = await fetch(`${runtime.bridge.baseUrl}/${coverStyleResult.structuredContent.body.job.result.previewUrl}`)
  assert.equal(coverPngRes.status, 200)

  const savedCover = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'cover-styles/save',
        body: {
          name: coverDraft.name,
          description: coverDraft.description,
          usePortrait: false,
          template: coverDraft.template,
          guidance: coverDraft.guidance,
          previewDraftToken: coverDraftToken,
        },
      },
    },
  })
  assert.equal(savedCover.structuredContent.ok, true, savedCover.structuredContent?.body?.error)
  assert.equal(savedCover.structuredContent.body.style.name, '复古博物策展海报')

  // 5. 生图接口异常时，collab/style-result 写入 failed 与错误信息，前端向导能立即退出加载并提示
  failNextImageCall = true
  const stagedFail = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'inline_style_test',
          payload: { draft: inlineDraft, testMarkdown: '测试生图异常回传。' },
        },
      },
    },
  })
  const failReqId = stagedFail.structuredContent.body.requestId
  const failRes = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'inline_style_test',
        params: { requestId: failReqId },
        result: { kind: 'concept', title: '异常测试', brief: '验证生图接口报错时的状态同步。' },
      },
    },
  })
  assert.equal(failRes.isError, true)
  assert.match(failRes.content?.[0]?.text || '', /mock ark quota exceeded|火山方舟/)
  const failedStyleResult = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: `collab/style-result?requestId=${failReqId}` } },
  })
  assert.equal(failedStyleResult.structuredContent.body.status, 'failed')
  assert.equal(failedStyleResult.structuredContent.body.job.status, 'failed')
  assert.ok(failedStyleResult.structuredContent.body.job.error)
  assert.equal(imageCalls, 3)

  // 6. agy-runner 对 style_test 生图阶段给出明确进度文案
  const genPatch = parseAgyStreamLine(JSON.stringify({
    event: 'step_update',
    step_update: {
      step_type: 'tool',
      state: 'ACTIVE',
      tool_name: 'call_mcp_tool',
      tool_info: { parameters: { ToolName: 'studio_apply_result', Arguments: { task: 'inline_style_test' } } },
    },
  }), { task: 'inline_style_test' })
  assert.match(genPatch.phase, /生图接口/)
})

test('Antigravity 零文本 Key 支持「我的写作风格」分析/试写 与 备稿箱商单提炼/纸条聚拢', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-writing-prep-'))
  const runtime = await createMcpRuntime({ dataDir, env: {} })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  // 创建一篇工作区稿件，作为「我的写作风格」参考文章
  const created = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: {
        action: 'new',
        markdown: '# 我是怎么把剪辑提示词交回给 Agent 的\n\n前阵子改一条两分钟的视频，光写剪辑提示词就耗了我整整两个小时。后来我发现问题不在模型，而在我总想一口气把镜头、转场、节奏全塞进一段话里。\n\n拆成结构化脚本之后，效率翻了三倍。你只需要先说清叙事主线，剩下的让工具一步步对齐。',
      },
    },
  })
  const articleId = created.structuredContent.articleId

  // 1. 写作风格分析：stage -> studio_get_prompt -> studio_apply_result -> style-result
  const stagedAnalyze = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'writing_style_analyze',
          payload: {
            articleIds: [articleId],
            pasted: [],
            userNote: '像老朋友聊天一样实在，少点鸡汤和黑话',
          },
        },
      },
    },
  })
  assert.equal(stagedAnalyze.structuredContent.ok, true, stagedAnalyze.structuredContent?.body?.error)
  const analyzeReqId = stagedAnalyze.structuredContent.body.requestId

  const analyzePrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'writing_style_analyze', params: { requestId: analyzeReqId } } },
  })
  assert.equal(analyzePrompt.isError, undefined, analyzePrompt.content?.[0]?.text)
  assert.match(analyzePrompt.structuredContent.user, /剪辑提示词/)
  assert.match(analyzePrompt.structuredContent.user, /像老朋友聊天/)

  const analyzeApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'writing_style_analyze',
        params: { requestId: analyzeReqId },
        result: {
          name: '实在技术复盘风',
          summary: '用第一人称踩坑经历切入，像同行面对面拆解方案。',
          voice: ['第一人称复盘口吻，先抛真实踩坑细节', '用大白话讲技术方案，少黑话'],
          rhythm: ['短段推进，先痛点后转折再给做法', '收尾点到即止不强行拔高'],
          phrases: ['后来我发现', '说白了'],
          taboos: ['赋能', '闭环', '降维打击'],
          headline: {
            lengthRange: '14-22 字',
            hooks: ['从亲身踩坑切入', '对比前后效率变化'],
            punctuation: '偏好逗号停顿',
            summaryStyle: '一句话交代实操结果',
          },
          excerpts: ['前阵子改一条两分钟的视频，光写剪辑提示词就耗了我整整两个小时。后来我发现问题不在模型，而在我总想一口气把镜头、转场、节奏全塞进一段话里。'],
        },
      },
    },
  })
  assert.equal(analyzeApplied.isError, undefined, analyzeApplied.content?.[0]?.text)
  assert.equal(analyzeApplied.structuredContent.profile.name, '实在技术复盘风')
  assert.ok(analyzeApplied.structuredContent.previewMarkdown?.writer)
  assert.ok(analyzeApplied.structuredContent.previewMarkdown?.headline)

  const analyzeResult = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: `collab/style-result?requestId=${analyzeReqId}` } },
  })
  assert.equal(analyzeResult.structuredContent.body.status, 'done')
  assert.equal(analyzeResult.structuredContent.body.data.profile.name, '实在技术复盘风')

  // 2. 写作风格现场试写：stage -> studio_get_prompt -> studio_apply_result -> style-result
  const stagedPreview = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'writing_style_preview',
          payload: {
            profile: analyzeResult.structuredContent.body.data.profile,
            topic: '为什么写公众号不能直接让 AI 一键成稿',
          },
        },
      },
    },
  })
  assert.equal(stagedPreview.structuredContent.ok, true, stagedPreview.structuredContent?.body?.error)
  const previewReqId = stagedPreview.structuredContent.body.requestId

  const previewPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'writing_style_preview', params: { requestId: previewReqId } } },
  })
  assert.equal(previewPrompt.isError, undefined)
  assert.match(previewPrompt.structuredContent.user, /不能直接让 AI 一键成稿/)

  const previewApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'writing_style_preview',
        params: { requestId: previewReqId },
        result: {
          opening: '上周我偷懒把提纲丢给模型直接出稿，结果改出来的三千字像极了年终述职报告，删到最后只剩两句话能用。后来我发现，写文章真正耗神的从来不是码字，而是把脑子里的毛线理成线头。',
          titles: [
            '让 AI 一键写公众号，为什么改稿比自己写还累',
            '我试了一周 AI 一键成稿，最后还是老老实实拆步骤',
            '别再直接让 AI 写全文了，真正卡住你的是这一步',
          ],
        },
      },
    },
  })
  assert.equal(previewApplied.isError, undefined, previewApplied.content?.[0]?.text)
  assert.equal(previewApplied.structuredContent.titles.length, 3)

  const previewResult = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: `collab/style-result?requestId=${previewReqId}` } },
  })
  assert.equal(previewResult.structuredContent.body.status, 'done')
  assert.equal(previewResult.structuredContent.body.data.titles.length, 3)

  // 3. 备稿箱商单要点提炼（prep_extract_brief）
  const stagedBrief = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: {
        method: 'POST',
        path: 'collab/style-request',
        body: {
          kind: 'prep_extract_brief',
          payload: { rawText: '合作方：星图云笔记。卖点：支持离线 Markdown 同步和本地双链。必带：文末放体验链接。禁忌：不要提竞品名字。希望 2026-12-15 发布。' },
        },
      },
    },
  })
  assert.equal(stagedBrief.structuredContent.ok, true)
  const briefReqId = stagedBrief.structuredContent.body.requestId
  const briefPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'prep_extract_brief', params: { requestId: briefReqId } } },
  })
  assert.equal(briefPrompt.isError, undefined)
  const briefApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'prep_extract_brief',
        params: { requestId: briefReqId },
        result: {
          partner: '星图云笔记',
          sellingPoints: '支持离线 Markdown 同步和本地双链',
          mustInclude: ['文末放体验链接'],
          taboo: ['不要提竞品名字'],
          targetDate: '2026-12-15',
        },
      },
    },
  })
  assert.equal(briefApplied.isError, undefined)
  assert.equal(briefApplied.structuredContent.brief.partner, '星图云笔记')

  // 4. 备稿箱自由纸条角度聚拢（prep_cluster_notes）：不足 5 条应前置 400 拦截；满 5 条走通协作闭环
  const tooFewRes = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: { method: 'POST', path: 'collab/style-request', body: { kind: 'prep_cluster_notes', payload: {} } },
    },
  })
  assert.equal(tooFewRes.structuredContent.ok, false)
  assert.equal(tooFewRes.structuredContent.status, 400)

  const noteIds = []
  for (let i = 1; i <= 5; i++) {
    const added = await runtime.handleRequest({
      method: 'tools/call',
      params: {
        name: 'studio_api',
        arguments: { method: 'POST', path: 'prep/notes', body: { text: `自由灵感纸条 ${i}：关于工作流自动化与本地工具的思考` } },
      },
    })
    assert.equal(added.structuredContent.ok, true)
    noteIds.push(added.structuredContent.body.note.id)
  }

  const stagedCluster = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_api',
      arguments: { method: 'POST', path: 'collab/style-request', body: { kind: 'prep_cluster_notes', payload: {} } },
    },
  })
  assert.equal(stagedCluster.structuredContent.ok, true, stagedCluster.structuredContent?.body?.error)
  const clusterReqId = stagedCluster.structuredContent.body.requestId

  const clusterPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'prep_cluster_notes', params: { requestId: clusterReqId } } },
  })
  assert.equal(clusterPrompt.isError, undefined)
  assert.match(clusterPrompt.structuredContent.user, new RegExp(noteIds[0]))

  const clusterApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'prep_cluster_notes',
        params: { requestId: clusterReqId },
        result: {
          clusters: [{ title: '本地优先自动化工作流', angle: '从真实灵感出发串起个人工具链', noteIds: [noteIds[0], noteIds[1], 'fake-id'] }],
        },
      },
    },
  })
  assert.equal(clusterApplied.isError, undefined)
  assert.deepEqual(clusterApplied.structuredContent.clusters[0].noteIds, [noteIds[0], noteIds[1]])
})

test('Antigravity 零文本 Key 补齐 4 处漏点：备稿箱送去成稿原地填充、贴入成稿免报错、切换横幅风格自动走协作', async t => {
  const { act, getState, prepAct, refresh, setState, stopCollabWatch } = await import('../client/state.js')
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-4gaps-'))
  const runtime = await createMcpRuntime({ dataDir, env: {} })

  const prevHostKind = getHostKind()
  const prevBridge = getHostBridge()
  const prevTransport = getApiTransport()
  const prevSnap = getState()

  t.after(async () => {
    stopCollabWatch()
    setHostKind(prevHostKind)
    setHostBridge(prevBridge)
    setApiTransport(prevTransport)
    setState(prevSnap)
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  const sentCollab = []
  setHostKind('antigravity')
  setHostBridge({
    canSendMessage: () => true,
    async sendMessage(text) {
      sentCollab.push(text)
      return { sent: true, copied: false }
    },
  })
  setApiTransport(async (path, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase()
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body
    const res = await runtime.handleRequest({
      method: 'tools/call',
      params: { name: 'studio_api', arguments: { method, path, ...(body !== undefined ? { body } : {}) } },
    })
    assert.equal(res.structuredContent.ok, true, res.structuredContent?.body?.error)
    return res.structuredContent.body
  })

  await refresh()

  // 1. 备稿箱建袋 + 记纸条 + mode="ai" 送去成稿：不直调后端 pipeline.draft 报错，且原地关联填充初稿
  const createdBag = await prepAct('prep/bags', { title: '把零散纸条变成爆款长文' })
  const bagId = createdBag.bag.id
  await prepAct('prep/notes', { text: '核心素材：记录自己一周内三次重构工作流的真实耗时。', bagId })

  const promotedAi = await prepAct('prep/bags/promote', { bagId, mode: 'ai', title: '把零散纸条变成爆款长文' })
  assert.ok(promotedAi?.articleId)
  assert.equal(promotedAi.current.notice, null, '送去成稿不应触发后端 NO_MODEL 报错')
  assert.equal(sentCollab.length, 1, 'mode="ai" 送去成稿应自动派发 draft 协作任务')
  assert.match(sentCollab[0], /"task":"draft"/)
  assert.match(sentCollab[0], new RegExp(`"articleId":"${promotedAi.articleId}"`))
  stopCollabWatch()

  const draftPrompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'draft', articleId: promotedAi.articleId } },
  })
  assert.equal(draftPrompt.isError, undefined, draftPrompt.content?.[0]?.text)
  assert.equal(draftPrompt.structuredContent.articleId, promotedAi.articleId)
  assert.match(draftPrompt.structuredContent.user, /三次重构工作流/)

  const draftApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'draft',
        articleId: promotedAi.articleId,
        result: { markdown: '# 把零散纸条变成爆款长文\n\n第一段记录三次重构工作流的真实耗时。\n\n第二段总结沉淀方法。' },
      },
    },
  })
  assert.equal(draftApplied.isError, undefined, draftApplied.content?.[0]?.text)
  assert.equal(draftApplied.structuredContent.articleId, promotedAi.articleId, '必须原地写入已关联稿件而非新建重复稿')
  const storedAfterDraft = (await runtime.store.read()).articles
  assert.equal(storedAfterDraft.length, 1)
  assert.equal(storedAfterDraft[0].sourceBagId, bagId)
  assert.ok(storedAfterDraft[0].blocks.length >= 2)

  // 2. 备稿箱 mode="import" 导入成稿：传 titles=false，不触发后端 pipeline.titles 报错
  const importBag = await prepAct('prep/bags', { title: '导入现成文章测试袋' })
  const promotedImport = await prepAct('prep/bags/promote', {
    bagId: importBag.bag.id,
    mode: 'import',
    markdown: '# 现成导入文章\n\n这是现成导入的正文段落。',
  })
  assert.ok(promotedImport?.articleId)
  assert.equal(promotedImport.current.notice, null)

  // 3. 切换未生成过的开头横幅风格（banner/style）：先保存风格不报 NO_MODEL，并自动派发 banner 协作
  await act('articles/select', { id: promotedAi.articleId })
  const prevSentCount = sentCollab.length
  const bannerSwitched = await act('banner/style', { id: promotedAi.articleId, style: 'card' })
  assert.equal(bannerSwitched, true)
  assert.equal(sentCollab.length, prevSentCount + 1, '切换到未生成过的横幅风格应自动触发 banner 协作')
  assert.match(sentCollab.at(-1), /"task":"banner"/)
  assert.match(sentCollab.at(-1), /"style":"card"/)
  stopCollabWatch()

  // 4. 贴入已有文章（titles: false）不触发后端 pipeline.titles 报错
  const pastedOk = await act('articles/new', { id: undefined, markdown: '# 贴入测试文章\n\n正文内容。', titles: false })
  assert.equal(pastedOk, true)
  assert.equal(getState().data.current.notice, null)
})

test('Antigravity 模式切换：启用自有 API 直连后选择订阅模型或切回免 Key 模式应立即生效且保留已保存 Key', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-mode-switch-'))
  const pluginDataDir = await mkdtemp(join(tmpdir(), 'ws-ag-mode-plugin-'))
  const runtime = await createMcpRuntime({ dataDir, env: { PLUGIN_DATA: pluginDataDir } })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
    await rm(pluginDataDir, { recursive: true, force: true })
  })

  // 1. 启用自有 API 直连（deepseek-chat）
  const setDirect = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_llm_config',
      arguments: {
        action: 'set',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        apiKey: 'sk-test-direct-key-1234',
      },
    },
  })
  assert.equal(setDirect.structuredContent.configured, true)
  assert.equal(setDirect.structuredContent.mode, 'direct')
  const stateDirect = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  assert.equal(stateDirect.structuredContent.body.model, 'deepseek-chat')

  // 2. 在订阅模型页点击选择一个 agy 订阅模型 -> 必须立即切回免 Key 订阅模式（state.model === null），同时保留已存 Key
  const pickedSub = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_llm_config',
      arguments: { action: 'set_agy_model', agyModel: 'gemini-4-neon-medium' },
    },
  })
  assert.equal(pickedSub.structuredContent.configured, false)
  assert.equal(pickedSub.structuredContent.mode, 'subscription')
  assert.equal(pickedSub.structuredContent.agyModel, 'gemini-4-neon-medium')
  assert.equal(pickedSub.structuredContent.hasSavedKey, true)
  assert.equal(pickedSub.structuredContent.hasApiKey, true)

  const stateSub = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  assert.equal(stateSub.structuredContent.body.model, null)

  // 3. 留空 apiKey 重新点「保存并启用直连」或 set_mode("direct")，无需重填 Key 即可恢复直连
  const backToDirect = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_llm_config',
      arguments: { action: 'set', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: '' },
    },
  })
  assert.equal(backToDirect.structuredContent.configured, true)
  assert.equal(backToDirect.structuredContent.mode, 'direct')
  assert.equal(backToDirect.structuredContent.agyModel, 'gemini-4-neon-medium')

  // 4. 点「切回免 Key 订阅模式」（set_mode: subscription）切回免 Key 且仍保留 Key
  const backToSub = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_llm_config', arguments: { action: 'set_mode', mode: 'subscription' } },
  })
  assert.equal(backToSub.structuredContent.configured, false)
  assert.equal(backToSub.structuredContent.mode, 'subscription')
  assert.equal(backToSub.structuredContent.hasSavedKey, true)
  const stateSub2 = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  assert.equal(stateSub2.structuredContent.body.model, null)

  // 5. 清除直连配置后，彻底移除已存 Key 但保留 agyModel
  const cleared = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_llm_config', arguments: { action: 'clear' } },
  })
  assert.equal(cleared.structuredContent.configured, false)
  assert.equal(cleared.structuredContent.hasSavedKey, false)
  assert.equal(cleared.structuredContent.agyModel, 'gemini-4-neon-medium')
})

test('Antigravity 协作：小红书整套 6000 / 单页 3000 保留多行格式，超限明确报错不静默截断', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-xhs-prompt-limit-'))
  const runtime = await createMcpRuntime({ dataDir, env: {} })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  const created = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: {
        action: 'new',
        markdown: '# 深紫双色网点视觉实验\n\n第一段说明深紫双色网点与 Risograph 印刷质感。\n\n第二段记录实测排版留白与网格节奏。',
      },
    },
  })
  assert.equal(created.isError, undefined)
  const articleId = created.structuredContent.articleId

  const longDesignPrompt = [
    '深紫双色网点 × 实验性视觉设计',
    '',
    '1. 色彩严格控制在深紫与洋红，绝不偏蓝',
    '2. 细节：' + '保留网点密度与双色套印错位质感。'.repeat(60),
    '3. 尾页保留深紫网格收束。',
  ].join('\n')

  // 超 6000 字应报错而非截断
  const overPlan = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'xhs_plan', articleId, params: { designPrompt: '紫'.repeat(6001) } } },
  })
  assert.equal(overPlan.isError, true)
  assert.match(overPlan.content[0].text, /6000/)

  const okPlan = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'xhs_plan', articleId, params: { designPrompt: longDesignPrompt } } },
  })
  assert.equal(okPlan.isError, undefined, okPlan.content?.[0]?.text)
  assert.equal(okPlan.structuredContent.designPrompt, longDesignPrompt)
  assert.ok(okPlan.structuredContent.system.includes('3. 尾页保留深紫网格收束。'))

  // 落盘一套卡片后测单页重绘 3000 限制与多行保留
  const deckApplied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'xhs',
        articleId,
        params: { designPrompt: longDesignPrompt },
        result: {
          deckStyle: 'editorial',
          title: '深紫双色网点实验',
          body: '这是一段超过一百字的小红书正文内容，记录我们在做深紫双色网点实验性视觉设计过程中的完整配色、网格和排版经验。'.repeat(2),
          tags: ['视觉设计', '网点实验', '小红书'],
          cards: [
            { kind: 'cover', heading: '深紫双色网点', lines: ['实验视觉'], html: '<div class="c1"><h1>深紫双色网点</h1></div>', source: [] },
            { kind: 'list', heading: '色彩规范', lines: ['深紫主底', '洋红点缀'], html: '<div class="c2"><h2>色彩规范</h2></div>', source: [] },
            { kind: 'steps', heading: '网点层叠', lines: ['一步', '二步', '三步'], html: '<div class="c3"><h2>网点层叠</h2></div>', source: [] },
            { kind: 'quote', heading: '关键判断', lines: ['深紫网点绝不偏蓝'], html: '<div class="c4"><blockquote>深紫网点绝不偏蓝</blockquote></div>', source: [] },
            { kind: 'end', heading: '收藏备用', lines: ['实操清单'], html: '<div class="c5"><h2>收藏备用</h2></div>', source: [] },
          ],
        },
      },
    },
  })
  assert.equal(deckApplied.isError, undefined, deckApplied.content?.[0]?.text)

  const overRedesign = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'xhs_redesign_card', articleId, params: { cardIndex: 1, cardPrompt: '改'.repeat(3001) } } },
  })
  assert.equal(overRedesign.isError, true)
  assert.match(overRedesign.content[0].text, /3000/)

  const longCardPrompt = [
    '重绘这一页：',
    '- 顶部用深紫双色半调网点 Banner',
    '- 中间信息块：' + '保留大留白与实验性错位排版。'.repeat(50),
    '- 底部保留页码标尺',
  ].join('\n')
  const okRedesign = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'xhs_redesign_card', articleId, params: { cardIndex: 1, cardPrompt: longCardPrompt } } },
  })
  assert.equal(okRedesign.isError, undefined, okRedesign.content?.[0]?.text)
  const parsedUser = JSON.parse(okRedesign.structuredContent.user)
  assert.equal(parsedUser.designPrompt, longDesignPrompt)
  assert.equal(parsedUser.userInstruction, longCardPrompt)
})

test('Antigravity 协作：新稿默认关闭横幅，但未指定 style 时生成横幅仍兜底 poster 风格', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ws-ag-banner-fallback-'))
  const runtime = await createMcpRuntime({ dataDir, env: {} })
  t.after(async () => {
    await runtime.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  const created = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: { action: 'new', markdown: '# 默认无横幅新稿\n\n正文一段。' },
    },
  })
  assert.equal(created.isError, undefined)
  const articleId = created.structuredContent.articleId

  const prompt = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_get_prompt', arguments: { task: 'banner', articleId } },
  })
  assert.equal(prompt.isError, undefined, prompt.content?.[0]?.text)
  assert.equal(prompt.structuredContent.style, 'poster')

  const applied = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'banner',
        articleId,
        result: {
          style: 'poster',
          poster: {
            kicker: '实测记录',
            title1: '默认关闭横幅',
            title2: '按需生成体验',
            subtitle: '未指定风格时兜底大字海报',
          },
        },
      },
    },
  })
  assert.equal(applied.isError, undefined, applied.content?.[0]?.text)
  assert.equal(applied.structuredContent.style, 'poster')

  // 对新稿直接写入非 poster 风格（如 card）时，也必须同步生效到 current.banner.style 与实际排版 HTML
  const created2 = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_edits',
      arguments: { action: 'new', markdown: '# 标题卡新稿\n\n正文内容。' },
    },
  })
  assert.equal(created2.isError, undefined)
  const cardArticleId = created2.structuredContent.articleId

  const appliedCard = await runtime.handleRequest({
    method: 'tools/call',
    params: {
      name: 'studio_apply_result',
      arguments: {
        task: 'banner',
        articleId: cardArticleId,
        params: { style: 'card' },
        result: {
          style: 'card',
          card: {
            kicker: '方法拆解',
            title1: '标题卡生效测试',
            title2: '写回即生效',
            subtitle: '同步到排版预览',
          },
        },
      },
    },
  })
  assert.equal(appliedCard.isError, undefined, appliedCard.content?.[0]?.text)
  assert.equal(appliedCard.structuredContent.style, 'card')

  const stateRes = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: 'state' } },
  })
  const stateBody = stateRes.structuredContent.body
  assert.equal(stateBody.current.id, cardArticleId)
  assert.equal(stateBody.current.banner.style, 'card')
  assert.equal(stateBody.current.banner.ready, true)

  const layoutRes = await runtime.handleRequest({
    method: 'tools/call',
    params: { name: 'studio_api', arguments: { method: 'GET', path: `layout?id=${encodeURIComponent(cardArticleId)}` } },
  })
  assert.equal(layoutRes.structuredContent.ok, true, JSON.stringify(layoutRes.structuredContent))
  const html = layoutRes.structuredContent.body.html
  const match = html.match(/const D=(\{[^\n]*\});?\n/)
  assert.ok(match, '排版 HTML 应包含内嵌数据 D')
  const layoutData = JSON.parse(match[1])
  assert.equal(layoutData.studio_options.banner.style, 'card')
  assert.equal(layoutData.studio_options.banner.ready, true)
  assert.ok(Object.values(layoutData.banners ?? {}).some(v => String(v).includes('标题卡生效测试')) || JSON.stringify(layoutData).includes('标题卡生效测试'))
})
