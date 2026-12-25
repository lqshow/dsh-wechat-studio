import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createVideoLine, createVideoScene, createVideoWork } from '../src/video-work-model.js'
import { evaluateDurationCalibration, recomputeWorkTimeline } from '../src/video-timing.js'
import {
  computeTtsLineHash,
  estimateTtsCost,
  synthesizeWorkAudio,
} from '../src/video-tts.js'

const BASE_TTS_CONFIG = Object.freeze({
  provider: 'minimax',
  apiKey: 'mm-test-key',
  groupId: 'grp_987654',
  model: 'speech-02-hd',
  voiceId: 'clone_voice_01',
  speed: 1.1,
})

function makeMiniMaxMockFetch(onRequest = null) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    if (init.signal?.aborted) {
      const err = new Error('The operation was aborted')
      err.name = 'AbortError'
      throw err
    }
    const body = init.body ? JSON.parse(init.body) : null
    const record = { url, method: init.method, headers: init.headers, body }
    calls.push(record)
    if (onRequest) {
      const custom = await onRequest(record, calls.length)
      if (custom) return custom
    }
    const payloadBytes = Buffer.from(`FAKE-MP3:${body?.text ?? ''}`, 'utf8')
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          data: { audio: payloadBytes.toString('hex'), status: 2 },
          base_resp: { status_code: 0, status_msg: 'success' },
        }
      },
      async text() {
        return JSON.stringify({ base_resp: { status_code: 0 } })
      },
    }
  }
  return { fetchImpl, calls }
}

async function withTempCacheDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'video-tts-test-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('computeTtsLineHash is deterministic and sensitive to speech parameters', () => {
  const base = {
    provider: 'minimax',
    model: 'speech-02-hd',
    voiceId: 'clone_voice_01',
    speed: 1.1,
    ttsText: '克劳德代码实测十次成功七次',
  }
  const h1 = computeTtsLineHash(base)
  const h2 = computeTtsLineHash({ ...base })
  assert.match(h1, /^[0-9a-f]{64}$/)
  assert.equal(h1, h2)

  assert.notEqual(h1, computeTtsLineHash({ ...base, ttsText: '克劳德代码实测十次成功八次' }))
  assert.notEqual(h1, computeTtsLineHash({ ...base, voiceId: 'clone_voice_02' }))
  assert.notEqual(h1, computeTtsLineHash({ ...base, model: 'speech-02-turbo' }))
  assert.notEqual(h1, computeTtsLineHash({ ...base, speed: 1.25 }))
  assert.notEqual(h1, computeTtsLineHash({ ...base, provider: 'openai' }))
})

