import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveDraftPushView } from '../client/draft-push-model.js'
import { placeholderPng } from '../src/wechat.js'
import { convertNote } from '../obsidian/convert.js'
import { createDraftPushLedger } from '../obsidian/draft-push-ledger.js'
import {
  applyDraftProgressEvent,
  createDraftJob,
  createDraftPushTracker,
  createWechatUploadCache,
  shortObsidianImageLabel,
} from '../obsidian/draft-push-tracker.js'
import { pushDraft } from '../obsidian/publish.js'

const PNG = new Uint8Array(placeholderPng(4, 4))
const PREFS = { style: 'std', theme: 'orange', color: null }
const MP = { appId: 'wx-obs', appSecret: 'sec', author: '林月半子' }

function makeNote(source, missing = []) {
  return convertNote(source, link => (missing.includes(link) ? null : { path: `assets/${link}` }))
}

// 轻量 DOM 替身：覆盖 draft-push-ledger.js 使用的标准 DOM 接口（无外部依赖）。
function createFakeDom() {
  class FakeNode {
    constructor(nodeType, text = '') {
      this.nodeType = nodeType
      this._text = text
      this.parentNode = null
    }
    get textContent() { return this._text }
    set textContent(v) { this._text = String(v ?? '') }
  }

  class FakeElement extends FakeNode {
    constructor(tag, doc) {
      super(1)
      this.tagName = tag.toUpperCase()
      this.ownerDocument = doc
      this.children = []
      this.attrs = new Map()
      this.style = {}
      this.listeners = new Map()
      this.hidden = false
      this.className = ''
      this.title = ''
      this.src = ''
      this._innerHTML = ''
    }
    get textContent() {
      if (this.children.length) return this.children.map(c => c.textContent).join('')
      return this._text
    }
    set textContent(v) {
      this.children = []
      this._innerHTML = ''
      this._text = String(v ?? '')
    }
    get innerHTML() { return this._innerHTML }
    set innerHTML(v) {
      this.children = []
      this._text = ''
      this._innerHTML = String(v ?? '')
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v))
      if (k === 'class') this.className = String(v)
    }
    getAttribute(k) { return this.attrs.get(k) ?? null }
    appendChild(child) {
      child.parentNode = this
      this.children.push(child)
      return child
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n)
    }
    insertBefore(child, ref) {
      child.parentNode = this
      const idx = this.children.indexOf(ref)
      if (idx < 0) this.children.push(child)
      else this.children.splice(idx, 0, child)
      return child
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, [])
      this.listeners.get(type).push(fn)
    }
    click() {
      for (const fn of this.listeners.get('click') ?? []) fn({ target: this })
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this)
      for (const c of this.children) {
        if (c instanceof FakeElement) c.findAll(pred, out)
      }
      return out
    }
    findByClass(cls) {
      return this.findAll(el => el.className.split(/\s+/).includes(cls))
    }
  }

  const timers = { intervals: 0, clearedIntervals: 0 }
  const fakeWindow = {
    setInterval: () => ++timers.intervals,
    clearInterval: () => { timers.clearedIntervals += 1 },
    setTimeout: fn => { fn(); return 1 },
    clearTimeout: () => {},
  }
  const doc = {
    defaultView: fakeWindow,
    createElement: tag => new FakeElement(tag, doc),
    createTextNode: text => new FakeNode(3, text),
  }
  return { doc, mount: doc.createElement('div'), timers }
}

test('shortObsidianImageLabel：本机图和缺失图优先显示原文件名，外链图取路径名', () => {
  const n = makeNote('![[架构图.png]]\n\n![[缺图.png]]\n\n![](https://cdn.example.com/a/hero%20shot.jpg)', ['缺图.png'])
  const byUrl = new Map(n.images.map(i => [i.url, i]))
  assert.equal(shortObsidianImageLabel(n.images[0].url, 0, byUrl), '架构图.png')
  assert.equal(shortObsidianImageLabel(n.images[1].url, 1, byUrl), '缺图.png')
  assert.equal(shortObsidianImageLabel(n.images[2].url, 2, byUrl), 'hero shot.jpg')
})

