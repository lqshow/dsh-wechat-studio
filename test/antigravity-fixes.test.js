import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createAgyRunner } from '../antigravity/agy-runner.mjs'
import { resolveAntigravityLlmState, saveAntigravityLlmConfig } from '../antigravity/llm-config.mjs'
import { createMcpRuntime } from '../antigravity/mcp-server.mjs'
import { getApiTransport, getHostBridge, getHostKind, setApiTransport, setHostBridge, setHostKind } from '../client/runtime.js'

async function tempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('直连配置：更换接口地址的来源时不沿用旧 API Key', async t => {
  const file = join(await tempDir(t, 'ws-llm-'), 'llm.json')
  saveAntigravityLlmConfig(file, { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-old-provider' }, {})

  assert.throws(
    () => saveAntigravityLlmConfig(file, { baseUrl: 'https://openrouter.ai/api/v1', model: 'x', apiKey: '' }, {}),
    err => err.status === 400 && /API Key/.test(err.message),
  )
  const kept = resolveAntigravityLlmState(file, {})
  assert.equal(kept.baseUrl, 'https://api.deepseek.com/v1')
  assert.equal(kept.apiKey, 'sk-old-provider')

  // 同一来源只改路径或模型，仍可留空沿用
  saveAntigravityLlmConfig(file, { baseUrl: 'https://api.deepseek.com/beta', model: 'deepseek-reasoner', apiKey: '' }, {})
  assert.equal(resolveAntigravityLlmState(file, {}).apiKey, 'sk-old-provider')

  saveAntigravityLlmConfig(file, { baseUrl: 'https://openrouter.ai/api/v1', model: 'x', apiKey: 'sk-new-provider' }, {})
  assert.equal(resolveAntigravityLlmState(file, {}).apiKey, 'sk-new-provider')
})

test('agy 后台任务：同稿件同类任务的不同请求不被静默合并', async t => {
  const spawned = []
  const spawnImpl = (_bin, args) => {
    const child = new EventEmitter()
    child.stdout = null
    child.stderr = null
    child.kill = () => {}
    spawned.push({ args, child })
    return child
  }
  const runner = createAgyRunner({
    dataDir: await tempDir(t, 'ws-agy-'),
    spawnImpl,
    detectImpl: () => ({ available: true, bin: '/x/agy' }),
    idleTimeoutMs: 0,
  })
  const first = runner.startJob({ prompt: '改第 3 段', task: 'fix_block', articleId: 'a1' })
  // 完全相同的请求（连点）仍复用同一个任务
  assert.equal(runner.startJob({ prompt: '改第 3 段', task: 'fix_block', articleId: 'a1' }).id, first.id)
  assert.equal(spawned.length, 1)
  assert.throws(
    () => runner.startJob({ prompt: '改第 5 段', task: 'fix_block', articleId: 'a1' }),
    err => err.status === 409,
  )
  spawned[0].child.emit('close', 0, null)
  assert.notEqual(runner.startJob({ prompt: '改第 5 段', task: 'fix_block', articleId: 'a1' }).id, first.id)
})

test('协作写回缺少版本基线时拒绝，重复写回不会执行两次；桥接服务收到畸形地址不崩溃', async t => {
  const runtime = await createMcpRuntime({
    dataDir: await tempDir(t, 'ws-data-'),
    env: { PLUGIN_DATA: await tempDir(t, 'ws-plugin-') },
    agyRunnerOptions: { detectImpl: () => ({ available: false, bin: null }) },
  })
  t.after(() => runtime.close())
  const call = (name, args) => runtime.handleRequest({ method: 'tools/call', params: { name, arguments: args } })

  const created = await call('studio_apply_edits', { action: 'new', markdown: '# T\n\n段一\n\n段二\n\n段三' })
  const articleId = created.structuredContent.articleId
  await call('studio_get_prompt', { task: 'chat', articleId, params: { message: '删第一段' } })
  const result = { reply: 'ok', ops: [{ op: 'delete', block: 1 }] }
  const firstApply = await call('studio_apply_result', { task: 'chat', articleId, result })
  assert.ok(!firstApply.isError)
  const secondApply = await call('studio_apply_result', { task: 'chat', articleId, result })
  assert.equal(secondApply.isError, true)
  assert.match(secondApply.content[0].text, /studio_get_prompt/)
  const article = (await runtime.store.read()).articles.find(a => a.id === articleId)
  assert.deepEqual(article.blocks.map(b => b.text), ['段二', '段三'])

  const port = Number(new URL(runtime.bridge.origin).port)
  const statusLine = await new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'))
    sock.once('data', chunk => { resolve(String(chunk).split('\r\n')[0]); sock.destroy() })
    sock.once('error', reject)
  })
  assert.match(statusLine, / 400 /)
})

