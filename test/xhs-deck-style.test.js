import assert from 'node:assert/strict'
import test from 'node:test'
import { compareDeckStyles, applyDeckMatches } from '../client/xhs-deck-style.js'
import { normalizeVisualMatch } from '../src/xhs-visual-match.js'
import { normalizeXhs, cardContentVersion } from '../src/derive-shared.js'
import { auditXhsDeck, qualityPrompt } from '../client/xhs-quality.js'
import { buildXhsDeckPreviewHtml } from '../src/xhs-cli-export.js'

const base = { titleFont:'Songti SC, serif', titleSize:60, titleWeight:700, bodyFont:'PingFang SC', bodySize:26,
  paper:'#F7F8F9', titleColor:'#123422', left:68, foot:62 }
const odd = { ...base, titleFont:'Arial', titleSize:82, bodySize:32, titleColor:'#DD2200', left:125 }
const rows = (...styles) => styles.map((visual,index) => ({visual,index}))
const card = { kind:'list', heading:'这一页的主标题', lines:['第一条建议','第二条建议','第三条建议'], html:'<main><h1>这一页的主标题</h1><p>正文内容示例文字</p></main>' }

test('整套对比以稳定多数为准，保留小幅变化，色彩、页边距与手动属性只提示', () => {
  const { pages, standard } = compareDeckStyles(rows(base, base, { ...base, bodySize:27, left:70, paper:'#FFFFFF' }, { ...odd, locked:['bodySize'] }))
  assert.equal(standard.titleSize,60)
  assert.equal(pages[2].changes.length,0)
  assert.deepEqual(pages[3].match,{titleSize:60,titleFont:base.titleFont})
  assert.deepEqual(pages[3].changes.map(c=>c.key),['titleFont','titleSize','bodySize','titleColor','left'])
  assert.equal(pages[3].changes[2].locked,true)
})

test('两套不同排版对半时不强行合并，指定参考页后可跨页对齐和撤销', () => {
  const mixed = rows(odd,base,odd,base)
  assert.ok(compareDeckStyles(mixed).pages.every(page=>!page.match))
  const { pages } = compareDeckStyles(mixed,1)
  const cards = Array(4).fill(card)
  const next = applyDeckMatches(cards,pages)
  assert.equal(next[1],card)
  assert.equal(next[0].visualMatch.bodySize,26)
  assert.equal(next[0].html,card.html)
  assert.notEqual(cardContentVersion(next[0]),cardContentVersion(card))
  assert.deepEqual(applyDeckMatches(next,pages,true),cards)
  assert.equal(compareDeckStyles(rows(base,odd)).pages[0].match,null)
})

test('封面、尾页、引言、未完成和有裁切的内页不提供风格基准，提示词含可核对的差值', () => {
  const cards = ['cover','quote','end','list','list','list','list','list','list'].map(kind=>({...card,kind}))
  const samples = cards.map((_,i)=>({visual:i < 3 || i >= 6 ? odd : base, text:[{copy:card.heading,size:60}], end:1200, gap:0,
    clipped:i===7, fallback:i===8}))
  const report = auditXhsDeck(cards,samples)
  assert.deepEqual(report.deck.pages.map(p=>p.index),[3,4,5,6])
  assert.match(qualityPrompt(report.pages.find(p=>p.index===6).issues), /82px → 60px/)
  assert.equal(auditXhsDeck(cards,[null,...samples.slice(1)]).deck.pages.length,0)
})

test('对齐数据经过存档白名单并接入离线预览，忽略 CSS 注入和异常字号', () => {
  const visualMatch = { titleFont:'"Songti SC", serif', bodyWeight:500, bodySize:8,
    titleSize:1200, bodyFont:'red;}body{display:none}</script>', color:'red' }
  const safe = { titleFont:visualMatch.titleFont, bodyWeight:500 }
  assert.deepEqual(normalizeVisualMatch(visualMatch),safe)
  const deck = normalizeXhs({
    title:'五页视觉测试', body:'这是一段足够长的小红书文章，测试跨页面字体和配色一致性。'.repeat(5),
    tags:['排版','测试','整套视觉'], artDirection:{continuity:'内页使用宋体标题和统一的页码位置'},
    cards:['cover','list','steps','grid','end'].map(kind=>({...card,kind,visualMatch})),
  },{strictCardLength:false})
  assert.deepEqual(deck.cards[1].visualMatch,safe)
  assert.ok(!deck.cards[0].visualMatch && !deck.cards[4].visualMatch)
  assert.match(deck.artDirection.continuity,/内页使用宋体/)
  const preview = buildXhsDeckPreviewHtml(deck)
  assert.match(preview,/fallbackUsed \? null : \{&quot;titleFont/)
  assert.ok(!preview.includes('red;}body'))
})

test('插画笔触变化只提示，不把有实拍图的页面当作缺图', () => {
  const ink = { ...base, illustration:'线描' }
  const {pages} = compareDeckStyles(rows(ink,ink,ink,{ ...base, illustration:'色块' },base))
  assert.equal(pages[3].changes[0].label,'插画形式')
  assert.equal(pages[3].match,null)
  assert.equal(pages[4].changes.length,0)
})

test('整套比较使用自适应之前的字号，页眉页脚和页码缺失分别提醒', () => {
  const normal = {...base,header:true,footer:true,folio:true,width:944,accent:'#136D59'}
  const changed = {...normal,header:false,footer:false,folio:false,width:750,accent:'#C43A21',bodySize:33,bodyBase:26,titleWeight:NaN}
  const last = compareDeckStyles(rows(normal,normal,normal,changed)).pages[3]
  assert.deepEqual(last.changes.map(c=>c.key),['header','footer','folio','width','accent'])
  assert.equal(last.match,null)
  assert.doesNotMatch(JSON.stringify(last.changes),/NaN/)
})

test('手选参考页会改变右侧重绘建议，即使两种风格各占一半', () => {
  const cards = Array(4).fill(card)
  const pages = [base,base,odd,odd].map(visual=>({visual,text:[{copy:card.heading,size:60}],end:1200,gap:0}))
  assert.equal(auditXhsDeck(cards,pages).deck.pages[3].match,null)
  const report = auditXhsDeck(cards,pages,1)
  const prompt = qualityPrompt(report.pages.find(p=>p.index===3).issues)
  assert.match(prompt,/与第 2 页有差异/)
  assert.match(prompt,/标题颜色 #DD2200 → #123422/)
  assert.match(prompt,/标题左距 125px → 68px/)
})
