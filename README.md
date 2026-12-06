<div align="center">
  <br>
  <h1>公众号成稿台</h1>
  <p><strong>把已有 Markdown，做成可以发布的公众号文章。</strong></p>
  <p>备稿攒料 · 按段改稿 · 朱雀质检 · 封面与插图 · SVG 动画卡 · 排版 · 小红书图文 · 排期 · 复盘</p>
  <p>
    <a href="#从-markdown-到复盘">工作流</a> ·
    <a href="#快速开始">快速安装</a> ·
    <a href="#走进工作台">功能导览</a> ·
    <a href="#cli-与外部-agent">CLI 与 Agent</a> ·
    <a href="#深入使用">配置与数据</a> ·
    <a href="#开发">开发</a>
  </p>
  <p>
    <img alt="DeepSeek Harness 0.2.x" src="https://img.shields.io/badge/DeepSeek%20Harness-0.2.x-111?style=flat-square">
    <img alt="Antigravity Plugin" src="https://img.shields.io/badge/Antigravity-MCP%20App-111?style=flat-square">
    <img alt="桌面版与网页版" src="https://img.shields.io/badge/%E6%A1%8C%E9%9D%A2%E7%89%88-%E7%BD%91%E9%A1%B5%E7%89%88-111?style=flat-square">
    <a href="LICENSE"><img alt="MIT 开源" src="https://img.shields.io/badge/MIT-%E5%BC%80%E6%BA%90-111?style=flat-square"></a>
  </p>
</div>

<br>

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/hero.webp" alt="公众号成稿台：从写稿到复盘，一个工作台完成" width="100%">

<br>

> 从一条零散灵感或一份已有 Markdown 开始。备稿、稿子、图片、排版、发布计划和真实表现，都留在同一个工作台里。

## 从 Markdown 到复盘

不是互不相干的小工具，而是一条连续的成稿路径：先在「备稿」随手记纸条、建选题袋/商单袋并占好排期，再升格或导入 `.md` / `.markdown` 进入稿面，按段修改并检查文字，完成封面、正文配图和排版，顺手派生小红书图文或平台串推，最后安排发布、导入后台数据复盘。

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/workflow.gif" alt="导入 Markdown 稿件，按段改稿与质检，完成配图和排版，最后排期发布并复盘数据" width="100%">

<p align="center">
  <sub>稿面负责内容，配图负责视觉，排期负责行动，复盘负责下一次改进。</sub>
</p>

## 快速开始

同时支持 **DeepSeek Harness（DSH）**、**Antigravity（MCP App 插件）** 以及独立 **CLI** 三种入口，默认共享同一份本地数据目录 `~/.dsh/wechat-studio/`（支持跨进程互斥锁，切换入口无缝衔接）。

### 方式一：DeepSeek Harness

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的「插件」→「添加插件」中输入 **`dsh-wechat-studio`**，点击安装。完成后，从宿主侧栏打开「公众号成稿台」。

<p align="center">
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/install.webp" alt="在 DeepSeek Harness 的添加插件窗口中输入 dsh-wechat-studio" width="720">
</p>

也可以使用命令行：

<table>
<tr>
<td width="50%" valign="top">

**桌面版**

```bash
dsh plugin --profile desktop add dsh-wechat-studio
```

安装前完全退出 DeepSeek Harness，安装后重新打开。

</td>
<td width="50%" valign="top">

**网页版**

```bash
dsh plugin --profile web add dsh-wechat-studio
```

安装后重启 `dsh web`。

</td>
</tr>
</table>

需要 DeepSeek Harness `>=0.2.1-rc.5 <0.3.0`。排版引擎和封面裁切都是内置的纯 JS 实现，不需要另装 Python 等运行环境，Windows / macOS / Linux 均可用。终端里没有 `dsh` 时，可先在桌面版菜单中选择「管理 dsh 命令」。

### 方式二：Antigravity（原生 MCP App，免额外文本 API Key）

已内置 Antigravity 插件清单（`.antigravity-plugin/plugin.json`）与零外部依赖的 MCP App 服务（`wechat-studio_app`），支持在 Antigravity 侧边栏与全屏画布中完整运行工作台。直接运行一条命令即可从 GitHub 安装（需要 Node.js 20+）：

```bash
agy plugin install https://github.com/lqshow/dsh-wechat-studio
```

如从本地开发目录调试，也可以运行 `agy plugin install "$PWD"` 或把仓库软链到 `~/.gemini/config/plugins/wechat-studio`。安装并重启 Antigravity 后，在对话里直接说：

> 打开公众号成稿台

