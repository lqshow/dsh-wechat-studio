import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import {
  buildStageWorkPayload,
  buildSubtitleConcatManifest,
  planAudioPlacements,
  planSubtitleOverlays,
  waitForChildClose,
} from '../src/video-desktop-render.js'
import { VideoWorkStore } from '../src/video-work-store.js'

test('1. buildStageWorkPayload strips caller work.assets so stage.init cannot bypass store.resolveAssetPath', () => {
  const work = {
    workId: 'vid_stripassets1',
    title: 'Strip Assets Guard',
    assets: {
      injected: 'https://evil.example/leak.png',
      dataUri: 'data:image/png;base64,AAAA',
    },
    scenes: [{ id: 's01', templateId: 'hook-hero' }],
  }

  const payload = buildStageWorkPayload(work, {
    width: 1080,
    height: 1440,
    fps: 24,
    aspectRatio: '3:4',
    stylePackId: 'storm-retro',
  })

  assert.equal(payload.assets, undefined)
  const serialized = JSON.parse(JSON.stringify(payload))
  assert.equal(Object.hasOwn(serialized, 'assets'), false)
  assert.equal(serialized.width, 1080)
  assert.equal(serialized.height, 1440)
  assert.equal(serialized.fps, 24)
  assert.equal(serialized.aspectRatio, '3:4')
  assert.equal(serialized.stylePackId, 'storm-retro')
})

