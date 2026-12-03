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

async function topbar() {
  const s = await jsx()
  const i = s.indexOf('className="ws-cd-topbar')
  return s.slice(i, s.indexOf('ws-cd-canvas', i))
}

test('工具栏一行：版本、配色、换个风格、建议、笔记文案、导出', async () => {
  const bar = await topbar()
  for (const t of ['第 {activeRunOrder} 套', '换个风格', '条建议', '笔记文案', '导出', '有未保存的修改', '保存修改', '下载全部图片（.zip）', '复制笔记文案', '正在设计…']) {
    assert.ok(bar.includes(t), t)
  }
  for (const t of ['单行 (', '单页 (', '对比 (', '+ 再生成一套', '展开属性面板', '复制文案', '⚠']) {
    assert.ok(!bar.includes(t), t)
  }
  assert.ok(bar.includes('ref={promptTriggerRef}'))
})

test('版本菜单收纳对比、重排、再做一套、删除', async () => {
  const s = await jsx()
  const i = s.indexOf('className={`ws-cd-history-popover')
  const menu = s.slice(i, i + 9000)
  for (const t of ['上下并排对比', '按默认模板重排这一套', '再做一套', '删除这一套', '加入对比', '改过', '原文已改', 'rebuildAllCardsHtml', "onDelete('xhs', { dirty, record })", 'disabled={busy || archived}']) {
    assert.ok(menu.includes(t), t)
  }
  assert.ok(!menu.includes('🗑') && !menu.includes('✨') && !menu.includes('母稿已改') && !menu.includes('已手改'))
  assert.ok(!s.includes('按兜底模板重排'))
})

test('对比视图可退出', async () => {
  const s = await jsx()
  assert.ok(s.includes('退出对比'))
})

test('配色弹层：10 个色块加整套细调', async () => {
  const s = await jsx()
  assert.ok(!s.includes('aria-label="全局配色主题"'))
  const i = s.indexOf('ws-xe-palette')
  const pop = s.slice(i, i + 12000)
  for (const t of ['role="radiogroup"', 'XHS_STYLE_PRESETS.map', 'switchStylePreset', '整套细调', '强调色', '底色', '文字大小', '疏密', '圆角', '字体', '背景装饰', '装饰范围']) {
    assert.ok(pop.includes(t), t)
  }
  assert.ok(!s.includes("inspectorTab === 'tweaks'"))
  assert.ok(!s.includes('Live Knobs'))
})

test('右下角缩放条：网格/单行、缩放、适配、抓手状态；工具坞已删除', async () => {
  const s = await jsx()
  assert.ok(!s.includes('ws-cd-dock'))
  const i = s.indexOf('className="ws-cd-zoom-pill')
  const pill = s.slice(i, i + 4000)
  for (const t of ["switchStageMode('grid')", "switchStageMode('row')", '网格', '单行', '适配', '抓手', "setCanvasTool('select')", '按住空格拖动画布']) {
    assert.ok(pill.includes(t), t)
  }
})
