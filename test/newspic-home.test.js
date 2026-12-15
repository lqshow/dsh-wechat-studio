import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { homeTarget, resolveStudioReturn } from '../client/newspic-home-model.js'

test('允许空工作区进入贴图', () => {
  assert.equal(homeTarget('newspic', null), 'studio')
  assert.equal(homeTarget('newspic', { id: 'a1' }), 'studio')
  assert.equal(homeTarget('paper', null), 'empty')
  assert.equal(homeTarget('paper', { id: 'a1' }), 'paper')
})

test('从贴图返回作品库或稿面恢复对应位置与筛选', () => {
  const fromGallery = resolveStudioReturn({ origin: 'newspic-gallery', filter: { query: 'n8n', status: 'editing' }, scrollTop: 320 })
  assert.equal(fromGallery.module, 'newspic')
  assert.equal(fromGallery.filter.query, 'n8n')
  assert.equal(fromGallery.scrollTop, 320)

  const fromPaper = resolveStudioReturn({ origin: 'paper', articleId: 'a1', view: 'paper' })
  assert.equal(fromPaper.module, 'paper')
  assert.equal(fromPaper.articleId, 'a1')
})

test('newspic-home-model.js 零 node: / DOM 依赖', () => {
  const src = readFileSync(new URL('../client/newspic-home-model.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
  assert.doesNotMatch(src, /\b(?:document|window)\b/)
})