- **零额外文本 API Key（默认）**：直接复用你 Antigravity 订阅账号里的模型完成写稿、改段、标题、横幅、副标题、去 AI 味、个人写作风格分析/试写、自定义封面/插图风格拆解与样图构思、备稿提炼/聚拢、SVG 动画卡、串推以及小红书两阶段渐进出图，生成结果自动写回画布。检测到本机已装 `agy` CLI 时，全屏视图点按钮自动一键后台直跑，免复制粘贴，并支持在右上角切换订阅模型。
- **可选面板直连 API**：如需在画布内使用自有 OpenAI 兼容 API（Gemini / DeepSeek / OpenRouter / OpenAI），可在面板右上角单独配置，仅保存在 Antigravity 专属目录，不读取也不影响 DSH 的模型设置。
- **数据共享与按需隔离**：默认与 DSH / CLI 实时共享 `~/.dsh/wechat-studio/`（选稿焦点独立，不互相覆盖）；如需独立目录，设置环境变量 `WECHAT_STUDIO_DATA_DIR` 即可。

<details>
<summary><strong>从源码安装、独立预览与卸载</strong></summary>

### 从源码安装

需要 Node.js 20 或更高版本。

```bash
git clone https://github.com/lqshow/dsh-wechat-studio.git
cd dsh-wechat-studio
npm ci
npm run build
npm run build:antigravity
dsh plugin --profile desktop add "$PWD"
```

网页版把最后一条命令中的 `desktop` 换成 `web`；Antigravity 则运行 `agy plugin install "$PWD"`。

### 独立预览

```bash
npm ci
npm run build
npm run dev
```

