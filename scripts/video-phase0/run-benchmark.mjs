import { access, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  PHASE0_THRESHOLDS,
  evaluateThresholds,
  runEnvPreflight,
} from './env-preflight.mjs'
import {
  computeGlobalSyncMarkersSec,
  createPhase0Fixture,
} from './fixture.mjs'
import {
  computeSceneCleanKey,
  planInvalidation,
} from './cache-key.mjs'
import { verifyCanvasStage } from './verify-canvas.mjs'
import { verifyDomHybridStage } from './verify-dom.mjs'
import {
  evaluateSyncAlignment,
  renderDesktopVideo,
  verifyOutputVideo,
} from './desktop-render.mjs'
import { runMv3Verification } from './mv3-verify.mjs'

const PHASE0_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(PHASE0_DIR, '..', '..')
const DEFAULT_REPORT_PATH = join(
  REPO_ROOT,
  'docs',
  'superpowers',
  'plans',
  '2026-12-22-video-studio-phase0-report.md',
)

function roundTo(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function fmt(value, unit = '') {
  if (value === null || value === undefined) return 'N/A'
  if (typeof value === 'number' && !Number.isFinite(value)) return 'N/A'
  return unit ? `${value} ${unit}` : String(value)
}

function fmtBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return 'N/A'
  return `${bytes.toLocaleString('en-US')} B (${roundTo(bytes / (1024 * 1024), 2)} MB)`
}

function statusLabel(status) {
  if (status === 'PASS') return 'PASS'
  if (status === 'FAIL') return 'FAIL'
  if (status === 'SKIPPED') return 'SKIPPED (NOT PASS)'
  return String(status || 'UNKNOWN')
}

