import assert from 'node:assert/strict'
import { test } from 'node:test'
import { placeholderPng } from '../src/wechat.js'
import { buildObsidianColophonPayload, countMarkdownChars, recordObsidianDraftPush } from '../obsidian/colophon-data.js'
import { createDraftPushLedger } from '../obsidian/draft-push-ledger.js'
import { createDraftJob } from '../obsidian/draft-push-tracker.js'
import { normalizeSettings } from '../obsidian/settings.js'

test('countMarkdownChars：忽略图片 URL、链接地址和 Markdown 标记，统计有效正文字数', () => {
  const md = '# 标题\n\n第一段包含**加粗**和[外链文字](https://example.com/very/long/url)。\n\n![说明](https://cdn.example.com/a.png)\n\n> 金句一行'
  assert.equal(countMarkdownChars(md), '标题第一段包含加粗和外链文字。金句一行'.length)
})

test('recordObsidianDraftPush & buildObsidianColophonPayload：统计首次推送、打磨稿次、今年序次与封面', () => {
  const history = {}
  const t1 = Date.parse('2026-05-01T10:00:00+08:00')
  const t2 = Date.parse('2026-05-02T14:30:00+08:00')
  const t3 = Date.parse('2026-05-03T09:15:00+08:00')

  const r1 = recordObsidianDraftPush(history, 'notes/a.md', t1)
  assert.deepEqual(r1, { isFirstPush: true, rounds: 1 })

  const r2 = recordObsidianDraftPush(history, 'notes/b.md', t2)
  assert.deepEqual(r2, { isFirstPush: true, rounds: 1 })

  // 再次推送 notes/a.md：非首次推送，打磨稿次递增，仍保持今年第 1 篇
  const r1Again = recordObsidianDraftPush(history, 'notes/a.md', t3)
  assert.deepEqual(r1Again, { isFirstPush: false, rounds: 2 })

  const payloadA = buildObsidianColophonPayload({
    filePath: 'notes/a.md',
    title: '实测 GPT-6.3 Astra',
    markdown: '正文两百字测试内容。'.repeat(20),
    createdAt: t3 - 19 * 3600 * 1000,
    prefs: { style: 'min', theme: 'blue', color: null },
    settings: { brand: { author: '林月半子的AI笔记' }, mp: { author: '兜底作者' } },
    cover: { buffer: placeholderPng(4, 4), format: 'png' },
    history,
    isFirstPush: r1Again.isFirstPush,
    rounds: r1Again.rounds,
    now: t3,
  })
  assert.equal(payloadA.isFirstPush, false)
  assert.equal(payloadA.slip.kindLabel, '付梓校样单')
  assert.equal(payloadA.slip.issueNo, 'NO. 001')
  assert.equal(payloadA.slip.sequence, 1)
  assert.equal(payloadA.slip.draftRounds, 2)
  assert.deepEqual(payloadA.slip.span, { value: '19', unit: '小时' })
  assert.match(payloadA.slip.subline, /已入公众号草稿箱.*极简 · 科技蓝/)
  assert.match(payloadA.slip.colophon, /林月半子的AI笔记/)
  assert.match(payloadA.coverDataUrl, /^data:image\/png;base64,/)

  const payloadB = buildObsidianColophonPayload({
    filePath: 'notes/b.md',
    title: '第二篇笔记',
    markdown: '正文内容',
    prefs: { style: 'song', theme: 'custom', color: '#C9643E' },
    settings: { brand: { author: '' }, mp: { author: '林月半子' } },
    cover: null,
    history,
    isFirstPush: r2.isFirstPush,
    rounds: r2.rounds,
    now: t2,
  })
  assert.equal(payloadB.isFirstPush, true)
  assert.equal(payloadB.slip.issueNo, 'NO. 002')
  assert.equal(payloadB.slip.sequence, 2)
  assert.equal(payloadB.coverDataUrl, null)
  assert.match(payloadB.slip.subline, /宋韵 · #C9643E/)
})

test('normalizeSettings 保留并裁剪 colophonHistory 合法条目', () => {
  const normalized = normalizeSettings({
    colophonHistory: {
      'a.md': { firstPushedAt: 1000, lastPushedAt: 2000, rounds: 3 },
      'bad.md': { firstPushedAt: 'nope', lastPushedAt: 1000 },
    },
  })
  assert.deepEqual(normalized.colophonHistory, {
    'a.md': { firstPushedAt: 1000, lastPushedAt: 2000, rounds: 3 },
  })
})

test('createDraftPushLedger：完成态展示「查看校样单」按钮（无正文图片时也可点开）', () => {
  const makeEl = (tag, doc) => {
    const node = {
      tagName: tag.toUpperCase(),
      ownerDocument: doc,
      children: [],
      attrs: new Map(),
      style: {},
      listeners: new Map(),
      hidden: false,
      className: '',
      _text: '',
      _innerHTML: '',
      get textContent() { return this.children.length ? this.children.map(c => c.textContent).join('') : this._text },
      set textContent(v) { this.children = []; this._innerHTML = ''; this._text = String(v ?? '') },
      get innerHTML() { return this._innerHTML },
      set innerHTML(v) { this.children = []; this._text = ''; this._innerHTML = String(v ?? '') },
      setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'class') this.className = String(v) },
      getAttribute(k) { return this.attrs.get(k) ?? null },
      appendChild(c) { this.children.push(c); return c },
      append(...nodes) { for (const n of nodes) this.appendChild(n) },
      addEventListener(t, fn) { if (!this.listeners.has(t)) this.listeners.set(t, []); this.listeners.get(t).push(fn) },
      click() { for (const fn of this.listeners.get('click') ?? []) fn() },
      findByClass(cls, out = []) {
        if (this.className.split(/\s+/).includes(cls)) out.push(this)
        for (const c of this.children) if (c.findByClass) c.findByClass(cls, out)
        return out
      },
    }
    return node
  }
  const doc = {
    defaultView: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {} },
    createElement: tag => makeEl(tag, doc),
    createTextNode: text => ({ textContent: String(text ?? '') }),
  }
  const mount = doc.createElement('div')
  const opened = []
  const ledger = createDraftPushLedger(mount, {
    onOpenColophon: job => opened.push(job.colophon.slip.issueNo),
  })

  const job = createDraftJob({ id: 'job-colophon', filePath: 'a.md', now: 1000 })
  job.status = 'succeeded'
  job.stage = 'done'
  job.finishedAt = 2200
  job.colophon = { slip: { issueNo: 'NO. 007' }, coverDataUrl: null, isFirstPush: true }

  ledger.update(job)
  const foot = mount.findByClass('ws-dp-foot')[0]
  const btn = mount.findByClass('ws-dp-colophon-btn')[0]
  assert.equal(foot.hidden, false)
  assert.equal(btn.hidden, false)
  btn.click()
  assert.deepEqual(opened, ['NO. 007'])
  ledger.destroy()
})
