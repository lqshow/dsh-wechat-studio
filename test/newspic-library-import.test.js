import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { loadNewspicAsset } from '../src/newspic-service.js'
import { setupLibrary } from './library-routes.test.js'

const png = PNG.sync.write({ width: 4, height: 3, data: Buffer.alloc(4 * 3 * 4, 120) })

async function withAsset() {
  const ctx = await setupLibrary()
  const { body } = await ctx.request('library/upload?origin=upload', png)
  return { ...ctx, assetId: body.items.find(i => i.kind === 'asset').ref.assetId }
}

test('图库图复制进贴图素材池，按哈希去重', async () => {
  const { request, assetId } = await withAsset()
  const a = await request('newspic/assets/from-library', { assetId })
  assert.equal(a.status, 200)
  assert.match(a.body.asset.hash, /^[a-f0-9]{64}$/)
  assert.equal(a.body.asset.url, `/wechat-studio/newspic/assets?hash=${a.body.asset.hash}`)
  const b = await request('newspic/assets/from-library', { assetId })
  assert.equal(b.body.asset.hash, a.body.asset.hash)
})

test('未知图库 id 返回 404', async () => {
  const { request } = await withAsset()
  const r = await request('newspic/assets/from-library', { assetId: 'a'.repeat(32) })
  assert.equal(r.status, 404)
})

test('图库删除原图后，素材池里的副本仍可读取', async () => {
  const { request, assetId, store } = await withAsset()
  const { body } = await request('newspic/assets/from-library', { assetId })
  const del = await request('library/delete', { assetId })
  assert.equal(del.status, 200)
  const got = await loadNewspicAsset({ root: store.root, hash: body.asset.hash })
  assert.ok(got.buffer.equals(png))
})