test('synthesizeWorkAudio caches per line, hits 100% cache on subtitle-only line.text edit, and re-synthesizes only 1 edited spoken line', async () => {
  await withTempCacheDir(async cacheDir => {
    const work = createVideoWork({
      title: 'MiniMax 缓存测试',
      brief: { targetDurationSec: 10 },
      scenes: [
        createVideoScene({
          id: 's1',
          templateId: 'hook-hero',
          tailPadSec: 0.4,
          lines: [
            createVideoLine({
              id: 'l1',
              text: 'Claude Code 实测 10 次',
              ttsText: '克劳德代码实测十次',
              pauseBeforeSec: 0.2,
            }),
            createVideoLine({
              id: 'l2',
              text: '今天直接看结果',
              ttsText: null,
              pauseBeforeSec: 0.1,
            }),
          ],
        }),
      ],
    })

    const mock1 = makeMiniMaxMockFetch()
    const probeImpl = async filePath => {
      const content = await readFile(filePath, 'utf8')
      return content.includes('克劳德代码') ? 2.5 : 1.8
    }

    const first = await synthesizeWorkAudio(work, {
      cacheDir,
      ttsConfig: BASE_TTS_CONFIG,
      fetchImpl: mock1.fetchImpl,
      probeDurationImpl: probeImpl,
    })

    assert.equal(mock1.calls.length, 2)
    assert.equal(first.stats.synthesized, 2)
    assert.equal(first.stats.cacheHits, 0)
    // Verify MiniMax t2a_v2 protocol details
    assert.equal(mock1.calls[0].url, 'https://api.minimaxi.com/v1/t2a_v2?GroupId=grp_987654')
    assert.equal(mock1.calls[0].headers.Authorization, 'Bearer mm-test-key')
    assert.equal(mock1.calls[0].body.model, 'speech-02-hd')
    assert.equal(mock1.calls[0].body.text, '克劳德代码实测十次')
    assert.equal(mock1.calls[0].body.voice_setting.voice_id, 'clone_voice_01')
    assert.equal(mock1.calls[0].body.voice_setting.speed, 1.1)
    assert.equal(mock1.calls[0].body.audio_setting.format, 'mp3')
    assert.equal(mock1.calls[1].body.text, '今天直接看结果')

    // Subtitle text preserved; cache file written atomically under <cacheDir>/tts/<sha256>.mp3
    const [line1, line2] = first.work.scenes[0].lines
    assert.equal(line1.text, 'Claude Code 实测 10 次')
    assert.equal(line1.ttsText, '克劳德代码实测十次')
    assert.equal(line1.audioPath, join(cacheDir, 'tts', `${line1.audioHash}.mp3`))
    const st = await stat(line1.audioPath)
    assert.ok(st.size > 0)
    assert.equal(line1.durationSec, 2.5)
    assert.equal(line1.startLocalSec, 0.2)
    assert.equal(line1.endLocalSec, 2.7)
    assert.equal(line2.startLocalSec, 2.8)
    assert.equal(line2.endLocalSec, 4.6)
    // localDuration = (0.2 + 2.5 + 0.1 + 1.8) + 0.4 = 5.0
    assert.equal(first.work.scenes[0].localDuration, 5.0)
    assert.equal(first.work.scenes[0].computedStartSec, 0)
    assert.equal(first.work.scenes[0].computedEndSec, 5.0)
    assert.equal(first.stats.totalDurationSec, 5.0)
    assert.equal(first.audioClips.length, 1)
    assert.equal(first.audioClips[0].sceneId, 's1')
    assert.equal(first.audioClips[0].segments.length, 2)

    // Review Focus #5: Edit ONLY subtitle line.text when ttsText is set -> 100% TTS cache hit!
    const subtitleOnlyEdit = structuredClone(first.work)
    subtitleOnlyEdit.scenes[0].lines[0].text = 'Claude Code 真实实测 10 次！'
    const mock2 = makeMiniMaxMockFetch()
    const second = await synthesizeWorkAudio(subtitleOnlyEdit, {
      cacheDir,
      ttsConfig: BASE_TTS_CONFIG,
      fetchImpl: mock2.fetchImpl,
      probeDurationImpl: probeImpl,
    })

    assert.equal(mock2.calls.length, 0)
    assert.equal(second.stats.synthesized, 0)
    assert.equal(second.stats.cacheHits, 2)
    assert.equal(second.work.scenes[0].lines[0].text, 'Claude Code 真实实测 10 次！')
    assert.equal(second.work.scenes[0].lines[0].audioHash, line1.audioHash)

    // Edit ONLY 1 spoken line -> synthesizes ONLY that 1 line
    const oneLineEdit = structuredClone(second.work)
    oneLineEdit.scenes[0].lines[1].text = '今天直接看最终对比结果'
    const mock3 = makeMiniMaxMockFetch()
    const third = await synthesizeWorkAudio(oneLineEdit, {
      cacheDir,
      ttsConfig: BASE_TTS_CONFIG,
      fetchImpl: mock3.fetchImpl,
      probeDurationImpl: async filePath => {
        const content = await readFile(filePath, 'utf8')
        return content.includes('最终对比') ? 2.2 : 2.5
      },
    })

    assert.equal(mock3.calls.length, 1)
    assert.equal(mock3.calls[0].body.text, '今天直接看最终对比结果')
    assert.equal(third.stats.synthesized, 1)
    assert.equal(third.stats.cacheHits, 1)
    assert.equal(third.work.scenes[0].lines[1].durationSec, 2.2)
    // (0.2 + 2.5 + 0.1 + 2.2) + 0.4 = 5.4
    assert.equal(third.work.scenes[0].localDuration, 5.4)
  })
})