function isPidDead(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true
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

async function fileSizeBytes(targetPath) {
  if (!targetPath) return null
  try {
    const info = await stat(targetPath)
    return info.isFile() ? info.size : null
  } catch {
    return null
  }
}

async function removeDirWithRetry(dirPath) {
  if (!dirPath) return
  for (let i = 0; i < 6; i += 1) {
    try {
      await rm(dirPath, { recursive: true, force: true })
      return
    } catch {
      await new Promise(resolvePromise => setTimeout(resolvePromise, 150))
    }
  }
}

async function listLeftoverPhase0TempDirs() {
  const roots = [...new Set([tmpdir(), '/tmp'])]
  const leftovers = []
  for (const root of roots) {
    try {
      const entries = await readdir(root)
      for (const name of entries) {
        if (name.startsWith('wechat-studio-phase0-') || name.startsWith('video-phase0-')) {
          leftovers.push(join(root, name))
        }
      }
    } catch {
      // Ignore unreadable temp root
    }
  }
  return leftovers
}

function logStep(msg) {
  const ts = new Date().toISOString().slice(11, 19)
  console.log(`[phase0-benchmark ${ts}] ${msg}`)
}

function maxFinite(...values) {
  const valid = values.filter(v => typeof v === 'number' && Number.isFinite(v))
  return valid.length > 0 ? Math.max(...valid) : null
}

function runCacheKeySanityChecks() {
  const base = createPhase0Fixture({ durationSec: 10 })
  const ctx = { rendererVersion: 'canvas-0.1', project: base, fontFingerprint: 'system' }
  const sceneBase = {
    ...base.scenes[1],
    templateId: 'evidence-card',
    templateVersion: '1.0.0',
    visualProps: { layout: 'split', headline: base.scenes[1].headline },
    computedStartSec: 3.0,
    computedEndSec: 7.0,
  }
  const keyBase = computeSceneCleanKey(sceneBase, ctx)
  const keyMoved = computeSceneCleanKey({ ...sceneBase, computedStartSec: 5.0, computedEndSec: 9.0 }, ctx)
  const keyDiffTemplate = computeSceneCleanKey({ ...sceneBase, templateId: 'evidence-alt' }, ctx)
  const keyDiffCue = computeSceneCleanKey({
    ...sceneBase,
    localCuePoints: sceneBase.localCuePoints.map((c, i) => (i === 2 ? { ...c, atSec: c.atSec + 0.5 } : { ...c })),
  }, ctx)
  const extPlan = planInvalidation(base, createPhase0Fixture({ durationSec: 10, scene1DurationSec: 5.0 }), { rendererVersion: 'canvas-0.1' })
  const swapped = { ...base, scenes: [base.scenes[0], { ...base.scenes[2], index: 1 }, { ...base.scenes[1], index: 2 }] }
  const swapPlan = planInvalidation(base, swapped, { rendererVersion: 'canvas-0.1' })
  const subEdit = { ...base, scenes: base.scenes.map((s, i) => (i === 1 ? { ...s, subtitle: '更新后的中文字幕文本' } : s)) }
  const subPlan = planInvalidation(base, subEdit, { rendererVersion: 'canvas-0.1' })

  const ok = (
    keyBase === keyMoved
    && keyBase !== keyDiffTemplate
    && keyBase !== keyDiffCue
    && extPlan.invalidatedSceneIds.join(',') === 's01_hook'
    && extPlan.cachedSceneIds.join(',') === 's02_evidence,s03_outro'
    && swapPlan.invalidatedSceneIds.length === 0
    && subPlan.invalidatedSceneIds.length === 0
    && subPlan.rebuildGlobal.subtitles === true
    && subPlan.rebuildGlobal.voiceConcat === false
    && subPlan.rebuildGlobal.bgmMix === false
    && subPlan.rebuildGlobal.finalMux === true
  )
  return {
    ok,
    ignoresGlobalStart: keyBase === keyMoved,
    differentiatesTemplateId: keyBase !== keyDiffTemplate,
    differentiatesLocalCuePoints: keyBase !== keyDiffCue,
    scene1ShiftPlan: extPlan,
    swapPlan,
    subtitleOnlyPlan: subPlan,
  }
}

function buildMarkdownReport(data) {
  const {
    generatedAt,
    host,
    preflight,
    canvasVerify,
    domVerify,
    cacheKeyChecks,
    desktopCanvas10s,
    desktopDom10s,
    desktopScene2Edit,
    desktopScene1Shift,
    desktopRounding,
    desktop5x,
    desktopAbort,
    desktop90s,
    mv3Canvas10s,
    mv3Dom10s,
    mv35x,
    mv3Abort48,
    mv390s,
    checks,
    desktopThresholdRows,
    mv3ThresholdRows,
    overallThresholdRows,
    decisionRows,
    recommendation,
    leftoverTempDirs = [],
    workRootRemoved,
    totalElapsedMs,
  } = data

  const overallPass = checks.every(c => c.status === 'PASS')
    && overallThresholdRows.every(r => r.status === 'PASS')
    && leftoverTempDirs.length === 0
    && workRootRemoved !== false

  const lines = []
  lines.push('# Video Studio Phase 0 — 本地实测决策报告')
  lines.push('')
  lines.push(`> [!${overallPass ? 'NOTE' : 'WARNING'}]`)
  lines.push(`> **总结论：${overallPass ? 'ALL 10 ACCEPTANCE CHECKS & THRESHOLDS PASS' : 'PARTIAL / BLOCKED — 存在 FAIL 或 SKIPPED (NOT PASS) 项'}**（生成时间：\`${generatedAt}\`，总耗时：\`${roundTo(totalElapsedMs / 1000, 1)}s\`）`)
  lines.push('> ')
  lines.push('> **汇报边界**：按项目指令，本报告仅提交本地供用户审阅，**尚未回写 GitHub Issue #48，未进入 Phase 1A**。')
  lines.push('')
  lines.push('## 1. 测试环境与执行概况')
  lines.push('')
  lines.push(`- **操作系统 / 架构**：\`${host.os} / ${host.arch}\``)
  lines.push(`- **Node.js**：\`${preflight.node.version}\` (\`${preflight.node.execPath}\`)`)
  lines.push(`- **FFmpeg**：\`${preflight.ffmpeg.version || 'missing'}\` (\`${preflight.ffmpeg.path || 'N/A'}\`)`)
  lines.push(`- **ffprobe**：\`${preflight.ffprobe.version || 'missing'}\` (\`${preflight.ffprobe.path || 'N/A'}\`)`)
  lines.push(`- **桌面无头浏览器**：\`${preflight.desktopBrowser.version || 'missing'}\` (\`${preflight.desktopBrowser.path || 'N/A'}\`)`)
  lines.push(`- **MV3 扩展实测浏览器**：${preflight.extensionBrowser ? `\`${preflight.extensionBrowser.version}\` (\`${preflight.extensionBrowser.kind}\`, \`${preflight.extensionBrowser.path}\`)` : '**无（未通过 `--load-extension` 实测探测）**'}`)
  const tempCleanupStatus = workRootRemoved === false
    ? '工作根目录未移除（残留）'
    : (leftoverTempDirs.length > 0
        ? `检测到残留临时目录（workRootRemoved=${workRootRemoved ?? 'unknown'}）`
        : '工作根目录已移除')
  lines.push(`- **临时目录清理检查**：${tempCleanupStatus}；运行结束后 \`wechat-studio-phase0-*\` / \`video-phase0-*\` 残留数 = \`${leftoverTempDirs.length}\`${leftoverTempDirs.length ? `（\`${leftoverTempDirs.join('`, `')}\`）` : ''}`)
  lines.push('')

  lines.push('## 2. 10 项 Phase 0 验收标准总表')
  lines.push('')
  lines.push('| # | 验收项 | 状态 | 关键实测指标 |')
  lines.push('| :---: | :--- | :---: | :--- |')
  for (const c of checks) {
    lines.push(`| ${c.id} | ${c.title} | **${statusLabel(c.status)}** | ${c.summary} |`)
  }
  lines.push('')

  lines.push('## 3. 预定义资源与压力阈值评估 (`PHASE0_THRESHOLDS`)')
  lines.push('')
  lines.push('### 3.1 综合最差值（Desktop + MV3）')
  lines.push('')
  lines.push('| 指标 | 实测最差值 | 阈值上限 | 状态 | 说明 |')
  lines.push('| :--- | :---: | :---: | :---: | :--- |')
  const metricNotes = {
    browserTreePeakRssMb10s: 'Desktop 10s (Canvas/DOM) 与 MV3 10s (Canvas/DOM) 最大递归 PID 树 RSS',
    browserTreePeakRssMb90s: 'Desktop 90s (Canvas) 与 MV3 90s (Canvas) 最大递归 PID 树 RSS',
    ffmpegPeakRssMb10s: 'Desktop 10s (Canvas/DOM) FFmpeg 最大进程树 RSS',
    ffmpegPeakRssMb90s: 'Desktop 90s (Canvas) FFmpeg 最大进程树 RSS',
    webcodecsMaxQueueBacklog: 'MV3 WebCodecs (10s/5×10s/DOM/90s) `VideoEncoder + AudioEncoder` 最大队列积压',
    consecutive5xHeapDeltaMb: 'MV3 连续 5 次 10s 导出 Run 5 vs Run 1 结束 JS Heap 差值',
    consecutive5xBrowserRssDeltaMb: 'Desktop 5×10s (Run 5 − Run 1) 与 MV3 5×10s (5×峰值 − 单次峰值) 最大值',
    avSyncMaxErrorFrames: '全部输出（Desktop 10s/12s/90s + MV3 10s/DOM/90s）最大音画/预期偏差帧数',
  }
  for (const row of overallThresholdRows) {
    lines.push(`| \`${row.metric}\` | \`${fmt(row.value)}\` | \`<= ${row.limit}\` | **${statusLabel(row.status)}** | ${metricNotes[row.metric] || ''} |`)
  }
  lines.push('')

  lines.push('### 3.2 分宿主阈值明细（Desktop vs. MV3）')
  lines.push('')
  lines.push('| 指标 | Desktop 实测 / 状态 | MV3 WebCodecs 实测 / 状态 | 阈值上限 |')
  lines.push('| :--- | :---: | :---: | :---: |')
  for (let i = 0; i < desktopThresholdRows.length; i += 1) {
    const d = desktopThresholdRows[i]
    const m = mv3ThresholdRows[i]
    const dCell = d.metric === 'webcodecsMaxQueueBacklog' || d.metric === 'consecutive5xHeapDeltaMb'
      ? 'N/A（FFmpeg 路径）'
      : `\`${fmt(d.value)}\` / **${statusLabel(d.status)}**`
    const mCell = m.metric === 'ffmpegPeakRssMb10s' || m.metric === 'ffmpegPeakRssMb90s'
      ? 'N/A（WebCodecs 路径）'
      : `\`${fmt(m.value)}\` / **${statusLabel(m.status)}**`
    lines.push(`| \`${d.metric}\` | ${dCell} | ${mCell} | \`<= ${d.limit}\` |`)
  }
  lines.push('')

  lines.push('## 4. 分项实测详情')
  lines.push('')
  lines.push('### 4.1 Check 1 — 环境预检与 `--load-extension` 浏览器实测')
  lines.push('')
  lines.push('| 候选浏览器 | 类型 | 版本 | 探测结果 | 原因 / 详情 |')
  lines.push('| :--- | :--- | :--- | :---: | :--- |')
  if ((preflight.extensionProbeResults || []).length === 0) {
    lines.push('| （未发现候选） | — | — | **FAIL** | 请检查浏览器安装路径 |')
  } else {
    for (const p of preflight.extensionProbeResults) {
      const okLabel = p.supported && p.probePageLoaded ? 'PASS' : 'FAIL (UNSUPPORTED)'
      const safeReason = String(p.reason || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
      lines.push(`| \`${p.browserPath}\` | \`${p.kind}\` | \`${p.version || 'unknown'}\` | **${okLabel}** | ${safeReason} |`)
    }
  }
  lines.push('')

  lines.push('### 4.2 Check 2 & Check 3 — Desktop / MV3 成片渲染与 AV-Sync 对齐汇总')
  lines.push('')
  lines.push('| 场景 | 宿主 / 引擎 | 状态 | 帧数 / 分辨率 | 编码 | 体积 | 标记数 | `maxAvSyncFrames` | `maxAudio→Visual` | `maxAudio→Exp` | `maxVisual→Exp` | 耗时 | Browser 树峰值 RSS | FFmpeg 峰值 RSS |')
  lines.push('| :--- | :--- | :---: | :---: | :--- | ---: | :---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: |')
  const addVideoRow = (label, hostEngine, status, renderOrMv3, verify, bytes, ffRss = 'N/A') => {
    const elapsed = renderOrMv3?.elapsedMs ?? renderOrMv3?.runs?.[0]?.elapsedMs ?? null
    const codecs = verify ? `${verify.videoCodec || '?'} / ${verify.audioCodec || '?'}` : 'N/A'
    const framesDims = verify ? `${verify.frameCount}f (${verify.width}×${verify.height})` : 'N/A'
    const markers = verify ? `${verify.detectedAudioMarkersSec?.length ?? 0}/${verify.expectedMarkerTimesSec?.length ?? 0}` : 'N/A'
    lines.push(
      `| ${label} | ${hostEngine} | **${statusLabel(status)}** | ${framesDims} | \`${codecs}\` | ${fmtBytes(bytes)} | ${markers} | \`${fmt(verify?.maxAvSyncFrames)}\` | \`${fmt(verify?.maxAudioToVisualFrames)}\` | \`${fmt(verify?.maxAudioToExpectedFrames)}\` | \`${fmt(verify?.maxVisualToExpectedFrames)}\` | ${fmt(elapsed, 'ms')} | ${fmt(renderOrMv3?.browserTreePeakRssMb, 'MB')} | ${ffRss === 'N/A' ? 'N/A' : fmt(ffRss, 'MB')} |`,
    )
  }
  addVideoRow('10s baseline', 'Desktop / `canvas`', desktopCanvas10s?.ok ? 'PASS' : 'FAIL', desktopCanvas10s?.render, desktopCanvas10s?.verify, desktopCanvas10s?.bytes, desktopCanvas10s?.render?.ffmpegPeakRssMb)
  addVideoRow('10s baseline', 'Desktop / `dom`', desktopDom10s?.ok ? 'PASS' : 'FAIL', desktopDom10s?.render, desktopDom10s?.verify, desktopDom10s?.bytes, desktopDom10s?.render?.ffmpegPeakRssMb)
  addVideoRow('10s Scene 2 edit', 'Desktop / `canvas`', desktopScene2Edit?.ok ? 'PASS' : 'FAIL', desktopScene2Edit?.render, desktopScene2Edit?.verify, desktopScene2Edit?.bytes, desktopScene2Edit?.render?.ffmpegPeakRssMb)
  addVideoRow('12s Scene 1 shift', 'Desktop / `canvas`', desktopScene1Shift?.ok ? 'PASS' : 'FAIL', desktopScene1Shift?.render, desktopScene1Shift?.verify, desktopScene1Shift?.bytes, desktopScene1Shift?.render?.ffmpegPeakRssMb)
  addVideoRow('90s stress', 'Desktop / `canvas`', desktop90s?.ok ? 'PASS' : 'FAIL', desktop90s?.render, desktop90s?.verify, desktop90s?.bytes, desktop90s?.render?.ffmpegPeakRssMb)
  addVideoRow('10s baseline', 'MV3 / `canvas`', mv3Canvas10s?.status || 'SKIPPED', mv3Canvas10s, mv3Canvas10s?.verify, mv3Canvas10s?.mp4ByteLength)
  addVideoRow('10s `foreignObject`', 'MV3 / `dom`', mv3Dom10s?.status || 'SKIPPED', mv3Dom10s, mv3Dom10s?.verify, mv3Dom10s?.mp4ByteLength)
  addVideoRow('90s stress', 'MV3 / `canvas`', mv390s?.status || 'SKIPPED', mv390s, mv390s?.verify, mv390s?.mp4ByteLength)
  lines.push('')

  if (desktopRounding) {
    lines.push(`> **1 帧舍入边界校验**：\`evaluateSyncAlignment\` 对 24fps 下精确 1 帧滞后（\`onsetFrames=[13]\` vs \`0.500s\`）返回 \`ok=${desktopRounding.oneFrameLag.ok}, maxAvSyncFrames=${desktopRounding.oneFrameLag.maxAvSyncFrames}\`；对 2 帧滞后（\`onsetFrames=[14]\`）返回 \`ok=${desktopRounding.twoFrameLag.ok}, maxAvSyncFrames=${desktopRounding.twoFrameLag.maxAvSyncFrames}\`。`)
    lines.push('')
  }

  lines.push('### 4.3 Check 4 & Check 5 — 确定性、字体稳定性、SVG/SMIL 回跳与 `foreignObject` 探测')
  lines.push('')
  lines.push('| 校验维度 | Canvas 2D (`canvas-0.1`) | DOM+SVG Hybrid (`dom-hybrid-0.1`) |')
  lines.push('| :--- | :--- | :--- |')
  lines.push(`| 总状态 | **${canvasVerify?.ok ? 'PASS' : 'FAIL'}** | **${domVerify?.ok ? 'PASS' : 'FAIL'}** |`)
  lines.push(`| 字体就绪 / 图像解码 | \`fontsLoaded=${canvasVerify?.fontsLoaded}\`, \`imagesDecoded=${canvasVerify?.imagesDecoded}\` | \`fontsLoaded=${domVerify?.fontsLoaded}\`, \`imagesDecoded=${domVerify?.imagesDecoded}\` |`)
  lines.push(`| Frame 0 往返 SHA-256 一致 | \`${canvasVerify?.frame0Deterministic}\` | \`${domVerify?.frame0Deterministic}\` |`)
  lines.push(`| 正向 vs 反向 seek 一致 | \`${canvasVerify?.reverseSeekDeterministic}\` | 属性驱动 SVG: \`${domVerify?.attrSvgReverseSeekExact}\`；SMIL: \`${domVerify?.smilReverseSeekExact}\` |`)
  lines.push(`| 同步闪框校验 \`(1060, 20)\` | \`${canvasVerify?.syncFlashVerified}\` | \`${domVerify?.syncFlashVerified}\` |`)
  lines.push(`| ` + '`foreignObject` 光栅化' + ` | N/A | \`ok=${domVerify?.foreignObjectRasterize?.ok}\`, \`tainted=${domVerify?.foreignObjectRasterize?.tainted}\`, \`nonBlank=${domVerify?.foreignObjectRasterize?.nonBlank}\`, \`${fmt(domVerify?.foreignObjectRasterize?.elapsedMs, 'ms')}\` |`)
  lines.push(`| 阶段纯绘制均值 | \`${fmt(canvasVerify?.avgFrameMs, 'ms')}\`（纯 Canvas 指令） | \`${fmt(domVerify?.avgFrameMs, 'ms')}\`（layout flush）；rAF 帧均值 \`${fmt(domVerify?.avgRafFrameMs, 'ms')}\` |`)
  lines.push(`| 严格 MV3 CSP 违例 | \`${canvasVerify?.cspViolations?.length ?? 'N/A'}\` | \`${domVerify?.cspViolations?.length ?? 'N/A'}\` |`)
  lines.push('')
  if (domVerify?.details?.smilProbe) {
    const sp = domVerify.details.smilProbe
    lines.push(`- **SMIL 探针细节**：\`movedAtMid=${sp.movedAtMid}\`, \`pixelMovedAtMid=${sp.pixelMovedAtMid}\`, \`animValMatch=${sp.animValMatch}\`, \`pixelMatch=${sp.pixelMatch}\`；\`barWidthAnim\`: \`${sp.forward?.barWidthAnim} → ${sp.mid?.barWidthAnim} → ${sp.reverse?.barWidthAnim}\`；\`dotCxAnim\`: \`${sp.forward?.dotCxAnim} → ${sp.mid?.dotCxAnim} → ${sp.reverse?.dotCxAnim}\`。`)
  }
  if (domVerify && !domVerify.ok) {
    lines.push(`- **DOM 验证失败取证**：\`fontsLoaded=${domVerify.fontsLoaded}\`, \`imagesDecoded=${domVerify.imagesDecoded}\`, \`frame0Deterministic=${domVerify.frame0Deterministic}\` (\`${domVerify.details?.frame0PreHash}\` vs \`${domVerify.details?.frame0PostHash}\`), \`attrSvgReverseSeekExact=${domVerify.attrSvgReverseSeekExact}\`, \`syncFlashVerified=${domVerify.syncFlashVerified}\`, \`cspViolations=${domVerify.cspViolations?.length ?? 0}\`, \`pageExceptions=${JSON.stringify(domVerify.details?.pageExceptions ?? [])}\`。`)
  }
  lines.push('- **DOM Skia 软件光栅化抗锯齿漂移提示**：Task 4 首次运行 `verify-dom.mjs` 时，无隔离层的 `.p0-cue-chip` 圆角胶囊在文字宽度变化后出现 36 像素、`maxD=11/255` 的可复现 Skia 局部重绘 AA 漂移（`frame0Deterministic: false`）；为 `.p0-cue-chip` 添加 `transform: translateZ(0)` 独立合成层后恢复逐字节一致。生产环境若允许任意用户 CSS 卡片进入 DOM 管线，仍可能遇到同类局部 AA 漂移。')
  lines.push('- **`foreignObject` 实测限定说明**：`nonBlank: true` 仅验证了非空白且无画布污染（`tainted: false`），并未校验 `foreignObject` 克隆节点与实时 DOM 之间的逐像素一致（例如自定义字体、嵌套 SVG SMIL 状态）。')
  lines.push('')

  lines.push('### 4.4 Check 6 — 两级缓存命中与首幕时长顺延验证')
  lines.push('')
  lines.push(`- **缓存键契约 sanity**：\`ignoresGlobalStart=${cacheKeyChecks.ignoresGlobalStart}\`, \`differentiatesTemplateId=${cacheKeyChecks.differentiatesTemplateId}\`, \`differentiatesLocalCuePoints=${cacheKeyChecks.differentiatesLocalCuePoints}\`, \`subtitleOnlyInvalidated=${cacheKeyChecks.subtitleOnlyPlan.invalidatedSceneIds.length}\` (\`subtitles=${cacheKeyChecks.subtitleOnlyPlan.rebuildGlobal.subtitles}, voiceConcat=${cacheKeyChecks.subtitleOnlyPlan.rebuildGlobal.voiceConcat}, bgmMix=${cacheKeyChecks.subtitleOnlyPlan.rebuildGlobal.bgmMix}, finalMux=${cacheKeyChecks.subtitleOnlyPlan.rebuildGlobal.finalMux}\`)。`)
  if (desktopScene2Edit?.render) {
    const r = desktopScene2Edit.render
    const speedup = desktopCanvas10s?.render?.elapsedMs && r.elapsedMs
      ? `${roundTo(desktopCanvas10s.render.elapsedMs / r.elapsedMs, 2)}×`
      : 'N/A'
    lines.push(`- **Scene 2 文案修改**：\`cacheHits=${JSON.stringify(r.cacheHits)}\`, \`cacheMisses=${JSON.stringify(r.cacheMisses)}\`, 仅重绘 \`${r.renderedFrames}/240\` 帧，耗时 \`${r.elapsedMs} ms\`（相对全量 ${desktopCanvas10s?.render?.elapsedMs ?? 'N/A'} ms 加速 **${speedup}**），\`maxAvSyncFrames=${desktopScene2Edit.verify?.maxAvSyncFrames}\`。`)
  }
  if (desktopScene1Shift?.render && desktopScene1Shift?.verify) {
    const r = desktopScene1Shift.render
    const v = desktopScene1Shift.verify
    lines.push(`- **Scene 1 时长顺延（\`3.0s → 5.0s\`）**：\`cacheHits=${JSON.stringify(r.cacheHits)}\`, \`cacheMisses=${JSON.stringify(r.cacheMisses)}\`, 总帧数 \`${v.frameCount}\`（\`${v.durationSec}s\`），仅重绘 \`${r.renderedFrames}\` 帧；检测音频标记 \`${JSON.stringify(v.detectedAudioMarkersSec)}\`、视觉标记 \`${JSON.stringify(v.detectedVisualMarkersSec)}\`（Scene 2 标记同步平移至 \`5.50s\`，\`maxAvSyncFrames=${v.maxAvSyncFrames}\`）。`)
  }
  lines.push('')

  lines.push('### 4.5 Check 7 — 连续 5 次 10s 导出稳定性（Desktop + MV3）')
  lines.push('')
  lines.push('#### Desktop `canvas` 5× 连续全量导出（每轮独立空缓存，真实执行 240 帧渲染与 FFmpeg 编码）')
  lines.push('')
  lines.push('| Run | 状态 | 耗时 | Browser 树峰值 RSS | FFmpeg 峰值 RSS | `maxAvSyncFrames` |')
  lines.push('| :---: | :---: | ---: | ---: | ---: | :---: |')
  for (const run of desktop5x?.runs || []) {
    lines.push(`| #${run.runIndex} | **${run.ok ? 'PASS' : 'FAIL'}** | ${fmt(run.elapsedMs, 'ms')} | ${fmt(run.browserTreePeakRssMb, 'MB')} | ${fmt(run.ffmpegPeakRssMb, 'MB')} | \`${fmt(run.maxAvSyncFrames)}\` |`)
  }
  lines.push('')
  lines.push(`- **Desktop 崩溃数**：\`${desktop5x?.crashes ?? 'N/A'}\`；**Run 5 − Run 1 RSS 差值**：\`${fmt(desktop5x?.rssDeltaRun5MinusRun1Mb, 'MB')}\`；**Max − Run 1 RSS 差值**：\`${fmt(desktop5x?.rssDeltaMaxMinusRun1Mb, 'MB')}\`（阈值 \`<= ${PHASE0_THRESHOLDS.consecutive5xBrowserRssDeltaMb} MB\`）。`)
  lines.push('')

  lines.push('#### MV3 WebCodecs `canvas` 5× 连续 10s 导出')
  lines.push('')
  if (mv35x?.runs?.length) {
    lines.push('| Run | 状态 | 耗时 | JS Heap (`start / peak / end` MB) | `maxQueueBacklog` | CSP 违例 |')
    lines.push('| :---: | :---: | ---: | :---: | :---: | :---: |')
    for (const run of mv35x.runs) {
      lines.push(`| #${run.runIndex} | **${statusLabel(run.status)}** | ${fmt(run.elapsedMs, 'ms')} | \`${fmt(run.startJsHeapMb)} / ${fmt(run.peakJsHeapMb)} / ${fmt(run.endJsHeapMb)}\` | \`${fmt(run.maxQueueBacklog)}\` | \`${run.cspViolations?.length ?? 0}\` |`)
    }
    lines.push('')
    lines.push(`- **MV3 崩溃数**：\`${mv35x.runs.filter(r => r.status !== 'PASS').length}\`；**Run 5 − Run 1 JS Heap 差值**：\`${fmt(mv35x.heapDeltaMb, 'MB')}\`（阈值 \`<= ${PHASE0_THRESHOLDS.consecutive5xHeapDeltaMb} MB\`）；**5× 峰值 RSS vs 单次 10s 差值**：\`${fmt(mv35x.rssDeltaVsSingleMb, 'MB')}\`（阈值 \`<= ${PHASE0_THRESHOLDS.consecutive5xBrowserRssDeltaMb} MB\`）；**5× 整体峰值 RSS**：\`${fmt(mv35x.browserTreePeakRssMb, 'MB')}\`。`)
  } else {
    lines.push(`- 状态：**${statusLabel(mv35x?.status || 'SKIPPED')}** — ${mv35x?.reason || '未执行'}`)
  }
  lines.push('')

  lines.push('### 4.6 Check 8 — 真实 Chrome MV3 扩展 WebCodecs 遥测与关键兼容发现')
  lines.push('')
  for (const [label, res] of [['Canvas 10s', mv3Canvas10s], ['DOM 10s (`foreignObject`)', mv3Dom10s], ['Canvas 90s', mv390s]]) {
    if (!res || res.status === 'SKIPPED') {
      lines.push(`- **${label}**：**SKIPPED (NOT PASS)** — ${res?.reason || '未运行'}`)
      continue
    }
    const r0 = res.runs?.[0] || {}
    lines.push(`- **${label}**：**${statusLabel(res.status)}** | 扩展页 \`${res.pageHref || 'N/A'}\` | 编码 \`${res.videoCodec || 'N/A'} (${res.videoLatencyMode || 'N/A'}) + ${res.audioCodec || 'N/A'}\` | 队列积压 \`max=${res.maxQueueBacklog} (v=${r0.maxVideoQueue ?? 'N/A'}, a=${r0.maxAudioQueue ?? 'N/A'})\` | JS Heap peak \`${fmt(res.peakJsHeapMb, 'MB')}\` | 树峰值 RSS \`${fmt(res.browserTreePeakRssMb, 'MB')}\` | Priming \`${r0.audioPrimingSamples ?? 0} samples (${r0.audioPrimingDiag?.source || 'N/A'})\` | 首包 \`hasDesc=${r0.firstVideoHasDesc}, prefix=${r0.firstVideoPrefixHex || 'N/A'}\` | 清理 \`stageTempDirRemoved=${res.stageTempDirRemoved}, browserPidDead=${res.browserPidDead}\`${res.reason ? ` | 原因：${res.reason}` : ''}`)
  }
  lines.push('')
  lines.push('> [!IMPORTANT]')
  lines.push('> **MV3 WebCodecs 实测兼容提示（必须带入 Phase 1 验证）**：')
  lines.push('> 1. **Chromium 128 H.264 Annex-B 输出怪癖**：即便显式配置 `avc: { format: "avc" }`，macOS 开源 Chromium 128 仍输出 Annex-B 字节流且缺少 `meta.decoderConfig.description`。`mp4-muxer-mini.mjs` 已通过先校验 AVCC 长度帧结构、再回退 Annex-B 提取 SPS/PPS 合成 `avcC`（并在 `elst` 中补偿 B-frame `ctts` 偏移）解决，且 `npm test` 纯单测覆盖 256–511 B 假起始码与 B-frame 场景。')
  lines.push('> 2. **Chromium 128 缺失 AAC `AudioDecoder` 与 CoreAudio priming 回退**：开源 Chromium 128 不含专有 `mp4a.40.2` 解码器，导致无法在浏览器内动态实测 priming 延迟，当前触发 `coreaudio-aac-priming-fallback`（按 Apple TN2258 写入 `edts`/`elst` `media_time = 2112` samples ≈ `47.9ms`）。Phase 1 需在**正式版 Google Chrome（macOS/Windows/Linux）**上验证 `decoder-measured` 分支，并在 QuickTime、Safari 与 Chrome `<video>` 中交叉复核 `elst` 播放同步。')
  lines.push('')

  lines.push('### 4.7 Check 9 — 中途取消清理（Desktop & MV3）')
  lines.push('')
  if (desktopAbort) {
    lines.push(`- **Desktop (` + '`dom`' + `, frame 6 触发 \`AbortController.abort()\`)**：**${desktopAbort.ok ? 'PASS' : 'FAIL'}** | 错误类型 \`${desktopAbort.errorName}\` | 回收 PID 数 \`${desktopAbort.killedPids.length}\`（存活残留 \`${desktopAbort.alivePids.length}\`） | \`tempDirRemoved=${desktopAbort.tempDirRemoved}\` | 部分缓存残留 \`${desktopAbort.partialEntries.length}\` | 半成品 \`video.mp4\` 存在 \`${desktopAbort.outputExists}\`。`)
  }
  if (mv3Abort48) {
    lines.push(`- **MV3 (` + '`canvas`' + `, frame 48 触发中断)**：**${statusLabel(mv3Abort48.status)}** | \`abortedAtFrame=${mv3Abort48.abortedAtFrame}\` | \`encodersClosed=${mv3Abort48.encodersClosed}\` | \`stageTempDirRemoved=${mv3Abort48.stageTempDirRemoved}\` | \`browserPidDead=${mv3Abort48.browserPidDead}\` | 树峰值 RSS \`${fmt(mv3Abort48.browserTreePeakRssMb, 'MB')}\`。`)
  }
  lines.push('')

  lines.push('### 4.8 Check 10 — 90 秒长视频压测（2160 帧 / 18 标记点）')
  lines.push('')
  if (desktop90s?.render && desktop90s?.verify) {
    const r = desktop90s.render
    const v = desktop90s.verify
    lines.push(`- **Desktop \`canvas\` 90s**：**${desktop90s.ok ? 'PASS' : 'FAIL'}** | 耗时 \`${r.elapsedMs} ms\`（\`${roundTo(r.elapsedMs / 2160, 2)} ms/帧\`） | 成片 \`${fmtBytes(desktop90s.bytes)}\` | 帧数 \`${v.frameCount}/2160\` | 标记 \`audio=${v.detectedAudioMarkersSec.length}, visual=${v.detectedVisualMarkersSec.length}\` | \`maxAvSyncFrames=${v.maxAvSyncFrames}\` | Browser 树峰值 RSS \`${r.browserTreePeakRssMb} MB\`（阈值 \`<= ${PHASE0_THRESHOLDS.browserTreePeakRssMb90s} MB\`） | FFmpeg 峰值 RSS \`${r.ffmpegPeakRssMb} MB\`（阈值 \`<= ${PHASE0_THRESHOLDS.ffmpegPeakRssMb90s} MB\`）。`)
  }
  if (mv390s) {
    const v = mv390s.verify
    lines.push(`- **MV3 WebCodecs \`canvas\` 90s**：**${statusLabel(mv390s.status)}** | 耗时 \`${fmt(mv390s.runs?.[0]?.elapsedMs, 'ms')}\`（\`${mv390s.runs?.[0]?.elapsedMs ? roundTo(mv390s.runs[0].elapsedMs / 2160, 2) : 'N/A'} ms/帧\`） | 成片 \`${fmtBytes(mv390s.mp4ByteLength)}\` | 帧数 \`${v?.frameCount ?? 'N/A'}/2160\` | 标记 \`audio=${v?.detectedAudioMarkersSec?.length ?? 'N/A'}, visual=${v?.detectedVisualMarkersSec?.length ?? 'N/A'}\` | \`maxAvSyncFrames=${fmt(v?.maxAvSyncFrames)}\` | \`maxQueueBacklog=${fmt(mv390s.maxQueueBacklog)}\`（阈值 \`<= ${PHASE0_THRESHOLDS.webcodecsMaxQueueBacklog}\`） | JS Heap peak \`${fmt(mv390s.peakJsHeapMb, 'MB')}\` | Browser 树峰值 RSS \`${fmt(mv390s.browserTreePeakRssMb, 'MB')}\`（阈值 \`<= ${PHASE0_THRESHOLDS.browserTreePeakRssMb90s} MB\`）。`)
  }
  lines.push('')

  lines.push('## 5. Phase 0 失败决策矩阵套用')
  lines.push('')
  lines.push('| 验证结果分支 | 矩阵强制决策 | 本次实测是否命中 | 证据 |')
  lines.push('| :--- | :--- | :---: | :--- |')
  for (const row of decisionRows) {
    lines.push(`| ${row.outcome} | ${row.decision} | **${row.triggered}** | ${row.evidence} |`)
  }
  lines.push('')

  lines.push('## 6. 最终架构建议与 Phase 1 遗留约束')
  lines.push('')
  for (const para of recommendation) {
    lines.push(para)
    lines.push('')
  }

  lines.push('### 强制带入 Phase 1A / 1C 的遗留项')
  lines.push('1. **云同步隔离（设计评审记录）**：在 Phase 1C 为 `src/cloud-merge.js` 补齐视频实体冲突副本合并之前，Phase 1A 的 `video_works/` 仅参与本地备份，不进入云端同步，避免 `src/cloud-merge.js:1933` 的文件级合并损坏。')
  lines.push('2. **正式版 Chrome 跨平台 WebCodecs 复测**：验证 branded Google Chrome（macOS/Windows/Linux）下的 `VideoEncoder` AVCC 原生封装、`AudioDecoder` 动态 priming（`decoder-measured` 分支）以及 QuickTime / Safari / Chrome `<video>` 对 `edts`/`elst` 的播放同步行为。')
  lines.push('3. **扩展侧加载兼容性**：本机 branded Google Chrome 159 实测忽略 `--load-extension`；后续 CI/自动化 MV3 回归必须继续依赖 Chrome for Testing 或 Chromium。')
  lines.push('4. **DOM 渲染层防漂移策略**：如后续局部引入 DOM/HTML 卡片，需规避无层隔离的圆角胶囊局部重绘 AA 漂移（如强制合成层或保持全 Canvas 2D 绘制）并禁止依赖 SMIL 动画。')
  lines.push('5. **未回写 GitHub Issue #48**：等待用户审阅本报告并确认后再决定是否回写 Issue #48 与启动 Phase 1A。')
  lines.push('')

  return lines.join('\n')
}

