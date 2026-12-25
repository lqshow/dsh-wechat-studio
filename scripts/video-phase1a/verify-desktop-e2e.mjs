#!/usr/bin/env node
// Phase 1A 桌面端渲染器 Technical Smoke 验证脚本（独立重型脚本，不纳入默认 npm test）。
// 注意：本脚本使用合成 sync-beep 音频进行工程冒烟验证，仅输出 "Technical Smoke PASS"，
// 绝不替代 Phase 1A Final Acceptance（真实文章 + 真实 MiniMax TTS ~60s 端到端验收）。
import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { renderVideoWorkDesktop } from '../../src/video-desktop-render.js'
import { synthesizeWorkAudio } from '../../src/video-tts.js'
import { VideoWorkStore } from '../../src/video-work-store.js'
import { findFfmpeg } from '../../src/xhs-cli-export.js'
import { verifyOutputVideo } from '../video-phase0/desktop-render.mjs'
import { PHASE0_THRESHOLDS, evaluateThresholds } from '../video-phase0/env-preflight.mjs'
import { createPhase0Fixture, generateSyncBeepWav } from '../video-phase0/fixture.mjs'

const execFileAsync = promisify(execFile)

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

function arraysEqual(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i])
}

function roundTo(value, digits = 4) {
  const factor = 10 ** digits
  return Math.round(Number(value) * factor) / factor
}

function isPidDead(pid) {
  try {
    process.kill(pid, 0)
    return false
  } catch (err) {
    return err?.code === 'ESRCH'
  }
}

async function pathExists(targetPath) {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

function decodePngDataUri(dataUri) {
  const prefix = 'data:image/png;base64,'
  if (!String(dataUri || '').startsWith(prefix)) {
    throw new Error('Invalid PNG data URI')
  }
  return Buffer.from(dataUri.slice(prefix.length), 'base64')
}

async function encodeSyntheticMp3(ffmpegPath, tempDir, name, { durationSec, pulseAtSec = null }) {
  const wavPath = join(tempDir, `${name}.wav`)
  const mp3Path = join(tempDir, `${name}.mp3`)
  const wavBytes = generateSyncBeepWav({
    durationSec,
    sampleRate: 44100,
    markerTimesSec: pulseAtSec !== null ? [pulseAtSec] : [],
  })
  await writeFile(wavPath, wavBytes)
  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-i', wavPath,
      '-c:a', 'libmp3lame',
      '-b:a', '128k',
      '-ar', '44100',
      '-ac', '1',
      mp3Path,
    ],
    { timeout: 30000 },
  )
  return await readFile(mp3Path)
}

function computeExpectedGlobalMarkersFromWork(work, fps = 24) {
  const markers = []
  let cumulativeFrames = 0
  for (const scene of work.scenes) {
    const rawDuration = Number(scene.localDuration) || 0
    const lastLineEnd = Array.isArray(scene.lines) && scene.lines.length > 0
      ? Math.max(0, ...scene.lines.map(l => Number(l?.endLocalSec) || 0))
      : 0
    const sceneFrames = Math.max(1, Math.round(rawDuration * fps), Math.ceil(lastLineEnd * fps - 1e-6))
    const sceneStartSec = cumulativeFrames / fps
    const localMarkers = Array.isArray(scene.syncMarkersLocalSec) ? scene.syncMarkersLocalSec : []
    for (const localSec of localMarkers) {
      markers.push(roundTo(sceneStartSec + Number(localSec), 6))
    }
    cumulativeFrames += sceneFrames
  }
  return markers
}

function computeSceneVideoStartSec(work, targetSceneId, fps = 24) {
  let cumulativeFrames = 0
  for (const scene of work.scenes) {
    if (scene.id === targetSceneId) {
      return cumulativeFrames / fps
    }
    const rawDuration = Number(scene.localDuration) || 0
    const lastLineEnd = Array.isArray(scene.lines) && scene.lines.length > 0
      ? Math.max(0, ...scene.lines.map(l => Number(l?.endLocalSec) || 0))
      : 0
    const sceneFrames = Math.max(1, Math.round(rawDuration * fps), Math.ceil(lastLineEnd * fps - 1e-6))
    cumulativeFrames += sceneFrames
  }
  throw new Error(`Scene ${targetSceneId} not found`)
}

