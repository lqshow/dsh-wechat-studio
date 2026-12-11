import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deriveDigest } from '../src/wechat-meta.js'
import { applyLayoutPrefs, clearLayoutPrefs, hasLayoutOverride, readLayoutPrefs, resolveTitle, toArticle } from '../obsidian/meta.js'

const DEFAULTS = { style: 'mag', theme: 'blue' }

test('readLayoutPrefs falls back to defaults', () => {
  assert.deepEqual(readLayoutPrefs(undefined, DEFAULTS), { style: 'mag', theme: 'blue', color: null })
})

test('readLayoutPrefs ignores invalid style, keeps valid theme', () => {
  assert.deepEqual(readLayoutPrefs({ 'wechat-style': 'bogus', 'wechat-theme': 'rose' }, DEFAULTS), { style: 'mag', theme: 'rose', color: null })
})

test('readLayoutPrefs custom color normalized; custom without color falls back', () => {
  assert.deepEqual(readLayoutPrefs({ 'wechat-theme': 'custom', 'wechat-color': '#123abc' }, DEFAULTS), { style: 'mag', theme: 'custom', color: '#123ABC' })
  assert.equal(readLayoutPrefs({ 'wechat-theme': 'custom' }, DEFAULTS).theme, 'blue')
})

test('applyLayoutPrefs writes fields and drops stale color, leaves others alone', () => {
  const fm = { title: '标题', tags: ['a'], 'wechat-color': '#112233' }
  applyLayoutPrefs(fm, { style: 'neo', theme: 'blue', color: null })
  assert.deepEqual(fm, { title: '标题', tags: ['a'], 'wechat-style': 'neo', 'wechat-theme': 'blue' })
  applyLayoutPrefs(fm, { style: 'neo', theme: 'custom', color: '#ABCDEF' })
  assert.equal(fm['wechat-color'], '#ABCDEF')
})

test('hasLayoutOverride / clearLayoutPrefs：检测并清除单篇版式覆盖，保留其他属性', () => {
  assert.equal(hasLayoutOverride({}), false)
  assert.equal(hasLayoutOverride({ 'wechat-style': 'min' }), true)
  const fm = { title: '标题', 'wechat-style': 'min', 'wechat-theme': 'blue', 'wechat-color': '#123456' }
  clearLayoutPrefs(fm)
  assert.deepEqual(fm, { title: '标题' })
  assert.equal(hasLayoutOverride(fm), false)
})

test('resolveTitle order: frontmatter > first H1 outside code > basename', () => {
  assert.equal(resolveTitle({ title: '属性标题' }, '# H1', '文件'), '属性标题')
  assert.equal(resolveTitle({}, '正文\n# 第一个\n# 第二个', '文件'), '第一个')
  assert.equal(resolveTitle(undefined, '```\n# 代码\n```\n正文', '文件'), '文件')
  assert.equal(resolveTitle({ title: '  ' }, '无标题', '文件'), '文件')
})

test('toArticle feeds deriveDigest: summary first, else first paragraph', () => {
  const md = '# 标题\n\n第一段正文。\n\n第二段。'
  assert.equal(deriveDigest(toArticle({ title: 'T', frontmatter: {}, markdown: md })).text, '第一段正文。')
  assert.equal(deriveDigest(toArticle({ title: 'T', frontmatter: { description: '摘要' }, markdown: md })).text, '摘要')
  assert.equal(toArticle({ title: 'T', frontmatter: {}, markdown: md }).title, 'T')
})
