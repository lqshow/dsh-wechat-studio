# Video Studio Phase 1B (Editable Workbench) Implementation Plan (v1.4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the independent top-level `视频` three-column editable workbench in `dsh-wechat-studio` with persisted Quick/Pro workflow state, real-amount pre-TTS cost preview bound to `rev`/`estimateHash`, enforced non-destructive `locks` conflict resolution, end-to-end `AudioClip` recording (multi-clip, whole-scene slicing, deleted-segment muting, `.webm` rendering, continuous-recording timing), HTTP content-gate & target-duration calibration parity with CLI, paragraph-level source-article diff hints, cross-host Canvas asset loading, full error payload propagation across Desktop & Chrome transports, and Chrome extension on-demand TTS domain permissions.

**Architecture:** Follow the [shared engine design](../../plans/2026-12-31-shared-video-engine-design.md). DSH owns the editable VideoWork and HTTP/UI workflow. One adapter compiles a read-only snapshot for the browser preview and desktop export. ClipKit (`@lqshow/clipkit`), the independent TypeScript engine, owns frame selection, shot execution, audio placement and encoding. Keep Phase 1A available for existing work until the corresponding replacement passes regression checks.

**Tech Stack:** Node.js >=20 for the app, >=22.4 for desktop CDP, ESM JavaScript and React in DSH, compiled ESM from the TypeScript SDK. Isolate the Node entry point behind desktop host injection. Browser export follows in a later phase.

