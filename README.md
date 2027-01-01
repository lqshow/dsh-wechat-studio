<div align="center">
  <br>
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/icon.svg" width="76" height="76" alt="公众号成稿台图标">
  <h1>公众号成稿台</h1>
  <p><strong>写好一篇 Markdown，排成耐看的公众号文章，顺手做成一组小红书图文。</strong></p>
  <p><sub>本地优先的开源创作工作台，集备稿、按段改稿、配图精修、排版与数据复盘于一体。<br>无需注册，免 API Key 体验公众号排版与发布检查（全新工作区自带体验稿）；AI 创作能力按需接入。</sub></p>
  <br>
  <p>
    <a href="https://chromewebstore.google.com/detail/bpfbalpkkhjembmoonpncflkkbcgcgch"><img alt="Chrome Web Store" src="https://img.shields.io/badge/Chrome-免费安装-1F6F54?style=flat-square&labelColor=171716"></a>
    <a href="https://obsidian.md/plugins?id=wechat-studio"><img alt="Obsidian Community Plugin" src="https://img.shields.io/badge/Obsidian-社区插件-7C3AED?style=flat-square&labelColor=171716"></a>
    <a href="#方式三antigravity-原生-mcp-app"><img alt="Antigravity MCP App 安装" src="https://img.shields.io/badge/Antigravity-MCP%20App-466D98?style=flat-square&labelColor=171716"></a>
    <a href="#方式四deepseek-harness-插件"><img alt="DeepSeek Harness 安装" src="https://img.shields.io/badge/DeepSeek-Harness-505FA5?style=flat-square&labelColor=171716"></a>
    <a href="#方式五独立-cli-与外部-agent"><img alt="CLI npm 安装" src="https://img.shields.io/badge/CLI-npm-B53B36?style=flat-square&labelColor=171716"></a>
    <br>
    <a href="https://github.com/lqshow/dsh-wechat-studio/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/lqshow/dsh-wechat-studio?style=flat-square&label=Release&color=2D2C2A&labelColor=171716"></a>
    <a href="https://github.com/lqshow/dsh-wechat-studio/actions/workflows/ci.yml"><img alt="CI Status" src="https://img.shields.io/github/actions/workflow/status/lqshow/dsh-wechat-studio/ci.yml?branch=main&style=flat-square&label=CI&labelColor=171716"></a>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-FF5A2C?style=flat-square&labelColor=171716"></a>
  </p>
  <p>
    <a href="#快速开始">快速开始</a> &nbsp;·&nbsp;
    <a href="#60-秒体验">60 秒体验</a> &nbsp;·&nbsp;
    <a href="#我需要配置-api-key-吗">需要配 Key 吗</a> &nbsp;·&nbsp;
    <a href="#核心能力">核心能力</a> &nbsp;·&nbsp;
    <a href="#数据与隐私">数据与隐私</a> &nbsp;·&nbsp;
    <a href="#外部-agent-与-cli">Agent 与 CLI</a> &nbsp;·&nbsp;
    <a href="#作者与交流">作者与交流</a>
  </p>
</div>

<br>

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/hero.webp" alt="公众号成稿台：同一篇 Markdown 原稿，一站产出公众号排版成品与小红书图文套图" width="100%">

<br>

---

## 快速开始

