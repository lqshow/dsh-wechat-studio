// test/image-recovery.test.js
// #52 后续：服务商已生成、成稿台没下载回来时，封面与图库都能「重新下载」，不重新生成、不泄露临时地址。
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { createArticle } from '../src/article.js'
import { providerMeta } from '../src/cover-options.js'
import { generateCompatCover, recoverGeneratedImage } from '../src/cover.js'
import { route } from '../src/host.js'
import { libraryStoreFor } from '../src/image-library.js'
import { listImageRecoveries, saveImageRecovery } from '../src/image-recovery.js'
import { formatRecoveryDeadline } from '../client/recovery-deadline.js'
import { updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buf => {
  let crc = 0xffffffff
  for (const byte of buf) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function makePng(width, height) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 2
  const raw = Buffer.alloc((width * 3 + 1) * height)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const PNG_BYTES = makePng(94, 40)
const SECRET_URL = 'https://relay.example.com/files/cover.png?token=private-token'
const DASHSCOPE = 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
const BAILIAN_URL = 'https://dashscope-result.example/cover.png?Signature=private-sig'
const COMPAT = { compatBaseUrl: 'https://relay.example.com/v1', compatKey: 'sk-compat-secret-9876', compatModel: 'Qwen/Qwen-Image' }
const timeout = () => { throw new DOMException('timeout', 'TimeoutError') }
const jsonRes = body => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const recoveryDir = root => join(root, '.jobs', 'image-recovery')
const recoveryFiles = async root => (await readdir(recoveryDir(root)).catch(() => [])).filter(name => name.endsWith('.json'))

async function host({ fetch, settings, store = null }) {
  const activeStore = store ?? new Store(mkdtempSync(join(tmpdir(), 'ws-recover-')))
  let article = null
  if (!store) {
    article = createArticle({ markdown: '# 重新下载测试\n\n这是一段用来生成封面的正文内容，写得稍微长一点方便模型理解主题。' })
    await activeStore.update(state => { state.articles.push(article); state.currentId = article.id })
    await updateSettings(activeStore.root, settings)
  }
  const deps = { ctx: { get: () => null }, store: activeStore, pipeline: { job: () => null }, fetchImpl: (...args) => fetch(...args) }
  const request = async (path, payload) => {
    const req = { url: `/wechat-studio/${path}`, method: payload === undefined ? 'GET' : 'POST', headers: {}, async *[Symbol.asyncIterator]() { if (payload !== undefined) yield Buffer.from(JSON.stringify(payload)) } }
    let status = 200
    let body
    const res = {
      headers: {},
      set statusCode(value) { status = value },
      get statusCode() { return status },
      setHeader(name, value) { this.headers[name] = value },
      end(value) { body = value ? JSON.parse(value) : value },
    }
    // route() 抛出的错误由 createHandler 统一转成 JSON，这里按同样的规则还原状态码。
    try {
      await route(deps, req, res)
    } catch (err) {
      return { status: err.status || 500, body: { error: err.message } }
    }
    return { status, body }
  }
  return { store: activeStore, article, request }
}

async function until(read, done) {
  for (let i = 0; i < 300; i++) {
    const value = await read()
    if (done(value)) return value
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('等待超时')
}

test('自定义接口：下载超时带上 recovery，同源地址重新下载时用当前设置里的 Key', async () => {
  let mode = 'timeout'
  const seen = []
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url: String(url), auth: init.headers?.authorization ?? null })
    if (String(url).endsWith('/images/generations')) return jsonRes({ data: [{ url: '/files/cover.png?token=private-token' }] })
    if (mode === 'timeout') timeout()
    if (mode === 'gone') return new Response('gone', { status: 404 })
    return new Response(PNG_BYTES)
  }
  const options = { apiKey: COMPAT.compatKey, model: COMPAT.compatModel, baseUrl: COMPAT.compatBaseUrl, format: 'png' }
  const err = await generateCompatCover('p', options, fetchImpl).catch(e => e)
  assert.equal(err.nonRetryable, true)
  assert.doesNotMatch(err.message, /private-token/)
  assert.equal(err.recovery.provider, 'openai-compat')
  assert.equal(err.recovery.url, SECRET_URL)
  assert.equal(err.recovery.sameOrigin, true)
  assert.ok(Date.parse(err.recovery.expiresAt) > Date.now())
  assert.equal(JSON.stringify(err.recovery).includes(COMPAT.compatKey), false, 'recovery 不保存 API Key')

  mode = 'ok'
  seen.length = 0
  const image = await recoverGeneratedImage(err.recovery, { apiKey: 'sk-rotated', baseUrl: COMPAT.compatBaseUrl }, fetchImpl)
  assert.equal(image.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.deepEqual(seen, [{ url: SECRET_URL, auth: 'Bearer sk-rotated' }], '只下载图片，不再调用生图接口')

  seen.length = 0
  await recoverGeneratedImage(err.recovery, { apiKey: 'sk-other', baseUrl: 'https://another.example.com/v1' }, fetchImpl)
  assert.equal(seen[0].auth, null, '接口地址换了就不再把 Key 发给旧地址')

  mode = 'gone'
  const gone = await recoverGeneratedImage(err.recovery, { apiKey: 'k', baseUrl: COMPAT.compatBaseUrl }, fetchImpl).catch(e => e)
  assert.equal(gone.linkGone, true)
  assert.match(gone.message, /已失效.*HTTP 404.*会再次计费/)

  const httpNotSameOrigin = await recoverGeneratedImage({ ...err.recovery, sameOrigin: false, url: 'http://relay.example.com/x.png' }, { baseUrl: 'https://another.example.com/v1' }, fetchImpl).catch(e => e)
  assert.equal(httpNotSameOrigin.linkGone, true)

  const httpSwitched = await recoverGeneratedImage({ ...err.recovery, sameOrigin: true, url: 'http://relay.example.com/x.png' }, { baseUrl: 'https://another.example.com/v1' }, fetchImpl).catch(e => e)
  assert.equal(httpSwitched.authRequired, true)
  assert.equal(httpSwitched.linkGone, undefined)
})

test('下载遇到网络中断或 5xx 也保留 recovery；4xx 不保留', async () => {
  for (const [reply, recoverable] of [[() => { throw new TypeError('fetch failed') }, true], [() => new Response('x', { status: 502 }), true], [() => new Response('x', { status: 403 }), false]]) {
    const fetchImpl = async url => (String(url).endsWith('/images/generations') ? jsonRes({ data: [{ url: SECRET_URL }] }) : reply())
    const err = await generateCompatCover('p', { apiKey: 'k', model: 'm', baseUrl: COMPAT.compatBaseUrl }, fetchImpl).catch(e => e)
    assert.equal(Boolean(err.recovery), recoverable, err.message)
    assert.doesNotMatch(err.message, /private-token/)
  }
})

test('封面：下载超时后记在本机，重新下载补回原批次，不重新生成', async () => {
  let downloads = 0
  let generations = 0
  let mode = 'timeout'
  const fetch = async url => {
    if (url === DASHSCOPE) {
      generations += 1
      return jsonRes({ output: { choices: [{ message: { content: [{ image: BAILIAN_URL }] } }] } })
    }
    downloads += 1
    if (mode === 'timeout') timeout()
    return new Response(PNG_BYTES)
  }
  const meta = providerMeta('bailian')
  const { store, article, request } = await host({ fetch, settings: { coverProvider: 'bailian', [meta.keyField]: 'sk-bl', [meta.modelField]: 'wan2.7-image-pro' } })
  await request('cover/generate', { id: article.id, style: 'classic', resolution: '2K', count: 2, format: 'png', prompt: '一张简洁的科技封面' })
  const state = await until(async () => (await request('state')).body.current, current => !current.coverJob && current.coverRuns?.at(-1)?.status !== 'running')
  const run = state.coverRuns.at(-1)
  assert.equal(run.status, 'failed')
  assert.equal(generations, 1, '下载失败后不再生成第 2 张')
  assert.equal(run.recoverable.length, 1)
  assert.deepEqual(Object.keys(run.recoverable[0]).sort(), ['expiresAt', 'id', 'index'])
  assert.equal(JSON.stringify(state).includes('private-sig'), false, '状态里不出现临时地址')
  const [file] = await recoveryFiles(store.root)
  assert.ok(file)
  assert.match(await readFile(join(recoveryDir(store.root), file), 'utf8'), /private-sig/)

  mode = 'ok'
  const recovered = await request('cover/recover', { id: article.id, runId: run.id, recoveryId: run.recoverable[0].id })
  assert.equal(recovered.status, 200, recovered.body?.error)
  const after = (await request('state')).body.current
  const fixed = after.coverRuns.at(-1)
  assert.equal(fixed.images.length, 1)
  assert.equal(fixed.status, 'succeeded')
  assert.deepEqual(fixed.errors, [])
  assert.equal(fixed.recoverable, undefined)
  assert.equal(after.cover.id, fixed.images[0].id)
  assert.equal(after.coverError, null)
  assert.equal(generations, 1)
  assert.deepEqual(await recoveryFiles(store.root), [])

  const again = await request('cover/recover', { id: article.id, runId: run.id, recoveryId: run.recoverable[0].id })
  assert.equal(again.status, 404)
})

test('封面：重新下载时链接已过期或 404/410 失效，移除记录并提示只能重新生成', async () => {
  let mode = 'timeout'
  let goneStatus = 404
  const fetch = async url => {
    if (url === DASHSCOPE) return jsonRes({ output: { choices: [{ message: { content: [{ image: BAILIAN_URL }] } }] } })
    if (mode === 'timeout') timeout()
    return new Response('gone', { status: goneStatus })
  }
  const meta = providerMeta('bailian')
  for (const kind of ['expired', '404', '410']) {
    mode = 'timeout'
    goneStatus = kind === '410' ? 410 : 404
    const { store, article, request } = await host({ fetch, settings: { coverProvider: 'bailian', [meta.keyField]: 'sk-bl', [meta.modelField]: 'wan2.7-image-pro' } })
    await request('cover/generate', { id: article.id, style: 'classic', resolution: '2K', count: 1, format: 'png', prompt: '一张简洁的科技封面' })
    const run = (await until(async () => (await request('state')).body.current, c => !c.coverJob && c.coverRuns?.at(-1)?.status !== 'running')).coverRuns.at(-1)
    const slot = run.recoverable[0]
    if (kind === 'expired') {
      const path = join(recoveryDir(store.root), `${slot.id}.json`)
      const entry = JSON.parse(await readFile(path, 'utf8'))
      await writeFile(path, JSON.stringify({ ...entry, expiresAt: new Date(Date.now() - 1000).toISOString() }))
    }
    mode = 'gone'
    const res = await request('cover/recover', { id: article.id, runId: run.id, recoveryId: slot.id })
    assert.equal(res.status, 410, kind)
    assert.match(res.body.error, /重新生成/)
    assert.equal((await request('state')).body.current.coverRuns.at(-1).recoverable, undefined)
    assert.deepEqual(await recoveryFiles(store.root), [])
  }
})

test('回归 P2-1：自定义接口切换服务商后 401/403 保留恢复记录，不发新 Key，切回原服务商可取回', async () => {
  const seen = []
  let downloadMode = 'timeout'
  let authFailStatus = 401
  const fetch = async (url, init = {}) => {
    const auth = init.headers?.authorization ?? null
    seen.push({ url: String(url), auth })
    if (String(url).endsWith('/images/generations')) return jsonRes({ data: [{ url: '/files/cover.png?token=private-token' }] })
    if (downloadMode === 'timeout') timeout()
    if (auth !== `Bearer ${COMPAT.compatKey}`) return new Response('unauthorized', { status: authFailStatus })
    return new Response(PNG_BYTES)
  }
  const providerB = { compatBaseUrl: 'https://other-provider.example.com/v1', compatKey: 'sk-provider-b-key', compatModel: 'other-model' }

  // 封面场景：A 生图超时 -> 切到 B（401、403 均保留记录且不发送 B 的 Key）-> 切回 A 成功取回
  const coverCase = await host({ fetch, settings: { ...COMPAT, coverProvider: 'openai-compat' } })
  await coverCase.request('cover/generate', { id: coverCase.article.id, style: 'classic', resolution: '2K', count: 1, format: 'png', prompt: '测试封面提示词' })
  const run = (await until(async () => (await coverCase.request('state')).body.current, c => !c.coverJob && c.coverRuns?.at(-1)?.status !== 'running')).coverRuns.at(-1)
  const slot = run.recoverable[0]

  await updateSettings(coverCase.store.root, { ...providerB, coverProvider: 'openai-compat' })
  downloadMode = 'auth'
  for (const status of [401, 403]) {
    authFailStatus = status
    seen.length = 0
    const res = await coverCase.request('cover/recover', { id: coverCase.article.id, runId: run.id, recoveryId: slot.id })
    assert.equal(res.status, 409, `HTTP ${status} 不应按 410 永久丢弃`)
    assert.match(res.body.error, /切回原来的服务商.*保留到链接过期/)
    assert.equal(seen[0].auth, null, '不同源时绝不把服务商 B 的 Key 发给服务商 A')
    assert.equal((await recoveryFiles(coverCase.store.root)).length, 1, `HTTP ${status} 后恢复记录必须保留`)
    assert.equal((await coverCase.request('state')).body.current.coverRuns.at(-1).recoverable.length, 1)
  }

  // 切回服务商 A 后再次重新下载，带回 A 的 Key 并成功保存
  await updateSettings(coverCase.store.root, { ...COMPAT, coverProvider: 'openai-compat' })
  seen.length = 0
  const ok = await coverCase.request('cover/recover', { id: coverCase.article.id, runId: run.id, recoveryId: slot.id })
  assert.equal(ok.status, 200, ok.body?.error)
  assert.equal(seen[0].auth, `Bearer ${COMPAT.compatKey}`)
  assert.equal((await recoveryFiles(coverCase.store.root)).length, 0)
  assert.equal((await coverCase.request('state')).body.current.coverRuns.at(-1).images.length, 1)

  // 同源但 Key 失效（401/403）也应保留记录并提示检查 API Key，更换正确 Key 后可取回
  downloadMode = 'timeout'
  const libCase = await host({ fetch, settings: { ...COMPAT, coverProvider: 'openai-compat' } })
  await libCase.request('library/generate', { prompt: '雪山日出', aspect: 'inline', count: 1 })
  const job = (await until(async () => (await libCase.request('library')).body, l => l.jobs.length && l.jobs.every(j => j.status !== 'running'))).jobs[0]
  await updateSettings(libCase.store.root, { ...COMPAT, compatKey: 'sk-wrong-key', coverProvider: 'openai-compat' })
  downloadMode = 'auth'
  authFailStatus = 403
  const denied = await libCase.request('library/recover', { jobId: job.id, recoveryId: job.recoverable[0].id })
  assert.equal(denied.status, 409)
  assert.match(denied.body.error, /检查自定义生图接口的 API Key.*保留到链接过期/)
  assert.equal((await recoveryFiles(libCase.store.root)).length, 1)

  await updateSettings(libCase.store.root, { ...COMPAT, coverProvider: 'openai-compat' })
  const libOk = await libCase.request('library/recover', { jobId: job.id, recoveryId: job.recoverable[0].id })
  assert.equal(libOk.status, 200, libOk.body?.error)
  assert.equal((await recoveryFiles(libCase.store.root)).length, 0)
})

test('回归 P2-2：封面和图库写盘失败时保留恢复记录、清理孤立图片文件，且重试与并发恢复幂等', async () => {
  let mode = 'timeout'
  const fetch = async url => {
    if (url === DASHSCOPE) return jsonRes({ output: { choices: [{ message: { content: [{ image: BAILIAN_URL }] } }] } })
    if (String(url).endsWith('/images/generations')) return jsonRes({ data: [{ url: SECRET_URL }] })
    if (mode === 'timeout') timeout()
    return new Response(PNG_BYTES)
  }

  // 1) 封面：模拟 store.update() 写入失败 -> 记录保留 + 无孤立封面文件 -> 恢复正常后重试成功
  const meta = providerMeta('bailian')
  const c = await host({ fetch, settings: { coverProvider: 'bailian', [meta.keyField]: 'sk-bl', [meta.modelField]: 'wan2.7-image-pro' } })
  await c.request('cover/generate', { id: c.article.id, style: 'classic', resolution: '2K', count: 1, format: 'png', prompt: '写盘失败测试' })
  const run = (await until(async () => (await c.request('state')).body.current, cur => !cur.coverJob && cur.coverRuns?.at(-1)?.status !== 'running')).coverRuns.at(-1)
  const slot = run.recoverable[0]

  mode = 'ok'
  const origUpdate = c.store.update.bind(c.store)
  c.store.update = async () => { throw new Error('write failed') }
  const failed = await c.request('cover/recover', { id: c.article.id, runId: run.id, recoveryId: slot.id })
  assert.equal(failed.status, 500)
  assert.match(failed.body.error, /write failed/)
  assert.equal((await recoveryFiles(c.store.root)).length, 1, '稿件更新失败时不能提前删掉恢复记录')
  assert.deepEqual(await readdir(join(c.store.root, 'covers')).catch(() => []), [], '稿件更新失败时必须清掉孤立封面文件')
  assert.equal((await c.request('state')).body.current.coverRuns.at(-1).recoverable.length, 1)

  c.store.update = origUpdate
  const retry = await c.request('cover/recover', { id: c.article.id, runId: run.id, recoveryId: slot.id })
  assert.equal(retry.status, 200, retry.body?.error)
  assert.equal((await recoveryFiles(c.store.root)).length, 0)
  assert.equal((await readdir(join(c.store.root, 'covers'))).length, 1)
  assert.equal((await c.request('state')).body.current.coverRuns.at(-1).images.length, 1)

  // 2) 封面跨进程幂等：下载期间另一个窗口已取回并移除了 slot -> 当前请求不重复补图、清掉自己的孤立封面文件
  mode = 'timeout'
  const c2 = await host({ fetch, settings: { coverProvider: 'bailian', [meta.keyField]: 'sk-bl', [meta.modelField]: 'wan2.7-image-pro' } })
  await c2.request('cover/generate', { id: c2.article.id, style: 'classic', resolution: '2K', count: 1, format: 'png', prompt: '幂等测试' })
  const run2 = (await until(async () => (await c2.request('state')).body.current, cur => !cur.coverJob && cur.coverRuns?.at(-1)?.status !== 'running')).coverRuns.at(-1)
  const slot2 = run2.recoverable[0]
  // 模拟另一进程已经取回并写入了封面，但恢复文件尚未删掉
  const otherProcess = new Store(c2.store.root)
  let otherCommitted = false
  const origDownload = fetch
  const racingFetch = async url => {
    const res = await origDownload(url)
    if (url === BAILIAN_URL && !otherCommitted) {
      otherCommitted = true
      await otherProcess.update(state => {
        const target = state.articles[0].coverRuns.at(-1)
        target.images.push({ id: '11111111-1111-4111-8111-111111111111' })
        delete target.recoverable
        target.errors = []
        target.status = 'succeeded'
      })
    }
    return res
  }
  mode = 'ok'
  const racer = await host({ fetch: racingFetch, store: c2.store })
  const raceRes = await racer.request('cover/recover', { id: c2.article.id, runId: run2.id, recoveryId: slot2.id })
  assert.equal(raceRes.status, 409)
  assert.match(raceRes.body.error, /已经取回过/)
  assert.deepEqual(await readdir(join(c2.store.root, 'covers')).catch(() => []), [], '竞争失败方不得留下孤立封面文件')
  assert.equal((await c2.request('state')).body.current.coverRuns.at(-1).images.length, 1)
  assert.equal((await recoveryFiles(c2.store.root)).length, 0)

  // 3) 图库：模拟 libraryStore.update() 失败 -> 记录保留 + 清掉孤立文件；成功后若记录残留，重复调用幂等不重复入库
  mode = 'timeout'
  const lib = await host({ fetch, settings: { ...COMPAT, coverProvider: 'openai-compat' } })
  await lib.request('library/generate', { prompt: '图库写盘失败测试', aspect: 'inline', count: 1 })
  const job = (await until(async () => (await lib.request('library')).body, l => l.jobs.length && l.jobs.every(j => j.status !== 'running'))).jobs[0]
  const recId = job.recoverable[0].id
  const savedCopy = await readFile(join(recoveryDir(lib.store.root), `${recId}.json`), 'utf8')

  const imageFiles = async root => (await readdir(join(root, 'images')).catch(() => [])).filter(name => /\.(?:png|jpeg)$/.test(name))
  mode = 'ok'
  const libStore = libraryStoreFor(lib.store)
  const origLibUpdate = libStore.update.bind(libStore)
  libStore.update = async () => { throw new Error('library write failed') }
  const libFail = await lib.request('library/recover', { jobId: job.id, recoveryId: recId })
  assert.equal(libFail.status, 500)
  assert.equal((await recoveryFiles(lib.store.root)).length, 1)
  assert.deepEqual(await imageFiles(lib.store.root), [], '图库入库失败时必须清掉孤立图片文件')

  libStore.update = origLibUpdate
  const libOk = await lib.request('library/recover', { jobId: job.id, recoveryId: recId })
  assert.equal(libOk.status, 200, libOk.body?.error)
  assert.equal((await imageFiles(lib.store.root)).length, 1)

  // 模拟入库后删记录前崩溃（把记录放回磁盘），再次点击重新下载应幂等收尾，不重复入库
  await writeFile(join(recoveryDir(lib.store.root), `${recId}.json`), savedCopy)
  const replay = await lib.request('library/recover', { jobId: job.id, recoveryId: recId })
  assert.equal(replay.status, 200, replay.body?.error)
  assert.equal((await libStore.read()).assets.length, 1, '重复恢复不得生成重复素材')
  assert.equal((await imageFiles(lib.store.root)).length, 1)
  assert.equal((await recoveryFiles(lib.store.root)).length, 0)
})

test('回归 P2-3：大体积记录（2 MB mask）原子写入，并发扫描不会把写入中的文件当成损坏误删', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-recover-atomic-'))
  const bigMask = `data:image/png;base64,${'A'.repeat(2 * 1024 * 1024)}`
  const recovery = {
    v: 1,
    provider: 'openai-compat',
    url: SECRET_URL,
    sameOrigin: true,
    format: 'png',
    subject: '图片',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  }

  let scanning = true
  const scanner = (async () => {
    let scans = 0
    while (scanning) {
      await listImageRecoveries(root)
      scans += 1
    }
    return scans
  })()

  const savedIds = []
  for (let i = 0; i < 6; i++) {
    const entry = await saveImageRecovery(root, recovery, { kind: 'library', jobId: `job-${i}`, index: 1, mode: 'inpaint', mask: bigMask })
    savedIds.push(entry.id)
  }
  scanning = false
  const scans = await scanner
  assert.ok(scans > 0, '并发扫描应确实执行')

  const remaining = await listImageRecoveries(root)
  assert.equal(remaining.length, savedIds.length, '并发扫描下所有 2 MB 记录都应完整保留')
  for (const id of savedIds) {
    const found = remaining.find(item => item.id === id)
    assert.ok(found, `记录 ${id} 不应丢失`)
    assert.equal(found.context.mask.length, bigMask.length)
  }
  const allEntries = await readdir(recoveryDir(root))
  assert.equal(allEntries.some(name => name.endsWith('.tmp')), false, '写入完成后不应残留临时文件')
})

