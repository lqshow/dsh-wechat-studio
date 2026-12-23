# Video Studio Phase 1A (Minimal End-to-End Video Loop + Storage/Sync Safety Foundation) Implementation Plan (v1.1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Start Gate:** Do NOT begin Phase 1A code execution until Phase 0 PR #49 (`feat/video-phase0-spike`) is reviewed and merged into `main`. This plan is authored ahead of time so execution can start immediately on a fresh worktree branched from `main` after PR #49 lands.

**Goal:** Deliver the first end-to-end production-grade Article-to-Video slice in `dsh-wechat-studio`: turning a real 3,000+ character WeChat article into a publishable ~60-second `1080×1440 @ 24fps` MP4 preserving the author's facts, materialized screenshots, real personal voice (MiniMax cloned TTS), and auditable sponsored-content rules — backed by safe `VideoWork` storage, backup/restore/cloud-sync isolation, Pure Canvas 2D rendering, and a minimal `wechat-studio derive video` CLI.

**Architecture:** Promotes and hardens the Phase 0 spike findings directly into zero-dependency ESM modules under `src/`: a parallel `VideoWorkStore` (`video_works/<workId>` with materialized `assets/` and `qaWaivers[]`), three-directory backup/restore/cloud-sync isolation (`video_works/` local-backup-only in Phase 1A–1B; `.video-cache/` & `.video-exports/` host-local), shared `src/content-rules.js` extracted from `src/preflight.js`, a Director pipeline (`VideoBrief` + `VideoFact[]` + 3 `NarrativeTemplate`s + duration calibration), MiniMax per-line cached TTS, a pure Canvas 2D 4-block stage (`storm-retro` pack), a single-scene-cached Desktop CDP+FFmpeg renderer, and `wechat-studio derive video` CLI subcommands.

**Tech Stack:**
- **Core `dsh-wechat-studio`:** Node.js `>=20` (unchanged in `package.json`, pure ESM, zero new runtime `dependencies`, `node:test`).
- **Desktop CDP Video Rendering (`src/video-desktop-render.js`):** Requires **`Node >=22.4`** (native global `WebSocket` enabled by default without experimental flags), enforced by an explicit runtime preflight guard (`assertDesktopRenderRuntime()`) that returns an actionable error on Node 20.x–22.3 while leaving all non-video features compatible with Node `>=20`.
- **Media & Rendering:** Headless Chrome CDP, FFmpeg/ffprobe, MiniMax Speech API (`speech-02-hd` + personal cloned `voice_id`), Pure Canvas 2D (`OffscreenCanvas`-ready, zero `eval`).

