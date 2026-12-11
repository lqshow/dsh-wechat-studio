# 公众号成稿台 Chrome 独立扩展（v1.0）设计文档

- 日期：2026-12-09
- 分支：`feat/chrome-extension`（基于 `origin/main` / `v0.4.8`）
- 状态：待评审（2026-12-09 已按源码核对审查修订：跨窗口任务租约、浏览器手动重定向、内置技能路径、`node:fs` 同步导出、必选域名收窄、示例稿并发、真实 IndexedDB 测试、关页中断提示）

---

## 1. 背景与目标（Why & Intent）

「公众号成稿台」（`dsh-wechat-studio`）目前已覆盖微信公众号创作全流程（备稿纸条与选题袋、写稿与按段改稿、朱雀 AI 质检、多主题公众号排版预览与一键复制、封面与正文插图、SVG 动画卡、一稿多发至小红书/即刻/X、图库、排期、数据复盘、个人写作风格与技能管理），但目前只支持 DeepSeek Harness（DSH）、Antigravity MCP App 与本地 CLI，要求用户安装 Node.js 或特定宿主环境。

本次设计的目标是面向更广泛的普通公众号创作者，**推出一个零依赖、装完即用的纯浏览器独立 Chrome 扩展（Manifest V3）**，上架 Chrome Web Store（并可直接兼容发布到 Microsoft Edge Add-ons 与离线包），在不改变现有任何 DSH / Antigravity / CLI 体验的前提下，共享约 95% 同一份核心业务代码。

---

## 2. 范围界定（Goals / Non-Goals / Anti-Goals）

### Goals（v1.0 必达目标）
1. **零安装独立运行**：不依赖 Node.js、DSH、Antigravity 或任何自建云端服务器，安装扩展后打开即用。
2. **完整 6 大模块**：完整提供现有工作台的 6 大模块——稿面（写作、导入 MD/DOCX、朱雀检测、排版预览、一键复制富文本、封面、正文插图、SVG 动画卡、一稿多发小红书/即刻/X、可选官方草稿 API 推送）、备稿（纸条、选题袋、Brief 提炼）、图库、排期、数据复盘（XLS 导入与规则提炼）、风格与技能。
3. **零门槛冷启动**：不填任何 API Key 即可立即使用写稿、导入、全部排版主题预览、一键复制进公众号、小红书卡片编辑与本地导出、图库管理、排期与数据复盘；空白工作区首次打开自动生成一篇简短的「上手示例稿」，让新用户在 5 秒内体验排版与复制效果。
4. **多服务商 BYOK + DSH 一致的 4 场景槽位路由**：支持配置多个 OpenAI 兼容服务商与 API Key，并沿用 DSH 的全局默认 + 4 场景槽位（`write` 写稿与改稿、`prep` 备稿与轻任务、`derive` 一稿多发、`visual` 风格与配图）模型路由体验。
5. **独立全屏标签页为主、侧边栏为辅**：点击扩展栏图标默认打开/聚焦唯一的全屏工作台标签页（`studio.html`）；扩展图标右键菜单支持打开 Chrome Side Panel（`sidepanel.html`），便于在公众号后台旁对照复制与查看。
6. **工作区一键备份与恢复**：支持将整个本地工作区（稿件、备稿、图库、封面、插图、自定义风格、排期、复盘与非密钥设置）导出为单个 `.zip`，并支持从 `.zip` 安全校验后导入恢复（默认不含明文 API 密钥，可选勾选导出）。
7. **商店审核友好**：遵循 MV3 最小权限原则，不使用 `<all_urls>`，默认仅声明内置主流服务商域名，自定义兼容接口地址通过 `optional_host_permissions` 按需申请授权；无远程执行代码，支持同时打包发布 Chrome Web Store 与 Edge Add-ons。
8. **对现有宿主零破坏**：DSH 插件、Antigravity MCP App、CLI 与 npm 发包产物与行为保持完全不变。

### Non-Goals（明确留给后续版本，v1.0 不做）
1. **v1.1 网页增强能力**：暂不做向 `mp.weixin.qq.com` 编辑器 DOM 注入按钮/直写草稿，暂不做任意网页的划词/右键剪藏进选题袋，暂不做抓取公众号后台实时统计数据。
2. **云端账号与跨设备同步**：v1.0 纯本地存储，不做云同步、登录体系或官方 API 代理计费网关。
3. **连接本地 DSH 工作区**：v1.0 不做 Native Messaging 或本地 HTTP 桥接模式。
4. **CLI/本地专属能力**：不移植 `src/cli.js`、`src/xhs-cli-export.js`（headless Chrome / `ffmpeg` 视频导出）及依赖本地 `localhost:1455` 回调的 `src/chatgpt-sub.js`（ChatGPT 订阅 OAuth 生图渠道）。

### Anti-Goals（即便技术可行也必须避免的失败状态）
1. **破坏现有宿主**：绝不允许为了兼容 Chrome 而引入影响 DSH、Antigravity、CLI 行为的回归，或把 `dist-chrome/` 打包进 npm 发布包导致包体积膨胀。
2. **MV3 休眠中断长任务**：绝不能把 30–120 秒的流式写稿、封面/插图生成或小红书批量出卡放在随时可能被 Chrome 回收的 Service Worker 中执行。
3. **过度申请权限导致上架被拒**：绝不在 `manifest.json` 的必填 `host_permissions` 中申请 `<all_urls>` 或无关的 `tabs`/`scripting` 权限。
4. **预览 URL 污染持久化数据**：绝不把临时的 `blob:` 或带内部前缀的地址写回稿件 Markdown、正文块或复制到公众号的富文本里。
5. **明文泄露密钥**：密钥绝不默认进入 `.zip` 备份，也不通过不安全的明文接口回传到前端状态快照中（继续保持仅回传“是否已配置 + 末四位掩码”的脱敏约定）。

