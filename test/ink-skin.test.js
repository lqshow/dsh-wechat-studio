// 素墨专用组件只在素墨下出现，其他风格的首页结构保持原样。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { UI_SKINS } from '../src/ui-skin-shared.js'

let loaded
function load() {
  loaded ??= (async () => {
    const built = await build({
      stdin: {
        contents: `
          import React from 'react'
          import { renderToStaticMarkup } from 'react-dom/server'
          import { ReadinessSeals } from './client/editorial-chrome.jsx'
          import { InkDay } from './client/today.jsx'
          import { resolveHeroPlan } from './client/draft-home-model.js'
          export function seals(skin, size) {
            globalThis.__inkTestState = { uiSkin: skin }
            const plan = resolveHeroPlan({ readiness: { done: 1 } })
            return renderToStaticMarkup(React.createElement(ReadinessSeals, { plan, size, onSelect() {} }))
          }
          export const day = now => renderToStaticMarkup(React.createElement(InkDay, { now }))
        `,
        resolveDir: process.cwd(),
        loader: 'jsx',
      },
      bundle: true, write: false, format: 'cjs', platform: 'node',
      jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment',
      loader: { '.css': 'text', '.svg': 'dataurl', '.webp': 'dataurl' },
      // 服务端渲染读不了真实的状态仓库，换成只读当前风格的替身
      plugins: [{
        name: 'state-stub',
        setup(b) {
          b.onResolve({ filter: /^\.\/state\.js$/ }, () => ({ path: 'state-stub', namespace: 'stub' }))
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `const noop = () => {}
              export const useStudio = select => select(globalThis.__inkTestState ?? {})
              export const getState = () => globalThis.__inkTestState ?? {}
              export { noop as setState, noop as act, noop as loadInsights, noop as loadPrep, noop as openPrepBag }`,
            loader: 'js',
          }))
        },
      }],
    })
    const file = join(mkdtempSync(join(tmpdir(), 'ws-ink-')), 'ink.cjs')
    writeFileSync(file, built.outputFiles[0].text)
    return (await import(pathToFileURL(file).href)).default
  })()
  return loaded
}

test('首页工序：素墨画分段进度条，其他风格仍是印章', async () => {
  const { seals } = await load()
  for (const skin of UI_SKINS) {
    const html = seals(skin, 'md')
    if (skin === 'ink') {
      assert.match(html, /class="ws-ink-track"/)
      assert.equal([...html.matchAll(/class="ws-ink-seg" data-status="(\w+)"/g)].map(m => m[1]).join(), 'done,next,pending,pending')
      assert.doesNotMatch(html, /ws-ed-seal/)
    } else {
      assert.match(html, /class="ws-ed-seals ws-ed-seals--md"/, skin)
      assert.doesNotMatch(html, /ws-ink-/, skin)
    }
  }
  // 稿面侧栏的小号印章在素墨下也不变
  assert.match(seals('ink', 'sm'), /ws-ed-seals--sm/)
})

test('日期大字按本地日期写月份和星期', async () => {
  const { day } = await load()
  const html = day(new Date(2026, 11, 17, 9).getTime())
  assert.match(html, /aria-hidden="true"/)
  assert.match(html, /<b>17<\/b><span>12 月 · 星期四<\/span>/)
})
