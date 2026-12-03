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
