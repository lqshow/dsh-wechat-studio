import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  exportWorkspaceBackup,
  inspectWorkspaceBackup,
  isHostLocal,
  keepLocalSecrets,
  restoreWorkspaceBackup,
  stripSecrets,
} from '../src/backup.js'
import { createDiskVfs } from '../src/backup-disk.js'
import { createMemoryBackend } from '../src/cloud-backend.js'
import { isCloudSyncExcluded, listSyncableRelPaths, runCloudSync } from '../src/cloud-sync.js'
import {
  DEFAULT_VIDEO_TTS,
  publicSettings,
  readSettings,
  resolveVideoTtsConfig,
  updateSettings,
} from '../src/settings.js'
import {
  VIDEO_ASSET_MAX_BYTES,
  VIDEO_WORK_SCHEMA_VERSION,
  assertValidVideoWorkId,
  createQaWaiver,
  createVideoFact,
  createVideoLine,
  createVideoScene,
  createVideoWork,
  validateVideoWork,
} from '../src/video-work-model.js'
import { VideoWorkStore } from '../src/video-work-store.js'
import { readZipEntries } from '../src/zip-reader.js'

async function makeTempRoot(prefix = 'ws-video-work-') {
  return mkdtemp(join(tmpdir(), prefix))
}

test('zero node:* imports in browser-shared modules (video-work-model, backup, cloud-sync)', async () => {
  for (const rel of ['../src/video-work-model.js', '../src/backup.js', '../src/cloud-sync.js']) {
    const code = await readFile(new URL(rel, import.meta.url), 'utf8')
    assert.equal(/['"]node:/.test(code), false, `${rel} must not import node: modules`)
  }
})

test('canonical VideoWork / VideoFact / VideoScene / VideoLine / QaWaiver defaults & validation', () => {
  assert.equal(VIDEO_WORK_SCHEMA_VERSION, 1)
  assert.throws(() => assertValidVideoWorkId('../evil'), err => err.status === 400)
  assert.throws(() => assertValidVideoWorkId('nw_1234567890'), err => err.status === 400)
  assert.throws(() => assertValidVideoWorkId('vid_short'), err => err.status === 400)
  assert.throws(() => assertValidVideoWorkId('vid_UPPERCASE12'), err => err.status === 400)
  assert.equal(assertValidVideoWorkId('vid_abc12345'), 'vid_abc12345')

  const work = createVideoWork({
    title: '实测 AI 编程工具',
    sourceRef: { kind: 'article', id: 'art_1' },
    brief: { angle: '反常识实测', targetDurationSec: 60 },
  })
  assert.equal(work.schemaVersion, 1)
  assert.match(work.workId, /^vid_[a-z0-9]{8,32}$/)
  assert.equal(work.rev, 1)
  assert.equal(work.aspectRatio, '3:4')
  assert.equal(work.stylePackId, 'storm-retro')
  assert.deepEqual(work.facts, [])
  assert.deepEqual(work.audioClips, [])
  assert.deepEqual(work.assetManifest, { original: [], pinnedGenerated: [] })
  assert.deepEqual(work.qaWaivers, [])
  assert.deepEqual(work.scenes, [])
  assert.ok(work.createdAt)
  assert.ok(work.updatedAt)
  assert.equal(validateVideoWork(work), work)

  const fact = createVideoFact({ id: 'fact_01', claim: '10 次里 7 次成功' })
  assert.deepEqual(fact, {
    id: 'fact_01',
    claim: '10 次里 7 次成功',
    scopeCondition: '',
    sourceBlockId: null,
    sourceBlockHash: null,
    sourceQuote: '',
    assetIds: [],
    locked: false,
  })

  const line = createVideoLine({ id: 'l1', text: '我实测了十次' })
  assert.deepEqual(line, {
    id: 'l1',
    text: '我实测了十次',
    ttsText: null,
    highlight: null,
    pauseBeforeSec: 0,
    audioHash: null,
    audioPath: null,
    durationSec: 0,
    startLocalSec: 0,
    endLocalSec: 0,
  })

  const scene = createVideoScene({ id: 's01', templateId: 'hook-hero', role: 'hook' })
  assert.deepEqual(scene, {
    id: 's01',
    templateId: 'hook-hero',
    templateVersion: '1.0',
    role: 'hook',
    factIds: [],
    headline: '',
    props: {},
    lines: [],
    tailPadSec: 0.35,
    visualDurationSec: null,
    localDuration: 0,
    localCuePoints: [],
    computedStartSec: 0,
    computedEndSec: 0,
    locks: { script: false, audio: false, visual: false, assets: false, timing: false },
  })

  const waiver = createQaWaiver({
    id: 'w_01',
    ruleId: 'sponsored-taboo',
    matchedText: '最强',
    reason: '甲方书面许可',
    createdAt: '2026-12-23T00:00:00.000Z',
    targetHash: 'deadbeef',
  })
  assert.deepEqual(waiver, {
    id: 'w_01',
    ruleId: 'sponsored-taboo',
    sceneId: null,
    matchedText: '最强',
    reason: '甲方书面许可',
    createdAt: '2026-12-23T00:00:00.000Z',
    targetHash: 'deadbeef',
  })
})

test('VideoWorkStore CRUD: create, list, get, optimistic rev conflict (409), update, addWaiver, cache/exports dirs, delete', async () => {
  const root = await makeTempRoot()
  try {
    const store = new VideoWorkStore(root)
    const created = await store.create({
      title: '首条实测视频',
      sourceRef: { kind: 'article', id: 'a1' },
      brief: { angle: '实测结论', targetDurationSec: 60 },
    })
    assert.equal(created.rev, 1)
    assert.match(created.workId, /^vid_[a-z0-9]{8,32}$/)

    // Index file persisted at video_works/index.json
    const idxRaw = JSON.parse(await readFile(join(root, 'video_works', 'index.json'), 'utf8'))
    assert.equal(idxRaw.items[created.workId].title, '首条实测视频')

    const listed = await store.list()
    assert.equal(listed.length, 1)
    assert.equal(listed[0].workId, created.workId)

    const fetched = await store.get(created.workId)
    assert.equal(fetched.title, '首条实测视频')
    assert.equal(fetched.rev, 1)

    // Optimistic expectedRev conflict throws 409
    await assert.rejects(
      () => store.update(created.workId, { title: '冲突写入' }, { expectedRev: 99 }),
      err => err.status === 409,
    )

    // Update with matching expectedRev increments rev
    const updated = await store.update(created.workId, { title: '更新后标题' }, { expectedRev: 1 })
    assert.equal(updated.rev, 2)
    assert.equal(updated.title, '更新后标题')

    // addWaiver persists into project.qaWaivers[] and checks expectedRev
    await assert.rejects(
      () => store.addWaiver(created.workId, {
        ruleId: 'sponsored-taboo',
        sceneId: 's02',
        matchedText: '全网第一',
        reason: '甲方书面授权',
        targetHash: 'hash_v1',
      }, { expectedRev: 1 }),
      err => err.status === 409,
    )
    const withWaiver = await store.addWaiver(created.workId, {
      ruleId: 'sponsored-taboo',
      sceneId: 's02',
      matchedText: '全网第一',
      reason: '甲方书面授权',
      targetHash: 'hash_v1',
    }, { expectedRev: 2 })
    assert.equal(withWaiver.rev, 3)
    assert.equal(withWaiver.qaWaivers.length, 1)
    assert.equal(withWaiver.qaWaivers[0].ruleId, 'sponsored-taboo')
    assert.equal(withWaiver.qaWaivers[0].sceneId, 's02')
    assert.equal(withWaiver.qaWaivers[0].reason, '甲方书面授权')

    const reloaded = await store.get(created.workId)
    assert.equal(reloaded.qaWaivers.length, 1)
    assert.equal(reloaded.qaWaivers[0].targetHash, 'hash_v1')

    // Host-local cache & export directories
    assert.equal(store.cacheDirFor(created.workId), join(root, '.video-cache', created.workId))
    assert.equal(store.exportsDirFor(created.workId), join(root, '.video-exports', created.workId))

    // Delete removes directory and index entry
    await store.delete(created.workId)
    assert.deepEqual(await store.list(), [])
    await assert.rejects(() => store.get(created.workId), err => err.status === 404)
    await assert.rejects(() => stat(join(root, 'video_works', created.workId)), { code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('VideoWorkStore materializeAsset & resolveAssetPath: atomic write, sha256, upsert, 24MB limit, and path traversal guards', async () => {
  const root = await makeTempRoot()
  try {
    const store = new VideoWorkStore(root)
    const work = await store.create({ title: '素材测试' })
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02])
    const expectedSha = createHash('sha256').update(pngBytes).digest('hex')

    const entry = await store.materializeAsset(work.workId, {
      id: 'shot_01',
      kind: 'image',
      ext: 'png',
      bytes: pngBytes,
      sourceType: 'article-inline',
      sourceOrigin: 'content/demo.md#img-1',
    })
    assert.deepEqual(entry, {
      id: 'shot_01',
      kind: 'image',
      relPath: 'assets/shot_01.png',
      sha256: expectedSha,
      bytes: pngBytes.byteLength,
      sourceType: 'article-inline',
      sourceOrigin: 'content/demo.md#img-1',
    })

    // Persisted into project.assetManifest.original and rev bumped
    const afterFirst = await store.get(work.workId)
    assert.equal(afterFirst.rev, 2)
    assert.equal(afterFirst.assetManifest.original.length, 1)
    assert.deepEqual(afterFirst.assetManifest.original[0], entry)

    // Re-materializing same id upserts without duplicates
    const pngBytesV2 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x99])
    await store.materializeAsset(work.workId, {
      id: 'shot_01',
      kind: 'image',
      ext: 'png',
      bytes: pngBytesV2,
      sourceType: 'article-inline',
      sourceOrigin: 'content/demo.md#img-1-v2',
    })
    const afterUpsert = await store.get(work.workId)
    assert.equal(afterUpsert.rev, 3)
    assert.equal(afterUpsert.assetManifest.original.length, 1)
    assert.equal(afterUpsert.assetManifest.original[0].bytes, pngBytesV2.byteLength)

    // pinned: true goes into pinnedGenerated
    const audioBytes = Uint8Array.from([0x49, 0x44, 0x33, 0x04])
    const pinnedEntry = await store.materializeAsset(work.workId, {
      id: 'tts_line_01',
      kind: 'audio',
      ext: '.mp3',
      bytes: audioBytes,
      sourceType: 'minimax-tts',
      sourceOrigin: 'line:l1',
      pinned: true,
    })
    assert.equal(pinnedEntry.relPath, 'assets/tts_line_01.mp3')
    const resolvedPinned = await store.resolveAssetPath(work.workId, 'tts_line_01')
    assert.equal(resolvedPinned.absPath, join(root, 'video_works', work.workId, 'assets', 'tts_line_01.mp3'))
    assert.deepEqual(Uint8Array.from(await readFile(resolvedPinned.absPath)), audioBytes)

    // 24 MB cap enforced
    await assert.rejects(
      () => store.materializeAsset(work.workId, {
        id: 'too_big',
        ext: 'png',
        bytes: new Uint8Array(VIDEO_ASSET_MAX_BYTES + 1),
      }),
      err => err.status === 400,
    )

    // Path traversal rejected on id and ext
    await assert.rejects(
      () => store.materializeAsset(work.workId, { id: '../escape', ext: 'png', bytes: pngBytes }),
      err => err.status === 400,
    )
    await assert.rejects(
      () => store.materializeAsset(work.workId, { id: 'ok_id', ext: 'png/../txt', bytes: pngBytes }),
      err => err.status === 400,
    )

    // Tampered manifest relPath escaping assets/ must be rejected by resolveAssetPath
    const projectPath = join(root, 'video_works', work.workId, 'project.json')
    const raw = JSON.parse(await readFile(projectPath, 'utf8'))
    raw.assetManifest.original.push({
      id: 'evil_ref',
      kind: 'image',
      relPath: '../../settings.json',
      sha256: '0'.repeat(64),
      bytes: 10,
      sourceType: 'tampered',
      sourceOrigin: '',
    })
    await writeFile(projectPath, JSON.stringify(raw))
    await assert.rejects(() => store.resolveAssetPath(work.workId, 'evil_ref'), err => err.status === 400)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('disk backup & restore preserves .video-exports/ & .video-cache/ AND restores materialized video_works/<id>/assets/', async () => {
  const root = await makeTempRoot('ws-video-backup-')
  try {
    const store = new VideoWorkStore(root)
    const work = await store.create({ title: '备份恢复守护测试' })
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42, 0x43])
    await store.materializeAsset(work.workId, {
      id: 'shot_01',
      kind: 'image',
      ext: 'png',
      bytes: pngBytes,
      sourceType: 'article-inline',
      sourceOrigin: 'deleted-source.md',
    })

    // Write host-local exports and scene cache
    const exportedMp4Path = join(store.exportsDirFor(work.workId), '20261223-120000', 'video.mp4')
    const cachedScenePath = join(store.cacheDirFor(work.workId), 'scenes', 'abc.mp4')
    await mkdir(join(exportedMp4Path, '..'), { recursive: true })
    await mkdir(join(cachedScenePath, '..'), { recursive: true })
    await writeFile(exportedMp4Path, 'REAL-EXPORTED-MP4-BYTES')
    await writeFile(cachedScenePath, 'CACHED-SCENE-MP4-BYTES')

    const vfs = createDiskVfs(root)
    const backup = await exportWorkspaceBackup({ vfs, host: 'dsh' })
    const entries = await readZipEntries(backup.bytes)
    const names = [...entries.keys()]

    assert.ok(names.includes('workspace/video_works/index.json'), 'zip must include video_works/index.json')
    assert.ok(names.includes(`workspace/video_works/${work.workId}/project.json`), 'zip must include project.json')
    assert.ok(names.includes(`workspace/video_works/${work.workId}/assets/shot_01.png`), 'zip must include materialized asset')
    assert.equal(names.some(n => n.includes('.video-exports')), false, 'zip must omit .video-exports/')
    assert.equal(names.some(n => n.includes('.video-cache')), false, 'zip must omit .video-cache/')

    // Mutate project.json and delete materialized PNG on disk
    await store.update(work.workId, { title: '被误改的标题' }, { expectedRev: 2 })
    await rm(join(root, 'video_works', work.workId, 'assets', 'shot_01.png'))

    // Restore from backup via createDiskVfs
    await restoreWorkspaceBackup(backup.bytes, { vfs: createDiskVfs(root) })

    // Verify project.json & materialized asset restored cleanly
    const restoredWork = await store.get(work.workId)
    assert.equal(restoredWork.title, '备份恢复守护测试')
    const resolved = await store.resolveAssetPath(work.workId, 'shot_01')
    assert.deepEqual(Uint8Array.from(await readFile(resolved.absPath)), pngBytes)

    // Verify .video-exports/ and .video-cache/ survived untouched
    assert.equal(await readFile(exportedMp4Path, 'utf8'), 'REAL-EXPORTED-MP4-BYTES')
    assert.equal(await readFile(cachedScenePath, 'utf8'), 'CACHED-SCENE-MP4-BYTES')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('cloud-sync excludes video_works/, .video-cache/, and .video-exports/ in Phase 1A', async () => {
  assert.equal(isHostLocal('.video-cache/vid_abc12345/scenes/a.mp4'), true)
  assert.equal(isHostLocal('.video-exports/vid_abc12345/20261223/video.mp4'), true)
  assert.equal(isHostLocal('video_works/index.json'), false)

  assert.equal(isCloudSyncExcluded('video_works'), true)
  assert.equal(isCloudSyncExcluded('video_works/index.json'), true)
  assert.equal(isCloudSyncExcluded('video_works/vid_abc12345/project.json'), true)
  assert.equal(isCloudSyncExcluded('video_works/vid_abc12345/assets/shot_01.png'), true)
  assert.equal(isCloudSyncExcluded('articles/a1/article.json'), false)

  const syncable = listSyncableRelPaths([
    '/workspace/index.json',
    '/workspace/articles/a1/article.json',
    '/workspace/settings.json',
    '/workspace/video_works/index.json',
    '/workspace/video_works/vid_abc12345/project.json',
    '/workspace/video_works/vid_abc12345/assets/shot_01.png',
    '/workspace/.video-cache/vid_abc12345/scenes/abc.mp4',
    '/workspace/.video-exports/vid_abc12345/ts/video.mp4',
  ])
  assert.deepEqual(syncable, [
    'articles/a1/article.json',
    'index.json',
    'settings.json',
  ])

  // End-to-end runCloudSync omits video_works/, .video-cache/, and .video-exports/ from remote manifest
  const root = await makeTempRoot('ws-video-sync-')
  try {
    const store = new VideoWorkStore(root)
    const work = await store.create({ title: '云同步隔离测试' })
    await store.materializeAsset(work.workId, {
      id: 'shot_01',
      ext: 'png',
      bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]),
    })
    await mkdir(join(root, 'articles', 'a1'), { recursive: true })
    await writeFile(join(root, 'index.json'), JSON.stringify({ format: 2, order: ['a1'] }))
    await writeFile(join(root, 'articles', 'a1', 'article.json'), JSON.stringify({ id: 'a1', title: '普通稿件' }))
    await mkdir(store.exportsDirFor(work.workId), { recursive: true })
    await writeFile(join(store.exportsDirFor(work.workId), 'video.mp4'), 'MP4')
    await mkdir(store.cacheDirFor(work.workId), { recursive: true })
    await writeFile(join(store.cacheDirFor(work.workId), 'scene.mp4'), 'CACHE')

    const backend = createMemoryBackend('mem:video-isolation')
    await runCloudSync({ vfs: createDiskVfs(root), backend, host: 'dsh' })
    const manifestObj = await backend.get('sync/manifest.json')
    const manifest = JSON.parse(new TextDecoder().decode(manifestObj.bytes))
    const remotePaths = Object.keys(manifest.files)
    assert.ok(remotePaths.includes('articles/a1/article.json'))
    assert.equal(remotePaths.some(p => p.startsWith('video_works/')), false)
    assert.equal(remotePaths.some(p => p.startsWith('.video-cache/')), false)
    assert.equal(remotePaths.some(p => p.startsWith('.video-exports/')), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('settings videoTts defaults, fallback, masking, and stripSecrets / keepLocalSecrets hygiene', async () => {
  const root = await makeTempRoot('ws-video-settings-')
  try {
    const initial = await readSettings(root)
    assert.deepEqual(initial.videoTts, DEFAULT_VIDEO_TTS)
    assert.deepEqual(initial.videoTts, {
      provider: 'minimax',
      minimaxGroupId: '',
      minimaxModel: 'speech-02-hd',
      minimaxVoiceId: '',
      minimaxSpeed: 1.1,
      minimaxKey: '',
    })

    // Save minimaxKey (image) first -> resolveVideoTtsConfig falls back to minimaxKey
    const withImgKey = await updateSettings(root, {
      minimaxKey: 'mm-shared-key',
      videoTts: {
        minimaxGroupId: 'grp-secret-999',
        minimaxModel: 'speech-02-hd',
        minimaxVoiceId: 'voice-lin-01',
        minimaxSpeed: 1.15,
      },
    })
    assert.equal(resolveVideoTtsConfig(withImgKey).apiKey, 'mm-shared-key')
    assert.equal(resolveVideoTtsConfig(withImgKey).groupId, 'grp-secret-999')
    assert.equal(resolveVideoTtsConfig(withImgKey).voiceId, 'voice-lin-01')
    assert.equal(resolveVideoTtsConfig(withImgKey).speed, 1.15)

    // Dedicated videoTts.minimaxKey overrides fallback
    const withDedicated = await updateSettings(root, {
      videoTts: { minimaxKey: 'mm-tts-dedicated-secret' },
    })
    assert.equal(resolveVideoTtsConfig(withDedicated).apiKey, 'mm-tts-dedicated-secret')

    // publicSettings masks secrets while preserving non-secret fields
    const pub = publicSettings(withDedicated)
    assert.equal(pub.videoTts.provider, 'minimax')
    assert.equal(pub.videoTts.minimaxModel, 'speech-02-hd')
    assert.equal(pub.videoTts.minimaxVoiceId, 'voice-lin-01')
    assert.equal(pub.videoTts.minimaxSpeed, 1.15)
    assert.equal(pub.videoTts.minimaxGroupIdSet, true)
    assert.equal(pub.videoTts.minimaxKeySet, true)
    assert.equal(pub.videoTts.minimaxKey, undefined)
    assert.equal(pub.videoTts.minimaxGroupId, undefined)
    assert.equal(JSON.stringify(pub).includes('mm-tts-dedicated-secret'), false)
    assert.equal(JSON.stringify(pub).includes('grp-secret-999'), false)

    // settings.json written with mode 600 on POSIX
    if (process.platform !== 'win32') {
      const st = await stat(join(root, 'settings.json'))
      assert.equal(st.mode & 0o777, 0o600)
    }

    // stripSecrets removes videoTts.minimaxKey and videoTts.minimaxGroupId while keeping non-secret fields
    const rawSettings = JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))
    const stripped = stripSecrets(rawSettings)
    assert.equal(stripped.videoTts.minimaxKey, undefined)
    assert.equal(stripped.videoTts.minimaxGroupId, undefined)
    assert.equal(stripped.videoTts.minimaxVoiceId, 'voice-lin-01')
    assert.equal(stripped.videoTts.minimaxModel, 'speech-02-hd')
    assert.equal(stripped.videoTts.minimaxSpeed, 1.15)
    assert.equal(stripped.videoTts.provider, 'minimax')

    // keepLocalSecrets retains local TTS secrets across key-less restore
    const kept = keepLocalSecrets(
      { videoTts: { provider: 'minimax', minimaxModel: 'speech-02-turbo', minimaxVoiceId: 'voice-new', minimaxKey: 'backup-key', minimaxGroupId: 'backup-grp' } },
      rawSettings,
    )
    assert.equal(kept.videoTts.minimaxKey, 'mm-tts-dedicated-secret')
    assert.equal(kept.videoTts.minimaxGroupId, 'grp-secret-999')
    assert.equal(kept.videoTts.minimaxVoiceId, 'voice-new')
    assert.equal(kept.videoTts.minimaxModel, 'speech-02-turbo')

    // Backup inspection lists MiniMax TTS secrets when includeSecrets: true
    const fullBackup = await exportWorkspaceBackup({ vfs: createDiskVfs(root), includeSecrets: true, host: 'dsh' })
    const info = await inspectWorkspaceBackup(fullBackup.bytes)
    assert.ok(info.secretLabels.some(l => /MiniMax TTS Key/.test(l)))
    assert.ok(info.secretLabels.some(l => /MiniMax TTS Group ID/.test(l)))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('VideoWorkStore readIndex rebuilds cleanly when index.json has "items": null', async () => {
  const root = await makeTempRoot('ws-video-null-idx-')
  try {
    const store = new VideoWorkStore(root)
    const created = await store.create({ title: '索引空值自愈测试' })
    await writeFile(join(root, 'video_works', 'index.json'), JSON.stringify({ schemaVersion: 1, items: null }), 'utf8')
    store.reset()

    const listed = await store.list()
    assert.equal(listed.length, 1)
    assert.equal(listed[0].workId, created.workId)
    assert.equal(listed[0].title, '索引空值自愈测试')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
