# 图库图进贴图 + 画布页面管理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让图库图成为独立贴图的图源（放进配图位 / 铺满整页 / 新加一页），并在生成后画布里补上加页（图片页、AI 新页）、排序、删页，位置变化时标记并提示重画。

**Architecture:** 所有页面操作都写进当前版本的 `outlineSnapshot.pages` 与 `payload.cards`（同序、同 id 集合），由前端纯函数维护、整版 `newspic/run/save`。图片页是大纲页上带 `imagePage: { hash, url }` 的页，出图任务跳过。图库图经新接口 `newspic/assets/from-library` 复制进贴图素材池（按哈希去重），三个入口共用。

**Tech Stack:** Node（ESM，`node:test`），React（`client/*.jsx`），现有 NewspicStore / 素材池。

**Spec:** `docs/superpowers/specs/2026-12-16-newspic-library-pages-design.md`

## Global Constraints

- 只作用于独立贴图（`article.isStandaloneWork`）；文章衍生贴图画布不出现任何新入口。
- 页面操作只改当前版本，不改 `work.outline`。
- 每版最多 20 页（`MAX_RUN_PAGES = 20`）。
- 图片页标记用 `imagePage: { hash, url }`，**不得复用 `kind`**；图片页大纲 `kind` 固定为 `'list'`。
- 图片页一律存素材池地址 `/wechat-studio/newspic/assets?hash=<sha256>`，不存 data URL。
- 图片页不叠加品牌元素（logo / 二维码）。
- 不自动重画；位置变化只标记、提示、一键重画。
- 固定文案：「图片页不需要 AI 出图」「N 页因顺序变化需要更新」「一键重画」「最后一页是图片页，二维码不会出现」「位置变了」「出图中」「出图失败，重试」「生成中」「铺满整页」「放进配图位」「从图库选」「恢复原页」「加一页」。
- 单测：`node --test test/<file>.test.js`；全量：`npm test`。
- 提交信息：`feat(newspic): …` / `fix(newspic): …`，结尾附 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. **老版本指纹不能变**：给指纹加 `imagePage` 后，没有图片页的页指纹必须与改动前完全一致，否则所有老版本会整套被标「位置变了」。→ Task 2 的回归测试。
2. **重画任一 AI 页后，图片页仍在、顺序不变**（`newspic-jobs.js:211` 按快照重建卡片）。→ Task 2。
3. **图库删了原图，贴图仍能出图 / 不裂图**。→ Task 1。
4. **旧版作品版本没有 `outlineSnapshot`**：页面操作入口隐藏，不报错。→ Task 4 的 `canEditPages`。
5. **图片页 HTML 经过 `sanitizeXhsCardHtml` 后图片地址仍保留**，否则导出 PNG 是空白。→ Task 4。

---

## File Structure

| 文件 | 职责 |
|---|---|
| `src/newspic-service.js`（改） | `importLibraryAsset`；`getWork` / `saveNewspicRun` 附加 `stalePageIds`、保存前校验与剥离 |
| `src/newspic-routes.js`（改） | 路由 `newspic/assets/from-library` |
| `src/newspic-model.js`（改） | `isImagePage(page)`（前后端共用，零 node 依赖） |
| `src/newspic-diff.js`（改） | 指纹纳入 `imagePage.hash`；`positionStalePageIds(run)` |
| `src/newspic-jobs.js`（改） | 出图跳过图片页；无 HTML 卡片视为缺失 |
| `src/newspic-collab.js`（改） | 协作队列排除图片页 |
| `client/newspic-page-ops.js`（新） | 页面操作纯函数 |
| `client/library-model.js`（改） | `pickableLibraryImages`、`bindableNewspicWorks` |
| `client/library-picker.jsx`（新） | 图库缩略图选择层 |
| `client/state.js`（改） | `importLibraryImageAction`、待放图状态 |
| `client/derive.jsx`（改） | 画布：从图库选、铺满整页、页面条、过期提示 |
| `client/library-bind.jsx`（改） | 「贴图」目标 |
| `client/newspic-home.jsx`（改） | `@` 接入图库 |

