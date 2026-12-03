import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const jsx = () => readFile(new URL('../client/derive.jsx', import.meta.url), 'utf8')
const css = () => readFile(new URL('../client/styles.css', import.meta.url), 'utf8')

function rule(cssText, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`)
  const m = cssText.match(re)
  if (!m) throw new Error(`rule not found: ${selector}`)
  return m[1]
}

test('一稿多发子页名为 Markdown / 串推 / 小红书', async () => {
  const s = await jsx()
  assert.ok(s.includes("{ id: 'markdown', label: 'Markdown' }"))
  assert.ok(s.includes("{ id: 'thread', label: '串推' }"))
  assert.ok(s.includes("{ id: 'xhs', label: '小红书' }"))
  assert.ok(!s.includes('串推（即刻 / X）'))
  assert.ok(!s.includes("通用 Markdown'"))
})

test('头部右侧小字为白话', async () => {
  const s = await jsx()
  assert.ok(s.includes('复制或下载后直接发，不进排期'))
  assert.ok(!s.includes('母稿 → 派生单向导出'))
})

test('头部与内容列为 880 栏宽、无底色无分隔线', async () => {
  const c = await css()
  const head = rule(c, '.ws-derive-head')
  assert.match(head, /width:\s*min\(calc\(100% - 64px\),\s*880px\)/)
  assert.match(head, /margin:\s*0 auto/)
  assert.doesNotMatch(head, /border-bottom|background:\s*var\(--panel\)/)
  const sec = rule(c, '.ws-derive-section')
  assert.match(sec, /max-width:\s*880px/)
  assert.match(sec, /gap:\s*16px/)
})

test('小红书画布顶部 1px 分隔线', async () => {
  const c = await css()
  assert.match(rule(c, '.ws-derive-body.is-xhs-studio'), /border-top:\s*1px solid var\(--line\)/)
})

const mdSlice = s => s.slice(s.indexOf('function MarkdownPanel'), s.indexOf('function ThreadPanel'))

test('平台选择为浅色单选样式，不用 ws-chips', async () => {
  const m = mdSlice(await jsx())
  assert.ok(m.includes('className="ws-derive-choice"'))
  assert.ok(m.includes('role="radiogroup"'))
  assert.ok(m.includes('role="radio"'))
  assert.ok(m.includes('aria-checked={target === item.id}'))
  assert.ok(!m.includes('ws-chips'))
})

test('选项样式与排版预览一致且只用变量', async () => {
  const c = await css()
  const on = rule(c, ".ws-derive-choice button[aria-checked='true']")
  assert.match(on, /border-color:\s*var\(--ink\)/)
  assert.match(on, /background:\s*var\(--hover\)/)
  assert.match(on, /font-weight:\s*600/)
  const base = rule(c, '.ws-derive-choice button')
  assert.match(base, /height:\s*32px/)
  assert.doesNotMatch(on, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(base, /#[0-9a-fA-F]{3,8}\b/)
  assert.match(rule(c, '.ws-derive-choice button:focus-visible'), /outline:\s*2px solid var\(--ink\)/)
})

test('Markdown 主按钮为复制，下载为次要', async () => {
  const s = await jsx()
  const m = mdSlice(s)
  assert.match(m, /className="ws-btn is-primary"[^\n]*\n\s*复制 Markdown/)
  assert.match(m, /className="ws-btn"[^\n]*\n\s*下载 \.md/)
  assert.ok(s.includes("label: '博客 / Obsidian'"))
})

test('Markdown 预览为高度随内容的卡片', async () => {
  const m = mdSlice(await jsx())
  for (const t of ['<pre', '实时转换，不调用模型', '正在转换…', '正文是空的，没有可以导出的内容。',
    '已去掉固定引导语和公众号的高亮、下划线；动画卡转成了清单或表格。',
    '知乎正文不重复一级标题，标题请贴到知乎的标题栏。',
    'safeFileBase(result?.title || article.title)']) assert.ok(m.includes(t), t)
  assert.ok(!m.includes('<textarea'))
  assert.ok(!m.includes('确定性实时转换'))
  assert.ok(!(await css()).includes('.ws-derive-md-preview'))
})

async function threadSlice() {
  const s = await jsx()
  const start = s.indexOf('function ThreadPanel')
  const next = s.indexOf('\nfunction ', start + 10)
  return s.slice(start, next === -1 ? undefined : next)
}

test('串推平台为即刻 / X，使用浅色单选', async () => {
  const s = await jsx()
  const t = await threadSlice()
  assert.ok(s.includes("{ id: 'x', label: 'X' }"))
  assert.ok(!s.includes('X (Twitter)'))
  assert.ok(t.includes('className="ws-derive-choice"'))
  assert.ok(t.includes('aria-checked={targetVariant === item.id}'))
  assert.ok(!t.includes('ws-chips'))
})

test('串推长度说明取自 DERIVE_LIMITS', async () => {
  const t = await threadSlice()
  const i = t.indexOf('每条不超过 ${')
  assert.ok(i >= 0)
  const expr = t.slice(i, i + 250)
  assert.ok(expr.includes('DERIVE_LIMITS.thread.x.maxWeighted'))
  assert.ok(expr.includes('DERIVE_LIMITS.thread.jike.maxChars'))
  assert.ok(t.includes('加权字'))
})

test('串推空状态为白话卡片', async () => {
  const t = await threadSlice()
  for (const x of [
    '把这篇拆成一串即刻短动态',
    '把这篇拆成一串 X 推文',
    '挑出文章的核心观点，拆成 ${DERIVE_LIMITS.thread.minPosts} 到 ${DERIVE_LIMITS.thread.maxPosts} 条，每条都能单独读懂。生成后可以逐条改。',
    '正在生成…',
    '大约 30 到 90 秒',
  ]) assert.ok(t.includes(x), x)
  assert.ok(!t.includes('从已打磨好的母稿中挑选核心观点'))
})

test('生成后按钮整组保留', async () => {
  const t = await threadSlice()
  const a = t.indexOf('className="ws-derive-actions"')
  assert.ok(a >= 0)
  const end = t.indexOf('archived ? <div', a)
  const inside = t.slice(a, end)
  for (const x of ['复制全部（带 1/n）', '放弃修改', '保存修改', '重新生成', '删除']) {
    assert.ok(inside.includes(x), x)
  }
})

test('空状态卡为实线白卡', async () => {
  const c = await css()
  const r = rule(c, '.ws-derive-empty')
  assert.match(r, /border:\s*1px solid var\(--line\)/)
  assert.match(r, /border-radius:\s*16px/)
  assert.doesNotMatch(r, /dashed/)
  assert.match(rule(c, '.ws-derive-empty p'), /text-wrap:\s*balance/)
})