打开 [本地预览](http://127.0.0.1:4173)。预览使用模拟宿主和固定的模型回复，数据保存在仓库的 `.dev/` 下。

### 卸载

```bash
# DeepSeek Harness 桌面版
dsh plugin --profile desktop remove dsh-wechat-studio

# Antigravity
agy plugin uninstall wechat-studio
```

</details>

## 走进工作台

### 00 · 备稿

**动笔之前，把零散灵感、商单约束和排期占位拢在手边。**

「备稿」位于左侧栏首位（`备稿 → 稿面 → 排期 → 复盘 → 技能`；插件启动默认仍进入「稿面」，不打断原有习惯）。在任意页面都可按 **`⌘J`**（macOS）或 **`Alt+Shift+J`**（Windows / Linux / macOS 备选）呼出全局速记浮窗，关闭后自动恢复原编辑焦点与选区。

- **纸条 × 选题袋**：左栏是按交稿日排序的选题袋，右栏上方是速记框、下方是纸条列表。速记框支持直接打字、`⌘V` 粘贴截图、拖拽图片或贴链接，可在「放进 …」下拉里直接投到某个活跃选题袋；纸条支持拖拽入袋、菜单归入，或多选合并为新选题袋 / 直接放上稿面。
- **商单轻量化闭环**：普通选题与商单共用同一容器，开启「商单」后展开甲方要点卡（合作方、核心卖点、必带信息、禁忌红线）。设置目标日期后会在「排期」显示虚线占位卡；升格成稿后自动转为当日 20:00 的实心排期卡，「稿面」侧栏自动挂载只读「原备料袋」参照卡，「发布防踩坑体检」也会自动核对必带信息与禁忌红线。
- **双轨成稿出口**：站内支持「✦ AI 带料放上稿面」或「开空白稿面（挂此袋）」；习惯在 Obsidian / 飞书 / Claude Code 等外部工具写作时，可一键「复制备料单」（确定性 Markdown），写完后直接「拖入 `.md` 原地成稿」（自动绑定原袋、继承排期，并在配置图床时自动转存飞书图与本地 `prep-assets/` 图片）。
- 商单「贴甲方原文提炼」支持粘贴文字，也可以导入 PDF 或 Word（`.docx`）。文件在本地提取文字，导入内容追加到原文框，核对后再点「开始提炼」。单文件最多 10 MB，PDF 最多 100 页，原文合计最多 20,000 字。扫描件请先做 OCR。
- **按需 AI 与 100% 离线可用**：仅三个显式按钮按需调用模型——**「✦ 贴甲方原文提炼」**（抽取甲方要点与建议日期）、**「✦ 理出可写角度」**（自由纸条 ≥ 5 条时对碎片做聚类建议）与**「✦ AI 带料放上稿面」**；其余速记、归袋、拖拽、排期占位、复制备料单、拖入 `.md` 成稿、空白稿面写作与商单体检全部 100% 本地确定性运行，离线或未配置模型也能完整使用。

> **稿面首页**：打开就是今天的一句话（比如「今天 23:30 有一篇要发，还有 2 件事等你处理。」）和最多 6 条待办，点一下直达。下面是一张「继续写」卡片和三个页签：进行中（已排期在上、在写在下；同名稿和它的副本收成一行，点「另有 N 篇」展开；7 天没动过的草稿收进默认折叠的「更早的草稿」，有标红的始终留在上面）、已发布（按月归拢，可折叠，导入复盘数据后每行会显示阅读量）、已归档。再次给副本创建副本时，标题会按「（副本 2）」「（副本 3）」顺延，不再叠加「（副本）」。

> **复盘回流**：在复盘里记下「下一篇试什么」并关联稿件后，打开那篇稿件，侧栏「文章」页签顶部会出现「本篇带着什么」卡片，列出这篇要试的改法、以前下过「值得再试」或「到此为止」结论的改法，以及同题材里读得最好的一篇的开头。点「改稿时带上」会把改法填进左侧对话输入框，由你自己发送。

### 01 · 改稿

**改你指定的段落，而不是把整篇重来。**

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/writing.webp" alt="成稿工作区：左侧对话改稿，中间编辑正文，右侧选择标题" width="100%">

<table>
<tr>
<td width="33%" valign="top">
<strong>导入，接着写</strong><br>
支持已有的 .md / .markdown 稿件。正文可直接编辑，也可以告诉左侧助手改哪一段、怎么改。
</td>
<td width="33%" valign="top">
<strong>一张稿面，集中处理</strong><br>
标题候选、正文目录和插入格式都在同一张稿面上，不必在多个工具之间来回切换。
</td>
<td width="33%" valign="top">
<strong>每一步都能回头</strong><br>
未保存文字在本机暂存，支持版本对比、撤销和恢复；审稿版也可以覆盖回原稿。
</td>
</tr>
</table>

### 02 · 质检

**问题落到段落，改动经过你确认。**

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/quality.webp" alt="朱雀质检：正文标红、纸边批注、待处理队列和改写操作" width="100%">

通过 API 在线检测，或导入朱雀 PDF 报告。待处理段落会出现在纸边批注和右侧队列里，点一下就能定位；支持单段改写和批量处理，每处修改都能看差异、保留原文或恢复上一版。

同页上方内置零成本的**「发布防踩坑体检」**：本地即时检查飞书临时图、本地/base64 图、未填占位与空标题/超 64 字标题等阻断项，并对 33–64 字标题（草稿箱推送超出 32 字将截断）、商单外链、手机端文字墙、视觉节奏、诱导分享/极限词、关联商单袋的必带信息/禁忌红线，以及你在「设置 → 发布体检」中配置的自定义词给出提醒（点击条目可定位到段落；风险词检查仅供人工复核，不代表微信官方审核结论）。

### 03 · 视觉

**封面、插图、动画卡，最后进入同一套排版。**

<table>
<tr>
<td width="50%" valign="top">
<h4>封面与正文插图</h4>
<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/cover-inline.webp" alt="封面生成历史与当前封面，右侧可见正文插图和动画卡工具" width="100%">
<p>六套内置封面风格，生成结果留在历史里，可查看提示词、下载或重新选用。正文插图先分析位置，再由你决定生成和插入；确认前不改正文。</p>
</td>
<td width="50%" valign="top">
<h4>SVG 动画卡</h4>
<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/svg-cards.webp" alt="正文中的 SVG 动画卡和右侧候选生成工具" width="100%">
<p>概念、步骤、拆解、对比、表格、柱状图、时间线和手机演示，八种卡型根据选中的段落生成。标题与条目可编辑，确认效果后才进入正文。</p>
</td>
</tr>
</table>

<br>

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/layout.webp" alt="公众号排版预览，包含正文风格、配色、开头横幅和复制全文" width="100%">

10 套正文风格、15 套配色，加上开头横幅和文末关注卡；正文插图与动画卡也会进入同一份排版。点击「复制全文到公众号」即可粘贴到编辑器，自查报告会提示外部图片、视频占位等需要人工确认的项目。

#### 图库与暗房画布

按文章把所有封面、正文插图、正文图片与独立素材收在一页，以暗房印样（contact sheet）形式等高成行、按版本链叠放；点标题或图片可直接跳回对应文章与段落，失效外链会以朱砂框标出。

- **独立生图与上传**：支持文生图与图生图（四档画幅：封面 2.35:1 / 插图 16:9 / 方图 1:1 / 竖图 3:4，可选插图画风，单次 1–4 张），也支持拖入或粘贴本地 PNG / JPEG 到「散页」；生成后可留在散页，或预选绑定到封面候选、指定插图段落或备稿选题袋。
- **全屏暗房画布**：提供「标注」（框选、箭头、自动编号、内联文字，原图底图与可编辑图层分离存储，最多 200 个图层）、「局部重绘」（画笔/矩形涂抹 mask，内侧羽化回贴，涂抹区外像素与原图逐字节一致）与「整图改写」三种精修方式，生成后支持拖动/键盘前后对比。
- **版本链与「用到文章」**：每次精修都保存为新版本，不覆盖原图；确认满意后在版本栏点击「用到文章」写回对应封面、插图或正文段落（替换正文外链图与已插入正文的插图需在设置中配置 Cloudinary 图床，替换前会做段落并发冲突检查并写入改稿历史，随时可撤销）。

### 04 · 发布

**让每一篇稿子，在日历里有明确的位置。**

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/schedule.webp" alt="排期页：待排稿件和按天排开的一周清单" width="100%">

待排稿件支持搜索和就绪筛选，可以拖拽或按日期、时段排期。一周按天排成清单，今天高亮，过点未确认的稿件留在原位并标红，可拖到翻页箭头上翻周，窄屏时待排坞收成可展开的切换条；标记已发时可补记真实发表时间，重复确认不会覆盖首次记录，也可以更正或撤销。

### 05 · 复盘

**不只看阅读量，也记录下一篇要试什么。**

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/insights.webp" alt="数据复盘：账号指标、每日阅读趋势和流量来源" width="100%">

直接导入微信公众号后台的 XLS，查看账号趋势、用户增长、单篇明细和流量来源。按题材和标题套路比较文章表现，记录下一次要试什么；数据提炼出的写作规则，确认后可以保存为 Skill。

### 06 · 一稿多发

**把打磨好的公众号母稿，直接拆成小红书画布与其他平台形态。**

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/xhs.webp" alt="小红书图文自由设计画布：黑胶杂志风多页卡片网格预览，右侧为图层属性、插图剪裁与结构化文案检查器" width="100%">

<table>
<tr>
<td width="33%" valign="top">
<strong>10 套视觉风格 + 参考图</strong><br>
内置瑞士大字报、复古科技报纸、Monocle 杂志、工业说明书、康奈尔手账、极客代码、极简刊物、独立黑胶封套、山岳插画与 AI 自由定制；可叠加自然语言「设计想法」或上传最多 10 张参考图按页参考，每页版式互不重样。
</td>
<td width="33%" valign="top">
<strong>无限画布与图层精修</strong><br>
1080×1440 画板默认大卡片网格，可切单行、缩放；点选一页或任意图层，右侧面板直接改文字、字号和样式，零成本切换 10 套配色与 6 套背景装饰、绑定母稿或本地截图并无损构图剪裁，也可对单页定向重设计。
</td>
<td width="33%" valign="top">
<strong>2× 高清成图与动图直出</strong><br>
同步生成小红书标题（≤20 字）、正文与标签；静态卡片导出 2160×2880 PNG，含动图配图的卡片自动合成整页 GIF（控制在 10 MB 以内），支持单张下载或一键打包 <code>.zip</code>。
</td>
</tr>
</table>

同一份母稿还可单向派生另外两种文本形态：

- **通用 Markdown**：零模型调用确定性导出，自动剔除公众号关注引导语、高亮/下划线语法，并将 SVG 动画卡降级为可读列表或表格，支持知乎、掘金和通用博客格式（知乎不重复输出一级标题）。
- **即刻 / X 串推**：结合个人声音与平台技能提炼 3～15 条独立成段的串推，代码校验 X 加权字数（≤270）与即刻字数上限，带 1/n 编号一键复制。

派生稿挂在母稿下可独立手改，不进入排期也不自动发布；母稿改动后会提示派生可能过期，手改过的派生稿重新生成前会再次确认。

## CLI 与外部 Agent

**不装 DeepSeek Harness 也能用。** 在完整保留 DSH 插件能力的同时，本仓库提供独立零依赖 CLI `wechat-studio`（需要 Node.js 20+），可供 Claude Code、WorkBuddy、Cursor、Codex 等外部 Agent 或自动化脚本直接调用。

默认与 DSH 插件实时共享 `~/.dsh/wechat-studio/` 数据目录（支持跨进程锁与外部变更检测），也可用 `--data-dir <path>` 隔离运行。

### 在外部 Agent 里直接用（说人话版）

不用自己敲命令，直接把下面这句话发给你的 Agent（Claude Code / WorkBuddy / Cursor / Codex 等）：

> 帮我全局安装 `dsh-wechat-studio`（`npm install -g dsh-wechat-studio`），跑一下 `wechat-studio --version` 确认装好，再读一遍 `wechat-studio --help` 和 `wechat-studio skills --json`；以后我让你排公众号、做小红书图文、做 SVG 动画卡、管个人写作风格或推草稿箱，都直接用 `wechat-studio`（加 `--json`）。

装好以后，不用记任何命令或参数，直接按正常说话提需求就行（Agent 会自己挑对应的子命令去执行）。

**第一次装好，直接让它一条龙试跑：**

> 帮我用公众号成稿台完整跑一遍成稿流程：先按当前生效的写作风格，写一篇 300 字以内的公众号短文（带标题和小节），顺手存进稿件库；再给它配一张大字海报风格的开头横幅，用质感风 + 松柏金排版并加上文末关注卡，导出成 `preview.html`；最后把文里的核心步骤做成一张 3 步流程 SVG 动画卡导出成 `card.html`，跑完把两个文件发我预览。

**日常单点用法：**

- **排版 + 开头横幅 + 关注卡**：「把这篇 `article.md` 排成公众号文章，用质感风配松柏金，开头配一张横幅，文末加上关注卡，导出给我预览。」
- **加一张 SVG 动画卡**：「把我刚才写的三步流程做成一张公众号动画卡，导出给我看看效果。」
- **记住我的作者名和排版偏好**：「以后帮我排版默认用质感风 + 松柏金，作者名写『xxx』，文末标语写『xxx』，帮我保存成默认配置。」
- **一键推到公众号草稿箱**：「先帮我测一下公众号凭证通不通，通了就把这篇 `article.md` 连同 `cover.png` 直接推到草稿箱。」
- **转成小红书图文卡片**：「把这篇 `article.md` 做成一套小红书图文，先列出可选风格让我挑一套，再导出高清卡片和配套文案。」
- **提取个人写作风格**：「读一下我这三篇历史文章，总结出我的写作风格，以后写公众号都按这个风格来。」

如果 Agent 支持导入 Skills，也可以直接把 [skills/wechat-studio-cli/SKILL.md](skills/wechat-studio-cli/SKILL.md) 放进它的 Skills 目录。

### 命令行安装与运行（开发者 / 脚本）

```bash
# 免安装直接运行
npx dsh-wechat-studio --help

# 或全局安装 / 本地源码链接
npm install -g dsh-wechat-studio
# 本地开发目录：npm link
```

### 常用子命令

所有子命令均支持 `--json`（stdout 输出严格单行 JSON）、`<command> --help` 自发现参数，以及 `-` 从标准输入管道读取正文。

| 子命令 | 作用 | 常用示例 |
| --- | --- | --- |
| `prep` | 管理备稿纸条、选题袋/商单袋与外部 Markdown 原地成稿（`list` / `note` / `bag create\|export\|promote`） | `wechat-studio prep bag create "Cursor 2.0 实测" --sponsored --partner "Cursor" --date 2026-11-26 --json` |
| `skills` | 查看当前生效的技能路径（个人覆盖或内置） | `wechat-studio skills --json` |
| `check` | 零成本发布防踩坑体检（媒体/占位/空标题/超 64 字标题阻断；33–64 字标题、外链/文字墙/合规词及 `--bag`/`--article` 商单约束仅提醒不阻断） | `wechat-studio check article.md --bag <bagId> --json` |
| `layout` | 将 Markdown 排成公众号 HTML（支持横幅与关注卡） | `wechat-studio layout article.md --style neo --theme forest --banner banner.json --follow-card --out preview.html --json` |
| `svg-card` | 渲染单张公众号 SMIL 动画 SVG 卡片 | `wechat-studio svg-card svg-steps --title "写作流程" --line "收集素材" --line "起草改稿" --out card.html --json` |
| `detect` | 调用朱雀文本检测并定位标红段落 | `wechat-studio detect article.md --json` |
| `cover` | 生成 2.35:1 封面（支持 `--prompt-only` / `--prompt-file` 零模型 Key 闭环） | `wechat-studio cover article.md --style felt --out cover.png --json` |
| `draft` | 校验公众号凭证并直接推送排版稿件到草稿箱（`verify` / `push`，支持 `--bag`/`--article` 商单体检） | `wechat-studio draft push article.md --article <articleId> --style neo --theme forest --cover cover.png --json` |
| `settings` | 查看或更新工作区配置（作者/标语/默认排版/服务凭证） | `wechat-studio settings set --author "你的名字" --slogan "一句话标语" --json` |
| `style` | 管理个人写作风格（`status` / `analyze` / `preview` / `apply` / `restore`） | `wechat-studio style analyze sample1.md --prompt-only --json` |
| `articles` | 管理共享稿件库（`list` / `get` / `import`） | `cat article.md \| wechat-studio articles import - --json` |
| `insights` | 导入公众号后台 XLS 并汇总复盘指标 | `wechat-studio insights summary --range 30 --json` |
| `derive` | 一稿多发（`markdown` / `thread` / `xhs`；小红书支持 10 套风格、参考图、免额外 Key 的 `apply` 闭环及 `--out-dir` 导出 2× PNG） | `wechat-studio derive xhs article.md --style vinyl --out-dir ./xhs-out --json` |

**备稿与商单体检常用示例：**

```bash
# 查看活跃选题袋与自由纸条（支持 --bags / --notes / --sponsored）
wechat-studio prep list --json

# 随手记一条自由纸条或直接归入指定袋子（支持 - 读 stdin 及 --image 附本地图）
wechat-studio prep note "开头直接拿真实翻车录屏切入" --bag <bagId> --image shot.png --json

# 创建商单袋、导出确定性备料单给外部写作工具、写完后原地升格为正式稿件
wechat-studio prep bag create "Cursor 2.0 实测" --sponsored --partner "Cursor" --date 2026-11-26 \
  --selling-points "多文件重构速度" --must-include "专属试用链接,14天兑换码" --taboo "全网最强" --json
wechat-studio prep bag export <bagId> --out brief.md --json
wechat-studio prep bag promote <bagId> --markdown final.md --operation-id <id> --json

# 带着商单袋或已关联稿件的约束做本地体检 / 推送前预检（--bag 与 --article 互斥）
wechat-studio check final.md --bag <bagId> --json
wechat-studio draft push final.md --article <articleId> --dry-run --json
```

`--operation-id` 可选。重试同一次建稿时，沿用相同的 ID、袋子和 Markdown 内容。

## 深入使用

<details>
<summary><strong>重新导入 Markdown：保留稿面，替换正文</strong></summary>

在「文章 → 更多操作 → 重新导入 Markdown」收回审稿版。先预检保留、移出和新增的正文块；默认只换正文，可选择同时更新标题。

封面、排期、排版配置和改稿聊天保留。覆盖后可在改稿对比查看，或用顶部撤销恢复。

</details>

<details>
<summary><strong>复盘数据：三类报表与写作实验</strong></summary>

在「复盘」中导入微信公众号后台导出的 `.xls` 文件。三类数据可独立查看。

| 导出类型 | 可以查看的内容 |
| --- | --- |
| 数据趋势 | 账号每日阅读与分享、渠道来源、单篇在统计窗口内的阅读人数与占比。 |
| 用户增长 | 每日新关注、取消关注和净增，以及期末累计关注。 |
| 单篇数据明细 | 阅读趋势、渠道、受众分布，以及消息打开比例、完读、停留、分享和新增关注等诊断指标。 |

关联趋势卡片后，可以从对应文章打开单篇明细。关联稿件后，复盘还能引用稿面的封面、标题套路和排版记录。给同类文章标记相同题材后，成绩单可比较发表首日或前 7 天表现；「本期文章」列表会按发表后 7 天和平时比，标出偏低的文章卡在哪一步。

可以从成绩单记录「下一篇试什么」，再关联下一篇稿件。新稿明细导入并关联后，可比较两篇发表后 7 天的表现并记录结论。由数据生成的 Skill 规则提供预览，确认后才写入本地覆盖目录。

阅读人数以对应导出表的统计口径为准。按天累计的指标可能重复计入跨天读者。「近 7 天 / 近 30 天」筛选的是文章发表日期，账号趋势和用户增长各自使用导出表的统计窗口。

</details>

<details>
<summary><strong>按需配置模型、检测、生图与图床</strong></summary>

插件采用 MIT 许可证。模型、检测、生图和图床服务使用你自己的账号及额度，费用按各服务商规则计算。

| 服务 | 用途 | 配置入口 |
| --- | --- | --- |
| DeepSeek Harness 模型 | 改稿、标题、横幅、封面提示词、正文插图建议、风格分析与一稿多发 | 在 DSH 宿主配置模型，然后在插件里选择。 |
| Antigravity 订阅模型 / 自有直连 API | Antigravity 中所有文本协作、风格拆解、小红书与串推 | 默认免额外 Key 直接复用 Antigravity 订阅模型；也可在面板右上角配置自有 OpenAI 兼容 API（与 DSH 隔离）。 |
| 朱雀 API | 在线检测正文 | 在 EdgeOne Makers 的 Models → API Key 创建密钥，在插件「设置 → 朱雀质检」测试并保存。也可直接上传报告 PDF。 |
| 火山方舟 | 生成封面图和正文插图（Doubao Seedream） | 在「设置 → 封面生成」选择提供方为火山方舟，填写 API Key 并选择生图模型。 |
| 阿里云百炼 | 生成封面图和正文插图（通义万相 / 千问图像，仅 PNG） | 在「设置 → 封面生成」选择阿里云百炼，填写中国内地（北京）的 API Key 并选择生图模型。 |
| MiniMax | 生成封面图和正文插图（MiniMax H3 Image / Highspeed，支持 PNG/JPEG 与人物参考图） | 在「设置 → 封面生成」选择 MiniMax，填写国内开放平台（platform.minimax.cn）的 API Key 并选择生图模型。 |
| Google Gemini | 生成封面图和正文插图（Nano Banana 2.1 / 2 / Pro，支持 PNG/JPEG 与人物参考图） | 在「设置 → 封面生成」选择 Google Gemini，填写 Google AI Studio 付费层级 API Key 并选择模型；可选填自定义 API 地址。 |
| OpenAI | 生成封面图和正文插图（GPT Image 2.6 / 2.5 / 2 / 1.5，支持 PNG/JPEG 与人物参考图） | 在「设置 → 生图模型」选择 OpenAI，填写官方 Platform API Key 并选择模型；可选填自定义 API 地址。 |
| 自定义接口（OpenAI 兼容） | 生成封面图和正文插图，接入任意兼容 `/images/generations` 的生图服务（中转站、自建网关、本机服务），返回 PNG/JPEG | 在「设置 → 生图模型」选择「自定义接口」，填写接口地址（通常以 `/v1` 结尾，必须是 HTTPS，本机地址可用 HTTP）、API Key 和模型名；可分别设置封面和插图尺寸（留空则不传 `size`）、附加 JSON 参数，并用「测试连接」「拉取模型」核对配置。图生图默认关闭，关闭时封面和插图会忽略人物参考图，图库的图生图入口不可用；服务支持 `/images/edits` 时可手动打开。只支持同步返回的接口（`b64_json` 或图片地址），不支持异步任务和 WebP。也可用环境变量 `OPENAI_COMPAT_API_KEY`、`OPENAI_COMPAT_BASE_URL` 提供。 |
| Cloudinary | 转存飞书图片、上传本地图片，并在确认插入正文插图时取得可发表的 HTTPS 地址 | 在「设置 → 图片图床」填写 Cloud Name、API Key 和 API Secret。 |

导入飞书 Markdown 后，图片会在后台转存，成功后正文使用 Cloudinary 的可访问地址。如果失败，可以在稿面重试。飞书链接过期时，请重新从飞书复制 Markdown。编辑正文时也可直接粘贴剪贴板图片，或在「插入 → 图片与图注 / 长图卡」中选择本地 PNG、JPEG、GIF、WebP（不超过 10 MB）；确认插入后上传到 Cloudinary，再写入普通 Markdown 图片。

**封面人物与服装**：开源版默认不带参考图；想让封面人物是自己，可在「设置 · 封面生成」上传清晰的正脸半身照（需先配置 Cloudinary）或粘贴公网 https 图片地址。服装支持三种模式：沿用参考图衣服（适合半身照）、简约纯色上衣（适合只传头像时按性别配衣）或自定义描述。不填参考图时，人物由性别和外貌补充文字生成，每次长相会不同。如果需要固定为作者同款服装，可在自定义描述里填写：

```text
an OVERSIZED, RELAXED-FIT heavyweight waffle-knit short-sleeve polo shirt in Midnight Green (#004953), dropped shoulders, wide loose sleeves, collar open with both buttons undone, visible waffle texture, similar to iPhone 11 Pro Midnight Green — NOT a fitted business polo
```

升级提示：之前从未保存过设置的用户，升级后封面默认不带参考图，需要自己填一次；之前保存过任意设置的用户，`settings.json` 里可能已存有插件作者的示例照片，升级后设置页和封面弹窗会出现提醒，请换成自己的照片或清空。

朱雀 API 的分类置信度和 PDF 报告得分分别显示，两者含义不同，不直接比较。PDF 有完整片段汇总表时，人工、疑似 AI 和 AI 的总体占比按片段比例计算并明确标注。API 按原文匹配段落；标准 PDF 按片段原文直接匹配，无法直接解析的版式才由模型辅助，以报告原文为准。重复的开头语等内容，可在设置里加入检测时排除的固定句。

</details>

<details>
<summary><strong>本地数据与技能覆盖</strong></summary>

插件数据默认在 `~/.dsh/wechat-studio/`。设置 `DSH_HOME` 后，根目录改为 `$DSH_HOME/wechat-studio/`。

| 文件或目录 | 用途 |
| --- | --- |
| `index.json` | 稿件顺序、当前稿件和全局排版偏好等顶层状态 |
| `articles/<id>/article.json` | 单篇稿件本体与稿面状态（不含改稿历史） |
| `articles/<id>/history.json` | 单篇稿件的改稿历史记录 |
| `state.json.v1.bak` | 从旧版单文件 `state.json` 自动迁移后的原文件备份，可在确认无误后手动删除 |
| `*.bak` / `*.corrupt-*` | 上一版写入备份与损坏文件的隔离副本。某篇稿件打不开时，把同目录下的 `.corrupt-*` 或 `.bak` 改回 `article.json` 即可 |
| `settings.json` | 插件设置和服务凭证 |
| `insights.json` | 复盘导入数据、匹配、题材和写作尝试 |
| `prep.json` | 备稿模块的选题袋/商单袋与纸条数据（独立存储、跨进程锁，旧稿件零迁移成本） |
| `prep-assets/` | 备稿纸条的本地图片附件（按文件头魔数识别 PNG/JPEG/GIF/WebP，单张上限 10 MB，带引用保护与 24 小时孤儿清理） |
| `covers/` | 生成的封面图片 |
| `inline-images/` | 已生成但独立保存的正文插图 PNG 资产；清理不再引用的文件和崩溃遗留的孤儿文件 |
| `inline-styles/` | 自定义正文插图风格包、预览图与试生成草稿；最多 30 套，支持 AI 拆解和现场试生成 |
| `skills/` | 用户覆盖技能、插图风格扩展，以及确认写入的复盘规则 |
| `style-profile.json` | 个人写作风格档案与生效记录（在「技能 → 你的风格 → 写作口吻」里导入过往文章生成，可编辑风格体检卡、现场试写并随时一键恢复默认风格） |

**升级与降级**

从旧版本升级时，首次启动会自动把 `state.json` 迁移到 `articles/` 目录，原文件改名为 `state.json.v1.bak`，无需手动操作。迁移后**不支持降级**：装回旧版本会看到空的稿件列表，旧版本里新写的内容也不会被新版本读取。如果必须回到旧版本，先退出插件，把 `state.json.v1.bak` 改名回 `state.json`；迁移后在新版本里做的修改不会带回去。

未保存的段落文字和上次编辑位置保存在当前宿主的本地存储中。调用模型、朱雀、火山方舟、阿里云百炼、MiniMax、Google Gemini、OpenAI、你配置的自定义生图接口或 Cloudinary 时，相应任务的数据会发送给所用服务。自定义接口由你自行选择，提示词、API Key 以及开启图生图后的参考图都会发到你填写的地址，请只填写信任的服务。

可覆盖的内置技能包括 [写作](skills/writer.md)、[标题](skills/headline.md)、[去 AI 味](skills/humanizer.md)、[朱雀流程](skills/zhuque.md)、[开头横幅](skills/banner.md)、[串推派生](skills/repurpose-thread.md)和[小红书派生](skills/repurpose-xhs.md)。将同名文件放进数据目录的 `skills/`，下一次调用就会读取该版本。

[封面技能](skills/linyuebanzi-cover-banner/SKILL.md)从插件内置目录读取。风格模板与禁用词表位于同目录的 [references](skills/linyuebanzi-cover-banner/references/)，封面生成时会重新读取。

[正文插图技能](skills/linyuebanzi-inline-diagram/SKILL.md)保留完整目录结构，包含提示词模板、示例和全部风格文件。应用分析只读取 `references/analysis-contract.md` 并剥离 frontmatter，不执行原 skill 中的外部脚本；生图读取 `references/styles/`。将 `linyuebanzi-inline-diagram/` 放进数据目录的 `skills/` 后可以覆盖这些文件；新增符合 `小写字母-短横线.md` 命名的风格文件，就会自动出现在生成对话框中，无需修改 JavaScript。

风格列表按文件变化缓存，单个文件不可读时跳过并在配图页提示，不影响其他功能。生成对话框以画廊显示原 skill 仓库的成品预览，预览图缩至 640px 宽并以内联 WebP 打包；扩展风格没有内置预览时显示名称和回退卡片。

[SVG 动画卡技能](skills/wechat-svg-cards/SKILL.md)包含八种卡型的内容约束和示例，渲染脚本内置在插件中。动画使用 SMIL，不执行卡片中的脚本或加载外部资源。卡片以 Markdown 保存，可原位播放、收起、重播或单独复制；复制结果保留 SMIL 动画。发布前请先在公众号测试草稿粘贴单卡和整篇，确认所用客户端保留动画、顺序和配色。

</details>

## 开发

```bash
npm ci
npm run build             # 构建 DSH 客户端 dist/client.js
npm run build:antigravity # 构建 Antigravity MCP App 单文件产物 antigravity/studio-app.html
npm run watch             # 监听客户端并重新构建
npm run dev               # 启动本地预览
npm test                  # 运行自动化测试
npm pack                  # 构建并打包可安装的 tgz
```

修改 `src/` 后重启宿主。PDF 用例是否运行取决于本机的 Chrome 和 PDF 工具。

<table>
<tr>
<td width="33%" valign="top">
<strong>界面</strong><br>
<code>client/</code>：稿面、编辑器、排版预览、设置与复盘界面<br><br>
<code>dist/</code>：DSH 宿主加载的客户端构建产物<br><br>
<code>antigravity/</code>：Antigravity MCP 服务、协作层与单文件面板产物
</td>
<td width="33%" valign="top">
<strong>能力</strong><br>
<code>src/</code>：Host 接口、文章流水线、模型调用、数据存储与 XLS 解析<br><br>
<code>skills/</code>：随插件分发的技能和封面模板
</td>
<td width="33%" valign="top">
<strong>基础设施</strong><br>
<code>vendor/layout/</code>：微信公众号排版引擎<br><br>
<code>scripts/</code>：构建和本地预览脚本<br><br>
<code>test/</code>：核心逻辑和 Host 接口测试
</td>
</tr>
</table>

Host 接口通过宿主鉴权。页面只读取凭证是否已配置，密钥由 Host 使用。模型返回的改稿操作经过白名单和段号校验。

### GitHub Actions 与发版

日常质检与标签发版由 GitHub Actions 自动执行。工作流说明、npm 发布配置及发版步骤见 [维护与发版指南](.github/RELEASING.md)。

## 作者与交流

我是**林月半子**，平时在公众号和小红书分享 AI 工程实践与内容工具。这个「公众号成稿台」最初就是为我自己每天写稿做的——备稿灵感散落、改稿来回搬运、排版和小红书一稿多发太费时间，踩过的坑都一点点做进了这套工作台里。

用得顺手或不顺手，欢迎直接提 [Issue](https://github.com/lqshow/dsh-wechat-studio/issues)，也欢迎加微信一起交流玩法和需求（加好友请备注「**成稿台**」）：

<p align="center">
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/wechat-author.jpg" width="180" alt="作者微信：林月半子" /><br />
  <sub><b>作者微信 · 林月半子</b><br />加好友请备注「成稿台」</sub>
</p>

## 许可证与致谢

本项目是社区插件，采用 [MIT 许可证](LICENSE)。

感谢 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供插件系统。排版引擎来自 [lqshow/wechat-article-skills](https://github.com/lqshow/wechat-article-skills)，同样采用 MIT 许可证。
