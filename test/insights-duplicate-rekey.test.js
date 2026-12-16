// 同日同名的两篇（如长文 + 贴图）在导出里没有稳定 ID：再次导入行序变了，手工绑定不能串到另一篇上
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCli } from '../src/cli.js'
import { INSIGHTS_EMPTY } from '../src/insights.js'
import { JsonStore, Store } from '../src/store.js'

const DAY = '2026-11-18'
const TITLE = '同名主题'

function exportHtml(readsInOrder) {
  const cell = v => `<td>${v}</td>`
  const head = ['日期', '渠道', '阅读人数', '', '日期', '分享人数', '跳转阅读原文人数', '微信收藏人数', '发表篇数', '', '发表日期', '内容标题', '传播渠道', '阅读人数', '阅读人数占比']
  const rows = readsInOrder.map((reads, i) => {
    const daily = i === 0 ? [DAY, '全部', 5000, '', DAY, 10, 1, 2, 2] : ['', '', '', '', '', '', '', '', '']
    return `<tr>${[...daily, '', DAY, TITLE, '全部', reads, 0.5].map(cell).join('')}</tr>`
  })
  return `<html><body><table><tr><td>数据趋势概况（2026.11.10-2026.11.18）</td></tr><tr>${head.map(cell).join('')}</tr>${rows.join('')}</table></body></html>`
}

async function setup(firstReads) {
  const dir = mkdtempSync(join(tmpdir(), 'ws-ins-dup-'))
  const store = new Store(dir)
  await store.update(state => {
    for (const id of ['art_a', 'art_b']) state.articles.push({ id, title: TITLE, blocks: [], createdAt: `${DAY}T00:00:00.000Z`, updatedAt: `${DAY}T00:00:00.000Z` })
  })
  const importFile = async (name, reads) => {
    const file = join(dir, name)
    writeFileSync(file, exportHtml(reads))
    let out = ''
    const io = { stdout: { write(s) { out += s } }, stderr: { write() {} }, env: {} }
    assert.equal(await runCli(['insights', 'import', file, '--data-dir', dir, '--json'], io), 0)
    return JSON.parse(out).summary.articles.filter(r => r.title === TITLE)
  }
  const first = await importFile('t1.xls', firstReads)
  // 用户手工绑定：阅读少的那行是 art_a，多的是 art_b
  const insights = new JsonStore(dir, { file: 'insights.json', empty: INSIGHTS_EMPTY })
  const [low, high] = [...first].sort((x, y) => x.reads - y.reads)
  await insights.update(state => { state.matches[low.key] = 'art_a'; state.matches[high.key] = 'art_b'; state.hooks[high.key] = 'H2' })
  return { importFile }
}

const byReads = (rows, reads) => rows.find(r => r.reads === reads)

test('再次导入行序对调、阅读数都在涨：绑定和钩子跟着原来那篇走', async () => {
  const { importFile } = await setup([1200, 3500])
  const rows = await importFile('t2.xls', [3600, 1300])
  assert.equal(byReads(rows, 1300).articleId, 'art_a')
  assert.equal(byReads(rows, 3600).articleId, 'art_b')
  assert.equal(byReads(rows, 3600).hook, 'H2')
})

test('同一个文件原样再导一次：绑定保持不变', async () => {
  const { importFile } = await setup([1200, 3500])
  const rows = await importFile('t2.xls', [1200, 3500])
  assert.equal(byReads(rows, 1200).articleId, 'art_a')
  assert.equal(byReads(rows, 3500).articleId, 'art_b')
})

test('对不上唯一一种对应时：宁可让绑定失效，也不挂到另一篇上', async () => {
  const { importFile } = await setup([1200, 1250])
  // 1400/1260 两种对应都说得通（都不减少），且行序对调
  const rows = await importFile('t2.xls', [1400, 1260])
  for (const row of rows) {
    assert.equal(row.articleId, null, `第 ${row.reads} 行不该沿用任何旧绑定`)
    assert.equal(row.hook ?? null, null)
  }
})
