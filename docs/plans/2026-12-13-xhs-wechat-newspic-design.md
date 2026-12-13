# 小红书卡片组一键直推公众号「小绿书（newspic）」草稿设计文档

日期：2026-12-13
分支：`feat/xhs-newspic`

## 1. 背景与目标

同一套 `1080×1440`（3:4）小红书高清卡片组、`≤20` 字标题与带话题标签的笔记文案，天然契合微信公众号草稿箱原生支持的「图片消息 / 小绿书」（`article_type: "newspic"`）规格。

本功能打通**小红书画布（DSH / Antigravity / Chrome 扩展）**与 **Node CLI** 双端一键直推公众号小绿书草稿的完整闭环，让一套视觉资产同时服务小红书与微信公域图片流。

## 2. 架构选型

采用**前端光栅化打包二进制 ZIP 单次提交 + 双端共用 `pushWechatNewspicDraft` 内核**：

- **画布端（DSH / Antigravity / Chrome 扩展）**：浏览器内调用 `renderCardDownload` 完成 2× 高清（`2160×2880` PNG 或 GIF）逐卡光栅化，使用内置零依赖 `src/zip.js` 将 `manifest.json` 与卡片图片字节封装为单个 `application/zip` 二进制 `Blob`，通过 `POST wechat-studio/wechat/newspic/start` 提交。在 Antigravity 宿主中自动走本机 HTTP 二进制桥接通道，在 Chrome 扩展中直通内存 `Uint8Array`，在 DSH 中走原生流式读取（上限 40 MB）。
- **CLI 端**：复用 `src/xhs-cli-export.js` 的 `exportXhsDeckToDir` 无头渲染出卡片图片字节后，直接调用同一个 `pushWechatNewspicDraft` 核心函数。

## 3. 核心模块设计

### 3.1 文案与微信 `newspic` 协议层（`src/derive-shared.js`、`src/wechat.js`）

- **`xhsNewspicContent({ body, tags, fallbackTitle })`**：
  - 将 `tags` 归一化为 `#标签1 #标签2`，与 `body` 以双换行 `\n\n` 拼接为纯文本，直接激活微信小绿书原生 `#话题` 流量池。
  - 若 `body` 与 `tags` 均为空，则回退至标题文本，满足微信 `content` 必填要求。
- **`pushWechatNewspicDraft`**：
  - 校验 `settings.mp.appId` / `appSecret` 与卡片数量（`1..20` 张）。
  - 获取 `access_token`（含瞬断重试）。
  - 逐张处理卡片素材（2 路错峰并发，每张最多 3 次瞬断重试）：
    - 计算卡片原始字节 SHA-256 摘要，先查 `uploadedMaterialCache`（键前缀 `${appId}\0material:sha256:${hash}`）；命中有效 `mediaId` 时 0ms 复用，节省公众号 10 万永久素材库配额。
    - 未命中时检验格式（PNG / JPG / GIF）：若 PNG / JPG 超过微信永久图片素材 10 MB 上限，则调用 `image-ops` 渐进压缩至 10 MB 内高清 JPEG；随后调用 `POST /cgi-bin/material/add_material?type=image` 获取永久 `media_id` 并写入缓存。
  - 组装草稿请求体：
    ```json
    {
      "article_type": "newspic",
      "title": "<优先 draft.title，回退母稿标题，按 32 UTF-16 安全截断>",
      "author": "<sliceWechatAuthor 8 字权重截断>",
      "content": "<xhsNewspicContent 纯文本>",
      "need_open_comment": 1,
      "only_fans_can_comment": 0,
      "image_info": {
        "image_list": [{ "image_media_id": "..." }]
      }
    }
    ```
  - **原地更新与自动降级**：若传入同账号历史 `existingMediaId`，优先调用 `POST /cgi-bin/draft/update` 原地更新；当原草稿已在后台被删除或已群发导致更新报错时，自动降级为 `POST /cgi-bin/draft/add` 新建草稿并返回新 `mediaId`。
  - **`40007` 素材失效自愈**：若 `draft/update` 或 `draft/add` 返回 `errcode === 40007`（`invalid media_id`，例如用户在公众号后台手动删了某张永久素材）且当次包含缓存命中的卡片，自动剔除本批卡片缓存、重新上传全部卡片并重试一次草稿写入。

### 3.2 服务端接口与状态隔离（`src/host.js`、`src/derive.js`）

- **任务隔离**：
  - 新增 `newspicJobMap(store)` 与 `newspic` 任务租约（`acquireJobLeaseSync(..., 'newspic', ...)`），在文章视图快照上独立暴露 `article.newspicJob`，与长文 `article.draftJob` 互不干扰。
- **二进制 ZIP 协议（`POST wechat-studio/wechat/newspic/start`）**：
  - 请求体为 `createZip` 生成的二进制字节（上限 `MAX_NEWSPIC_ZIP = 40_000_000`）。
  - ZIP 内含 `manifest.json`（`{ id, runId, title, content, cards: [{ file, label }] }`）及对应卡片图片条目（`card-01.png` / `card-01.gif` 等）。
  - `src/host.js` 使用 `readZipEntries` 解包校验后立即返回最新快照与 `jobId`，后台异步运行 `pushWechatNewspicDraft`。
  - `POST wechat-studio/wechat/newspic/dismiss` 用于收起已完成或失败的 `newspicJob` 回执。
