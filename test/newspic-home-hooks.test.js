// 贴图首页按 activeTarget 提前 return 切到大纲/进度/画布；之后再声明 Hook 会让切换时整页白屏。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('NewspicHomeView 的 Hook 全部声明在提前 return 之前', () => {
  const src = readFileSync(new URL('../client/newspic-home.jsx', import.meta.url), 'utf8')
  const body = src.slice(src.indexOf('export function NewspicHomeView'))
  const firstReturn = body.search(/\n  if \(activeWorkId && activeWork/)
  assert.ok(firstReturn > 0)
  const after = body.slice(firstReturn)
  assert.deepEqual(after.match(/^ {2}(?:const .*= )?React\.use[A-Z]\w*\(/gm) ?? [], [])
})
