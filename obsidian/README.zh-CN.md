<div align="center">
  <br>
  <img src="https://raw.githubusercontent.com/lqshow/wechat-studio-obsidian/main/icon.svg" width="76" height="76" alt="公众号成稿台图标">
  <h1>公众号成稿台 · Obsidian 插件</h1>
  <p><sub>WECHAT STUDIO · LOCAL-FIRST EDITORIAL PUBLISHING FOR OBSIDIAN</sub></p>
  <p><strong>不离开 Obsidian，把任意一篇 Markdown 笔记排成出版级公众号版式——15 套版式实时预览、一键复制、分阶段进度直推草稿箱与付梓校样单导出。</strong></p>
  <br>
  <p>
    <a href="https://github.com/lqshow/wechat-studio-obsidian/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/lqshow/wechat-studio-obsidian?style=flat-square&color=FF5A2C&labelColor=171716&label=Release"></a>
    <a href="#安装方式"><img alt="Obsidian 1.11.4+" src="https://img.shields.io/badge/Obsidian-1.11.4%2B-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="#核心特性"><img alt="15 套版式 · 15 色墨池" src="https://img.shields.io/badge/%E7%89%88%E5%BC%8F-15%20%E5%A5%97%E9%A3%8E%E6%A0%BC%20%C2%B7%2015%20%E8%89%B2%E5%A2%A8%E6%B1%A0-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="#联网说明与隐私承诺"><img alt="零遥测" src="https://img.shields.io/badge/%E9%9A%90%E7%A7%81-%E9%9B%B6%E9%81%A5%E6%B5%8B-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-2D2C2A?style=flat-square&labelColor=171716"></a>
  </p>
  <p>
    <a href="README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
  </p>
  <p>
    <a href="#核心特性">核心特性</a> &nbsp;·&nbsp;
    <a href="#安装方式">安装方式</a> &nbsp;·&nbsp;
    <a href="#图片处理机制">图片处理</a> &nbsp;·&nbsp;
    <a href="#属性字段与语法支持">属性与语法</a> &nbsp;·&nbsp;
    <a href="#联网说明与隐私承诺">隐私说明</a> &nbsp;·&nbsp;
    <a href="https://github.com/lqshow/dsh-wechat-studio/issues">反馈问题</a>
  </p>
</div>

<br>