test('DraftPushTracker：完整四阶段进度事件与 resolveDraftPushView 精确联动', () => {
  const tracker = createDraftPushTracker()
  const events = []
  const unsub = tracker.subscribe((path, job) => {
    events.push({ path, status: job?.status ?? null, stage: job?.stage ?? null })
  })

  const n = makeNote('![[cover-inline.png]]\n\n![](https://img.example.com/2.png)')
  const byUrl = new Map(n.images.map(i => [i.url, i]))
  const job = tracker.start('notes/demo.md')
  assert.equal(tracker.isRunning('notes/demo.md'), true)
  assert.equal(tracker.dismiss('notes/demo.md', job.id), false)

  tracker.progress('notes/demo.md', job.id, { type: 'images:init', total: 2, urls: n.images.map(i => i.url) }, byUrl)
  tracker.progress('notes/demo.md', job.id, { type: 'stage', stage: 'auth' }, byUrl)
  let view = resolveDraftPushView(tracker.getJob('notes/demo.md'))
  assert.equal(view.steps.length, 4)
  assert.equal(view.steps[0].state, 'active')
  assert.equal(view.buttonLabel, '校验凭证…')

  tracker.progress('notes/demo.md', job.id, { type: 'stage', stage: 'cover', usingPlaceholder: true, bytes: null }, byUrl)
  view = resolveDraftPushView(tracker.getJob('notes/demo.md'))
  assert.equal(view.steps[0].state, 'done')
  assert.equal(view.steps[1].state, 'active')
  assert.equal(view.buttonLabel, '上传占位封面…')

  tracker.progress('notes/demo.md', job.id, { type: 'stage', stage: 'images', total: 2 }, byUrl)
  tracker.progress('notes/demo.md', job.id, { type: 'image', index: 0, status: 'compressing', originalBytes: 2_200_000 }, byUrl)
  tracker.progress('notes/demo.md', job.id, { type: 'image', index: 1, status: 'fetching' }, byUrl)
  view = resolveDraftPushView(tracker.getJob('notes/demo.md'))
  assert.match(view.detail, /第 01 张超过 1 MB.*正压缩为 JPEG · 2 张并行/)
  assert.equal(view.buttonLabel, '同步素材 0/2')

  tracker.progress('notes/demo.md', job.id, { type: 'image', index: 0, status: 'done', compressed: true, originalBytes: 2_200_000, finalBytes: 420_000 }, byUrl)
  tracker.progress('notes/demo.md', job.id, { type: 'image', index: 1, status: 'done', cached: true }, byUrl)
  tracker.progress('notes/demo.md', job.id, { type: 'stage', stage: 'draft' }, byUrl)
  view = resolveDraftPushView(tracker.getJob('notes/demo.md'))
  assert.equal(view.steps[3].state, 'active')
  assert.equal(view.buttonLabel, '写入草稿箱…')

  tracker.succeed('notes/demo.md', job.id, { mediaId: 'M1', updated: false, warnings: ['占位图提醒'] })
  assert.equal(tracker.isRunning('notes/demo.md'), false)
  view = resolveDraftPushView(tracker.getJob('notes/demo.md'))
  assert.equal(view.isSucceeded, true)
  assert.equal(view.headline, '已入公众号草稿箱')
  assert.equal(view.imageStats.done, 2)
  assert.equal(view.imageStats.compressed, 1)
  assert.equal(view.imageStats.cached, 1)
  assert.deepEqual(view.job.warnings, ['占位图提醒'])

  assert.equal(tracker.dismiss('notes/demo.md', job.id), true)
  assert.equal(tracker.getJob('notes/demo.md'), null)
  unsub()
  assert.ok(events.length >= 6)
})

test('createWechatUploadCache：按 appId 与本机文件版本隔离缓存，缺失图不缓存', () => {
  const store = new Map()
  const n = makeNote('![[a.png]]\n\n![[miss.png]]\n\n![](https://cdn.example.com/r.png)', ['miss.png'])
  let version = '100:2048'
  const cacheA = createWechatUploadCache(store, {
    appId: 'wxA',
    images: n.images,
    resolveLocalVersion: () => version,
  })
  const cacheB = createWechatUploadCache(store, {
    appId: 'wxB',
    images: n.images,
    resolveLocalVersion: () => version,
  })

  cacheA.set(n.images[0].url, { url: 'http://mmbiz.qpic.cn/local-a' })
  cacheA.set(n.images[1].url, { url: 'http://mmbiz.qpic.cn/should-skip' })
  cacheA.set(n.images[2].url, { url: 'http://mmbiz.qpic.cn/remote-r' })

  assert.equal(cacheA.get(n.images[0].url)?.url, 'http://mmbiz.qpic.cn/local-a')
  assert.equal(cacheA.get(n.images[1].url), null)
  assert.equal(cacheA.get(n.images[2].url)?.url, 'http://mmbiz.qpic.cn/remote-r')
  assert.equal(cacheB.get(n.images[0].url), null)

  // 本机文件修改（mtime/size 变化）后缓存自动失效
  version = '200:4096'
  assert.equal(cacheA.get(n.images[0].url), null)
})

