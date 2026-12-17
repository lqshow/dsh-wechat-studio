# 贴图「直接生成」秒进画布 · 两阶段生成中画面 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 点「直接生成」立即返回并进入画布上的两幕生成中画面（策划 → 绘制），策划与出图由服务端一个后台流程包办。

**Architecture:** 新增服务端 `startGenerateJob`（`src/newspic-generate.js`）：取租约、写 `phase:'planning'` 任务、立即返回，后台跑 `planWorkOutline` 后把同一租约交给 `executeRenderPages` 出图。前端新增纯函数视图模型 `generatingView`（`client/newspic-generating-model.js`）和组件 `NewspicGenerating`（`client/newspic-generating.jsx`），替换首页现在的单独进度页；作品详情轮询（已有，1.5s）驱动画面。

**Tech Stack:** Node ESM（`src/`）、React（`client/*.jsx`）、node:test（`npm test` = `node scripts/test.mjs`，单文件 `node --test test/x.test.js`）、esbuild 构建 `npm run build` → `dist/client.js`（入库）。

**Spec:** `docs/superpowers/specs/2026-12-16-newspic-generating-canvas-design.md`（设计稿 `docs/superpowers/specs/2026-12-16-newspic-generating-canvas-mockup.html`，浏览器直接打开；视觉以它为准）

## Global Constraints

- 只改生成中画面；生成完的编辑画布（WorkCanvasView、页面条、检查器）、「先看大纲」流程、零 Key 协作、一稿多发派生贴图都不动。
- 文案只说真话，不编假步骤、假百分比。全部可见文案逐字取自 spec「文案」节：「第一幕 · 策划」「第二幕 · 绘制」「正在通读素材，安排每一页」「可以离开这个页面，回来会接着显示进度」「策划没有完成」「输入都还在，不会丢。」「重新策划」「先看大纲再生成」「回去改输入」「这一页没画成」「补画 N 页」「去画布」「已取消 · 画好 N 页」「继续画剩下 N 页」「N 页已完成 · 用时 m:ss」「已取消，输入已放回」「未命名 · 策划中」「策划中」；另有「策划被中断（应用重启了）」「这件作品在别处被改动了，请重新生成」「这件作品已策划过，请从大纲或画布继续」「这件作品正在生成」。
- 任务页状态只有 `pending` / `ready` / `failed`；展示层：按页序前 2 个 pending → drawing（标签「显影中…」），其余 pending → queued（标签「排队」）。
- 第一幕空页数：`input.pageCount` 为 1–20 整数取该数，否则 4。
- 已用时 = `(job.finishedAt ?? now) - (job.planStartedAt ?? job.startedAt)`，格式 `m:ss`。
- 完成时原地播「完成」约 1.6s 再交给 WorkCanvasView（交接 200ms 淡入淡出）；只在当场看着完成时播。
- 视觉：暖纸色画布（底 #f4f1ea、纸 #fbf9f4、墨 #3b3226、次 #8f8470、淡 #b3a892、线 #e4dccb），宋体用 `var(--dh-serif)`；深色模式底 #1b1915 / 纸 #24211c / 墨 #efe6d6 / 次 #a89d88 / 线 #3a342b；`prefers-reduced-motion` 去掉呼吸、模糊显影、墨点脉动，改 200ms 淡入。CSS 放 `client/styles.css` 新的 `ws-ng-*` 段。
- 布局：单行最多 8 页，超过换网格每行最多 7 页、可纵向滚动；纸张宽度按画布宽度自适应，最小 96px、最大 200px，3:4；引用卡宽 `min(440px, 100% - 48px)`。
- 胶囊进度文字 `aria-live="polite"`；每页 slot `aria-label` 形如「第 3 页 · 清单 · 已完成」。
- 新增 Hook 必须声明在 `NewspicHomeView` 第一个 `if (activeWorkId && activeWork` 提前 return 之前（`test/newspic-home-hooks.test.js` 会查）。
- 提交信息结尾：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. 策划中离开首页、从作品库再打开（列表摘要只有 `status:'generating'`、`jobStatus:'running'`、`jobPhase:'planning'`，没有大纲）→ 应进生成中画面第一幕，不能进输入框或画布。（Task 3 测试）
2. 连点两次「直接生成」→ 只有一个任务、只调一次策划模型。（Task 2 测试）
3. 策划刚写完大纲、出图还没开始的瞬间点取消 → 不出图，作品停在待确认大纲。（Task 1、Task 2 测试）
4. 策划中应用重启 → 作品仍是草稿（输入还在），不能变成「有缺页」。（Task 1 测试）
5. 从别的设备同步来、本机没有任务记录的 error 作品 → 生成中画面显示「有页没画成」状态，不报错。（Task 3 测试）

