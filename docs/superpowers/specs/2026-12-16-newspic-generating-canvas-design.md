# 贴图「直接生成」秒进画布 · 两阶段生成中画面 设计

日期：2026-12-16 · 分支 `feat/new-work` · 状态：已确认（设计稿见文末）

## 为什么做

贴图首页点「直接生成」后，页面停在首页，按钮显示「正在启动…」，要等 AI 把整份大纲一次写完（十几秒到一分钟）才往下走；之后进的也不是画布，而是一个只有标题、一行「已完成 x/y 页」、一根进度条的单独进度页。用户觉得慢、像卡住了。

一稿多发的小红书已经是两阶段：一点就进画布，第 1 阶段画布上是骨架卡加「阶段 1/2 策划版式蓝图」，第 2 阶段逐页出图。贴图要同样的体验，并且生成中这一屏要做到极致：点完立刻有反馈，等待本身好看、诚实、不焦虑。

另有一个现存缺陷：策划期间刷新或关掉页面，大纲照样写完，但出图请求是前端在策划返回后才发的，于是不会开始；作品停在「确认大纲」页。

## 目标

1. 点「直接生成」后 0.1 秒级进入画布（只等草稿保存和一次立即返回的请求）。
2. 生成中画面在画布上分两幕：第一幕「策划」、第二幕「绘制」，同一屏连续过渡，完成后原地回到日常画布。
3. 策划 + 出图由服务端一个后台流程包办：刷新、关页面、换设备打开，都回到同一画面同一进度；「取消」在策划阶段也有效。
4. 视觉按确认的设计稿：A「显影」为底 + B 的「引用卡」+ B 的「进度胶囊」。

## 不做（非目标）

- 生成完以后的编辑画布（WorkCanvasView、页面条、检查器等）不动。
- 「先看大纲」流程（策划完进大纲页确认）不动；只是它确认后开始出图时，生成中画面也换成新画面（见「入口」）。
- 零 Key 协作模式（Antigravity 没配模型、由对话里的模型代劳）保持现状，不走新接口。
- 一稿多发里由文章派生的贴图（derive.jsx 的 `derive/xhs` + newspic 分支）不动。
- 不做大纲流式上屏（方案 C），以后可在本结构上加。
- 不做策划自动重试。

## 反目标（做了也算失败）

- 编造进度：出现「正在分析配色…」之类 AI 并没有在做的假步骤，或假的百分比。
- 任何情况下作品卡在「生成中」出不来，或输入丢失。
- 生成完跳页、闪白、布局突变。
- 动效花哨到天天用会累；与应用其他界面断层（C「夜展」已否决，原因即此）。

## 方案选择（已定：B）

| 方案 | 做法 | 取舍 |
|---|---|---|
| A 只改前端 | 点击后先切画布，前端仍等策划返回再发出图 | 改动最小；刷新/关页面出图不开始，换设备看不到策划中 |
| **B 服务端一个流程包办（选定）** | 新接口立即返回，后台先策划再出图，任务文件记「当前阶段」 | 慢和断一起根治；多一个接口、任务多一个字段、补测试 |
| C B + 大纲流式上屏 | 策划改流式，骨架卡上逐页长出标题 | 等待感最低；改动约 B 的两倍，半截 JSON 与中途失败难处理 |

视觉方向三选一：A 显影 / B 蓝图 / C 夜展 → 用户选「A + B 的引用卡和进度胶囊」。

## 服务端

### 新接口 `POST newspic/generate`

请求：`{ workId, expectedRev, requestId }`（requestId 规则同现在 plan：`${workId}:${rev}:direct`）。

行为：

1. 校验能策划：读作品，跑 `prepareOutlineChannels`（没输入直接 400，同现在文案）、冻结模板/品牌（`freezeChoices`，已删除或冲突直接报错）。这一步要快，不调模型。
2. 取本作品的贴图任务租约（`NEWSPIC_JOB_SCOPE`）。已有运行中的任务且是同一 requestId → 直接返回那个任务（双击幂等）；其他运行中任务 → 409「这件作品正在生成」。
3. 写任务文件（`newspicStore.updateJob`）：
   ```
   { id, workId, phase: 'planning', status: 'running', cancelled: false,
     runId: null, targetPageIds: null, pages: {}, completedPages: 0,
     totalPages: <固定页数或 0>, requestId, startedAt }
   ```
