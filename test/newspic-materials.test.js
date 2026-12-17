import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyAsyncClassification,
  autoWorkTitle,
  affectedPagesForAsset,
  insertMentionAfterEdit,
  insertMentionToken,
  matchMentionQuery,
  parsePromptSegments,
  serializePromptSegments,
  refsAfterChipChange,
  trayRefs,
  refKey,
  removeMentionToken,
  removeRefAndMention,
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

test('removeMentionToken：字面量匹配、收拢空格、多次出现全清、不误删正文', () => {
  assert.equal(removeMentionToken('看 @番茄 (A+B).md 和正文', '番茄 (A+B).md'), '看 和正文')
  assert.equal(removeMentionToken('@早安！. ', '早安！.'), '')
  assert.equal(removeMentionToken('@A @B 正文', 'A'), '@B 正文')
  assert.equal(removeMentionToken('@A @B ', 'B'), '@A')
  assert.equal(removeMentionToken('@A 中间 @A 结尾', 'A'), '中间 结尾')
  assert.equal(removeMentionToken('第一行\n@A \n第二行', 'A'), '第一行\n\n第二行')
  assert.equal(removeMentionToken('@AB 留着', 'A'), '@AB 留着')
  assert.equal(removeMentionToken('邮箱 x@A.com', 'A'), '邮箱 x@A.com')
  assert.equal(removeMentionToken('无引用', ''), '无引用')
  assert.equal(removeMentionToken('a.b 正文', '.'), 'a.b 正文')
})

test('removeRefAndMention：移除标签同步清理 @文本；上传素材不动正文；旧数据按 originalName 兜底', () => {
  const refs = [
    { id: 'd1', kind: 'draft', originalName: '稿一', mentionLabel: '稿一', roles: ['content'] },
    { id: 'ref_x', kind: 'asset', originalName: 'IMG_01.png', mentionLabel: '海报 v2', roles: ['original'] },
    { id: 'old', kind: 'draft', originalName: '旧稿', roles: ['content'] },
    { id: 'up', kind: 'asset', originalName: 'photo.png', roles: ['original'] },
  ]
  const prompt = '@稿一 @海报 v2 @旧稿 讲讲 photo.png'
  let r = removeRefAndMention(prompt, refs, 'd1')
  assert.equal(r.prompt, '@海报 v2 @旧稿 讲讲 photo.png')
  assert.deepEqual(r.refs.map(x => x.id), ['ref_x', 'old', 'up'])
  r = removeRefAndMention(r.prompt, r.refs, 'ref_x')
  assert.equal(r.prompt, '@旧稿 讲讲 photo.png')
  r = removeRefAndMention(r.prompt, r.refs, 'old')
  assert.equal(r.prompt, '讲讲 photo.png')
  r = removeRefAndMention(r.prompt, r.refs, 'up')
  assert.equal(r.prompt, '讲讲 photo.png')
  assert.deepEqual(r.refs, [])
  // 删完只剩 @ 时输入清空
  r = removeRefAndMention('@稿一 ', [refs[0]], 'd1')
  assert.equal(r.prompt, '')
  assert.deepEqual(r.refs, [])
  // 另一条引用同名时保留文本
  r = removeRefAndMention('@同名 ', [{ id: 'a', originalName: '同名' }, { id: 'b', originalName: '同名' }], 'a')
  assert.equal(r.prompt, '@同名 ')
})