test('2. planAudioPlacements gives non-TTS audioClips strict precedence over stale line.audioPath', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wechat-studio-audio-plan-'))
  try {
    const store = new VideoWorkStore(root)
    const workId = 'vid_audioorder01'
    await store.create({ workId, title: 'Audio Precedence' })

    const staleTtsPath = join(root, 'stale-tts.mp3')
    await writeFile(staleTtsPath, Buffer.from('stale-tts-bytes'))

    const activeTtsPath = join(root, 'active-tts.mp3')
    await writeFile(activeTtsPath, Buffer.from('active-tts-bytes'))

    const humanAsset = await store.materializeAsset(workId, {
      id: 'human_voice_s1',
      kind: 'audio',
      ext: 'wav',
      bytes: Buffer.from('RIFFhuman-recording'),
      sourceType: 'recording',
    })

    const work = await store.get(workId)
    work.audioClips = [
      // Even if a stale TTS clip appears earlier in audioClips, the non-TTS clip must win!
      {
        id: 'clip_tts_s1',
        sceneId: 's01',
        source: 'tts',
        segments: [{ lineId: 'l1', start: 0.2, end: 2.0, audioPath: staleTtsPath }],
      },
      {
        id: 'clip_rec_s1',
        sceneId: 's01',
        source: 'recording',
        assetId: humanAsset.id,
      },
      {
        id: 'clip_tts_s3',
        sceneId: 's03',
        source: 'tts',
        segments: [{ lineId: 'l3', start: 0.1, end: 1.5, audioPath: activeTtsPath }],
      },
    ]

    const plannedScenes = [
      {
        scene: {
          id: 's01',
          lines: [{ id: 'l1', startLocalSec: 0.2, audioPath: staleTtsPath }],
        },
        globalStartSec: 0,
      },
      {
        scene: {
          id: 's02',
          lines: [{ id: 'l2', startLocalSec: 0.3, audioPath: activeTtsPath }],
        },
        globalStartSec: 3.0,
      },
      {
        scene: {
          id: 's03',
          lines: [{ id: 'l3', startLocalSec: 0.1, audioPath: null }],
        },
        globalStartSec: 6.0,
      },
    ]

    const placements = await planAudioPlacements(plannedScenes, work, store)
    assert.equal(placements.length, 3)

    // Scene 1: non-TTS recording wins over stale line.audioPath AND stale TTS clip
    assert.equal(placements[0].sceneId, 's01')
    assert.equal(placements[0].globalStartSec, 0)
    assert.ok(placements[0].audioPath.endsWith(join('assets', 'human_voice_s1.wav')))

    // Scene 2: no non-TTS clip -> uses per-line audioPath
    assert.equal(placements[1].sceneId, 's02')
    assert.equal(placements[1].lineId, 'l2')
    assert.equal(placements[1].globalStartSec, 3.3)
    assert.equal(placements[1].audioPath, activeTtsPath)

    // Scene 3: no non-TTS clip & no line.audioPath -> falls back to TTS audioClip segments
    assert.equal(placements[2].sceneId, 's03')
    assert.equal(placements[2].lineId, 'l3')
    assert.equal(placements[2].globalStartSec, 6.1)
    assert.equal(placements[2].audioPath, activeTtsPath)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('3. buildSubtitleConcatManifest emits O(1) ffconcat timeline with gaps, 35-line scaling, and trailing blank', () => {
  const blankPath = '/tmp/sub-blank.png'
  const subs = []
  for (let i = 0; i < 35; i += 1) {
    const start = Number((0.2 + i * 1.7).toFixed(3))
    const end = Number((start + 1.4).toFixed(3))
    subs.push({
      pngPath: `/tmp/sub-${String(i).padStart(4, '0')}.png`,
      globalStart: start,
      globalEnd: end,
    })
  }

  const manifest = buildSubtitleConcatManifest(subs, blankPath, 60.0)
  const lines = manifest.trim().split('\n')

  const expectedBlank = resolve(blankPath).replace(/\\/g, '/')
  const expectedFirst = resolve(subs[0].pngPath).replace(/\\/g, '/')

  assert.equal(lines[0], 'ffconcat version 1.0')
  // Initial 0.2s silent gap before first subtitle
  assert.equal(lines[1], `file '${expectedBlank}'`)
  assert.equal(lines[2], 'duration 0.2')
  // First subtitle 1.4s
  assert.equal(lines[3], `file '${expectedFirst}'`)
  assert.equal(lines[4], 'duration 1.4')
  // Trailing blank file (without duration) to flush final segment cleanly
  assert.equal(lines.at(-1), `file '${expectedBlank}'`)

  // Sum of all durations must equal exact totalDurationSec (60.0s)
  const totalDur = lines
    .filter(l => l.startsWith('duration '))
    .reduce((sum, l) => sum + Number(l.slice('duration '.length)), 0)
  assert.ok(Math.abs(totalDur - 60.0) < 1e-4, `Expected total concat duration 60.0, got ${totalDur}`)
})

test('4. waitForChildClose resolves and rejects promptly when child emits async error without close', async () => {
  const fakeChild = new EventEmitter()
  fakeChild.exitCode = null
  fakeChild.signalCode = null
  const spawnState = { error: null }
  const stderrRef = { text: '' }

  const promise = waitForChildClose(fakeChild, spawnState, stderrRef, 'FFmpeg bad path')
  setTimeout(() => {
    const err = Object.assign(new Error('spawn /nonexistent/ffmpeg ENOENT'), { code: 'ENOENT' })
    fakeChild.emit('error', err)
  }, 15)

  await assert.rejects(
    promise,
    /FFmpeg bad path failed: spawn \/nonexistent\/ffmpeg ENOENT/,
  )
  // Listeners must be cleaned up cleanly
  assert.equal(fakeChild.listenerCount('close'), 0)
  assert.equal(fakeChild.listenerCount('error'), 0)
})

test('5. planSubtitleOverlays skips broll-sizzle scenes even if subtitle/lines are present', () => {
  const overlays = planSubtitleOverlays([
    {
      scene: {
        id: 's01',
        templateId: 'hook-hero',
        lines: [{ id: 'l1', text: '开场口播', startLocalSec: 0.1, endLocalSec: 1.8 }],
      },
      globalStartSec: 0,
      videoDurationSec: 2.0,
    },
    {
      scene: {
        id: 's02',
        templateId: 'broll-sizzle',
        subtitle: '绝不应该上屏',
        lines: [],
        visualDurationSec: 3.6,
      },
      globalStartSec: 2.0,
      videoDurationSec: 3.6,
    },
    {
      scene: {
        id: 's03',
        templateId: 'terminal-broll',
        lines: [{ id: 'l2', text: '终端实测输出', startLocalSec: 0.1, endLocalSec: 2.2 }],
      },
      globalStartSec: 5.6,
      videoDurationSec: 2.5,
    },
  ])

  assert.equal(overlays.length, 2)
  assert.deepEqual(overlays.map(o => o.sceneId), ['s01', 's03'])
})