4. 立即返回 `{ jobId, work }`（work 经 overlayJob，状态呈现为 generating）。
5. 后台：调 `planWorkOutline(mode:'direct')`。
   - 策划前后都查任务是否 `cancelled`；已取消 → **不保存大纲**，任务记 `cancelled`，作品保持 draft（输入原样在）。为此 `planWorkOutline` 需要能在写盘前被拦下（例如新增可选参数 `shouldAbort()`，在 `newspicStore.save` 的 mutate 前检查并抛专用错误）。
   - 策划失败 → 任务记 `{ status: 'failed', phase: 'planning', error: <模型/校验报错文案>, finishedAt }`，作品保持 draft。
   - 策划成功 → 进入出图：调 `executeRenderPages`（全量），**沿用同一个租约**（给它加可选参数接收已持有的 lease，避免释放再取之间被别的请求插入），新任务记录带 `phase: 'rendering'` 和 `planStartedAt: <策划任务的 startedAt>`（前端据此算连续的已用时）。之后的逐页、收尾、settleWorkStatus 全部沿用现有逻辑。
   - 后台未捕获异常 → 同 `failRenderJob`：任务 interrupted（带 phase），作品按现有规则落状态（策划阶段中断时作品仍是 draft）。

### 审阅后补定的规则（实现者照此做）

- **只接 draft**：generate 只接受 status 为 draft 且没有大纲、没有版本的作品，其他 → 409「这件作品已策划过，请从大纲或画布继续」。已有大纲/版本的重新生成仍走现有流程。
- **租约归属**：generate 取租约，租约的 `jobId` 就是策划任务的 `id`；交给后台后由后台流程独占，在 finally 里释放（策划失败、取消、任何抛错都覆盖）。`executeRenderPages` 新增可选参数 `lease`：传入时用它的 jobId、不再自己取，并按现有逻辑负责释放；所以出图记录与策划记录是同一个任务 id，只是 phase 从 planning 变为 rendering。
- **取消不丢**：(1) 「是否已取消」在大纲写盘的同一个锁里检查（`shouldAbort` 在 save 的 mutate 里调用），取消则不写大纲；(2) 策划→出图的交接用一次 `updateJob` 原子完成：任务已 cancelled 就不出图、保持 cancelled，否则才改写为 rendering。两次检查之间取消（大纲已落盘、出图未开始）→ 作品是 awaiting-review、不出图，前端取消后若拿到的作品有大纲就进大纲页，否则回首页并把输入放回输入框。
- **残留任务文件**：策划失败/取消后任务文件留着，不清理；打开这种 draft 作品按现有逻辑进输入框；下次 generate 直接覆盖任务记录。「继续画剩下 N 页」只在出图阶段取消时提供。
- **修订号冲突**：后台写大纲用 generate 时的 rev；冲突（别处改过这件作品）按策划失败处理，文案「这件作品在别处被改动了，请重新生成」。
- **页状态名**：任务里每页只有 `pending` / `ready` / `failed`，没有「正在画」；展示层映射为 queued/drawing（前 2 个 pending）/done/failed。
- **已用时**：大纲页确认后开始的出图没有 `planStartedAt`，从任务自己的 `startedAt` 计。
- **生成中但没有大纲**：策划中的作品对外是 generating 且 `outline` 为空。实现时要排查客户端所有读 generating 作品的地方（作品库卡片、`workResumeTarget`、画布、`summarizeWork` 的 hasOutline 等），确保大纲为空不报错、不误入画布。

### 现有接口与状态的调整

