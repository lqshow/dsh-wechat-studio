import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureArticleNewspicDetached, migrateArticleLegacyXhs } from '../src/newspic-migrate.js'
import { NewspicStore } from '../src/newspic-store.js'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)
const run = (id, html) => ({
  id,
  styleId: 'ink',
  createdAt: '2026-12-01T00:00:00.000Z',
  payload: { title: 't', body: 'b', tags: [], cards: [{ id: 'c1', kind: 'cover', heading: 'h', lines: ['x'], html }] },
})

async function setup({ withFile = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'np-del-'))
  const ns = new NewspicStore(root)
  const prepId = '11111111-1111-4111-8111-111111111111'
  if (withFile) {
    mkdirSync(join(root, 'prep-assets'), { recursive: true })
    writeFileSync(join(root, 'prep-assets', `${prepId}.png`), TINY_PNG)
  }
  const article = { id: 'a1', title: 't', createdAt: '2026-12-01T00:00:00.000Z', blocks: [], xhsRuns: [run('xr_1', '<div>h</div>')] }
  const { work } = await migrateArticleLegacyXhs({ root, newspicStore: ns, article })
  // 迁移之后，旧文章路由镜像进来的新版本仍引用文章本地素材
  const localHtml = `<div><img src="/wechat-studio/prep/assets?id=${prepId}&ext=png"></div>`
  await ns.saveRun(work.id, { allowUnchecked: true, run: run('xr_2', localHtml), setActive: false })
  article.xhsRuns.push(run('xr_2', localHtml))
  return { root, ns, article, work }
}

test('deleting the article detaches media mirrored after migration instead of blocking forever', async () => {
  const { root, ns, article, work } = await setup()
  await ensureArticleNewspicDetached({ root, newspicStore: ns, article })
  const mirrored = await ns.getRun(work.id, 'xr_2')
  const html = mirrored.payload.cards[0].html
  assert.doesNotMatch(html, /prep\/assets/)
  assert.match(html, /\/wechat-studio\/newspic\/assets\?hash=[a-f0-9]{64}/)
  const after = await ns.get(work.id)
  assert.equal(after.activeRunId, work.activeRunId, 'detaching does not switch the active version')
  // 第二次删文检查直接放行
  await ensureArticleNewspicDetached({ root, newspicStore: ns, article })
})

test('a mirrored image whose file is gone still blocks deletion with a clear error', async () => {
  const { root, ns, article } = await setup({ withFile: false })
  await assert.rejects(
    ensureArticleNewspicDetached({ root, newspicStore: ns, article }),
    err => err.status === 409 && /素材/.test(err.message),
  )
})