const R = [
  { id: 'a1', kind: 'article', originalName: '番茄工作法', mentionLabel: '番茄工作法' },
  { id: 'a2', kind: 'article', originalName: '番茄' },                       // 旧草稿无 mentionLabel
  { id: 'p1', kind: 'prep', originalName: 'Note (A+B). 早安！', mentionLabel: 'Note (A+B). 早安！' },
  { id: 'img', kind: 'asset', hash: 'h', mimeType: 'image/png', originalName: 'x.png', mentionLabel: '海报' },
  { id: 'up', kind: 'asset', hash: 'u', mimeType: 'text/markdown', originalName: 'doc.md' },
]
test('parsePromptSegments：最长匹配、特殊字符、兜底 originalName、边界', () => {
  const segs = parsePromptSegments('讲 @番茄工作法 和 @番茄 再看@Note (A+B). 早安！\n@海报 @AB', R)
  assert.deepEqual(segs.filter(s => s.type === 'mention').map(s => s.refId), ['a1', 'a2', 'p1', 'img'])
  assert.equal(segs.find(s => s.refId === 'p1').raw, '@Note (A+B). 早安！')
  assert.ok(segs.every(s => s.type === 'text' || s.raw === '@' + s.label))
  assert.deepEqual(parsePromptSegments('纯文本', R), [{ type: 'text', text: '纯文本' }])
  assert.deepEqual(parsePromptSegments('', R), [])
})
test('serializePromptSegments：往返无损（行首行尾、相邻胶囊、换行、行尾空格）', () => {
  for (const t of ['@番茄 ', '@番茄工作法 @番茄 ', '首\n@海报\n尾  ', '@海报@番茄 ', '  @番茄\n\n', '无'])
    assert.equal(serializePromptSegments(parsePromptSegments(t, R)), t)
})
test('refsAfterChipChange：只移除 @ 插入的、之前有胶囊现在一个都没了的引用；上传素材删胶囊仍留着', () => {
  const refs = [{ id: 'a1', mentionLabel: 'A' }, { id: 'a2', mentionLabel: 'B' }, { id: 'up', originalName: 'doc.md' }]
  assert.deepEqual(refsAfterChipChange(refs, ['a1', 'a2', 'a1'], ['a1', 'a2']), refs)
  assert.equal(refsAfterChipChange(refs, ['a1', 'a2'], ['a1', 'a2']), refs)
  assert.deepEqual(refsAfterChipChange(refs, ['a1', 'a2', 'a1'], ['a1']).map(r => r.id), ['a1', 'up'])
  assert.deepEqual(refsAfterChipChange(refs, ['a1', 'a2'], []).map(r => r.id), ['up'])
  // 上传素材没有 mentionLabel：它的胶囊删光了也留在 refs / 托盘
  assert.equal(refsAfterChipChange(refs, ['up', 'a1'], ['a1']), refs)
  assert.deepEqual(refsAfterChipChange(refs, ['up', 'a1'], []).map(r => r.id), ['a2', 'up'])
  // 之前没有胶囊（如手打的 @标签）不因编辑被移除；新出现的胶囊不影响
  assert.equal(refsAfterChipChange(refs, [], ['a1']), refs)
  assert.deepEqual(refsAfterChipChange(refs, undefined, undefined), refs)
})

test('trayRefs：图片与无胶囊引用留在托盘', () => {
  const segs = parsePromptSegments('@番茄工作法 @海报 ', R)
  assert.deepEqual(trayRefs(R, segs).map(r => r.id), ['a2', 'p1', 'img', 'up'])
})
test('newspic-materials.js 零 node:/DOM 依赖', async () => {
  const src = await (await import('node:fs/promises')).readFile(new URL('../client/newspic-materials.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /\bnode:|\bdocument\b|\bwindow\b/)
})

test('autoWorkTitle：引用显示为标题本身、去掉 @，丢掉打到一半的 @，压空白，截 32 字', () => {
  const refs = [{ id: 'a1', kind: 'article', title: '番茄工作法', mentionLabel: '番茄工作法' }]
  assert.equal(autoWorkTitle('看 @番茄工作法 和 @番', refs), '看 番茄工作法 和')
  assert.equal(autoWorkTitle('  讲讲\n\n@番茄工作法  的三点 ', refs), '讲讲 番茄工作法 的三点')
  assert.equal(autoWorkTitle('看 @', refs), '看')
  assert.equal(autoWorkTitle('', refs), '')
  assert.equal(autoWorkTitle('字'.repeat(40), []), '字'.repeat(32))
})
