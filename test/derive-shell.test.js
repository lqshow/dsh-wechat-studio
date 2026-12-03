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