---

## 3. 硬约束（Constraints）

1. **目录与构建隔离**：
   - Chrome 扩展所有专属代码放在独立目录 `chrome/`；构建脚本为 `scripts/build-chrome.mjs`，通过 `npm run build:chrome` 输出到 `dist-chrome/`（并可打发布包 `dist-chrome.zip`）。
   - `dist-chrome/`、`dist-chrome.zip` 加入 `.gitignore`，且**不加入** `package.json` 的 `files` 字段。
   - 现有 `npm run build`、`npm run build:antigravity`、`npm test`、`npm run check:package`、`npm run smoke:package` 必须全部保持通过且输出契约不变。
2. **零新增运行时 npm 依赖**：`package.json` 继续不新增 `dependencies`；Chrome 构建期所需的轻量纯 JS 浏览器适配工具（如同步 zlib / Buffer 适配，若有需要）仅作为 `devDependencies` 打入 `dist-chrome/`；测试用的 `fake-indexeddb` 同样只进 `devDependencies`，不打包。
3. **MV3 合规与 CSP**：禁止 `eval` / `new Function` / 内联 `<script>` / 远程脚本；所有 JS、CSS、图标、内置 `skills/*.md` 均在构建期打包进扩展包内。
4. **浏览器基线**：Chrome / Chromium >= 120（与现有 `target: 'chrome120'` 一致，天然支持 IndexedDB、`navigator.locks`、`BroadcastChannel`、`DecompressionStream('deflate-raw')`、Chrome Side Panel API）。

---

## 4. 架构方案对比与选型（Approaches）

在调研前端代码中十余处同步拼接 `apiUrl('wechat-studio/...')`（覆盖封面、图库、插图、备稿图片、下载链接、小红书 GIF 合成及排版预览 HTML）的真实约束后，评估了 3 种可行架构：

| 方案 | 核心做法 | 优点 | 缺点与风险 |
| :--- | :--- | :--- | :--- |
| **方案 1（已选定）**：扩展页内直通引擎 + IndexedDB 虚拟文件系统 + SW 专职只读媒体代理 | 构建期通过 esbuild alias 把 `node:*` 重定向到 `chrome/shims/`（IndexedDB VFS）；`src/host.js` 的 `createHandler` 跑在扩展页内存里通过 `setApiTransport` 直通；Background Service Worker 仅拦截同源只读媒体 GET 请求直接从 IndexedDB 返回二进制 | 前端十余处 `apiUrl(...)` 零改动直接工作；对 `src/` 几乎零入侵，DSH/Antigravity 零风险；长耗时 AI/生图任务在扩展页跑，彻底避开 MV3 30s 休眠；SW 只处理毫秒级读图，唤醒即返 | 扩展页与 SW 需共享同一 IndexedDB 读图逻辑；首次启动需等待 SW 激活；多窗口（主标签页+侧边栏）需做写锁与同步 |
| **方案 2**：全量后端放进 Background Service Worker | 把整套 `createHandler` 和所有 GET/POST/PATCH 放进 SW 拦截 `fetch` | 前端最透明，多窗口天然单实例 | MV3 Service Worker 空闲约 30 秒即被终止，流式写稿/生图/小红书出卡极易中途被杀；引入 Offscreen/保活会显著增加复杂度与审核风险 |
| **方案 3**：重构 `src/` 抽出显式 `StoragePort` + 异步改造前端图片加载 | 改动 `src/` 下 20+ 涉及 `node:fs` 的文件注入 `storage`，并把前端 15+ 处同步 `apiUrl` 改为异步 `blob:` 加载 | 源码级显式依赖注入，无打包期 alias | 改动面极大，牵动 20+ 核心后端模块、15+ 前端组件与 1000+ 单测，回归风险极高，违背“绝不影响 DSH/Antigravity”底线 |

**选定方案 1**：在保护现有宿主零回归、免疫 MV3 休眠限制和最大化代码复用三者间达到最优平衡。

---

## 5. 详细设计

### 5.1 扩展清单、入口与权限设计（Manifest V3）

- **Manifest 基础字段**：
  - `manifest_version: 3`
  - `version`: 同步自 `package.json`（构建脚本自动同步，不手改）
  - 图标：由现有 `icon.svg` 预生成/打包 16 / 32 / 48 / 128 PNG 图标
- **入口与页面**：
  - `background.service_worker`: `background.js`（ES Module），负责：
    1. 监听工具栏图标点击（`chrome.action.onClicked`）：查找是否已有打开的 `chrome-extension://<id>/studio.html`，有则激活并聚焦窗口，无则新建标签页打开。
    2. 安装/启动时注册扩展图标右键菜单「在侧边栏打开工作台」（点击调用 `chrome.sidePanel.open({ windowId })`）。
    3. 拦截同源 `GET /wechat-studio/<media-route>` 请求，直接从 IndexedDB VFS 读取文件并返回 `Response`。
    4. 生命周期中执行 `self.skipWaiting()` 与 `clients.claim()`，确保首次安装打开页面即可拦截媒体请求。
  - `studio.html`：独立全屏工作台入口（加载 `chrome/app-entry.jsx` 打包产物）。
  - `sidepanel.html`（`side_panel.default_path`）：复用同一套前端 bundle（带 `?surface=sidepanel` 标识，顶部或布局可按窄屏适配，并提供「在新标签页全屏打开」快捷按钮）。
