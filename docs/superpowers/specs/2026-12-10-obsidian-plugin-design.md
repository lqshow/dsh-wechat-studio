# 公众号成稿台 Obsidian 插件（v1.0：排版复制）设计文档

- 日期：2026-12-10
- 分支：`docs/obsidian-plugin`（基于 `origin/main` `30c1600`，已含 Chrome 扩展）
- 状态：待评审

---

## 1. 背景与目的

一批公众号作者本来就在 Obsidian 里写稿。他们现在最费劲的一步是**排版和复制进公众号**：要么把稿子搬进成稿台，要么用别的排版工具反复粘贴。

本插件让他们**不离开 Obsidian**：打开一篇笔记，在侧边面板看到公众号排版预览，一键复制进公众号后台，或者推进草稿箱。

成稿台现有的排版引擎（`src/layout.js` + `vendor/layout/`）是纯 JS，不读写文件，也不调用大模型。插件直接复用它，所以排版效果和 DSH、Antigravity、CLI、Chrome 各端一致。

## 2. 目标 / 非目标 / 反目标

### 目标（v1.0）
1. **笔记就是稿子**：直接作用于当前打开的 Markdown 笔记，插件不另存稿件，也不改动正文。
2. **面板实时预览**：右侧面板显示公众号排版预览，可切换全部风格（15 种）和配色（15 种 + 自定义色）。笔记编辑后预览自动刷新（防抖）。
3. **识别 Obsidian 写法**：排版前先把 Obsidian 特有写法转换成引擎认识的标准 Markdown（见 5.3）。
4. **一键复制富文本**：复制结果粘进公众号编辑器后版式不走样。
5. **三档本机图片处理**（见 5.4）：配了 Cloudinary 就自动上传；配了公众号 AppID/AppSecret 就多一个「推送到草稿箱」；两样都没配也能复制，但会明确提醒哪几张图需要手动补传。
6. **零配置即可用**：不填任何密钥也能预览，也能复制纯网络图片的稿子。
7. **每篇记住自己的版式**：风格和配色写进笔记的 frontmatter，下次打开自动套用。

### 非目标（v1.0 不做，以后按需加）
- 朱雀质检、按段改稿、起标题、封面和插图生成、一稿多发、SVG 动画卡、横幅、关注卡片。这些要大模型或 API Key，也不在本次要解决的痛点上。
- 手机版 Obsidian（没有 Node，往公众号复制也是在电脑上做）。`manifest.json` 设为 `isDesktopOnly: true`。
- PicGo 或其他图床、S3/OSS。Cloudinary 以外的图床等有用户要了再加。
- 和 `~/.dsh/wechat-studio/` 数据目录互通，也不读成稿台的设置。
- 嵌入笔记 `![[另一篇笔记]]` 的展开、Mermaid、数学公式、Dataview。

### 反目标（技术上可行也不能发生）
1. **改坏用户笔记**：插件绝不改动正文。唯一的写操作是更新 frontmatter 里自己的几个字段，必须走 `app.fileManager.processFrontMatter`。
2. **悄悄丢图**：复制或推送出去的内容里如果有公众号拉不到的图片，必须在复制前明确告诉用户。不能复制成功了，粘进去却缺图。
3. **影响现有宿主**：DSH、Antigravity、CLI、Chrome 的构建产物和行为不变，现有测试全部通过。
4. **密钥被同步**：插件设置存在 vault 的 `.obsidian/plugins/<id>/data.json` 里，会跟着 vault 被 git、iCloud 或 Obsidian Sync 同步。密钥的存法见 5.6，不能在用户不知情时明文入库。

## 3. 约束

