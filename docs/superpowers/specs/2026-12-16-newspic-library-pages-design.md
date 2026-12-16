# 图库图进贴图 + 画布页面管理 设计

日期：2026-12-16
范围：独立贴图（Newspic Studio，`isStandaloneWork`）

## 意图

用户在图库里生成好的图，常常本身就是一张完整的贴图页。现在想把它用进贴图，只能下载再上传。
目标：图库成为贴图的图源，一张图库图可以直接成为贴图里的某一页（替换某页，或新加一页），也可以放进某页的配图位。
顺带补齐生成后画布缺的页面管理：加一页（图片页 / AI 新页）、调顺序、删页。

## 目标

1. 画布右侧「放一张图进去」增加「从图库选」。选图后两种放法：
   - **放进配图位**：与现有上传图行为一致（`set-image` 进截图位）。
   - **铺满整页**：这一页变成「图片页」，整页只显示这张图（1080×1440）。
2. 画布增加「加一页」，插在当前页后面，三种来源：
   - 从图库选 → 图片页
   - 上传图片 → 图片页
   - AI 新设计一页 → 输入「这一页想讲什么」（可 @ 素材），按当前版本风格只出这一页
3. 画布可调整页面顺序（拖动，或「前移 / 后移」），可删除一页（二次确认）。
4. 图库「绑定」弹窗增加第 4 个目标「贴图」：选一个贴图作品 → 打开它的画布，这张图已在配图区待放，由用户决定放到哪页、怎么放。
5. 贴图首页创作台 `@` 菜单接入图库图。

## 非目标

- 不在图库弹窗里直接把图写进某一页（方案 B，已否）。
- 不改文章衍生贴图（非独立作品的 xhs 画布）。见「留给实现者 / 已做的决定」。
- 加页 / 排序 / 删页**只影响当前版本**，不回写作品主大纲；「整套重新生成」仍按主大纲出新版本。
- 不做批量导入多张图为多页。

## 反目标（技术上能跑但算失败）

- 图片页在任何一次「重画某页」「补绘失败页」后被悄悄删掉、被 AI 重画覆盖，或顺序被打回。
- 用户调好的顺序在重画后被还原。
- 图库删了原图后贴图裂图。
- 页面数据里塞进大体积 data URL。

## 约束（来自现有代码）

- **出图合并以版本大纲快照为准**：按页重绘完成后，`src/newspic-jobs.js:211` 用 `outline.pages` 顺序重建 `payload.cards`，不在大纲里的卡片被丢弃。→ 每一页（含图片页）都必须登记在该版本的 `outlineSnapshot.pages` 里，顺序以它为准。
- 按页重绘时 `startRenderJob` 用 `existingRun.outlineSnapshot`（`src/newspic-jobs.js:95`），要求目标页在快照里，否则 400。
- 卡片 `id` = 大纲页 `id`。
- 画布保存走 `newspic/run/save` → `NewspicStore.saveRunAndMutateWork`：整版替换、校验 `expectedRev`、生成中拒绝写（`assertRunNotGenerating`）。前端拿到的 run 对象里带 `outlineSnapshot`（`workToCanvasArticle` 原样展开）。
- 大纲页已有 `kind` 字段表示版式（`cover` / `list` / `summary`…，见 `src/newspic-diff.js`、`src/newspic-jobs.js:367`），**不能复用 `kind` 标记图片页**。
- 大纲页数上限 20（`validateOutlineBeforeConfirm`）。
- 素材池：`storeNewspicAsset(root, buffer)` 按 SHA-256 去重落 `newspic/assets/<hash>`，地址 `newspicAssetUrl(hash)` = `/wechat-studio/newspic/assets?hash=…`。GC（`collectReferencedAssetHashes`）扫描 works / runs / brands 中的这类 URL，图片页卡片 HTML 里引用了地址即被保留。
- 读图库文件已有现成做法：`findAsset(await libraryStoreFor(store).read(), id)` + `readLibraryFile(root, asset.id, asset.format)`（见 `src/newspic-migrate.js` 的 `library/file` 分支、`src/library-bind.js` 的 `assetBytes`）。
- 首页 `@` 的搜索模型已支持 `library`（`client/newspic-materials.js` 的 `searchMentionCandidates`），但首页没传 `library`；服务端 `hydrateNewspicInput` 只认 `article` 引用。
- 画布现有本地上传把裁好的 data URL 直接写进 `imageUrl`。
- Antigravity 协作出图（`src/newspic-collab.js:35`）按大纲页排队，未完成的页会进队列。

## 方案对比

1. **页面操作记进当前版本大纲快照（已选）**：画布端用纯函数同时改 `outlineSnapshot.pages` 与 `payload.cards`，整版 `run/save`。图片页在大纲里加标记，出图跳过；AI 新页 = 快照加一页 + 现有按页补绘。顺序单一来源，服务端几乎不加接口，保存保护现成。代价：画布要维护快照，需要纯函数 + 测试保证两边同步。
2. **服务端专用页面操作接口**（加 / 删 / 移 / 换图各一个）：锁内同时改两边，语义清楚、便于其他宿主调用；代价是多 4～5 个接口，而现成的 rev + 生成锁已够用。
3. **图片页不进大纲，改合并逻辑保留它们**：顺序出现两个来源，指纹、交付、补绘都要跟着改，易出隐蔽 bug。否。

用户选了 1。

## 设计（已定部分）

### 数据

- 图片页 = 大纲页上带 `imagePage: { hash, url }`（字段名为实现者可调的建议，但不能用 `kind`），`heading` / `body` 可为空。对应卡片 HTML 是一张铺满 1080×1440 的 `<img src="{url}">`，`imageUrl` 同为该地址。
- 页面顺序、增删都写在当前版本 `outlineSnapshot.pages` 与 `payload.cards`，两者始终同序、同 id 集合。
- 不改作品主大纲 `work.outline`。