- **权限最小化**：
  - `permissions`：
    - `"storage"`（保存服务商配置与 API Key，存 `chrome.storage.local`）
    - `"unlimitedStorage"`（解除 IndexedDB 默认小配额限制，支持大量高清封面、插图、图库资产）
    - `"sidePanel"`（支持侧边栏打开）
    - `"contextMenus"`（支持右键扩展图标选择在侧边栏打开）
  - `host_permissions`（仅放内置官方 API 域名及其已知图片资产下载域名，全部 HTTPS）：
    - 文本模型预设：`https://api.deepseek.com/*`、`https://api.openai.com/*`、`https://generativelanguage.googleapis.com/*`、`https://openrouter.ai/*`、`https://api.siliconflow.cn/*`、`https://api.moonshot.cn/*`、`https://open.bigmodel.cn/*`、`https://dashscope.aliyuncs.com/*`
    - 生图与图床 API 主域（*工程决策：只放精确主机，不放通配子域*）：`https://ark.cn-beijing.volces.com/*`、`https://api.minimax.cn/*`、`https://api.cloudinary.com/*`、`https://res.cloudinary.com/*`、`https://r2.cloudnative101.net/*`（默认人像示例图）
    - 朱雀与微信：`https://ai-gateway.edgeone.link/*`、`https://api.weixin.qq.com/*`
    - **不进必选清单的结果图下载域**（通配子域会放大安装警告并触发商店深度审核）：火山 TOS `https://*.volces.com/*`、百炼签名 OSS `https://*.aliyuncs.com/*`、OpenAI 返回图 `https://*.blob.core.windows.net/*`。这些由 `optional_host_permissions` 的 `https://*/*` 覆盖：用户在设置里**启用/保存对应生图服务商的点击手势内**，一并 `chrome.permissions.request` 该服务商的结果图下载域；漏授权时仍走下方 `HOST_PERMISSION_REQUIRED` 兜底。
  - `optional_host_permissions`（*工程决策：两段式按需授权*）：
    - `["https://*/*", "http://localhost/*", "http://127.0.0.1/*"]`
    - **点击时已知来源**：添加自定义服务商、自定义生图/朱雀接口、导入含外链图片的 Markdown / 图库远程图、或推送含外链图片的公众号草稿时，在点击手势回调内提取精确 origin 并调用 `chrome.permissions.contains` / `chrome.permissions.request({ origins })`。
    - **异步返回后才出现的未知图片 CDN / 跨站重定向**（如自定义兼容生图返回未知图床 URL，此时点击手势已过期）：后端返回携带缺失 `origin` 的结构化 `HOST_PERMISSION_REQUIRED` 错误，前端弹出带「授权访问该域名并重试」按钮的提示，由用户新一次点击重新获取手势并自动重试；用户拒绝时给出明确中文提示而非静默失败。

### 5.2 扩展页内引擎与 Service Worker 只读媒体代理

#### 请求分流规则
- **JSON / 写入 / 二进制上传请求**（所有 `POST` / `PATCH` / `DELETE` 以及所有返回 JSON 的 `GET`）：
  - 前端通过 `setApiBase('wechat-studio/')` + `setApiTransport(chromeTransport)`，在 `studio.html` / `sidepanel.html` 内存里构造轻量 `req` / `res` 对象，直接调用 `src/host.js` 的 `createHandler(chromeCtx, options)`。
  - 对于二进制上传（PDF 报告、DOCX/Brief、备稿图片、图库上传、人像参考图、复盘 XLS），`chromeTransport` 直接把 `Blob` / `ArrayBuffer` / `File` 转成 `Uint8Array` 喂给 `req` 流，完全不经 JSON 序列化，也无需本地端口。
  - `chromeCtx` 提供最小 `connection.admit = () => ({ peer: { principal: { kind: 'owner' } } })`（因为调用发生在同源扩展页内存内，无外部网络暴露），以及 `chromeCtx.get('llm')` 与 `chromeCtx.get('agentDefaultModel')`。
- **只读二进制媒体 GET 请求**（全部 9 条二进制 GET 路由）：
  1. `GET wechat-studio/prep/assets`
  2. `GET wechat-studio/cover/image`
  3. `GET wechat-studio/inline-diagrams/image`
  4. `GET wechat-studio/cover-styles/preview`
  5. `GET wechat-studio/cover-styles/draft-preview`
  6. `GET wechat-studio/inline-styles/preview`
  7. `GET wechat-studio/inline-styles/style-ref`
  8. `GET wechat-studio/inline-styles/draft-preview`
  9. `GET wechat-studio/library/file`
  - 页面内所有 `<img src={apiUrl(...)}>`, `<a href={apiUrl(...)} download>`, `fetch(apiUrl(...))` 和排版预览 HTML 里的 `wechat-studio/...` 均保持原样，浏览器发起同源请求到 `chrome-extension://<id>/wechat-studio/...`。
  - `background.js` 的 `fetch` 监听器匹配这 9 条路径，复用同一套 IndexedDB VFS 与对应只读 reader 函数，设置原有 `Content-Type`、`Cache-Control`、`X-Content-Type-Options: nosniff` 及 `?download=1` 时的 `Content-Disposition` 响应头，直接返回 `new Response(bytes, { status, headers })`。
  - **首次启动就绪保护**：`chrome/app-entry.jsx` 在挂载 `<Studio />` 前先等待 `navigator.serviceWorker.ready` 且确认 `navigator.serviceWorker.controller` 就绪（若首次安装尚未接管当前页，监听 `controllerchange` 或短暂等待后继续），避免首屏图片 404。

