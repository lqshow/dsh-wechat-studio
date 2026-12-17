import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_RUN_PAGES, canEditPages, imagePageCardHtml, insertImagePage, insertAiPage,
  moveRunPage, removeRunPage, replaceWithImagePage, restoreReplacedPage, newPageId,
  lastPageHidesBrand, pageAssetChoices, liveStaleIds, placeholderState, versionGenerating,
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

test('lastPageHidesBrand：最后一页是图片页且品牌有 last 元素（scope 缺省视为 last）', () => {
  const img = { id: 'i', kind: 'list', imagePage: { hash: HASH, url: URL_ } }
  const ai = { id: 'a', kind: 'list' }
  const brand = scope => ({ elements: [{ id: 'qr', kind: 'qr', ...(scope ? { scope } : {}) }] })
  assert.equal(lastPageHidesBrand([ai, img], brand('last')), true)
  assert.equal(lastPageHidesBrand([ai, img], brand()), true)
  assert.equal(lastPageHidesBrand([ai, img], brand('all')), false)
  assert.equal(lastPageHidesBrand([img, ai], brand('last')), false)
  assert.equal(lastPageHidesBrand([ai, img], null), false)
  assert.equal(lastPageHidesBrand([], brand('last')), false)
})

test('pageAssetChoices：只列本作品带哈希的原图素材', () => {
  const refs = [
    { id: 'r1', hash: 'h1', originalName: 'a.png', roles: ['original'] },
    { id: 'r2', hash: 'h2', originalName: 'b.pdf', roles: ['content'] },
    { id: 'r3', originalName: 'c.png', roles: ['original'] },
    { id: 'r4', hash: 'h4', roles: ['original', 'style'] },
    null,
  ]
  assert.deepEqual(pageAssetChoices(refs), [
    { id: 'r1', hash: 'h1', name: 'a.png' },
    { id: 'r4', hash: 'h4', name: 'r4' },
  ])
  assert.deepEqual(pageAssetChoices(undefined), [])
})

test('liveStaleIds：只留当前卡片里还在的页', () => {
  const cards = [{ id: 'a' }, { id: 'b' }]
  assert.deepEqual(liveStaleIds(['b', 'gone', 'a'], cards), ['a', 'b'])
  assert.deepEqual(liveStaleIds(undefined, cards), [])
})

test('placeholderState：本版任务在跑且包含该页为出图中，否则出图失败', () => {
  const job = { status: 'running', runId: 'r1', targetPageIds: ['a'], pages: { a: { state: 'running' } } }
  assert.equal(placeholderState({ job, runId: 'r1', pageId: 'a' }), 'drawing')
  assert.equal(placeholderState({ job, runId: 'r2', pageId: 'a' }), 'failed')
  assert.equal(placeholderState({ job, runId: 'r1', pageId: 'b' }), 'failed')
  assert.equal(placeholderState({ job: { ...job, cancelled: true }, runId: 'r1', pageId: 'a' }), 'failed')
  assert.equal(placeholderState({ job: { ...job, pages: { a: { state: 'failed' } } }, runId: 'r1', pageId: 'a' }), 'failed')
  assert.equal(placeholderState({ job: { status: 'running', runId: 'r1' }, runId: 'r1', pageId: 'z' }), 'drawing')
  assert.equal(placeholderState({ job: null, runId: 'r1', pageId: 'a', drawingIds: ['a'] }), 'drawing')
  assert.equal(placeholderState({ job: { ...job, status: 'succeeded' }, runId: 'r1', pageId: 'a' }), 'failed')
})

test('versionGenerating：只有本版本未取消的运行中任务算', () => {
  assert.equal(versionGenerating({ status: 'running', runId: 'r1' }, 'r1'), true)
  assert.equal(versionGenerating({ status: 'running', runId: 'r1', cancelled: true }, 'r1'), false)
  assert.equal(versionGenerating({ status: 'running', runId: 'r2' }, 'r1'), false)
  assert.equal(versionGenerating({ status: 'failed', runId: 'r1' }, 'r1'), false)
  assert.equal(versionGenerating(null, 'r1'), false)
})

test('图片页 HTML 绝对定位铺满整页且压在装饰之上，地址做属性转义', () => {
  const html = imagePageCardHtml(URL_)
  assert.match(html, /position:absolute/)
  assert.match(html, /inset:0/)
  assert.match(html, /z-index:2/)
  const clean = sanitizeXhsCardHtml(html)
  assert.match(clean, /position:\s*absolute/)
  assert.match(clean, /inset:\s*0/)
  const evil = imagePageCardHtml('/a?x="><script>1</script>&y')
  assert.ok(!evil.includes('"><script>'))
  assert.ok(evil.includes('src="/a?x=&quot;&gt;&lt;script&gt;1&lt;/script&gt;&amp;y"'))
})

test('placeholderState：协作模式已派出、本机无任务的页为出图中', () => {
  assert.equal(placeholderState({ job: null, runId: 'r1', pageId: 'a', collabIds: ['a'] }), 'drawing')
  assert.equal(placeholderState({ job: null, runId: 'r1', pageId: 'b', collabIds: ['a'] }), 'failed')
  assert.equal(placeholderState({ job: null, runId: 'r1', pageId: 'a' }), 'failed')
})
