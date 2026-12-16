import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_RUN_PAGES, canEditPages, imagePageCardHtml, insertImagePage, insertAiPage,
  moveRunPage, removeRunPage, replaceWithImagePage, restoreReplacedPage, newPageId,
} from '../client/newspic-page-ops.js'
import { sanitizeXhsCardHtml } from '../src/derive-shared.js'
import { isImagePage } from '../src/newspic-model.js'

const mk = (n, locked = []) => ({
  outlineSnapshot: { pages: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, kind: 'list', heading: `H${i}`, body: `B${i}`, locked: locked.includes(i) })) },
  cards: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, heading: `H${i}`, lines: ['x'], html: `<div>${i}</div>` })),
})
const ids = pair => [pair.outlineSnapshot.pages.map(p => p.id), pair.cards.map(c => c.id)]
const synced = pair => { const [a, b] = ids(pair); assert.deepEqual(a, b); return a }
const HASH = 'a'.repeat(64)
const URL_ = `/wechat-studio/newspic/assets?hash=${HASH}`

test('每个操作后大纲与卡片同序同 id', () => {
  let p = mk(3)
  p = insertImagePage(p, 0, { id: 'img1', hash: HASH, url: URL_ })
  assert.deepEqual(synced(p), ['p0', 'img1', 'p1', 'p2'])
  assert.ok(isImagePage(p.outlineSnapshot.pages[1]))
  assert.equal(p.cards[1].imageUrl, URL_)
  p = insertAiPage(p, 3, { id: 'ai1', body: 'hi', assetIds: ['a'] })
  assert.deepEqual(synced(p), ['p0', 'img1', 'p1', 'p2', 'ai1'])
  assert.deepEqual(p.cards[4], { id: 'ai1', heading: '', lines: [], html: '' })
  p = moveRunPage(p, 4, 0)
  assert.deepEqual(synced(p), ['ai1', 'p0', 'img1', 'p1', 'p2'])
  p = removeRunPage(p, 0)
  assert.deepEqual(synced(p), ['p0', 'img1', 'p1', 'p2'])
  p = replaceWithImagePage(p, 0, { hash: HASH, url: URL_ })
  assert.deepEqual(synced(p), ['p0', 'img1', 'p1', 'p2'])
  p = restoreReplacedPage(p, 0)
  assert.deepEqual(synced(p), ['p0', 'img1', 'p1', 'p2'])
})

test('afterIndex -1 插到最前', () => {
  assert.deepEqual(synced(insertAiPage(mk(2), -1, { id: 'n', body: '' })), ['n', 'p0', 'p1'])
})

test('第 21 页插入抛「最多 20 页」', () => {
  assert.equal(MAX_RUN_PAGES, 20)
  assert.throws(() => insertImagePage(mk(20), 0, { id: 'x', hash: HASH, url: URL_ }), /最多 20 页/)
  assert.throws(() => insertAiPage(mk(20), 0, { id: 'x', body: '' }), /最多 20 页/)
})

test('只剩 1 页删除抛「至少保留 1 页」', () => {
  assert.throws(() => removeRunPage(mk(1), 0), /至少保留 1 页/)
})

test('越界抛「页码越界」', () => {
  assert.throws(() => removeRunPage(mk(2), 5), /页码越界/)
  assert.throws(() => moveRunPage(mk(2), 0, 2), /页码越界/)
  assert.throws(() => replaceWithImagePage(mk(2), -1, { hash: HASH, url: URL_ }), /页码越界/)
})

test('移动跨越锁定页也允许', () => {
  const p = moveRunPage(mk(3, [1]), 0, 2)
  assert.deepEqual(synced(p), ['p1', 'p2', 'p0'])
})

test('替换后恢复得到原大纲页与原卡片（深相等）', () => {
  const orig = mk(3)
  const r = replaceWithImagePage(orig, 1, { hash: HASH, url: URL_ })
  const page = r.outlineSnapshot.pages[1]
  assert.equal(page.id, 'p1')
  assert.equal(page.kind, 'list')
  assert.deepEqual(page.imagePage, { hash: HASH, url: URL_ })
  assert.ok(page.replacedFrom)
  assert.equal(r.cards[1].html, imagePageCardHtml(URL_))
  assert.deepEqual(restoreReplacedPage(r, 1), orig)
})

test('恢复无 replacedFrom 抛错', () => {
  assert.throws(() => restoreReplacedPage(mk(2), 0), /这一页没有可恢复的原页/)
})

test('canEditPages：无快照或 id 不一致为 false', () => {
  const p = mk(2)
  assert.equal(canEditPages({ outlineSnapshot: p.outlineSnapshot, payload: { cards: p.cards } }), true)
  assert.equal(canEditPages({ payload: { cards: p.cards } }), false)
  assert.equal(canEditPages({ outlineSnapshot: { pages: [] }, payload: { cards: [] } }), false)
  assert.equal(canEditPages({ outlineSnapshot: p.outlineSnapshot, payload: { cards: [p.cards[1], p.cards[0]] } }), false)
  assert.equal(canEditPages({ outlineSnapshot: p.outlineSnapshot, payload: { cards: [p.cards[0]] } }), false)
  assert.equal(canEditPages(null), false)
})

test('图片页 HTML 经 sanitizeXhsCardHtml 后保留素材池地址', () => {
  assert.ok(sanitizeXhsCardHtml(imagePageCardHtml(URL_)).includes(URL_))
})

test('newPageId 格式且不重复', () => {
  const p = mk(2)
  const id = newPageId(p)
  assert.match(id, /^pg_[0-9a-f]{8}$/)
  assert.ok(!ids(p)[0].includes(id))
})

test('不修改入参', () => {
  const p = mk(3)
  const snap = structuredClone(p)
  insertImagePage(p, 0, { id: 'i', hash: HASH, url: URL_ })
  insertAiPage(p, 0, { id: 'a', body: '' })
  moveRunPage(p, 0, 2)
  removeRunPage(p, 0)
  restoreReplacedPage(replaceWithImagePage(p, 0, { hash: HASH, url: URL_ }), 0)
  assert.deepEqual(p, snap)
})