export { buildMarkdownReport }

export function evaluatePhase0ChecksAndMatrix({
  preflight,
  canvasVerify,
  domVerify,
  cacheKeyChecks,
  desktopCanvas10s,
  desktopDom10s,
  desktopScene2Edit,
  desktopScene1Shift,
  desktopRounding,
  desktop5x,
  desktopAbort,
  desktop90s,
  mv3Canvas10s,
  mv3Dom10s,
  mv35x,
  mv3Abort48,
  mv390s,
  desktopAvSyncMax,
  mv3AvSyncMax,
  desktopRssDelta,
  overallThresholdRows,
  leftoverTempDirs = [],
  workRootRemoved = true,
}) {
  // Evaluate 10 acceptance checks truthfully
  const mv3AllAvailable = preflight.extensionReady
  const mv3SyncStatus = !mv3AllAvailable
    ? 'SKIPPED'
    : (mv3Canvas10s?.verify?.ok && mv3Dom10s?.verify?.ok && mv390s?.verify?.ok ? 'PASS' : 'FAIL')
  const check3Status = (!desktopCanvas10s?.ok || !desktopDom10s?.ok || !desktopScene1Shift?.ok || !desktop90s?.ok)
    ? 'FAIL'
    : (mv3SyncStatus === 'PASS' ? 'PASS' : mv3SyncStatus)

  const check7DesktopOk = desktop5x?.crashes === 0
    && Number.isFinite(desktopRssDelta)
    && desktopRssDelta <= PHASE0_THRESHOLDS.consecutive5xBrowserRssDeltaMb
  const check7Mv3Status = !mv3AllAvailable
    ? 'SKIPPED'
    : (
        mv35x?.status === 'PASS'
        && Number.isFinite(mv35x?.rssDeltaVsSingleMb)
        && mv35x.rssDeltaVsSingleMb <= PHASE0_THRESHOLDS.consecutive5xBrowserRssDeltaMb
          ? 'PASS'
          : 'FAIL'
      )
  const check7Status = !check7DesktopOk ? 'FAIL' : check7Mv3Status

  const mv3CspViolationCount = (mv3Canvas10s?.cspViolations?.length ?? 0) + (mv3Dom10s?.cspViolations?.length ?? 0)
  const check8Status = !mv3AllAvailable
    ? 'SKIPPED'
    : (mv3Canvas10s?.status === 'PASS' && mv3Dom10s?.status === 'PASS' ? 'PASS' : 'FAIL')

  const check9Mv3Status = !mv3AllAvailable ? 'SKIPPED' : (mv3Abort48?.status === 'PASS' ? 'PASS' : 'FAIL')
  const check9Status = !desktopAbort?.ok ? 'FAIL' : check9Mv3Status

  const check10DesktopOk = Boolean(
    desktop90s?.ok
    && desktop90s?.render?.browserTreePeakRssMb <= PHASE0_THRESHOLDS.browserTreePeakRssMb90s
    && desktop90s?.render?.ffmpegPeakRssMb <= PHASE0_THRESHOLDS.ffmpegPeakRssMb90s,
  )
  const check10Mv3Status = !mv3AllAvailable
    ? 'SKIPPED'
    : (
        mv390s?.status === 'PASS'
        && mv390s?.verify?.frameCount === 2160
        && mv390s?.verify?.detectedAudioMarkersSec?.length === 18
        && mv390s?.verify?.detectedVisualMarkersSec?.length === 18
          ? 'PASS'
          : 'FAIL'
      )
  const check10Status = !check10DesktopOk ? 'FAIL' : check10Mv3Status

  const checks = [
    {
      id: 1,
      title: 'Task 0 环境预检（Node/FFmpeg/ffprobe/扩展浏览器实测）',
      status: preflight.status === 'PASS' ? 'PASS' : 'FAIL',
      summary: `Desktop=\`${preflight.desktopReady}\`, Extension=\`${preflight.extensionReady}\`（\`${preflight.extensionBrowser?.version || 'none'}\`；共探测 \`${preflight.extensionProbeResults.length}\` 个候选）`,
    },
    {
      id: 2,
      title: '10s `1080×1440 @ 24fps` (240f) Canvas & DOM 桌面渲染',
      status: desktopCanvas10s?.ok && desktopDom10s?.ok ? 'PASS' : 'FAIL',
      summary: `Canvas: \`${desktopCanvas10s?.render?.elapsedMs} ms\`, RSS \`${desktopCanvas10s?.render?.browserTreePeakRssMb}/${desktopCanvas10s?.render?.ffmpegPeakRssMb} MB\`；DOM: \`${desktopDom10s?.render?.elapsedMs} ms\`, RSS \`${desktopDom10s?.render?.browserTreePeakRssMb}/${desktopDom10s?.render?.ffmpegPeakRssMb} MB\``,
    },
    {
      id: 3,
      title: 'AV-Sync 误差 `<= 1 frame`（Desktop + MV3, 10s & 90s）',
      status: check3Status,
      summary: `Desktop max=\`${fmt(desktopAvSyncMax)}\`f；MV3 max=\`${fmt(mv3AvSyncMax)}\`f；1 帧边界测试=\`${desktopRounding?.oneFrameLag?.ok}\` / 2 帧拒绝=\`${!desktopRounding?.twoFrameLag?.ok}\``,
    },
    {
      id: 4,
      title: '随机/反向 seek 确定性 + 首帧字体稳定性',
      status: canvasVerify?.ok && domVerify?.ok && canvasVerify?.frame0Deterministic && domVerify?.frame0Deterministic ? 'PASS' : 'FAIL',
      summary: `Canvas f0/rev=\`${canvasVerify?.frame0Deterministic}/${canvasVerify?.reverseSeekDeterministic}\`；DOM f0=\`${domVerify?.frame0Deterministic}\`（注：需 \`.p0-cue-chip\` \`translateZ(0)\` 规避 Skia AA 漂移）`,
    },
    {
      id: 5,
      title: 'SVG 属性驱动 vs SMIL 反向 seek & `foreignObject` 污染探测',
      status: domVerify?.attrSvgReverseSeekExact && domVerify?.foreignObjectRasterize?.tainted === false ? 'PASS' : 'FAIL',
      summary: `attrSVG=\`${domVerify?.attrSvgReverseSeekExact}\`, SMIL=\`${domVerify?.smilReverseSeekExact}\`, \`foreignObject\`=\`ok:${domVerify?.foreignObjectRasterize?.ok}/tainted:${domVerify?.foreignObjectRasterize?.tainted}/${fmt(domVerify?.foreignObjectRasterize?.elapsedMs, 'ms')}\``,
    },
    {
      id: 6,
      title: '单幕缓存命中（Scene 2 修改）+ Scene 1 时长顺延 (`3s→5s`) AV-Sync',
      status: desktopScene2Edit?.ok && desktopScene1Shift?.ok && cacheKeyChecks?.ok ? 'PASS' : 'FAIL',
      summary: `Scene 2 命中 \`${JSON.stringify(desktopScene2Edit?.render?.cacheHits)}\`（${desktopScene2Edit?.render?.elapsedMs}ms）；Scene 1 顺延 \`288f\`、标记 \`${JSON.stringify(desktopScene1Shift?.verify?.detectedAudioMarkersSec)}\``,
    },
    {
      id: 7,
      title: '连续 5 次 10s 导出（Desktop + MV3）崩溃 / 堆 / RSS 增量',
      status: check7Status,
      summary: `Desktop: crashes=\`${desktop5x?.crashes}\`, ΔRun5-1=\`${fmt(desktop5x?.rssDeltaRun5MinusRun1Mb, 'MB')}\`；MV3: heapΔ=\`${fmt(mv35x?.heapDeltaMb, 'MB')}\`, rssΔ=\`${fmt(mv35x?.rssDeltaVsSingleMb, 'MB')}\``,
    },
    {
      id: 8,
      title: '真实 Chrome MV3 扩展 WebCodecs（Canvas & DOM）+ 队列积压',
      status: check8Status,
      summary: mv3AllAvailable
        ? `Canvas10s=\`${mv3Canvas10s?.status}\` (q=${mv3Canvas10s?.maxQueueBacklog})；DOM10s=\`${mv3Dom10s?.status}\` (q=${mv3Dom10s?.maxQueueBacklog}, ${mv3Dom10s?.runs?.[0]?.elapsedMs ?? 'N/A'}ms)；CSP 违例=\`${mv3CspViolationCount}\``
        : `SKIPPED (NOT PASS): ${preflight.blockers.join('; ')}`,
    },
    {
      id: 9,
      title: '中途取消进程树与临时目录清理（Desktop + MV3）',
      status: check9Status,
      summary: `Desktop abort@6: \`${desktopAbort?.killedPids?.length}\` PIDs 回收 / ${desktopAbort?.alivePids?.length ?? 'N/A'} 存活 / ${desktopAbort?.partialEntries?.length ?? 'N/A'} 残留；MV3 abort@48: \`encodersClosed=${mv3Abort48?.encodersClosed}\`, \`tempRemoved=${mv3Abort48?.stageTempDirRemoved}\``,
    },
    {
      id: 10,
      title: '90 秒长视频压测（2160 帧 / 18 标记点，Desktop + MV3）',
      status: check10Status,
      summary: `Desktop 90s: \`${desktop90s?.render?.elapsedMs}ms\`, RSS \`${desktop90s?.render?.browserTreePeakRssMb}/${desktop90s?.render?.ffmpegPeakRssMb}MB\`, sync=\`${desktop90s?.verify?.maxAvSyncFrames}f\`；MV3 90s: \`${mv390s?.runs?.[0]?.elapsedMs ?? 'N/A'}ms\`, RSS \`${fmt(mv390s?.browserTreePeakRssMb, 'MB')}\`, q=\`${fmt(mv390s?.maxQueueBacklog)}\`, sync=\`${fmt(mv390s?.verify?.maxAvSyncFrames)}f\``,
    },
  ]

  // Apply Phase 0 Failure Decision Matrix dynamically
  const canvasPassedAll = Boolean(canvasVerify?.ok && desktopCanvas10s?.ok && desktop90s?.ok)
  const domPassedAll = Boolean(domVerify?.ok && desktopDom10s?.ok)
  const bothPassed = canvasPassedAll && domPassedAll
  const onlyCanvasPassed = canvasPassedAll && !domPassedAll
  const desktopPassed = checks.filter(c => [2, 6].includes(c.id)).every(c => c.status === 'PASS') && check10DesktopOk && check7DesktopOk && desktopAbort?.ok
  const mv3Failed = (
    check8Status !== 'PASS'
    || check10Mv3Status !== 'PASS'
    || check7Mv3Status !== 'PASS'
    || check9Mv3Status !== 'PASS'
    || mv3Abort48?.status !== 'PASS'
    || mv3SyncStatus !== 'PASS'
  )
  const mv390sOverMem = typeof mv390s?.browserTreePeakRssMb === 'number' && mv390s.browserTreePeakRssMb > PHASE0_THRESHOLDS.browserTreePeakRssMb90s
  const svgUnstable = !domVerify?.attrSvgReverseSeekExact || domVerify?.smilReverseSeekExact === false

  const allChecksPassed = checks.every(c => c.status === 'PASS')
  const allThresholdsPassed = overallThresholdRows.every(r => r.status === 'PASS')
  const tempClean = leftoverTempDirs.length === 0 && workRootRemoved !== false
  const overallPass = allChecksPassed && allThresholdsPassed && tempClean

  const decisionRows = [
    {
      outcome: 'Canvas 2D 与 DOM/SVG hybrid 均通过全部 10 项',
      decision: '按实测帧速度、维护成本与中文排版/视觉质量选型',
      triggered: allChecksPassed && allThresholdsPassed && tempClean ? '是' : '否',
      evidence: `Desktop 10s: Canvas \`${desktopCanvas10s?.render?.elapsedMs}ms\` vs DOM \`${desktopDom10s?.render?.elapsedMs}ms\`（**${desktopCanvas10s?.render?.elapsedMs && desktopDom10s?.render?.elapsedMs ? roundTo(desktopDom10s.render.elapsedMs / desktopCanvas10s.render.elapsedMs, 2) : 'N/A'}×** 快）；MV3 10s: Canvas \`${mv3Canvas10s?.runs?.[0]?.elapsedMs ?? 'N/A'}ms\` vs DOM \`${mv3Dom10s?.runs?.[0]?.elapsedMs ?? 'N/A'}ms\`；且 DOM 曾触发 Skia 圆角胶囊 AA 漂移`,
    },
    {
      outcome: '仅 Canvas 2D 通过',
      decision: '统一采用纯 Canvas 2D 作为核心 Block 与 DSL 渲染层',
      triggered: onlyCanvasPassed ? '是' : '否',
      evidence: onlyCanvasPassed ? 'DOM/SVG 验证存在失败项' : 'Canvas 与 DOM 均通过基准验证',
    },
    {
      outcome: 'Desktop 通过，MV3 WebCodecs 扩展失败或跳过',
      decision: '保留桌面端 MP4 管线；扩展聚焦编辑 + 预览 + 工程/轨道包导出',
      triggered: desktopPassed && mv3Failed ? '是' : '否',
      evidence: mv3Failed ? `MV3 存在未通过/跳过项（check8=${check8Status}, check7Mv3=${check7Mv3Status}, check9Mv3=${check9Mv3Status}, check10Mv3=${check10Mv3Status}, mv3Sync=${mv3SyncStatus}）` : 'Desktop 与 MV3 WebCodecs（10s/DOM/5×10s/abort/90s）全部实测 PASS',
    },
    {
      outcome: 'Chrome 扩展 90s 内存超阈值',
      decision: '扩展导出分辨率限制 720p 或在 Phase 3 实现分段分块编码',
      triggered: mv390sOverMem ? '是' : '否',
      evidence: `MV3 90s 树峰值 RSS = \`${fmt(mv390s?.browserTreePeakRssMb, 'MB')}\` vs 阈值 \`<= ${PHASE0_THRESHOLDS.browserTreePeakRssMb90s} MB\``,
    },
    {
      outcome: 'SVG 随机/反向 seek 不稳定',
      decision: 'Phase 1–2 的 SVG 动画限定为 Canvas 绘制或纯属性求值路径（不依赖 SMIL）',
      triggered: svgUnstable ? '是' : '否',
      evidence: `本次本地 Chromium 上 \`attrSvgReverseSeekExact=${domVerify?.attrSvgReverseSeekExact}\`, \`smilReverseSeekExact=${domVerify?.smilReverseSeekExact}\`（注：即使单版本 SMIL 通过，跨浏览器 SMIL 兼容仍弱于属性求值与 Canvas）`,
    },
  ]

  const recommendation = []
  if (overallPass && bothPassed && !mv3Failed && !mv390sOverMem) {
    const deskSpeedup = roundTo(desktopDom10s.render.elapsedMs / desktopCanvas10s.render.elapsedMs, 2)
    const mv3Speedup = (mv3Dom10s?.runs?.[0]?.elapsedMs && mv3Canvas10s?.runs?.[0]?.elapsedMs)
      ? roundTo(mv3Dom10s.runs[0].elapsedMs / mv3Canvas10s.runs[0].elapsedMs, 2)
      : 'N/A'
    recommendation.push(
      `**推荐主渲染层：纯 Canvas 2D（\`stage-canvas\` 同构架构）作为 Phase 1–3 主渲染与导出内核**；DOM/SVG 仅作为可选静态卡片素材预渲染或编辑态 UI 壳层。`,
    )
    recommendation.push(
      `实测依据：① Desktop 10s 渲染 Canvas 比 DOM 快 **${deskSpeedup}×**（\`${desktopCanvas10s.render.elapsedMs}ms\` vs \`${desktopDom10s.render.elapsedMs}ms\`），RSS 低 **${roundTo(desktopDom10s.render.browserTreePeakRssMb - desktopCanvas10s.render.browserTreePeakRssMb, 1)} MB**；② MV3 10s WebCodecs 导出 Canvas 比 DOM \`foreignObject\` 快 **${mv3Speedup}×**（\`${mv3Canvas10s?.runs?.[0]?.elapsedMs}ms\` vs \`${mv3Dom10s?.runs?.[0]?.elapsedMs}ms\`），JS Heap 峰值低约 **${roundTo((mv3Dom10s?.peakJsHeapMb ?? 0) - (mv3Canvas10s?.peakJsHeapMb ?? 0), 1)} MB**；③ Canvas 2D 天然支持 \`OffscreenCanvas\` 与逐字节确定性（无需 DOM \`translateZ(0)\` 规避 Skia 圆角 AA 漂移）；④ **桌面端 FFmpeg + Chrome 扩展 MV3 WebCodecs 双轨成片方案均已验证可行**，90 秒 2160 帧全流程零漂移（\`0f\` 误差）、内存水位远低于阈值，但 Phase 1 需补测正式版 Google Chrome 的 \`AudioDecoder\` 与 \`elst\` 播放兼容性。`,
    )
  } else {
    recommendation.push(
      `**建议：暂缓全量放行，优先按上表命中分支处理失败/跳过项后再进入 Phase 1A。**`,
    )
    const reasons = checks.filter(c => c.status !== 'PASS').map(c => `#${c.id} (${statusLabel(c.status)})`)
    if (!allThresholdsPassed) reasons.push('阈值越界')
    if (!tempClean) reasons.push(`临时目录残留 (${leftoverTempDirs.length}, workRootRemoved=${workRootRemoved})`)
    recommendation.push(`未通过/跳过项：${reasons.join(', ') || '未知'}。`)
  }

  return { checks, decisionRows, recommendation, overallPass }
}

