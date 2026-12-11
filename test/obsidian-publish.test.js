import assert from 'node:assert/strict'
import { test } from 'node:test'
import { placeholderPng } from '../src/wechat.js'
import { convertNote } from '../obsidian/convert.js'
import { coverFrom, imageSummary, prepareCopy, pushDraft, transferNoteFeishuImages } from '../obsidian/publish.js'

const PNG = new Uint8Array(placeholderPng(4, 4))
const PREFS = { style: 'std', theme: 'orange', color: null }
const CLOUD = { cloudName: 'demo', apiKey: 'k', apiSecret: 's' }
const MP = { appId: 'wx1', appSecret: 'sec', author: '作者' }

function note(source, missing = []) {
  return convertNote(source, link => (missing.includes(link) ? null : { path: `img/${link}` }))
}
const readLocal = async () => ({ bytes: PNG, mime: 'image/png' })

function fakeNet({ failCloudinaryAt = -1 } = {}) {
  const calls = []
  let uploads = 0
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    calls.push({ url: String(url), init })
    if (u.hostname === 'api.cloudinary.com') {
      const n = uploads++
      if (n === failCloudinaryAt) return new Response('boom', { status: 500 })
      const id = init.body.get('public_id').split('/').pop()
      return Response.json({ secure_url: `https://res.cloudinary.com/demo/image/upload/v1/${id}.png` })
    }
    if (u.pathname === '/cgi-bin/token') return Response.json({ access_token: 'T', expires_in: 7200 })
    if (u.pathname === '/cgi-bin/material/add_material') return Response.json({ media_id: 'THUMB' })
    if (u.pathname === '/cgi-bin/media/uploadimg') return Response.json({ url: `http://mmbiz.qpic.cn/img${calls.length}x` })
    if (u.pathname === '/cgi-bin/draft/add') return Response.json({ media_id: 'DRAFT' })
    throw new Error(`unexpected request ${url}`)
  }
  return { fetchImpl, calls, cloudinaryCalls: () => calls.filter(c => c.url.includes('cloudinary')) }
}

const copy = (n, extra) => prepareCopy({ markdown: n.markdown, images: n.images, prefs: PREFS, brand: {}, readLocal, cache: {}, ...extra })

test('imageSummary groups by kind', () => {
  const n = note('![[a.png]]\n\n![[b.png]]\n\n![](https://x.com/r.png)', ['b.png'])
  const s = imageSummary(n.images)
  assert.deepEqual([s.local.length, s.missing.length, s.remote.length], [1, 1, 1])
})

test('tier1 uploads and replaces local images', async () => {
  const net = fakeNet()
  const n = note('段落\n\n![[a.png]]\n\n![[b.png]]')
  const out = await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl })
  assert.ok(!out.html.includes('ws-local.invalid'))
  assert.equal(out.html.match(/res\.cloudinary\.com/g).length, 2)
  assert.deepEqual(out.unresolved, [])
  assert.match(out.text, /段落/)
  assert.ok(!/<[a-z]/i.test(out.text))
})

test('tier1 dedupe：同一张图只上传一次', async () => {
  const net = fakeNet()
  const n = note('![[a.png]]\n\n![](a.png)')
  await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl })
  assert.equal(net.cloudinaryCalls().length, 1)
})

test('tier1 cache：命中缓存不再上传', async () => {
  const net = fakeNet()
  const cache = {}
  const n = note('![[a.png]]')
  await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl, cache })
  await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl, cache })
  assert.equal(net.cloudinaryCalls().length, 1)
  assert.equal(Object.keys(cache).length, 1)
})

test('tier1 partial failure：其余照常替换，失败的列出', async () => {
  const net = fakeNet({ failCloudinaryAt: 1 })
  const n = note('![[a.png]]\n\n![[b.png]]')
  const pngs = { 0: new Uint8Array([...PNG, 0]), 1: new Uint8Array([...PNG, 1]) }
  const out = await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl, readLocal: async i => ({ bytes: pngs[i], mime: 'image/png' }) })
  assert.equal(out.unresolved.length, 1)
  assert.equal(out.unresolved[0].link, 'b.png')
  assert.ok(!out.html.includes('ws-local.invalid/0"'))
  assert.ok(out.html.includes('ws-local.invalid/1'))
})