- **目录与构建隔离**：插件专属代码放 `obsidian/`；构建脚本 `scripts/build-obsidian.mjs`，命令 `npm run build:obsidian`，输出 `dist-obsidian/`（`main.js`、`manifest.json`、`styles.css`）。`dist-obsidian/` 进 `.gitignore`，不进 npm 包的 `files`。做法照搬 `build:chrome`。
- **零新增运行时依赖**：`obsidian` 类型包只进 `devDependencies`，由 esbuild 标为 external。
- **运行环境**：Obsidian 桌面版（Electron）。可用 Node 内置模块，`crypto`、`zlib`、`net` 标为 external，不打包。最低版本取插件 API 实际用到的版本，由实现时确定。
- **联网走 `requestUrl`**：渲染进程里的 `fetch` 受跨域限制，公众号接口不允许跨域，所以一律用 Obsidian 的 `requestUrl`。`src/cloudinary.js`、`src/wechat.js` 已支持注入 `fetchImpl`，插件提供一个基于 `requestUrl` 的适配器（含 multipart 表单编码，因为 `requestUrl` 不接受 `FormData`）。
- **社区插件审核**：不远程加载代码；README 写明会联网的场景（Cloudinary 上传、公众号接口），且只在用户主动点按钮时才联网；不收集任何数据。

## 4. 方案对比（已选定方案 1）

| 方案 | 做法 | 取舍 |
| --- | --- | --- |
| **1. 轻量插件（选定）** | 只打包排版引擎、Obsidian 写法转换和图片处理，面板用 Obsidian 原生界面 | 包小（排版引擎约 370 KB）、容易过审、和现有宿主互不影响。代价：预览外围的工具栏要新写，成稿台的 React 设置界面用不上 |
| 2. 整个成稿台搬进插件 | 插件里跑 `src/host.js` 的 `createHandler` 和 React 前端，数据存 `~/.dsh` | 以后加质检、改稿最省事，但现在太重，而且稿件会有两份，和用户在 Obsidian 写稿的习惯冲突 |
| 3. 插件只当遥控器 | 插件调用本机的 `wechat-studio` CLI 来排版 | 插件最薄，但用户必须先装 Node 和 CLI，门槛太高 |

**选方案 1 的原因**：用户要解决的只是「排版加复制」这一步，需求做小做顺最有价值。以后需要质检、改稿时，再按需从 `src/` 引入模块，比如 `src/zhuque.js`。

## 5. 详细设计

### 5.1 入口与界面

- 命令面板：「打开公众号排版预览」「复制到公众号」「推送到公众号草稿箱」（未配置公众号凭证时不显示）。
- 左侧功能区图标：打开或聚焦预览面板。
- 预览面板是一个 `ItemView`，默认开在右侧栏，跟随当前活动的 Markdown 笔记切换。

```
┌ 预览面板 ─────────────────────────────┐
│ 风格 [杂志 ▾]  配色 [● 品牌橙 ▾]       │
│ ┌───────────────────────────────────┐ │
│ │      公众号排版预览（iframe）      │ │
│ │      本机图片角标：⚠ 需补传         │ │
│ └───────────────────────────────────┘ │
│ ⚠ 3 张本机图片：配置图床可自动上传     │
│ [复制到公众号]  [推送草稿箱]           │
└───────────────────────────────────────┘
```

### 5.2 预览渲染

- **我的选择**：用 `renderPage` 渲染完整预览页，放进 iframe（`srcdoc`）。这样直接复用引擎自带的风格和配色切换、复制逻辑和 `window.studioLayout` 接口（`info`、`select`、`content`）。插件用 CSS 隐藏页面里自带的复制按钮，复制统一由面板底部的按钮来做（因为要先处理图片，见 5.4）。
- 如果 Obsidian 的 iframe 环境不允许内联脚本，就沿用 Chrome 扩展已有的 `chrome/layout-csp.js` 和 `chrome/layout-preview.js`，把内联脚本改成外部脚本。实现时先验证哪条路可行。
- 用户在预览里切换风格或配色时，插件读取 `studioLayout.info()` 拿到新值，写回 frontmatter（见 5.5）。

### 5.3 Obsidian 写法转换（纯函数，`obsidian/convert.js`）

输入是笔记原文加一个解析附件路径的函数，输出是标准 Markdown 加一份图片清单。