#### 扩展页全局 `fetch` 适配（`chrome/fetch-adapter.js`，*工程决策*）
- `src/` 里外部请求都以 `fetchImpl = fetch` 默认参数取全局 `fetch`。`chrome/app-entry.jsx` 在挂载前把 `globalThis.fetch` 换成 `createChromeFetch(nativeFetch, chrome.permissions)`，一处覆盖所有调用，不改 `src/`。
- **手动重定向兼容**：`src/wechat.js:149` 的 `fetchRemoteImage` 用 `redirect: 'manual'` 逐跳跟进并逐跳做公网校验。浏览器里 `manual` 只返回 `opaqueredirect`（`status: 0`、headers 为空、读不到 `location`），会直接报「下载图片失败（0）」。适配器遇到 `redirect: 'manual'` 时改用 `redirect: 'follow'` 发起，拿到响应后：
  1. 若 `res.redirected`，对 `res.url`（最终地址）重新执行与 `assertPublicHttpUrl` 等价的公网/IP 校验（复用 `chrome/shims/net.js`），不通过则抛同样的中文错误；
  2. 返回状态为最终响应的 `Response`，`src/wechat.js` 的循环按非 3xx 正常退出。
  - 代价：浏览器不暴露中间跳，无法逐跳校验，只能校验终点；扩展运行在用户自己的浏览器内且无内网凭据，接受此降级并在测试中固定该行为。
- **权限感知**：请求外部 origin 因未授权失败（`TypeError: Failed to fetch` 且 `chrome.permissions.contains` 为假）时，改抛 `{ code: 'HOST_PERMISSION_REQUIRED', origin, status: 403 }`；`createPermissionAwareFetch` 即此适配器的一层，不再单独安装。
- 同源 `wechat-studio/...` 与 `chrome-extension://` 请求原样透传，不做任何改写。

#### 公众号排版预览 iframe 的 MV3 CSP 兼容（*工程决策*）
- 现状：`client/app.jsx` 的 `LayoutView` 通过 `<iframe srcDoc={layout.html} />` 渲染 `vendor/layout/layout.js` 生成的预览页，其中包含内联 `<script>`（`const D=__DATA__; ... window.studioLayout={...}`）与内联 `onclick="..."` 事件；在 Chrome MV3 中，`srcDoc` iframe 会继承扩展页严格的 `script-src 'self'` CSP，内联脚本与 `onclick` 会全部被拦截。
- Chrome 端解法（不改 `vendor/layout/layout.js`，确保 DSH / Antigravity 零改动）：
  - 在 Chrome 端 `chromeTransport` 收到 `GET layout` 响应后，经过专用转换函数 `chrome/layout-csp.js`：
    1. 提取原始内联脚本中的预览数据 `__DATA__`，序列化写入 `<script id="ws-layout-data" type="application/json">...</script>`（非可执行 JSON 数据块，完全符合 MV3 CSP）；
    2. 移除原始内联 `<script>` 标签，并将少量 `onclick="..."` 属性转换为 `data-ws-action="..."` 声明属性；
    3. 注入扩展同源外置脚本 `<script src="layout-preview.js"></script>`（由 `scripts/build-chrome.mjs` 单独打出到 `dist-chrome/layout-preview.js`），通过事件委托完整接管样式/主题切换、头像预览、自检报告、手动复制弹窗与 `window.studioLayout` 通信接口。
  - `client/svg-cards.jsx` 的动画卡片 iframe 使用 `sandbox=""` 且无 JS，天然符合 MV3 CSP，无需改动。
  - 单元测试强制断言转换后的 Chrome `layout.html` 不含任何可执行内联 `<script>` 与 `on*=` 事件属性。