---

### Task 1: 服务端积木：策划可中止、出图接收既有租约与阶段字段

**Files:**
- Modify: `src/newspic-plan.js`（`planWorkOutline`）
- Modify: `src/newspic-jobs.js`（`executeRenderPages`、`startRenderJob`、`failRenderJob`、`reconcileInterruptedWorkJobs`）
- Modify: `src/newspic-store.js`（`overlayJobSummary`）
- Test: `test/newspic-jobs.test.js`、`test/newspic-generate.test.js`（新建，本任务先放 planWorkOutline 中止用例）

**Interfaces:**
- Produces:
  - `planWorkOutline({ ...现有参数, shouldAbort = null })`：`shouldAbort` 为 `async () => boolean`，在调用 `callPlanner` 之前和 `newspicStore.save` 之前各 await 一次；为真时抛 `Object.assign(new Error('策划已取消'), { status: 409, code: 'NEWSPIC_PLAN_ABORTED' })`，不写盘。
  - `startRenderJob({ ...现有参数, lease = null, planStartedAt = null })`：传入 `lease` 时不再自己取租约，`jobId = lease.lease.jobId`，并照现有规则负责释放（非 background 在 finally 释放）；写任务记录前用 `updateJob` 原子检查：已有同 id 记录且 `cancelled` 为真 → 不改写、不出图，返回 `{ jobId, runId: null, status: 'cancelled', failedPageIds: [] }`。所有出图任务记录新增 `phase: 'rendering'`；`planStartedAt` 非空时写入记录。
  - 任务记录 `phase === 'planning'` 时，`failRenderJob` 与 `reconcileInterruptedWorkJobs` 只把任务标 interrupted（保留 phase），**不调** `settleWorkStatus`。
  - 列表摘要新增 `jobPhase: job?.phase ?? null`。

- [ ] **Step 1: 写失败测试**（`test/newspic-generate.test.js` 与 `test/newspic-jobs.test.js`）
  - `planWorkOutline shouldAbort 为真时不写大纲`：建 draft 作品，`shouldAbort: async () => true`，断言 reject 且 `err.code === 'NEWSPIC_PLAN_ABORTED'`，`(await store.get(id)).outline` 为空、`status === 'draft'`、callPlanner 调用 0 次。再测「callPlanner 之后才变真」：callPlanner 里把标志置真，断言同样不写盘、callPlanner 调用 1 次。
  - `出图接收既有租约且记 phase 与 planStartedAt`：`acquireJobLeaseSync(root, workId, NEWSPIC_JOB_SCOPE, {...})` 取租约，`startRenderJob({ ..., lease, planStartedAt: '2026-12-16T00:00:00.000Z' })`（wait 模式），断言最终任务 `id === lease.lease.jobId`、`phase === 'rendering'`、`planStartedAt === '2026-12-16T00:00:00.000Z'`、`status === 'completed'`；结束后 `readActiveJobLeaseSync(root, workId, NEWSPIC_JOB_SCOPE)` 为 null。
  - `交接时任务已取消则不出图`：取租约后先 `updateJob` 写 `{ id: lease.lease.jobId, phase: 'planning', status: 'cancelled', cancelled: true }`，再 `startRenderJob({ lease })`，断言返回 `status === 'cancelled'`、renderPage 调用 0 次、任务记录仍是 cancelled、租约已释放。
  - `策划阶段中断不把作品改成 error`：draft 作品，写 `{ id: 'j1', phase: 'planning', status: 'running' }` 任务（无租约），跑 `reconcileInterruptedWorkJobs`，断言任务 `status === 'interrupted'`、`phase === 'planning'`，作品 raw `status === 'draft'`。
  - `列表摘要带 jobPhase`：上一用例之前（任务 running 时）`store.list` 摘要里该作品 `jobPhase === 'planning'`、`status === 'generating'`。（`store.list()` 返回的摘要项。）
  - 现有出图用例补一条断言：普通 `startRenderJob` 产生的任务 `phase === 'rendering'`。