- **按版本记录 `wechatNewspic`**：
  - 推送成功后，在目标 `runId`（`article.xhsRuns[i]` 及活动 `article.derivatives[xhs]`）写入 `wechatNewspic: { mediaId, appId, pushedAt }`。
  - 在 `derive/update`（保存小红书卡片编辑）时保留该版本已有的 `wechatNewspic` 字段，便于修改卡片后继续原地更新同一条小绿书草稿；当切换了不同公众号 `appId` 时自动走新建草稿并覆盖为新账号记录。

### 3.3 画布交互与悬浮「付梓送印单」（`client/derive.jsx`、`client/draft-push-model.js`、`client/state.js`）

- **入口布局**：
  - 在小红书画布顶栏「导出 ▾」下拉菜单新增菜单项：**推送公众号小绿书草稿**（若当前版本已有同账号 `wechatNewspic.mediaId` 则显示**更新公众号小绿书草稿**），副标题标注「`N` 张 3:4 卡片 · 标题与 `#话题` 文案」。
  - 在对比视图（`stageMode === 'compare'`）每套版本的标题操作栏同步提供快捷推送入口。
- **前置快检与自动存稿**：
  - 点击后先检查 `settings.mp` 凭证是否已就绪；未配置时直接 Toast 引导前往「设置 → 公众号凭证」。
  - 若当前版本处于 `dirty`（有未保存的本地画布改动），先自动调用 `saveDerivative` 落盘，再启动光栅化。
- **四道工序「送印单」复用**：
  - 扩展 `resolveDraftPushView(rawJob, { pending, kind, clientRender })` 支持 `kind: 'newspic'` 四道工序：
    1. `render`（**制版** · 光栅化高清卡片 `k / N`）
    2. `auth`（**验印** · 校验公众号凭证）
    3. `images`（**传图** · 上传永久卡片素材 / 命中缓存）
    4. `draft`（**入匣** · 写入小绿书草稿箱）
  - 前端光栅化每完成一张卡片即创建 `URL.createObjectURL(blob)`（任务收起或组件卸载时统一 `revokeObjectURL`），注入底片格缩略图，使 `DraftPushLedger` 在画布悬浮通知栈 `.ws-cd-canvas-notices` 中实时呈现每张 3:4 卡片底片、复用/压图标签、40164 白名单 IP 一键复制与失败一键重试。
  - `client/state.js` 在 `current?.newspicJob?.status === 'running'` 期间启用 280ms 快速轮询。

### 3.4 CLI 子命令（`src/cli.js`）

新增子命令：

```bash
wechat-studio derive xhs push <articleId> \
  [--run <runId>] \
  [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] \
  [--out-dir <dir>] \
  [--app-id <id>] [--app-secret <secret>] [--author <name>] \
  [--new] [--dry-run] [--json]
```

- 调用 `exportXhsDeckToDir` 渲染 2× 高清 PNG / GIF（未传 `--out-dir` 时使用临时目录并在 `finally` 清理）。
- `--dry-run` 完成无头光栅化、尺寸及体积统计、标题与带 `#话题` 纯文本预览，输出结构化预检结果。
- 正式推送复用同一份 `wechat-media-cache.json` SHA-256 缓存与 `pushWechatNewspicDraft`，默认按版本已有 `wechatNewspic.mediaId` 原地更新，指定 `--new` 时强制新建草稿，成功后将最新 `wechatNewspic` 写回 `store`。

## 4. 异常处理与边界保护

1. **成套顺序完整性**：小绿书卡片具有连续阅读顺序；任一卡片经 3 次瞬断重试仍上传失败时立即中止草稿写入，在送印单底片格标红失败页；已成功的卡片均已落入 SHA-256 缓存，重试时秒级跳过已传页、仅补传失败页。
2. **缺页兜底提醒**：若某页尚未生成自由 HTML（`!card.html`），光栅化引擎自动通过 `ensureCardHtml` 合成结构化卡片保证整套可推，并在回执提醒中告知。
3. **超限保护**：卡片超过 20 张时在推送前明确拦截提示；单张 PNG 超 10 MB 时自动有损压为 10 MB 内高清 JPEG 并记入压图回执。
4. **环境与权限指引**：`40164` 自动提取出口 IP 支持一键复制；`48001` 提示认证权限；CLI 未找到 Chromium 内核浏览器时提示安装或配置 `WECHAT_STUDIO_CHROME`。

## 5. 测试方案

- `test/wechat.test.js`：`xhsNewspicContent` 组装、`pushWechatNewspicDraft` 请求契约、超 10 MB 自动压图、SHA-256 永久素材缓存命中、`40007` 缓存失效自愈、`draft/update` 降级 `draft/add`、单张失败中止入匣且保留成功缓存。
- `test/draft-push.test.js`：`wechat/newspic/start` 二进制 ZIP 解包、`article.newspicJob` 与 `article.draftJob` 并行隔离、`xhsRuns` 的 `wechatNewspic` 回写与 `derive/update` 保留、`resolveDraftPushView` 在 `newspic` 模式下的四阶段进度与文案。
- `test/cli.test.js`（或专属 CLI 单测）：`derive xhs push` 参数校验、`--dry-run` 渲染预检与模拟微信接口端到端推送及原地更新。