test('synthesizeWorkAudio respects scene.locks.audio, validates MiniMax errors, and supports AbortSignal', async () => {
  await withTempCacheDir(async cacheDir => {
    const work = createVideoWork({
      title: '锁定与异常测试',
      scenes: [
        createVideoScene({
          id: 's_locked',
          tailPadSec: 0.3,
          locks: { audio: true },
          lines: [
            createVideoLine({
              id: 'l_locked',
              text: '这句被改过字幕但音频已锁定',
              audioHash: 'existing_hash_abc',
              audioPath: join(cacheDir, 'pinned.mp3'),
              durationSec: 4.0,
            }),
          ],
        }),
        createVideoScene({
          id: 's_open',
          tailPadSec: 0.2,
          lines: [createVideoLine({ id: 'l_open', text: '这句正常合成' })],
        }),
      ],
    })

    const mock = makeMiniMaxMockFetch()
    const res = await synthesizeWorkAudio(work, {
      cacheDir,
      ttsConfig: BASE_TTS_CONFIG,
      fetchImpl: mock.fetchImpl,
      probeDurationImpl: async () => 2.0,
    })

    assert.equal(mock.calls.length, 1)
    assert.equal(mock.calls[0].body.text, '这句正常合成')
    assert.equal(res.work.scenes[0].lines[0].audioHash, 'existing_hash_abc')
    assert.equal(res.work.scenes[0].lines[0].durationSec, 4.0)
    assert.equal(res.work.scenes[0].localDuration, 4.3)
    assert.equal(res.work.scenes[1].computedStartSec, 4.3)
    assert.equal(res.work.scenes[1].computedEndSec, 6.5)

    // MiniMax base_resp error should reject cleanly
    const errMock = makeMiniMaxMockFetch(async () => ({
      ok: true,
      status: 200,
      async json() {
        return { base_resp: { status_code: 1004, status_msg: 'invalid voice_id' }, data: {} }
      },
    }))
    await assert.rejects(
      () => synthesizeWorkAudio(
        createVideoWork({
          scenes: [createVideoScene({ id: 's_err', lines: [createVideoLine({ id: 'le', text: '报错测试' })] })],
        }),
        { cacheDir, ttsConfig: BASE_TTS_CONFIG, fetchImpl: errMock.fetchImpl, probeDurationImpl: async () => 1 },
      ),
      /1004|invalid voice_id/,
    )

    // Invalid odd-length hex should reject cleanly
    const badHexMock = makeMiniMaxMockFetch(async () => ({
      ok: true,
      status: 200,
      async json() {
        return { base_resp: { status_code: 0 }, data: { audio: 'abc' } }
      },
    }))
    await assert.rejects(
      () => synthesizeWorkAudio(
        createVideoWork({
          scenes: [createVideoScene({ id: 's_hex', lines: [createVideoLine({ id: 'lh', text: '非法十六进制' })] })],
        }),
        { cacheDir, ttsConfig: BASE_TTS_CONFIG, fetchImpl: badHexMock.fetchImpl, probeDurationImpl: async () => 1 },
      ),
      /hex|音频/,
    )

    // AbortSignal stops before fetch
    const controller = new AbortController()
    controller.abort()
    const abortMock = makeMiniMaxMockFetch()
    await assert.rejects(
      () => synthesizeWorkAudio(
        createVideoWork({
          scenes: [createVideoScene({ id: 's_abort', lines: [createVideoLine({ id: 'la', text: '中断测试' })] })],
        }),
        {
          cacheDir,
          ttsConfig: BASE_TTS_CONFIG,
          fetchImpl: abortMock.fetchImpl,
          probeDurationImpl: async () => 1,
          signal: controller.signal,
        },
      ),
      err => err.name === 'AbortError',
    )
    assert.equal(abortMock.calls.length, 0)
  })
})