- `newspic/cancel`：对 `phase: 'planning'` 的运行中任务同样置 `cancelled: true, status: 'cancelled'`（现有实现已对任何 running 任务生效，确认即可，补测试）。
- `newspic/render` 由出图任务写的记录加 `phase: 'rendering'`（大纲页确认后开始生成也走这里）；旧任务文件没有 phase 时按 rendering 理解。
- 作品列表摘要 `overlayJobSummary` 增加 `jobPhase`，列表卡片在策划中显示「策划中」而不是「生成中 0/0」。
- 重启恢复 `reconcileInterruptedWorkJobs`：策划中的任务被标 interrupted 时保留 phase；作品若仍是 draft 不要改成 error（`settleWorkStatus('interrupted')` 现在会写 error —— 策划阶段需跳过，作品留 draft）。
- 旧的 `newspic/plan` 保留（「先看大纲」、CLI、协作仍用）。

## 前端

### 入口

| 从哪来 | 进入什么 |
|---|---|
| 首页「直接生成」（非零 Key） | `flushSave` → `generateNewspicWorkAction` → `resetDraft` → `setState({ activeWorkId, activeWork: res.work })`，立即显示生成中画面第一幕 |
| 首页「直接生成」（零 Key 协作） | 不变 |
| 大纲页确认后开始生成 | 生成中画面，直接从第二幕开始（第一幕标 ✓） |
| 从作品库打开一件正在生成的作品 | 生成中画面，对应阶段与进度 |
| 从作品库打开 status=error 的作品 | 生成中画面「有页没画成」状态（与现在一样进这里，只是换了画面） |

路由沿用 `workResumeTarget`：运行中的整套任务（`targetPageIds` 为空）→ `'progress'`，现在的单独进度页整个替换为新组件 `NewspicGenerating`（新文件 `client/newspic-generating.jsx`，纯计算放 `client/newspic-generating-model.js`）。按页重绘/补绘任务仍留在画布（现有逻辑不变）。

`state.js` 新增 `generateNewspicWorkAction({ workId, expectedRev, requestId })`，调接口后 `openNewspicWork` 并刷新列表。现有的 1.5 秒轮询（作品 generating 时刷新详情和 runs）继续驱动画面，不另起轮询。

### 视图模型（纯函数，可单测）

`generatingView({ work, runs, now, local })` → 
```
{ stage: 'plan' | 'draw' | 'done' | 'fail' | 'planfail' | 'cancelled',
  slots: [{ key, no, kindLabel, heading, state: 'blank'|'queued'|'drawing'|'done'|'failed', card, error }],
  doneCount, total, failedCount, elapsedSec, planner: { quote, chips[] } }
```
- 第一幕 slot 数：`input.pageCount` 是 1–20 的整数 → 该数；`'auto'` → 4。第二幕按大纲实际页数重排。
- 第二幕 slot 来自 `work.outline.pages`（全量任务）或该 run 的 `outlineSnapshot`；每页状态取 `job.pages[id].state`。服务端不记「正在画」：出图按页序、并发 2 取活，所以按页序前 2 个 pending 判为 drawing（标签「显影中…」），其余 pending 为 queued（标签「排队」）。这与实际执行顺序一致。
- 图片页（`isImagePage`）一开始就是 done，直接显示图。
- 成品图：从 `runs` 里找 `job.runId` 对应 run 的 `payload.cards`，按 id 取卡，用作品库现有的 `NewspicMiniArtboard`（`newspic-gallery.jsx`，需 export）渲染，缩放到 slot 宽度。
- kind 中文标签：cover 封面、list 清单、steps 步骤、compare 对比、quote 引言、data 数据、end 收尾，其他 → 正文。
- 引用卡：`quote` = `input.prompt` 去掉 @ 标记后前 80 字（超出加「…」）；没写文字只有素材 → 「根据 N 份素材策划」。chips：模板名（取不到名 → 「自动风格」）、「页数 AI 决定」或「N 页」、带品牌时「末页署名」、有素材时「N 份素材」。
- 已用时：`now - (job.planStartedAt || job.startedAt)`，前端每秒走一次；任务结束后定格在 `finishedAt`。