- [ ] **Step 2: 跑测试确认失败**
  Run: `node --test test/newspic-generate.test.js test/newspic-jobs.test.js`
  Expected: 新用例 FAIL（shouldAbort 未生效 / phase 为 undefined 等）。

- [ ] **Step 3: 实现** Interfaces 里四处改动。`executeRenderPages` 现在用 `updateJob(() => ({...}))` 整体覆盖，改为 `updateJob(prev => prev?.id === jobId && prev.cancelled ? null : ({...}))`，返回 null 时按「已取消」收尾。

- [ ] **Step 4: 跑测试确认通过**
  Run: `node --test test/newspic-generate.test.js test/newspic-jobs.test.js && npm test`
  Expected: 全部 PASS（基线 1853 pass / 0 fail / 1 skip）。

- [ ] **Step 5: Commit**
  `git commit -m "feat(newspic): abortable planning and lease handoff for render jobs"`（只 add 本任务文件）

---

### Task 2: `startGenerateJob` 与 `newspic/generate` 路由

**Files:**
- Create: `src/newspic-generate.js`
- Modify: `src/newspic-routes.js`（新 case `'newspic/generate'`）
- Test: `test/newspic-generate.test.js`

**Interfaces:**
- Consumes: Task 1 的 `planWorkOutline({ shouldAbort })`、`startRenderJob({ lease, planStartedAt })`、`prepareOutlineChannels`（`src/newspic-plan.js`）、`acquireJobLeaseSync`/`NEWSPIC_JOB_SCOPE`（`newspic-jobs.js` 里现有的导入来源）。
- Produces:
  ```js
  export async function startGenerateJob({
    root, newspicStore, workId, expectedRev, requestId = null,
    callPlanner, renderPage, freezeChoices = null, hydrateInput = null, sourceText = '',
    concurrency = 2, host = 'dsh', ownerId = null,
    now = () => new Date().toISOString(),
  }) // → Promise<{ jobId: string, work: object /* overlayJob 后 */, settled: Promise<void> }>
  ```
  路由返回 `{ jobId, work }`（不带 settled），参数映射同现有 `newspic/plan` + `newspic/render`（`callPlanner: deps.planNewspicOutline`、`renderPage: deps.renderNewspicPage`、`freezeChoices`、`hydrateInput` 照抄 plan case）。

行为（顺序即实现顺序）：
1. 读作品；若已有本机任务 `status === 'running'`：`requestId` 相同 → 返回 `{ jobId: job.id, work, settled: Promise.resolve() }`；否则 409「这件作品正在生成」。
2. 作品（`newspicStore.get` 已叠加任务状态）`status !== 'draft'`、或有大纲页、或有 `activeRunId`/`runSummaries` → 409「这件作品已策划过，请从大纲或画布继续」。
3. `prepareOutlineChannels({ work, hydrateInput, sourceText })`（无输入照旧 400）；有 `freezeChoices` 则 await 一次（报错直接抛给请求）。
4. 取租约（label `'策划并生成贴图'`）；写任务 `{ id: lease.lease.jobId, workId, phase: 'planning', status: 'running', cancelled: false, runId: null, targetPageIds: null, pages: {}, completedPages: 0, totalPages: <pageCount 为 1–20 整数则该数，否则 0>, requestId, startedAt: now() }`。
5. 启动后台 `settled`（不 await）：
   - `planWorkOutline({ ..., mode: 'direct', expectedRev, requestId, shouldAbort: async () => (await newspicStore.readJob(workId))?.cancelled === true })`。
   - 抛 `NEWSPIC_PLAN_ABORTED` → 任务（id 相同时）改 `{ status: 'cancelled', finishedAt }`。
   - 抛其他错 → 任务（id 相同且仍 running）改 `{ status: 'failed', error, finishedAt }`（phase 保持 planning）；`err.code === 'NEWSPIC_REV_CONFLICT'` 时 error 用「这件作品在别处被改动了，请重新生成」，否则 `err.message`。
   - 成功 → `await startRenderJob({ root, newspicStore, workId, renderPage, concurrency, host, ownerId, lease, planStartedAt: <步骤 4 的 startedAt>, background: false })`；出图里的异常照 `failRenderJob` 规则处理（Task 1 已让 rendering 阶段落 error）。
   - 交给 `startRenderJob` 之前出错的路径，在 finally 里 `lease.release()`（release 幂等）。