test('pushDraft：推送前先发 images:init，支持缓存复用与 existingMediaId 原地补传', async () => {
  let failSecond = true
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    calls.push(u.pathname)
    if (u.pathname === '/cgi-bin/token') return Response.json({ access_token: 'T', expires_in: 7200 })
    if (u.pathname === '/cgi-bin/material/add_material') return Response.json({ media_id: 'THUMB' })
    if (u.pathname === '/cgi-bin/media/uploadimg') {
      const n = calls.filter(p => p === '/cgi-bin/media/uploadimg').length
      if (failSecond && n === 2) return Response.json({ errcode: 45009, errmsg: 'freq limit' })
      return Response.json({ url: `http://mmbiz.qpic.cn/pic-${n}` })
    }
    if (u.pathname === '/cgi-bin/draft/add') return Response.json({ media_id: 'DRAFT-1' })
    if (u.pathname === '/cgi-bin/draft/update') return Response.json({ errcode: 0, errmsg: 'ok' })
    throw new Error(`unexpected ${url}`)
  }

  const n = makeNote('段落\n\n![[a.png]]\n\n![[b.png]]')
  const tracker = createDraftPushTracker()
  const uploadedCache = tracker.createUploadCache({ appId: MP.appId, images: n.images, resolveLocalVersion: () => 'v1' })
  const seenEvents = []

  const first = await pushDraft({
    markdown: n.markdown,
    images: n.images,
    prefs: PREFS,
    brand: {},
    settings: { mp: MP },
    title: '首推',
    frontmatter: {},
    cover: null,
    readLocal: async () => ({ bytes: PNG, mime: 'image/png' }),
    fetchImpl,
    uploadedCache,
    imageConcurrency: 1,
    imageRetries: 0,
    onProgress: e => seenEvents.push(e),
  })
  assert.equal(first.mediaId, 'DRAFT-1')
  assert.equal(first.updated, false)
  assert.equal(seenEvents[0].type, 'images:init')
  assert.equal(seenEvents[0].total, 2)
  assert.equal(seenEvents[1].type, 'stage')
  assert.equal(seenEvents[1].stage, 'auth')

  // 第二次补传：第 1 张命中缓存直接复用，仅传第 2 张，并走 /cgi-bin/draft/update 原地更新
  failSecond = false
  calls.length = 0
  const retryEvents = []
  const second = await pushDraft({
    markdown: n.markdown,
    images: n.images,
    prefs: PREFS,
    brand: {},
    settings: { mp: MP },
    title: '首推',
    frontmatter: {},
    cover: null,
    readLocal: async () => ({ bytes: PNG, mime: 'image/png' }),
    fetchImpl,
    uploadedCache,
    existingMediaId: first.mediaId,
    imageConcurrency: 1,
    imageRetries: 0,
    onProgress: e => retryEvents.push(e),
  })
  assert.equal(second.mediaId, 'DRAFT-1')
  assert.equal(second.updated, true)
  assert.equal(calls.filter(p => p === '/cgi-bin/media/uploadimg').length, 1)
  assert.ok(calls.includes('/cgi-bin/draft/update'))
  assert.ok(retryEvents.some(e => e.type === 'image' && e.index === 0 && e.cached === true))
})