### 画面（以设计稿 `2026-12-16-newspic-generating-canvas-mockup.html` 为准）

整体：画布换成暖纸色底（细点阵保留），所有页面是带纸纹的纸张，柔和投影。顶部居中宋体「第一幕 · 策划 —— 第二幕 · 绘制」，当前幕深色，完成的幕后标 ✓，连线随进度填满；第二幕后跟「n / N」。顶栏：← 贴图作品库 + 作品名（策划中且还没有标题时显示「未命名 · 策划中」，灰）。

**第一幕 · 策划**
- 空纸张一排，依次错开呼吸（透明度 .6↔1，3.2s，每张延迟 .3s），整排略虚化（不抢引用卡）。
- 中央引用卡：纸质、宋体；标题行「● 正在通读素材，安排每一页」（墨点缓慢脉动）；下方大号宋体引用用户那句话（「」包裹）；细分隔线下是 chips，用「·」分隔。
- 底部进度胶囊：「● 策划 ——— 出图 · 0:17 · 取消」；胶囊上方一行小字「可以离开这个页面，回来会接着显示进度」。

**第二幕 · 绘制**
- 引用卡淡出下沉；纸张按实际页数重新排开（宽度、透明度过渡 .7s）。
- 每页先浮出「淡墨草稿」：`01 · 封面` + 宋体标题 + 一条细线。
- 正在画的页：草稿隐去，呈半透明、模糊、褪色的「显影中」状态；画完：图从模糊褪色在约 2.4s 里显影到清晰。
- 胶囊：「✓ 策划 ——[进度条]—— 出图 3/6 · 0:52 · 取消」。

**完成**
- 页面原地不动；纸色在 1.2s 里褪成日常画布底色；第一/二幕标题和胶囊淡出；顶部轻提示「6 页已完成 · 用时 1:24」。
- 约 1.6s 后交给 WorkCanvasView（交接处 200ms 淡入淡出，接受布局有轻微变化）。只在「看着它完成」时播这段；直接打开已完成作品照旧进画布。

**边界状态**
- 策划失败：引用卡标题变红「策划没有完成」，正文给服务端报错文案 + 「输入都还在，不会丢。」，按钮「重新策划」（主，再调 generate）、「先看大纲再生成」（调现有 plan mode:'outline'，进大纲页）、「回去改输入」（按现有打开 draft 的逻辑把输入放回首页输入框）。胶囊显示「策划失败 · 0:41」，不放按钮。这个状态只在当场看着失败时显示；离开后再从作品库打开，作品是 draft，照现有逻辑回到输入框（输入原样在）。
- 策划被中断（应用重启）：同策划失败，文案「策划被中断（应用重启了）」。
- 策划阶段取消：立刻回首页，输入放回输入框，toast「已取消，输入已放回」。
- 有页没画成（任务 partial / interrupted，或打开 error 作品）：该页斜纹纸 +「这一页没画成」+ 错误摘要（一行，省略号）；胶囊「出图 5/6 · 1 页没画成 · 1:28 ·〔补画 1 页〕〔去画布〕」。补画 = 现有 `retryWork`；去画布 = 本次会话内允许该作品以 error 状态进入 WorkCanvasView（客户端局部标记，不改服务端），用户可在画布删掉这页。设计稿里失败页上的「重画这一页」按钮**不做**，统一走胶囊（我的决定：单页重绘会切到画布的按页任务，破坏「原地」）。
- 出图阶段取消：已画好的页留着；胶囊「已取消 · 画好 3 页 ·〔继续画剩下 3 页〕〔去画布〕」。继续 = `retryWork`（retryFailedPages 会把未完成页补上，需测试确认 cancelled 任务也能补）；这个画面只在当场取消时保留，离开后照现有逻辑进画布。
- 20 页：单行最多 8 页，超出换成网格每行最多 7 页，可纵向滚动；缩放按画布宽度自适应，纸张最小宽 96px。
- 窄窗：同上自适应；引用卡最大宽 min(440px, 100% - 48px)。
- 深色模式：纸色换成暖炭色系（底 #1b1915 / 纸 #24211c / 墨 #efe6d6 / 次 #a89d88 / 线 #3a342b），其他规则不变。
- `prefers-reduced-motion`：去掉呼吸、模糊显影、墨点脉动，改为 200ms 透明度淡入。
- 无障碍：胶囊进度文字放 `aria-live="polite"`，每页 slot `aria-label`「第 3 页 · 清单 · 已完成」。