6. 返回 `{ jobId, work: await newspicStore.get(workId), settled }`（`get` 已叠加任务，状态呈现为 generating）。

- [ ] **Step 1: 写失败测试**（`test/newspic-generate.test.js`，planner/renderer 用可控 Promise 的假函数）
  - `立即返回策划中任务`：planner 挂起，`startGenerateJob` 返回后断言 `work.status === 'generating'`、`work.jobs.active.phase === 'planning'`、`status === 'running'`；放行 planner、`await settled`，断言任务 `phase === 'rendering'`、`status === 'completed'`、`planStartedAt === 策划任务 startedAt`、作品 `status === 'editing'`、有 activeRunId，租约已释放。
  - `同 requestId 幂等、不同 requestId 409`：planner 挂起时同 requestId 再调 → 返回同一 jobId、planner 调用仍为 1；不同 requestId → reject 且 `err.status === 409`、`err.message === '这件作品正在生成'`。
  - `非草稿 409`：已有大纲的作品 → reject，`err.message === '这件作品已策划过，请从大纲或画布继续'`。
  - `策划中取消`：planner 挂起时 `cancelRenderJob`，放行 planner，`await settled`：大纲为空、作品 raw `status === 'draft'`、任务 `status === 'cancelled'`、renderPage 调用 0。
  - `大纲已写、出图前取消`：planner 正常返回；用一个包住 `newspicStore.save` 的探针在大纲写盘后立即 `cancelRenderJob`（或给 `startRenderJob` 交接前插桩），`await settled`：作品有大纲、`status === 'awaiting-review'`、renderPage 调用 0、任务 cancelled。
  - `策划失败`：planner 抛 `new Error('策划模型未返回有效大纲')` → 任务 `status === 'failed'`、`phase === 'planning'`、`error === '策划模型未返回有效大纲'`；作品 draft，`input` 与调用前深相等；租约已释放。
  - `修订冲突文案`：调用时传旧 `expectedRev`（作品已被 patch 推进过 rev）→ 任务 error 为「这件作品在别处被改动了，请重新生成」。
  - `取消后的出图任务能补完剩余页`：出图中途取消（renderer 第 2 页挂起时 cancel），`await settled` 后 `retryFailedPages` → 最终所有页 ready。
  - 路由：`routeNewspic` 走 `'newspic/generate'` 返回体只有 `jobId` 与 `work`（参照现有路由测试的调用方式；若无现成路由测试，改为断言 `newspic-routes.js` 源码含该 case 并在上面用例覆盖逻辑即可）。

- [ ] **Step 2: 跑测试确认失败**
  Run: `node --test test/newspic-generate.test.js`
  Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `src/newspic-generate.js` 与路由 case**

- [ ] **Step 4: 跑测试确认通过**
  Run: `node --test test/newspic-generate.test.js && npm test`
  Expected: 全部 PASS。

- [ ] **Step 5: Commit** `feat(newspic): generate endpoint plans and renders in one background job`

---

### Task 3: 前端视图模型 `generatingView`

**Files:**
- Create: `client/newspic-generating-model.js`
- Test: `test/newspic-generating-model.test.js`、`test/newspic-home.test.js`（补 `workResumeTarget`/`hasRunningWorkJobs` 用例）