async function extractSingleFrameRgb(ffmpegPath, mp4Path, frameIndex, width, height) {
  const { stdout } = await execFileAsync(
    ffmpegPath,
    [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', mp4Path,
      '-vf', `select=eq(n\\,${frameIndex})`,
      '-vframes', '1',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      'pipe:1',
    ],
    {
      encoding: 'buffer',
      maxBuffer: width * height * 3 + 1024 * 1024,
      timeout: 30000,
    },
  )
  const expectedBytes = width * height * 3
  if (stdout.length !== expectedBytes) {
    throw new Error(`Extracted RGB frame size mismatch for ${mp4Path} frame ${frameIndex}: got ${stdout.length}, expected ${expectedBytes}`)
  }
  return stdout
}

function diffRgbRegion(bufA, bufB, width, height, { yStartRatio = 0, yEndRatio = 1, channelDiffThreshold = 16 } = {}) {
  const yStart = Math.max(0, Math.floor(height * yStartRatio))
  const yEnd = Math.min(height, Math.ceil(height * yEndRatio))
  let diffPixels = 0
  let totalPixels = 0
  let sumAbsDiff = 0

  for (let y = yStart; y < yEnd; y += 1) {
    const rowOffset = y * width * 3
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x * 3
      const dr = Math.abs(bufA[idx] - bufB[idx])
      const dg = Math.abs(bufA[idx + 1] - bufB[idx + 1])
      const db = Math.abs(bufA[idx + 2] - bufB[idx + 2])
      const maxDiff = Math.max(dr, dg, db)
      sumAbsDiff += (dr + dg + db) / 3
      if (maxDiff >= channelDiffThreshold) {
        diffPixels += 1
      }
      totalPixels += 1
    }
  }

  return {
    diffPixels,
    totalPixels,
    diffRatio: totalPixels > 0 ? roundTo(diffPixels / totalPixels, 5) : 0,
    meanAbsDiff: totalPixels > 0 ? roundTo(sumAbsDiff / totalPixels, 3) : 0,
  }
}