test('estimateTtsCost reports exact cachedLines vs uncachedChars before any fetch occurs', async () => {
  await withTempCacheDir(async cacheDir => {
    const work = createVideoWork({
      title: '费用预估测试',
      scenes: [
        createVideoScene({
          id: 's1',
          lines: [
            createVideoLine({ id: 'l1', text: '展示字幕很长很长', ttsText: '第一句语音' }), // 5 chars
            createVideoLine({ id: 'l2', text: '第二句待合成文本' }), // 8 chars
          ],
        }),
        createVideoScene({
          id: 's2',
          lines: [
            createVideoLine({ id: 'l3', text: '第三句也要合成' }), // 7 chars
          ],
        }),
      ],
    })

    const before = await estimateTtsCost(work, { cacheDir, ttsConfig: BASE_TTS_CONFIG })
    assert.deepEqual(before, {
      totalLines: 3,
      totalChars: 20,
      cachedLines: 0,
      uncachedLines: 3,
      uncachedChars: 20,
    })

    // Synthesize only scene 1 to warm l1 & l2 into cache
    const partialWork = createVideoWork({ scenes: [work.scenes[0]] })
    const mock = makeMiniMaxMockFetch()
    await synthesizeWorkAudio(partialWork, {
      cacheDir,
      ttsConfig: BASE_TTS_CONFIG,
      fetchImpl: mock.fetchImpl,
      probeDurationImpl: async () => 1.5,
    })
    assert.equal(mock.calls.length, 2)

    const after = await estimateTtsCost(work, { cacheDir, ttsConfig: BASE_TTS_CONFIG })
    assert.deepEqual(after, {
      totalLines: 3,
      totalChars: 20,
      cachedLines: 2,
      uncachedLines: 1,
      uncachedChars: 7,
    })
  })
})

test('evaluateDurationCalibration handles all 4 bands (accept, tune-pauses, suggest-trim, lock-conflict) and preserves locks', () => {
  // Band 1: 61.5s / 60s -> accept (<= 5%)
  const acceptWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's1',
        tailPadSec: 0.5,
        lines: [createVideoLine({ id: 'l1', text: '开场白', durationSec: 30.0, pauseBeforeSec: 0.5 })],
      }),
      createVideoScene({
        id: 's2',
        tailPadSec: 0.5,
        lines: [createVideoLine({ id: 'l2', text: '主体内容', durationSec: 30.0, pauseBeforeSec: 0.0 })],
      }),
    ],
  })
  const rAccept = evaluateDurationCalibration(acceptWork)
  assert.equal(rAccept.targetSec, 60)
  assert.equal(rAccept.actualSec, 61.5)
  assert.equal(rAccept.deviationRatio, 0.025)
  assert.equal(rAccept.band, 'accept')
  assert.deepEqual(rAccept.suggestions, [])
  assert.equal(rAccept.adjustedWork, undefined)

  // Band 2: 66s / 60s -> tune-pauses (5%-15%), adjusts ONLY unlocked pauses/pads, leaves locked scene untouched
  const tuneWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's_locked',
        tailPadSec: 1.0,
        locks: { audio: true, timing: true },
        lines: [createVideoLine({ id: 'l_l', text: '锁定镜头', durationSec: 18.0, pauseBeforeSec: 1.0 })], // 20.0s
      }),
      createVideoScene({
        id: 's_open_1',
        tailPadSec: 1.5,
        lines: [
          createVideoLine({ id: 'l_o1', text: '开放镜头一第一句', durationSec: 10.0, pauseBeforeSec: 1.5 }),
          createVideoLine({ id: 'l_o2', text: '开放镜头一第二句', durationSec: 9.0, pauseBeforeSec: 1.0 }),
        ], // 23.0s
      }),
      createVideoScene({
        id: 's_open_2',
        tailPadSec: 1.5,
        lines: [
          createVideoLine({ id: 'l_o3', text: '开放镜头二第一句', durationSec: 10.0, pauseBeforeSec: 1.5 }),
          createVideoLine({ id: 'l_o4', text: '开放镜头二第二句', durationSec: 9.0, pauseBeforeSec: 1.0 }),
        ], // 23.0s
      }),
    ],
  })
  const rTune = evaluateDurationCalibration(tuneWork)
  assert.equal(rTune.targetSec, 60)
  assert.equal(rTune.actualSec, 66)
  assert.equal(rTune.deviationRatio, 0.1)
  assert.equal(rTune.band, 'tune-pauses')
  assert.ok(rTune.adjustedWork, 'expected adjustedWork for tune-pauses')
  // Locked scene completely untouched
  assert.equal(rTune.adjustedWork.scenes[0].tailPadSec, 1.0)
  assert.equal(rTune.adjustedWork.scenes[0].lines[0].pauseBeforeSec, 1.0)
  assert.equal(rTune.adjustedWork.scenes[0].localDuration, 20.0)
  // Unlocked scenes tightened to bring total duration down to 60s
  const tunedEnd = rTune.adjustedWork.scenes.at(-1).computedEndSec
  assert.equal(tunedEnd, 60)
  assert.ok(rTune.adjustedWork.scenes[1].tailPadSec < 1.5)
  assert.ok(rTune.adjustedWork.scenes[1].lines[0].pauseBeforeSec < 1.5)
  // Original work was not mutated
  assert.equal(tuneWork.scenes[1].tailPadSec, 1.5)

  // Band 3: 74s / 60s -> suggest-trim (> 15%), emits per-scene suggestions with secondary TTS char estimate, never mutates locked scene
  const trimWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's_locked_keep',
        tailPadSec: 0.0,
        locks: { audio: true },
        lines: [createVideoLine({ id: 'l_k', text: '锁定实测结论保持不变', durationSec: 20.0 })],
      }),
      createVideoScene({
        id: 's_trim_1',
        tailPadSec: 0.0,
        lines: [createVideoLine({ id: 'l_t1', text: '这是一段展开说明背景细节并且稍微有点啰嗦的口播台词内容', durationSec: 30.0 })],
      }),
      createVideoScene({
        id: 's_trim_2',
        tailPadSec: 0.0,
        lines: [createVideoLine({ id: 'l_t2', text: '这是一段总结收尾还可以更加精炼紧凑一点的口播台词内容', durationSec: 24.0 })],
      }),
    ],
  })
  const rTrim = evaluateDurationCalibration(trimWork)
  assert.equal(rTrim.targetSec, 60)
  assert.equal(rTrim.actualSec, 74)
  assert.ok(rTrim.deviationRatio > 0.15)
  assert.equal(rTrim.band, 'suggest-trim')
  assert.equal(rTrim.adjustedWork, undefined)
  assert.equal(rTrim.suggestions.length, 2)
  assert.deepEqual(
    rTrim.suggestions.map(s => s.sceneId),
    ['s_trim_1', 's_trim_2'],
  )
  for (const s of rTrim.suggestions) {
    assert.equal(s.action, 'trim')
    assert.ok(Number.isInteger(s.estimatedChars) && s.estimatedChars > 0)
  }

  // Band 4: Locked audio 68s / 60s -> lock-conflict
  const conflictWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's_locked_1',
        tailPadSec: 0.0,
        locks: { audio: true },
        lines: [createVideoLine({ id: 'l_c1', text: '锁定口播一段', durationSec: 38.0 })],
      }),
      createVideoScene({
        id: 's_locked_2',
        tailPadSec: 0.0,
        locks: { audio: true },
        lines: [createVideoLine({ id: 'l_c2', text: '锁定口播二段', durationSec: 30.0 })],
      }),
    ],
  })
  const rConflict = evaluateDurationCalibration(conflictWork)
  assert.equal(rConflict.targetSec, 60)
  assert.equal(rConflict.actualSec, 68)
  assert.equal(rConflict.band, 'lock-conflict')
  assert.equal(rConflict.adjustedWork, undefined)
  assert.ok(rConflict.suggestions.length >= 1)
  assert.deepEqual(
    rConflict.suggestions.map(s => s.sceneId),
    ['s_locked_1', 's_locked_2'],
  )
})

