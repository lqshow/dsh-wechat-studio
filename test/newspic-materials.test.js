import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyAsyncClassification,
  affectedPagesForAsset,
  insertMentionAfterEdit,
  insertMentionToken,
  matchMentionQuery,
  refKey,
  roles,
  searchMentionCandidates,
} from '../client/newspic-materials.js'

test('统一素材入口与用途覆盖：手动用途优先于后台建议，晚到或删除后识别不覆盖', () => {
  assert.deepEqual(roles({ manual: ['original'], suggested: ['style'] }), ['original'])
  assert.deepEqual(roles({ suggested: ['content', 'original'] }), ['content', 'original'])
  assert.deepEqual(roles({}), [])

  const refs = [
    { id: 'r1', hash: 'a'.repeat(64), manual: ['original'], suggested: ['style'] },
    { id: 'r2', hash: 'b'.repeat(64), suggested: [] },
  ]
  // 晚到的异步识别不得覆盖 r1 的手选，可更新 r2 的建议，且忽略已删除的 r3 或摘要不匹配的回包
  const next = applyAsyncClassification(refs, [
    { refId: 'r1', hash: 'a'.repeat(64), suggested: ['style'], extractedText: '识别文本' },
    { refId: 'r2', hash: 'b'.repeat(64), suggested: ['content', 'original'], extractedText: '截图文字' },
    { refId: 'r2', hash: 'c'.repeat(64), suggested: ['fixed'] }, // 摘要不匹配忽略
    { refId: 'r3', hash: 'd'.repeat(64), suggested: ['style'] }, // 已删除忽略
  ])
  assert.deepEqual(roles(next[0]), ['original'])
  assert.equal(next[0].extractedText, '识别文本')
  assert.deepEqual(roles(next[1]), ['content', 'original'])
  assert.equal(next.length, 2)
})

test('@ 引用和素材来源：类型化 refKey、跨源检索、中文输入法抑制与删前受影响页统计', () => {
  assert.notEqual(refKey('asset', '1'), refKey('template', '1'))

  // 中文组合输入期间不触发 @ 候选
  assert.equal(matchMentionQuery('参考 @杂志', 6, { composing: true }), null)
  assert.deepEqual(matchMentionQuery('参考 @杂志', 6, { composing: false }), { start: 3, end: 6, query: '杂志' })

  const candidates = searchMentionCandidates({
    query: '截图',
    attachments: [{ id: 'a1', name: '操作截图.png', hash: '1'.repeat(64) }],
    prepNotes: [{ id: 'n1', name: '备稿截图笔记' }],
    articles: [{ id: 'art1', title: '长文教程' }],
    library: [{ id: 'lib1', title: '图库截图' }],
    templates: [{ id: 'tpl1', name: '杂志模板' }],
  })
  assert.equal(candidates.length, 3)
  assert.deepEqual(candidates.map(c => c.kind).sort(), ['asset', 'library', 'prep'])

  // 插入带稳定 ID 的引用段，重名改名不影响解析
  const inserted = insertMentionToken('第3页放 @截', { start: 5, end: 7 }, { kind: 'asset', id: 'a1', label: '操作截图.png' })
  assert.equal(inserted.text, '第3页放 @操作截图.png ')
  assert.equal(inserted.token.key, refKey('asset', 'a1'))

  // 删除素材前列出受影响页面
  const affected = affectedPagesForAsset('a1', [
    { id: 'p1', heading: '封面', assetIds: [] },
    { id: 'p3', heading: '实操步骤', assetIds: ['a1'] },
  ])
  assert.deepEqual(affected.map(p => p.id), ['p3'])
})

test('insertMentionAfterEdit：未改动按原区间；别处改动找回 @query；片段没了则追加', () => {
  const cand = { kind: 'library', id: 'a', label: '海报' }
  const range = { start: 3, end: 5 }
  assert.equal(insertMentionAfterEdit('做图 @海', '做图 @海', range, cand), '做图 @海报 ')
  assert.equal(insertMentionAfterEdit('先写点 做图 @海 再补', '做图 @海', range, cand), '先写点 做图 @海报  再补')
  assert.equal(insertMentionAfterEdit('全改了', '做图 @海', range, cand), '全改了 @海报 ')
  assert.equal(insertMentionAfterEdit('', '做图 @海', range, cand), '@海报 ')
})