function buildFourBlockSmokeWork(workId) {
  return {
    workId,
    title: 'Phase 1A 桌面端渲染技术冒烟样片',
    aspectRatio: '3:4',
    stylePackId: 'storm-retro',
    brief: {
      angle: '单镜缓存与全新字幕叠加层确定性验证',
      targetDurationSec: 12,
      cta: '评论区聊聊你最想自动化的视频环节',
    },
    facts: [
      {
        id: 'fact_bench',
        claim: '8192 卡实测吞吐较早期版本提升 285%',
        scopeCondition: 'Technical Smoke 合成样本',
        sourceQuote: '合成基准折线图样本',
        assetIds: ['article_bench_png'],
        locked: true,
      },
    ],
    scenes: [
      {
        id: 's01_hook',
        templateId: 'hook-hero',
        templateVersion: '1.0',
        role: 'HOOK',
        factIds: [],
        headline: '从 29B 到 285B：算力效率实测跃迁',
        props: {
          kicker: 'STORM-RETRO SMOKE',
          subline: '四积木全链路单镜缓存与音画同步验证',
          metric: { label: '实测吞吐提升', from: 0, to: 285, unit: '%' },
        },
        lines: [
          {
            id: 'line_s1_1',
            text: '从 29B 到 285B，这次实测吞吐翻了近三倍。',
            ttsText: '从二十九B到两百八十五B，这次实测吞吐翻了近三倍。',
            highlight: '三倍',
            pauseBeforeSec: 0.2,
          },
        ],
        tailPadSec: 0.35,
        syncMarkersLocalSec: [0.5],
      },
      {
        id: 's02_evidence',
        templateId: 'media-focus',
        templateVersion: '1.0',
        role: 'EVIDENCE',
        factIds: ['fact_bench'],
        headline: '原稿实测截图：吞吐曲线持续走高',
        props: {
          mediaRef: 'article_bench_png',
          caption: '固化自作品目录 assets/ 的实测基准图',
          callout: '原稿证据',
          highlightBox: { x: 0.08, y: 0.35, w: 0.84, h: 0.45, label: '核心区间' },
        },
        lines: [
          {
            id: 'line_s2_1',
            text: '先看文章里的真实基准折线图，吞吐曲线一路走高。',
            ttsText: '先看文章里的真实基准折线图，吞吐曲线一路走高。',
            highlight: '基准折线图',
            pauseBeforeSec: 0.25,
          },
          {
            id: 'line_s2_2',
            text: '而且显存水位几乎没有毛刺，稳得不像早期版本。',
            ttsText: '而且显存水位几乎没有毛刺，稳得不像早期版本。',
            highlight: '显存水位',
            pauseBeforeSec: 0.15,
          },
        ],
        tailPadSec: 0.35,
        syncMarkersLocalSec: [0.5],
      },
      {
        id: 's03_compare',
        templateId: 'compare-split',
        templateVersion: '1.0',
        role: 'COMPARE',
        factIds: [],
        headline: '整片重绘 vs 单镜缓存加独立字幕层',
        props: {
          leftTitle: '传统整片重绘',
          leftPoints: ['改一句字幕就得全片重渲染', '反复等待拖慢成片节奏'],
          rightTitle: '单镜缓存 + 独立字幕层',
          rightPoints: ['未改镜头 100% 命中磁盘缓存', '字幕每次全新叠加绝不过期'],
          verdict: '单镜改稿速度显著提升',
        },
        lines: [
          {
            id: 'line_s3_1',
            text: '传统方案改一句字幕就得全片重渲，非常耗时。',
            ttsText: '传统方案改一句字幕就得全片重渲，非常耗时。',
            highlight: '全片重渲',
            pauseBeforeSec: 0.2,
          },
          {
            id: 'line_s3_2',
            text: '现在单镜缓存加独立字幕层，改字只要几秒钟。',
            ttsText: '现在单镜缓存加独立字幕层，改字只要几秒钟。',
            highlight: '独立字幕层',
            pauseBeforeSec: 0.1,
          },
        ],
        tailPadSec: 0.35,
        syncMarkersLocalSec: [0.5],
      },
      {
        id: 's04_outro',
        templateId: 'quote-outro',
        templateVersion: '1.0',
        role: 'OUTRO',
        factIds: [],
        headline: '好工具把重复等待清零，把时间还给内容判断。',
        props: {
          quote: '好工具把重复等待清零，把时间还给内容判断。',
          authorNote: 'Phase 1A Technical Smoke',
          cta: '评论区聊聊你最想自动化的视频环节',
          badges: ['单镜缓存', '独立字幕', '零漂移合成'],
        },
        lines: [
          {
            id: 'line_s4_1',
            text: '把重复等待清零，把时间还给内容判断。',
            ttsText: '把重复等待清零，把时间还给内容判断。',
            highlight: '内容判断',
            pauseBeforeSec: 0.2,
          },
        ],
        tailPadSec: 0.35,
        syncMarkersLocalSec: [0.5],
      },
    ],
  }
}