---

### Task 1: 图库图复制进素材池（服务端接口 + 前端调用）

**Files:**
- Modify: `src/newspic-service.js`, `src/newspic-routes.js`, `client/state.js`
- Test: `test/newspic-library-import.test.js`（新）

**Interfaces:**
- Produces: `importLibraryAsset({ store, root, assetId }) -> Promise<{ hash, url, relPath, originalName, mimeType, width, height, size, kind }>`（即 `storeNewspicAsset` 返回值）；路由 `POST newspic/assets/from-library { assetId }` → `{ ok: true, asset }`；前端 `importLibraryImageAction(assetId) -> Promise<{ ok, asset }>`。

- [ ] **Step 1: 写失败测试** — 用 `setupLibrary`（`test/library-routes.test.js` 导出）上传一张 PNG 到图库，再调新路由：

```js
test('图库图复制进贴图素材池，按哈希去重', async () => {
  const { request } = await setupLibrary()
  const { body: up } = await request('library/upload?origin=upload', png())
  const assetId = up.items.find(i => i.kind === 'asset').ref.assetId
  const a = await request('newspic/assets/from-library', { assetId })
  assert.equal(a.status, 200)
  assert.match(a.body.asset.hash, /^[a-f0-9]{64}$/)
  assert.equal(a.body.asset.url, `/wechat-studio/newspic/assets?hash=${a.body.asset.hash}`)
  const b = await request('newspic/assets/from-library', { assetId })
  assert.equal(b.body.asset.hash, a.body.asset.hash)
})
test('未知图库 id 返回 404', async () => { /* status === 404 */ })
test('图库删除原图后，素材池里的副本仍可读取', async () => {
  // from-library → library/delete { assetId } → GET newspic/assets?hash=… 返回 200 且字节一致
})
```
（`png()` 用 pngjs 生成一张 4×3 小图，参照 `test/library-bind.test.js`；`up.items` 的取法以 `libraryView` 实际返回为准。）

- [ ] **Step 2: 运行确认失败** — `node --test test/newspic-library-import.test.js`，预期 404/路由不存在。
- [ ] **Step 3: 实现** — `importLibraryAsset` 放在 `src/newspic-service.js`：`findAsset(await libraryStoreFor(store).read(), assetId)` + `readLibraryFile(root, asset.id, asset.format)` → `storeNewspicAsset(root, buffer, { filename: \`${asset.title || asset.id}.${asset.format}\`, declaredMime: \`image/${asset.format}\` })`。路由加在 `newspic-routes.js` 的 POST `switch` 里（`newspic/assets` 二进制上传分支之后、`readJson` 之后）。`client/state.js` 加 `importLibraryImageAction`，写法照 `uploadNewspicAssetAction`。
- [ ] **Step 4: 运行通过** — 同上命令，3 个测试 PASS。
- [ ] **Step 5: 提交** — `feat(newspic): copy library images into the newspic asset pool`

---

### Task 2: 图片页在出图链路中被跳过、被保留

**Files:**
- Modify: `src/newspic-model.js`, `src/newspic-diff.js`, `src/newspic-jobs.js`, `src/newspic-collab.js`
- Test: `test/newspic-image-pages.test.js`（新）

**Interfaces:**
- Produces: `isImagePage(page) -> boolean`（`src/newspic-model.js`，判定 `Boolean(page?.imagePage?.hash)`）。
- `computePageFingerprints` 签名不变；只有 `page.imagePage` 存在时 payload 才多一个键 `imagePage: page.imagePage.hash`。

- [ ] **Step 1: 先记录回归基准** — 在改任何代码前，用当前代码对一个固定大纲（3 页，`showPageNumber: true`，无品牌）跑 `computePageFingerprints`，把结果硬编码进测试：

```js
test('无图片页时指纹与改动前一致', () => {
  assert.deepEqual(computePageFingerprints(FIXTURE_OUTLINE), RECORDED_FINGERPRINTS)
})
```