test('tier1 占位地址按完整地址替换：/1 不会误改 /10', async () => {
  const net = fakeNet()
  const src = Array.from({ length: 11 }, (_, i) => `![[p${i}.png]]`).join('\n\n')
  const n = note(src)
  const bytes = i => new Uint8Array([...PNG, i])
  const out = await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl, readLocal: async i => ({ bytes: bytes(i), mime: 'image/png' }) })
  assert.ok(!out.html.includes('ws-local.invalid'))
  assert.equal(new Set(out.html.match(/res\.cloudinary\.com[^"]+/g)).size, 11)
})

test('tier3 no config：本机图都列出，HTML 照样生成', async () => {
  const n = note('![[a.png]]\n\n![[b.png]]')
  const out = await copy(n, { settings: {}, fetchImpl: async () => { throw new Error('不应联网') } })
  assert.equal(out.unresolved.length, 2)
  assert.ok(out.unresolved.every(u => u.reason === '本机图片，需要在公众号后台手动补传'))
  assert.match(out.html, /<section/)
})

test('missing listed', async () => {
  const n = note('![[nope.png]]', ['nope.png'])
  const out = await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: fakeNet().fetchImpl })
  assert.deepEqual(out.unresolved, [{ link: 'nope.png', reason: '在 vault 里找不到这张图' }])
})

test('remote untouched：网络图原样保留且不联网', async () => {
  const n = note('![](https://x.com/r.png)')
  const out = await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: async () => { throw new Error('不应联网') } })
  assert.ok(out.html.includes('https://x.com/r.png'))
  assert.deepEqual(out.unresolved, [])
})

test('push uses vault fetch：本机图字节经 uploadimg 转存，草稿不含占位地址', async () => {
  const net = fakeNet()
  const n = note('# 正文标题\n\n第一段。\n\n![[a.png]]')
  const result = await pushDraft({
    markdown: n.markdown, images: n.images, prefs: PREFS, brand: {}, settings: { mp: MP },
    title: '推送标题', frontmatter: {}, cover: { buffer: Buffer.from(PNG), format: 'png' }, readLocal, fetchImpl: net.fetchImpl,
  })
  assert.equal(result.mediaId, 'DRAFT')
  const paths = net.calls.map(c => new URL(c.url).pathname)
  assert.deepEqual(paths, ['/cgi-bin/token', '/cgi-bin/material/add_material', '/cgi-bin/media/uploadimg', '/cgi-bin/draft/add'])
  const uploaded = new Uint8Array(await net.calls[2].init.body.get('media').arrayBuffer())
  assert.deepEqual([...uploaded], [...PNG])
  const payload = JSON.parse(net.calls[3].init.body)
  assert.ok(!payload.articles[0].content.includes('ws-local.invalid'))
  assert.equal(payload.articles[0].title, '推送标题')
  assert.equal(payload.articles[0].digest, '第一段。')
})

test('push without cover：带占位封面提示；missing 图额外警告', async () => {
  const net = fakeNet()
  const n = note('段落\n\n![[nope.png]]', ['nope.png'])
  const { warnings } = await pushDraft({
    markdown: n.markdown, images: n.images, prefs: PREFS, brand: {}, settings: { mp: MP },
    title: 'T', frontmatter: {}, cover: null, readLocal: async () => null, fetchImpl: net.fetchImpl,
  })
  assert.ok(warnings.some(w => w.includes('占位图')))
  assert.ok(warnings.some(w => w.includes('nope.png')))
})