**Interfaces:**
- Consumes: `isImagePage`（`src/newspic-model.js`）；作品详情形状 `work.jobs.active`（含 `phase`、`pages`、`runId`、`startedAt`、`planStartedAt`、`finishedAt`、`error`）、`runs[].payload.cards`、`runs[].outlineSnapshot`。
- Produces:
  ```js
  export const KIND_LABELS // { cover:'封面', list:'清单', steps:'步骤', compare:'对比', quote:'引言', data:'数据', end:'收尾' }，其余 '正文'
  export function formatElapsed(sec) // → 'm:ss'
  export function plannerSummary(input = {}, templateName = '') // → { quote: string, chips: string[] }
  export function generatingView({ work, runs = [], nowMs = Date.now(), local = null, templateName = '' })
  // local: null | 'done' | 'cancelled'
  // → { stage: 'plan'|'draw'|'done'|'fail'|'planfail'|'cancelled',
  //     slots: [{ key, no, kindLabel, heading, state: 'blank'|'queued'|'drawing'|'done'|'failed', pageId, card, error }],
  //     doneCount, total, failedCount, elapsedSec, error, planner: { quote, chips } }
  ```
  - stage：`local` 优先；任务 `phase === 'planning'`：running → plan，failed/interrupted/cancelled → planfail；其他运行中 → draw；completed → done；cancelled → cancelled；partial/interrupted 或无任务且 `work.status === 'error'` → fail。
  - `error`（planfail）：任务 interrupted → 「策划被中断（应用重启了）」，否则 `job.error`。
  - slots：plan/planfail 按 Global Constraints 的空页数生成 `state: 'blank'`；其余取 run（`job.runId` 对应，否则 `work.activeRunId` 对应）的 `outlineSnapshot.pages`，没有则 `work.outline.pages`；`card` = 该 run `payload.cards` 中同 id 且有 html 的卡；状态规则见 Global Constraints，图片页恒 done，stage 为 done 时全部 done，无任务时有 card → done、否则 failed；`error` 取 `job.pages[id].error`。
  - `plannerSummary`：quote = `input.prompt` 去掉所有 `@` 字符、trim，超过 80 字截前 80 加「…」；为空时「根据 N 份素材策划」（N = `refs.length`）；chips = [templateName || '自动风格', 整数页数 ? 'N 页' : '页数 AI 决定', ...(input.useBrand !== false && input.brandId ? ['末页署名'] : []), ...(refs.length ? ['N 份素材'] : [])]。

- [ ] **Step 1: 写失败测试**
  - `formatElapsed(0) === '0:00'`、`formatElapsed(84) === '1:24'`、`formatElapsed(600) === '10:00'`。
  - `plannerSummary({ prompt: '用 @番茄工作法 讲三点', pageCount: 'auto', refs: [{}, {}], brandId: 'b1' }, '暖调杂志')` → `{ quote: '用 番茄工作法 讲三点', chips: ['暖调杂志', '页数 AI 决定', '末页署名', '2 份素材'] }`；81 字 prompt → quote 长度 81 且以「…」结尾；空 prompt + 3 refs → quote `'根据 3 份素材策划'`；`pageCount: 6`、无品牌、无模板 → chips `['自动风格', '6 页']`。
  - 策划中：`work = { input: { pageCount: 'auto' }, jobs: { active: { phase: 'planning', status: 'running', startedAt: T0 } } }`，`nowMs = T0 + 17000` → `stage === 'plan'`、slots 4 个且全 `blank`、`elapsedSec === 17`；`pageCount: 6` → 6 个。
  - 出图中：6 页大纲，任务 `phase: 'rendering'`，pages p1–p3 ready、p4–p6 pending，run 含 p1–p3 卡 → `stage === 'draw'`、states `['done','done','done','drawing','drawing','queued']`、`doneCount === 3`、`total === 6`、`kindLabel` 按 KIND_LABELS；`planStartedAt` 比 `startedAt` 早 30s 时 `elapsedSec` 按 planStartedAt 算。
  - 图片页：大纲里 p2 为图片页（`imagePage: { hash, url }`）、任务 pending → p2 state `done`。
  - 失败：任务 `status: 'partial'`、p4 `failed`（error '模型超时'）→ `stage === 'fail'`、`failedCount === 1`、p4 `error === '模型超时'`。
  - 无任务的 error 作品（Review Focus 5）：`work.status === 'error'`、无 `jobs.active`、run 缺 p3 卡 → `stage === 'fail'`、p3 `failed`，不抛错。
  - 策划失败/中断：`phase: 'planning', status: 'failed', error: 'X'` → `stage === 'planfail'`、`error === 'X'`；`status: 'interrupted'` → error `'策划被中断（应用重启了）'`。
  - `local: 'done'` → stage done 且全部 slot done；`local: 'cancelled'` → stage cancelled；完成后 `elapsedSec` 用 `finishedAt` 定格（nowMs 再晚也不变）。
  - `test/newspic-home.test.js`（Review Focus 1）：`workResumeTarget({ status: 'generating', jobStatus: 'running', jobPhase: 'planning', runCount: 0 })` → `'progress'`；`hasRunningWorkJobs([{ status: 'generating', jobStatus: 'running', jobPhase: 'planning' }]) === true`。