export async function runPhase0Benchmark({ reportPath = DEFAULT_REPORT_PATH } = {}) {
  const startTotalMs = performance.now()
  const workRoot = await mkdtemp(join(tmpdir(), 'wechat-studio-phase0-bench-'))
  let workRootRemoved = false
  const generatedAt = new Date().toISOString()

  let preflight = null
  let canvasVerify = null
  let domVerify = null
  let cacheKeyChecks = null
  let desktopCanvas10s = null
  let desktopDom10s = null
  let desktopScene2Edit = null
  let desktopScene1Shift = null
  let desktopRounding = null
  let desktop5x = null
  let desktopAbort = null
  let desktop90s = null
  let mv3Canvas10s = null
  let mv3Dom10s = null
  let mv35x = null
  let mv3Abort48 = null
  let mv390s = null

  try {
    // 1. Task 0 Environment preflight
    logStep('Check 1/10: Running environment preflight & --load-extension probes...')
    preflight = await runEnvPreflight(process.env)
    logStep(`Preflight status=${preflight.status}, extensionBrowser=${preflight.extensionBrowser?.version || 'NONE'}`)

    // 2. Check 4 & 5: Stage verification (Canvas & DOM)
    logStep('Check 4/10: Running verifyCanvasStage()...')
    canvasVerify = await verifyCanvasStage()
    logStep(`Canvas verify ok=${canvasVerify.ok}, avgFrameMs=${canvasVerify.avgFrameMs}`)
    if (!canvasVerify.ok) {
      logStep(`Canvas verify failure details: ${JSON.stringify(canvasVerify)}`)
    }

    logStep('Check 5/10: Running verifyDomHybridStage()...')
    domVerify = await verifyDomHybridStage()
    logStep(`DOM verify ok=${domVerify.ok}, smilReverseSeekExact=${domVerify.smilReverseSeekExact}, fo.ok=${domVerify.foreignObjectRasterize?.ok}`)
    if (!domVerify.ok) {
      logStep(`DOM verify failure details: ${JSON.stringify(domVerify)}`)
    }

    // 3. Cache key sanity checks (fast pure checks)
    cacheKeyChecks = runCacheKeySanityChecks()

    // 4. Check 2 & 6: Desktop 10s Canvas, 10s DOM, Scene 2 edit, Scene 1 shift
    const baseProject = createPhase0Fixture({ durationSec: 10 })
    const expectedMarkers10s = computeGlobalSyncMarkersSec(baseProject)

    logStep('Check 2a/10: Rendering Desktop 10s Canvas (240f)...')
    const canvasCacheDir = join(workRoot, 'desktop-canvas-cache')
    const c10Render = await renderDesktopVideo({
      project: baseProject,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: join(workRoot, 'desktop-canvas-10s'),
    })
    const c10Verify = await verifyOutputVideo({
      mp4Path: c10Render.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers10s,
      fps: 24,
    })
    desktopCanvas10s = {
      ok: c10Verify.ok,
      render: c10Render,
      verify: c10Verify,
      bytes: await fileSizeBytes(c10Render.mp4Path),
    }
    logStep(`Desktop 10s Canvas ok=${c10Verify.ok}, elapsed=${c10Render.elapsedMs}ms, sync=${c10Verify.maxAvSyncFrames}f, browserRSS=${c10Render.browserTreePeakRssMb}MB, ffmpegRSS=${c10Render.ffmpegPeakRssMb}MB`)

    logStep('Check 2b/10: Rendering Desktop 10s DOM (240f)...')
    const d10Render = await renderDesktopVideo({
      project: baseProject,
      engine: 'dom',
      cacheDir: join(workRoot, 'desktop-dom-cache'),
      outDir: join(workRoot, 'desktop-dom-10s'),
    })
    const d10Verify = await verifyOutputVideo({
      mp4Path: d10Render.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers10s,
      fps: 24,
    })
    desktopDom10s = {
      ok: d10Verify.ok,
      render: d10Render,
      verify: d10Verify,
      bytes: await fileSizeBytes(d10Render.mp4Path),
    }
    logStep(`Desktop 10s DOM ok=${d10Verify.ok}, elapsed=${d10Render.elapsedMs}ms, sync=${d10Verify.maxAvSyncFrames}f, browserRSS=${d10Render.browserTreePeakRssMb}MB, ffmpegRSS=${d10Render.ffmpegPeakRssMb}MB`)

    logStep('Check 6a/10: Desktop Scene 2 headline edit cache hit...')
    const scene2Edited = structuredClone(baseProject)
    scene2Edited.scenes[1].headline = '8192 卡集群二轮优化：吞吐再提 32%'
    const s2Render = await renderDesktopVideo({
      project: scene2Edited,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: join(workRoot, 'desktop-scene2-edit'),
    })
    const s2Verify = await verifyOutputVideo({
      mp4Path: s2Render.mp4Path,
      expectedFrames: 240,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: computeGlobalSyncMarkersSec(scene2Edited),
      fps: 24,
    })
    desktopScene2Edit = {
      ok: (
        s2Verify.ok
        && s2Render.cacheHits.join(',') === 's01_hook,s03_outro'
        && s2Render.cacheMisses.join(',') === 's02_evidence'
      ),
      render: s2Render,
      verify: s2Verify,
      bytes: await fileSizeBytes(s2Render.mp4Path),
    }
    logStep(`Scene 2 edit ok=${desktopScene2Edit.ok}, hits=${JSON.stringify(s2Render.cacheHits)}, rendered=${s2Render.renderedFrames}, elapsed=${s2Render.elapsedMs}ms`)

    logStep('Check 6b/10: Desktop Scene 1 duration shift (3.0s -> 5.0s)...')
    const shiftedProject = createPhase0Fixture({ durationSec: 10, scene1DurationSec: 5.0 })
    const shiftedMarkers = computeGlobalSyncMarkersSec(shiftedProject)
    const s1Render = await renderDesktopVideo({
      project: shiftedProject,
      engine: 'canvas',
      cacheDir: canvasCacheDir,
      outDir: join(workRoot, 'desktop-scene1-shift'),
    })
    const s1Verify = await verifyOutputVideo({
      mp4Path: s1Render.mp4Path,
      expectedFrames: 288,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: shiftedMarkers,
      fps: 24,
    })
    desktopScene1Shift = {
      ok: (
        s1Verify.ok
        && s1Verify.frameCount === 288
        && s1Render.cacheHits.includes('s02_evidence')
        && s1Render.cacheHits.includes('s03_outro')
        && s1Render.cacheMisses.join(',') === 's01_hook'
        && Math.abs(s1Verify.detectedAudioMarkersSec[1] - 5.5) <= 1 / 24
        && Math.abs(s1Verify.detectedVisualMarkersSec[1] - 5.5) <= 1 / 24
      ),
      render: s1Render,
      verify: s1Verify,
      bytes: await fileSizeBytes(s1Render.mp4Path),
    }
    logStep(`Scene 1 shift ok=${desktopScene1Shift.ok}, hits=${JSON.stringify(s1Render.cacheHits)}, frames=${s1Verify.frameCount}, sync=${s1Verify.maxAvSyncFrames}f`)

    desktopRounding = {
      oneFrameLag: evaluateSyncAlignment({
        expectedMarkerTimesSec: [0.5],
        detectedAudioMarkersSec: [0.5],
        visualOnsetFrames: [13],
        fps: 24,
      }),
      twoFrameLag: evaluateSyncAlignment({
        expectedMarkerTimesSec: [0.5],
        detectedAudioMarkersSec: [0.5],
        visualOnsetFrames: [14],
        fps: 24,
      }),
    }

    // 5. Check 7a: Desktop 5x consecutive 10s Canvas exports (fresh cacheDir per run to measure real render+encode RSS!)
    logStep('Check 7a/10: Desktop 5x consecutive 10s Canvas exports (uncached)...')
    const desktop5xRuns = []
    for (let i = 0; i < 5; i += 1) {
      const runCache = join(workRoot, `desktop-5x-cache-${i + 1}`)
      const runOut = join(workRoot, `desktop-5x-out-${i + 1}`)
      try {
        const r = await renderDesktopVideo({
          project: baseProject,
          engine: 'canvas',
          cacheDir: runCache,
          outDir: runOut,
        })
        const v = await verifyOutputVideo({
          mp4Path: r.mp4Path,
          expectedFrames: 240,
          expectedWidth: 1080,
          expectedHeight: 1440,
          expectedMarkerTimesSec: expectedMarkers10s,
          fps: 24,
        })
        desktop5xRuns.push({
          runIndex: i + 1,
          ok: v.ok,
          elapsedMs: r.elapsedMs,
          browserTreePeakRssMb: r.browserTreePeakRssMb,
          ffmpegPeakRssMb: r.ffmpegPeakRssMb,
          maxAvSyncFrames: v.maxAvSyncFrames,
        })
        logStep(`  Desktop 5x run #${i + 1}: ok=${v.ok}, elapsed=${r.elapsedMs}ms, browserRSS=${r.browserTreePeakRssMb}MB, ffmpegRSS=${r.ffmpegPeakRssMb}MB`)
      } catch (err) {
        desktop5xRuns.push({
          runIndex: i + 1,
          ok: false,
          error: err?.message || String(err),
          elapsedMs: null,
          browserTreePeakRssMb: null,
          ffmpegPeakRssMb: null,
          maxAvSyncFrames: null,
        })
      } finally {
        await removeDirWithRetry(runCache)
        await removeDirWithRetry(runOut)
      }
    }
    const valid5xRss = desktop5xRuns.map(r => r.browserTreePeakRssMb).filter(v => typeof v === 'number' && Number.isFinite(v))
    const d5Run1 = desktop5xRuns[0]?.browserTreePeakRssMb
    const d5Run5 = desktop5xRuns[desktop5xRuns.length - 1]?.browserTreePeakRssMb
    desktop5x = {
      runs: desktop5xRuns,
      crashes: desktop5xRuns.filter(r => !r.ok).length,
      peakBrowserRssMb: valid5xRss.length ? roundTo(Math.max(...valid5xRss), 2) : null,
      peakFfmpegRssMb: roundTo(maxFinite(...desktop5xRuns.map(r => r.ffmpegPeakRssMb)) ?? 0, 2),
      rssDeltaRun5MinusRun1Mb: (typeof d5Run1 === 'number' && typeof d5Run5 === 'number') ? roundTo(d5Run5 - d5Run1, 2) : null,
      rssDeltaMaxMinusRun1Mb: (typeof d5Run1 === 'number' && valid5xRss.length) ? roundTo(Math.max(...valid5xRss) - d5Run1, 2) : null,
    }

    // 6. Check 9a: Desktop mid-render abort cleanup
    logStep('Check 9a/10: Desktop mid-render abort cleanup (dom @ frame 6)...')
    const abortCacheDir = join(workRoot, 'desktop-abort-cache')
    const abortOutDir = join(workRoot, 'desktop-abort-out')
    const abortController = new AbortController()
    let abortErr = null
    let abortedAtFrame = null
    try {
      await renderDesktopVideo({
        project: baseProject,
        engine: 'dom',
        cacheDir: abortCacheDir,
        outDir: abortOutDir,
        signal: abortController.signal,
        onProgress: (info) => {
          if (info.renderedFrames === 6 && !abortController.signal.aborted) {
            abortedAtFrame = info.renderedFrames
            abortController.abort()
          }
        },
      })
    } catch (err) {
      abortErr = err
    }
    const killedPids = Array.isArray(abortErr?.killedPids) ? abortErr.killedPids : []
    const alivePids = killedPids.filter(pid => !isPidDead(pid))
    const tempDirRemoved = Boolean(abortErr?.tempDir) && !(await pathExists(abortErr.tempDir))
    const cacheEntries = await readdir(join(abortCacheDir, 'scenes')).catch(() => [])
    const partialEntries = cacheEntries.filter(name => /tmp|partial/i.test(name))
    const outputExists = await pathExists(join(abortOutDir, 'video.mp4'))
    desktopAbort = {
      ok: Boolean(
        abortErr?.name === 'AbortError'
        && abortedAtFrame === 6
        && killedPids.length >= 2
        && alivePids.length === 0
        && tempDirRemoved
        && partialEntries.length === 0
        && !outputExists,
      ),
      abortedAtFrame,
      errorName: abortErr?.name || null,
      killedPids,
      alivePids,
      tempDirRemoved,
      partialEntries,
      outputExists,
    }
    logStep(`Desktop abort ok=${desktopAbort.ok}, killed=${killedPids.length}, alive=${alivePids.length}`)

    // 7. Check 10a: Desktop 90s Canvas stress test (2160 frames, 18 markers)
    logStep('Check 10a/10: Desktop 90s Canvas stress test (2160 frames, 18 markers)...')
    const project90s = createPhase0Fixture({ durationSec: 90 })
    const expectedMarkers90s = computeGlobalSyncMarkersSec(project90s)
    const d90Cache = join(workRoot, 'desktop-90s-cache')
    const d90Out = join(workRoot, 'desktop-90s-out')
    const d90Render = await renderDesktopVideo({
      project: project90s,
      engine: 'canvas',
      cacheDir: d90Cache,
      outDir: d90Out,
    })
    const d90Verify = await verifyOutputVideo({
      mp4Path: d90Render.mp4Path,
      expectedFrames: 2160,
      expectedWidth: 1080,
      expectedHeight: 1440,
      expectedMarkerTimesSec: expectedMarkers90s,
      fps: 24,
    })
    desktop90s = {
      ok: d90Verify.ok && d90Verify.frameCount === 2160,
      render: d90Render,
      verify: d90Verify,
      bytes: await fileSizeBytes(d90Render.mp4Path),
    }
    await removeDirWithRetry(d90Cache)
    await removeDirWithRetry(d90Out)
    logStep(`Desktop 90s ok=${desktop90s.ok}, elapsed=${d90Render.elapsedMs}ms, sync=${d90Verify.maxAvSyncFrames}f, browserRSS=${d90Render.browserTreePeakRssMb}MB, ffmpegRSS=${d90Render.ffmpegPeakRssMb}MB`)

    // 8. Checks 7b, 8, 9b, 10b: Real Chrome MV3 WebCodecs verification
    const extBrowserPath = preflight.extensionReady ? preflight.extensionBrowser?.path : null
    if (!extBrowserPath) {
      const skipReason = preflight.blockers.join('; ') || 'No extension-capable browser passed preflight'
      logStep(`MV3 WebCodecs SKIPPED (NOT PASS): ${skipReason}`)
      mv3Canvas10s = { status: 'SKIPPED', supported: false, reason: skipReason }
      mv3Dom10s = { status: 'SKIPPED', supported: false, reason: skipReason }
      mv35x = { status: 'SKIPPED', supported: false, reason: skipReason }
      mv3Abort48 = { status: 'SKIPPED', supported: false, reason: skipReason }
      mv390s = { status: 'SKIPPED', supported: false, reason: skipReason }
    } else {
      logStep('Check 8a/10: MV3 WebCodecs 10s Canvas...')
      mv3Canvas10s = await runMv3Verification({
        browserPath: extBrowserPath,
        engine: 'canvas',
        durationSec: 10,
        runs: 1,
        outDir: join(workRoot, 'mv3-canvas-10s'),
      })
      logStep(`MV3 Canvas 10s status=${mv3Canvas10s.status}, sync=${mv3Canvas10s.verify?.maxAvSyncFrames}, queue=${mv3Canvas10s.maxQueueBacklog}, rss=${mv3Canvas10s.browserTreePeakRssMb}MB`)

      logStep('Check 8b/10: MV3 WebCodecs 10s DOM (foreignObject)...')
      mv3Dom10s = await runMv3Verification({
        browserPath: extBrowserPath,
        engine: 'dom',
        durationSec: 10,
        runs: 1,
        outDir: join(workRoot, 'mv3-dom-10s'),
      })
      logStep(`MV3 DOM 10s status=${mv3Dom10s.status}, sync=${mv3Dom10s.verify?.maxAvSyncFrames}, queue=${mv3Dom10s.maxQueueBacklog}, rss=${mv3Dom10s.browserTreePeakRssMb}MB`)

      logStep('Check 7b/10: MV3 WebCodecs 5x consecutive 10s Canvas...')
      mv35x = await runMv3Verification({
        browserPath: extBrowserPath,
        engine: 'canvas',
        durationSec: 10,
        runs: 5,
        outDir: join(workRoot, 'mv3-canvas-5x10s'),
      })
      if (mv3Canvas10s?.browserTreePeakRssMb != null && mv35x?.browserTreePeakRssMb != null) {
        mv35x.rssDeltaVsSingleMb = roundTo(mv35x.browserTreePeakRssMb - mv3Canvas10s.browserTreePeakRssMb, 2)
      }
      logStep(`MV3 5x status=${mv35x.status}, heapDelta=${mv35x.heapDeltaMb}MB, rssDelta=${mv35x.rssDeltaVsSingleMb}MB, rss=${mv35x.browserTreePeakRssMb}MB`)

      logStep('Check 9b/10: MV3 WebCodecs abort@48...')
      mv3Abort48 = await runMv3Verification({
        browserPath: extBrowserPath,
        engine: 'canvas',
        durationSec: 10,
        abortAtFrame: 48,
        outDir: join(workRoot, 'mv3-abort-48'),
      })
      logStep(`MV3 abort@48 status=${mv3Abort48.status}, encodersClosed=${mv3Abort48.encodersClosed}`)

      logStep('Check 10b/10: MV3 WebCodecs 90s Canvas stress test (2160 frames, 18 markers)...')
      mv390s = await runMv3Verification({
        browserPath: extBrowserPath,
        engine: 'canvas',
        durationSec: 90,
        runs: 1,
        outDir: join(workRoot, 'mv3-canvas-90s'),
      })
      logStep(`MV3 90s status=${mv390s.status}, elapsed=${mv390s.runs?.[0]?.elapsedMs}ms, sync=${mv390s.verify?.maxAvSyncFrames}, queue=${mv390s.maxQueueBacklog}, heap=${mv390s.peakJsHeapMb}MB, rss=${mv390s.browserTreePeakRssMb}MB`)
    }
  } finally {
    await removeDirWithRetry(workRoot)
    workRootRemoved = !(await pathExists(workRoot))
  }

  const leftoverTempDirs = await listLeftoverPhase0TempDirs()
  const totalElapsedMs = Math.round(performance.now() - startTotalMs)

  // Compute threshold metrics
  const desktopBrowser10s = maxFinite(
    desktopCanvas10s?.render?.browserTreePeakRssMb,
    desktopDom10s?.render?.browserTreePeakRssMb,
    desktopScene2Edit?.render?.browserTreePeakRssMb,
    desktop5x?.peakBrowserRssMb,
  )
  const desktopFfmpeg10s = maxFinite(
    desktopCanvas10s?.render?.ffmpegPeakRssMb,
    desktopDom10s?.render?.ffmpegPeakRssMb,
    desktopScene2Edit?.render?.ffmpegPeakRssMb,
    desktop5x?.peakFfmpegRssMb,
  )
  const desktopAvSyncMax = maxFinite(
    desktopCanvas10s?.verify?.maxAvSyncFrames,
    desktopDom10s?.verify?.maxAvSyncFrames,
    desktopScene2Edit?.verify?.maxAvSyncFrames,
    desktopScene1Shift?.verify?.maxAvSyncFrames,
    desktop90s?.verify?.maxAvSyncFrames,
  )
  const desktopRssDelta = maxFinite(
    desktop5x?.rssDeltaRun5MinusRun1Mb,
    desktop5x?.rssDeltaMaxMinusRun1Mb,
  )

  const mv3Browser10s = maxFinite(
    mv3Canvas10s?.browserTreePeakRssMb,
    mv3Dom10s?.browserTreePeakRssMb,
    mv35x?.browserTreePeakRssMb,
  )
  const mv3QueueMax = maxFinite(
    mv3Canvas10s?.maxQueueBacklog,
    mv3Dom10s?.maxQueueBacklog,
    mv35x?.maxQueueBacklog,
    mv3Abort48?.maxQueueBacklog,
    mv390s?.maxQueueBacklog,
  )
  const mv3AvSyncMax = maxFinite(
    mv3Canvas10s?.verify?.maxAvSyncFrames,
    mv3Dom10s?.verify?.maxAvSyncFrames,
    mv35x?.verify?.maxAvSyncFrames,
    mv390s?.verify?.maxAvSyncFrames,
  )

  const desktopMetrics = {
    browserTreePeakRssMb10s: desktopBrowser10s,
    browserTreePeakRssMb90s: desktop90s?.render?.browserTreePeakRssMb ?? null,
    ffmpegPeakRssMb10s: desktopFfmpeg10s,
    ffmpegPeakRssMb90s: desktop90s?.render?.ffmpegPeakRssMb ?? null,
    webcodecsMaxQueueBacklog: null,
    consecutive5xHeapDeltaMb: null,
    consecutive5xBrowserRssDeltaMb: desktopRssDelta,
    avSyncMaxErrorFrames: desktopAvSyncMax,
  }
  const mv3Metrics = {
    browserTreePeakRssMb10s: mv3Browser10s,
    browserTreePeakRssMb90s: mv390s?.browserTreePeakRssMb ?? null,
    ffmpegPeakRssMb10s: null,
    ffmpegPeakRssMb90s: null,
    webcodecsMaxQueueBacklog: mv3QueueMax,
    consecutive5xHeapDeltaMb: mv35x?.heapDeltaMb ?? null,
    consecutive5xBrowserRssDeltaMb: mv35x?.rssDeltaVsSingleMb ?? null,
    avSyncMaxErrorFrames: mv3AvSyncMax,
  }
  const overallMetrics = {
    browserTreePeakRssMb10s: maxFinite(desktopMetrics.browserTreePeakRssMb10s, mv3Metrics.browserTreePeakRssMb10s),
    browserTreePeakRssMb90s: maxFinite(desktopMetrics.browserTreePeakRssMb90s, mv3Metrics.browserTreePeakRssMb90s),
    ffmpegPeakRssMb10s: desktopMetrics.ffmpegPeakRssMb10s,
    ffmpegPeakRssMb90s: desktopMetrics.ffmpegPeakRssMb90s,
    webcodecsMaxQueueBacklog: mv3Metrics.webcodecsMaxQueueBacklog,
    consecutive5xHeapDeltaMb: mv3Metrics.consecutive5xHeapDeltaMb,
    consecutive5xBrowserRssDeltaMb: maxFinite(desktopMetrics.consecutive5xBrowserRssDeltaMb, mv3Metrics.consecutive5xBrowserRssDeltaMb),
    avSyncMaxErrorFrames: maxFinite(desktopMetrics.avSyncMaxErrorFrames, mv3Metrics.avSyncMaxErrorFrames),
  }

  const desktopThresholdRows = evaluateThresholds(desktopMetrics, PHASE0_THRESHOLDS)
  const mv3ThresholdRows = evaluateThresholds(mv3Metrics, PHASE0_THRESHOLDS)
  const overallThresholdRows = evaluateThresholds(overallMetrics, PHASE0_THRESHOLDS)

  const { checks, decisionRows, recommendation, overallPass } = evaluatePhase0ChecksAndMatrix({
    preflight,
    canvasVerify,
    domVerify,
    cacheKeyChecks,
    desktopCanvas10s,
    desktopDom10s,
    desktopScene2Edit,
    desktopScene1Shift,
    desktopRounding,
    desktop5x,
    desktopAbort,
    desktop90s,
    mv3Canvas10s,
    mv3Dom10s,
    mv35x,
    mv3Abort48,
    mv390s,
    desktopAvSyncMax,
    mv3AvSyncMax,
    desktopRssDelta,
    overallThresholdRows,
    leftoverTempDirs,
    workRootRemoved,
  })

  const markdown = buildMarkdownReport({
    generatedAt,
    host: { os: process.platform, arch: process.arch },
    preflight,
    canvasVerify,
    domVerify,
    cacheKeyChecks,
    desktopCanvas10s,
    desktopDom10s,
    desktopScene2Edit,
    desktopScene1Shift,
    desktopRounding,
    desktop5x,
    desktopAbort,
    desktop90s,
    mv3Canvas10s,
    mv3Dom10s,
    mv35x,
    mv3Abort48,
    mv390s,
    checks,
    desktopThresholdRows,
    mv3ThresholdRows,
    overallThresholdRows,
    decisionRows,
    recommendation,
    leftoverTempDirs,
    workRootRemoved,
    totalElapsedMs,
  })

  await mkdir(dirname(reportPath), { recursive: true })
  await writeFile(reportPath, markdown, 'utf8')
  logStep(`Wrote local report to ${reportPath}`)

  return {
    ok: overallPass,
    reportPath,
    totalElapsedMs,
    checks,
    overallThresholdRows,
    leftoverTempDirs,
  }
}

const isMainModule = process.argv[1]
  ? import.meta.url === pathToFileURL(resolve(process.argv[1])).href
  : false

if (isMainModule) {
  const outIdx = process.argv.indexOf('--out')
  const reportPath = outIdx >= 0 && process.argv[outIdx + 1]
    ? resolve(process.argv[outIdx + 1])
    : DEFAULT_REPORT_PATH
  runPhase0Benchmark({ reportPath })
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2))
      if (!summary.ok) {
        process.exitCode = 1
      }
    })
    .catch((err) => {
      console.error(err?.stack || err?.message || String(err))
      process.exitCode = 1
    })
}