### 文案（只说真话）

策划阶段只有一个状态 + 已用时；出图阶段是真实页数进度。全部文案：「第一幕 · 策划」「第二幕 · 绘制」「正在通读素材，安排每一页」「可以离开这个页面，回来会接着显示进度」「策划没有完成」「输入都还在，不会丢。」「重新策划」「先看大纲再生成」「回去改输入」「这一页没画成」「补画 N 页」「去画布」「已取消 · 画好 N 页」「继续画剩下 N 页」「N 页已完成 · 用时 m:ss」「已取消，输入已放回」「未命名 · 策划中」「策划中」（列表卡片）。

## 清理

- 删掉首页现有的单独进度页分支（`ws-newspic-progress` 那段 JSX 和样式）。
- 首页「直接生成」不再显示「正在启动…」长等待（按钮在 flushSave + generate 的短暂时间里仍可禁用，文案保持「直接生成」即可）。
- 重新构建 `dist/client.js`。

## 测试

服务端（node:test，沿用 `test/newspic-jobs.test.js` 等的假 planner/renderer）：
- generate 立即返回运行中的 planning 任务，策划器还没 resolve 时作品呈现为 generating。
- 策划成功后自动出图，最终任务 completed、带 `planStartedAt`、作品 editing；全程只持有一个租约（并发第二个 generate → 409；同 requestId → 返回同一任务）。
- 策划中取消：策划器返回后不保存大纲、作品仍 draft、任务 cancelled、不出图。
- 策划失败：任务 failed + phase planning + error 文案；作品 draft、输入不变。
- 重启恢复：策划中任务 → interrupted 且作品仍 draft（不变 error）。
- 列表摘要带 `jobPhase`。
- cancelled 的出图任务可以被 retry 补完剩余页。

前端纯函数（`newspic-generating-model.js`）：
- 第一幕 slot 数（auto → 4，固定 6 → 6）；第二幕按大纲重排；图片页一开始 done。
- 各 stage 判定：planning running → plan；rendering running → draw；completed 且本地看着完成 → done；partial/interrupted/error → fail；planning failed/interrupted → planfail；本地取消 → cancelled。
- 引用卡 quote 截断与无文字兜底、chips 组合。
- 已用时用 planStartedAt 连续计算，结束后定格。
- `workResumeTarget`：planning 任务 → 'progress'（现有逻辑应已满足，补测试锁住）。

人工验证：dev 环境把假策划拉慢（例如环境变量 `DEV_PLAN_DELAY`，dev.mjs 里对 `newspic-plan` 任务延迟），看第一幕；刷新、关页重开、取消、失败（假策划返回坏 JSON）各走一遍；深色模式、窄窗、20 页。

## 留给实现者的

- 缩放/布局计算的具体实现、过渡时长的微调（以设计稿为准，±20% 可自行判断）。
- `planWorkOutline` 取消拦截、`executeRenderPages` 接收既有租约的具体参数形态。
- 模板名的取法（可用已加载的个人模板列表和 kit 列表；取不到就「自动风格」）。
- CSS 放 `client/styles.css` 新的 `ws-ng-*` 命名段。

## 设计稿

- 三个方向：`docs/superpowers/specs/2026-12-16-newspic-generating-canvas-directions.html`
- 确认版（A + B 引用卡 + B 胶囊，含失败/取消状态）：`docs/superpowers/specs/2026-12-16-newspic-generating-canvas-mockup.html`（浏览器直接打开）
- 与设计稿的出入：失败页上的「重画这一页」按钮不做；策划失败文案去掉了「已重试 1 次」。
