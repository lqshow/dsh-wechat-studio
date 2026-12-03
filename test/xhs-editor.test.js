import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fitGrid } from '../client/xhs-editor-model.js'
import { XHS_STYLE_PRESETS as CLIENT } from '../client/xhs-card-html.js'
import { XHS_STYLE_PRESETS as SERVER } from '../src/derive-shared.js'

const jsx = () => readFile(new URL('../client/derive.jsx', import.meta.url), 'utf8')

const IDS = ['claude', 'editorial', 'tech', 'emerald', 'bold', 'ink', 'cream', 'rose', 'matcha', 'theme']

function lum(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

test('配色共 10 套，客户端与服务端同序', () => {
  assert.deepEqual(CLIENT.map(p => p.id), IDS)
  assert.deepEqual(SERVER, IDS)
})

test('配色显示名为白话', () => {
  const names = Object.fromEntries(CLIENT.map(p => [p.id, p.label]))
  assert.deepEqual(names, {
    claude: '紫调', editorial: '暖砂', tech: '冷白蓝', emerald: '青绿', bold: '洋红',
    ink: '墨白', cream: '奶油黄', rose: '雾粉', matcha: '抹茶', theme: '跟排版一致',
  })
})

test('新配色对比度达标', () => {
  for (const id of ['ink', 'cream', 'rose', 'matcha']) {
    const p = CLIENT.find(x => x.id === id)
    assert.ok(ratio(p.accent, p.accentSoft) >= 4.5, `${id} accent/accentSoft`)
    assert.ok(ratio(p.accent, p.bg) >= 4.5, `${id} accent/bg`)
    assert.ok(ratio(p.ink2, p.bg) >= 7, `${id} ink2/bg`)
    assert.equal(Object.keys(p).length, 14, `${id} keys`)
  }
})

test('fitGrid 按宽度铺满，最多 3 列', () => {
  assert.deepEqual(fitGrid({ width: 1000, count: 8 }), { cols: 3, zoom: 0.29, totalWidth: 995 })
  assert.equal(fitGrid({ width: 1000, count: 1 }).cols, 1)
  assert.equal(fitGrid({ width: 1000, count: 2 }).cols, 2)
  assert.equal(fitGrid({ width: 1000, count: 0 }).cols, 1)
  assert.equal(fitGrid({ width: 200, count: 3 }).zoom, 0.14)
  assert.equal(fitGrid({ width: 5000, count: 1 }).zoom, 0.5)
})

test('默认网格，单页视图已删除', async () => {
  const s = await jsx()
  assert.ok(s.includes("const [stageMode, setStageMode] = React.useState('grid')"))
  assert.ok(!s.includes("'focus'"))
  assert.ok(!s.includes("setStageMode('row')"))
  assert.ok(!s.includes('编辑此页属性'))
  assert.ok(s.includes("from './xhs-editor-model.js'"))
})

test('卡片悬停操作为白话加线条图标', async () => {
  const s = await jsx()
  // 对比视图里也有一组同名容器，网格卡片的是最后一处
  const i = s.lastIndexOf('className="ws-cd-card-actions"')
  const actions = s.slice(i, i + 2500)
  assert.ok(actions.includes('重做这页'))
  assert.ok(actions.includes('放大第'))
  assert.ok(actions.includes('下载第'))
  assert.match(actions, /<svg/)
})