- [ ] **Step 2: 跑测试确认失败** Run: `node --test test/newspic-generating-model.test.js test/newspic-home.test.js` Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `client/newspic-generating-model.js`**（`workResumeTarget` 预计无需改；若新用例失败则最小修改它）

- [ ] **Step 4: 跑测试确认通过** Run 同上 + `npm test`，Expected: PASS。

- [ ] **Step 5: Commit** `feat(newspic): view model for the generating canvas`

---

### Task 4: `NewspicGenerating` 组件与样式

**Files:**
- Create: `client/newspic-generating.jsx`
- Modify: `client/newspic-gallery.jsx`（`export` `NewspicMiniArtboard`，不改其行为）
- Modify: `client/styles.css`（新增 `ws-ng-*` 段，含深色与 reduced-motion）
- Test: `test/newspic-generating.test.js`（esbuild 打包 + `renderToStaticMarkup`，照 `test/newspic-page-strip.test.js` 的 `loadStrip` 写法）

**Interfaces:**
- Consumes: Task 3 的 `generatingView`、`formatElapsed`、`KIND_LABELS`；`NewspicMiniArtboard({ payload, cardIndex, scale })`。
- Produces:
  ```jsx
  export function NewspicGenerating({
    work, runs, templateName = '',
    local = null,            // null | 'done' | 'cancelled'，由首页持有
    onBack, onCancel, onRetry, onOpenCanvas, onReplan, onOutlineFirst, onEditInput,
  })
  ```
  组件内只持有：每秒走一次的 `nowMs` 时钟（stage 为 plan/draw 时运行）、画布宽度测量（ResizeObserver）用于缩放。按钮与 stage 对应：
  - plan：胶囊「● 策划 ——— 出图 · m:ss ·〔取消〕」→ onCancel；胶囊上方「可以离开这个页面，回来会接着显示进度」；中央引用卡（标题「正在通读素材，安排每一页」、「」包裹的 quote、chips 用「·」分隔）。
  - draw：胶囊「✓ 策划 ——[进度]—— 出图 n/N · m:ss ·〔取消〕」→ onCancel。
  - fail：胶囊「出图 n/N · K 页没画成 · m:ss ·〔补画 K 页〕〔去画布〕」→ onRetry / onOpenCanvas；失败页斜纹纸 +「这一页没画成」+ 一行 error（省略号）。
  - planfail：引用卡标题「策划没有完成」，正文 `error` +「输入都还在，不会丢。」，按钮〔重新策划〕（主）→ onReplan、〔先看大纲再生成〕→ onOutlineFirst、〔回去改输入〕→ onEditInput；胶囊「策划失败 · m:ss」无按钮。
  - cancelled：胶囊「已取消 · 画好 n 页 ·〔继续画剩下 N-n 页〕〔去画布〕」→ onRetry / onOpenCanvas。
  - done：顶部轻提示「N 页已完成 · 用时 m:ss」，幕标题与胶囊淡出，纸色褪为日常画布底色。
  - 顶栏：「← 贴图作品库」→ onBack；标题 `work.title`，stage 为 plan/planfail 且无标题时「未命名 · 策划中」（灰）。
  - 幕标题：「第一幕 · 策划」「第二幕 · 绘制」，策划完成后第一幕后标 ✓，第二幕后「n / N」。
  - done 状态的卡用 `NewspicMiniArtboard` 渲染（payload = 该 run 的 payload，cardIndex = 该卡在 payload.cards 的下标，scale = 纸宽 / 1080）。
  - 动效、颜色、尺寸、深色、reduced-motion、无障碍、布局：照 Global Constraints 与设计稿。