test('createDraftPushLedger：渲染实时工序、本机缩略图不直连占位域名、40164 复制 IP 与补传按钮', async () => {
  const { mount, timers } = createFakeDom()
  const copied = []
  const retriedFailed = []
  const retried = []
  const dismissed = []

  const ledger = createDraftPushLedger(mount, {
    onRetry: job => retried.push(job.id),
    onRetryFailed: job => retriedFailed.push(job.mediaId),
    onDismiss: job => dismissed.push(job.id),
    onCopyIp: async ip => { copied.push(ip); return true },
  })

  const n = makeNote('![[local.png]]\n\n![](https://cdn.example.com/r.png)')
  const byUrl = new Map(n.images.map(i => [i.url, i]))
  const job = createDraftJob({ id: 'job-1', filePath: 'a.md', now: 1000 })
  applyDraftProgressEvent(job, { type: 'images:init', total: 2, urls: n.images.map(i => i.url) }, { imagesByUrl: byUrl })
  applyDraftProgressEvent(job, { type: 'stage', stage: 'images', total: 2 }, { imagesByUrl: byUrl })
  applyDraftProgressEvent(job, { type: 'image', index: 0, status: 'uploading' }, { imagesByUrl: byUrl })
  applyDraftProgressEvent(job, { type: 'image', index: 1, status: 'pending' }, { imagesByUrl: byUrl })

  // 尚未提供 data URL 时，本机占位地址绝不作为 <img src>
  ledger.update(job)
  assert.equal(mount.hidden, false)
  let imgs = mount.findByClass('ws-dp-tile-img')
  assert.equal(imgs.length, 1)
  assert.equal(imgs[0].src, 'https://cdn.example.com/r.png')

  // 注入本机预览 data URL 后，第 1 格显示真实缩略图
  job.previewMap[n.images[0].url] = 'data:image/png;base64,AAAA'
  ledger.update(job)
  imgs = mount.findByClass('ws-dp-tile-img')
  assert.equal(imgs.length, 2)
  assert.equal(imgs[0].src, 'data:image/png;base64,AAAA')

  // 部分失败完成态：展示「补传 1 张失败素材」
  applyDraftProgressEvent(job, { type: 'image', index: 0, status: 'done' }, { imagesByUrl: byUrl })
  applyDraftProgressEvent(job, { type: 'image', index: 1, status: 'failed', error: '网络连接被重置' }, { imagesByUrl: byUrl })
  job.status = 'succeeded'
  job.stage = 'done'
  job.finishedAt = 3200
  job.mediaId = 'M-99'
  ledger.update(job)
  const retryLink = mount.findByClass('ws-dp-retry-link')[0]
  assert.equal(retryLink.hidden, false)
  assert.equal(retryLink.textContent, '补传 1 张失败素材')
  retryLink.click()
  assert.deepEqual(retriedFailed, ['M-99'])

  // 40164 失败态：展示「复制 IP」与「重新推送」与「收起」
  const failJob = createDraftJob({ id: 'job-2', filePath: 'a.md', now: 5000 })
  failJob.status = 'failed'
  failJob.failedStage = 'auth'
  failJob.error = '接口拒绝了请求：本机出口 IP 不在公众号的 IP 白名单里。请加上：120.24.55.66'
  ledger.update(failJob)
  const copyBtn = mount.findByClass('ws-dp-action-sub')[0]
  assert.equal(copyBtn.textContent, '复制 IP · 120.24.55.66')
  copyBtn.click()
  await Promise.resolve()
  assert.deepEqual(copied, ['120.24.55.66'])

  mount.findByClass('ws-dp-action-primary')[0].click()
  assert.deepEqual(retried, ['job-2'])

  mount.findByClass('ws-dp-close')[0].click()
  assert.deepEqual(dismissed, ['job-2'])

  // 全部成功完成态：默认折叠图片明细，点击「图片明细」可展开/收起
  const okJob = createDraftJob({ id: 'job-3', filePath: 'a.md', now: 6000 })
  applyDraftProgressEvent(okJob, { type: 'images:init', total: 1, urls: ['https://cdn.example.com/ok.png'] })
  applyDraftProgressEvent(okJob, { type: 'image', index: 0, status: 'done' })
  okJob.status = 'succeeded'
  okJob.stage = 'done'
  okJob.finishedAt = 7500
  ledger.update(okJob)
  const sheet = mount.findByClass('ws-dp-sheet')[0]
  const toggleBtn = mount.findByClass('ws-dp-sheet-toggle')[0]
  assert.equal(sheet.hidden, true)
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false')
  toggleBtn.click()
  assert.equal(sheet.hidden, false)
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true')
  toggleBtn.click()
  assert.equal(sheet.hidden, true)

  ledger.destroy()
  assert.ok(timers.clearedIntervals >= 1)
})