**如果你主要写公众号，推荐直接安装 [Chrome 应用商店扩展](https://chromewebstore.google.com/detail/bpfbalpkkhjembmoonpncflkkbcgcgch)**（点击浏览器工具栏图标打开全屏工作台，右键图标可在侧边栏随手记灵感）；如果你习惯在 Obsidian 或 AI 编程工作台里写稿，按下方对照表任选一个入口即可：

<a id="方式一chrome--edge-浏览器扩展已上架应用商店"></a>
<a id="方式四chrome-扩展已上架应用商店"></a>
<a id="方式二obsidian-插件"></a>
<a id="方式二antigravity-原生-mcp-app"></a>
<a id="方式一deepseek-harness-插件"></a>
<a id="方式三独立-cli-与外部-agent"></a>

| 使用方式 | 适合人群 | 环境与版本要求 | 安装入口 / 命令 |
| --- | --- | --- | --- |
| **1. Chrome / Edge 扩展** | 大多数内容创作者（完整工作台） | Chrome 120+ / Edge / Arc | [**Chrome 应用商店免费安装**](https://chromewebstore.google.com/detail/bpfbalpkkhjembmoonpncflkkbcgcgch) · [离线包 `.zip`](https://github.com/lqshow/dsh-wechat-studio/releases) |
| **2. Obsidian 插件** | 在笔记库里写长文的作者（实时预览与推草稿） | **仅桌面版** `Obsidian 1.11.4+` | 社区插件市场搜 **`WeChat Studio`**（[详细说明](obsidian/README.zh-CN.md)） |
| <a id="方式三antigravity-原生-mcp-app"></a>**3. Antigravity MCP App** | Antigravity 用户（**免额外文本 Key**，直用订阅模型） | Node.js 20+ | `agy plugin install https://github.com/lqshow/dsh-wechat-studio` |
| <a id="方式四deepseek-harness-插件"></a>**4. DeepSeek Harness 插件** | DSH 桌面版 / 网页版用户（复用宿主模型，可为不同任务指定模型） | DSH `>=0.2.1-rc.5` | `dsh plugin --profile desktop add dsh-wechat-studio` |
| <a id="方式五独立-cli-与外部-agent"></a>**5. 独立 CLI（`wechat-studio`）** | Claude Code / Cursor / Codex / 自动化脚本 | Node.js 20+ | `npm install -g dsh-wechat-studio`（[Agent 接入指令](#外部-agent-与-cli)） |

<details>
<summary><strong>浏览器离线包安装、各宿主补充说明、源码构建与卸载</strong></summary>

<br>

- **Chrome / Edge 离线包安装（无法访问应用商店时）**：从 [GitHub Releases](https://github.com/lqshow/dsh-wechat-studio/releases) 下载 `wechat-studio-chrome-*.zip` 并解压到固定目录 → 打开 `chrome://extensions`（Edge 为 `edge://extensions`）开启右上角「开发者模式」→ 点击「加载已解压的扩展程序」选中解压目录。
- **Antigravity 模型选择**：安装后重启 Antigravity，在对话中说 **`打开公众号成稿台`** 即可打开；检测到本机 `agy` CLI 时全屏视图支持后台执行，右上角亦可单独配置自有 OpenAI 兼容 API（不影响 DSH 配置）。
- **DeepSeek Harness 界面与网页版安装**：也可在 DSH「插件 → 添加插件」窗口输入 `dsh-wechat-studio` 安装；网页版命令为 `dsh plugin --profile web add dsh-wechat-studio`（重启 `dsh web` 生效）。

```bash
# 源码克隆与三端构建
git clone https://github.com/lqshow/dsh-wechat-studio.git
cd dsh-wechat-studio && npm ci
npm run build             # 构建 DSH 客户端
npm run build:antigravity # 构建 Antigravity 单文件面板
npm run build:chrome      # 构建 Chrome 扩展 dist-chrome/
npm run dev               # 独立本地预览（http://127.0.0.1:4173，测试数据隔离于 .dev/）
```

```bash
# 卸载插件（按宿主选对应命令）
dsh plugin --profile desktop remove dsh-wechat-studio
agy plugin uninstall wechat-studio
```

<p align="center">
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/install.webp" alt="在 DeepSeek Harness 的添加插件窗口中输入 dsh-wechat-studio" width="620">
</p>

</details>

<br>

---

## 60 秒体验

首次打开全新工作区（Chrome 扩展、Antigravity 或 DSH）时，会自动进入一篇内置示例文章。**不用填任何 API Key，也不用登录公众号**，按下面四步即可体验核心功能：

1. **预览动态组件**：在「稿面」点击示例稿中「零配置 60 秒成稿体验」卡片右侧的 **播放预览**，观看手机对话动画，并浏览下方的暖纸表格与流光视频装裱卡。
2. **切换公众号版式**：点击顶部 **排版预览**，在瑞士、画廊、报刊、宋韵等 15 套公众号版式与 15 组墨色间切换，同时对比正文与信息流卡片效果。
3. **跑一次发稿体检**：切回 **稿面**，打开右侧 **质检** 面板——把第一段的 `[可补：…]` 改成你的笔名，将 170 字长段空一行拆成两段，再删掉「全网第一」；点击**保存**后，看着 1 个阻断项和 2 个提醒全部归零。
4. **一键复制排版结果**：回到 **排版预览** 点击 **复制全文** 即完成无配置体验（若已打开微信公众号后台，可直接粘贴进编辑器查看排版与动效）。

<sub>注：体验稿中的视频装裱卡仅用于展示样式；正式发稿时，请在公众号后台画框处插入原生视频，或删除该示例卡片。</sub>

<br>

**27 秒看完实际操作** · 全程无需配置 API Key：

<p align="center">
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/demo-60s.webp" alt="60 秒零配置体验实录：播放手机对话动画、切换瑞士/宋韵/黑金版式、离线体检清零与一键复制全文" width="100%">
</p>

<br>

---

## 我需要配置 API Key 吗？

核心编辑、排版与离线发布检查无需联网或调用模型；使用以下功能时再配置对应服务即可：

| 你想做什么 | 需要配置什么 |
| --- | --- |
| **写稿、按段留痕回退、15 套排版、SVG 动画卡、表格/视频装裱、离线发布检查、商单必带项与禁忌核对** | **无需配置**（核心编辑、排版与检查无需联网或调用模型） |
| **AI 定向改段、生成候选标题、开头横幅、小红书/串推派生、分析个人文风** | Antigravity / DSH 宿主模型（**免额外 Key**），或自填 OpenAI 兼容文本 API Key |
| **生成 2.35:1 封面、正文插图、暗房局部重绘** | 生图服务 API Key（火山方舟 / 阿里云百炼 / MiniMax / Gemini / OpenAI / 自定义兼容接口）或本机 ChatGPT 订阅登录 |
| **朱雀 AI 味逐段定位** | 可直接拖入朱雀 PDF 报告（**免 Key**），或填写朱雀 API Key 在线检测 |
| **直推公众号草稿箱 / 小绿书贴图、使用公众号官方图床** | 微信公众号 `AppID` 与 `AppSecret`（需公众号具备对应接口权限并配置本机出口 IP 白名单） |
| **多设备增量同步与云端快照备份** | Google Drive 或 Cloudflare R2 私有桶（[配置指南](docs/cloud-sync-guide.md)，可选为 API 密钥开启端到端加密） |

如果生图接口已经出图、但成稿台下载图片时超时或断网，封面生成记录和图库的失败提示里会出现「重新下载（不扣费）」，在服务商链接过期前点它即可取回，不会重新生成；链接过期后请到服务商后台查看生成记录，避免重复计费。若模型支持直接返回 Base64，可在「额外参数」中加入 `{"response_format":"b64_json"}`，省去从临时地址下载图片的步骤。

<br>

---

<a id="全景链路"></a>
<a id="六大工坊"></a>

## 核心能力

六道创作工序在同一工作区内数据互通——内置 **Editorial（纸面编辑部）** 与 **Classic（经典）** 双界面皮肤：

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/workflow.gif" alt="公众号成稿台六道工序全景：01 备稿、02 稿面、03 视觉、04 排版、05 分发、06 复盘" width="100%">

<br>

### 01 · 备稿速记与商单红线管理

> 动笔之前，把零散灵感、甲方约束与交稿排期拢在手边。

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/prep.webp" alt="备稿页：快捷速记、交稿时间表、商单要点卡与图文纸条" width="100%">

- **全局速记 `⌘J`**：任意页面按 `⌘J`（Windows 为 `Alt+Shift+J`）呼出浮窗，随手记文字、粘贴截图或链接，关闭即回到原阅读位置。
- **排期选题袋 × 商单要点卡**：按交稿日排布选题；开启「商单」即可记录合作方卖点、必带信息与禁忌红线（支持导入 PDF / `.docx` 提炼），离线发布检查时自动逐项核对。
- **与外部编辑器自由往返**：既可在站内带料起草，也可一键导出备料单 Markdown 去 Obsidian / 飞书 / Claude Code 写完，再拖回 `.md` 原地成稿并继承排期与商单约束。

<br>

### 02 · 按段精修与双层发稿质检

> AI 只改你点名的那一段；每一次改动逐段留痕，支持单段退回与整步撤销。

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/writing.webp" alt="成稿工作区：左侧对话改稿、中间纸面按段精修、右侧进度与标题候选" width="100%">

- **按段隔离编辑**：导入 `.md` 直入稿纸，点击单段即可原地精修或在左侧对话定向改写；自动清理飞书/Notion 粘贴时的冗余转义符，未保存草稿本机自动暂存，随时查看逐字 Diff。
- **朱雀 AI 味质检**：支持 API 在线检测或直接拖入朱雀 PDF 报告，标红段落生成纸边批注，可单段改写、批量改写并逐段确认，或保留原话。
- **离线发布检查**：即时拦下飞书临时失效图、本地/base64 未上传图、漏填占位符与超长截断标题；对手机端“文字墙”、外链、广告极限词及商单红线提供段落级定位（供发稿前人工复核，不代表微信官方审核结论）。

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/quality.webp" alt="朱雀质检与商单核对：正文标红、纸边批注改写与右侧甲方要点笺" width="100%">

<br>

### 03 · 封面、内联动画卡与全屏暗房

> 从生图、选版、局部重绘到回写正文，所有视觉素材在同一条版本链里管理。

<table>
<tr>
<td width="50%" valign="top">
  <h4>封面印样 &amp; 正文插图</h4>
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/cover-inline.webp" alt="封面印样：版本历史、1:1 次条裁切安全框与大图检视" width="100%">
  <p>支持 7 大生图渠道，内置 7 套封面风格与 7 套插图画风（均可扩展最多 30 套自定义风格）。配套 <strong>1:1 次条裁切安全框</strong>、最近 5 版历史留存与大图 A/B 对比。</p>
</td>
<td width="50%" valign="top">
  <h4>12 种内联 SMIL 动画 SVG 卡</h4>
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/svg-cards.webp" alt="正文中的 SMIL 动画 SVG 卡片" width="100%">
  <p>覆盖概念路径、步骤打勾、句子拆解、前后对比、表格、柱状图、时间线、<strong>手机气泡演示</strong>、环形关系、漏斗、金句海报与问答手记（<a href="docs/assets/svg-card-layouts.png">版式总览</a>），无脚本无外链，粘贴进公众号即可动起来。</p>
</td>
</tr>
</table>

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/darkroom.webp" alt="全屏暗房画布：独立标注图层、Mask 局部重绘与前后对比滑杆" width="100%">

- **全屏暗房精修（Darkroom）**：框选、箭头、编号、马赛克与文字作为独立标注层保存，不破坏原图；支持涂抹 **局部重绘**（边缘羽化回贴，选区外像素保持不变）与前后滑杆对比，一键回写文章。
- **公众号官方图床直传**：除 Cloudinary 与公网 R2 图床外，可直接复用公众号凭证将正文插图与飞书临时图上传至微信官方图床，详见 [公众号图床指南](docs/wechat-image-host.md)。

<br>

### 04 · 公众号排版、正文装裱与直推草稿箱

> 针对微信公众号编辑器适配的内联样式，纯 JS 零外部依赖渲染，尽可能还原发布后的实际阅读效果。

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/layout.webp" alt="公众号排版预览：15 套公众号版式、自定义配色、正文与信息流双预览及直推草稿箱" width="100%">

- **15 套公众号版式 × 15 组墨色**：涵盖杂志、瑞士、画廊、报刊、宋韵、极简、极客、黑金等风格，支持任意 `#HEX` 主题色、开头横幅，以及**正文 / 信息流卡片双预览**。
- **丰富的正文装裱组件**：支持可视化表格编辑、视频装裱卡、索引标签配图框、横滑图集、长图与提示词卡片——内置 **6 套高级表格样式**、**11 套视频装裱**（含随主题色流光的极简色条与 3 套动态硬件装裱）和 **5 套文末收尾印记**。
- **一键复制或直推草稿箱**：既可零配置一键复制富文本粘入公众号后台，也可填入公众号凭证将正文与封面直接推送至草稿箱。

<br>

### 05 · 小绿书（公众号贴图）与小红书一稿多发

> 同一套 1080×1440 设计画布，一边直推公众号「贴图」草稿箱，一边导出小红书 2× 高清套图，顺手派生即刻 / X 串推与通用 Markdown。

<img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/xhs.webp" alt="小红书图文与公众号贴图共享设计画布：多版本对比与单页可视化精修" width="100%">

- **10 套视觉风格 + 参考图定制**：支持自由发挥、瑞士大字报、复古科技报、日系杂志、实测报告等风格，可叠加最多 10 张参考图，也可把满意的排版收藏为个人模板；支持无母稿独立创作。
- **无限画布与多版对比**：支持点选图层改字、无损裁剪配图、单页定向重设计与 **4 版同屏对比**（保留最近 12 轮设计快照）。
- **按页增量更新**：推送公众号贴图草稿箱自动附带原生 `#话题`；二次修改时仅上传发生变化的图片（只改文案免重传），同时支持导出 2160×2880 高清 PNG 与 GIF。

<br>

### 06 · 排期日历、数据复盘与个人写作风格

> 用实际阅读数据验证标题与写法，把有效经验沉淀成你自己的长期写作习惯。

<table>
<tr>
<td width="50%" valign="top">
  <h4>一周排期日历</h4>
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/schedule.webp" alt="一周排期日历：倒计时、拖拽排期与过点提醒" width="100%">
  <p>直观查看待排稿件就绪进度，支持拖拽排期与备稿目标日占位；过点未发自动提醒，不会未经确认自动群发。</p>
</td>
<td width="50%" valign="top">
  <h4>数据复盘 &amp; 个人文风沉淀</h4>
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/insights.webp" alt="数据复盘：阅读趋势、同题材首七天对比与经验沉淀" width="100%">
  <p>导入公众号后台导出的 XLS 报表，按统一的首 7 天口径对比不同题材与标题套路的表现。支持导入 1–5 篇代表作提炼个人口吻，也可把复盘验证过的有效写法沉淀为本地写作规则（所有规则写入前均可预览差异并随时撤回），详见 <a href="docs/review-growth-guide.md">复盘成长指南</a>。</p>
</td>
</tr>
</table>

<br>

---

<a id="配置与架构"></a>

## 数据与隐私

本工具采用 MIT 开源协议，坚持 **本地优先、零遥测**；项目不设统一的内容中转服务器，文章内容与 API 请求仅由你本机直连你自行选择的服务商：

| 运行环境 | 稿件与素材默认存储位置 | 密钥存储与权限边界 |
| --- | --- | --- |
| **Antigravity / DSH / CLI 桌面端** | 默认共享 `~/.dsh/wechat-studio/`，内置跨进程文件锁；DSH 可通过 `DSH_HOME` 调整根目录，Antigravity 支持 `WECHAT_STUDIO_DATA_DIR`，CLI 支持 `--data-dir` 指定独立工作区 | 服务密钥默认保存在本机 `settings.json`（权限 `600`）；Antigravity 直连模型密钥独立存于插件配置目录；界面仅读取脱敏掩码 |
| **Chrome / Edge 扩展** | 数据默认保存在浏览器扩展私有存储空间（IndexedDB 与 `chrome.storage.local`） | 内置服务使用扩展预先声明的域名权限，自定义服务地址与私有 R2 桶等额外域名按需申请访问授权 |
| **Obsidian 桌面插件** | 直接读写你当前打开的 Vault 笔记（仅写入可选 `wechat-*` frontmatter，不改正文） | `AppSecret` 与图床密钥存入 Obsidian 内置 `secretStorage` 并从 `data.json` 剥离，降低密钥随配置文件同步或提交的风险 |
| **多设备云同步（可选）** | 你自己的 **Cloudflare R2 私有桶** 或 **Google Drive**（申请 `drive.file` 权限，读写应用创建的专属同步目录） | 稿件按 SHA-256 增量同步；**业务 API 密钥默认脱敏不上云**，仅在你主动勾选并输入口令后，以 `PBKDF2-SHA256 + AES-256-GCM` 端到端加密同步（详见 [云端同步指南](docs/cloud-sync-guide.md)） |

<br>

---

## 外部 Agent 与 CLI

如果你日常使用 **Claude Code / Cursor / Codex / WorkBuddy** 等编程助手，无需记住命令，直接复制下面这段话发给它即可完成初始化（支持 Skills 的 Agent 也可直接加载 [skills/wechat-studio-cli/SKILL.md](skills/wechat-studio-cli/SKILL.md)）：

```text
帮我全局安装 dsh-wechat-studio（npm install -g dsh-wechat-studio），跑一下 wechat-studio --version 确认装好，
再读一遍 wechat-studio --help 和 wechat-studio skills --json；
以后我让你排公众号、做小红书图文、做 SVG 动画卡、管个人写作风格或推草稿箱，都直接用 wechat-studio（加 --json）。
```

装好后直接用自然语言指挥你的 Agent：

| 想做什么 | 直接这样对 Agent 说 |
| --- | --- |
| **排版预览** | 「把 `article.md` 用瑞士风 + 松柏金排成公众号 HTML，加开头横幅和文末关注卡，导出给我预览。」 |
| **发稿检查 & 推草稿** | 「先对 `article.md` 跑一遍离线发布检查，没阻断项就连同 `cover.png` 直接推到公众号草稿箱。」 |
| **转小红书套图** | 「把 `article.md` 做成一套小红书图文，先列风格让我挑，再导出 2× 高清卡片和文案。」 |
| **提炼个人文风** | 「读一下我这三篇历史文章，总结我的个人写作风格，以后写稿都按这个口吻来。」 |

<details>
<summary><strong>查看 CLI 全部 13 个子命令速查与架构目录说明</strong></summary>

<br>

| 子命令 | 作用 | 常用示例 |
| --- | --- | --- |
| `prep` | 管理备稿纸条、选题袋/商单袋与外部 Markdown 原地成稿 | `wechat-studio prep bag create "实测选题" --sponsored --partner "品牌" --json` |
| `check` | 离线发布检查（可选加 `--bag` / `--article` 关联商单核对） | `wechat-studio check article.md --json` |
| `layout` | 将 Markdown 排成公众号 HTML（支持横幅、配图框、表格、视频卡与文末印记） | `wechat-studio layout article.md --style swiss --theme forest --out preview.html --json` |
| `svg-card` | 渲染单张公众号内联 SMIL 动画 SVG 卡片 | `wechat-studio svg-card svg-steps --title "写作流程" --line "收集素材 \| 随手速记" --out card.html --json` |
| `detect` | 调用朱雀文本检测并定位标红段落 | `wechat-studio detect article.md --json` |
| `cover` | 生成 2.35:1 封面（`--prompt-only` 仅导出提示词，无需生图密钥） | `wechat-studio cover article.md --style felt --out cover.png --json` |
| `draft` | 校验公众号凭证或直接推送排版稿件到草稿箱（`verify` / `push`） | `wechat-studio draft push article.md --style swiss --cover cover.png --json` |
| `derive` | 小红书套图生成与导出、微信公众号贴图草稿箱推送、串推与通用 Markdown 派生 | `wechat-studio derive xhs article.md --prompt-only --json` |
| `style` | 管理个人写作风格（`status` / `analyze` / `preview` / `apply` / `restore`） | `wechat-studio style analyze sample1.md --prompt-only --json` |
| `articles` | 管理本地共享稿件库（`list` / `get` / `import`） | `cat article.md \| wechat-studio articles import - --json` |
| `insights` | 导入公众号后台 XLS 并汇总复盘指标 | `wechat-studio insights summary --range 30 --json` |
| `settings` | 查看或更新工作区配置（作者 / 默认版式 / 体检词 / 服务凭证） | `wechat-studio settings set --author "你的名字" --json` |
| `skills` | 查看当前生效的技能文件路径（本地个人覆盖或内置） | `wechat-studio skills --json` |

**代码仓库核心目录**：`client/`（React 双皮肤工作台）、`src/`（文章流水线、体检、暗房、排期与云同步核心）、`chrome/`（MV3 浏览器扩展与 IndexedDB VFS）、`antigravity/`（MCP 服务与单文件面板）、`obsidian/`（Obsidian 桌面插件）、`bin/`（独立 CLI）、`vendor/layout/`（纯 JS 公众号排版引擎）、`skills/`（内置写作与视觉技能，可通过数据目录同名文件本地覆盖）。测试与发版规范见 [.github/RELEASING.md](.github/RELEASING.md)。

</details>

<br>

---

## 作者与交流

我是**林月半子**，平时在公众号和小红书分享 AI 工程实践与内容工具。这个「公众号成稿台」最初就是为我自己每天写稿做的——备稿灵感散落、改稿来回搬运、生图精修与小红书一稿多发太耗时间，踩过的坑都一点点做进了这套工作台里。

用得顺手或不顺手，欢迎提 [Issue](https://github.com/lqshow/dsh-wechat-studio/issues) 或 PR，也欢迎加微信交流玩法与需求（备注「**成稿台**」）；如果这套工具确实帮你省下了时间，欢迎通过 [赞赏页](SPONSOR.md) 请作者喝杯咖啡：

<div align="center">
<table>
<tr>
<td align="center" width="220">
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/wechat-author.jpg" width="172" alt="作者微信：林月半子"><br>
  <sub><b>林月半子</b> · 加好友请备注「成稿台」</sub>
</td>
<td align="center" width="220">
  <img src="https://raw.githubusercontent.com/lqshow/dsh-wechat-studio/main/docs/assets/wechat-sponsor.jpg" width="172" alt="微信赞赏码：林月半子"><br>
  <sub><b>请作者喝杯咖啡</b> · <a href="SPONSOR.md">自愿赞赏支持</a></sub>
</td>
</tr>
</table>
</div>

<br>

---

## 许可证与致谢

本项目采用 [MIT 许可证](LICENSE) 开源。感谢 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供桌面插件宿主支持，底层排版引擎源自 [lqshow/wechat-article-skills](https://github.com/lqshow/wechat-article-skills)（MIT）。

<p align="center">
  <br>
  <sub>Crafted for writers who care about every paragraph · Local-first · MIT</sub>
</p>