- [ ] **Step 1: 写失败测试**（`test/newspic-generating.test.js`）
  - plan：渲染 `{ work: 策划中作品(prompt '用番茄工作法讲三点', pageCount 'auto'), runs: [] }`，断言 HTML 含「第一幕 · 策划」「第二幕 · 绘制」「正在通读素材，安排每一页」「「用番茄工作法讲三点」」「可以离开这个页面，回来会接着显示进度」「未命名 · 策划中」，且 `ws-ng-sheet` 出现 4 次（类名为本任务自定，测试与实现保持一致）。
  - draw：6 页出图中（3 页 ready）→ 含「出图 3/6」「3 / 6」「排队」「显影中…」。
  - fail：p4 failed → 含「这一页没画成」「补画 1 页」「去画布」。
  - planfail：含「策划没有完成」「输入都还在，不会丢。」「重新策划」「先看大纲再生成」「回去改输入」。
  - cancelled（local='cancelled'，3/6 done）→ 含「已取消 · 画好 3 页」「继续画剩下 3 页」。
  - done（local='done'，6 页，finishedAt − startedAt = 84s）→ 含「6 页已完成 · 用时 1:24」。
  - 无障碍：含 `aria-live="polite"` 与 `aria-label="第 1 页 · 封面 · 已完成"`（done 用例）。

- [ ] **Step 2: 跑测试确认失败** Run: `node --test test/newspic-generating.test.js` Expected: FAIL。

- [ ] **Step 3: 实现组件与 CSS**，对照设计稿打开浏览器比对（`docs/superpowers/specs/2026-12-16-newspic-generating-canvas-mockup.html`）。

- [ ] **Step 4: 跑测试确认通过** Run: `node --test test/newspic-generating.test.js && npm test` Expected: PASS。

- [ ] **Step 5: Commit** `feat(newspic): two-act generating canvas component`

---

### Task 5: 接线：首页、状态动作、作品库、开发环境，删旧进度页

**Files:**
- Modify: `client/state.js`（新增 `generateNewspicWorkAction`）
- Modify: `client/newspic-home.jsx`（直接生成路径、生成中画面路由、取消/失败动作、删除旧进度页 JSX）
- Modify: `client/newspic-gallery.jsx`（策划中徽标与提示）
- Modify: `client/styles.css`（删除 `ws-newspic-progress*` 样式，若无他处使用）
- Modify: `scripts/dev.mjs`（`DEV_PLAN_DELAY`、`DEV_PLAN_FAIL`）
- Modify: `dist/client.js`（`npm run build` 产物）
- Test: `test/newspic-home.test.js` 或新 `test/newspic-generate-wiring.test.js`（源码级断言，照 `test/newspic-home-hooks.test.js` 的读源码写法）

**Interfaces:**
- Consumes: Task 2 路由 `POST newspic/generate` `{ workId, expectedRev, requestId }` → `{ jobId, work }`；Task 4 `NewspicGenerating` props。
- Produces:
  - `generateNewspicWorkAction({ workId, expectedRev, requestId })`：`isZeroKeyAntigravity()` 时返回 `dispatchNewspicCollab('newspic_plan', '策划并生成贴图', { workId, mode: 'direct' })`（即 `{ collab: true }`）；否则 POST 后 `void loadNewspicWorks({ includeArchived: true })`，返回响应。

