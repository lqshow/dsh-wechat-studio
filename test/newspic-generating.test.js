// 贴图生成中画面：两幕（策划 → 绘制）在画布上原地进行，各状态的文案与无障碍标注。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

let renderPromise
function loadGenerating() {
  renderPromise ??= (async () => {
    const built = await build({
      stdin: {
        contents: `
          import React from 'react'
          import { renderToStaticMarkup } from 'react-dom/server'
          import { NewspicGenerating } from './client/newspic-generating.jsx'
          export const render = props => renderToStaticMarkup(React.createElement(NewspicGenerating, props))
        `,
        resolveDir: process.cwd(),
        loader: 'jsx',
      },
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'node',
      jsx: 'transform',
      jsxFactory: 'React.createElement',
      jsxFragment: 'React.Fragment',
      loader: { '.css': 'text' },
    })
    const file = join(mkdtempSync(join(tmpdir(), 'ws-np-gen-')), 'gen.cjs')
    writeFileSync(file, built.outputFiles[0].text)
    return (await import(pathToFileURL(file).href)).default.render
  })()
  return renderPromise
}

const T0 = Date.parse('2026-12-16T08:00:00Z')
const KINDS = ['cover', 'list', 'steps', 'data', 'quote', 'end']
const pages = KINDS.map((kind, i) => ({ id: `p${i + 1}`, kind, heading: `第 ${i + 1} 页标题` }))
const cards = pages.map(p => ({ id: p.id, kind: p.kind, heading: p.heading, html: `<h1>${p.heading}</h1>` }))

function drawWork({ ready = [], failed = [], status = 'running', finishedAt } = {}) {
  const jobPages = Object.fromEntries(pages.map(p => [p.id, {
    state: ready.includes(p.id) ? 'ready' : failed.includes(p.id) ? 'failed' : 'pending',
    ...(failed.includes(p.id) ? { error: '模型超时' } : {}),
  }]))
  return {
    id: 'w1', title: '番茄工作法三个要点', status: status === 'running' ? 'generating' : 'error',
    input: { prompt: '用番茄工作法讲三点', pageCount: 'auto' },
    outline: { pages }, activeRunId: 'r1',
    jobs: { active: { status, phase: 'render', runId: 'r1', startedAt: T0, finishedAt, pages: jobPages } },
  }
}
const runs = [{ id: 'r1', payload: { cards } }]
const props = over => ({
  runs: [], onBack() {}, onCancel() {}, onRetry() {}, onOpenCanvas() {}, onReplan() {}, onOutlineFirst() {}, onEditInput() {},
  ...over,
})

test('第一幕：空页、引用卡、离开提示与未命名标题', async () => {
  const render = await loadGenerating()
  const work = {
    id: 'w1', title: '', status: 'generating',
    input: { prompt: '用番茄工作法讲三点', pageCount: 'auto' },
    jobs: { active: { status: 'running', phase: 'planning', startedAt: T0 } },
  }
  const html = render(props({ work }))
  for (const s of ['第一幕 · 策划', '第二幕 · 绘制', '正在通读素材，安排每一页', '「用番茄工作法讲三点」', '可以离开这个页面，回来会接着显示进度', '未命名 · 策划中']) {
    assert.ok(html.includes(s), s)
  }
  assert.equal(html.split('ws-ng-sheet').length - 1, 4)
})

test('第二幕：真实页数进度、排队与显影中', async () => {
  const render = await loadGenerating()
  const html = render(props({ work: drawWork({ ready: ['p1', 'p2', 'p3'] }) }))
  for (const s of ['出图 3/6', '3 / 6', '排队', '显影中…']) assert.ok(html.includes(s), s)
})

test('有页没画成：失败页与补画、去画布', async () => {
  const render = await loadGenerating()
  const html = render(props({ work: drawWork({ ready: ['p1', 'p2', 'p3', 'p5', 'p6'], failed: ['p4'], status: 'partial', finishedAt: T0 + 88000 }) }))
  for (const s of ['这一页没画成', '补画 1 页', '去画布']) assert.ok(html.includes(s), s)
})

test('策划失败：报错、安心文案与三个出路', async () => {
  const render = await loadGenerating()
  const work = {
    id: 'w1', title: '', status: 'draft',
    input: { prompt: '用番茄工作法讲三点', pageCount: 'auto' },
    jobs: { active: { status: 'failed', phase: 'planning', startedAt: T0, finishedAt: T0 + 41000, error: '策划模型没有返回有效大纲' } },
  }
  const html = render(props({ work }))
  for (const s of ['策划没有完成', '输入都还在，不会丢。', '重新策划', '先看大纲再生成', '回去改输入']) assert.ok(html.includes(s), s)
})

test('出图中取消：画好的留着，可继续画剩下的', async () => {
  const render = await loadGenerating()
  const html = render(props({ work: drawWork({ ready: ['p1', 'p2', 'p3'], status: 'cancelled', finishedAt: T0 + 47000 }), local: 'cancelled' }))
  for (const s of ['已取消 · 画好 3 页', '继续画剩下 3 页']) assert.ok(html.includes(s), s)
})

test('完成：顶部轻提示用时，胶囊进度可读，每页有无障碍标注', async () => {
  const render = await loadGenerating()
  const html = render(props({
    work: drawWork({ ready: pages.map(p => p.id), status: 'completed', finishedAt: T0 + 84000 }),
    runs, local: 'done',
  }))
  assert.ok(html.includes('6 页已完成 · 用时 1:24'))
  assert.ok(html.includes('aria-live="polite"'))
  assert.ok(html.includes('aria-label="第 1 页 · 封面 · 已完成"'))
})

test('策划失败卡在处理中：三个出路全部禁用，防止并发策划', async () => {
  const render = await loadGenerating()
  const work = {
    id: 'w1', title: '', status: 'draft',
    input: { prompt: '用番茄工作法讲三点', pageCount: 'auto' },
    jobs: { active: { status: 'failed', phase: 'planning', startedAt: T0, finishedAt: T0 + 41000, error: 'X' } },
  }
  const btns = html => ['重新策划', '先看大纲再生成', '回去改输入'].map(label => {
    const m = html.match(new RegExp(`<button[^>]*>${label}</button>`))
    assert.ok(m, label)
    return /\sdisabled=""/.test(m[0])
  })
  assert.deepEqual(btns(render(props({ work, busy: true }))), [true, true, true])
  assert.deepEqual(btns(render(props({ work }))), [false, false, false])
})