### 服务端

- 新增 `POST newspic/assets/from-library { assetId }`：读图库文件 → `storeNewspicAsset` → 返回与上传接口同形状的 `{ ok, asset }`。三个入口共用。
- 出图任务跳过图片页：`startRenderJob` 的待渲染列表过滤掉 `imagePage` 页；若 `targetPageIds` 点名了图片页，返回明确错误（如「图片页不需要 AI 出图」）；图片页的 `pageMeta` 直接记为 ready。
- `newspic-collab.js` 的队列同样排除图片页。
- `retryFailedPages` 不会把图片页当作缺失页（图片页本来就有卡片，确认即可）。
- 页面指纹 `computePageFingerprints` 把 `imagePage.hash` 纳入，换图即视为该页变化。

### 画布（`client/derive.jsx`，仅 `isStandaloneWork`）

- 新建纯模型文件（建议 `client/newspic-page-ops.js`，零 DOM 依赖），导出：`insertImagePage`、`insertAiPage`、`moveRunPage`、`removeRunPage`、`replaceWithImagePage`、`restoreReplacedPage`。输入 `{ outlineSnapshot, cards }`，返回新的一对，保证同序同集合、上限 20、id 唯一；锁定页规则沿用 `moveOutlinePage`。
- 「放一张图进去」网格加「从图库选」磁贴，打开图库缩略图选择层（数据用现有 `request('library')`）。选中后先调 `from-library` 拿素材池地址，再问放法：
  - 放进配图位 → 现有 `applyImageToCard`。
  - 铺满整页 → 若比例不是 3:4，先走现有裁切框裁成 3:4；裁出的图上传到素材池（`newspic/assets`）拿地址后再落页。原页的大纲页与卡片存进该页的 `replacedFrom` 字段，提供「恢复原页」。
- 页面条增加「＋」与排序、删除。删除二次确认；只剩 1 页时不能删。
- 「AI 新设计一页」：用户输入写进新大纲页的 `body`，`heading` 空，版式 `kind` 用 `list`；先保存版本，再调用现有 `renderNewspicWorkAction({ workId, runId, targetPageIds: [newId], wait: true })` 只出这一页。
- 「重画这一页」在图片页上不可用（按钮置灰并说明）。
- 整页图片页一律存素材池地址，不存 data URL。

### 图库「绑定」弹窗（`client/library-bind.jsx`）

- 目标页签增加「贴图」，列出未归档的独立贴图作品（`newspic/list`）。
- 确认后：调 `from-library` 把图放进素材池 → 跳转到该作品画布 → 画布右侧配图区顶部出现这张「待放的图」（仅前端临时状态，不落盘），用户自行选页与放法。
- 该目标不走 `library/bind`，图库条目上也不记绑定关系。

### 贴图首页 `@`（`client/newspic-home.jsx`）

- `searchMentionCandidates` 传入未删除的图库图。
- 选中图库候选 → 调 `from-library` → 作为普通附件（`kind: 'asset'`，带 hash）加入本次附件，默认角色与本地上传图一致。服务端无需认识 `library` 类型。

## 审阅后补充的决定（标「我的决定」的为设计者代定，用户可改）

- **AI 新页的 @ 素材**（我的决定）：只能 @ 本作品已有的素材（`work.input.refs`），写进新页的 `assetIds`。不新增作品素材，保持「只影响当前版本」。
- **锁定页**（我的决定）：画布里的排序、删页忽略大纲的 `locked`。锁定是给重新策划大纲用的，画布里没有解锁入口，沿用会把用户卡住。
- **图库「绑定 → 贴图」的作品列表**（我的决定）：只列出有可用版本的作品。正在生成的作品显示为不可选，并注明「生成中」；还在草稿或待确认大纲的作品不列出。
- **未保存的画布改动**（我的决定）：页面操作前先把当前草稿合并进去，与页面变化一起作为一次保存；保存成功后清掉该版本的本地草稿，避免按序号存的草稿错位。
- **还没出图或出图失败的 AI 新页**（我的决定）：保留不带 HTML 的占位卡片，维持大纲快照与卡片同集合。服务端 `executeRenderPages` 与 `retryFailedPages` 改为「没有 HTML 的卡片视为缺失」（与 `newspic-collab.js` 一致），这样「补绘失败页」能重试它。画布上占位页显示「出图中 / 出图失败，重试」。

- **位置相关内容（用户决定：标记并提示重画）**：二维码 / 关注引导（品牌元素 `scope: 'last'`，见 `src/newspic-brand.js`）、页码「n/总数」、封面 / 总结版式都在出图时按位置画进卡片。加页、删页、调顺序后：
  - 用页面指纹（`computePageFingerprints`，已含位置信息）比对版本里记下的 `pageFingerprints`，指纹变了的 AI 页标为「位置变了」，在页面条上显示。
  - 画布顶部提示「N 页因顺序变化需要更新」，带「一键重画」按钮，调用现有按页重绘（`targetPageIds` = 这些页）。不自动重画。
  - 最后一页是图片页时，额外提示「最后一页是图片页，二维码不会出现」。
- **图片页不叠加品牌元素**（我的决定）：图片页保持纯图，不加 logo / 二维码，避免挡住用户的完整页。

## 留给实现者

- 拖动排序的具体交互与样式（遵循现有画布视觉，现代、留白）。
- 图库选择层的布局、搜索与分页。
- `imagePage` 的最终字段名、`replacedFrom` 的具体形状。
- 跳转画布并携带「待放的图」的路由 / 状态传递方式。
- 测试分布：纯模型单测为主，出图跳过图片页、`from-library` 接口各补集成测试。
