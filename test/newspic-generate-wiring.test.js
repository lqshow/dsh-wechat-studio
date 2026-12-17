// 「直接生成」秒进两幕生成中画面：首页、状态动作、作品库、开发环境的接线（源码级断言）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('首页直接生成走 generate 动作并渲染两幕生成中画面，旧进度页删除', () => {
  const src = read('client/newspic-home.jsx')
  assert.ok(!src.includes('ws-newspic-progress'))
  assert.ok(!src.includes('正在启动…'))
  assert.ok(src.includes('generateNewspicWorkAction('))
  assert.ok(src.includes('<NewspicGenerating'))
  assert.ok(src.includes('已取消，输入已放回'))
  assert.ok(src.includes('loadDraftIntoComposer('))
})

test('状态层导出 generateNewspicWorkAction，请求 newspic/generate，零 Key 走协作', () => {
  const src = read('client/state.js')
  const body = src.slice(src.indexOf('export async function generateNewspicWorkAction'))
  assert.ok(body.length < src.length, 'generateNewspicWorkAction 未导出')
  const fn = body.slice(0, body.indexOf('\n}\n'))
  assert.ok(fn.includes("'newspic/generate'"))
  assert.ok(fn.includes("dispatchNewspicCollab('newspic_plan', '策划并生成贴图', { workId, mode: 'direct' })"))
})

test('作品库卡片区分策划中', () => {
  const src = read('client/newspic-gallery.jsx')
  assert.ok(src.includes('策划中'))
  assert.ok(src.includes('正在策划整套页面…'))
  assert.ok(src.includes("jobPhase === 'planning'"))
})

test('开发环境可模拟策划延迟与失败', () => {
  const src = read('scripts/dev.mjs')
  assert.ok(src.includes('DEV_PLAN_DELAY'))
  assert.ok(src.includes('DEV_PLAN_FAIL'))
})

test('旧进度页样式已删除', () => {
  assert.ok(!/\.ws-newspic-progress[\s{-]/.test(read('client/styles.css')))
})

test('策划失败卡的三个出路共用进行中守卫，并把 busy 传给生成中画面', () => {
  const src = read('client/newspic-home.jsx')
  for (const name of ['onReplan', 'onOutlineFirst', 'onEditInput']) {
    assert.ok(src.includes(`${name}={guardPlanfail(`), name)
  }
  const guard = src.slice(src.indexOf('const guardPlanfail'), src.indexOf('const guardPlanfail') + 400)
  assert.ok(/if \(planfailBusyRef\.current\) return/.test(guard))
  assert.ok(src.includes('busy={planfailBusy}'))
})

test('取消只认服务端真取消，且防双击', () => {
  const src = read('client/newspic-home.jsx')
  const body = src.slice(src.indexOf('onCancel={'), src.indexOf('onRetry={'))
  assert.ok(/if \(cancelBusyRef\.current\) return/.test(body))
  assert.ok(/if \(!res\?\.cancelled\) return/.test(body))
  assert.ok(body.indexOf('if (!res?.cancelled) return') < body.indexOf("setLocal('cancelled')"))
})

test('接住的生成中画面遇到策划阶段结局按 heldPlanExit 放行', () => {
  const src = read('client/newspic-home.jsx')
  assert.ok(src.includes('heldPlanExit(activeWork)'))
})

test('生成中画面的版本内容按值记忆，轮询换新对象不重算画板', () => {
  const src = read('client/newspic-generating.jsx')
  assert.ok(!src.includes('parseRunPayload(run), [run])'))
  assert.ok(src.includes('parseRunPayload(run), [payloadKey])'))
})

test('开发环境可拖慢单页出图并按序让某页失败', () => {
  const src = read('scripts/dev.mjs')
  assert.ok(src.includes('DEV_CARD_DELAY'))
  assert.ok(src.includes('DEV_CARD_FAIL'))
  assert.ok(src.includes("task === 'derive-xhs-card'"))
})
