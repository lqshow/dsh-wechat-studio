import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createMcpRuntime, detectLegacyIsolatedData, invokeHandler, resolveAntigravityDataDir } from '../antigravity/mcp-server.mjs'
import { rewritePreviewFields } from '../antigravity/rewrite.mjs'
import { apiUrl, getApiBase, getApiTransport, getHostBridge, getHostKind, normalizeApiUrl, normalizeHtmlAssetUrls, resolveHtmlAssetUrls, setApiBase, setApiTransport, setHostBridge, setHostKind } from '../client/runtime.js'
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
  assert.equal(plugin.version, pkg.version)
  assert.equal(plugin.logo, 'icon.svg')
  assert.ok(existsSync(join(ROOT, plugin.logo)), 'logo file must exist')
  assert.ok(existsSync(join(ROOT, 'rules/AGENTS.md')), 'rules/AGENTS.md must exist')
  assert.ok(existsSync(join(ROOT, 'antigravity/studio-app.html')), 'antigravity/studio-app.html must exist')
  assert.equal(mcp.mcpServers.studio.command, 'node')
  assert.deepEqual(mcp.mcpServers.studio.args, ['${PLUGIN_ROOT}/antigravity/mcp-server.mjs'])
  assert.equal(mcp.mcpServers.studio.tools.open_studio.eager, true)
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

    setApiBase('http://127.0.0.1:43210/abc/wechat-studio/')
    assert.equal(apiUrl('cover/image?id=1'), 'http://127.0.0.1:43210/abc/wechat-studio/cover/image?id=1')
    assert.equal(apiUrl('wechat-studio/prep/assets?id=x'), 'http://127.0.0.1:43210/abc/wechat-studio/prep/assets?id=x')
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