> [!NOTE]
> **仅支持桌面版**（Obsidian `1.11.4+`）。本仓库由主项目 [dsh-wechat-studio](https://github.com/lqshow/dsh-wechat-studio) 通过 GitHub Actions 自动同步源码并验证独立可复现构建；Bug 反馈与功能建议请统一提交至 [dsh-wechat-studio/issues](https://github.com/lqshow/dsh-wechat-studio/issues)。

---

## 核心特性

<table>
<tr>
<td width="50%" valign="top">

### 编辑室铅字调色台 & 实时预览
右侧预览面板跟随当前 Markdown 笔记实时刷新，内置 **15 套出版级版式**与 **15 色釉面墨池**（支持自定义 `#HEX`），悬浮样张盒实时响应当前墨色。单篇覆盖自动写入 `wechat-*` frontmatter，绝不改动笔记正文。

</td>
<td width="50%" valign="top">

### 推草稿分阶段进度与失败补传
直连微信公众号草稿箱接口，内嵌四道工序实时台账（`验印 → 封样 → 传图 → 入匣`）、逐图暗房底片格、超 1 MB 自动压图、瞬断重试、`40164` 白名单 IP 一键复制，以及部分图片失败后的原地补传（已成功图片 0ms 缓存复用）。

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 付梓校样单 & 2× 高清导出
每篇笔记首次推送成功自动弹出 **付梓校样单**（随时可在完成卡片左下角点击「查看校样单」重开）。支持 **宣纸白 / 玉扣黄 / 暗房黑** 三纸色、**长票 / 横笺** 双版式、寿山石朱砂落印动效与木印声效、复制图片及导出 2× PNG。

</td>
<td width="50%" valign="top">

### 零配置即用 & 原生语法兼容
不填任何 API Key 即可预览和一键复制富文本。原生兼容 `![[图.png]]`、相对路径图片、`[[双链]]`、Callout（`> [!tip]`、`> [!warning]` 等）、`%%注释%%` 与 `==高亮==`，可选配 Cloudinary 图床自动上传与飞书临时图一键转存。

</td>
</tr>
</table>

---

## 安装方式

| 方式 | 适用场景 | 操作步骤 |
| --- | --- | --- |
| **Obsidian 社区插件市场** *（上架审核通过后）* | 绝大多数用户 | **设置 → 第三方插件 → 浏览** → 搜索 **WeChat Studio** → 安装并启用 |
| **BRAT 插件** *（立即可用、自动更新）* | 抢先体验与自动升级 | 安装 [BRAT](https://github.com/TfTHacker/obsidian42-brat) → **Add Beta plugin** → 输入 `lqshow/wechat-studio-obsidian` |
| **Release 手动安装** | 离线环境 / 固定版本 | 从 [Releases](https://github.com/lqshow/wechat-studio-obsidian/releases) 下载 `main.js`、`manifest.json`、`styles.css`，放入 `<vault>/.obsidian/plugins/wechat-studio/` |

<details>
<summary><strong>从源码构建</strong></summary>

```bash
git clone https://github.com/lqshow/wechat-studio-obsidian.git
cd wechat-studio-obsidian
npm install
npm run build
```

将根目录生成的 `main.js`、`manifest.json`、`styles.css` 复制到 `<vault>/.obsidian/plugins/wechat-studio/` 并在 Obsidian 中启用即可。

</details>

---

## 三步上手

1. **打开预览**：点击左侧功能区的报纸图标，或在命令面板运行 **「打开公众号排版预览」**。
2. **挑选版式与墨色**：点击顶部联排胶囊浏览 15 套微缩版式样张与 15 色墨池（支持直接输入或取色自定义 `#HEX`）。
3. **复制到后台或直推草稿箱**：
   - 点击 **复制到公众号**，到公众号后台编辑器直接粘贴；或
   - 在插件设置中填入公众号 AppID / AppSecret 后，点击 **推送草稿箱** 实时追踪进度并落印校样单。

---

## 图片处理机制

绝不悄悄丢图——按你的实际配置自动分档处理：

| 当前配置 | 本机 Vault 图片 | 网络外链图片 | 飞书临时图片 |
| --- | --- | --- | --- |
| **零配置** | 预览用虚线框标出；复制前弹窗列出需手动补传的清单 | 保持原样，粘贴时由公众号自动转存 | 复制前明确提示存在时效性 |
| **配置了 Cloudinary** | 复制时按内容哈希自动上传并缓存去重（不改笔记原文） | 保持原样 | 复制时自动转存，或点击「转存并写回笔记」永久固化 |
| **配置了公众号凭证** | 推草稿时直读 vault 字节并经 `uploadimg` 转存至微信图床 | 自动拉取、超 1 MB 压图并转存至微信图床 | 同外链图；单张失败可点击「补传失败素材」原地更新原草稿 |

> [!TIP]
> 推送公众号草稿箱需要将本机公网 IP 加入公众号后台「IP 白名单」。如遇 `40164` 报错，进度卡片会自动提取你的出口 IP 并提供一键 **「复制 IP」** 按钮。

---

## 属性字段与语法支持

插件绝不改动你的笔记正文，仅读写以下带 `wechat-` 前缀的可选 frontmatter 字段：

| 字段 | 读写 | 说明 |
| --- | --- | --- |
| `wechat-style` | 读写 | 单篇版式 ID（`min`、`std`、`mag`、`geek`、`bold`、`neo`、`note`、`zen`、`bento`、`dark`、`muse`、`swiss`、`press`、`song`、`noir`） |
| `wechat-theme` | 读写 | 单篇墨色 ID（`orange`、`blue`、`teal`、`ink`、`navy`、`violet`、`rose`、`amber`、`morandi`、`forest`、`petrol`、`mist`、`matcha`、`cocoa`、`dusty` 或 `custom`） |
| `wechat-color` | 读写 | 自定义墨色 `#RRGGBB`（仅 `wechat-theme: custom` 时生效） |
| `wechat-cover` | 只读 | 推草稿与校样单使用的封面图（vault 路径或 `[[封面.png]]`，仅 PNG/JPG；未填则自动使用占位图） |
| `title` | 只读 | 推草稿标题优先级：frontmatter `title` → 正文第一个 `# H1` → 文件名 |

<details>
<summary><strong>支持的 Obsidian 写法对照表</strong></summary>

| Obsidian 写法 | 排版转换效果 |
| --- | --- |
| `![[图.png]]`、`![[图.png\|300]]` | 解析为本机附件图（复制/推草稿时自动处理） |
| `![说明](相对路径.png)` | 按笔记相对路径解析为本机附件图 |
| `[[笔记]]`、`[[笔记\|别名]]` | 转为干净纯文本（优先显示别名） |
| `> [!tip]`、`> [!warning]`、`> [!note]`、`> [!quote]` | 映射为排版引擎原生提示框与金句卡片（`TIP`/`WARN`/`NOTE`/`TLDR`/`QUOTE`） |
| `%%注释%%` | 自动剔除（支持行内与跨行，代码块内不受影响） |
| `==高亮==` | 按当前版式渲染为重点高亮 |
| `![[另一篇笔记]]` | 跳过并在面板给出明确提示 *（暂不支持展开）* |

</details>

---

## 联网说明与隐私承诺

> [!IMPORTANT]
> **零遥测、零埋点、无后台静默请求。** 所有网络请求均通过 Obsidian 原生 `requestUrl` 发起，且**仅在你主动点击按钮时触发**。

| 触发动作 | 目标域名 | 用途 |
| --- | --- | --- |
| 复制到公众号 / 转存飞书图片 *（已配 Cloudinary）* | `api.cloudinary.com` | 上传本机附件图或飞书临时图 |
| 推送草稿箱 *（已配公众号凭证）* | `api.weixin.qq.com` 及正文外链图所在域名 | 换取调用凭证、上传封面与正文图片、新建或更新草稿 |
| 设置页 → 测试上传 / 验证凭证 | `api.cloudinary.com` / `api.weixin.qq.com` | 按需验证你填写的密钥是否可用 |

- **密钥安全**：`cloudinary.apiSecret` 与 `mp.appSecret` 优先保存在 Obsidian 内置密钥存储（`app.secretStorage`，`1.11.4+`）中，写入 `data.json` 前会自动剥离明文，避免随 Git、iCloud 或 Obsidian Sync 泄露。

---

## 公众号成稿台生态

本插件与 [dsh-wechat-studio](https://github.com/lqshow/dsh-wechat-studio) 共享同一套排版与发布引擎，同时提供 **DeepSeek Harness 插件**、**Antigravity 原生 MCP App**、**独立 CLI（`wechat-studio`）** 与 **[Chrome 扩展](https://chromewebstore.google.com/detail/bpfbalpkkhjembmoonpncflkkbcgcgch)**。

<p align="center">
  <sub>基于 <a href="LICENSE">MIT License</a> 开源 · 由 <a href="https://github.com/lqshow">lqshow</a> 维护</sub>
</p>