test('silent visual scenes compute exact localDuration = visualDurationSec without depending on tailPadSec', async () => {
  const work = createVideoWork({
    title: '纯视觉过场时长测试',
    scenes: [
      createVideoScene({
        id: 's_spoken_1',
        tailPadSec: 0.4,
        lines: [createVideoLine({ id: 'l1', text: '先说第一句', durationSec: 2.6, pauseBeforeSec: 0.0 })],
      }),
      createVideoScene({
        id: 's_silent',
        templateId: 'chapter-divider',
        tailPadSec: 1.25, // Must be ignored for silent scenes!
        visualDurationSec: 3.6,
        lines: [],
      }),
      createVideoScene({
        id: 's_spoken_2',
        tailPadSec: 0.35,
        visualDurationSec: 5.0, // visual floor exceeds spoken span (2.0s) -> max(5.0, 2.0) + 0.35 = 5.35
        lines: [createVideoLine({ id: 'l2', text: '收尾一句', durationSec: 2.0, pauseBeforeSec: 0.0 })],
      }),
    ],
  })

  const timed = recomputeWorkTimeline(work)
  assert.equal(timed.scenes[0].localDuration, 3.0)
  assert.equal(timed.scenes[0].computedStartSec, 0)
  assert.equal(timed.scenes[0].computedEndSec, 3.0)

  assert.equal(timed.scenes[1].localDuration, 3.6)
  assert.equal(timed.scenes[1].computedStartSec, 3.0)
  assert.equal(timed.scenes[1].computedEndSec, 6.6)

  assert.equal(timed.scenes[2].localDuration, 5.35)
  assert.equal(timed.scenes[2].computedStartSec, 6.6)
  assert.equal(timed.scenes[2].computedEndSec, 11.95)

  // Also verify via synthesizeWorkAudio with a silent scene
  await withTempCacheDir(async cacheDir => {
    const mock = makeMiniMaxMockFetch()
    const res = await synthesizeWorkAudio(work, {
      cacheDir,
      ttsConfig: BASE_TTS_CONFIG,
      fetchImpl: mock.fetchImpl,
      probeDurationImpl: async filePath => {
        const txt = await readFile(filePath, 'utf8')
        return txt.includes('先说第一句') ? 2.6 : 2.0
      },
    })
    assert.equal(mock.calls.length, 2)
    assert.equal(res.work.scenes[1].localDuration, 3.6)
    assert.equal(res.work.scenes[1].computedStartSec, 3.0)
    assert.equal(res.work.scenes[1].computedEndSec, 6.6)
    assert.equal(res.stats.totalDurationSec, 11.95)
  })
})