首页改动：
1. `handleStartGenerate('direct')`：`flushSave` → `generateNewspicWorkAction({ workId, expectedRev: draftRevRef.current, requestId: \`${workId}:${rev}:direct\` })` → `resetDraft()` → collab 时照旧 `openNewspicWork`；否则 `setState({ activeWorkId: workId, activeWork: res.work, activeWorkRuns: [], activeWorkPushJob: null })` 并 `setHoldId(workId)`。`'review'` 路径不变。按钮文案恒为「直接生成」（提交期间仍 disabled）。
2. 新增 Hook（放在提前 return 之前）：`holdId`（生成中画面保持挂载的作品 id）、`local`（null/'done'/'cancelled'）、`canvasOverrideId`（本次会话允许以 error 状态进画布的作品 id）。
3. 路由：`activeWork` 存在且 `(activeTarget === 'progress' || (activeWork.status === 'error' && canvasOverrideId !== activeWorkId) || holdId === activeWorkId)` → 渲染 `NewspicGenerating`；`canvasOverrideId === activeWorkId` 时渲染现有 `WorkCanvasView`。删除旧 `ws-newspic-progress` 分支。另加一个 effect：只要 `activeTarget === 'progress'` 就 `setHoldId(activeWorkId)`——从作品库打开生成中作品、大纲页确认后开始出图，都会在看着完成时播完成动画。
4. 完成：观察到 `holdId === activeWorkId` 且任务从 running 变为 completed → `setLocal('done')`，1600ms 后 `setHoldId(null)`、`setLocal(null)`（交给 WorkCanvasView，外层 200ms 淡入）。
5. 回调：
   - onBack：同现在（清 activeWork、刷新列表），并清 holdId/local。
   - onCancel：`cancelNewspicWorkAction` → 若当前是策划阶段：返回的作品有大纲 → `setHoldId(null)`（随之进大纲页）；否则把输入放回首页输入框（抽出 `handleOpenWork` 里 composer 分支为 `loadDraftIntoComposer(work)` 复用）、`setHoldId(null)`、toast「已取消，输入已放回」。出图阶段 → `setLocal('cancelled')`。
   - onRetry：`retryWork({ workId })`，`setLocal(null)`。
   - onOpenCanvas：`setCanvasOverrideId(id)`、`setHoldId(null)`、`setLocal(null)`；若作品不是 error（取消后）则直接 `setHoldId(null)` 即可进画布。
   - onReplan：`openNewspicWork` 取最新 rev → `generateNewspicWorkAction({ ..., requestId: \`${id}:${rev}:direct:${Date.now()}\` })` → 更新 activeWork。
   - onOutlineFirst：`planNewspicWorkAction({ workId, expectedRev: rev, mode: 'review', requestId: \`${id}:${rev}:review\` })` → `openNewspicWork`、`setHoldId(null)`。
   - onEditInput：`loadDraftIntoComposer(work)`、`setHoldId(null)`。
   - templateName：从已加载的 `personalTemplates` 按 `input.templateId` 取名；取不到传空串（组件显示「自动风格」）。
6. 作品库卡片：`status === 'generating' && jobPhase === 'planning'` → 徽标「策划中」、提示「正在策划整套页面…」。
7. 排查「生成中但没有大纲」：`newspic-gallery.jsx` 卡片预览、`NewspicProofPlaceholder`、`workResumeTarget`、列表筛选，确保 `outline` 为空、`runCount` 为 0 时不报错、不进画布（有问题就做最小修正并加测试）。
8. `scripts/dev.mjs`：`task === 'newspic-plan'` 时先等 `Number(process.env.DEV_PLAN_DELAY || 0)` ms；`DEV_PLAN_FAIL=1` 时该任务返回非 JSON 文本（触发「策划模型未返回有效大纲」）。

- [ ] **Step 1: 写失败测试**（源码级 + 现有 hooks 测试）
  - `newspic-home.jsx` 不再含 `ws-newspic-progress` 与 `正在启动…`；含 `generateNewspicWorkAction(` 与 `<NewspicGenerating`。
  - `client/state.js` 导出 `generateNewspicWorkAction` 且请求路径 `'newspic/generate'`。
  - `newspic-gallery.jsx` 含「策划中」。
  - `test/newspic-home-hooks.test.js` 保持通过（新 Hook 在提前 return 之前）。

- [ ] **Step 2: 跑测试确认失败** Run: `node --test test/newspic-home*.test.js test/newspic-generate-wiring.test.js` Expected: FAIL。

- [ ] **Step 3: 实现上述 1–8**

- [ ] **Step 4: 构建与全量测试**
  Run: `npm run build && npm test`
  Expected: 构建成功；全部 PASS。

- [ ] **Step 5: 浏览器人工验证**（dev：`DEV_PLAN_DELAY=8000 PORT=4196 npm run dev`）
  依次确认并截图：点「直接生成」1 秒内出现第一幕（引用卡、4 张空页、胶囊计时在走）；策划中刷新 → 回到第一幕、计时连续；策划完成 → 第二幕逐页显影、胶囊「出图 n/N」；完成 → 原地褪色、「N 页已完成」、约 1.6s 后进入可编辑画布；策划中取消 → 回首页、输入放回、toast；出图中取消 → 「已取消 · 画好 n 页」、「继续画剩下」可补完；`DEV_PLAN_FAIL=1` → 策划失败卡三个按钮各走一遍；深色模式；窄窗（≤ 900px）；20 页（pageCount 20）换行网格。

- [ ] **Step 6: Commit** `feat(newspic): instant direct generate into the two-act canvas` 与 `chore: rebuild client bundle`（dist 单独一笔）