- [ ] **Step 2: 写其余失败测试**（setup 照抄 `test/newspic-page-redraw.test.js` 的 `setup()`：3 页作品出完整套）：

```js
test('插入图片页后重画 p1，图片页与顺序都保留', async () => {
  // 取 run，在 index 1 插入 { id:'img1', kind:'list', heading:'', body:'', imagePage:{hash,url} }
  // 与卡片 { id:'img1', heading:'', lines:[], imageUrl:url, html:'<div …><img src="url"></div>' }，run/save
  // newspic/render { targetPageIds:['p1'], wait:true }
  // 断言 run.payload.cards.map(c=>c.id) 与 outlineSnapshot.pages.map(p=>p.id) 均为 ['p1','img1','p2','p3']
  // 断言 img1 卡片 html 未变，模型未收到 img1 的请求
})
test('点名重画图片页返回 400「图片页不需要 AI 出图」', …)
test('没有 HTML 的占位卡片视为缺失，newspic/retry 会出这一页', async () => {
  // 快照插入 AI 页 { id:'n1', kind:'list', body:'新页' }，卡片 { id:'n1', lines:[], html:'' }，run/save
  // newspic/retry wait:true → n1 卡片有 html，模型收到 n1 请求，未收到 img 页请求
})
test('协作队列排除图片页', …) // 调 newspic-collab 的 cardPrompt（见 test/newspic-collab.test.js 写法），queue 不含 img1
test('换图改变图片页指纹', () => { /* imagePage.hash 不同 → 该页指纹不同 */ })
```

- [ ] **Step 3: 运行确认失败** — `node --test test/newspic-image-pages.test.js`，回归基准测试应 PASS，其余 FAIL。
- [ ] **Step 4: 实现**
  - `newspic-diff.js`：`payload` 只在 `page.imagePage` 存在时加 `imagePage` 键（不能写 `imagePage: page.imagePage?.hash ?? null`，否则 Step 1 失败）。
  - `newspic-jobs.js`：`targetPageIds` 含图片页 → `bad('图片页不需要 AI 出图', 400)`；`pagesToRender` 过滤 `isImagePage`；图片页 `pageMeta.state = 'ready'`；`alreadyReady` 与 `retryFailedPages` 的 `have` 只算带 `html` 的卡片。
  - `newspic-collab.js:35`：队列过滤图片页。
- [ ] **Step 5: 运行通过** — 本文件全部 PASS；再跑 `node --test test/newspic-page-redraw.test.js test/newspic-jobs.test.js test/newspic-collab.test.js test/newspic-diff.test.js test/newspic-retry-outline-drift.test.js` 全部 PASS。
- [ ] **Step 6: 提交** — `feat(newspic): skip and preserve image pages in render jobs`

---

### Task 3: 位置过期页标记 + 保存校验

**Files:**
- Modify: `src/newspic-diff.js`, `src/newspic-service.js`
- Test: `test/newspic-stale-pages.test.js`（新）

**Interfaces:**
- Consumes: `isImagePage`（Task 2）。
- Produces: `positionStalePageIds(run) -> string[]`（`src/newspic-diff.js`）：对 `run.outlineSnapshot.pages` 计算指纹，与 `run.pageFingerprints[id]` 比对，返回不一致的页 id；跳过图片页、没有存储指纹的页、没有 HTML 的卡片页；无快照返回 `[]`。
- `getWork(..., includeRuns)` 返回的每个 run、`saveNewspicRun` 返回的 `run` 都带 `stalePageIds: string[]`。
- `saveNewspicRun` 写入前：删除 `run.stalePageIds`；若 `run.outlineSnapshot?.pages` 与 `run.payload?.cards` 都存在且 id 序列不一致 → `400 '版本页面与大纲不一致'`。

- [ ] **Step 1: 写失败测试**