test('src/video-timing.js stays pure JS with zero node:* imports', async () => {
  const timingPath = fileURLToPath(new URL('../src/video-timing.js', import.meta.url))
  const source = await readFile(timingPath, 'utf8')
  assert.doesNotMatch(source, /\bfrom\s+['"]node:/)
  assert.doesNotMatch(source, /\bimport\s*\(\s*['"]node:/)
})

test('evaluateDurationCalibration handles under-target tune-pauses (expand pauses) and suggest-trim (expand script)', () => {
  // 54s / 60s -> -10% -> tune-pauses expands ONLY unlocked pauses/pads
  const shortTuneWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's_locked',
        tailPadSec: 0.2,
        locks: { timing: true },
        lines: [createVideoLine({ id: 'l1', text: '锁定片头', durationSec: 19.8, pauseBeforeSec: 0 })], // 20s
      }),
      createVideoScene({
        id: 's_open',
        tailPadSec: 0.2,
        lines: [
          createVideoLine({ id: 'l2', text: '开放第一句', durationSec: 16.8, pauseBeforeSec: 0 }),
          createVideoLine({ id: 'l3', text: '开放第二句', durationSec: 17.0, pauseBeforeSec: 0 }),
        ], // 34s
      }),
    ],
  })
  const rShortTune = evaluateDurationCalibration(shortTuneWork)
  assert.equal(rShortTune.actualSec, 54)
  assert.equal(rShortTune.deviationRatio, -0.1)
  assert.equal(rShortTune.band, 'tune-pauses')
  assert.equal(rShortTune.adjustedWork.scenes[0].localDuration, 20)
  assert.ok(rShortTune.adjustedWork.scenes[1].localDuration > 34)

  // 45s / 60s -> -25% -> suggest-trim with action: 'expand'
  const shortExpandWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's_open_short',
        tailPadSec: 0,
        lines: [createVideoLine({ id: 'l1', text: '这段偏短的口播', durationSec: 45 })],
      }),
    ],
  })
  const rExpand = evaluateDurationCalibration(shortExpandWork)
  assert.equal(rExpand.band, 'suggest-trim')
  assert.equal(rExpand.suggestions.length, 1)
  assert.equal(rExpand.suggestions[0].action, 'expand')
  assert.ok(rExpand.suggestions[0].estimatedChars > 7)
})

