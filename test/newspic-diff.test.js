import test from 'node:test'
import assert from 'node:assert/strict'
import {
  changedPages,
  computePageFingerprints,
  planIncrementalRedraw,
} from '../src/newspic-diff.js'

test('按依赖确定重绘范围：指纹对比、纯发布文案零重绘、单页改动仅重绘一页', () => {
  assert.deepEqual(changedPages({ a: '1', b: '2' }, { a: '1', b: '3' }), ['b'])

  const baseOutline = {
    title: '测试套图',
    publishCopy: '旧发布文案',
    tags: ['旧标签'],
    templateSnapshot: { templateId: 't1', rev: 1 },
    brandSnapshot: { id: 'b1', color: '#111' },
    pages: [
      { id: 'p1', kind: 'cover', heading: '封面', body: '内容1', assetIds: [], showPageNumber: false },
      { id: 'p2', kind: 'list', heading: '第二页', body: '内容2', assetIds: [], showPageNumber: true },
      { id: 'p3', kind: 'summary', heading: '第三页', body: '内容3', assetIds: ['a3'], showPageNumber: false },
    ],
  }
  const baseFp = computePageFingerprints(baseOutline)

  // 1. 仅修改发布文案和话题：零页重绘
  const copyOnlyOutline = { ...baseOutline, publishCopy: '全新发布文案', tags: ['新标签'] }
  const copyDiff = planIncrementalRedraw({ prevOutline: baseOutline, nextOutline: copyOnlyOutline, prevFingerprints: baseFp })
  assert.deepEqual(copyDiff.redrawPageIds, [])
  assert.equal(copyDiff.publishCopyChanged, true)

  // 2. 仅修改第三页正文：只重绘 p3
  const editP3 = structuredClone(baseOutline)
  editP3.pages[2].body = '第三页改了文字'
  const p3Diff = planIncrementalRedraw({ prevOutline: baseOutline, nextOutline: editP3, prevFingerprints: baseFp })
  assert.deepEqual(p3Diff.redrawPageIds, ['p3'])

  // 3. 调整顺序：只更新实际显示页码或尾页角色变化的页面，不重绘无页码依赖页
  const reordered = structuredClone(baseOutline)
  reordered.pages = [reordered.pages[1], reordered.pages[0], reordered.pages[2]]
  const reorderDiff = planIncrementalRedraw({ prevOutline: baseOutline, nextOutline: reordered, prevFingerprints: baseFp })
  assert.equal(reorderDiff.redrawPageIds.includes('p2'), true)
  assert.equal(reorderDiff.redrawPageIds.includes('p3'), false)

  // 4. 全局样式/模板变更提示整套影响，并标记无法自动回填的手改页
  const styleChanged = { ...baseOutline, templateSnapshot: { templateId: 't2', rev: 1 } }
  const styleDiff = planIncrementalRedraw({
    prevOutline: baseOutline,
    nextOutline: styleChanged,
    prevFingerprints: baseFp,
    manualEditedPageIds: new Set(['p2']),
  })
  assert.equal(styleDiff.affectsWholeDeck, true)
  assert.deepEqual(styleDiff.redrawPageIds, ['p1', 'p2', 'p3'])
  assert.deepEqual(styleDiff.manualConflictPageIds, ['p2'])
})