test('图库：下载失败可重新下载入库；重启后仍能找回，关闭提示会丢弃记录', async () => {
  let mode = 'timeout'
  let generations = 0
  const fetch = async url => {
    if (String(url).endsWith('/images/generations')) {
      generations += 1
      return jsonRes({ data: [{ url: SECRET_URL }] })
    }
    if (mode === 'timeout') timeout()
    return new Response(PNG_BYTES)
  }
  const first = await host({ fetch, settings: { ...COMPAT, coverProvider: 'openai-compat' } })
  const started = await first.request('library/generate', { prompt: '黄昏的城市', aspect: 'inline', count: 2 })
  assert.equal(started.status, 200, started.body?.error)
  const view = await until(async () => (await first.request('library')).body, lib => lib.jobs.length && lib.jobs.every(job => job.status !== 'running'))
  const job = view.jobs[0]
  assert.equal(job.status, 'failed')
  assert.equal(generations, 1)
  assert.equal(job.recoverable.length, 1)
  assert.equal(JSON.stringify(view).includes('private-token'), false)

  mode = 'ok'
  const recovered = await first.request('library/recover', { jobId: job.id, recoveryId: job.recoverable[0].id })
  assert.equal(recovered.status, 200, recovered.body?.error)
  assert.equal(recovered.body.assets?.length ?? recovered.body.items.filter(item => item.ref?.kind === 'asset').length, 1)
  const fixed = recovered.body.jobs.find(item => item.id === job.id)
  assert.equal(fixed.status, 'succeeded')
  assert.equal(fixed.recoverable, undefined)
  assert.equal(generations, 1)

  // 进程重启：内存里的任务表没了，只剩本机记录。
  mode = 'timeout'
  await first.request('library/generate', { prompt: '清晨的海边', aspect: 'square', count: 1 })
  await until(async () => (await first.request('library')).body, lib => lib.jobs.every(item => item.status !== 'running'))
  const restarted = await host({ fetch, store: new Store(first.store.root) })
  const ghost = (await restarted.request('library')).body.jobs
  assert.equal(ghost.length, 1)
  assert.equal(ghost[0].status, 'failed')
  assert.equal(ghost[0].recoverable.length, 1)
  assert.match(ghost[0].errors[0], /已在服务商生成/)
  await restarted.request('library/dismiss-job', { jobId: ghost[0].id })
  assert.deepEqual((await restarted.request('library')).body.jobs, [])
  assert.deepEqual(await recoveryFiles(first.store.root), [])
})

test('重新下载的有效期提示：当天只显示时间，跨天带日期', () => {
  const now = new Date('2027-01-01T10:00:00')
  assert.equal(formatRecoveryDeadline([{ expiresAt: new Date('2027-01-01T11:05:00').toISOString() }], now), '11:05')
  assert.match(formatRecoveryDeadline([{ expiresAt: new Date('2027-01-02T09:30:00').toISOString() }], now), /1\/2.*09:30/)
  assert.equal(formatRecoveryDeadline([], now), '稍后')
})