test('estimateTtsCost deduplicates repeated lines and synthesizeWorkAudio honors force=true and empty groupId', async () => {
  await withTempCacheDir(async cacheDir => {
    const work = createVideoWork({
      scenes: [
        createVideoScene({
          id: 's1',
          lines: [
            createVideoLine({ id: 'l1', text: '重复的一句话' }), // 6 chars
            createVideoLine({ id: 'l2', text: '重复的一句话' }), // same hash -> hits cache on 2nd line
          ],
        }),
      ],
    })
    const noGroupConfig = { ...BASE_TTS_CONFIG, groupId: '', baseUrl: 'https://custom.minimaxi.test/v1/t2a_v2' }
    const est = await estimateTtsCost(work, { cacheDir, ttsConfig: noGroupConfig })
    assert.deepEqual(est, {
      totalLines: 2,
      totalChars: 12,
      cachedLines: 1,
      uncachedLines: 1,
      uncachedChars: 6,
    })

    const mock1 = makeMiniMaxMockFetch()
    const res1 = await synthesizeWorkAudio(work, {
      cacheDir,
      ttsConfig: noGroupConfig,
      fetchImpl: mock1.fetchImpl,
      probeDurationImpl: async () => 1.5,
    })
    assert.equal(mock1.calls.length, 1)
    assert.equal(mock1.calls[0].url, 'https://custom.minimaxi.test/v1/t2a_v2')
    assert.equal(res1.stats.synthesized, 1)
    assert.equal(res1.stats.cacheHits, 1)

    // force=true bypasses cache for all lines
    const mock2 = makeMiniMaxMockFetch()
    const res2 = await synthesizeWorkAudio(res1.work, {
      cacheDir,
      ttsConfig: noGroupConfig,
      fetchImpl: mock2.fetchImpl,
      probeDurationImpl: async () => 1.6,
      force: true,
    })
    assert.equal(mock2.calls.length, 2)
    assert.equal(res2.stats.synthesized, 2)
    assert.equal(res2.stats.cacheHits, 0)
  })
})

test('force=true still preserves locks.audio scenes, retains pinned TTS clip metadata, and keeps non-TTS recording scenes untouched', async () => {
  await withTempCacheDir(async cacheDir => {
    const work = createVideoWork({
      title: '锁定音频与真人录音保护测试',
      audioClips: [
        {
          id: 'clip_pinned_01',
          sceneId: 's_locked_tts',
          source: 'tts',
          assetId: 'pinned_audio_01',
          durationSec: 4.0,
          pinned: true,
          segments: [
            {
              lineId: 'l_locked',
              start: 0,
              end: 4.0,
              audioHash: 'pinned_hash_123',
              audioPath: join(cacheDir, 'pinned_audio_01.mp3'),
              stale: false,
            },
          ],
        },
        {
          id: 'clip_rec_01',
          sceneId: 's_recording',
          source: 'recording',
          assetId: 'rec_01',
          durationSec: 3.2,
          pinned: true,
          segments: [
            { lineId: 'l_rec', start: 0, end: 3.2, stale: false },
          ],
        },
      ],
      scenes: [
        createVideoScene({
          id: 's_locked_tts',
          tailPadSec: 0.2,
          locks: { audio: true },
          lines: [
            createVideoLine({
              id: 'l_locked',
              text: '这句虽然改了文案但音频已锁定固化',
              pauseBeforeSec: 0.3,
              audioHash: 'pinned_hash_123',
              audioPath: join(cacheDir, 'pinned_audio_01.mp3'),
              durationSec: 4.0,
            }),
          ],
        }),
        createVideoScene({
          id: 's_recording',
          tailPadSec: 0.3,
          locks: { audio: false },
          lines: [
            createVideoLine({
              id: 'l_rec',
              text: '这句是作者真人录音',
              audioPath: 'assets/rec_01.wav',
              durationSec: 3.2,
            }),
          ],
        }),
        createVideoScene({
          id: 's_unlocked_tts',
          tailPadSec: 0.2,
          lines: [createVideoLine({ id: 'l_open', text: '这句是开放重配的台词' })],
        }),
      ],
    })

    // estimateTtsCost should only count the unlocked TTS scene as uncached
    const est = await estimateTtsCost(work, { cacheDir, ttsConfig: BASE_TTS_CONFIG })
    assert.equal(est.totalLines, 3)
    assert.equal(est.cachedLines, 2)
    assert.equal(est.uncachedLines, 1)
    assert.equal(est.uncachedChars, '这句是开放重配的台词'.length)

    // Even with force=true, locked TTS scene and non-TTS recording scene must NOT be overwritten
    const mock = makeMiniMaxMockFetch()
    const res = await synthesizeWorkAudio(work, {
      cacheDir,
      ttsConfig: BASE_TTS_CONFIG,
      fetchImpl: mock.fetchImpl,
      probeDurationImpl: async () => 2.1,
      force: true,
    })

    assert.equal(mock.calls.length, 1)
    assert.equal(mock.calls[0].body.text, '这句是开放重配的台词')
    assert.equal(res.stats.synthesized, 1)
    assert.equal(res.stats.cacheHits, 0)

    // Locked scene audio preserved verbatim
    assert.equal(res.work.scenes[0].lines[0].audioHash, 'pinned_hash_123')
    assert.equal(res.work.scenes[0].lines[0].audioPath, join(cacheDir, 'pinned_audio_01.mp3'))
    assert.equal(res.work.scenes[0].lines[0].durationSec, 4.0)

    // Recording scene line and clip stay aligned & untouched
    assert.equal(res.work.scenes[1].lines[0].audioPath, 'assets/rec_01.wav')
    assert.equal(res.work.scenes[1].lines[0].durationSec, 3.2)

    // Pinned TTS clip preserves id, assetId, pinned=true, and updates segment start/end from timedWork
    const pinnedClip = res.audioClips.find(c => c.sceneId === 's_locked_tts')
    assert.ok(pinnedClip)
    assert.equal(pinnedClip.id, 'clip_pinned_01')
    assert.equal(pinnedClip.assetId, 'pinned_audio_01')
    assert.equal(pinnedClip.pinned, true)
    assert.equal(pinnedClip.segments[0].start, 0.3)
    assert.equal(pinnedClip.segments[0].end, 4.3)

    // Recording clip preserved alongside new unlocked TTS clip
    const recClip = res.audioClips.find(c => c.sceneId === 's_recording')
    assert.ok(recClip)
    assert.equal(recClip.source, 'recording')
    assert.equal(recClip.assetId, 'rec_01')
    const openClip = res.audioClips.find(c => c.sceneId === 's_unlocked_tts')
    assert.ok(openClip)
    assert.equal(openClip.source, 'tts')
    assert.equal(openClip.pinned, false)
  })
})