#### 多窗口并发写安全与同步
- 当用户同时打开全屏标签页（`studio.html`）与侧边栏（`sidepanel.html`）时：
  - **写锁**：VFS 层的原子写入与 `withFileLock` 在 Chrome 端映射到 Web Locks API（`navigator.locks.request('ws-vfs:' + lockKey, ...)`），天然支持同源多标签页/侧边栏跨窗口互斥，且窗口崩溃时浏览器自动释放锁，不存在死锁残留。
  - **状态同步**：每次成功变更 VFS 的写操作后，通过 `BroadcastChannel('wechat-studio-sync')` 广播版本号/变更事件；另一窗口收到通知后使本地 `Store` / `JsonStore` 内存缓存失效并触发 `syncArticleChanges` / 刷新，避免旧缓存覆盖新写入。
  - **跨窗口任务租约（*工程决策*）**：`src/job-lease.js` 是跨进程互斥（`busyLeaseMessage` 文案即「另一个窗口」），被 `src/host.js`、`src/pipeline.js`、`src/library-jobs.js` 以**同步** API（`acquireJobLeaseSync` / `readActiveJobLeaseSync` / `hasAnyActiveJobLeaseSync`）调用。标签页与侧边栏各自持有一个引擎实例，若替身用每页内存 `Map`，两边互不可见，同一稿件的封面/流水线/图库任务会被并发执行两遍。
    - Chrome 替身 `chrome/shims/job-lease.js` 改用 **`localStorage`**（同源扩展页共享、同步读写）实现：键 `ws-lease:<articleId>:<scope>`，值沿用原租约记录（`ownerId`、`host: 'chrome'`、`label`、`heartbeatAt` 等）；心跳定时刷新 `heartbeatAt`，超过原 `HEARTBEAT_MS` 宽限即视为过期可回收；`disposeJobOwner` 与 `pagehide` 时释放本页全部租约。
    - 「检查 + 写入」在单个同步调用内完成；`localStorage` 无跨页原子 CAS，写入后立即回读校验 `ownerId`，不一致即按占用处理，残余竞态窗口仅为同一毫秒级双击，可接受。
  - **首次示例稿互斥**：`seedOnboardingArticleOnce` 包在 `navigator.locks.request('ws-onboarding', ...)` 内，锁内重读 `ws_onboarded_v1`，防止标签页与侧边栏同时首开各种一篇。

#### 关页即中断的长任务
- 长耗时任务跑在扩展页内，关掉该页（或侧边栏）即中止，租约随 `pagehide` 释放。
- 存在本页持有的活跃租约时，注册 `beforeunload` 提示「有任务正在生成，关闭后会中断」；引擎启动时把 VFS 中残留为「进行中」且无活跃租约的任务状态标记为中断，前端显示可重试。

### 5.3 浏览器虚拟文件系统（IndexedDB VFS）与构建期 Node Shims

#### IndexedDB VFS 设计（`chrome/vfs.js`）
- 单数据库 `wechat-studio-vfs`（版本号 1），包含对象存储 `entries`（主键为规范化虚拟路径，如 `/workspace/index.json`、`/workspace/articles/<id>/article.json`、`/workspace/covers/<id>.png`）：
  - 目录条目：`{ path, kind: 'dir', mtimeMs }`
  - 文件条目：`{ path, kind: 'file', data: Uint8Array, size, mtimeMs, ino }`（每次写入递增 `ino` / 更新 `mtimeMs`，让 `src/store.js` 的 `fileSig()` 变更检测完全生效）
- 虚拟根目录：
  - 用户工作区根：`/workspace`（对应 Node 端的 `<DSH_HOME>/wechat-studio`）
  - 内置只读技能根：`/bundled/skills`（构建期由 `scripts/build-chrome.mjs` 把仓库 `skills/` 目录下全部 `.md` 与子目录静态内嵌成只读内存表，挂载在 `/bundled/skills/...` 下；用户覆盖目录仍在 `/workspace/skills/...` 可读写）
  - 临时目录：`/tmp`（内存 Map，满足 `mkdtemp` 等临时写需求）
- 关键语义保证：
  - 支持 `readFile`（`utf8` 返回字符串，否则返回 `Buffer`/`Uint8Array`）、`writeFile`、`mkdir({ recursive })`、`readdir({ withFileTypes })`、`stat`/`lstat`（支持 `isFile()`/`isDirectory()`/`size`/`mtimeMs`/`ino`）、`realpath`、`access`、`rename`（单事务原子替换，支持目录或文件重命名）、`unlink`、`rm({ recursive, force })`、`copyFile`、`open`（兼容 `fs-json.js` 的写入模式与 `store.js` 的 `wx` 锁文件，其中锁路径直接委托 `navigator.locks`）、`mkdtemp`。
  - 错误码对齐 Node 约定（`ENOENT`、`EEXIST`、`ENOTDIR`、`EISDIR`），确保 `src/` 内所有 `err.code === 'ENOENT'` 分支行为一致。
  - 路径防穿越校验保留：规范化 `.` / `..`，防止异常路径越出虚拟根目录。