```js
test('末页移到首位后，页码与首末位相关的页被标记', () => {
  // 3 页 showPageNumber:true，pageFingerprints = computePageFingerprints(原快照)
  // 把 p3 移到最前 → positionStalePageIds 返回 ['p3','p1','p2'] 全部
})
test('图片页、无存储指纹的页、无 HTML 的页不标记', …)
test('末尾插入图片页后，原末页因品牌 last 变化被标记', () => {
  // brandSnapshot 含 scope:'last' 元素 → 插入 img 到末尾 → 返回 ['p3']
})
test('run/save 响应带 stalePageIds，落盘文件不含该字段', async () => { /* 读 runs/<id>.json 断言无 stalePageIds */ })
test('run/save 大纲与卡片 id 不一致返回 400', …)
```

- [ ] **Step 2: 运行确认失败** — `node --test test/newspic-stale-pages.test.js`。
- [ ] **Step 3: 实现** 上述 `positionStalePageIds` 与 service 改动。
- [ ] **Step 4: 运行通过** — 本文件 PASS；`node --test test/newspic-store.test.js test/newspic-routes.test.js test/newspic-single-source.test.js` PASS。
- [ ] **Step 5: 提交** — `feat(newspic): flag pages whose position changed and validate run saves`

---

### Task 4: 页面操作纯模型

**Files:**
- Create: `client/newspic-page-ops.js`（零 DOM / node: 依赖）
- Test: `test/newspic-page-ops.test.js`

**Interfaces:**
- 统一入参 `pair = { outlineSnapshot, cards }`，返回新的 `pair`（不改入参）。
- `MAX_RUN_PAGES = 20`
- `canEditPages(run) -> boolean`：`run.outlineSnapshot.pages` 非空且 id 序列与 `run.payload.cards` 一致。
- `imagePageCardHtml(url) -> string`：`<div class="np-image-page" data-np-image-page="1" style="width:1080px;height:1440px;overflow:hidden"><img src="${url}" alt="" style="display:block;width:100%;height:100%;object-fit:cover"></div>`
- `insertImagePage(pair, afterIndex, { id, hash, url })`
- `insertAiPage(pair, afterIndex, { id, body, assetIds = [] })` — 大纲 `{ id, kind:'list', heading:'', body, assetIds }`，卡片 `{ id, heading:'', lines:[], html:'' }`
- `moveRunPage(pair, from, to)` — 忽略 `locked`
- `removeRunPage(pair, index)`
- `replaceWithImagePage(pair, index, { hash, url })` — 保留原 id；大纲页变为 `{ id, kind:'list', heading:'', body:'', imagePage:{hash,url}, replacedFrom:{ page, card } }`
- `restoreReplacedPage(pair, index)` — 用 `replacedFrom` 还原
- `newPageId(pair) -> string` — `pg_` + 8 位随机，保证不与现有重复
- 图片页卡片：`{ id, heading:'', lines:[], imageUrl:url, html: imagePageCardHtml(url) }`
- 出错一律 `throw new Error(中文原因)`：超过 20 页「最多 20 页」；只剩 1 页删除「至少保留 1 页」；越界「页码越界」；`replacedFrom` 缺失「这一页没有可恢复的原页」。

- [ ] **Step 1: 写失败测试**

```js
test('每个操作后大纲与卡片同序同 id', …) // 对 insert/move/remove/replace/restore 逐个断言 ids 相等
test('第 21 页插入抛「最多 20 页」', …)
test('只剩 1 页删除抛「至少保留 1 页」', …)
test('移动跨越锁定页也允许', …)
test('替换后恢复得到原大纲页与原卡片（深相等）', …)
test('canEditPages：无快照或 id 不一致为 false', …)
test('图片页 HTML 经 sanitizeXhsCardHtml 后保留素材池地址', () => {
  const url = `/wechat-studio/newspic/assets?hash=${'a'.repeat(64)}`
  assert.ok(sanitizeXhsCardHtml(imagePageCardHtml(url)).includes(url))
})
test('不修改入参', …)
```

- [ ] **Step 2: 运行确认失败** — `node --test test/newspic-page-ops.test.js`。
- [ ] **Step 3: 实现** `client/newspic-page-ops.js`（`isImagePage` 从 `../src/newspic-model.js` 引入）。若 sanitize 测试失败，调整 `imagePageCardHtml` 的标签/属性直到通过，不改 sanitizer。
- [ ] **Step 4: 运行通过**。
- [ ] **Step 5: 提交** — `feat(newspic): pure page operations for run outline and cards`