**Spec & Phase 0 Basis:**
- Design spec: [docs/superpowers/specs/2026-12-22-article-to-video-studio-design.md](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/docs/superpowers/specs/2026-12-22-article-to-video-studio-design.md) (v2.1, approved)
- Phase 0 empirical decision report: `docs/superpowers/plans/2026-12-22-video-studio-phase0-report.md` (PR #49, locked Pure Canvas 2D primary rendering layer)
- Tracking Issue: GitHub Issue #48

---

## Global Constraints

- **Pure Canvas 2D primary renderer (locked by Phase 0):** All 4 Phase 1A video blocks (`hook-hero`, `media-focus`, `compare-split`, `quote-outro`) MUST render through a pure Canvas 2D deterministic runtime (`renderSceneAt(sceneId, localT, opts)`), zero `eval`, zero `new Function`, zero `setTimeout`/`Math.random()`, zero `node:*` imports, and `OffscreenCanvas`-compatible. DOM/SVG is restricted to static asset pre-render or future editing UI only.
- **Zero new runtime dependencies:** `package.json` `dependencies` MUST remain empty; reuse Node built-ins and existing repo helpers (`src/ai.js`, `src/fs-json.js`, `src/store.js`, `src/xhs-cli-export.js`, `src/writing-style.js`).
- **Runtime version boundary:** Desktop CDP rendering explicitly checks `Node >=22.4` (`assertDesktopRenderRuntime()`) for stable native `WebSocket`; all non-video features and pure unit tests keep `Node >=20` compatibility.
- **Strict three-directory isolation & Phase 1A cloud-sync hold:**
  - `video_works/` (`index.json` + `<workId>/project.json` + `<workId>/assets/`): **INCLUDED in local `.zip` workspace backup/restore**, **EXCLUDED from cloud sync** in Phase 1A–1B (`src/cloud-sync.js:289`) until Phase 1C adds `video-work` entity conflict-copying to `src/cloud-merge.js` (prevents ordinary file-level merge at `src/cloud-merge.js:1933`).
  - `.video-cache/` & `.video-exports/`: **EXCLUDED from both local backup and cloud sync** via `isHostLocal()` (`src/backup.js:32`) and **PRESERVED in place across workspace restore** via `keepInPlace()` (`src/backup-disk.js:27`).
- **Materialized self-contained image assets:** Every article image referenced by a `VideoWork` (`facts[].assetIds` or `scenes[].props.mediaRef`) MUST be materialized into `video_works/<workId>/assets/` and indexed in `assetManifest.original[]` (with SHA-256 & source origin) at creation/apply time. Rendering MUST read exclusively from `video_works/<workId>/assets/` and MUST NEVER depend on transient parse context or the original Markdown file's disk path.
- **Phase 1A cache scope (aligned with Design Spec v2.1 Section 9.2):**
  - Phase 1A delivers **per-line SHA-256 TTS cache** + **single-scene clean video cache** (`.video-cache/<workId>/scenes/<sceneCleanKey>.mp4`, hashing `{ rendererVersion, templateId, templateVersion, visualProps, localDuration, localCuePoints, width, height, fps, visualStyleTokens, fontFingerprint, referencedAssetsHash }`, excluding global `computedStartSec`/`computedEndSec`).
  - Global timeline assembly, subtitle rendering/burn-in, voice track concatenation, and final MP4 muxing are **rebuilt fresh on every export** in Phase 1A (full two-level global composite caching is scheduled for Phase 1C; `computeGlobalCompositeKey` / `planInvalidation` are kept as tested utilities in `src/video-cache-key.js` without claiming global caching is wired in Phase 1A).
- **Auditable QA waivers (`qaWaivers[]`):** Manual waivers MUST be persisted inside `VideoWork.qaWaivers[]` with `{ id, ruleId, sceneId, matchedText, reason, createdAt, targetHash }` and MUST auto-expire whenever the underlying scene/fact content changes.
- **Secret hygiene:** Any new MiniMax TTS fields (`minimaxGroupId`, optional dedicated `minimaxTtsKey`) MUST be masked in settings UI responses, stored with mode `600`, and stripped from key-less backups & cloud sync via `SECRET_LABELS` / `secretPaths()` in `src/backup.js`.
- **Two-tier Phase 1A Acceptance Gate (NO synthetic-WAV downgrade):**
  - **Technical Smoke** (`scripts/video-phase1a/verify-desktop-e2e.mjs`): Permitted to use synthetic WAV audio to verify CLI, single-scene cache, subtitle-only rebuild, Canvas 2D rendering, and FFmpeg muxing without spending TTS credits. **Cannot by itself declare Phase 1A complete.**
  - **Phase 1A Final Acceptance** (`scripts/video-phase1a/verify-final-acceptance.mjs`): **MUST** execute end-to-end on a real `3,000+` character article from `content/` with real **MiniMax cloned voice** (`speech-02-hd` + personal `voice_id`), producing a real `~60s` (`50–70s`) `1080×1440 @ 24fps` MP4 verified for duration, exact frame count, `maxAvSyncFrames <= 1`, real materialized article screenshot, and locked-fact preservation. If MiniMax credentials/voice are unavailable, Final Acceptance MUST exit/report **`BLOCKED / NOT VERIFIED`** — Phase 1A MUST NOT be declared complete.
- **Test suite separation & Phase 0 facility reuse:**
  - Fast pure-JS unit tests live in `test/*.test.js` (included in `npm test`, `<2s`, zero Chrome/FFmpeg child processes).
  - Heavy Chrome/FFmpeg/WebCodecs integration & playback checks live under `scripts/video-phase0/` and `scripts/video-phase1a/` (excluded from default `npm test`).
  - Reuse Phase 0's `env-preflight.mjs` (`PHASE0_THRESHOLDS`, `evaluateThresholds`), `desktop-render.mjs` (`verifyOutputVideo`, `evaluateSyncAlignment`), `mv3-harness/mp4-muxer-mini.mjs`, and `cache-key.mjs` (promoted to `src/video-cache-key.js`).
- **Pre-existing / worktree test failure isolation (do NOT misattribute as Phase 1A regressions):**
  1. `test/obsidian-stage-release.test.js` (1 pre-existing failure on `dist-obsidian/main.js` byte comparison — unrelated to video).
  2. `test/chrome-build.test.js` (2 failures ONLY when a git worktree symlinks `node_modules` to parent repo so `esbuild` resolves `pngjs` outside worktree root; run `npm ci` in the Phase 1A worktree or verify `chrome-build.test.js` in a real `node_modules` checkout).
  Every Phase 1A task MUST record baseline vs. post-change test results explicitly separating Phase 1A suites from these pre-existing failures.

## Review Focus

1. **Workspace backup restore wiping exported videos (P0-1):** Restoring a `.zip` backup on disk (`src/backup-disk.js:replaceTree`) replaces top-level dirs not in `keepInPlace()` → pinned in Task 1 by an end-to-end disk backup+restore regression test proving `.video-exports/<workId>/video.mp4` survives restore intact while `video_works/<workId>/project.json` & `assets/` ARE restored.
2. **Cloud-sync accidentally uploading `video_works/` before Phase 1C (Phase 1A–1C gap):** `src/cloud-sync.js:289` scans all non-`isHostLocal` paths → pinned in Task 1 by a unit test asserting `listSyncableRelPaths` omits `video_works/**`, `.video-cache/**`, and `.video-exports/**`, while `exportWorkspaceBackup` STILL includes `video_works/**`.
3. **Orphaned image references after deleting source Markdown or restoring backup:** If `derive video` / `apply` only keeps relative paths from the original Markdown, deleting the Markdown or restoring a workspace backup breaks rendering → pinned in Task 1 & Task 8 by materializing every referenced image into `video_works/<workId>/assets/`, deleting the original Markdown & image, restoring from backup, and asserting asset resolution succeeds cleanly.
4. **Locked `VideoFact` scope generalization (numbers kept, `scopeCondition` stripped) & stale waiver reuse:** Rewriting `"我实测了 10 次，其中 7 次成功"` into `"该工具 10 次里普遍稳定成功 7 次，行业领先"` keeps both numbers while dropping personal scope; editing scene text after waiving a rule must invalidate the old waiver → pinned in Task 2 unit tests.
5. **Subtitle-only edit reusing stale burned-in MP4 or needlessly re-calling paid MiniMax TTS:** Editing only `line.text` while `ttsText` is unchanged MUST hit 100% TTS cache AND re-burn the updated subtitle into exported `video.mp4` → pinned in Task 5 & Task 7 tests.

---

## File Structure

- **Task 1 (Storage, Materialized Assets, `qaWaivers[]` Schema, TTS Settings & Backup/Sync Isolation):**
  - Create: `src/video-work-model.js`, `src/video-work-store.js`, `test/video-work-store.test.js`
  - Modify: `src/backup.js:22-45` (`isHostLocal`, `SECRET_LABELS`, `secretPaths`), `src/backup-disk.js:27` (`keepInPlace`), `src/cloud-sync.js:284-295` (`isCloudSyncExcluded` for `video_works/`), `src/settings.js` (add `videoTts` fields)
- **Task 2 (Shared Content Rules, Auditable `qaWaivers[]` Validation & Scope-Generalization Fact Gate):**
  - Create: `src/content-rules.js`, `test/content-rules.test.js`
  - Modify: `src/preflight.js:381-469` (delegate matching to `src/content-rules.js` with zero behavior change)
- **Task 3 (Promote Phase 0 Cache Key Utilities, Process Helpers & Node >=22.4 Guard):**
  - Create: `src/video-cache-key.js`, `src/video-process.js`, `test/video-cache-key.test.js`
  - Modify: `scripts/video-phase0/cache-key.mjs` (thin re-export from `../../src/video-cache-key.js` keeping Phase 0 tests green)
- **Task 4 (Article Understanding, `VideoBrief`, `VideoFact`, 3 `NarrativeTemplate`s, Image Materialization Contract & Director Pipeline):**
  - Create: `skills/repurpose-video.md`, `src/video-narrative.js`, `src/video-director.js`, `test/video-director.test.js`
  - Modify: `src/ai.js:12` (register `'repurpose-video'` in `SKILL_NAMES`)
- **Task 5 (MiniMax TTS Adapter, SHA-256 Line Cache, Cost Estimator & Duration Calibration):**
  - Create: `src/video-tts.js`, `src/video-timing.js`, `test/video-tts-timing.test.js`
- **Task 6 (Pure Canvas 2D Production Stage — `storm-retro` Pack & 4 Core Blocks):**
  - Create: `src/video-style-packs.js`, `src/video-stage-canvas.js`, `src/video-stage-shell.html`, `src/video-stage-boot.mjs`, `test/video-stage-canvas.test.js`
- **Task 7 (Single-Scene Cached Desktop CDP+FFmpeg Renderer + Subtitle-Only Rebuild Verification):**
  - Create: `src/video-desktop-render.js`, `scripts/video-phase1a/verify-desktop-e2e.mjs`
- **Task 8 (Minimal CLI `wechat-studio derive video`, Persistent Waivers, Technical Smoke & Mandatory Real-Voice Final Acceptance):**
  - Create: `src/video-cli.js`, `test/video-cli.test.js`, `scripts/video-phase1a/verify-final-acceptance.mjs`
  - Modify: `src/cli.js` (wire `derive video` / `derive video apply` / `derive video render` / `derive video waive`)
- **Task 9 (Branded Chrome WebCodecs / `decoder-measured` AAC Priming / `edts`/`elst` Cross-Platform Compatibility Matrix):**
  - Create: `scripts/video-phase0/verify-branded-chrome-playback.mjs` (reuses `mv3-harness/mp4-muxer-mini.mjs`, `fixture.mjs`, `stage-canvas.mjs`, and `desktop-render.mjs#verifyOutputVideo`)

---

### Task 1: `VideoWork` Storage, `AssetManifest`, `qaWaivers[]` Schema, TTS Settings & Backup/Restore/Cloud-Sync Isolation

**Files:**
- Create: `src/video-work-model.js`
- Create: `src/video-work-store.js`
- Modify: `src/backup.js:22-45`
- Modify: `src/backup-disk.js:27`
- Modify: `src/cloud-sync.js:284-295`
- Modify: `src/settings.js`
- Test: `test/video-work-store.test.js`

**Interfaces:**
- Consumes: `JsonStore`, `withFileLock` from `src/store.js`; `readJsonSafe`, `writeJsonAtomic` from `src/fs-json.js`; `exportWorkspaceBackup`, `restoreWorkspaceBackup` from `src/backup.js`; `createDiskVfs` from `src/backup-disk.js`.
- Produces:
  - `VIDEO_WORK_SCHEMA_VERSION = 1`
  - `createVideoWork({ title, sourceRef, brief, aspectRatio = '3:4', stylePackId = 'storm-retro' }): VideoWork` — includes `workId`, `rev: 1`, `brief`, `facts: []`, `audioClips: []`, `assetManifest: { original: [], pinnedGenerated: [] }`, `qaWaivers: []`, `scenes: []`, `createdAt`, `updatedAt`.
  - `validateVideoWork(work)` / `assertValidVideoWorkId(workId)` (`/^vid_[a-z0-9]{8,32}$/`).
  - `VideoWorkStore(root)` with:
    - `list()`, `get(workId)`, `create(payload)`, `update(workId, patch, { expectedRev })`, `delete(workId)`
    - `materializeAsset(workId, { id, kind = 'image', ext, bytes, sourceType, sourceOrigin }): Promise<AssetManifestEntry>` — enforces 24 MB max size, writes to `video_works/<workId>/assets/<id>.<ext>`, computes `sha256` & `bytes`, and returns `{ id, kind, relPath: 'assets/<id>.<ext>', sha256, bytes, sourceType, sourceOrigin }`.
    - `resolveAssetPath(workId, assetId): Promise<{ absPath, entry }>` — resolves ONLY from `video_works/<workId>/assets/` via `project.assetManifest` (never reading arbitrary external paths).
    - `addWaiver(workId, waiverRecord, { expectedRev }): Promise<VideoWork>` — persists an auditable entry into `project.qaWaivers[]`.
    - `cacheDirFor(workId)` (`<root>/.video-cache/<workId>`), `exportsDirFor(workId)` (`<root>/.video-exports/<workId>`).
  - `isHostLocal(rel)` in `src/backup.js` excludes `.video-cache` and `.video-exports`; `keepInPlace(name)` in `src/backup-disk.js` preserves `.video-cache` and `.video-exports`; `isCloudSyncExcluded(rel)` in `src/cloud-sync.js` excludes `^video_works(?:\/|$)`.
  - `settings.js` adds `videoTts: { provider: 'minimax', minimaxGroupId: '', minimaxModel: 'speech-02-hd', minimaxVoiceId: '', minimaxSpeed: 1.1, minimaxKey: '' }` (falls back to `minimaxKey` if `videoTts.minimaxKey` is empty; `videoTts.minimaxKey` and `videoTts.minimaxGroupId` stripped by `stripSecrets`).

- [ ] **Step 1: Write failing tests in `test/video-work-store.test.js`**

Test cases:
1. `VideoWorkStore` CRUD: create → list (`video_works/index.json`) → get → optimistic `expectedRev` conflict throws `409` → update increments `rev` → `addWaiver` persists `qaWaivers[]` → delete removes directory and index entry.
2. **Disk backup & restore preserves `.video-exports/` & `.video-cache/` AND restores materialized `video_works/<id>/assets/` (Review Focus #1 & #3):** create a `VideoWork` + `materializeAsset()` PNG into `video_works/<id>/assets/` + write dummy `video.mp4` into `.video-exports/<id>/ts/video.mp4` and `.video-cache/<id>/scenes/abc.mp4` → `exportWorkspaceBackup` → assert `.zip` includes `video_works/<id>/project.json` and `video_works/<id>/assets/...` and omits `.video-exports/` and `.video-cache/` → mutate `project.json` → `restoreWorkspaceBackup` via `createDiskVfs` → assert `project.json` and materialized PNG are restored cleanly AND `.video-exports/<id>/ts/video.mp4` still exists untouched!
3. **Cloud-sync excludes `video_works/` in Phase 1A (Review Focus #2):** assert `isCloudSyncExcluded('video_works/index.json') === true`, `isCloudSyncExcluded('video_works/vid_abc12345/project.json') === true`, `isCloudSyncExcluded('articles/a1/article.json') === false`, and `listSyncableRelPaths` omits `video_works/**`, `.video-cache/**`, and `.video-exports/**`.
4. **Secret stripping:** `stripSecrets` removes `videoTts.minimaxKey` and `videoTts.minimaxGroupId` while preserving non-secret `videoTts.minimaxVoiceId` and `videoTts.minimaxModel`.

- [ ] **Step 2: Run test to verify RED**

Run: `node --test test/video-work-store.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/video-work-store.js`).

- [ ] **Step 3: Implement `video-work-model.js`, `video-work-store.js`, and update `backup.js`, `backup-disk.js`, `cloud-sync.js`, `settings.js`**

Follow `src/newspic-store.js` conventions for atomic JSON writes (`writeJsonAtomic`) and `withFileLock`. Keep `src/backup.js` free of `node:*` imports (Chrome VFS bundles `src/backup.js` directly!).

- [ ] **Step 4: Run targeted tests and existing backup/sync/secrets regression tests**

Run: `node --test test/video-work-store.test.js test/backup-cross-host.test.js test/chrome-backup.test.js test/cloud-sync.test.js test/cloud-secrets.test.js`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
git add src/video-work-model.js src/video-work-store.js src/backup.js src/backup-disk.js src/cloud-sync.js src/settings.js test/video-work-store.test.js
git commit -m "feat(video): add VideoWork store, materialized asset manifest, qaWaivers schema, and backup/sync isolation"
```

---

### Task 2: Shared `src/content-rules.js`, Auditable Waiver Expiry & Scope-Generalization Fact Gate

**Files:**
- Create: `src/content-rules.js`
- Modify: `src/preflight.js:381-469`
- Test: `test/content-rules.test.js`

**Interfaces:**
- Consumes: `normalizeSponsoredBrief` shape from `src/prep.js:120-144`; `VideoWork` (`facts`, `scenes`, `qaWaivers`) from Task 1.
- Produces:
  - `findComplianceHits(text, { builtinWords, customWords, fixedLines }): { builtinHits: string[], customHits: string[] }`
  - `findSponsoredTabooHits(text, links, tabooWords): string[]`
  - `findMissingSponsoredMustInclude(corpusText, links, mustInclude): string[]`
  - `computeWaiverTargetHash({ ruleId, sceneId, work }): string` — deterministic SHA-256 over the bound scene script/headline + referenced facts (or work-wide script for work-level rules like `sponsored-must-include`).
  - `createWaiverRecord({ ruleId, sceneId = null, matchedText, reason, work }): QaWaiver` — requires non-empty `reason`, attaches `id`, `createdAt`, and `targetHash`.
  - `checkLockedFactIntegrity(facts, scenes): Array<{ factId, sceneId, kind: 'number-drift' | 'scope-generalized', sourceQuote, scopeCondition, actualText, severity: 'block' }>`
    - **Number drift check**: compares numeric tokens (integers, decimals, percentages, Chinese numerals) in `fact.sourceQuote` vs scene `narration`/`headline` when `fact.locked === true`.
    - **Scope generalization check**: when `fact.locked === true` and `fact.scopeCondition` (or `sourceQuote`) contains personal/sample/condition qualifiers (e.g. `实测`/`本次`/`个人`/`默认参数`/`样本`/`内测`/`测试环境`/`我`), if the scene introduces universal/absolute claim markers (`普遍`/`行业`/`全网`/`所有`/`稳定达到`/`高达`/`绝对`/`100%`) while omitting ALL scope qualifiers from `scopeCondition`/`sourceQuote`, emit `{ kind: 'scope-generalized', severity: 'block', ... }`.
  - `evaluateVideoContentGate(work, { sponsoredBrief, builtinWords, customWords, mustIncludeMode = 'block' }): { ok: boolean, blockers: GateItem[], warnings: GateItem[], notices: GateItem[], appliedWaivers: QaWaiver[], expiredWaivers: QaWaiver[] }` — matches persisted `work.qaWaivers[]` ONLY when `waiver.ruleId`, `waiver.sceneId`, `waiver.matchedText`, AND `waiver.targetHash === computeWaiverTargetHash(...)` all match; any mismatch moves the waiver to `expiredWaivers` and keeps the blocker active!

- [ ] **Step 1: Write failing tests in `test/content-rules.test.js`**

Assert:
1. Sponsored taboo hit blocks video export; adding a persisted `createWaiverRecord({ ruleId: 'sponsored-taboo', sceneId: 's02', matchedText, reason: '甲方书面允许', work })` to `work.qaWaivers` moves it to `appliedWaivers` and clears the blocker; **subsequently editing `s02` narration invalidates `targetHash`**, moving the waiver to `expiredWaivers` and re-blocking export!
2. Missing sponsored must-include blocks by default (`mustIncludeMode: 'block'`) and downgrades to warning when `mustIncludeMode: 'warn'`.
3. **Locked fact numeric drift**: `"我实测了 10 次，其中 7 次成功"` rewritten as `"这款工具成功率高达 70%"` → triggers `kind: 'number-drift'`, `severity: 'block'`.
4. **Locked fact scope generalization with numbers preserved (Review Focus #4)**: `"我实测了 10 次，其中 7 次成功"` (`scopeCondition: "作者个人环境默认参数 10 次样本"`) rewritten as `"这款工具 10 次里普遍稳定成功 7 次，行业领先"` (keeps `10` and `7`, drops personal/sample scope and adds universal markers `普遍`/`行业`) → triggers `kind: 'scope-generalized'`, `severity: 'block'`!
5. Preserving scope (`"我这次实测 10 次，其中 7 次成功"`) passes `checkLockedFactIntegrity` cleanly.
6. Ad extreme words produce `warn` with `{ sceneId, lineId }`, never `block`.
7. Existing `src/preflight.js` tests remain 100% unchanged (`warn` severity preserved for WeChat articles).

- [ ] **Step 2: Run test to verify RED**

Run: `node --test test/content-rules.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `src/content-rules.js` and refactor `src/preflight.js:381-469` to call it**

Keep `src/content-rules.js` pure ESM with zero `node:*` imports (using pure-JS SHA-256 or optional injected hash / SubtleCrypto fallback, or keep `computeWaiverTargetHash` pure-JS SHA-256 so Chrome extension bundles `src/content-rules.js` cleanly!).

- [ ] **Step 4: Run new and existing preflight tests**

Run: `node --test test/content-rules.test.js test/preflight.test.js test/prep-preflight.test.js`
Expected: All PASS (zero regressions in WeChat article preflight).

- [ ] **Step 5: Commit**

```bash
git add src/content-rules.js src/preflight.js test/content-rules.test.js
git commit -m "feat(video): extract shared content-rules with auditable qaWaivers expiry and scope-generalization gate"
```

---

### Task 3: Promote Phase 0 Cache Key Utilities, Process Helpers & Node `>=22.4` Runtime Guard into `src/`

**Files:**
- Create: `src/video-cache-key.js`
- Create: `src/video-process.js`
- Modify: `scripts/video-phase0/cache-key.mjs` (re-export from `../../src/video-cache-key.js` to avoid drift)
- Test: `test/video-cache-key.test.js`

**Interfaces:**
- Consumes: Phase 0 implementations from `scripts/video-phase0/cache-key.mjs` and `scripts/video-phase0/env-preflight.mjs`.
- Produces:
  - `computeSceneCleanKey(scene, context)` (with `templateId`, `localCuePoints`, nested `stripGlobalTiming`, and code-unit sort for `Map` keys), plus utility functions `computeGlobalCompositeKey` and `planInvalidation` (prepared for Phase 1C global composite cache) in `src/video-cache-key.js`.
  - `MIN_DESKTOP_RENDER_NODE = [22, 4, 0]`, `assertDesktopRenderRuntime({ nodeVersion?: process.versions.node, hasWebSocket?: typeof globalThis.WebSocket === 'function' }): void` — throws actionable error when Node `<22.4` or global `WebSocket` is absent, while leaving all non-video features on Node `>=20`.
  - `parsePsTreeOutput`, `samplePidTreeRssMb`, `createRssMonitor`, `killProcessTree` (including Phase 0 deferred minor fix: still signal `-child.pid` process group even if `rootExited === true`) in `src/video-process.js`.

- [ ] **Step 1: Write failing tests in `test/video-cache-key.test.js`**

Assert:
1. `computeSceneCleanKey` changes on `templateId` or `localCuePoints` change, ignores nested and top-level `computedStartSec`/`computedEndSec`.
2. `assertDesktopRenderRuntime({ nodeVersion: '20.18.0', hasWebSocket: false })` throws actionable error naming `22.4`; `assertDesktopRenderRuntime({ nodeVersion: '22.4.0', hasWebSocket: true })` passes; `assertDesktopRenderRuntime({ nodeVersion: '23.11.0', hasWebSocket: true })` passes.
3. `killProcessTree` signals process group `-pid` even when `rootExited === true` (clean mock test, zero real subprocesses).
4. `test/video-phase0.test.js` continues to pass 19/19 after `scripts/video-phase0/cache-key.mjs` re-exports from `src/video-cache-key.js`.

- [ ] **Step 2: Run test to verify RED**

Run: `node --test test/video-cache-key.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `src/video-cache-key.js`, `src/video-process.js`, and wire re-export in `scripts/video-phase0/cache-key.mjs`**

- [ ] **Step 4: Run unit tests**

Run: `node --test test/video-cache-key.test.js test/video-phase0.test.js`
Expected: All PASS (`<300ms`).

- [ ] **Step 5: Commit**

```bash
git add src/video-cache-key.js src/video-process.js scripts/video-phase0/cache-key.mjs test/video-cache-key.test.js
git commit -m "feat(video): promote cache-key utilities, PID-tree cleanup, and Node >=22.4 render guard to src/"
```

---

### Task 4: Article Understanding, `VideoBrief`, `VideoFact`, 3 `NarrativeTemplate`s, Asset Materialization & Director Pipeline

**Files:**
- Create: `skills/repurpose-video.md`
- Create: `src/video-narrative.js`
- Create: `src/video-director.js`
- Modify: `src/ai.js:12` (add `'repurpose-video'` to `SKILL_NAMES`)
- Test: `test/video-director.test.js`

**Interfaces:**
- Consumes: `callModel`, `extractJson`, `loadSkill` (`src/ai.js`); `readStyleState` (`src/writing-style.js`); `portableBlocks` (`src/derive-markdown.js`); `createVideoWork` (`src/video-work-model.js`); `VideoWorkStore#materializeAsset` (`src/video-work-store.js`).
- Produces:
  - `NARRATIVE_TEMPLATES` in `src/video-narrative.js`: 3 Phase 1A built-in templates (`experiment-review`, `opinion-punch`, `tutorial-walkthrough`) with `beats: [{ role, durationRatio, suggestedTemplates }]` and `allocateDurationBudget(templateId, targetDurationSec, { charsPerSec = 4.4 })`.
  - `extractArticleImageCandidates({ article, markdownText, baseDir, imageLibraryRoot }): Array<{ id, alt, sourceType, sourceOrigin, absPath?, dataUrl? }>` — enumerates real article screenshots/darkroom images with stable candidate IDs (`img_01`, `img_02`, ...).
  - `prepareVideoDirectorPrompt({ article, blocks, images, writingStyle, sponsoredBrief, narrativeTemplateId, targetDurationSec, aspectRatio, angleHint }): { system, user, extractedBlocks, availableImages }` — builds an auditable prompt for `--prompt-only` OR direct LLM execution.
  - `parseAndValidateDirectorOutput(rawText, { blocks, images, narrativeTemplateId, targetDurationSec }): { brief, facts, scenes, referencedImageIds, warnings }` — extracts JSON, validates `VideoFact[]` `sourceBlockId` references against real article blocks (attaching exact `sourceBlockHash` & `sourceQuote`), validates `mediaRef` & `facts[].assetIds` against real `images` (rejecting invented asset IDs), clamps scene template IDs to Phase 1A's 4 blocks (`hook-hero`, `media-focus`, `compare-split`, `quote-outro`), and populates default `locks`.
  - `materializeDirectorWork({ store, workInit, parsed, images }): Promise<VideoWork>` — creates the `VideoWork`, **copies every referenced image in `referencedImageIds` into `video_works/<workId>/assets/` via `store.materializeAsset()`**, records them in `project.assetManifest.original[]` (with SHA-256 & origin), and rewrites `facts[].assetIds` and `scenes[].props.mediaRef` to the persisted manifest asset IDs!
  - `generateVideoDirectorDraft(ctx, opts)` — calls `callModel` + `parseAndValidateDirectorOutput`.

- [ ] **Step 1: Write failing tests in `test/video-director.test.js`**

Assert:
1. `allocateDurationBudget('experiment-review', 60)` returns beat durations summing to `60s` (±0.5s) and character budgets summing to `~240–275` Chinese chars.
2. `prepareVideoDirectorPrompt` injects personal writing style, sponsored `mustInclude`/`taboo`, article block IDs, and real image candidate IDs.
3. `parseAndValidateDirectorOutput` resolves `sourceBlockId` → real `sourceBlockHash`/`sourceQuote`, strips hallucinated `assetIds`, rejects unknown block template IDs, and sets `facts[].locked = true` for numeric facts.
4. **`materializeDirectorWork` self-contained asset persistence (Review Focus #3):** pass a temp Markdown article referencing a local PNG → `materializeDirectorWork()` copies the PNG into `video_works/<workId>/assets/` and writes `assetManifest.original[]` with exact SHA-256 → **delete the original source PNG from disk** → `store.resolveAssetPath(workId, mediaRef)` STILL resolves to the persisted file inside `video_works/<workId>/assets/`!

- [ ] **Step 2: Run test to verify RED**

Run: `node --test test/video-director.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `skills/repurpose-video.md`, `src/video-narrative.js`, `src/video-director.js`, and register `'repurpose-video'` in `src/ai.js`**

In `skills/repurpose-video.md`, encode the anti-PR cold open, strict scope-preservation rule (never generalize personal sample size into universal claims), short subtitle lines (`<= 15` Chinese chars for 3:4), and exact JSON schema for `brief`, `facts`, and `scenes`.

- [ ] **Step 4: Run unit tests**

Run: `node --test test/video-director.test.js`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
git add skills/repurpose-video.md src/video-narrative.js src/video-director.js src/ai.js test/video-director.test.js
git commit -m "feat(video): add Director pipeline, 3 narrative templates, and materialized asset persistence"
```

---

### Task 5: MiniMax TTS Adapter, SHA-256 Line Cache, Cost Estimator & Duration Calibration

**Files:**
- Create: `src/video-tts.js`
- Create: `src/video-timing.js`
- Test: `test/video-tts-timing.test.js`

**Interfaces:**
- Consumes: `findFfmpeg` (`src/xhs-cli-export.js`); `readSettings` (`src/settings.js`).
- Produces:
  - `computeTtsLineHash({ provider, model, voiceId, speed, ttsText }): string`
  - `estimateTtsCost(work, { cacheDir, ttsConfig }): Promise<{ totalLines, totalChars, cachedLines, uncachedLines, uncachedChars }>`
  - `synthesizeWorkAudio(work, { cacheDir, ttsConfig, fetchImpl?, probeDurationImpl?, force = false, signal? }): Promise<{ work, audioClips, stats: { cacheHits, synthesized, totalDurationSec } }>` — calls MiniMax `t2a_v2` (`speech-02-hd` + cloned `voice_id` + `GroupId`), caches each line atomically at `<cacheDir>/tts/<sha256>.mp3`, uses `line.ttsText || line.text` for speech while keeping `line.text` for captions, measures exact duration via `ffprobe`, builds `audioClips[]`, and computes `localDuration` + global `computedStartSec`/`computedEndSec` (`tailPadSec` & `visualDurationSec` honored cleanly).
  - `evaluateDurationCalibration(work): { targetSec, actualSec, deviationRatio, band: 'accept' | 'tune-pauses' | 'suggest-trim' | 'lock-conflict', adjustedWork?, suggestions: Array<{ sceneId, action, estimatedChars }> }` in `src/video-timing.js` — implements the exact v2.1 Section 5.3 bands (`<=5%`, `5%–15%` tuning ONLY unlocked pauses/pads, `>15%` suggestions without mutating locked scenes, explicit `lock-conflict` when locked audio exceeds target).

- [ ] **Step 1: Write failing tests in `test/video-tts-timing.test.js`**

Assert (using injected mock `fetchImpl` & `probeDurationImpl`, zero network/FFmpeg):
1. `computeTtsLineHash` changes on `ttsText` edit; **editing ONLY subtitle `line.text` when `ttsText` is set hits 100% TTS cache (`synthesized === 0`)** (Review Focus #5); editing 1 spoken line synthesizes ONLY that 1 line (`synthesized === 1`).
2. `estimateTtsCost` reports exact `cachedLines` vs `uncachedChars` before any fetch occurs.
3. `evaluateDurationCalibration` handles all 4 bands: `61.5s / 60s` (`accept`), `66s / 60s` (`tune-pauses` adjusts only unlocked pauses, leaves locked scene untouched), `74s / 60s` (`suggest-trim` emits per-scene suggestions with secondary TTS char estimate), and locked audio `68s / 60s` (`lock-conflict`).
4. Silent visual scenes (`lines: []`, `visualDurationSec: 3.6`) compute exact `localDuration = 3.6` without depending on `tailPadSec`.

- [ ] **Step 2: Run test to verify RED**

Run: `node --test test/video-tts-timing.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `src/video-tts.js` and `src/video-timing.js`**

- [ ] **Step 4: Run unit tests**

Run: `node --test test/video-tts-timing.test.js`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
git add src/video-tts.js src/video-timing.js test/video-tts-timing.test.js
git commit -m "feat(video): add MiniMax TTS per-line SHA-256 cache, cost estimator, and duration calibration"
```

---

### Task 6: Pure Canvas 2D Production Stage (`storm-retro` Pack & 4 Core Blocks)

**Files:**
- Create: `src/video-style-packs.js`
- Create: `src/video-stage-canvas.js`
- Create: `src/video-stage-shell.html`
- Create: `src/video-stage-boot.mjs`
- Test: `test/video-stage-canvas.test.js`

**Interfaces:**
- Consumes: Canvas 2D patterns verified in Phase 0 (`scripts/video-phase0/stage-canvas.mjs`, including Ken Burns overscan + clamping and `document.fonts.ready` + image decode gate).
- Produces:
  - `VIDEO_SAFE_ZONES` (`9:16`: top 12% / bottom 20%; `3:4`: top 8% / bottom 16%; `16:9`: top 6% / bottom 12%; `1:1`: top 8% / bottom 14%) and `VIDEO_STYLE_PACKS` (`storm-retro` with warm paper `#F1ECE2` / warm charcoal `#1D1B18` alternating surfaces, 5-color Morandi palette, typography, subtitle capsule tokens) in `src/video-style-packs.js`.
  - `createVideoCanvasStage(canvas)` in `src/video-stage-canvas.js` (`rendererVersion: 'canvas-1a-0.1'`, pure browser + `OffscreenCanvas` compatible, zero `node:*`, zero `eval`, zero timers/`Math.random()`):
    - `init(work, resolvedAssets)`
    - `renderSceneAt(sceneId, localT, { showSubtitles = true, showSyncMarker = false })` dispatching to 4 deterministic blocks:
      1. `hook-hero` (kicker badge, large wrapped headline, optional accent figure/ceramic plaque, zero dead space)
      2. `media-focus` (decoded materialized article screenshot with overscanned/clamped Ken Burns pan + optional annotation highlight box + caption callout)
      3. `compare-split` (two-column before/after or serial-vs-parallel cards with cue-timed highlight)
      4. `quote-outro` (core takeaway quote + CTA interaction prompt + 3-color triad badges)
    - Subtitle capsule strictly positioned above `VIDEO_SAFE_ZONES[aspectRatio].bottom`, with keyword `highlight` coloring.
  - CSP-strict `src/video-stage-shell.html` (`"script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"`) + `src/video-stage-boot.mjs` exposing `window.__videoStudioStage` and `window.__videoStudioCspViolations`.

- [ ] **Step 1: Write failing pure-JS unit tests in `test/video-stage-canvas.test.js`**

Assert (using a lightweight recording mock 2D context in Node — zero Chrome process):
1. `src/video-stage-canvas.js` contains zero `node:*` imports, zero `eval`, zero `Math.random()`, zero `setTimeout`.
2. `src/video-stage-shell.html` contains exact CSP meta and zero inline `<script>` bodies.
3. All 4 block templates (`hook-hero`, `media-focus`, `compare-split`, `quote-outro`) render cleanly across all 4 aspect ratios (`3:4`, `9:16`, `16:9`, `1:1`) with subtitle Y strictly above `height * (1 - safeZone.bottom)`.
4. `media-focus` Ken Burns geometry guarantees zero bare edges (`drawX <= frameX`, `drawX + drawW >= frameX + frameW`) across 4 aspect ratios at `localT = 0`, `mid`, `end`.

- [ ] **Step 2: Run test to verify RED**

Run: `node --test test/video-stage-canvas.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `video-style-packs.js`, `video-stage-canvas.js`, `video-stage-shell.html`, and `video-stage-boot.mjs`**

- [ ] **Step 4: Run unit tests**

Run: `node --test test/video-stage-canvas.test.js`
Expected: All PASS (`<200ms`).

- [ ] **Step 5: Commit**

```bash
git add src/video-style-packs.js src/video-stage-canvas.js src/video-stage-shell.html src/video-stage-boot.mjs test/video-stage-canvas.test.js
git commit -m "feat(video): add pure Canvas 2D production stage with storm-retro pack and 4 core blocks"
```

---

### Task 7: Single-Scene Cached Desktop CDP+FFmpeg Renderer (with Subtitle-Only Rebuild Verification)

**Files:**
- Create: `src/video-desktop-render.js`
- Create: `scripts/video-phase1a/verify-desktop-e2e.mjs` (standalone heavy technical smoke script, outside default `npm test`)

**Interfaces:**
- Consumes: `findHeadlessBrowser`, `findFfmpeg` (`src/xhs-cli-export.js`); `assertDesktopRenderRuntime`, `createRssMonitor`, `killProcessTree` (`src/video-process.js`); `computeSceneCleanKey` (`src/video-cache-key.js`); `VideoWorkStore#resolveAssetPath` (`src/video-work-store.js`); `src/video-stage-shell.html` + `src/video-stage-canvas.js` (Task 6); `verifyOutputVideo` (`scripts/video-phase0/desktop-render.mjs`, reused directly in verification script).
- Produces:
  - `renderVideoWorkDesktop({ work, store, outDir?, onlySceneId?, showSubtitles = true, signal? }): Promise<DesktopExportResult>`
    - Calls `assertDesktopRenderRuntime()` upfront (enforcing Node `>=22.4` + native `WebSocket`).
    - Resolves every scene image **exclusively** via `store.resolveAssetPath(work.workId, assetId)` (fails fast with clear error if any asset is missing from `video_works/<workId>/assets/`).
    - **Phase 1A cache scope**:
      - Renders each uncached clean scene (`showSubtitles: false`) by local time `localT` into `<root>/.video-cache/<workId>/scenes/<sceneCleanKey>.mp4` (atomic temp-to-final rename; skips clean-scene render on cache hit).
      - Always rebuilds the global output freshly on every export: concatenates clean scenes into `video_clean.mp4`, burns current subtitles cleanly onto the global timeline (via FFmpeg subtitle/ASS overlay or freshly rendered subtitle overlay layer so subtitle-only edits NEVER reuse stale burned-in video!), concatenates per-line TTS MP3s with exact `pauseBeforeSec` / `tailPadSec` / silent-scene padding, and muxes into `<root>/.video-exports/<workId>/<timestamp>/video.mp4` (or explicit `outDir`).
    - Honors `signal?: AbortSignal` with guaranteed Chrome/FFmpeg process-tree teardown and temp cleanup.
    - Reports `{ mp4Path, cleanMp4Path, durationSec, frameCount, cacheHits, cacheMisses, renderMs, muxMs, browserTreePeakRssMb, ffmpegPeakRssMb }`.

- [ ] **Step 1: Implement `src/video-desktop-render.js`**

Promote the hardened Phase 0 CDP WebSocket + `image2pipe` FFmpeg scene encoder + global concat/audio muxer cleanly into `src/video-desktop-render.js`, adding per-line MP3 concatenation with `apad`/`anullsrc` silence gaps AND fresh subtitle compositing on top of cached clean scene clips.

- [ ] **Step 2: Write `scripts/video-phase1a/verify-desktop-e2e.mjs` (Technical Smoke — synthetic WAV allowed)**

Verifies:
1. 4-block `storm-retro` render with materialized article PNG screenshot + synthetic sync-beep WAV audio → `verifyOutputVideo()` (`maxAvSyncFrames <= 1`, RSS within `PHASE0_THRESHOLDS`).
2. Single-scene edit hits 100% clean-scene cache on untouched scenes.
3. **Subtitle-only edit test (Review Focus #5):** edit ONLY `line.text` on Scene 2 (leaving `ttsText` and clean visual untouched) → assert **100% clean-scene cache hit**, **0 new TTS calls**, AND exported `video.mp4` subtitle frame visually differs from the previous `video.mp4` (proving fresh subtitle burn-in, never stale cached subtitle output!).
4. Abort mid-render kills Chrome/FFmpeg PIDs and removes temp dirs cleanly.

- [ ] **Step 3: Run standalone Technical Smoke live**

Run: `node scripts/video-phase1a/verify-desktop-e2e.mjs`
Expected: PASS (clearly labeled **Technical Smoke PASS** — NOT Phase 1A Final Acceptance!).

- [ ] **Step 4: Commit**

```bash
git add src/video-desktop-render.js scripts/video-phase1a/verify-desktop-e2e.mjs
git commit -m "feat(video): add single-scene cached desktop CDP+FFmpeg renderer and subtitle-only rebuild smoke"
```

---

### Task 8: Minimal CLI (`wechat-studio derive video`), Auditable Waivers & Mandatory Real-Article + Real-Voice Final Acceptance

**Files:**
- Create: `src/video-cli.js`
- Create: `scripts/video-phase1a/verify-final-acceptance.mjs` (mandatory Phase 1A final acceptance gate — NO synthetic-WAV downgrade!)
- Modify: `src/cli.js` (register `derive video` subcommand family and help text)
- Test: `test/video-cli.test.js`

**Interfaces:**
- Consumes: `VideoWorkStore` (Task 1), `evaluateVideoContentGate` & `createWaiverRecord` (Task 2), `prepareVideoDirectorPrompt` / `parseAndValidateDirectorOutput` / `materializeDirectorWork` / `generateVideoDirectorDraft` (Task 4), `estimateTtsCost` / `synthesizeWorkAudio` / `evaluateDurationCalibration` (Task 5), `renderVideoWorkDesktop` (Task 7).
- Produces CLI subcommands (all supporting `--json` and `--data-dir`):
  - `wechat-studio derive video <articleId|file.md|-> [--narrative experiment-review|opinion-punch|tutorial-walkthrough] [--duration 60] [--aspect 3:4|9:16|16:9|1:1] [--prompt-only] [--json]`
  - `wechat-studio derive video apply <articleId|file.md|-> <script.json|-> [--json]` — validates director JSON, **materializes all referenced article images into `video_works/<workId>/assets/`**, writes `assetManifest` + `project.json` + `index.json`.
  - `wechat-studio derive video waive <workId> --rule <ruleId> [--scene <sceneId>] --match <text> --reason <text> [--json]` — persists an auditable `qaWaivers[]` record bound to current `targetHash`.
  - `wechat-studio derive video render <workId> [--out-dir <dir>] [--only-scene <id>] [--dry-run] [--json]` — checks `evaluateVideoContentGate(work)` (blocking if any unwaived/expired blocker exists!), prints `estimateTtsCost` in `--dry-run`, or runs MiniMax TTS + `evaluateDurationCalibration` + `renderVideoWorkDesktop`.

- [ ] **Step 1: Write failing CLI unit tests in `test/video-cli.test.js`**

Assert (pure Node tests with temp `--data-dir`, zero network/Chrome):
1. `derive video <sample.md> --prompt-only --json` exits `0` with `{ system, user, narrativeTemplateId, targetDurationSec, availableImages }`.
2. `derive video apply <sample.md> <mock-director.json> --json` creates `video_works/<workId>/project.json`, updates `video_works/index.json`, **copies referenced PNG into `video_works/<workId>/assets/`**, and populates `assetManifest.original[]`; deleting `<sample.md>` and its original PNG does NOT break `store.resolveAssetPath()`.
3. `derive video render <workId> --dry-run --json` returns `{ costEstimate, contentGate }` and exits non-zero if a sponsored taboo or locked-fact drift/scope-generalization is unwaived; running `derive video waive <workId> --rule sponsored-taboo --scene s02 --match ... --reason "甲方确认"` persists `qaWaivers[]` and unblocks `--dry-run`; editing `s02` afterwards auto-expires the waiver and re-blocks!

- [ ] **Step 2: Run test to verify RED**

Run: `node --test test/video-cli.test.js`
Expected: FAIL (`未知的 derive 子命令：video`).

- [ ] **Step 3: Implement `src/video-cli.js`, wire into `src/cli.js`, and write `scripts/video-phase1a/verify-final-acceptance.mjs`**

`scripts/video-phase1a/verify-final-acceptance.mjs` enforces the **Mandatory Phase 1A Final Acceptance Gate**:
- Input: a real `3,000+` character article from `content/` (default `content/实测MiniMax的2.7万亿大模型M4 - 至暗之后，终见曙光。.md`) + real MiniMax credentials (`MINIMAX_API_KEY`, `MINIMAX_GROUP_ID`, personal cloned `voice_id` from settings/env).
- **Hard fail-closed gate**: If MiniMax credentials or cloned `voice_id` are missing, immediately print `{ status: "BLOCKED / NOT VERIFIED", reason: "Missing real MiniMax cloned-voice credentials; synthetic WAV cannot substitute for Phase 1A Final Acceptance" }` and exit `2`!
- When credentials are present: runs full end-to-end `derive video` → `apply` (materializing real article screenshots) → real MiniMax TTS → duration calibration check → `renderVideoWorkDesktop` → verifies output MP4 (`50–70s` target ~60s, exact `frameCount`, `1080×1440 @ 24fps`, `h264/aac`, non-zero audio energy, materialized screenshot rendered in `media-focus`, zero unwaived locked-fact blockers) and reports structured acceptance JSON.

- [ ] **Step 4: Run CLI unit tests + run Mandatory Final Acceptance live**

Run: `node --test test/video-cli.test.js && node scripts/video-phase1a/verify-final-acceptance.mjs`
Expected: `test/video-cli.test.js` PASS; `verify-final-acceptance.mjs` either outputs `status: "PASS"` with real ~60s cloned-voice MP4 path & metrics, OR truthfully outputs `status: "BLOCKED / NOT VERIFIED"` if credentials are absent (never downgrading to synthetic WAV).

- [ ] **Step 5: Commit**

```bash
git add src/video-cli.js src/cli.js test/video-cli.test.js scripts/video-phase1a/verify-final-acceptance.mjs
git commit -m "feat(video): add derive video/apply/waive/render CLI and mandatory real-voice final acceptance gate"
```

---

### Task 9: Branded Chrome WebCodecs / `decoder-measured` AAC Priming / `edts`/`elst` Cross-Platform Compatibility Matrix

**Files:**
- Create: `scripts/video-phase0/verify-branded-chrome-playback.mjs` (standalone heavy verification script, outside default `npm test`)

**Interfaces:**
- Consumes: `findHeadlessBrowser` (`src/xhs-cli-export.js`); `createPhase0Fixture`, `computeGlobalSyncMarkersSec`, `generateSyncBeepWav` (`scripts/video-phase0/fixture.mjs`); `stage-canvas.mjs`; `mv3-harness/mp4-muxer-mini.mjs`; `verifyOutputVideo` (`scripts/video-phase0/desktop-render.mjs`).
- Produces:
  - Standalone verification command `node scripts/video-phase0/verify-branded-chrome-playback.mjs` that runs a strict-CSP local HTTP test page (`127.0.0.1:0`) inside **branded Google Chrome** and prints a **split Compatibility Matrix** (strictly noting that an HTTP origin page validates codec/muxer/playback behavior ONLY and **does NOT claim MV3 `--load-extension` compatibility**):

| Matrix Row | Scope / Gate | Execution Target | Allowed Statuses |
| :--- | :---: | :--- | :--- |
| 1. Branded Chrome (current host OS) H.264 AVCC framing (incl. 256–511 B P-frames) | **Phase 1A Gate** | Automated via CDP | `PASS` / `FAIL` / `SKIPPED (NOT PASS)` |
| 2. Branded Chrome (current host OS) `AudioDecoder` `mp4a.40.2` `decoder-measured` AAC priming (NOT fallback) | **Phase 1A Gate** | Automated via CDP | `PASS` / `FAIL` / `SKIPPED (NOT PASS)` |
| 3. Branded Chrome (current host OS) `<video>` playback + `verifyOutputVideo()` (`maxAvSyncFrames <= 1`) + `ffprobe`/`afinfo` `edts`/`elst` check | **Phase 1A Gate** | Automated via CDP + ffprobe | `PASS` / `FAIL` / `SKIPPED (NOT PASS)` |
| 4. macOS QuickTime Player / Safari playback sync verification | **Phase 3 Carry-Over** | Separate macOS player check | `PENDING` (unless explicitly run & verified) |
| 5. Windows Branded Chrome WebCodecs + `decoder-measured` AAC priming + `<video>` | **Phase 3 Carry-Over** | Windows host / CI | `PENDING` (unless run on `win32`) |
| 6. Linux Branded Chrome / Chromium WebCodecs + `<video>` | **Phase 3 Carry-Over** | Linux host / CI | `PENDING` (unless run on `linux`) |

  - **Honesty rule**: Rows 4–6 MUST appear as `PENDING` when not run on the corresponding OS/player and MUST NEVER be rolled into a blanket `"all platforms PASS"` verdict!

- [ ] **Step 1: Implement `scripts/video-phase0/verify-branded-chrome-playback.mjs`**

Stage bundled runner into `os.tmpdir()` (zero repo pollution), serve on `127.0.0.1:0` with exact CSP header `"script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"`, run Rows 1–3 against branded Google Chrome on the current host, inspect `edts`/`elst` via `ffprobe` (and `afinfo` on macOS), output the full 6-row compatibility matrix JSON, and clean up Chrome + temp dirs in `finally`.

- [ ] **Step 2: Run live verification against local branded Google Chrome**

Run: `node scripts/video-phase0/verify-branded-chrome-playback.mjs`
Expected: Rows 1–3 print exact real status (`avcFraming: 'avcc'`, `primingSource: 'decoder-measured'`, `<video>` decode + `maxAvSyncFrames <= 1`); Rows 4–6 explicitly print `PENDING` (not merged into PASS).

- [ ] **Step 3: Run full fast unit test suite & isolated baseline regression check**

Run: `node --test test/video-*.test.js test/content-rules.test.js test/backup-cross-host.test.js test/chrome-backup.test.js test/cloud-sync.test.js test/cloud-secrets.test.js test/preflight.test.js test/prep-preflight.test.js`
And run `npm test` inside the Phase 1A worktree (initialized with `npm ci`, NOT symlinked `node_modules`), explicitly separating any pre-existing `test/obsidian-stage-release.test.js` mismatch from Phase 1A test results.

- [ ] **Step 4: Commit**

```bash
git add scripts/video-phase0/verify-branded-chrome-playback.mjs
git commit -m "test(video): add branded Chrome AVCC/AAC-priming/elst compatibility matrix verifier"
```
