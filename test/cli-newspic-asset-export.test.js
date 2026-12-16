import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { runCli } from '../src/cli.js'
import { newspicAssetUrl, storeNewspicAsset } from '../src/newspic-assets.js'
import { Store } from '../src/store.js'
import { placeholderPng } from '../src/wechat.js'
import { exportXhsDeckToDir } from '../src/xhs-cli-export.js'

function makeIo(extra = {}) {
  let out = ''
  let err = ''
  return {
    stdout: { write(s) { out += String(s) } },
    stderr: { write(s) { err += String(s) } },
    env: {},
    fetchImpl: async () => { throw new Error('unexpected fetch') },
    ...extra,
    read() { return { out, err } },
  }
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'ws-cli-np-asset-'))
  const stored = await storeNewspicAsset(dir, placeholderPng(8, 8, [10, 20, 30]), { filename: 'a.png', declaredMime: 'image/png' })
  const url = newspicAssetUrl((stored.asset ?? stored).hash)
  const html = `<div class="cd-main"><h1>封面</h1><img src="${url}" alt="原图"></div>`
  return { dir, url, html }
}

test('exporter refuses a deck that uses work assets when no data dir is given', async () => {
  const { dir, html } = await setup()
  try {
    await assert.rejects(
      exportXhsDeckToDir({ payload: { title: 't', body: 'b', cards: [{ kind: 'cover', heading: '封面', lines: [], html }] }, outDir: join(dir, 'out'), renderPng: false }),
      /工作区路径/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI apply --out-dir and push inline work assets from the data dir', async () => {
  const { dir, url, html } = await setup()
  try {
    const store = new Store(dir)
    const article = createArticle({ markdown: '# 母稿\n\n第一段充足正文。\n\n第二段充足正文。\n' })
    await store.update(s => { s.articles.push(article); s.currentId = article.id })
    const deckPath = join(dir, 'deck.json')
    await writeFile(deckPath, JSON.stringify({
      title: '带作品素材的卡片',
      body: '正文'.repeat(40),
      tags: ['贴图', '公众号', '工作流'],
      deckStyle: 'editorial',
      cards: [
        { kind: 'cover', heading: '封面', lines: ['副标题'], html },
        { kind: 'list', heading: '要点', lines: ['一 | 甲', '二 | 乙'] },
        { kind: 'steps', heading: '步骤', lines: ['一 | 甲', '二 | 乙', '三 | 丙'] },
        { kind: 'quote', heading: '金句', lines: ['一句话。'] },
        { kind: 'end', heading: '尾页', lines: ['收藏'] },
      ],
    }), 'utf8')
    const outDir = join(dir, 'out')
    const applyIo = makeIo()
    assert.equal(await runCli(['derive', 'xhs', 'apply', article.id, deckPath, '--data-dir', dir, '--out-dir', outDir, '--no-png', '--json'], applyIo), 0, JSON.stringify(applyIo.read()))
    const exportedDeck = await readFile(join(outDir, 'deck.json'), 'utf8')
    assert.doesNotMatch(exportedDeck, /wechat-studio\/newspic\/assets/)
    assert.match(exportedDeck, /data:image\/png;base64,/)
    assert.ok(url)

    let seenRoot = null
    const fakeExport = async args => {
      seenRoot = args.root
      const p = join(args.outDir, 'card-01.png')
      await writeFile(p, placeholderPng(108, 144, [1, 2, 3]))
      return { outDir: args.outDir, pngFiles: Array(5).fill(p), gifFiles: [], mediaFiles: Array(5).fill(p), pngSkippedReason: null }
    }
    const pushIo = makeIo({ exportXhsDeckImpl: fakeExport })
    assert.equal(await runCli(['derive', 'xhs', 'push', article.id, '--data-dir', dir, '--dry-run', '--json'], pushIo), 0, JSON.stringify(pushIo.read()))
    assert.equal(seenRoot, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