| Obsidian 写法 | 转换为 |
| --- | --- |
| frontmatter | 去掉（只读取插件自己的字段） |
| `![[图.png]]`、`![[图.png\|300]]` | `![](<本地图片标记>)`，用 `app.metadataCache.getFirstLinkpathDest` 解析成 vault 内文件；宽度参数 v1 忽略 |
| `![说明](相对路径.png)` | 同上，按笔记所在目录解析 |
| `![](https://…)` | 原样保留 |
| `[[笔记]]`、`[[笔记\|别名]]` | 纯文本（显示别名或笔记名） |
| `![[某笔记]]`（嵌入笔记） | 去掉，并在面板提示「嵌入笔记暂不支持」 |
| `> [!note] 标题` callout | **保留 `[!kind]` 交给引擎**（引擎已原生支持，`vendor/layout/layout.js:1810`）：NOTE/TIP/WARN/TLDR 排成带标签提示框，QUOTE 排成金句。插件只做类型映射：info→NOTE，hint/success/check/done→TIP，warning/caution/attention/danger/error/bug/failure→WARN，abstract/summary→TLDR，quote/cite→QUOTE，其余原样交给引擎。去掉折叠标记 `[!note]-` / `[!note]+` 里的 `-`、`+`。`[!kind]` 后面的标题文字由引擎当作正文首行，v1 接受这一点 |
| `%%注释%%` | 去掉 |
| 正文一级标题 `# 标题` | 原样保留。引擎把第一个 H1 当文章标题，不排进正文（`layout.js:1790`），所以复制出去的正文天然不带标题 |
| `==高亮==` | 先确认引擎是否支持；不支持就转成加粗 |
| 行内标签 `#tag` | v1 原样保留，由实现时评估是否去掉 |

图片清单里每一项记录：vault 内路径、文件内容哈希，以及类型（`remote` 网络图 / `local` 本机图 / `missing` 找不到的图）。

### 5.4 三档图片处理

预览时，本机图片用 `app.vault.getResourcePath` 转成 Obsidian 内部地址显示，并在角上标出「需补传」。复制或推送时按下面三档处理：

1. **配置了 Cloudinary**：复制前把本机图逐张上传（复用 `src/cloudinary.js` 的 `uploadLocalImage`，它按内容哈希生成 `public_id` 且 `overwrite=false`，重复上传等于直接拿到已有地址），再把 HTML 里的本机图地址替换成上传后的地址，然后写入剪贴板。笔记原文不改。插件在设置里缓存「哈希 → 地址」，避免每次复制都发请求。单张超过 10 MB 或格式不支持时，报出是哪一张。
2. **配置了公众号 AppID/AppSecret**：显示「推送到草稿箱」。用 `renderWechatHtml` 生成正文片段，复用 `src/wechat.js` 的 `pushWechatDraft`（它内部用 `uploadimg` 把正文图片换成公众号地址）。这里本机图要先转成它能读的形式：直接给 buffer，或先走第 1 档上传后再推，具体接法由实现时决定。标题取 frontmatter 的 `title`，没有就取文件名；封面取 frontmatter 的 `wechat-cover`（vault 内图片），没有就用 `pushWechatDraft` 自带的占位图并提示。公众号接口要求调用方的 IP 在白名单里，设置页需写明这点，并把接口返回的错误原样转成中文提示（`friendlyWechatError` 已有）。
**网络图片**（`https://` 且不是 `mmbiz.qpic.cn`）：不拦截、不上传。公众号粘贴时会自动转存，失败的少数需要手动重传。面板里沿用引擎自查报告的那句提示即可，不弹确认框（大多数稿子都有网络图，每次都弹太打扰）。确认框只针对本机图和 `missing` 图。

3. **两样都没配**：复制照常进行。复制前如果发现有本机图，先弹确认：「有 N 张本机图片，粘贴后需要在公众号后台手动补传」，列出文件名，然后「仍然复制」或「去配置图床」。`missing` 的图同样列出。

