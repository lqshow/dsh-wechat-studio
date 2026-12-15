// P0-3：素材入口接通——上传文档拿到可用事实文字、@ 引用稿面文章与来源文章在策划时补齐正文、上传原图带摘要可被注入。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArticle } from '../src/article.js'
import { createHandler } from '../src/host.js'
import { NewspicStore } from '../src/newspic-store.js'
import { Store } from '../src/store.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)

async function setup() {
  const root = tmp('ws-np-materials-')
  const store = new Store(root)
  const newspicStore = new NewspicStore(root)
  const calls = []
  const fakeModel = async (_ctx, req) => {
    calls.push(req)
    if (req.task === 'newspic-plan') {
      return JSON.stringify({ title: 't', pages: [{ kind: 'cover', heading: '封面', body: '开篇', assetIds: req.system.includes('ref_img') ? ['ref_img'] : [] }, { kind: 'end', heading: '尾', body: '收' }] })
    }
    const { page, targetCard } = JSON.parse(req.user)
    return `<xhs-card page="${page}" kind="${targetCard.kind}"><div><h2>${targetCard.heading}</h2></div></xhs-card>`
  }
  const handler = createHandler(mockCtx(), { store, newspicStore, callModelFn: fakeModel })
  const call = async (path, body, { raw = null, contentType = 'application/json' } = {}) => {
    const buf = raw ?? Buffer.from(JSON.stringify(body))
    const chunks = []
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      writeHead(s) { res.statusCode = s; res.headersSent = true },
      write(c) { chunks.push(Buffer.from(c)) },
      end(c) { if (c != null) chunks.push(Buffer.from(c)) },
    }
    await handler({
      method: 'POST',
      url: `/wechat-studio/${path}`,
      headers: { 'content-type': contentType, 'content-length': String(buf.length) },
      async *[Symbol.asyncIterator]() { yield buf },
    }, res)
    return { status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }
  }
  return { store, newspicStore, calls, call }
}

const planPrompt = calls => {
  const req = calls.find(c => c.task === 'newspic-plan')
  return req.system + req.user
}

test('上传文本/Markdown 素材：服务端提取文字随素材返回，作为事实资料进入策划', async () => {
  const { newspicStore, calls, call } = await setup()
  const md = Buffer.from('# 番茄笔记\n\n番茄钟 25 分钟，休息 5 分钟。', 'utf8')
  const up = await call('newspic/assets?name=notes.md', null, { raw: md, contentType: 'text/markdown' })
  assert.equal(up.status, 200)
  assert.equal(up.body.asset.kind, 'text')
  assert.match(up.body.asset.extractedText, /番茄钟 25 分钟/)

  const work = await newspicStore.create({
    input: { prompt: '做一套贴图', refs: [{ id: 'ref_md', hash: up.body.asset.hash, kind: 'asset', originalName: 'notes.md', roles: ['content'], extractedText: up.body.asset.extractedText }] },
  })
  const planned = await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'review' })
  assert.equal(planned.status, 200)
  assert.match(planPrompt(calls), /番茄钟 25 分钟/)
})

test('@ 引用稿面文章与「来自文章」的作品：策划时服务端补齐文章正文', async () => {
  const { store, newspicStore, calls, call } = await setup()
  const article = createArticle({ markdown: '# 专注力\n\n每天只做三件最重要的事。' })
  const source = createArticle({ markdown: '# 原文\n\n来源文章里写着深度工作四小时。' })
  await store.update(s => { s.articles.push(article, source) })

  const work = await newspicStore.create({
    source: { kind: 'article', id: source.id, title: '原文' },
    input: { prompt: '做一套贴图', refs: [{ id: article.id, kind: 'article', originalName: '专注力', roles: ['content'] }] },
  })
  const planned = await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'review' })
  assert.equal(planned.status, 200)
  const prompt = planPrompt(calls)
  assert.match(prompt, /每天只做三件最重要的事/)
  assert.match(prompt, /深度工作四小时/)
})

test('上传图片作原图：带摘要的素材被策划绑定并注入到卡片', async () => {
  const { newspicStore, call } = await setup()
  const up = await call('newspic/assets?name=shot.png', null, { raw: TINY_PNG, contentType: 'image/png' })
  assert.equal(up.status, 200)
  assert.equal(up.body.asset.kind, 'image')
  const work = await newspicStore.create({
    input: { prompt: '做一套贴图', refs: [{ id: 'ref_img', hash: up.body.asset.hash, kind: 'asset', originalName: 'shot.png', roles: ['original'] }] },
  })
  const planned = await call('newspic/plan', { workId: work.id, expectedRev: work.rev, mode: 'direct' })
  assert.deepEqual(planned.body.outline.pages[0].assetIds, ['ref_img'])
  await call('newspic/render', { workId: work.id, wait: true })
  const detail = await newspicStore.get(work.id, { includeRuns: true })
  assert.match(detail.runs[0].payload.cards[0].html, new RegExp(`data-trusted-original="1"[^>]*hash=${up.body.asset.hash}|hash=${up.body.asset.hash}[^>]*data-trusted-original`))
})