---

### Task 5: 图库选择层 + 画布「从图库选」（配图位 / 铺满整页 / 恢复原页）

**Files:**
- Modify: `client/library-model.js`, `client/derive.jsx`, `client/state.js`
- Create: `client/library-picker.jsx`
- Test: `test/library-model.test.js`（追加）

**Interfaces:**
- Consumes: `importLibraryImageAction`（Task 1），`replaceWithImagePage` / `restoreReplacedPage` / `canEditPages`（Task 4）。
- Produces: `pickableLibraryImages(libraryView) -> { id, title, url, width, height }[]`（只取 `kind === 'asset'` 的图库自有图，按 `createdAt` 倒序）；`<LibraryPicker open onPick={item => …} onClose />`（内部用 `loadLibrary`）。
- `saveCurrentXhsRun(payloadToSave, targetRunId, { outlineSnapshot } = {})`：传了 `outlineSnapshot` 时一起写入 run；成功后 `clearDeriveDraft`。

- [ ] **Step 1: 写失败测试** — `pickableLibraryImages` 只返回图库自有图、倒序；空 view 返回 `[]`。
- [ ] **Step 2: 运行确认失败** — `node --test test/library-model.test.js`。
- [ ] **Step 3: 实现 `pickableLibraryImages` 与 `LibraryPicker`**（样式沿用 `ws-lib-*` 现有类，现代留白）。
- [ ] **Step 4: 运行通过**。
- [ ] **Step 5: 接入画布**（仅 `article.isStandaloneWork`）
  - `renderImageBlock` 网格加「从图库选」磁贴 → `LibraryPicker` → `importLibraryImageAction(id)` 拿 `asset.url` → 弹出二选一「放进配图位 / 铺满整页」。
  - 放进配图位 → `applyImageToCard(asset.url)`。
  - 铺满整页 → 若 `|w/h - 3/4| > 0.02`，先打开现有裁切框，裁切结果用 `uploadNewspicAssetAction` 上传拿 url；再 `replaceWithImagePage`，用当前草稿 cards 作为 `pair.cards`，`saveCurrentXhsRun(…, { outlineSnapshot })`。
  - 当前页是图片页且有 `replacedFrom` → 面板显示「恢复原页」。
  - 当前页是图片页 → 「重画这一页」置灰，提示「图片页不需要 AI 出图」。
- [ ] **Step 6: 手动验证** — `npm run build` 成功；按 `run` 技能启动应用，在一个独立贴图里：从图库选图放进配图位；选非 3:4 图铺满整页（出现裁切）→ 保存后刷新仍在；恢复原页；导出 PNG 是这张图。
- [ ] **Step 7: 提交** — `feat(newspic): pick library images on the canvas and use them as full pages`

---

### Task 6: 画布页面条（加一页 / 排序 / 删页 / 过期提示 / 占位页）

**Files:**
- Modify: `client/derive.jsx`

**Interfaces:**
- Consumes: Task 4 全部函数；`run.stalePageIds`（Task 3）；`redrawWorkPages(pageIds)`（`derive.jsx:1787` 现有）；`LibraryPicker`（Task 5）。

- [ ] **Step 1: 实现**（仅 `isStandaloneWork && canEditPages(activeRun)`，否则不显示任何页面操作）
  - 页面条「＋ 加一页」菜单：从图库选 / 上传图片 → `insertImagePage`（非 3:4 先裁切）；AI 新设计一页 → 输入框「这一页想讲什么」+ 只列本作品 `work.input.refs` 的素材供勾选 → `insertAiPage` → 保存 → `redrawWorkPages([newId])`。均插在当前页后，插入后选中新页。
  - 页面拖动排序 + 右键「前移 / 后移 / 删除这一页」；删除二次确认；只剩 1 页时删除置灰。
  - 每次操作：当前草稿 cards 作为 `pair.cards` → 操作 → `saveCurrentXhsRun(payload, activeRunId, { outlineSnapshot })`；409 时 toast 原因并重新拉取作品。
  - `stalePageIds` 中的页在页面条上显示「位置变了」；顶部提示「N 页因顺序变化需要更新」+「一键重画」→ `redrawWorkPages(stalePageIds)`。
  - 最后一页 `isImagePage` 且品牌快照有 `last` 元素时，提示「最后一页是图片页，二维码不会出现」。
  - `html` 为空的卡片显示占位：任务进行中「出图中」，失败「出图失败，重试」（重试 = `redrawWorkPages([id])`）。