#### 构建期模块重定向清单（`scripts/build-chrome.mjs` esbuild 插件）
只在 `build:chrome` 打包时生效，绝不修改 `src/` 在 Node 下的解析：
- `node:fs/promises` → `chrome/shims/fs-promises.js`（对接 IndexedDB VFS + 只读 `/bundled/skills`）
- `node:fs` → `chrome/shims/fs.js`：必须导出 `src/` 静态 import 到的**全部**名字，否则 esbuild 直接报 `No matching export` 构建失败。当前清单：`constants`（`src/duplicate-article.js`）、`mkdirSync` / `readFileSync` / `writeFileSync`（`src/host.js:5`，仅 `isolateSelection` 选稿持久化用，Chrome 引擎不开启）。同步函数一律抛 `ENOSYS` 错误；`src/job-lease.js` 整体被替换，不依赖此处。构建自检枚举该清单，新增 import 时报错提醒补齐。
- `node:path` → `chrome/shims/path.js`（POSIX 路径实现）
- `node:crypto` → `chrome/shims/crypto.js`（`randomUUID`、`randomBytes` 基于 `crypto.getRandomValues`；`createHash('sha1'|'sha256')` 纯 JS 同步实现，满足 `store.js` 摘要、`derive.js`、`cloudinary.js` 签名等同步调用）
- `node:zlib` → `chrome/shims/zlib.js`（基于轻量纯 JS 同步压缩/解压封装 `deflateSync` / `inflateSync`，供 `pngjs` 与 `src/wechat.js` 使用）
- `node:net` → `chrome/shims/net.js`（纯正则/校验实现 `isIP`，供 `src/wechat.js` SSRF/IP 校验使用）
- `node:url` → `chrome/shims/url.js`（`fileURLToPath` 只接受 `file://` URL，返回其 pathname）
- **`import.meta.url` 定值（*工程决策*）**：`src/ai.js`、`src/insights.js`、`src/writing-style.js` 都用 `join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')` 求内置技能目录。打成单文件后 `import.meta.url` 是 `chrome-extension://<id>/studio.js`，按原式会算出 `/skills` 而不是 `/bundled/skills`，内置技能全部读不到。构建时用 esbuild `define: { 'import.meta.url': '"file:///bundled/src/index.js"' }`，使上式恰好得到 `/bundled/skills`；构建自检断言产物不含 `import.meta.url`，并用单测断言三处 `BUNDLED` 路径均为 `/bundled/skills`。
- `node:os` → `chrome/shims/os.js`（`homedir: () => '/home'`, `tmpdir: () => '/tmp'`）
- `node:timers/promises` → `chrome/shims/timers-promises.js`（`setTimeout` Promise 封装）
- `node:child_process` → `chrome/shims/child-process.js`（`execFile` 直接回调 `ENOENT`，让 `src/report.js` 自动走 `unpdf` 路径）
- 全局 `Buffer` 注入：通过 esbuild `inject` 注入轻量浏览器 `Buffer` polyfill（供 `pngjs`、`jpeg-js`、`src/image-crop.js`、`src/image-ops.js`、`src/wechat.js`、`src/settings.js` 使用）
- 预打包 Node 产物重定向：
  - `../dist/unpdf.mjs` → `unpdf`（浏览器构建直接打包）
  - `../dist/image-crop.mjs` → `src/image-crop.js`
  - `../dist/image-ops.mjs` → `src/image-ops.js`
  - `../dist/docx-text.mjs` → `chrome/shims/docx-text.js`（基于共享的浏览器 ZIP 解压器 + `saxes` 解析 Word `document.xml` 与超链接，替代依赖 Node Stream 的 `yauzl`）
- 本地专属模块替身（仅 Chrome 构建）：
  - `src/job-lease.js` → `chrome/shims/job-lease.js`（基于 `localStorage` 的跨窗口同步租约，导出签名与原模块完全一致，详见 5.2「跨窗口任务租约」）
  - `src/chatgpt-sub.js` → `chrome/shims/chatgpt-sub.js`（返回 `{ available: false, loggedIn: false }`，发起登录时返回明确提示“浏览器扩展暂不支持本地 OAuth 回调，请改用 API Key 渠道”）
  - `src/version.js` → `chrome/shims/version.js`（Chrome / Edge 商店自动更新，不请求 `registry.npmjs.org`，直接返回当前版本且 `updateAvailable: false`）

### 5.4 多服务商 BYOK 与 DSH 一致的 4 场景槽位

#### 数据模型与存储（`chrome/providers.js`）
- 文本模型服务商列表单独持久化在 `chrome.storage.local` 的 `ws_llm_providers_v1` 键下（不写入 VFS 的 `settings.json`，与稿件文件树物理隔离）：
  ```json
  {
    "version": 1,
    "providers": [
      {
        "id": "deepseek",
        "name": "DeepSeek",
        "preset": "deepseek",
        "baseUrl": "https://api.deepseek.com/v1",
        "apiKey": "sk-...",
        "models": [
          { "id": "deepseek-chat", "name": "DeepSeek Chat", "supportsImages": false },
          { "id": "deepseek-reasoner", "name": "DeepSeek Reasoner", "supportsImages": false }
        ],
        "enabled": true
      }
    ]
  }
  ```
- **内置一键预设**：DeepSeek、Google Gemini（OpenAI 兼容端点）、OpenRouter、OpenAI、硅基流动（SiliconFlow）、Kimi（Moonshot）、智谱（GLM）、通义千问（DashScope 兼容模式），以及「自定义 OpenAI 兼容服务商」。
- **模型管理**：
  - 每个服务商支持「拉取模型列表」（调用 `GET <baseUrl>/models`，兼容不支持 `/models` 的服务商时保留预设/手动添加）、「手动添加/删除模型 ID」、勾选模型是否支持识图（对已知多模态模型预设自动标注 `supportsImages: true`，如 Gemini / GPT-4o / Claude / Qwen-VL）、以及「测试连通」。
  - 变更服务商 `baseUrl` 到不同 origin 且未重新输入 Key 时，遵循仓库现有安全规则：自动清空旧 Key，防止把 A 服务商的 Key 发给 B 服务商。
  - 返回给前端 UI 的公开视图永不暴露明文 Key，仅返回 `hasApiKey` 与 `apiKeyMask`（如 `sk-••••1234`）。