test('coverFrom：PNG/JPG 可用，其他格式给警告', () => {
  assert.deepEqual(coverFrom(PNG).cover.format, 'png')
  assert.deepEqual(coverFrom(null), { cover: null, warnings: [] })
  const gif = coverFrom(new TextEncoder().encode('GIF89a0000'))
  assert.equal(gif.cover, null)
  assert.deepEqual(gif.warnings, ['封面只支持 PNG/JPG，已用占位图'])
})

test('push 11 张本机图：每张都换成各自的公众号地址（占位地址互不为前缀）', async () => {
  const net = fakeNet()
  const n = note(Array.from({ length: 11 }, (_, i) => `![[p${i}.png]]`).join('\n\n'))
  await pushDraft({
    markdown: n.markdown, images: n.images, prefs: PREFS, brand: {}, settings: { mp: MP },
    title: 'T', frontmatter: {}, cover: null, readLocal, fetchImpl: net.fetchImpl,
  })
  const returned = []
  for (const c of net.calls) if (c.url.includes('uploadimg')) returned.push(c)
  const draft = net.calls.find(c => c.url.includes('draft/add'))
  const content = JSON.parse(draft.init.body).articles[0].content
  const srcs = [...content.matchAll(/src="([^"]+)"/g)].map(m => m[1])
  assert.equal(returned.length, 11)
  assert.equal(srcs.length, 11)
  assert.ok(srcs.every(s => /^http:\/\/mmbiz\.qpic\.cn\/img\d+x$/.test(s)), srcs.join(' '))
  assert.equal(new Set(srcs).size, 11)
})

const FEISHU_1 = 'https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/authcode/?code=AAA111&extra=1'
const FEISHU_2 = 'https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/authcode/?code=BBB222'

test('prepareCopy：配了图床时自动转存飞书临时图（含 & 参数）并命中缓存', async () => {
  const net = fakeNet()
  const cache = {}
  const n = note(`段落\n\n![图一](${FEISHU_1})\n\n![图二](${FEISHU_2})`)
  const out1 = await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl, cache })
  assert.deepEqual(out1.unresolved, [])
  assert.ok(!out1.html.includes('feishu.cn'))
  assert.equal(out1.html.match(/res\.cloudinary\.com/g).length, 2)
  assert.equal(net.cloudinaryCalls().length, 2)

  // 第二次复制直接命中缓存，不重复联网
  const out2 = await copy(n, { settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl, cache })
  assert.deepEqual(out2.unresolved, [])
  assert.equal(net.cloudinaryCalls().length, 2)
})

test('prepareCopy：未配图床时飞书临时图进入 unresolved 提醒', async () => {
  const n = note(`![](${FEISHU_1})`)
  const out = await copy(n, { settings: {}, fetchImpl: async () => { throw new Error('不应联网') } })
  assert.equal(out.unresolved.length, 1)
  assert.match(out.unresolved[0].reason, /飞书临时图片/)
})

test('transferNoteFeishuImages：批量转存并写回笔记，保留代码块且支持部分失败与缓存', async () => {
  const net = fakeNet({ failCloudinaryAt: 1 })
  const cache = {}
  const source = [
    '# 标题',
    '',
    `![图一](${FEISHU_1})`,
    '',
    '```md',
    `![示例](${FEISHU_1})`,
    '```',
    '',
    `![图二](${FEISHU_2})`,
  ].join('\n')

  const res = await transferNoteFeishuImages({ source, settings: { cloudinary: CLOUD }, fetchImpl: net.fetchImpl, cache })
  assert.equal(res.total, 2)
  assert.equal(res.transferred, 1)
  assert.equal(res.failed, 1)
  assert.ok(res.error)
  // 正文图一已替换、图二失败保留原链、代码块内的飞书链接原样保留
  assert.match(res.markdown, /!\[图一\]\(https:\/\/res\.cloudinary\.com\/demo\/image\/upload\/v1\/feishu-/)
  assert.ok(res.markdown.includes(`![图二](${FEISHU_2})`))
  assert.ok(res.markdown.includes(`\`\`\`md\n![示例](${FEISHU_1})\n\`\`\``))
})