- [ ] **Step 2: 手动验证** — `npm run build`；在独立贴图里：加图片页、加 AI 页（出图完成后显示）、拖动排序后出现「位置变了」与「一键重画」并能重画、删页、20 页时「加一页」置灰、旧版无大纲作品看不到页面操作；`npm test` 全量通过。
- [ ] **Step 3: 提交** — `feat(newspic): add, reorder and delete pages on the canvas`

---

### Task 7: 图库「绑定」弹窗的「贴图」目标

**Files:**
- Modify: `client/library-model.js`, `client/library-bind.jsx`, `client/state.js`, `client/derive.jsx`
- Test: `test/library-model.test.js`（追加）

**Interfaces:**
- Produces: `bindableNewspicWorks(works) -> { id, title, disabled, reason }[]`：排除 `archivedAt`、排除无 `activeRunId` 的作品；`status === 'generating'` → `disabled: true, reason: '生成中'`。
- `state.js`：`setPendingNewspicImage({ workId, asset })` / `takePendingNewspicImage(workId) -> asset | null`（仅内存）。

- [ ] **Step 1: 写失败测试** — `bindableNewspicWorks` 三种情况。
- [ ] **Step 2: 运行确认失败 → 实现 → 运行通过** — `node --test test/library-model.test.js`。
- [ ] **Step 3: 接入弹窗** — 页签加 `['newspic', '贴图']`，列表来自 `loadNewspicWorks()` 经 `bindableNewspicWorks`；确认 → `importLibraryImageAction(assetId)` → `setPendingNewspicImage` → 打开该作品画布（沿用现有打开作品的导航）。该目标不调 `library/bind`。
- [ ] **Step 4: 画布接收** — 打开作品时 `takePendingNewspicImage(workId)`，有则在「放一张图进去」网格首位显示这张图（标「待放」），点击后同 Task 5 的二选一。
- [ ] **Step 5: 手动验证** — 图库里点绑定 → 贴图 → 选作品 → 落到画布且待放图可用；生成中作品不可选。
- [ ] **Step 6: 提交** — `feat(library): send a library image to a newspic work`

---

### Task 8: 贴图首页 `@` 接入图库

**Files:**
- Modify: `client/library-model.js`, `client/newspic-home.jsx`
- Test: `test/library-model.test.js`（追加）

**Interfaces:**
- Consumes: `importLibraryImageAction`（Task 1），`pickableLibraryImages`（Task 5）。
- Produces: `libraryMentionSource(libraryView) -> { id, title, thumbnail }[]`（基于 `pickableLibraryImages`，`thumbnail = url`）。

- [ ] **Step 1: 写失败测试 → 实现 → 通过** — `libraryMentionSource` 字段映射。
- [ ] **Step 2: 接入首页** — `searchMentionCandidates({ …, library: libraryMentionSource(view) })`（首页挂载时 `loadLibrary({ quiet: true })`）；选中 `kind === 'library'` 候选 → `importLibraryImageAction(id)` → 按本地上传图同样的方式加入本次附件（`kind: 'asset'`，带 hash，默认角色同上传图），提示词里插入 `@标题`。
- [ ] **Step 3: 手动验证** — 首页输入 `@` 能看到图库图，选中后出现在附件区，生成后该图按原图排进页面；`npm test` 全量通过。
- [ ] **Step 4: 提交** — `feat(newspic): mention library images from the newspic home`