- **接入 `src/ai.js` 与 `src/model-slots.js`**：
  - `chromeCtx.get('llm')` 直接实现现有契约：
    - `listProviders()`：返回所有已启用且已配置 Key 的服务商。
    - `listModels(providerId)`：返回该服务商下的模型列表（含 `inputModalities` 供识图检测）。
    - `prepareCall({ provider, model, maxTokens })`：按 `provider` 查到对应服务商的 `baseUrl` 与 `apiKey`，复用 `src/cli-llm.js` 的 OpenAI 兼容 SSE 流式引擎（支持多模态 `image_url`、中断信号 `AbortSignal` 与错误脱敏）。
  - `chromeCtx.get('agentDefaultModel').currentSelection()`：若用户未在全局默认里显式指定模型，自动回退到“第一个已配置 Key 的服务商的首个模型”；若未配置任何服务商，返回 `null`（前端明确提示未配置文本模型，点击引导打开模型弹窗）。
  - 全局默认模型 `settings.model` 与 4 场景槽位覆盖 `settings.modelSlots`（`write` / `prep` / `derive` / `visual`）**完全沿用 `src/settings.js`、`src/ai.js` 与 `src/host.js` 现有持久化与路由逻辑**。

#### Chrome 模型弹窗 UX（`client/chrome-model-dialog.jsx`）
- 保持与 DSH `client/model-dialog.jsx` 一致的视觉语言和交互习惯，顶部设两个页签：
  1. **「分场景模型」**：复用 DSH 相同的全局默认 + 4 场景槽位（`写稿与改稿 / 备稿与轻任务 / 一稿多发 / 风格与配图`）与服务商分组模型列表，支持搜索与一键恢复继承全局默认。
  2. **「服务商与密钥」**：展示已添加的服务商卡片，支持一键从预设添加或新建自定义服务商、配置/更新/清除 Key、拉取或手工管理模型、测试连通；当尚未配置任何服务商时，打开弹窗自动停留在「服务商与密钥」页签并给出 1 分钟快速上手提示。

### 5.5 零门槛首次启动体验（上手示例稿）

- 在 Chrome 版初始化完成后，检测工作区是否完全为空（0 篇稿件且从未初始化过示例标志 `ws_onboarded_v1`）：
  - 自动写入 1 篇简短的「欢迎使用公众号成稿台（示例稿）」（包含标题、一级/二级小节、金句引用、要点列表与引导文案），并设为当前选中稿件。
  - 新用户装完点开图标就能直接体验：**切换多套公众号排版主题 → 预览手机效果 → 一键复制粘贴进公众号编辑器 → 尝试小红书卡片**，全程不需要先填任何 API Key。
  - 用户删掉示例稿后不会再次自动重新生成。

### 5.6 工作区 `.zip` 备份与恢复（`chrome/backup.js`）

- 入口位于「设置」弹窗中的「工作区备份与恢复」区块（仅 `hostKind === 'chrome'` 显示）。
- **导出备份（`.zip`）**：
  - 复用仓库现有纯 JS `client/zip.js`（`createZip`），把 VFS `/workspace` 下全部稿件、备稿、图库、封面、插图、自定义风格、排期、复盘与非密钥设置打成 `wechat-studio-backup-YYYYMMDD-HHmm.zip` 触发浏览器下载。
  - **密钥与服务商元数据语义（*工程决策*）**：
    - 默认（不含密钥）导出时：剥离 `settings.json` 中的敏感密钥字段（朱雀 Key、各生图商 Key、Cloudinary Secret、公众号 AppSecret），**同时在备份内附带脱敏的 `providers.json`**（保留服务商 `id`、`name`、`preset`、`baseUrl`、`models`、`enabled`，剥离 `apiKey`），确保跨浏览器迁移后 `settings.json` 中的 `model` 和 `modelSlots` 槽位映射不断链，用户只需重填 API Key 即可恢复完整路由。
    - 提供显式未勾选的复选框「同时包含 API 密钥（仅用于个人换机迁移，请妥善保管）」，勾选并二次确认后连同 `settings.json` 密钥与含 Key 的 `providers.json` 一并写入，并在 `backup-manifest.json` 标记 `includesSecrets: true`。
- **导入恢复（`.zip`）**：
  - 复用 `chrome/zip-reader.js`（同时服务 `.docx` 导入的纯浏览器 ZIP 读取器，支持 STORE 与 DEFLATE `DecompressionStream('deflate-raw')`），校验 `backup-manifest.json` 格式版本、路径白名单与防路径穿越、以及单文件与总解压体积上限。
  - 校验全部通过后，在 `navigator.locks` 写锁内执行恢复（校验失败时中止操作，**不破坏当前已有工作区数据**）：
    - **恢复不含密钥的备份到已有工作区（*工程决策*）**：更新 `/workspace` 稿件与资产，**自动保留本机 `settings.json` 中已配置的敏感密钥**（不清空已有朱雀/生图/图床/公众号 Key），也不清空 `chrome.storage.local` 里的文本模型 Key；对脱敏的 `providers.json` 按服务商 `id` 补齐本地缺失的服务商结构并保留本机已有 Key。
    - **恢复包含密钥的备份（*工程决策*）**：导入确认弹窗明确列出备份包含的密钥项并经用户确认后，以备份中的密钥覆盖对应 `settings.json` 字段；`ws_llm_providers_v1` 按服务商 `id` 合并（备份内同 ID 服务商覆盖本地配置与 Key，本地额外新增的独立服务商予以保留）。
  - 恢复完成后通过 `BroadcastChannel` 广播同步并刷新全站状态。

### 5.7 前端宿主隔离与零回归保证

