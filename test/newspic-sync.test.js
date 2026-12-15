import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportWorkspaceBackup, isHostLocal, restoreWorkspaceBackup } from '../src/backup.js'
import { createDiskVfs } from '../src/backup-disk.js'
import { planThreeWayMerge } from '../src/cloud-merge.js'
import { storeNewspicAsset } from '../src/newspic-assets.js'
import { NewspicStore } from '../src/newspic-store.js'
import {
  isNewspicAssetFile,
  isNewspicCachePath,
  isWorkFile,
} from '../src/newspic-sync.js'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

test('备份同步先覆盖新增数据：路径分类与零 node: 依赖', () => {
  assert.equal(isWorkFile('newspic/works/w1/work.json'), true)
  assert.equal(isWorkFile('newspic/works/w1/work.json.lock'), false)
  assert.equal(isNewspicAssetFile(`newspic/assets/${'a'.repeat(64)}`), true)
  assert.equal(isNewspicAssetFile('newspic/assets/../evil'), false)
  assert.equal(isNewspicCachePath('.newspic-cache/thumb.png'), true)
  assert.equal(isHostLocal('.newspic-cache/thumb.png'), true)

  const src = readFileSync(new URL('../src/newspic-sync.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
})

test('备份往返保留作品、版本和独立素材，排除预览缓存与锁文件', async () => {
  const srcRoot = tmp('ws-newspic-bak-src-')
  const dstRoot = tmp('ws-newspic-bak-dst-')
  const store = new NewspicStore(srcRoot)
  const asset = await storeNewspicAsset(srcRoot, TINY_PNG, { filename: 'orig.png' })
  const work = await store.create({ title: '可恢复作品', input: { prompt: '测试', refs: [{ id: 'r1', hash: asset.hash }] } })
  await store.saveRun(work.id, {
    expectedRev: work.rev,
    run: { id: 'run_1', payload: { title: '可恢复作品', cards: [{ id: 'p1', heading: '第1页' }] } },
  })
  // 写入预览缓存，不应进入备份包
  mkdirSync(join(srcRoot, '.newspic-cache'), { recursive: true })
  writeFileSync(join(srcRoot, '.newspic-cache', 'preview.png'), TINY_PNG)

  const exported = await exportWorkspaceBackup({
    vfs: createDiskVfs(srcRoot),
    includeSecrets: false,
    version: '0.4.17',
    host: 'dsh',
  })

  await restoreWorkspaceBackup(exported.bytes, {
    vfs: createDiskVfs(dstRoot),
    allowSecrets: false,
  })

  const restoredStore = new NewspicStore(dstRoot)
  const detail = await restoredStore.get(work.id, { includeRuns: true })
  assert.equal(detail.title, '可恢复作品')
  assert.equal(detail.runs.length, 1)
  assert.equal(readFileSync(join(dstRoot, 'newspic', 'assets', asset.hash)).equals(TINY_PNG), true)
  assert.equal((await createDiskVfs(dstRoot).listFiles('/workspace')).some(p => p.includes('.newspic-cache')), false)
})

test('云端 3-way 合并：独立作品双向冲突分配新 workId 并清除副本远端推送回执', async () => {
  const workPath = 'newspic/works/nw_1/work.json'
  const baseWork = { schemaVersion: 1, id: 'nw_1', rev: 1, title: '原作品', deliveries: { k1: { mediaId: 'm1' } } }
  const localWork = {
    schemaVersion: 1,
    id: 'nw_1',
    rev: 2,
    title: '本地改了标题',
    activeRunId: 'r1',
    runSummaries: [{ id: 'r1' }],
    deliveries: { '["nw_1","r1","wx1"]': { mediaId: 'm1', appId: 'wx1' } },
    schedules: { s1: { scheduledFor: '2026-12-20T09:00:00.000Z' } },
    publications: [{ id: 'pub1' }],
    jobs: { active: { id: 'j1' } },
  }
  const remoteWork = { ...baseWork, rev: 2, title: '远端改了标题' }

  const plan = await planThreeWayMerge({
    baseFiles: { [workPath]: { sha256: '1'.repeat(64), size: 100 } },
    localFiles: { [workPath]: { sha256: '2'.repeat(64), size: 120 } },
    remoteFiles: { [workPath]: { sha256: '3'.repeat(64), size: 130 } },
    readBaseJson: async () => baseWork,
    readLocalJson: async () => localWork,
    readRemoteJson: async () => remoteWork,
    deviceShortId: 'mac1',
    deviceName: 'Mac',
    newId: () => 'nw_conflict_copy',
  })

  // 远端保留原 workId，本机另存为新的 newspic-work 冲突副本且清空推送/排期/发布回执
  assert.equal(plan.pull.some(item => item.path === workPath), true)
  const conflict = plan.pendingConflicts.find(c => c.kind === 'newspic-work')
  assert.ok(conflict)
  assert.notEqual(conflict.conflictWork.id, 'nw_1')
  assert.deepEqual(conflict.conflictWork.deliveries, {})
  assert.deepEqual(conflict.conflictWork.schedules, {})
  assert.deepEqual(conflict.conflictWork.publications, [])
  assert.equal(conflict.conflictWork.jobs, undefined)
})