剪贴板同时写入 `text/html` 和 `text/plain`。用 `navigator.clipboard.write` 还是 Electron 的 `clipboard.write`，由实现时以粘进公众号后台的实测结果为准。

### 5.5 frontmatter 字段

插件只读写以下字段，都带 `wechat-` 前缀以免和用户自己的字段冲突：

| 字段 | 用途 |
| --- | --- |
| `wechat-style` | 风格 ID（`std`、`mag`…），非法值忽略 |
| `wechat-theme` | 配色 ID 或 `custom` |
| `wechat-color` | 自定义色 `#RRGGBB`（仅 `custom` 时） |
| `wechat-cover` | 推草稿用的封面图（vault 内路径或 wikilink） |
| `title` | 只读；推草稿时作标题。优先级：frontmatter `title` > 正文第一个 H1 > 文件名（去掉 `.md`） |

读取规则沿用 `resolveLayoutPreferences`：笔记里写了就用笔记的，否则用插件设置里的默认值。

### 5.6 设置页

- 默认风格和配色。
- 品牌署名和标语（对应引擎的 `brandAuthor` 和 `brandSlogan`；空着就不显示）。
- Cloudinary：cloud name、API Key、API Secret，带一个「测试上传」按钮。
- 公众号：AppID、AppSecret、作者名，带一个「验证凭证」按钮（`verifyCredentials`），并说明需要把 IP 加入白名单。
- **密钥存放**：优先用 Obsidian 提供的密钥存储能力（如果最低版本支持）；不支持就存进 `data.json`，并在设置页醒目提示「该文件会随 vault 同步，请勿把 vault 公开」。具体用哪种由实现时确认。

### 5.7 代码复用与新增

| 复用（不改动） | 新增（`obsidian/`） |
| --- | --- |
| `src/layout.js`、`vendor/layout/*`、`src/custom-theme.js`、`src/end-mark.js`、`src/image-frame.js`、`src/gallery.js`、`src/video-card.js` | `main.js`（插件入口、命令、设置） |
| `src/cloudinary.js`（`uploadLocalImage`、`detectImageFormat`） | `preview-view.js`（ItemView、iframe、工具栏） |
| `src/wechat.js`（`pushWechatDraft`、`verifyCredentials`、`friendlyWechatError`）、`src/wechat-meta.js`、`src/image-meta.js` | `convert.js`（Obsidian 写法转换，纯函数） |
| （可能）`chrome/layout-csp.js`、`chrome/layout-preview.js` | `images.js`（图片清单、上传、地址替换） |
| | `request-adapter.js`（`requestUrl` → fetch 接口适配，含 multipart） |
| | `scripts/build-obsidian.mjs`、`obsidian/manifest.json` |

如果需要改动 `src/` 里的复用模块，只允许向后兼容的小改动（比如新增可选参数），并且现有测试必须全部通过。

### 5.8 测试

- `convert.js`：表格里的每种写法各有单测，另加一篇混合写法的「真实笔记」快照测试。
- `images.js`：三档分支各自的单测，上传和推送用假的 `fetchImpl`。
- `request-adapter.js`：multipart 编码、错误状态码、超时。
- 并入现有 `npm test`。Obsidian API 用一个最小的假对象代替，不依赖真实的 Obsidian 运行环境。
- 手动验收：在真实 Obsidian 里打开一篇含网络图、本机图和 callout 的笔记，分别在三档配置下复制，粘进公众号后台检查版式和图片。

## 6. 留给实现时决定的事项

- iframe 内联脚本能否直接运行，还是要用 Chrome 的 CSP 版本（5.2）。
- 剪贴板写入用哪个接口（5.4）。
- 推草稿时本机图怎么交给 `pushWechatDraft`（5.4 第 2 档）。
- 密钥存储方式和最低 Obsidian 版本（5.6）。
- `==高亮==` 和 `#tag` 的具体处理（5.3）。
- 插件 ID 和名称（不能包含 "obsidian"），以及发布到社区插件市场的仓库形式。