test('evaluateDurationCalibration detects lock-conflict for visually locked silent scenes and spoken visualDurationSec floors', () => {
  // All silent scenes visually locked totaling 66s vs 60s target (within 5%-15% band) -> must be lock-conflict, not no-op tune-pauses
  const silentLockedWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's_vis_1',
        lines: [],
        visualDurationSec: 36,
        locks: { visual: true },
      }),
      createVideoScene({
        id: 's_vis_2',
        lines: [],
        visualDurationSec: 30,
        locks: { visual: true },
      }),
    ],
  })
  const rSilentConflict = evaluateDurationCalibration(silentLockedWork)
  assert.equal(rSilentConflict.actualSec, 66)
  assert.equal(rSilentConflict.band, 'lock-conflict')
  assert.equal(rSilentConflict.adjustedWork, undefined)
  assert.deepEqual(
    rSilentConflict.suggestions.map(s => s.sceneId),
    ['s_vis_1', 's_vis_2'],
  )

  // Spoken scene with locks.visual=true and visualDurationSec > targetSec -> must be lock-conflict
  const spokenVisualFloorWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's_spoken_vis_locked',
        tailPadSec: 0.35,
        visualDurationSec: 65,
        locks: { visual: true },
        lines: [createVideoLine({ id: 'l1', text: '短旁白配长锁定动画', durationSec: 12 })],
      }),
    ],
  })
  const rSpokenVisConflict = evaluateDurationCalibration(spokenVisualFloorWork)
  assert.equal(rSpokenVisConflict.actualSec, 65.35)
  assert.equal(rSpokenVisConflict.band, 'lock-conflict')
  assert.equal(rSpokenVisConflict.adjustedWork, undefined)
  assert.deepEqual(
    rSpokenVisConflict.suggestions.map(s => s.sceneId),
    ['s_spoken_vis_locked'],
  )

  // Silent scene with locks.script=true (but visual unlocked) should not add tailMin or falsely trigger lock-conflict
  const silentScriptLockWork = createVideoWork({
    brief: { targetDurationSec: 60 },
    scenes: [
      createVideoScene({
        id: 's_silent_script_only',
        lines: [],
        visualDurationSec: 66,
        locks: { script: true, visual: false },
      }),
    ],
  })
  const rSilentTune = evaluateDurationCalibration(silentScriptLockWork)
  assert.equal(rSilentTune.band, 'tune-pauses')
  assert.equal(rSilentTune.adjustedWork.scenes[0].localDuration, 60)
})
