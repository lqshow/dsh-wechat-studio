import test from 'node:test'
import assert from 'node:assert/strict'
import { XHS_STYLE_PRESETS as CLIENT } from '../client/xhs-card-html.js'
import { XHS_STYLE_PRESETS as SERVER } from '../src/derive-shared.js'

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