test('前端：agy 任务结束但未写回时提示失败而不是「已完成」', async t => {
  const { getState, setState, startCollabWatch, stopCollabWatch } = await import('../client/state.js')
  const prev = { kind: getHostKind(), bridge: getHostBridge(), transport: getApiTransport() }
  t.after(() => {
    stopCollabWatch({ cancelJob: false })
    setHostKind(prev.kind)
    setHostBridge(prev.bridge)
    setApiTransport(prev.transport)
    setState({ collabWatch: null, toast: null })
  })
  setHostKind('antigravity')
  setApiTransport(async () => ({ articles: [], current: null }))
  setHostBridge({ getHeadlessJob: async () => ({ id: 'j1', status: 'succeeded', applied: false }) })
  setState({ toast: null })
  startCollabWatch('生成候选标题', { task: 'titles', articleId: 'a1', jobId: 'j1' })
  await new Promise(resolve => setTimeout(resolve, 1500))
  assert.equal(getState().collabWatch, null)
  assert.equal(getState().toast?.error, true)
  assert.match(getState().toast?.text ?? '', /未写回/)
})

test('环境变量：通用 OPENAI_API_KEY 没配接口地址时不自动启用直连，避免把 Key 发给默认服务商', async t => {
  const file = join(await tempDir(t, 'ws-llm-env-'), 'none.json')
  const bare = resolveAntigravityLlmState(file, { OPENAI_API_KEY: 'sk-openai-real' })
  assert.equal(bare.configured, false)
  assert.equal(bare.apiKey, '')
  assert.equal(bare.hasEnvKey, false)

  const paired = resolveAntigravityLlmState(file, { OPENAI_API_KEY: 'sk-x', OPENAI_BASE_URL: 'https://api.openai.com/v1' })
  assert.equal(paired.configured, true)
  assert.equal(paired.baseUrl, 'https://api.openai.com/v1')

  // 插件专属变量是明确为本插件配置的，保持原有默认
  assert.equal(resolveAntigravityLlmState(file, { WECHAT_STUDIO_API_KEY: 'sk-studio' }).configured, true)
})