**Spec:** [docs/superpowers/specs/2026-12-22-article-to-video-studio-design.md](../specs/2026-12-22-article-to-video-studio-design.md) (v2.1, Sections 5.3, 6.2, 6.3, 6.4, 7.4, 9.2) and [Issue #48](https://github.com/lqshow/dsh-wechat-studio/issues/48).

## Global Constraints

- **Zero new runtime dependencies** in DSH. Proposed integration: pin `@lqshow/clipkit` as a build dependency and bundle separate browser and desktop ESM outputs. Verify a clean packaged install without dev dependencies. Never depend on a sibling checkout.
- **Cloud-sync isolation remains ON during Phase 1B**: `video_works/` continues to participate in local `.zip` backup only and remains excluded from cloud sync until Phase 1C implements entity-level conflict-copy merge.
- **No silent unlocking**: no automated action (style switch, script regeneration, source sync, duration calibration, QA auto-fix) nor generic `video/save` may implicitly change any `scene.locks.*` or `facts[].locked` from `true` to `false` or overwrite locked fields. Explicit manual lock toggling goes only through `POST video/locks/set` (or `POST video/locks/resolve` for conflicts).
- **No static `node:http` / desktop renderer imports inside `src/host.js` or `src/video-routes.js`**: inject `renderVideoDesktop` in real Node hosts (`src/host.js:5547`, `scripts/dev.mjs:289`, `antigravity/mcp-server.mjs:626`) or lazy-`import('./video-desktop-render.js')` only when `hostLabel !== 'chrome'`, keeping `npm run build:chrome` green.
- **Preserve existing MiniMax static permissions in `chrome/manifest.js:43-49`**: keep `api.minimaxi.com` / `api.minimax.io` / `api.minimax.cn` in `host_permissions` so existing MiniMax text models continue working unchanged; apply on-demand `optional_host_permissions` to custom/non-default commercial TTS `baseUrl` origins.
- **Pure JS shared helpers**: `src/video-locks.js`, `src/video-source-diff.js`, and `src/video-audio-clip.js` must have zero `node:*` imports.
- **Strict `expectedRev` everywhere (backward compatible)**: every new mutating store call validates `expectedRev` and returns HTTP `409` on revision conflicts. `VideoWorkStore.materializeAsset()` keeps returning `entry` by default (preserving existing CLI/tests); `VideoWorkStore.materializeAssetWithWork()` enforces `expectedRev` and returns `{ asset: entry, work: savedWork }` for chained `upload → calibrate`.
- **Full structured error payloads from server to UI**: `routeVideo()` catches and serializes `conflicts`, `latest`, `estimate`, `contentGate`, `calibration`, and `origin` verbatim (mirroring `src/newspic-routes.js:393-406`), since `src/host.js:5506-5508` only forwards `error` and `code`.
- **HTTP parity with CLI safety gates**: `video/tts/synthesize` and `video/render` must invoke `evaluateVideoContentGate()` just like `src/video-cli.js:599` (blocking unwaived errors with `409 CONTENT_GATE_BLOCKED`).
- **Keep default `npm test` fast**: no live MiniMax API calls, no Chrome/FFmpeg launches inside unit tests.
- **No unauthorized paid TTS spend or `settings.json` writes** in tests or automated scripts.
- **No `eval` / `new Function` / inline scripts** (preserve Chrome MV3 CSP `script-src 'self' 'wasm-unsafe-eval'`).

## Review Focus

1. **Multi-lock collision & stale unlock**: a scene with both `locks.audio = true` and `locks.timing = true` receiving a longer replacement script must return `409 { code: 'VIDEO_LOCK_CONFLICT', conflicts, latest }` listing *both* conflicts; `video/locks/resolve` must verify `expectedRev` and re-evaluate conflicts inside the locked update so stale client approvals fail with `409`.
2. **Stale TTS confirmation & client 409 payload preservation**: changing a script line, voice ID, speed, or model after opening the pre-TTS cost preview must invalidate `estimateHash` / `expectedRev`, causing `video/tts/synthesize` to return `409` with a refreshed estimate — AND both `client/video-api.js` and `chrome/engine.js` must preserve `conflicts` / `latest` / `estimate` / `contentGate` fields on rejected errors.
3. **Whole-scene recording timing & deleted-segment muting**: `recomputeWorkTimeline()` must pass continuous recording intervals to the SDK so subsequent recomputations never double-count `pauseBeforeSec`; deleting line #2 must mute segment #2 while keeping line #3 placed at `sceneGlobalStartSec + seg3.start`.
4. **Deleted source paragraph restore (same OR modified content) lifecycle**: acknowledging a deleted paragraph sets `fact.sourceDeletedAckedAt`; if that paragraph later reappears — even with **identical hash** — `diffWorkAgainstSource()` emits `kind: 'restored'` so acknowledging clears `sourceDeletedAckedAt` and a *subsequent* deletion alerts again.
5. **Dual-conflict resolution & Chrome TTS runtime**: a scene with `locks.audio + locks.timing` can be resolved step-by-step using each returned `rev` until proposed content lands cleanly with only specified locks unlocked; Chrome TTS uses a pure core + VFS/`AudioContext.decodeAudioData()` adapter (no `node:util`/`ffprobe`) tested through `createChromeEngine()`.

---

### Task 0 — Shared engine contract and two real projects

- [ ] Capture the M4 3:4 and ShotLab 9:16 baselines described in the design. Mark missing inputs as pending. Keep personal media outside git.
- [ ] In the engine repository, expose versioned project validation, deterministic frame lookup, a browser preview entry, Node export and a CLI using the same plan. Provide fixture outputs for both hosts.
- [ ] In DSH, add `src/video-engine-adapter.js` and `test/video-engine-adapter.test.js`. Map a VideoWork revision to a serializable project with stable IDs, asset references and source ranges. Verify no mutation, no Node imports, clear diagnostics on missing assets/plugins and no effect on saved locks.
- [ ] Route the new preview and desktop export through that adapter. Keep asset access, job state, cancellation and errors in DSH. Do not silently fall back to Phase 1A after a failed render.
- [ ] Start Tasks 1–2 and UI work against fixtures in parallel with the engine contract. Tasks 3–5 and 7 require the corresponding SDK entry points for integration. Full Python retirement is independent of Phase 1B.

### Task 1: Model Extensions (`workflow`, `sourceDeletedAckedAt`, Summary Metadata), Store `expectedRev` Asset Upload & Non-Destructive Lock Resolver

**Files:**
- Modify: `src/video-work-model.js`
  - Add `sourceDeletedAckedAt: typeof raw.sourceDeletedAckedAt === 'string' && raw.sourceDeletedAckedAt ? raw.sourceDeletedAckedAt : null` in `createVideoFact()` (`src/video-work-model.js:55`).
  - Add `workflow` parameter & default normalization in **`createVideoWork()`** (`src/video-work-model.js:142-178`) AND inside `validateVideoWork()` (so both newly created Pro works and legacy v1 works read via `readProjectStrict()` in `src/video-work-store.js:109` carry `workflow: { mode: 'quick' | 'pro', step: 'angle' | 'script' | 'scenes' | 'audio' | 'export', confirmedAt: { script: string | null, scenes: string | null } }`).
  - Fix `summarizeVideoWork(work)` (`src/video-work-model.js:208`) to read **`entry.id`** (NOT `entry.assetId`, matching `src/video-work-store.js:274`) and add `totalDurationSec`, `mode`, `step`, `coverAssetId`, `thumbnailAssetId`.
- Modify: `src/video-work-store.js`
  - Add `'workflow'` to `PATCH_ALLOWLIST` (`src/video-work-store.js:26-38`) so object-patch saves persist Pro `step` / `confirmedAt`.
  - Keep `materializeAsset(workId, options)` returning `entry` by default (zero breaking change to `src/video-director.js:1104-1112`, `test/video-work-store.test.js:226-248`, `test/video-desktop-render.test.js:58`).
  - Add `materializeAssetWithWork(workId, options)` accepting optional `expectedRev`, validating via `nextRev(current, expectedRev, { allowUnchecked: expectedRev === undefined })` inside `withFileLock`, and returning `{ asset: entry, work: savedWork }`.
- Create: `src/video-locks.js`
- Test: `test/video-locks.test.js`

**Interfaces:**
- `src/video-locks.js` (zero `node:*`):
  - `LOCK_KEYS = Object.freeze(['script', 'audio', 'visual', 'assets', 'timing'])`
  - `detectSceneLockConflicts(work, intent)` → `{ conflicts: LockConflict[], blocked: boolean }`
    - `intent` types:
      - `{ type: 'regenerate-script', sceneId, proposedLines?, proposedDurationSec? }`
      - `{ type: 'replace-audio', sceneId, proposedDurationSec?, proposedClip? }`
      - `{ type: 'set-duration', sceneId, proposedDurationSec }`
      - `{ type: 'switch-style', targetStylePackId, sceneIds? }`
      - `{ type: 'sync-source-asset', sceneId, missingAssetIds }`
      - `{ type: 'update-fact', factId, proposedClaim?, proposedScopeCondition?, proposedQuote? }`
    - `LockConflict`: `{ id, sceneId, factId, lockKey, severity: 'block' | 'warn', message, current, proposed, actions: [{ id, label, description }] }`
  - `applyLockResolution(work, conflict, actionId)` → `{ work, resolved: boolean, unlockedKeys: string[] }`
    - Explicit action IDs: `'keep'`, `'trim-script'`, `'apply-and-unlock'`, `'palette-only'`, `'manual-asset'`, `'keep-fact'`, `'confirm-update-fact'`.

- [ ] **Step 1: Write the failing test**

Create `test/video-locks.test.js` covering:
1. Create Pro work (`createVideoWork({ workflow: { mode: 'pro' } })`) → save `{ workflow: { mode: 'pro', step: 'scenes' } }` via `store.update()` object patch → reload via `store.get()` → assert `mode === 'pro'`, `step === 'scenes'`.
2. Reading a legacy v1 `VideoWork` JSON without `workflow` through `readProjectStrict()` returns normalized `workflow` defaults; `createVideoFact()` preserves `sourceDeletedAckedAt`.
3. `summarizeVideoWork()` computes `totalDurationSec`, `mode`, `step`, `coverAssetId` (from `assetManifest.original[0].id`), and `thumbnailAssetId` (first valid scene image asset id).
4. `VideoWorkStore.materializeAsset()` still returns `entry`; `materializeAssetWithWork()` with matching `expectedRev` returns `{ asset, work }` with incremented `rev`, and stale `expectedRev` throws `409` without writing bytes.
5. `locks.audio = true` blocks `regenerate-script` with `['keep', 'apply-and-unlock']`.
6. `locks.audio = true` + `locks.timing = true` returns **both** conflicts when `proposedDurationSec > scene.localDuration`; resolving conflict #1 and then conflict #2 in sequence lands the proposed content with only the unlocked keys changed.
7. `locks.visual = true` on `switch-style` offers `'keep'`, `'palette-only'`, `'apply-and-unlock'`.
8. `locks.assets = true` emits warn conflict; `facts[].locked = true` blocks `update-fact` unless `'confirm-update-fact'`; `'keep'` / `'keep-fact'` never mutate locks or facts.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/video-locks.test.js`
Expected: FAIL.

- [ ] **Step 3: Update `src/video-work-model.js`, `src/video-work-store.js`, and implement `src/video-locks.js`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/video-locks.test.js test/video-work-store.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/video-work-model.js src/video-work-store.js src/video-locks.js test/video-locks.test.js
git commit -m "feat(video): add workflow/summary normalization, expectedRev asset upload and lock resolver"
```

---

### Task 2: Paragraph-Level Source Diff & Impact Locator

**Files:**
- Create: `src/video-source-diff.js`
- Test: `test/video-source-diff.test.js`

**Interfaces:**
- Consumes: `sha256Hex` from `./content-rules.js` (matches `src/video-director.js:409`: `String(item?.text ?? item ?? '').trim()`, hash `item?.hash || sha256Hex(text)`).
- Produces:
  - `hashSourceBlockText(text)` → `sha256Hex(String(text ?? '').trim())`
  - `diffWorkAgainstSource(work, sourceBlocks)` → `{ hasChanges: boolean, changes: SourceBlockChange[], affectedSceneIds: string[] }`
    - `SourceBlockChange`: `{ kind: 'modified' | 'deleted' | 'restored', sourceBlockId, factId, sceneIds: string[], oldHash, newHash, oldQuote, newText, locked: boolean }`
    - Skips emitting `deleted` when `fact.sourceDeletedAckedAt` is set and `sourceBlockId` is still missing; if the block later reappears with a new hash, emits `modified`; if the block reappears with **identical hash**, emits **`restored`**.
  - `acknowledgeSourceChange(work, { factId, mode: 'ignore' | 'sync-quote', newBlockHash, newQuote, kind })` → `{ work, conflict }`
    - `mode: 'ignore'` + `kind: 'deleted'` sets `fact.sourceDeletedAckedAt = new Date().toISOString()` while keeping `claim`, `sourceQuote`, `assetIds`, and `locked`.
    - `mode: 'ignore'` + `kind: 'restored'` clears `fact.sourceDeletedAckedAt = null`.
    - `mode: 'ignore'` + `kind: 'modified'` updates `fact.sourceBlockHash = newBlockHash` AND clears `fact.sourceDeletedAckedAt = null` (so a future deletion alerts again).
    - `mode: 'sync-quote'` on an unlocked fact updates `sourceBlockHash`, `sourceQuote`, and clears `fact.sourceDeletedAckedAt = null`; on a locked fact returns `{ work, conflict }` via `detectSceneLockConflicts(work, { type: 'update-fact', factId, proposedQuote: newQuote })` without overwriting.

- [ ] **Step 1: Write the failing test**

Create `test/video-source-diff.test.js` covering:
1. Hash parity with `src/video-director.js:409` (`trim()` + `sha256Hex`).
2. Unchanged hashes → `{ hasChanges: false, changes: [], affectedSceneIds: [] }`.
3. Modified paragraph `block_38` → exact `factId`, `sceneIds`, `oldQuote`, `newText`.
4. Full deletion lifecycle (modified restore AND same-content restore): delete → `kind: 'deleted'` → ack ignore (`sourceDeletedAckedAt` set) → re-diff is clean → restore **identical text** → emits `kind: 'restored'` → ack (`sourceDeletedAckedAt` cleared) → delete a second time → alerts `kind: 'deleted'` again.
5. `sync-quote` on locked fact returns lock conflict without modifying `sourceQuote`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/video-source-diff.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement `src/video-source-diff.js`**

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/video-source-diff.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/video-source-diff.js test/video-source-diff.test.js
git commit -m "feat(video): add paragraph-level source diff with delete/reappear lifecycle"
```

---

### Task 3: Recording model and shared audio integration

**Files:**
- Create: `src/video-audio-clip.js`
- Modify: `src/video-timing.js` and `src/video-engine-adapter.js` (map recording associations and timing policy to SDK inputs, project results back to VideoWork).
- Modify: `src/video-desktop-render.js` (resolve host assets and delegate new exports to the Node SDK).
- Test: `test/video-audio-clip.test.js`
- Test: `test/video-tts-timing.test.js` (extend with repeated `recomputeWorkTimeline()` no-double-pause test)
- Test: `test/video-desktop-render.test.js` (extend with multi-clip, sliced whole-scene, deleted-segment offset, and `.webm` tests)

**Interfaces:**
- `src/video-audio-clip.js` (zero `node:*`):
  - Delegate to the shared SDK through `detectSilenceSegments(pcmSamples, sampleRate, { lineCount, minSilenceSec = 0.22, energyThreshold = 0.015 })` → `Array<{ start, end }>` (monotonic, safe on all-silence / `<200ms`).
  - `attachRecordingClip(work, { sceneId, assetId, durationSec, lineIds, segments = null, perLine = false })` → updated `work` (`source: 'recording'`, `pinned: true`, calls `recomputeWorkTimeline`).
  - `updateClipSegmentBoundaries(work, clipId, nextSegments)` → updated `work` (monotonic clamp `0 <= start < end <= clip.durationSec`, **syncs each mapped `line.durationSec = roundMs(seg.end - seg.start)`**, calls `recomputeWorkTimeline`).
  - `markClipSegmentsStaleForLine(work, lineId)` → updated `work` (sets `stale: true` on matching segment without deleting audio).
  - `detachDeletedLineFromClips(work, lineId)` → updated `work` (removes segment mapping; marks clip `orphaned: true` if empty while retaining `assetId` for undo).
- DSH maps every active recording to source intervals and line IDs, excludes orphaned clips and preserves the original span after deletion. `recomputeWorkTimeline(work)` delegates timing to the SDK and maps results to the existing scene/line fields.
- Shared engine contract: use segment boundaries directly without adding pauses. Preserve `localDuration = Math.max(visualFloor, continuousRecordingClip.durationSec) + tailPadSec`. Place each segment at scene start plus segment start, trimming the source to that segment. Verify WebM decoding, FFmpeg `atrim`, timestamp reset and 48 kHz output in engine tests.

- [ ] **Step 1: Write the failing tests**

1. `test/video-audio-clip.test.js`: 3-burst VAD split, all-silence / `<200ms` fallback, whole-scene 12s attachment across 3 lines, monotonic clamp on dragged handles, `stale: true` on edit, `orphaned: true` retention on line delete.
2. Extend `test/video-tts-timing.test.js`: calling `recomputeWorkTimeline(work)` **twice** on a scene with a continuous recording clip and non-zero `pauseBeforeSec` yields identical `startLocalSec`/`endLocalSec`/`localDuration` (no double-counting).
3. Extend `test/video-desktop-render.test.js`:
   - Scene with 2 separate per-line recording clips emits **both** placements.
   - Whole-scene recording with 3 lines (`[0..3]`, `[3..7]`, `[7..12]`) after deleting line #2 emits only segments #1 and #3, asserting segment #3 has **`globalStartSec === sceneGlobalStartSec + 7`**, `trimStartSec === 7`, `trimDurationSec === 5` (never stacked at scene origin!).
   - WebM asset and trim intervals reach the SDK unchanged. Test actual decoding and deleted-segment silence in desktop integration.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/video-audio-clip.test.js test/video-tts-timing.test.js test/video-desktop-render.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement `src/video-audio-clip.js`, wire timing and desktop adapters to the SDK**

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/video-audio-clip.test.js test/video-tts-timing.test.js test/video-desktop-render.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/video-engine-adapter.js src/video-audio-clip.js src/video-timing.js src/video-desktop-render.js test/video-audio-clip.test.js test/video-tts-timing.test.js test/video-desktop-render.test.js
git commit -m "feat(video): wire continuous recording timing, multi-clip slicing, deleted-segment offset and webm rendering"
```

---

### Task 4: Settings (`baseUrl`/`pricing`), Real-Amount TTS Estimate, Content-Gate/Duration-Calibration Parity, Host-Wired Desktop Renderer & Chrome-Safe Video Routes

**Files:**
- Modify: `src/settings.js`
  - `DEFAULT_VIDEO_TTS` & `normalizeVideoTts` (lines 21-54): add `minimaxBaseUrl` and `pricing: { currency, pricePer10kChars }` defaulting to MiniMax `speech-02-hd` reference price (`CNY`, `3.5` per 10k chars, `source: 'MiniMax speech-02-hd public list price (2025-12)'`, overridable per model/account).
  - **`resolveVideoTtsConfig()` (lines 651-669)**: also return `baseUrl` and `pricing` so downstream callers actually receive them.
- Create: `src/video-tts-core.js` (zero `node:*` — pure TTS hash, pricing estimate, `collectNonTtsClipSceneIds` **ignoring `clip.orphaned === true`**, MiniMax HTTP synthesis helper with injectable `fetchImpl`, `cache`, and `probeDurationSec`).
- Modify: `src/video-tts.js` (thin Node adapter reusing `video-tts-core.js`, keeping `ffprobe` + filesystem cache; `estimateTtsCost()` returns `{ totalLines, totalChars, cachedLines, uncachedLines, uncachedChars, currency, pricePer10kChars, priceLabel, estimatedCost, estimateHash, workRev, configFingerprint }`).
- Create: `src/video-routes.js` (zero static imports of `video-desktop-render.js` or Node-only `video-tts.js`! Own `try/catch` mirrors `src/newspic-routes.js:393-406` to serialize full `conflicts`, `latest`, `estimate`, `contentGate`, `calibration`, and `origin` on 4xx/5xx responses).
- Modify: `src/host.js` (accept `renderVideoDesktop` option; mount `isVideoPath` / `routeVideo` next to `isNewspicPath`; provide Node-only lazy `import('./video-desktop-render.js')` adapter when `hostLabel !== 'chrome'` OR pass explicitly in real hosts: `src/host.js:5547`, `scripts/dev.mjs:289`, `antigravity/mcp-server.mjs:626` — choose explicit injection in `src/host.js:5547` + `scripts/dev.mjs:289` + `antigravity/mcp-server.mjs:626` so tests still stay isolated and real desktop hosts never get `501`!).
- Test: `test/video-tts-timing.test.js` (extend with pricing/estimateHash/settings tests)
- Test: `test/video-routes.test.js` (drive real `createHandler()` from `src/host.js`)

**Interfaces:**
- `src/video-routes.js`:
  - `isVideoPath(path)` / `routeVideo(deps, req, res, path, url, helpers)`
  - Endpoints:
    - `GET  video/list`, `GET video/get?id=...`, `GET video/assets?workId=...&assetId=...`, `GET video/source-diff?id=...`, `GET video/tts/estimate?id=...`, `GET video/calibration?id=...&targetDurationSec=...`
    - `POST video/create`, `POST video/delete`, `POST video/assets/upload` (calls `materializeAssetWithWork` with `expectedRev`, returns `{ asset, work }`)
    - `POST video/save`: strict whitelist (`title`, `aspectRatio`, `workflow`, `scenes[].headline/props/lines[].text/ttsText/highlight/tailPadSec/visualDurationSec`). **Rejects** direct full-array replacement of `scenes` and **rejects** lock toggles (locks only change via `POST video/locks/set` or `POST video/locks/resolve`). Calls `detectSceneLockConflicts()` on locked fields before committing; sets recording `segment.stale = true` when `line.text` changes.
    - `POST video/scene/patch`: `{ workId, expectedRev, sceneId, patch: { templateId?, headline?, props?, tailPadSec?, visualDurationSec? } }` (runs `detectSceneLockConflicts` on locked `visual`/`timing`/`assets` fields).
    - `POST video/scene/reorder`: `{ workId, expectedRev, sceneIds }` (validates exact permutation of current scenes, calls `recomputeWorkTimeline`, preserves locks & clips).
    - `POST video/line/delete`: `{ workId, expectedRev, sceneId, lineId }` (checks `locks.script`/`locks.audio`, calls `detachDeletedLineFromClips()`, recomputes timeline, returns updated `work`).
    - `POST video/locks/set`: explicit user toggle `{ workId, expectedRev, sceneId, lockKey, locked: boolean }` (only way a user manually locks/unlocks in the inspector).
    - `POST video/locks/resolve`: `{ workId, expectedRev, conflict, actionId }` (re-validates conflict inside `VideoWorkStore.update(..., { expectedRev })`, returning `409` on stale rev or conflict).
    - `POST video/style/switch`: runs `detectSceneLockConflicts({ type: 'switch-style', ... })` → `409 { code: 'VIDEO_LOCK_CONFLICT', conflicts, latest }` if blocked.
    - `POST video/director/draft` (`mode: 'quick' | 'pro'`, runs `detectSceneLockConflicts` when regenerating over an existing work).
    - `POST video/tts/synthesize`:
      1. Runs `evaluateVideoContentGate()` (matching `src/video-cli.js:599`); unwaived blockers → `409 { code: 'CONTENT_GATE_BLOCKED', contentGate, latest }`.
      2. When `uncachedLines > 0`, requires `{ confirmPaid: true, expectedRev, estimateHash }`; missing/stale → `409 { code: 'TTS_CONFIRM_REQUIRED' | 'TTS_ESTIMATE_STALE', estimate, latest }` with zero network calls.
      3. After synthesis, returns `{ work, calibration: evaluateDurationCalibration(work, { targetDurationSec }) }`.
    - `POST video/calibration/apply`: applies `tune-pauses` (respecting `locks.timing`) or returns `suggest-trim` / `lock-conflict` details.
    - `POST video/source-diff/ack`
    - `POST video/audio/upload` (accepts `expectedRev`, returns `{ asset, work }` with updated `rev`)
    - `POST video/audio/calibrate` (requires updated `expectedRev` from upload)
    - `POST video/waive`
    - `POST video/render`: runs `evaluateVideoContentGate()` first (`409 CONTENT_GATE_BLOCKED` if blocked); returns `{ jobId, status: 'running', workId }` (or waits when `wait: true`); returns `501 { code: 'DESKTOP_RENDER_UNAVAILABLE' }` only on Chrome host where `renderVideoDesktop` is not injected.
    - `GET  video/render/status?jobId=...`, `POST video/render/cancel`
    - Secret scrubbing on all error responses (`minimaxKey`, `minimaxGroupId`, `Authorization`).

- [ ] **Step 1: Write the failing tests**

1. Extend `test/video-tts-timing.test.js`: `normalizeVideoTts` preserves `minimaxBaseUrl` & `pricing`; `estimateTtsCost()` computes `estimatedCost`, `currency`, `pricePer10kChars`, `priceLabel`, and `estimateHash` changes on text/voice/speed/model/`work.rev` edits.
2. Create `test/video-routes.test.js` driving **real `createHandler()`** from `src/host.js`:
   - `video/create` → `video/list` (`totalDurationSec`, `mode`, `step`).
   - `video/save` stale `expectedRev` → `409 latest`; `video/save` touching locked `lines` → `409 VIDEO_LOCK_CONFLICT`; `video/save` attempting to toggle `locks` → `400`.
   - `video/locks/set` toggles explicit lock; `video/locks/resolve` with stale `expectedRev` → `409`; **dual-conflict happy path** (`audio + timing`) resolves conflict #1 → returns new `rev` → resolves conflict #2 → proposed content persisted with only specified locks unlocked.
   - `video/scene/patch` switches `templateId`; `video/scene/reorder` reorders & recomputes timeline; `video/line/delete` removes line, orphans recording segment, and keeps raw asset.
   - `video/tts/synthesize` with unwaived content blocker → `409 CONTENT_GATE_BLOCKED` (0 fetch calls).
   - `video/tts/synthesize` without `confirmPaid` or stale `estimateHash` → `409` with fresh `estimate` (0 fetch calls).
   - `video/audio/upload` returns `{ asset, work }` with new `rev` → `video/audio/calibrate` succeeds with that `rev` (stale `rev` → `409`).
   - `video/render` with unwaived blocker → `409 CONTENT_GATE_BLOCKED`; without renderer → `501 DESKTOP_RENDER_UNAVAILABLE`; with mock renderer → `jobId` + `status` + `cancel`.
   - `video/calibration` & `video/calibration/apply` verify `tune-pauses` vs `lock-conflict`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/video-tts-timing.test.js test/video-routes.test.js`
Expected: FAIL.

- [ ] **Step 3: Update `src/settings.js`, `src/video-tts.js`, create `src/video-routes.js`, mount in `src/host.js`, and wire real desktop renderer injection in `src/host.js:5547`, `scripts/dev.mjs:289`, and `antigravity/mcp-server.mjs:626`**

- [ ] **Step 4: Run tests AND Chrome build gate**

Run: `node --test test/video-tts-timing.test.js test/video-routes.test.js && npm run build:chrome && node --test test/chrome-build.test.js`
Expected: PASS and clean Chrome bundle (zero `node:http` leak).

- [ ] **Step 5: Commit**

```bash
git add src/settings.js src/video-tts-core.js src/video-tts.js src/video-routes.js src/host.js scripts/dev.mjs antigravity/mcp-server.mjs test/video-tts-timing.test.js test/video-routes.test.js
git commit -m "feat(video): add TTS pricing/baseUrl settings, content-gate/calibration routes and host renderer wiring"
```

---

### Task 5: Full-Payload `video-api.js`, Chrome Transport Forwarding, Host-Aware Canvas Init & Three-Column Studio

**Files:**
- Create: `client/video-api.js` (dedicated fetch helper preserving full structured error payload: `status`, `code`, `conflicts`, `latest`, `estimate`, `contentGate`, `calibration`, `origin`)
- Modify: `chrome/engine.js:130` (forward `conflicts`, `latest`, `estimate`, `contentGate`, `calibration`, `origin` on thrown non-2xx errors so Chrome matches Desktop)
- Create: `client/video-workspace-model.js` (pure UI state/formatting helpers, testable in Node)
- Create: `client/video-asset-loader.js` (Desktop: HTTP `/wechat-studio/video/assets?...`; Chrome: `vfs` binary read via `getHostBridge().readVideoAssetBytes(workId, assetId)` → `URL.createObjectURL(blob)` + `dispose()` calling `URL.revokeObjectURL`)
- Create: `client/video-home.jsx`
- Create: `client/video-workspace.jsx`
- Modify: `client/app.jsx` (add `{ id: 'video', label: '视频', icon: 'video' }` to `MODULES`, SVG icon path, and view switch)
- Modify: `chrome/app-entry.jsx` (expose `readVideoAssetBytes(workId, assetId)` reading binary bytes from `vfs`)
- Test: `test/video-workspace-model.test.js` (also verifies `client/video-api.js` preserves full 409 error payload)

**Interfaces:**
- `VideoHomeView({ data })`: cards showing `title`, `totalDurationSec`, `mode` (`Quick`/`Pro`), `status`, thumbnail (`thumbnailAssetId` via `video-asset-loader.js`), filter by source article, "新建视频" modal (Quick vs Pro mode, narrative template, style pack, opening hook style `'3d-object' | 'kinetic-starburst' | 'proof-whip'`, aspect ratio, target duration), and compact link/panel to edit `videoTts` (`minimaxVoiceId`, `minimaxSpeed`, `minimaxModel`, `minimaxBaseUrl`, `pricing`).
- `VideoWorkspace({ workId, onBack, data })`: three-column studio:
  - **Left column**: scene list with reorder arrows, role/template pill, lock icons, source-diff dot, inline script line editor, `ttsText` pronunciation field, `stale` badge.
  - **Center column**: live `<canvas>` driven by the SDK browser preview using the Task 0 snapshot and host-resolved assets (re-init only when `work.rev`/`stylePackId`/`aspectRatio`/assets change; call `assetLoader.dispose()` on unmount/work switch), transport bar (play/pause, global scrubber, frame step), subtitle toggle, duration calibration banner, and render button polling `GET video/render/status?jobId=...` with Cancel button (`POST video/render/cancel`).
  - **Right column**: selected scene inspector (template switcher, headline, props fields, asset picker, `tailPadSec` / `visualDurationSec`, **5 explicit lock switches wired to `POST video/locks/set`** — since `video/save` rejects direct lock toggles — and audio clip summary + "录制口播" trigger).
  - Pro mode step rail (`选切角 → 确认口播 → 确认分镜 → 配音 → 导出`) persisted in `work.workflow`.

- [ ] **Step 1: Write the failing test**

Create `test/video-workspace-model.test.js` covering:
1. `resolveSceneAtGlobalTime(work, globalT)` delegates to SDK frame lookup across silent and spoken scenes, including exact cut boundaries.
2. `formatDurationMMSS(sec)` and `formatTtsEstimateSummary(estimate)` (currency + rounded amount + `priceLabel`).
3. `proModeStepStatus(work)` driven strictly by persisted `work.workflow`.
4. `video-api.js` preserves `status`, `code`, `conflicts`, `latest`, `estimate`, `contentGate`, `origin` on `409`/`403` responses (mocking `fetch`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/video-workspace-model.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement `client/video-api.js`, update `chrome/engine.js:130`, implement `client/video-workspace-model.js`, `client/video-asset-loader.js`, `client/video-home.jsx`, `client/video-workspace.jsx`, wire `client/app.jsx` and `chrome/app-entry.jsx`**

- [ ] **Step 4: Run tests and builds**

Run: `node --test test/video-workspace-model.test.js && npm run build && npm run build:chrome && node --test test/chrome-build.test.js`
Expected: PASS and both Desktop + Chrome bundles succeed.

- [ ] **Step 5: Commit**

```bash
git add client/video-api.js chrome/engine.js client/video-workspace-model.js client/video-asset-loader.js client/video-home.jsx client/video-workspace.jsx client/app.jsx chrome/app-entry.jsx test/video-workspace-model.test.js
git commit -m "feat(video): add video-api error forwarding, top-level 视频 3-column studio and host-aware Canvas init"
```

---

### Task 6: Lock-Conflict Dialog, Real-Amount Pre-TTS Confirmation, Calibration & Source-Diff Drawer

**Files:**
- Create: `client/video-dialogs.jsx`
- Modify: `client/video-workspace.jsx`

**Interfaces:**
- `LockConflictDialog({ conflicts, expectedRev, onResolve, onClose })`: triggered automatically on `409 VIDEO_LOCK_CONFLICT` (via `video-api.js` / `chrome/engine.js`), sends `{ workId, expectedRev, conflict, actionId }` to `POST video/locks/resolve`.
- `TtsCostBar({ estimate, onConfirmSynthesize, onCancel, busy })`: displays `totalChars`, `cachedLines`, `uncachedLines`, `uncachedChars`, `estimatedCost`, `currency`, `priceLabel`, and sends `{ confirmPaid: true, expectedRev: estimate.workRev, estimateHash: estimate.estimateHash }`; refreshes automatically on `409 TTS_ESTIMATE_STALE`.
- `SourceDiffDrawer({ changes, onAck, onJumpToScene, onClose })`: lists paragraph-level `modified`/`deleted` entries with jump-to-scene links and `ignore` / `sync-quote` buttons.
- `DurationCalibrationBar({ calibration, onApplyTunePauses, onDismiss })`: surfaces `accept` / `tune-pauses` / `suggest-trim` / `lock-conflict` results from `video/tts/synthesize` and `video/calibration`.

- [ ] **Step 1: Implement `client/video-dialogs.jsx` and wire into `client/video-workspace.jsx`**

- [ ] **Step 2: Run build and tests**

Run: `node --test test/video-locks.test.js test/video-source-diff.test.js test/video-routes.test.js test/video-workspace-model.test.js && npm run build`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add client/video-dialogs.jsx client/video-workspace.jsx
git commit -m "feat(video): add lock-conflict modal, priced pre-TTS bar, calibration banner and source-diff drawer"
```

---

### Task 7: Browser `AudioClip` Recorder & Waveform Drag-Calibration UI

**Files:**
- Create: `client/video-recorder.jsx`
- Modify: `client/video-workspace.jsx`

**Interfaces:**
- `VideoAudioRecorder({ workId, expectedRev, scene, onSaved, onClose })`:
  - Toggle between「按句单录」and「整镜连续录」.
  - Uses `navigator.mediaDevices.getUserMedia({ audio: true })` + `MediaRecorder` (`audio/webm` or browser-supported MIME), decodes PCM via `AudioContext.decodeAudioData`, runs `detectSilenceSegments()` for initial cut suggestions, renders Canvas waveform with draggable monotonic cut handles.
  - Uploads via `POST video/audio/upload` with `expectedRev`, **captures the returned `work.rev`**, and submits `POST video/audio/calibrate` using that fresh `rev`; stops all `MediaStream` tracks on unmount/cancel.

- [ ] **Step 1: Implement `client/video-recorder.jsx` and wire into `client/video-workspace.jsx`**

- [ ] **Step 2: Run build & audio clip tests**

Run: `node --test test/video-audio-clip.test.js test/video-desktop-render.test.js && npm run build`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add client/video-recorder.jsx client/video-workspace.jsx
git commit -m "feat(video): add browser AudioClip recorder with expectedRev upload-then-calibrate flow"
```

---

### Task 8: Chrome On-Demand Host Permissions for Custom Commercial TTS Origins

**Files:**
- Create: `src/video-tts-permissions.js`
- Create: `chrome/video-tts.js` (Chrome TTS adapter wrapping `src/video-tts-core.js`: stores SHA-256 cached MP3 bytes in VFS, probes duration via `AudioContext.decodeAudioData()`, injects permission-aware `chromeFetch` — zero `node:util` / `ffprobe`).
- Modify: `chrome/permissions.js` (reuse existing exports unchanged)
- Modify: `chrome/engine.js` (inject `chrome/video-tts.js` adapter into `createHandler()` deps)
- Modify: `src/video-tts.js` (optional `fetchImpl` / preflight origin check using `minimaxBaseUrl`)
- Modify: `client/video-dialogs.jsx` (when a custom TTS request throws `HOST_PERMISSION_REQUIRED`, render button calling `getHostBridge().requestHostPermission(err.origin)` synchronously inside the user click handler and retry — reusing `chrome/app-entry.jsx:130`)
- Test: `test/video-tts-permissions.test.js` (includes `createChromeEngine()` mock TTS estimation + synthesis test)

**Design Decision on `chrome/manifest.js:43-49`:**
- Existing MiniMax domains (`api.minimaxi.com`, `api.minimax.io`, `api.minimax.cn`) **stay in static `host_permissions`** so existing MiniMax text models continue working with zero permission prompts.
- Custom/non-default commercial TTS `minimaxBaseUrl` origins (configured in Task 4 settings) use Chrome's existing `optional_host_permissions: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*']` requested on demand via `getHostBridge().requestHostPermission(origin)`.

- [ ] **Step 1: Write the failing test**

Create `test/video-tts-permissions.test.js` verifying:
1. `resolveTtsOriginPattern('https://custom-tts.example.com/v1/audio')` → `'https://custom-tts.example.com/*'`.
2. `ensureTtsHostPermission` calls `request({ origins })` only when `contains` returns `false`.
3. `createTtsPermissionFetch` converts missing-permission `TypeError` into `HOST_PERMISSION_REQUIRED` (`status: 403`, `origin`).
4. Denied permission returns `{ granted: false, origin }` cleanly.
5. Default MiniMax URLs remain covered by `chrome/manifest.js` static `host_permissions`.
6. `createChromeEngine()` with mock TTS response + mock `AudioContext.decodeAudioData` succeeds on both `GET video/tts/estimate` and confirmed `POST video/tts/synthesize` (writing cached audio to VFS without invoking `ffprobe`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/video-tts-permissions.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement `src/video-tts-permissions.js`, wire optional `fetchImpl` check in `src/video-tts.js`, and wire click-gesture retry in `client/video-dialogs.jsx`**

- [ ] **Step 4: Run tests & Chrome build**

Run: `node --test test/video-tts-permissions.test.js test/chrome-build.test.js && npm run build:chrome`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/video-tts-permissions.js chrome/video-tts.js chrome/permissions.js chrome/engine.js src/video-tts.js client/video-dialogs.jsx test/video-tts-permissions.test.js
git commit -m "feat(video): add on-demand Chrome host permissions for custom commercial TTS origins"
```

---

### Task 9: Phase 1B Integration Verification & Manual UI Smoke

**Files:**
- Modify: none (verification only; fix issues only if discovered)

- [ ] **Step 1: Run full unit test suite & both builds**

Run: `npm test && npm run build && npm run build:chrome`
Expected: all existing + Phase 1B tests PASS (0 failures), both bundles build cleanly.

- [ ] **Step 2: Verify backup/restore & cloud-sync isolation regression tests**

Run: `node --test test/video-work-store.test.js`
Expected: PASS — including line 320 (`disk backup & restore preserves .video-exports/ & .video-cache/ AND restores materialized video_works/<id>/assets/`) and line 375 (`cloud-sync excludes video_works/, .video-cache/, and .video-exports/`).

- [ ] **Step 3: Manual workbench smoke checklist (report honestly)**

1. Top-level rail shows `视频` parallel to `贴图`.
2. Create a work in **Pro mode** → refresh page → confirm `workflow.step` persists across reload.
3. Inspect pre-TTS cost preview → verify exact `estimatedCost`, `currency`, `priceLabel`, and stale-`estimateHash` protection (without spending paid credits unless authorized).
4. Preview Canvas 2D stage on both Desktop and Chrome extension (verify VFS `Blob` URL images render cleanly without console errors or leaks).
5. Lock `audio` + `timing` via inspector switch (`video/locks/set`), trigger regenerate → confirm `409 VIDEO_LOCK_CONFLICT` opens `LockConflictDialog` showing both conflicts on both Desktop and Chrome transports.
6. Edit source paragraph → verify `SourceDiffDrawer` pinpoints exact block & scene; delete → ignore → refresh (silenced); reappear & sync → delete again (re-alerts).
7. Record a multi-line clip (`upload` → returned `rev` → `calibrate`), delete line #2 → export MP4 via real Desktop host (NOT `501`!) and confirm segment #3 plays at exact `sceneGlobalStartSec + seg3.start` with line #2 absent.
8. Verify background `video/render` → `video/render/status` progress → `video/render/cancel` cleans up processes.

- [ ] **Step 4: Verify both consumers on one pinned engine build before switching defaults**

1. DSH SDK — edit one M4 scene, seek across its boundaries in Desktop and Chrome, export 3:4 on Desktop. Compare preview and export frames and verify unaffected clean scenes hit cache.
2. Director CLI — import the 9:16 reel, resolve the personal plugin pack and export with the same engine version. Report unsupported fields with their source locations. Retain the original project.
3. Record baseline IDs, SDK/plugin versions, frame counts, cut and subtitle offsets, A/V sync, loudness, peak and visual review for each output. Preserve the Phase 1A acceptance gates. Missing assets or unreviewed differences stay pending. Run these checks separately from npm test.
4. Confirm the packaged desktop host resolves the Node SDK without dev dependencies, and Chrome ships no Node modules or remotely loaded plugin code. Block default rollout on a failed gate. Keep the previous production path available explicitly.
