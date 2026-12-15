import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  NEWSPIC_ASSET_LIMITS,
  assetPath,
  collectReferencedAssetHashes,
  createAssetRef,
  inspectAssetBuffer,
  readNewspicAsset,
  storeNewspicAsset,
} from '../src/newspic-assets.js'

// 最小合法 1x1 PNG
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

test('独立素材与安全引用', () => {
  assert.throws(() => assetPath('../outside'), /摘要/)
  assert.throws(() => assetPath('not-a-sha256'), /摘要/)
  const hash = 'a'.repeat(64)
  assert.equal(assetPath(hash), `newspic/assets/${hash}`)
})

test('按文件签名和尺寸核验实际类型，拒绝伪造后缀、超限体积和 blob URL', async () => {
  const root = tmp('ws-newspic-asset-check-')

  // 合法 PNG 正确识别格式和宽高
  const meta = inspectAssetBuffer(TINY_PNG, { filename: 'screenshot.png' })
  assert.equal(meta.mimeType, 'image/png')
  assert.equal(meta.width, 1)
  assert.equal(meta.height, 1)

  // 伪造 PNG 后缀的纯随机二进制被拒绝
  assert.throws(
    () => inspectAssetBuffer(Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]), { filename: 'fake.png', declaredMime: 'image/png' }),
    /不支持|损坏|图片/,
  )

  // 超过体积上限拒绝
  await assert.rejects(
    () => storeNewspicAsset(root, TINY_PNG, { filename: 'big.png', maxBytes: 10 }),
    /上限|过大/,
  )

  // blob URL 不允许保存为素材引用
  assert.throws(
    () => createAssetRef({ hash: 'a'.repeat(64), url: 'blob:https://example.com/123', roles: ['original'] }),
    /blob/i,
  )

  assert.ok(NEWSPIC_ASSET_LIMITS.maxBytes > 0)
  assert.ok(NEWSPIC_ASSET_LIMITS.maxDimension > 0)
})

test('同字节不同文件名共用原件，角色和说明属于引用，不拼入路径', async () => {
  const root = tmp('ws-newspic-asset-dedup-')

  const a = await storeNewspicAsset(root, TINY_PNG, { filename: '../../危险路径/截图A.png' })
  const b = await storeNewspicAsset(root, TINY_PNG, { filename: '另一张同名截图.png' })

  assert.equal(a.hash, b.hash)
  assert.equal(a.relPath, `newspic/assets/${a.hash}`)
  assert.ok(existsSync(join(root, a.relPath)))

  const refA = createAssetRef({ hash: a.hash, originalName: '截图A.png', roles: ['original'], note: '第3页操作图' })
  const refB = createAssetRef({ hash: b.hash, originalName: '参考图.png', roles: ['style'], note: '只取配色' })
  assert.notEqual(refA.id, refB.id)
  assert.equal(refA.hash, refB.hash)
  assert.deepEqual(refA.roles, ['original'])
  assert.deepEqual(refB.roles, ['style'])

  const loaded = await readNewspicAsset(root, a.hash)
  assert.equal(loaded.mimeType, 'image/png')
  assert.deepEqual(Buffer.from(loaded.buffer), TINY_PNG)
})

test('归档作品、旧版本、品牌和发布快照仍引用时不清理', () => {
  const h1 = '1'.repeat(64)
  const h2 = '2'.repeat(64)
  const h3 = '3'.repeat(64)
  const h4 = '4'.repeat(64)
  const used = collectReferencedAssetHashes({
    works: [
      { archivedAt: '2026-12-01T00:00:00Z', input: { refs: [{ hash: h1 }] } },
      { publications: [{ snapshot: { assetHashes: [h2] } }] },
    ],
    runs: [
      { payload: { cards: [{ assetIds: [h3] }] } },
    ],
    brands: [
      { logoHash: h4 },
    ],
  })
  assert.equal(used.has(h1), true)
  assert.equal(used.has(h2), true)
  assert.equal(used.has(h3), true)
  assert.equal(used.has(h4), true)
})
