# Video Studio Phase 0 (Rendering & Cross-Host Verification Spike) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and execute an isolated Phase 0 technical spike that verifies local browser/FFmpeg readiness, deterministic `1080×1440 @ 24fps` rendering, Canvas 2D vs. DOM/SVG hybrid parity, two-level scene/global caching, desktop Chrome+FFmpeg output, real Chrome MV3 WebCodecs encoding (10s & 90s AV-sync), and full process-tree memory pressure — ending with a local data-backed decision report for user review before Phase 1A begins.

**Architecture:** All Phase 0 code lives isolated under `scripts/video-phase0/`, touching zero production UI or runtime files. Fast pure-JS unit tests live in `test/video-phase0.test.js` (included in default `npm test`), while heavy Chrome CDP / FFmpeg / MV3 integration checks live in `scripts/video-phase0/integration.test.mjs` (excluded from default `npm test`, invoked explicitly via `node --test scripts/video-phase0/integration.test.mjs`). Two interchangeable deterministic stage runtimes (`stage-canvas.mjs` and `stage-dom-hybrid.mjs`) implement the identical `init` / `renderSceneAt(sceneId, localT, opts)` contract over a shared shell and 10s/90s fixture, enabling safe parallel execution of Tasks 3 and 4.

**Tech Stack:** Node.js `>=20` (ESM, `node:test`, built-in `WebSocket`), Headless Chrome/Chromium + Chrome for Testing (via CDP), FFmpeg/ffprobe, Chrome MV3 WebCodecs (`VideoEncoder` / `AudioEncoder`), zero new `package.json` runtime dependencies.