export async function runDesktopPhase1aTechnicalSmoke() {
  const ffmpegPath = await findFfmpeg()
  if (!ffmpegPath) {
    throw new Error('No local FFmpeg binary found')
  }

  const workRoot = await mkdtemp(join(tmpdir(), 'wechat-studio-phase1a-smoke-'))
  const audioTempDir = join(workRoot, 'synth-audio-src')
  const store = new VideoWorkStore(workRoot)

  const report = {
    ok: false,
    verdict: 'Technical Smoke FAIL',
    acceptanceNotice: 'Synthetic WAV Technical Smoke ONLY — does NOT substitute for Phase 1A Final Acceptance (real article + real MiniMax TTS ~60s E2E).',
    checks: {
      fourBlockRenderAndSync: null,
      singleSceneEditCache: null,
      subtitleOnlyRebuild: null,
      abortSafety: null,
    },
    thresholds: null,
    errors: [],
  }

  try {
    await mkdir(audioTempDir, { recursive: true })

    // 1. 构建作品并固化原稿 PNG 截图至 video_works/<workId>/assets/
    const workId = 'vid_smoke1a0001'
    const baseSpec = buildFourBlockSmokeWork(workId)
    await store.create(baseSpec)

    const phase0Fixture = createPhase0Fixture({ durationSec: 10 })
    const screenshotBytes = decodePngDataUri(phase0Fixture.assets.screenshot.dataUri)
    await store.materializeAsset(workId, {
      id: 'article_bench_png',
      kind: 'image',
      ext: 'png',
      bytes: screenshotBytes,
      sourceType: 'article-screenshot',
      sourceOrigin: 'phase1a-technical-smoke',
    })

    // 2. 为 6 句口播生成合成 sync-beep MP3（每个镜头首句在 localT=0.500s 精准落脉冲）
    const audioSpecByTtsText = new Map([
      ['从二十九B到两百八十五B，这次实测吞吐翻了近三倍。', { name: 's1_l1', durationSec: 2.45, pulseAtSec: 0.3 }],
      ['先看文章里的真实基准折线图，吞吐曲线一路走高。', { name: 's2_l1', durationSec: 1.55, pulseAtSec: 0.25 }],
      ['而且显存水位几乎没有毛刺，稳得不像早期版本。', { name: 's2_l2', durationSec: 1.2, pulseAtSec: null }],
      ['传统方案改一句字幕就得全片重渲，非常耗时。', { name: 's3_l1', durationSec: 1.25, pulseAtSec: 0.3 }],
      ['现在单镜缓存加独立字幕层，改字只要几秒钟。', { name: 's3_l2', durationSec: 1.1, pulseAtSec: null }],
      ['把重复等待清零，把时间还给内容判断。', { name: 's4_l1', durationSec: 1.95, pulseAtSec: 0.3 }],
    ])

    const mp3HexByTtsText = new Map()
    for (const [ttsText, spec] of audioSpecByTtsText.entries()) {
      const mp3Buf = await encodeSyntheticMp3(ffmpegPath, audioTempDir, spec.name, spec)
      mp3HexByTtsText.set(ttsText, mp3Buf.toString('hex'))
    }

    const mockTtsConfig = {
      provider: 'minimax',
      apiKey: 'smoke-synthetic-key',
      groupId: 'smoke-group',
      model: 'speech-2.8-hd',
      voiceId: 'smoke-voice',
      speed: 1.0,
    }

    let ttsFetchCalls = 0
    const mockFetch = async (_url, opts) => {
      ttsFetchCalls += 1
      const body = JSON.parse(opts.body)
      const hex = mp3HexByTtsText.get(body.text)
      if (!hex) {
        throw new Error(`Unexpected TTS text in smoke fetch: ${body.text}`)
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            base_resp: { status_code: 0, status_msg: 'ok' },
            data: { audio: hex },
          }
        },
      }
    }

    let currentWork = await store.get(workId)
    // 透传 syncMarkersLocalSec（createVideoScene 只保留领域核心字段，冒烟同步验证在此附加）
    for (let i = 0; i < currentWork.scenes.length; i += 1) {
      currentWork.scenes[i].syncMarkersLocalSec = [0.5]
    }

    const ttsInitRes = await synthesizeWorkAudio(currentWork, {
      cacheDir: store.cacheDirFor(workId),
      ttsConfig: mockTtsConfig,
      fetchImpl: mockFetch,
    })
    assertCondition(ttsFetchCalls === 6, `Expected 6 initial synthetic TTS fetches, got ${ttsFetchCalls}`)
    assertCondition(ttsInitRes.stats.synthesized === 6, `Expected 6 synthesized lines, got ${ttsInitRes.stats.synthesized}`)
    currentWork = ttsInitRes.work

    // =========================================================================
    // Verification 1: 4-block storm-retro render + materialized PNG + sync-beep
    // =========================================================================
    const outDir1 = join(workRoot, 'out-1-initial')
    const render1 = await renderVideoWorkDesktop({
      work: currentWork,
      store,
      outDir: outDir1,
      showSubtitles: true,
      showSyncMarker: true,
    })

    const expectedMarkers1 = computeExpectedGlobalMarkersFromWork(currentWork, 24)
    const verify1 = await verifyOutputVideo({
      mp4Path: render1.mp4Path,
      expectedFrames: render1.frameCount,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers1,
      fps: 24,
      ffmpegPath,
    })

    assertCondition(await pathExists(render1.cleanMp4Path), `Missing cleanMp4Path: ${render1.cleanMp4Path}`)
    assertCondition(arraysEqual(render1.cacheHits, []), `Initial render should have 0 cacheHits, got ${JSON.stringify(render1.cacheHits)}`)
    assertCondition(
      arraysEqual(render1.cacheMisses, ['s01_hook', 's02_evidence', 's03_compare', 's04_outro']),
      `Initial render cacheMisses mismatch: ${JSON.stringify(render1.cacheMisses)}`,
    )
    assertCondition(verify1.ok, `Check 1 verifyOutputVideo failed: ${verify1.errors.join('; ')}`)
    assertCondition(verify1.maxAvSyncFrames <= 1, `Check 1 maxAvSyncFrames ${verify1.maxAvSyncFrames} > 1`)
    assertCondition(verify1.videoCodec === 'h264' && verify1.audioCodec === 'aac', `Unexpected codecs: ${verify1.videoCodec}/${verify1.audioCodec}`)

    const thresholdRows = evaluateThresholds(
      {
        browserTreePeakRssMb10s: render1.browserTreePeakRssMb,
        ffmpegPeakRssMb10s: render1.ffmpegPeakRssMb,
        avSyncMaxErrorFrames: verify1.maxAvSyncFrames,
      },
      PHASE0_THRESHOLDS,
    )
    const failedThresholds = thresholdRows.filter(row => row.status === 'FAIL')
    assertCondition(failedThresholds.length === 0, `Threshold failures: ${JSON.stringify(failedThresholds)}`)
    report.thresholds = thresholdRows

    report.checks.fourBlockRenderAndSync = {
      ok: true,
      frameCount: render1.frameCount,
      durationSec: render1.durationSec,
      cacheHits: render1.cacheHits,
      cacheMisses: render1.cacheMisses,
      subtitleOverlayCount: render1.subtitleOverlayCount,
      renderMs: render1.renderMs,
      muxMs: render1.muxMs,
      browserTreePeakRssMb: render1.browserTreePeakRssMb,
      ffmpegPeakRssMb: render1.ffmpegPeakRssMb,
      maxAvSyncFrames: verify1.maxAvSyncFrames,
      videoCodec: verify1.videoCodec,
      audioCodec: verify1.audioCodec,
      expectedMarkers: expectedMarkers1,
      detectedAudioMarkersSec: verify1.detectedAudioMarkersSec,
      detectedVisualMarkersSec: verify1.detectedVisualMarkersSec,
    }

    // =========================================================================
    // Verification 2: Single-scene edit hits 100% cache on untouched scenes
    // =========================================================================
    const singleEditWork = structuredClone(currentWork)
    singleEditWork.scenes[0].headline = '从 29B 到 285B：单镜改稿缓存实测'
    const outDir2 = join(workRoot, 'out-2-single-scene-edit')
    const render2 = await renderVideoWorkDesktop({
      work: singleEditWork,
      store,
      outDir: outDir2,
      showSubtitles: true,
      showSyncMarker: true,
    })

    assertCondition(
      arraysEqual(render2.cacheHits, ['s02_evidence', 's03_compare', 's04_outro']),
      `Check 2 expected 100% cache hit on untouched scenes, got hits=${JSON.stringify(render2.cacheHits)}`,
    )
    assertCondition(
      arraysEqual(render2.cacheMisses, ['s01_hook']),
      `Check 2 expected only s01_hook cache miss, got misses=${JSON.stringify(render2.cacheMisses)}`,
    )
    const verify2 = await verifyOutputVideo({
      mp4Path: render2.mp4Path,
      expectedFrames: render2.frameCount,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: computeExpectedGlobalMarkersFromWork(singleEditWork, 24),
      fps: 24,
      ffmpegPath,
    })
    assertCondition(verify2.ok, `Check 2 verifyOutputVideo failed: ${verify2.errors.join('; ')}`)

    report.checks.singleSceneEditCache = {
      ok: true,
      cacheHits: render2.cacheHits,
      cacheMisses: render2.cacheMisses,
      renderedFrames: render2.renderedFrames,
      renderMs: render2.renderMs,
      muxMs: render2.muxMs,
      maxAvSyncFrames: verify2.maxAvSyncFrames,
    }

    // =========================================================================
    // Verification 3: Subtitle-only edit (Review Focus #5)
    // Edit ONLY line.text on Scene 2 (ttsText & clean visual untouched):
    // -> 100% clean-scene cache hit, 0 new TTS calls, fresh video.mp4 subtitle differs!
    // =========================================================================
    const subtitleOnlyWork = structuredClone(singleEditWork)
    subtitleOnlyWork.scenes[1].lines[0].text = '【全新字幕校验】八千卡集群实测吞吐一路飙升，拒绝过期缓存！'
    subtitleOnlyWork.scenes[1].lines[0].highlight = '全新字幕校验'

    let subtitleEditTtsFetchCalls = 0
    const spyNoNetworkFetch = async () => {
      subtitleEditTtsFetchCalls += 1
      throw new Error('Subtitle-only edit MUST NOT invoke TTS network synthesis')
    }

    const ttsResAfterSubEdit = await synthesizeWorkAudio(subtitleOnlyWork, {
      cacheDir: store.cacheDirFor(workId),
      ttsConfig: mockTtsConfig,
      fetchImpl: spyNoNetworkFetch,
    })
    assertCondition(subtitleEditTtsFetchCalls === 0, `Expected 0 new TTS fetch calls, got ${subtitleEditTtsFetchCalls}`)
    assertCondition(ttsResAfterSubEdit.stats.synthesized === 0, `Expected 0 newly synthesized lines, got ${ttsResAfterSubEdit.stats.synthesized}`)
    assertCondition(ttsResAfterSubEdit.stats.cacheHits === 6, `Expected 6 TTS cache hits, got ${ttsResAfterSubEdit.stats.cacheHits}`)

    const outDir3 = join(workRoot, 'out-3-subtitle-only')
    const render3 = await renderVideoWorkDesktop({
      work: ttsResAfterSubEdit.work,
      store,
      outDir: outDir3,
      showSubtitles: true,
      showSyncMarker: true,
    })

    assertCondition(
      arraysEqual(render3.cacheHits, ['s01_hook', 's02_evidence', 's03_compare', 's04_outro']),
      `Check 3 expected 100% clean-scene cache hit, got hits=${JSON.stringify(render3.cacheHits)}`,
    )
    assertCondition(
      arraysEqual(render3.cacheMisses, []),
      `Check 3 expected 0 clean-scene cache misses, got misses=${JSON.stringify(render3.cacheMisses)}`,
    )
    assertCondition(render3.renderedFrames === 0, `Check 3 expected 0 clean scene frames rendered, got ${render3.renderedFrames}`)

    const verify3 = await verifyOutputVideo({
      mp4Path: render3.mp4Path,
      expectedFrames: render3.frameCount,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: computeExpectedGlobalMarkersFromWork(ttsResAfterSubEdit.work, 24),
      fps: 24,
      ffmpegPath,
    })
    assertCondition(verify3.ok, `Check 3 verifyOutputVideo failed: ${verify3.errors.join('; ')}`)

    // 抽取 Scene 2 Line 1 中点帧，像素对比 render2 vs render3 的字幕区域与干净底片
    const scene2StartSec = computeSceneVideoStartSec(ttsResAfterSubEdit.work, 's02_evidence', 24)
    const s2Line1 = ttsResAfterSubEdit.work.scenes[1].lines[0]
    const sampleGlobalSec = scene2StartSec + (s2Line1.startLocalSec + s2Line1.endLocalSec) / 2
    const sampleFrameIdx = Math.min(render3.frameCount - 1, Math.max(0, Math.round(sampleGlobalSec * 24)))

    const [prevFrameRgb, nextFrameRgb, prevCleanRgb, nextCleanRgb] = await Promise.all([
      extractSingleFrameRgb(ffmpegPath, render2.mp4Path, sampleFrameIdx, 1080, 1440),
      extractSingleFrameRgb(ffmpegPath, render3.mp4Path, sampleFrameIdx, 1080, 1440),
      extractSingleFrameRgb(ffmpegPath, render2.cleanMp4Path, sampleFrameIdx, 1080, 1440),
      extractSingleFrameRgb(ffmpegPath, render3.cleanMp4Path, sampleFrameIdx, 1080, 1440),
    ])

    const subtitleBandDiff = diffRgbRegion(prevFrameRgb, nextFrameRgb, 1080, 1440, {
      yStartRatio: 0.70,
      yEndRatio: 0.90,
      channelDiffThreshold: 16,
    })
    const upperVisualDiff = diffRgbRegion(prevFrameRgb, nextFrameRgb, 1080, 1440, {
      yStartRatio: 0.0,
      yEndRatio: 0.65,
      channelDiffThreshold: 16,
    })
    const cleanMasterDiff = diffRgbRegion(prevCleanRgb, nextCleanRgb, 1080, 1440, {
      yStartRatio: 0.0,
      yEndRatio: 1.0,
      channelDiffThreshold: 16,
    })

    assertCondition(
      subtitleBandDiff.diffPixels >= 500,
      `Check 3 subtitle frame did NOT visibly change after line.text edit (diffPixels=${subtitleBandDiff.diffPixels})`,
    )
    assertCondition(
      cleanMasterDiff.diffPixels === 0,
      `Check 3 clean master video unexpectedly changed on subtitle-only edit (cleanDiffPixels=${cleanMasterDiff.diffPixels})`,
    )

    report.checks.subtitleOnlyRebuild = {
      ok: true,
      cacheHits: render3.cacheHits,
      cacheMisses: render3.cacheMisses,
      renderedFrames: render3.renderedFrames,
      newTtsFetchCalls: subtitleEditTtsFetchCalls,
      ttsSynthesized: ttsResAfterSubEdit.stats.synthesized,
      ttsCacheHits: ttsResAfterSubEdit.stats.cacheHits,
      sampleFrameIdx,
      sampleGlobalSec: roundTo(sampleGlobalSec, 3),
      subtitleBandDiff,
      upperVisualDiff,
      cleanMasterDiff,
      renderMs: render3.renderMs,
      muxMs: render3.muxMs,
      maxAvSyncFrames: verify3.maxAvSyncFrames,
    }

    // =========================================================================
    // Verification 4: Mid-render AbortController.abort() kills PIDs & temp dirs
    // =========================================================================
    const abortWorkId = 'vid_smoke1abort1'
    const abortSpec = buildFourBlockSmokeWork(abortWorkId)
    await store.create(abortSpec)
    await store.materializeAsset(abortWorkId, {
      id: 'article_bench_png',
      kind: 'image',
      ext: 'png',
      bytes: screenshotBytes,
      sourceType: 'article-screenshot',
      sourceOrigin: 'phase1a-abort-smoke',
    })
    const abortWork = await store.get(abortWorkId)
    for (const scene of abortWork.scenes) {
      scene.visualDurationSec = 2.0
    }

    const abortOutDir = join(workRoot, 'out-4-abort')
    const abortController = new AbortController()
    let abortErr = null
    let abortedAtFrame = null

    try {
      await renderVideoWorkDesktop({
        work: abortWork,
        store,
        outDir: abortOutDir,
        showSubtitles: true,
        signal: abortController.signal,
        onProgress: (info) => {
          if (info.phase === 'scene' && info.renderedFrames === 8 && !abortController.signal.aborted) {
            abortedAtFrame = info.renderedFrames
            abortController.abort()
          }
        },
      })
    } catch (err) {
      abortErr = err
    }

    assertCondition(abortErr !== null, 'Check 4 abort unexpectedly succeeded instead of rejecting')
    assertCondition(abortErr.name === 'AbortError', `Check 4 expected AbortError, got ${abortErr.name}: ${abortErr.message}`)
    const killedPids = Array.isArray(abortErr.killedPids) ? abortErr.killedPids : []
    assertCondition(killedPids.length >= 2, `Check 4 expected >=2 killed PIDs (Chrome + FFmpeg), got ${JSON.stringify(killedPids)}`)
    const alivePids = killedPids.filter(pid => !isPidDead(pid))
    assertCondition(alivePids.length === 0, `Check 4 leaked alive PIDs: ${JSON.stringify(alivePids)}`)
    const tempDirStillExists = abortErr.tempDir ? await pathExists(abortErr.tempDir) : false
    assertCondition(!tempDirStillExists, `Check 4 tempDir still exists: ${abortErr.tempDir}`)
    const abortSceneEntries = await readdir(join(store.cacheDirFor(abortWorkId), 'scenes')).catch(() => [])
    const partialEntries = abortSceneEntries.filter(name => /tmp|partial/i.test(name))
    assertCondition(partialEntries.length === 0, `Check 4 partial scene files leaked: ${JSON.stringify(partialEntries)}`)
    const abortVideoExists = await pathExists(join(abortOutDir, 'video.mp4'))
    const abortCleanExists = await pathExists(join(abortOutDir, 'video_clean.mp4'))
    assertCondition(!abortVideoExists && !abortCleanExists, 'Check 4 partial export files should not exist after abort')

    report.checks.abortSafety = {
      ok: true,
      abortedAtFrame,
      errorName: abortErr.name,
      killedPids,
      alivePidCount: alivePids.length,
      tempDirRemoved: !tempDirStillExists,
      partialSceneEntries: partialEntries,
      outputFilesExist: abortVideoExists || abortCleanExists,
    }

    report.ok = true
    report.verdict = 'Technical Smoke PASS'
  } catch (err) {
    report.ok = false
    report.verdict = 'Technical Smoke FAIL'
    report.errors.push(err?.message || String(err))
  } finally {
    await rm(workRoot, { recursive: true, force: true }).catch(() => {})
  }

  return report
}

const isMainModule = process.argv[1]
  ? import.meta.url === pathToFileURL(resolve(process.argv[1])).href
  : false

if (isMainModule) {
  runDesktopPhase1aTechnicalSmoke()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2))
      if (!report.ok) {
        process.exitCode = 1
      }
    })
    .catch((err) => {
      console.error(JSON.stringify({
        ok: false,
        verdict: 'Technical Smoke FAIL',
        errors: [err?.message || String(err)],
      }, null, 2))
      process.exitCode = 1
    })
}
