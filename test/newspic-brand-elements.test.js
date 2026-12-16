// 品牌固定元素：保存时拦住非法摘要/范围；同步来或旧数据里的坏元素渲染时跳过，不能让整套页面都渲染失败
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrandStore } from '../src/newspic-brand.js'
import { createDefaultPageRenderer } from '../src/newspic-jobs.js'

const HASH = 'a'.repeat(64)
const mockCtx = () => ({ get: name => (name === 'connection' ? { requestRejection: () => null } : null) })

test('保存品牌：固定元素与头像/Logo/二维码摘要非法时 400，合法时照常保存', async () => {
  const store = new BrandStore(mkdtempSync(join(tmpdir(), 'ws-brand-el-')))
  const bad = [
    { elements: [{ id: 'qr', kind: 'qrcode', hash: 'not-a-hash', scope: 'last' }] },
    { elements: [{ id: 'qr', kind: 'qrcode', scope: 'last' }] },
    { elements: [{ id: 'qr', kind: 'qrcode', hash: HASH, scope: 'middle' }] },
    { elements: [{ id: 'qr', kind: 'qrcode', hash: HASH, scope: [1, 2] }] },
    { elements: ['qr'] },
    { elements: 'qr' },
    { qrHash: '../../etc/passwd' },
    { logoHash: 'abc' },
  ]
  for (const extra of bad) {
    await assert.rejects(() => store.saveProfile({ name: '品牌', ...extra }), { status: 400 }, JSON.stringify(extra))
  }
  const ok = await store.saveProfile({
    name: '品牌',
    qrHash: HASH,
    logoHash: null,
    elements: [
      { id: 'qr', kind: 'qrcode', hash: HASH, scope: 'last' },
      { id: 'logo', kind: 'logo', hash: 'b'.repeat(64), scope: ['p1', 'p2'] },
    ],
  })
  assert.equal(ok.elements.length, 2)
})

test('渲染：品牌快照里有坏摘要的固定元素时跳过它，其余元素照常注入，页面不失败', async () => {
  const renderPage = createDefaultPageRenderer({
    ctx: mockCtx(),
    callModelFn: async () => '<xhs-card page="1" kind="cover"><div><h1>封面</h1></div></xhs-card>',
  })
  const outline = {
    title: 't',
    pages: [{ id: 'p1', kind: 'cover', heading: '封面', body: 'a', assetIds: [] }],
    brandSnapshot: {
      elements: [
        { id: 'broken', kind: 'qrcode', hash: 'not-a-hash', scope: 'all' },
        { id: 'logo', kind: 'logo', hash: HASH, scope: 'all' },
      ],
    },
  }
  const work = { id: 'nw_t', title: '', input: { prompt: 'x', refs: [] } }
  const card = await renderPage({ work, outline, page: outline.pages[0], index: 0, total: 1 })
  assert.match(card.html, /data-asset-id="logo"/)
  assert.doesNotMatch(card.html, /broken/)
})