**Spec:** [docs/superpowers/specs/2026-12-22-article-to-video-studio-design.md](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/docs/superpowers/specs/2026-12-22-article-to-video-studio-design.md) (v2.1, Section 7 & Section 9.1; GitHub Issue #48).

## Global Constraints

- **Zero runtime dependencies**: `package.json` `dependencies` MUST remain empty; all Phase 0 scripts use Node built-ins (`node:crypto`, `node:child_process`, `node:fs/promises`, `node:http`, `node:zlib`, `WebSocket`), browser Web APIs, and existing `devDependencies` (`esbuild`).
- **Strict MV3 CSP**: Every browser/extension page MUST enforce `"script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"` matching `chrome/manifest.js` — zero `eval`, zero `new Function`, zero inline `<script>`.
- **Deterministic frame evaluation**: `renderSceneAt(sceneId, localT, opts)` MUST be pure in `(sceneId, localT)` — zero `setTimeout`, zero `requestAnimationFrame` state accumulation, zero `Math.random()`, zero external network requests.
- **Exact cache key contract**: `sceneCleanKey` MUST hash `{ rendererVersion, templateId, templateVersion, visualProps, localDuration, localCuePoints, width, height, fps, visualStyleTokens, fontFingerprint, referencedAssetsHash }` and MUST NOT include global `computedStartSec`.
- **No production files modified**: Phase 0 is an isolated spike; do NOT modify `client/`, `src/host.js`, `chrome/manifest.js`, or `src/backup.js` yet.
- **Test suite separation**: Default `npm test` MUST run only fast pure unit tests (`test/video-phase0.test.js`, `<2s`, zero Chrome/FFmpeg child processes). All heavy Chrome CDP, FFmpeg, MV3 extension, and 90s stress checks MUST live in `scripts/video-phase0/integration.test.mjs` and `scripts/video-phase0/run-benchmark.mjs`.
- **Truthful reporting (zero silent skips)**: Every failure, skip, unsupported browser, or environment limitation MUST be explicitly recorded as `FAIL` or `SKIPPED (NOT PASS)`. NEVER treat a skipped test as PASS.
- **Reporting boundary**: After Phase 0 completes, deliver the local report (`docs/superpowers/plans/2026-12-22-video-studio-phase0-report.md`) for user review FIRST. Do NOT post back to GitHub Issue #48 and do NOT begin Phase 1A.
- **Phase 1A carry-over note (recorded from design approval)**: Until Phase 1C adds video entity conflict-copying to `src/cloud-merge.js`, Phase 1A `video_works/` will participate in local backup only and remain excluded from cloud sync to avoid file-level merge corruption at `src/cloud-merge.js:1933`.
- **Pre-defined Resource & Stress Thresholds** (measured and evaluated in Tasks 5, 6, 7):

| Metric | 10s Standard Threshold | 90s Stress Threshold | Notes |
| :--- | :---: | :---: | :--- |
| `browserTreePeakRssMb` (browser + GPU + renderer + utility tree) | `<= 1500 MB` | `<= 2500 MB` | Sampled recursively via `ps` PID tree every 250ms |
| `ffmpegPeakRssMb` | `<= 512 MB` | `<= 768 MB` | Sampled via `ps` PID tree every 250ms |
| `webcodecsMaxQueueBacklog` (`VideoEncoder` + `AudioEncoder`) | `<= 16` | `<= 16` | Backpressure awaits `flush()` / drain when queue >= 8 |
| `consecutive5xHeapDeltaMb` (Run 5 vs. Run 1 JS heap) | `<= 64 MB` | N/A | Measured across 5 consecutive 10s MV3 exports |
| `consecutive5xBrowserRssDeltaMb` (Run 5 vs. Run 1 tree RSS) | `<= 250 MB` | N/A | Measured across 5 consecutive 10s exports |
| `avSyncMaxErrorFrames` (desktop & MV3 WebCodecs 10s + 90s) | `<= 1 frame` (`41.7ms`) | `<= 1 frame` (`41.7ms`) | Verified via shared `verifyOutputVideo()` |

- **Phase 0 Failure Decision Matrix** (applied in Task 7's report):

| Verification Outcome | Mandatory Architecture Decision |
| :--- | :--- |
| Canvas 2D & DOM/SVG hybrid both pass all 10 criteria | Pick by measured frame speed, maintenance cost, and Chinese typography/visual quality |
| Only Canvas 2D passes | Standardize on pure Canvas 2D as the primary block & DSL rendering layer |
| Desktop passes, MV3 WebCodecs extension fails | Keep desktop MP4 pipeline; Chrome extension focuses on editing + preview + project/track package export |
| 90s memory exceeds threshold in Chrome extension | Cap extension export resolution (`720p`) or implement segmented chunked encoding in Phase 3 |
| SVG random/reverse seek unstable | Restrict SVG animation in Phase 1–2 to Canvas-drawn or pure attribute-evaluated paths (no SMIL reliance) |

## Review Focus

1. **Google Chrome 159 silently ignoring `--load-extension`**: Branded Chrome 159 drops `--load-extension`, causing false-positive or hung MV3 tests if not probed → pinned in Task 0 by launching a minimal probe extension and verifying a real `chrome-extension://<id>/probe.html` target via CDP, prioritizing Chrome for Testing / Chromium binaries.
2. **Font-loading race on frame 0**: Chinese glyphs falling back on first paint before `document.fonts.ready` settles → pinned in Task 3 & Task 4 by asserting byte-identical frame-0 hash before and after seeking to `t = 5.0s` and back to `t = 0.0s`.
3. **SVG `foreignObject` canvas taint & SMIL reverse-seek drift**: Drawing `foreignObject` with non-inlined images throws `SecurityError` in MV3, and SMIL `<animate>` drifts on backward seeks (`4.0s → 1.0s`) → pinned in Task 4 by inlining `data:` URIs and recording exact forward vs. reverse seek parity.
4. **Cache collision across templates or shifted cues**: Same `templateVersion` + `visualProps` under different `templateId`, or same `localDuration` with shifted `localCuePoints`, returning stale cache → pinned in Task 2 unit tests.
5. **Global audio/subtitle desync after Scene 1 duration edit & orphaned child processes on abort**: Extending Scene 1 from `3.0s` to `5.0s` must reuse Scene 2 & 3 local caches while shifting Scene 2's audio & visual sync markers together (`<= 1 frame`), and aborting mid-render must kill Chrome/FFmpeg trees and remove temp dirs within 3s → pinned in Task 5 & Task 6.

---

## File Structure & Parallel Ownership

- `scripts/video-phase0/env-preflight.mjs` — **Task 0**: Discovers Node, FFmpeg/ffprobe, desktop headless Chrome, and **extension-compatible Chrome for Testing / Chromium**; runs a real `--load-extension` smoke probe verifying a live `chrome-extension://<id>/probe.html` page loads; provides `samplePidTreeRssMb(rootPid)` process-tree RSS sampler & threshold evaluator.
- `scripts/video-phase0/fixture.mjs` — **Task 1**: Standard 10s (3 scenes, 240 frames) and 90s (18 scenes, 2160 frames) fixtures, embedded PNG screenshot `data:` URI, deterministic 1000Hz sync-beep WAV generator, and PCM marker detector.
- `scripts/video-phase0/cache-key.mjs` — **Task 2**: `computeSceneCleanKey` (with `templateId` + `localCuePoints`), `computeGlobalCompositeKey`, `planInvalidation`, PLUS the thin shared stage harness shell (`scripts/video-phase0/stage-harness.html` + `scripts/video-phase0/stage-boot.mjs`) so Tasks 3 and 4 have zero overlapping files.
- `scripts/video-phase0/stage-canvas.mjs` + `scripts/video-phase0/verify-canvas.mjs` — **Task 3 (parallel-safe with Task 4)**: Pure Canvas 2D deterministic stage runtime + standalone Canvas verification module.
- `scripts/video-phase0/stage-dom-hybrid.mjs` + `scripts/video-phase0/verify-dom.mjs` — **Task 4 (parallel-safe with Task 3)**: DOM + CSS + inline SVG deterministic stage runtime, SMIL reverse-seek probe, `svg-foreignObject` rasterize probe + standalone DOM verification module.
- `scripts/video-phase0/desktop-render.mjs` — **Task 5**: Headless Chrome CDP + FFmpeg two-level cached renderer, process-tree RSS tracking (browser + FFmpeg), `AbortSignal` teardown, and shared `verifyOutputVideo()` (used by both Task 5 desktop & Task 6 MV3 WebCodecs!).
- `scripts/video-phase0/mv3-harness/manifest.json`, `runner.html`, `runner.js`, `mp4-muxer-mini.mjs`, `scripts/video-phase0/mv3-verify.mjs` — **Task 6**: Real Chrome MV3 extension WebCodecs harness (reusing Task 0 extension browser & Task 5 `verifyOutputVideo()` on both 10s and 90s MP4s), queue-backlog telemetry, 5x consecutive runs, abort safety, and 90s stress test.
- `scripts/video-phase0/integration.test.mjs` + `scripts/video-phase0/run-benchmark.mjs` — **Task 7**: Standalone heavy integration entrypoint (outside default `npm test`) + full benchmark orchestrator generating `docs/superpowers/plans/2026-12-22-video-studio-phase0-report.md`.
- `test/video-phase0.test.js` — Fast pure-JS unit tests ONLY (runs inside `npm test`, `<2s`, zero Chrome/FFmpeg spawning).

---

### Task 0: Environment Preflight, Extension-Compatible Browser Discovery & Process-Tree RSS Sampler

**Files:**
- Create: `scripts/video-phase0/env-preflight.mjs`
- Create: `test/video-phase0.test.js`

**Interfaces:**
- Consumes: `findHeadlessBrowser`, `findFfmpeg` from `src/xhs-cli-export.js`; Node built-ins (`node:child_process`, `node:fs/promises`, `node:os`, `node:path`).
- Produces:
  - `PHASE0_THRESHOLDS`: frozen object holding the exact thresholds from Global Constraints (`browserTreePeakRssMb10s: 1500`, `browserTreePeakRssMb90s: 2500`, `ffmpegPeakRssMb10s: 512`, `ffmpegPeakRssMb90s: 768`, `webcodecsMaxQueueBacklog: 16`, `consecutive5xHeapDeltaMb: 64`, `consecutive5xBrowserRssDeltaMb: 250`, `avSyncMaxErrorFrames: 1`).
  - `parsePsTreeOutput(psStdout: string, rootPid: number): { pids: number[], totalRssMb: number }` — pure parser for `ps -eo pid=,ppid=,rss=` output (summing RSS of `rootPid` and all transitive descendants in MB).
  - `samplePidTreeRssMb(rootPid: number): Promise<{ pids: number[], totalRssMb: number }>` — runs `ps -eo pid=,ppid=,rss=` and returns recursive tree RSS.
  - `createRssMonitor(getRootPids: () => number[], intervalMs?: 250): { stop(): Promise<{ peakMb: number, lastMb: number, samples: number }> }` — periodic sampler for browser tree & FFmpeg processes.
  - `discoverExtensionBrowsers(env?: NodeJS.ProcessEnv): Promise<Array<{ path: string, kind: 'chrome-for-testing' | 'chromium' | 'playwright-chromium' | 'edge' | 'brave' | 'chrome', version: string }>>` — probes in priority order: explicit `WECHAT_STUDIO_EXT_CHROME`, Chrome for Testing (`~/.cache/puppeteer/chrome/**`, `~/Library/Caches/ms-playwright/chromium-*/**`, `/Applications/Google Chrome for Testing.app`), `/Applications/Chromium.app`, Edge/Brave, and branded Chrome last (recording exact version string).
  - `probeExtensionLoadSupport(browserPath: string): Promise<{ supported: boolean, browserPath: string, version: string, extensionId: string | null, probePageLoaded: boolean, reason: string }>` — creates a minimal MV3 probe extension in `os.tmpdir()` (`manifest.json` with strict CSP + `probe.html` + `probe.js`), launches `browserPath` with `--headless=new --enable-extensions --load-extension=<dir> --remote-debugging-port=0`, inspects CDP `/json/list` targets and verifies a real `chrome-extension://<id>/probe.html` target loads and returns `window.__phase0ProbeOk === true`, then kills the browser and removes the temp dir.
  - `runEnvPreflight(env?: NodeJS.ProcessEnv): Promise<EnvPreflightReport>` — aggregates Node version, FFmpeg/ffprobe paths & versions, desktop browser path & version, extension-compatible browser probe result (`extensionBrowser` or `null` + detailed failure reasons for every candidate tried), and evaluates pass/blocked status truthfully (never treats missing extension browser as pass).
  - `evaluateThresholds(metrics, thresholds?): Array<{ metric, value, limit, status: 'PASS' | 'FAIL' | 'SKIPPED' }>`

- [ ] **Step 1: Write failing pure unit tests in `test/video-phase0.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PHASE0_THRESHOLDS,
  parsePsTreeOutput,
  evaluateThresholds,
} from '../scripts/video-phase0/env-preflight.mjs'

test('parsePsTreeOutput sums root PID and all recursive descendant RSS in MB', () => {
  const ps = [
    '  100     1  102400',
    '  101   100  204800',
    '  102   101   51200',
    '  200     1  999999',
  ].join('\n')
  const res = parsePsTreeOutput(ps, 100)
  assert.deepEqual(res.pids.sort((a, b) => a - b), [100, 101, 102])
  assert.equal(res.totalRssMb, 350) // (100 + 200 + 50) MB
})

test('evaluateThresholds marks null/skipped values as SKIPPED and violations as FAIL', () => {
  const rows = evaluateThresholds({
    browserTreePeakRssMb10s: 900,
    ffmpegPeakRssMb10s: 600,
    webcodecsMaxQueueBacklog: null,
  }, PHASE0_THRESHOLDS)
  const byMetric = Object.fromEntries(rows.map(r => [r.metric, r.status]))
  assert.equal(byMetric.browserTreePeakRssMb10s, 'PASS')
  assert.equal(byMetric.ffmpegPeakRssMb10s, 'FAIL')
  assert.equal(byMetric.webcodecsMaxQueueBacklog, 'SKIPPED')
})
```

- [ ] **Step 2: Run unit test to verify it fails**

Run: `node --test test/video-phase0.test.js`
Expected: FAIL with module not found (`scripts/video-phase0/env-preflight.mjs`).

- [ ] **Step 3: Implement `scripts/video-phase0/env-preflight.mjs` (plus CLI main when run directly)**

Implement all exported functions above. When run directly (`node scripts/video-phase0/env-preflight.mjs`), print a clean JSON summary of `runEnvPreflight()` so we immediately see which browsers on this machine support `--load-extension`! Note: search Playwright/Puppeteer/Chrome-for-Testing directories cleanly using `readdir` without shelling out to `find /`.

- [ ] **Step 4: Run unit tests AND run live environment preflight probe**

Run: `node --test test/video-phase0.test.js && node scripts/video-phase0/env-preflight.mjs`
Expected: Unit tests PASS; live preflight prints exact versions of FFmpeg, ffprobe, desktop Chrome, and extension-compatible browser probe results (truthfully showing whether Chrome for Testing / Chromium loaded `chrome-extension://<id>/probe.html`).

- [ ] **Step 5: Commit**

```bash
git add scripts/video-phase0/env-preflight.mjs test/video-phase0.test.js
git commit -m "feat(video-phase0): add Task 0 env preflight, extension browser probe, and PID-tree RSS monitor"
```

---

### Task 1: Standard 10s & 90s Fixtures + Deterministic Sync-Beep Audio Generator

**Files:**
- Create: `scripts/video-phase0/fixture.mjs`
- Modify: `test/video-phase0.test.js`

**Interfaces:**
- Consumes: Node built-ins (`node:zlib`, `node:buffer`).
- Produces:
  - `createPhase0Fixture({ durationSec?: 10 | 90, scene1DurationSec?: number }): Phase0Project`
    - `10s`: 3 scenes (`s01_hook`: `3.0s` or `scene1DurationSec`, `s02_evidence`: `4.0s`, `s03_outro`: `3.0s`), `1080×1440`, `24fps` (240 frames), Chinese headlines & subtitles, `localCuePoints`, `syncMarkersLocalSec: [0.5]` per scene, embedded valid 320×200 PNG screenshot `data:image/png;base64,...`, animated numeric metric (`0 → 285`), and SVG progress arc spec.
    - `90s`: 18 scenes × `5.0s` = `90.0s` (2160 frames), each with `syncMarkersLocalSec: [0.5]` (18 objective AV-sync checkpoints across the entire 90s timeline).
  - `computeGlobalSyncMarkersSec(project): number[]` — sums scene `localDuration` offsets + `syncMarkersLocalSec` to produce exact global expected marker timestamps.
  - `generateSyncBeepWav({ durationSec: number, sampleRate?: 44100, markerTimesSec: number[] }): Uint8Array` — 44.1kHz 16-bit stereo PCM WAV with `-28 dBFS` subtle ambient tone and `-3 dBFS` `1000 Hz` 40ms pulse at each exact `markerTimesSec[i]`.
  - `detectAudioMarkersSec(wavBytes: Uint8Array, { threshold?: number }): number[]` — detects pulse onset timestamps in seconds within `5ms`.

- [ ] **Step 1: Add failing fixture and sync-beep unit tests to `test/video-phase0.test.js`**

Assert:
1. `10s` fixture has `1080×1440`, `24fps`, 3 scenes, exact 240 frames, Chinese text in every scene, valid `data:image/png;base64,` screenshot asset, and `computeGlobalSyncMarkersSec` returns `[0.5, 3.5, 7.5]`.
2. `90s` fixture has 18 scenes, exact 2160 frames, and 18 global sync markers spanning `0.5s` to `85.5s`.
3. `generateSyncBeepWav` + `detectAudioMarkersSec` round-trips `[0.5, 3.5, 7.5]` within `5ms` (and also round-trips 18 markers on a 90s WAV within `5ms`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/video-phase0.test.js`
Expected: FAIL with module not found (`scripts/video-phase0/fixture.mjs`).

- [ ] **Step 3: Implement `scripts/video-phase0/fixture.mjs`**

Pure ESM module (also browser-safe if WAV/PNG bytes don't rely on Node-only APIs inside the fixture data, or keep pure JS PNG/CRC32/deflate in Node and export browser-consumable project JSON). Make sure `fixture.mjs` can be imported directly by `esbuild` for the MV3 browser bundle (avoid top-level `node:zlib` by using uncompressed stored PNG zlib blocks — 15 lines of pure JS, 100% browser + Node compatible!).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/video-phase0.test.js`
Expected: PASS (all Task 0 + Task 1 unit tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/video-phase0/fixture.mjs test/video-phase0.test.js
git commit -m "feat(video-phase0): add 10s/90s fixtures and browser-safe sync-beep WAV generator"
```

---

### Task 2: Two-Level Cache Key (`templateId` + `localCuePoints`), Invalidation Planner & Shared Stage Shell

**Files:**
- Create: `scripts/video-phase0/cache-key.mjs`
- Create: `scripts/video-phase0/stage-harness.html`
- Create: `scripts/video-phase0/stage-boot.mjs`
- Modify: `test/video-phase0.test.js`

**Interfaces:**
- Consumes: `Phase0Project` from Task 1.
- Produces:
  - `computeSceneCleanKey(scene, context): string` — canonical SHA-256 hex digest over `{ rendererVersion, templateId, templateVersion, visualProps, localDuration, localCuePoints, width, height, fps, visualStyleTokens, fontFingerprint, referencedAssetsHash }` (explicitly excluding `computedStartSec` / `computedEndSec`).
  - `computeGlobalCompositeKey(project, sceneCleanKeys): string`
  - `planInvalidation(prevProject, nextProject, { rendererVersion }): { invalidatedSceneIds, cachedSceneIds, rebuildGlobal: { subtitles, voiceConcat, bgmMix, finalMux } }`
  - **Shared Stage Contract (locks Tasks 3 & 4 for parallel execution)**:
    - `stage-harness.html`: Zero inline `<script>`, strict CSP `<meta http-equiv="Content-Security-Policy" content="script-src 'self' 'wasm-unsafe-eval'; object-src 'self';">`, `<canvas id="stage-canvas" width="1080" height="1440">`, `<div id="stage-dom">`, loads `<script type="module" src="./stage-boot.mjs"></script>`.
    - `stage-boot.mjs`: Reads `?engine=canvas|dom`, dynamically imports `./stage-canvas.mjs` (`createCanvasStage`) or `./stage-dom-hybrid.mjs` (`createDomHybridStage`), mounts on `#stage-canvas` / `#stage-dom`, and exposes `window.__phase0Stage` (`{ engine, rendererVersion, init, renderSceneAt, rasterizeToCanvas?, getMetrics }`) plus `window.__phase0CspViolations` array populated via `document.addEventListener('securitypolicyviolation', ...)`.

- [ ] **Step 1: Add failing cache-key and two-level invalidation tests to `test/video-phase0.test.js`**

Assert:
1. Changing `computedStartSec` leaves `sceneCleanKey` identical.
2. Changing ONLY `templateId` (same `templateVersion` and `visualProps`) changes `sceneCleanKey` (Review Focus #4).
3. Changing ONLY `localCuePoints` (same `localDuration`) changes `sceneCleanKey` (Review Focus #4).
4. Extending Scene 1 `localDuration` from `3.0` to `5.0` invalidates ONLY `s01_hook`, caches `['s02_evidence', 's03_outro']`, and sets `rebuildGlobal` all `true`.
5. Swapping Scene 2 & Scene 3 invalidates zero scenes and sets `rebuildGlobal` all `true`.
6. Editing only subtitle text (no cue/visual change) invalidates zero scenes and sets `rebuildGlobal: { subtitles: true, voiceConcat: false, bgmMix: false, finalMux: true }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/video-phase0.test.js`
Expected: FAIL with module not found (`scripts/video-phase0/cache-key.mjs`).

- [ ] **Step 3: Implement `cache-key.mjs`, `stage-harness.html`, and `stage-boot.mjs`**

Ensure `stage-harness.html` has zero inline script tags and `stage-boot.mjs` cleanly handles both `engine=canvas` and `engine=dom` via dynamic `import()` so Tasks 3 and 4 never touch `stage-harness.html` or `stage-boot.mjs`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/video-phase0.test.js`
Expected: PASS (all Task 0–2 unit tests, `<1s`).

- [ ] **Step 5: Commit**

```bash
git add scripts/video-phase0/cache-key.mjs scripts/video-phase0/stage-harness.html scripts/video-phase0/stage-boot.mjs test/video-phase0.test.js
git commit -m "feat(video-phase0): add two-level cache keys (with templateId) and shared CSP-strict stage shell"
```

---

### Task 3: Pure Canvas 2D Deterministic Stage Runtime *(Parallel-safe with Task 4)*

**Files:**
- Create: `scripts/video-phase0/stage-canvas.mjs`
- Create: `scripts/video-phase0/verify-canvas.mjs` (standalone Chrome CDP verification helper exported for `integration.test.mjs`)

**Interfaces:**
- Consumes: `Phase0Project` from Task 1; mounted by `stage-boot.mjs` from Task 2; `findHeadlessBrowser` from `src/xhs-cli-export.js`.
- Produces:
  - `createCanvasStage(canvas: HTMLCanvasElement | OffscreenCanvas): StageRuntime`
    - `rendererVersion: 'canvas-0.1'`
    - `async init(project, resolvedAssets): Promise<{ fontsLoaded: boolean, imagesDecoded: number }>` — awaits `document.fonts.ready` (if present) and decodes all `assets` images before returning.
    - `renderSceneAt(sceneId: string, localT: number, opts?: { showSubtitles?: boolean }): { sceneId, localT, activeCueIndex, syncFlashOn: boolean }` — pure evaluation drawing background, Chinese wrapped headline/body, Ken Burns decoded screenshot, `localCuePoints`-driven numeric counter, Canvas vector progress arc, subtitle capsule above `16%` bottom safe zone, and top-right `40×40` white sync-flash square whenever `localT` is in `[marker, marker + 1/fps)`.
  - `verifyCanvasStage(): Promise<{ ok, fontsLoaded, imagesDecoded, frame0Deterministic, reverseSeekDeterministic, syncFlashVerified, cspViolations, avgFrameMs }>` in `verify-canvas.mjs`.

- [ ] **Step 1: Write `scripts/video-phase0/verify-canvas.mjs` (failing verification check first)**

Check via headless Chrome CDP against `stage-harness.html?engine=canvas`:
1. `fontsLoaded === true` and `imagesDecoded >= 1`.
2. Frame-0 PNG SHA-256 right after `init()` equals Frame-0 PNG SHA-256 after seeking to `s02_evidence @ 2.5s` and back to `s01_hook @ 0.0s` (Review Focus #2).
3. Forward seek `s02_evidence @ 1.0s` equals reverse seek (`3.5s → 1.0s`) byte-for-byte.
4. Sync-flash pixel at `(1060, 20)` is bright (`R > 240`) at `localT = 0.50s` and background at `localT = 0.70s`.
5. `cspViolations.length === 0`.

- [ ] **Step 2: Run verification script to confirm it fails before implementation**

Run: `node scripts/video-phase0/verify-canvas.mjs`
Expected: FAIL because `stage-canvas.mjs` does not exist.

- [ ] **Step 3: Implement `scripts/video-phase0/stage-canvas.mjs`**

Pure browser + `OffscreenCanvas` compatible ESM module. Zero `eval`, zero timers, zero `Math.random()`.

- [ ] **Step 4: Run verification script to confirm it passes**

Run: `node scripts/video-phase0/verify-canvas.mjs`
Expected: PASS (`ok: true`, `frame0Deterministic: true`, `reverseSeekDeterministic: true`, `syncFlashVerified: true`, `cspViolations: []`).

- [ ] **Step 5: Commit**

```bash
git add scripts/video-phase0/stage-canvas.mjs scripts/video-phase0/verify-canvas.mjs
git commit -m "feat(video-phase0): implement deterministic Canvas 2D stage runtime and CDP verification"
```

---

### Task 4: DOM + CSS + SVG Hybrid Stage Runtime *(Parallel-safe with Task 3)*

**Files:**
- Create: `scripts/video-phase0/stage-dom-hybrid.mjs`
- Create: `scripts/video-phase0/verify-dom.mjs` (standalone Chrome CDP verification helper exported for `integration.test.mjs`)

**Interfaces:**
- Consumes: `Phase0Project` from Task 1; mounted by `stage-boot.mjs` from Task 2; `findHeadlessBrowser` from `src/xhs-cli-export.js`.
- Produces:
  - `createDomHybridStage(container: HTMLElement): StageRuntime & { rasterizeToCanvas(canvas: HTMLCanvasElement): Promise<{ ok: boolean, tainted: boolean, elapsedMs: number, error?: string }> }`
    - `rendererVersion: 'dom-hybrid-0.1'`
    - Same `init` / `renderSceneAt` contract as Task 3, rendering HTML/CSS Flexbox layout + inline `<svg>` attribute-driven progress ring + isolated `<svg id="smil-probe">` with `<animate>` tested via `pauseAnimations()` + `setCurrentTime(localT)` + top-right `40×40` white sync-flash div.
    - `rasterizeToCanvas(canvas)` serializes DOM into `<svg><foreignObject>` with inlined CSS & `data:` URI images, draws onto `canvas`, calls `getImageData(0, 0, 1, 1)` to test canvas taint truthfully (Review Focus #3).
  - `verifyDomHybridStage(): Promise<{ ok, fontsLoaded, imagesDecoded, frame0Deterministic, attrSvgReverseSeekExact, smilReverseSeekExact, foreignObjectRasterize: { ok, tainted, elapsedMs, error? }, syncFlashVerified, cspViolations, avgFrameMs }>` in `verify-dom.mjs`.

- [ ] **Step 1: Write `scripts/video-phase0/verify-dom.mjs` (failing verification check first)**

Verify via headless Chrome CDP against `stage-harness.html?engine=dom`:
1. `fontsLoaded === true`, `imagesDecoded >= 1`, `cspViolations.length === 0`.
2. Frame-0 hash pre-seek vs. post-seek (`s02_evidence @ 2.5s → s01_hook @ 0.0s`) is identical.
3. Attribute-driven SVG forward seek (`1.0s`) vs. reverse seek (`3.5s → 1.0s`) is identical (`attrSvgReverseSeekExact === true`), AND truthfully record `smilReverseSeekExact` from the SMIL probe element's computed attribute/screenshot diff (do NOT fake pass if SMIL drifts!).
4. Run `rasterizeToCanvas()` and truthfully record `{ ok, tainted, elapsedMs, error }`.
5. Verify top-right sync-flash indicator at `0.50s` vs. `0.70s`.

- [ ] **Step 2: Run verification script to confirm it fails before implementation**

Run: `node scripts/video-phase0/verify-dom.mjs`
Expected: FAIL because `stage-dom-hybrid.mjs` does not exist.

- [ ] **Step 3: Implement `scripts/video-phase0/stage-dom-hybrid.mjs`**

Clean DOM creation (zero `innerHTML` with `<script>`, zero inline handlers, zero CSS `transition`/`animation`), explicit `document.fonts.ready` + `img.decode()` gate, attribute-driven SVG ring + SMIL probe + `foreignObject` rasterizer.

- [ ] **Step 4: Run verification script to confirm it passes**

Run: `node scripts/video-phase0/verify-dom.mjs`
Expected: PASS (`ok: true`, truthful `smilReverseSeekExact` and `foreignObjectRasterize` telemetry printed).

- [ ] **Step 5: Commit**

```bash
git add scripts/video-phase0/stage-dom-hybrid.mjs scripts/video-phase0/verify-dom.mjs
git commit -m "feat(video-phase0): implement DOM+SVG hybrid stage runtime, SMIL probe, and foreignObject test"
```

---

### Task 5: Desktop Headless Chrome CDP + FFmpeg Two-Level Cached Renderer, Shared `verifyOutputVideo()` & Abort Safety

**Files:**
- Create: `scripts/video-phase0/desktop-render.mjs`

**Interfaces:**
- Consumes: `findHeadlessBrowser`, `findFfmpeg` from `src/xhs-cli-export.js`; `createRssMonitor` from Task 0; `createPhase0Fixture`, `computeGlobalSyncMarkersSec`, `generateSyncBeepWav`, `detectAudioMarkersSec` from Task 1; `computeSceneCleanKey` from Task 2; `stage-harness.html` + runtimes from Tasks 2–4.
- Produces:
  - `renderDesktopVideo({ project, engine: 'canvas' | 'dom', cacheDir, outDir, signal?: AbortSignal }): Promise<DesktopRenderReport>`
    - Reuses one headless Chrome CDP tab per render, renders each scene by **local time `localT = frameIdx / fps`** into `cacheDir/scenes/<sceneCleanKey>.mp4` (skipping on cache hit), runs global FFmpeg concat + sync-beep WAV mux to `outDir/video.mp4`.
    - Tracks `browserTreePeakRssMb` AND `ffmpegPeakRssMb` via Task 0's `createRssMonitor`.
    - On `signal` abort: kills Chrome & FFmpeg process trees (`SIGTERM` → `SIGKILL`), removes in-progress temp files, rejects with `AbortError`, and returns killed PIDs on error metadata for leak verification.
  - `verifyOutputVideo({ mp4Path, expectedFrames, expectedWidth?, expectedHeight?, expectedMarkerTimesSec, fps }): Promise<VideoVerificationResult>`
    - **Shared verifier reused by Task 6 MV3 WebCodecs!**
    - Runs `ffprobe` for exact `frameCount`, `width`, `height`, `durationSec`, `videoCodec`, `audioCodec`.
    - Extracts decoded PCM WAV via FFmpeg → calls `detectAudioMarkersSec()` for `detectedAudioMarkersSec`.
    - Crops top-right `40×40` sync-flash box across all frames via FFmpeg (`crop=40:40:1040:0,format=gray` rawvideo pipe) → computes bright-frame onset timestamps `detectedVisualMarkersSec`.
    - Computes exact `maxAvSyncFrames` across all paired audio/visual markers AND against `expectedMarkerTimesSec`, asserting alignment `<= 1 frame`.

- [ ] **Step 1: Write desktop verification script & smoke checks**

Add a CLI verification entrypoint or exportable `runDesktopSelfCheck()` inside `desktop-render.mjs` testing:
1. 10s `1080×1440 @ 24fps` (240 frames) for both `canvas` and `dom` engines with `verifyOutputVideo()` asserting `frameCount === 240`, `maxAvSyncFrames <= 1`.
2. Scene 2 edit → `cacheHits: ['s01_hook', 's03_outro']`, `cacheMisses: ['s02_evidence']`.
3. Scene 1 duration edit (`3.0s → 5.0s`) → `cacheHits` includes `['s02_evidence', 's03_outro']`, total `288` frames, Scene 2 audio & visual markers both shift to `5.50s` (`maxAvSyncFrames <= 1`).
4. Mid-render `AbortController.abort()` → rejects with `AbortError`, child PIDs dead, temp dir removed.

- [ ] **Step 2: Implement `scripts/video-phase0/desktop-render.mjs`**

Implement CDP client over Node built-in `WebSocket`, persistent tab frame capture, `image2pipe` FFmpeg scene encoder, global FFmpeg concat + WAV mux, PID-tree RSS monitoring for both Chrome and FFmpeg, clean `AbortSignal` teardown, and shared `verifyOutputVideo()`.

- [ ] **Step 3: Run desktop self-check against real Chrome & FFmpeg**

Run: `node scripts/video-phase0/desktop-render.mjs --self-check`
Expected: PASS (240 frames, `maxAvSyncFrames <= 1`, Scene 2 100% cache hit, Scene 1 shift AV-sync pass, abort cleanup verified, browser & FFmpeg peak RSS printed).

- [ ] **Step 4: Commit**

```bash
git add scripts/video-phase0/desktop-render.mjs
git commit -m "feat(video-phase0): add CDP+FFmpeg two-level cached renderer, PID-tree RSS monitor, and shared verifyOutputVideo"
```

---

### Task 6: Real Chrome MV3 Extension WebCodecs Harness + 10s & 90s AV-Sync Verification + Stress Telemetry

**Files:**
- Create: `scripts/video-phase0/mv3-harness/mp4-muxer-mini.mjs`
- Create: `scripts/video-phase0/mv3-harness/manifest.json`
- Create: `scripts/video-phase0/mv3-harness/runner.html`
- Create: `scripts/video-phase0/mv3-harness/runner.js`
- Create: `scripts/video-phase0/mv3-verify.mjs`
- Modify: `test/video-phase0.test.js` (add fast pure unit test for `mp4-muxer-mini.mjs` only!)

**Interfaces:**
- Consumes: `runEnvPreflight` & `createRssMonitor` from Task 0; `createPhase0Fixture`, `computeGlobalSyncMarkersSec`, `generateSyncBeepWav` from Task 1; `stage-canvas.mjs` (Task 3), `stage-dom-hybrid.mjs` (Task 4); **`verifyOutputVideo()` from Task 5**!
- Produces:
  - `createMp4Muxer({ width, height, fps, sampleRate, channels })` in `mp4-muxer-mini.mjs` — zero-dep pure-JS ISO BMFF MP4 muxer (AVC1 + MP4A) producing valid MP4 playable by `ffprobe`/QuickTime.
  - `runMv3Verification({ browserPath, engine: 'canvas' | 'dom', durationSec: 10 | 90, runs?: number, abortAtFrame?: number, outDir: string }): Promise<Mv3Report>`
    - **Uses extension-compatible browser discovered by Task 0** (Chrome for Testing / Chromium; if `browserPath` is null or extension fails to load `chrome-extension://<id>/runner.html`, returns explicit `{ status: 'SKIPPED', reason }` or `{ status: 'FAIL', reason }` — NEVER reports PASS!).
    - Stages `mv3-harness` + esbuild-bundled `runner.bundle.js` into an ephemeral temp directory (zero git working-tree pollution).
    - Enforces backpressure on `VideoEncoder.encodeQueueSize` & `AudioEncoder.encodeQueueSize` (awaiting drain when queue >= 8, recording `maxQueueBacklog` against threshold `<= 16`), calls `videoFrame.close()` & `audioData.close()` on every single chunk, and monitors `browserTreePeakRssMb` + `performance.memory.usedJSHeapSize` across 10s, 5x consecutive runs, abort, and **90s stress run**.
    - **Calls Task 5's `verifyOutputVideo()` on BOTH 10s (240 frames, 3 markers) AND 90s (2160 frames, 18 markers) WebCodecs MP4 outputs** to objectively verify `avSyncMaxErrorFrames <= 1`!

- [ ] **Step 1: Add failing `mp4-muxer-mini` pure unit test to `test/video-phase0.test.js`**

Write a fast unit test asserting `createMp4Muxer` emits a valid `Uint8Array` containing `ftyp`, `mdat`, and `moov` (`mvhd`, `trak`, `stbl`, `avc1`, `mp4a`) boxes for mock H.264 + AAC chunks.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `node --test test/video-phase0.test.js`
Expected: FAIL with module not found (`mp4-muxer-mini.mjs`).

- [ ] **Step 3: Implement `mp4-muxer-mini.mjs`, `mv3-harness/*`, and `mv3-verify.mjs`**

Implement:
- `mp4-muxer-mini.mjs` (complete ISO BMFF box writer handling AVC `avcC` decoderConfig description + AAC `esds` AudioSpecificConfig + `stts`/`stsc`/`stsz`/`stco`/`stss` tables, zero external dependencies).
- `mv3-harness/manifest.json` copying exact repo CSP (`"script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"`).
- `mv3-harness/runner.html` (zero inline scripts) + `runner.js` (runs `VideoEncoder` + `AudioEncoder` with explicit backpressure & `.close()`, captures `maxQueueBacklog`, `peakJsHeapMb`, `cspViolations`, and supports `abortAtFrame`).
- `mv3-verify.mjs` staging the bundle in `os.tmpdir()`, launching extension-compatible browser via CDP, confirming real `chrome-extension://<id>/runner.html` page execution, saving exported MP4, monitoring browser tree RSS, and running Task 5's `verifyOutputVideo()`.

- [ ] **Step 4: Run fast unit test + live MV3 verification (10s & abort)**

Run: `node --test test/video-phase0.test.js && node scripts/video-phase0/mv3-verify.mjs --self-check`
Expected: Unit test PASS; live MV3 verification either PASSES with real `chrome-extension://<id>/runner.html` + `ffprobe` 240 frames + `avSyncMaxErrorFrames <= 1`, OR truthfully reports `SKIPPED/FAIL` with exact browser version & reason if no extension-capable Chromium exists on host.

- [ ] **Step 5: Commit**

```bash
git add scripts/video-phase0/mv3-harness scripts/video-phase0/mv3-verify.mjs test/video-phase0.test.js
git commit -m "feat(video-phase0): add real MV3 WebCodecs harness, mini MP4 muxer, and AV-sync verification"
```

---

### Task 7: Standalone Integration Entrypoint, Full Benchmark Runner & Local Decision Report

**Files:**
- Create: `scripts/video-phase0/integration.test.mjs` (heavy Chrome/FFmpeg/MV3 integration suite — intentionally NOT named `*.test.js` in `test/` so default `npm test` stays fast!)
- Create: `scripts/video-phase0/run-benchmark.mjs`
- Create (output artifact): `docs/superpowers/plans/2026-12-22-video-studio-phase0-report.md`

**Interfaces:**
- Consumes: `env-preflight.mjs` (Task 0), `fixture.mjs` (Task 1), `cache-key.mjs` (Task 2), `verify-canvas.mjs` (Task 3), `verify-dom.mjs` (Task 4), `desktop-render.mjs` (Task 5), `mv3-verify.mjs` (Task 6).
- Produces:
  - Standalone full integration verification command: `node --test scripts/video-phase0/integration.test.mjs`
  - Benchmark command: `node scripts/video-phase0/run-benchmark.mjs` executing ALL 10 Phase 0 acceptance checks + all resource thresholds:
    1. Task 0 environment preflight (exact browser/FFmpeg/extension probe status)
    2. 10s `1080×1440 @ 24fps` (240f) Canvas 2D & DOM/SVG desktop render + `verifyOutputVideo()`
    3. AV-sync offset (`<= 1 frame`) on desktop AND MV3 WebCodecs (both 10s & 90s!)
    4. Random/reverse seek determinism + frame-0 font stability
    5. SVG attribute-driven vs. SMIL reverse-seek & `foreignObject` taint probe
    6. Single-scene cache hit (Scene 2 edit → 100% hit on Scenes 1 & 3) + Scene 1 duration shift (`3.0s → 5.0s`) AV-sync check
    7. 5× consecutive exports (desktop + MV3) measuring crashes, JS heap delta, and browser tree RSS delta
    8. Real Chrome MV3 extension WebCodecs verification (Canvas 2D & DOM hybrid) + `encodeQueueSize` max backlog
    9. Mid-render cancellation process-tree & temp-dir cleanup
    10. **90-second (2160 frames) stress test** (desktop + MV3) measuring browser tree peak RSS, FFmpeg peak RSS, queue backlog, total duration, and 18-marker AV-sync accuracy
  - Local report `docs/superpowers/plans/2026-12-22-video-studio-phase0-report.md` truthfully marking every check `PASS`, `FAIL`, or `SKIPPED (NOT PASS)` and applying the **Phase 0 Failure Decision Matrix**.
  - **DO NOT comment on GitHub Issue #48 yet** — stop and present the local report to the user for review.

- [ ] **Step 1: Implement `scripts/video-phase0/integration.test.mjs` and `scripts/video-phase0/run-benchmark.mjs`**

Ensure `integration.test.mjs` runs via `node --test scripts/video-phase0/integration.test.mjs`, fails/reports truthfully on any skipped/unsupported extension browser instead of silently passing, and cleans all `/tmp/wechat-studio-phase0-*` temp directories.

- [ ] **Step 2: Run full standalone integration suite & full Phase 0 benchmark**

Run: `node --test scripts/video-phase0/integration.test.mjs && node scripts/video-phase0/run-benchmark.mjs`
Expected: Benchmark completes and writes `docs/superpowers/plans/2026-12-22-video-studio-phase0-report.md` with real measured data for all 10 criteria, all resource thresholds, and truthful status for every check.

- [ ] **Step 3: Verify default `npm test` stays fast and green**

Run: `npm test`
Expected: All existing repository tests + fast pure unit tests in `test/video-phase0.test.js` PASS with zero heavy Chrome/FFmpeg/MV3 spawning inside `test/video-phase0.test.js`.

- [ ] **Step 4: Commit integration suite, benchmark runner, and local Phase 0 report**

```bash
git add scripts/video-phase0/integration.test.mjs scripts/video-phase0/run-benchmark.mjs docs/superpowers/plans/2026-12-22-video-studio-phase0-report.md
git commit -m "docs(video-phase0): add integration suite, benchmark runner, and Phase 0 local report"
```