- `client/runtime.js`：`setHostKind` 支持 `'dsh' | 'antigravity' | 'chrome'`（默认仍为 `'dsh'`）。
- 仅在 `getHostKind() === 'chrome'` 时启用以下最小增量分支：
  1. 模型弹窗入口：渲染 `<ChromeModelDialog />`（DSH 仍走 `<DshModelDialog />`，Antigravity 仍走 `<AgyModelDialog />`）。
  2. 设置弹窗：隐藏「ChatGPT 订阅 OAuth」生图渠道（不支持本地 1455 回调），新增「工作区备份与恢复（导出/导入 `.zip`）」与「存储占用概览」区块；隐藏仅适用于 npm/CLI 的终端升级命令提示。
  3. 「风格与技能」页（`client/skills-page.jsx`）：保留全部可视化定制能力（写作风格提炼向导、自定义封面/插图风格向导、复盘规则写回）与 10 项内置技能状态查看，隐藏底部“放同名文件到本地磁盘目录 + 复制路径”的提示，替换为提示用户通过上方风格向导与数据复盘自动定制；v1.0 不新增内置 `.md` 源码手工编辑器。
  4. 顶部/报错文案：未配置文本模型时的提示直接引导打开「AI 模型 → 服务商与密钥」，不提及 DeepSeek Harness 或 Antigravity。
  5. 下载与外链：浏览器原生 `<a>` 下载与 `target="_blank"` 外链天然有效，无需 Antigravity 沙箱中转；侧边栏模式下在顶栏提供一个小按钮「新标签页打开」。
- DSH 与 Antigravity 的所有代码路径、CSS 与构建产物均保持零变更。

### 5.8 打包与测试验证策略

- **构建脚本（`scripts/build-chrome.mjs` + `package.json` 新增 `build:chrome`）**：
  1. 扫描 `skills/` 下全部文本/Markdown 资源生成虚拟内嵌清单。
  2. 使用 esbuild 打出三个 browser 产物：
     - `dist-chrome/studio.js`（React 工作台 + `src/host.js` + `chrome/shims/*` + `chrome/providers.js` + `chrome/backup.js` + `chrome/layout-csp.js`）
     - `dist-chrome/layout-preview.js`（公众号排版预览 `srcDoc` iframe 外置交互脚本，零内联脚本合规）
     - `dist-chrome/background.js`（MV3 Service Worker：入口点击、右键侧边栏、9 条只读媒体路由代理 + IndexedDB VFS 读模块）
  3. 生成 `dist-chrome/manifest.json`、`dist-chrome/studio.html`、`dist-chrome/sidepanel.html` 及 PNG 图标（16/32/48/128）。
  4. 可选参数 `--zip` 直接产出可提交 Chrome Web Store / Edge Add-ons 的 `dist-chrome.zip`，并执行打包自检（校验 `manifest.json` 字段合法性、禁止 `<all_urls>`、禁止遗留未替换的 `node:` import、体积上限检查）。
- **测试覆盖**：
  1. **VFS 单元测试**：同一套用例在两个后端上各跑一遍——内存后端，以及基于 `fake-indexeddb`（仅 `devDependencies`）的**真实 IndexedDB 后端代码路径**，覆盖文件/目录/原子重命名/错误码/锁语义，避免生产后端只靠手工验收。
  2. **适配层单元测试**：`localStorage` 任务租约（双实例互斥、过期回收、`pagehide` 释放）、`fetch` 适配器（`manual` 重定向改 `follow` 后终点公网校验、未授权 origin 抛 `HOST_PERMISSION_REQUIRED`）、示例稿并发只种一篇、`import.meta.url` 定值后三处内置技能路径。
  3. **Chrome 端到端后端集成测试**：在 `node:test` 下用同一套 shims + `createHandler` 跑通创建稿件、排版预览、备稿、图库、多服务商 + 4 槽位模型切换、工作区 `.zip` 导出再导入全链路、以及 9 条 SW 媒体代理路由的响应头与内容。
  4. **全量回归门禁**：每次提交前必须通过 `npm test`、`npm run build`、`npm run build:antigravity`、`npm run build:chrome`、`npm run check:package`、`npm run smoke:package`。
  5. **真实 Chrome 手工验收清单**：以「加载已解压的扩展程序」加载 `dist-chrome/`，覆盖首次打开示例稿（标签页与侧边栏同时首开只出一篇）、主标签页生成封面时侧边栏对同稿再点生成应提示「另一个窗口」占用、推送含 302 外链图的草稿成功、排版预览与一键复制、添加多服务商并分槽位调用、动态申请自定义域名权限、生图/封面/插图/图库图片渲染与下载、侧边栏与主标签页双开同步、`.zip` 备份清空重装后完整恢复。

---

## 6. 留给实现者自行决断的细节（Left to Builder）

以下工程细节不影响产品范围与用户契约，由实现阶段按最佳实践自行敲定：
- IndexedDB VFS 的事务批处理优化、内存缓存策略及 `chrome/shims/` 的具体文件拆分粒度。
- 同步 `zlib`（`inflateSync`/`deflateSync`）与 `Buffer` 的具体轻量实现方式（纯手写或引入 MIT 零依赖 devDep 如 `fflate` / `buffer`），只要通过体积检查、无运行时 npm 依赖、且 `pngjs`/`jpeg-js`/`wechat.js` 行为完全通过测试即可。
- 图标 PNG 资源的生成方式（由 `icon.svg` 离线转换提交或构建期生成）。
- 「欢迎使用公众号成稿台（示例稿）」的具体示例正文措辞与排版默认主题选择。
- 侧边栏（`sidepanel.html`）窄屏下的局部 CSS 微调细节。
