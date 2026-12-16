// 素材按内容哈希寻址（newspic/assets/<sha256>）：读取与云同步都要核对内容和路径里的哈希，坏文件不显示、不上传，能从完好的一端修回来。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readNewspicAsset, storeNewspicAsset } from '../src/newspic-assets.js'
import { planThreeWayMerge } from '../src/cloud-merge.js'

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test('读取时内容和哈希对不上：报素材损坏，而不是把坏字节当图片返回', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-np-asset-rot-'))
  const saved = await storeNewspicAsset(root, TINY_PNG, { filename: 'a.png' })
  assert.equal((await readNewspicAsset(root, saved.hash)).size, TINY_PNG.length)

  const rotted = Buffer.from(TINY_PNG)
  rotted[rotted.length - 5] ^= 0xff
  writeFileSync(join(root, saved.relPath), rotted)
  await assert.rejects(readNewspicAsset(root, saved.hash), err => err.status === 409 && err.code === 'NEWSPIC_ASSET_CORRUPT')
})

const H = 'a'.repeat(64)
const P = `newspic/assets/${H}`
const meta = sha => ({ sha256: sha, size: 10 })
const plan = (localFiles, remoteFiles) => planThreeWayMerge({
  baseFiles: {}, localFiles, remoteFiles,
  readBaseJson: async () => null, readLocalJson: async () => null, readRemoteJson: async () => null,
})

test('云同步：本地素材已损坏（内容哈希≠路径哈希）不上传，远端完好则拉回修复', async () => {
  const onlyLocalBad = await plan({ [P]: meta('b'.repeat(64)) }, {})
  assert.ok(!onlyLocalBad.push.some(p => (p.path ?? p) === P))

  const repair = await plan({ [P]: meta('b'.repeat(64)) }, { [P]: meta(H) })
  assert.deepEqual(repair.pull.map(p => p.path), [P])
})

test('云同步：远端素材损坏而本地完好，用本地覆盖远端；远端坏的也不拉下来', async () => {
  const overwrite = await plan({ [P]: meta(H) }, { [P]: meta('c'.repeat(64)) })
  assert.ok(overwrite.push.some(p => (p.path ?? p) === P))

  const remoteOnlyBad = await plan({}, { [P]: meta('c'.repeat(64)) })
  assert.deepEqual(remoteOnlyBad.pull, [])
})