test('直连流式：中途断开或流内报错都要报错，不把半截内容当成功', async () => {
  const { createStandaloneCtx } = await import('../src/cli-llm.js')
  const { callModel } = await import('../src/ai.js')
  const enc = new TextEncoder()
  const sse = lines => async () => new Response(
    new ReadableStream({ start(c) { for (const line of lines) c.enqueue(enc.encode(line)); c.close() } }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  )
  const run = lines => callModel(createStandaloneCtx({ apiKey: 'k', fetchImpl: sse(lines) }), { system: 's', user: 'u', task: 't' })
  const delta = text => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`

  await assert.rejects(run([delta('半篇文')]), /中途断开/)
  await assert.rejects(
    run([delta('开头'), 'data: {"error":{"message":"upstream overloaded","code":502}}\n\n', 'data: [DONE]\n\n']),
    // 给用户看白话，原文留在 rawMessage
    err => err.message === '上游模型服务暂时繁忙或网络超时，请点击重试' && /upstream overloaded/.test(err.rawMessage),
  )
  assert.equal(await run([delta('完整'), 'data: [DONE]\n\n']), '完整')
  // 有的服务商不发 [DONE]，只在最后一块带 finish_reason
  assert.equal(await run([delta('完整'), 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n']), '完整')
})

test('协作写回：单段改写重复写回被拒且保留原文；draft 不覆盖已有正文', async t => {
  const runtime = await createMcpRuntime({
    dataDir: await tempDir(t, 'ws-data2-'),
    env: { PLUGIN_DATA: await tempDir(t, 'ws-plugin2-') },
    agyRunnerOptions: { detectImpl: () => ({ available: false, bin: null }) },
  })
  t.after(() => runtime.close())
  const call = (name, args) => runtime.handleRequest({ method: 'tools/call', params: { name, arguments: args } })
  const readArticle = async id => (await runtime.store.read()).articles.find(a => a.id === id)

  const created = await call('studio_apply_edits', { action: 'new', markdown: '# T\n\n原文一\n\n原文二' })
  const articleId = created.structuredContent.articleId
  const blockId = (await readArticle(articleId)).blocks[0].id
  await call('studio_get_prompt', { task: 'fix_block', articleId, params: { blockId } })
  const apply = () => call('studio_apply_result', { task: 'fix_block', articleId, params: { blockId }, result: { text: '改写后' } })
  assert.ok(!(await apply()).isError)
  assert.equal((await apply()).isError, true)
  const block = (await readArticle(articleId)).blocks[0]
  assert.equal(block.prev, '原文一')
  assert.equal(block.check.fixes, 1)

  const overwrite = await call('studio_apply_result', { task: 'draft', articleId, result: { markdown: '# 新\n\n全新正文' } })
  assert.equal(overwrite.isError, true)
  assert.deepEqual((await readArticle(articleId)).blocks.map(b => b.text), ['改写后', '原文二'])
})

test('前端：对话模式下同一请求连点只发送一次', async t => {
  const { act, setState, stopCollabWatch } = await import('../client/state.js')
  const prev = { kind: getHostKind(), bridge: getHostBridge() }
  t.after(() => {
    stopCollabWatch({ cancelJob: false })
    setHostKind(prev.kind)
    setHostBridge(prev.bridge)
    setState({ data: null, collabWatch: null, toast: null })
  })
  let sent = 0
  setHostKind('antigravity')
  setHostBridge({ canSendMessage: () => true, sendMessage: async () => { sent += 1; return { sent: true } } })
  setState({ collabWatch: null, data: { model: null, current: { id: 'a1', title: 't', blocks: [] }, articles: [] } })

  await Promise.all([act('titles/regen'), act('titles/regen')])
  await act('titles/regen')
  assert.equal(sent, 1)
  // 不同请求不受影响
  await act('block/fix', { blockId: 'b1' })
  assert.equal(sent, 2)
})

test('MCP App CSP resourceDomains 放行微信图床/头像域名并合并自定义 R2、参考图与头像来源', async t => {
  const { updateSettings } = await import('../src/settings.js')
  const dataDir = await tempDir(t, 'ws-csp-data-')
  const runtime = await createMcpRuntime({
    dataDir,
    env: { PLUGIN_DATA: await tempDir(t, 'ws-csp-plugin-') },
    agyRunnerOptions: { detectImpl: () => ({ available: false, bin: null }) },
  })
  t.after(() => runtime.close())

  // 默认配置下即放行本地桥接、Cloudinary 与微信图床/头像通配域
  const initialList = await runtime.handleRequest({ method: 'resources/list' })
  const initialDomains = initialList.resources[0]._meta.ui.csp.resourceDomains
  for (const expected of [
    runtime.bridge.origin,
    'https://res.cloudinary.com',
    'https://qpic.cn',
    'https://*.qpic.cn',
    'https://qlogo.cn',
    'https://*.qlogo.cn',
  ]) {
    assert.ok(initialDomains.includes(expected), `resourceDomains 缺少 ${expected}`)
  }

  // 配置 R2、自定义参考图及公众号缓存头像（含已覆盖的微信子域与自定义域名）后，resources/read 动态补全且不重复
  await updateSettings(dataDir, {
    r2: { publicBaseUrl: 'https://r2.example.com/assets/' },
    portraitUrl: 'https://portrait.example.org/me.png',
    mp: { headImg: 'http://wx.qlogo.cn/mmopen/demo/0' },
  })
  const readCustom = await runtime.handleRequest({
    method: 'resources/read',
    params: { uri: 'ui://wechat-studio/studio.html' },
  })
  const customDomains = readCustom.contents[0]._meta.ui.csp.resourceDomains
  assert.ok(customDomains.includes('https://r2.example.com'))
  assert.ok(customDomains.includes('https://portrait.example.org'))
  // 微信子域已由 https://*.qlogo.cn 覆盖，不应重复塞入具体子域
  assert.equal(customDomains.includes('https://wx.qlogo.cn'), false)
  assert.equal(customDomains.includes('http://wx.qlogo.cn'), false)
  assert.equal(new Set(customDomains).size, customDomains.length)

  // 当 portraitUrl 为微信图床且 mp.headImg 为外部自定义 HTTPS 域名时，去重且放行自定义头像源
  await updateSettings(dataDir, {
    r2: { publicBaseUrl: 'https://res.cloudinary.com/demo' },
    portraitUrl: 'https://mmbiz.qpic.cn/mmbiz_png/demo/0',
    mp: { headImg: 'https://avatar.example.net/logo.png' },
  })
  const readWechatPortrait = await runtime.handleRequest({
    method: 'resources/read',
    params: { uri: 'ui://wechat-studio/studio.html' },
  })
  const nextDomains = readWechatPortrait.contents[0]._meta.ui.csp.resourceDomains
  assert.ok(nextDomains.includes('https://avatar.example.net'))
  assert.equal(nextDomains.includes('https://mmbiz.qpic.cn'), false)
  assert.equal(new Set(nextDomains).size, nextDomains.length)
})
