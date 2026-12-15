<div align="center">
  <br>
  <img src="https://raw.githubusercontent.com/lqshow/wechat-studio-obsidian/main/icon.svg" width="76" height="76" alt="WeChat Studio Icon">
  <h1>WeChat Studio for Obsidian</h1>
  <p><sub>WECHAT STUDIO · EDITORIAL PUBLISHING FOR OBSIDIAN</sub></p>
  <p><strong>Turn any Obsidian note into a publication-grade WeChat Official Account article — live preview, 15 editorial styles, staged draft publishing, and exportable Colophon slips without leaving your vault.</strong></p>
  <br>
  <p>
    <a href="https://github.com/lqshow/wechat-studio-obsidian/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/lqshow/wechat-studio-obsidian?style=flat-square&color=FF5A2C&labelColor=171716&label=Release"></a>
    <a href="#installation"><img alt="Obsidian 1.11.4+" src="https://img.shields.io/badge/Obsidian-1.11.4%2B-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="#features"><img alt="15 Styles and 15 Inks" src="https://img.shields.io/badge/Styles-15%20Editorial%20%C2%B7%2015%20Inks-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="#network-usage--privacy"><img alt="Zero Telemetry" src="https://img.shields.io/badge/Privacy-Zero%20Telemetry-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-2D2C2A?style=flat-square&labelColor=171716"></a>
  </p>
  <p>
    <strong>English</strong> &nbsp;|&nbsp; <a href="README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="#features">Features</a> &nbsp;·&nbsp;
    <a href="#installation">Installation</a> &nbsp;·&nbsp;
    <a href="#image-pipeline">Image Pipeline</a> &nbsp;·&nbsp;
    <a href="#frontmatter--syntax">Frontmatter &amp; Syntax</a> &nbsp;·&nbsp;
    <a href="#network-usage--privacy">Privacy</a> &nbsp;·&nbsp;
    <a href="https://github.com/lqshow/dsh-wechat-studio/issues">Issues</a>
  </p>
</div>

<br>

> [!NOTE]
> **Desktop only** (`Obsidian 1.11.4+`). This repository is automatically synced and released from the [dsh-wechat-studio](https://github.com/lqshow/dsh-wechat-studio) monorepo so every release is reproducible from readable source. Please file bug reports and feature requests in [dsh-wechat-studio/issues](https://github.com/lqshow/dsh-wechat-studio/issues).

---

## Features

<table>
<tr>
<td width="50%" valign="top">

### Editorial Preview & Atelier Pickers
Live side-pane preview that follows your active Markdown note. Switch across **15 editorial styles** and **15 curated ink palettes** (plus custom `#HEX`) from floating miniature specimen popovers. Per-note preferences save cleanly to `wechat-*` frontmatter without touching your prose.

</td>
<td width="50%" valign="top">

### Staged Draft Box Push Ledger
Push directly to your WeChat Official Account Draft Box with a 4-stage live progress ledger (`Auth → Cover → Images → Draft`), per-image thumbnail strip, automatic `> 1 MB` JPEG compression, transient retry, one-click `40164` whitelist IP copy, and in-place retry for failed images.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Colophon Proof Slip & 2× PNG Export
Automatically pops a letterpress **Colophon proof slip** on each note's first draft push (and stays accessible via **View Colophon**). Customize across 3 paper stocks (`Xuan White`, `Kraft`, `Darkroom`) and 2 formats (`Vertical Slip`, `Ex Libris`), replay the carved seal stamp with subtle audio, copy as image, or export crisp 2× PNG.

</td>
<td width="50%" valign="top">

### Zero-Config Start & Obsidian Native
Works immediately with **no API keys** for live preview and rich-text copy. Natively converts `![[image.png]]`, relative assets, `[[wikilinks]]`, callouts (`> [!tip]`, `> [!warning]`), `%%comments%%`, and `==highlights==`, with optional Cloudinary upload & Feishu temporary image transfer.

</td>
</tr>
</table>

---

## Installation

| Method | Best For | Steps |
| --- | --- | --- |
| **Community Plugins** *(after review)* | Most users | **Settings → Community plugins → Browse** → search **WeChat Studio** → Install & Enable |
| **BRAT** *(auto-updates now)* | Early adopters | Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) → **Add Beta plugin** → enter `lqshow/wechat-studio-obsidian` |
| **Manual Release** | Offline / pinned setup | Download `main.js`, `manifest.json`, `styles.css` from [Releases](https://github.com/lqshow/wechat-studio-obsidian/releases) into `<vault>/.obsidian/plugins/wechat-studio/` |

<details>
<summary><strong>Build from source</strong></summary>

```bash
git clone https://github.com/lqshow/wechat-studio-obsidian.git
cd wechat-studio-obsidian
npm install
npm run build
```

Copy the generated `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/wechat-studio/` and enable the plugin in Obsidian.

</details>

---

## Quick Workflow

1. **Open Preview** — Click the newspaper ribbon icon or run command **`打开公众号排版预览`** (`Open WeChat Layout Preview`).
2. **Pick Style & Ink** — Use the top segmented capsule to browse 15 miniature style specimens and 15 ink wells (or enter any custom `#HEX`).
3. **Publish**:
   - Click **复制到公众号** (*Copy to WeChat*) and paste directly into the WeChat Official Account editor; or
   - Click **推送草稿箱** (*Push to Drafts*) once your AppID & AppSecret are configured in plugin settings.

---

## Image Pipeline

No image is ever silently dropped — the plugin adapts cleanly to whichever credentials you configure:

| Your Configuration | Local Vault Images | Remote Images | Feishu Temp Links |
| --- | --- | --- | --- |
| **Zero Config** | Preview badges mark them; copy lists unresolved files before writing clipboard | Preserved for WeChat auto-fetch on paste | Listed as temporary before copy |
| **Cloudinary Configured** | Auto-uploaded on copy with SHA-256 deduplication cache (note untouched) | Preserved as-is | Auto-transferred on copy, or written back to note in one click |
| **WeChat MP Configured** | Read directly from vault and uploaded via `uploadimg` during Draft Push | Downloaded, auto-compressed if `> 1 MB`, and uploaded to WeChat media storage | Same as remote; failed items can be retried in place |

> [!TIP]
> Pushing to WeChat Draft Box requires adding your machine's egress IP to the Official Account **IP Whitelist**. If WeChat returns error `40164`, the inline push ledger extracts your IP automatically and provides a one-click **Copy IP** button.

---

## Frontmatter & Syntax

The plugin never modifies your Markdown body. Only these optional `wechat-*` frontmatter keys are read/written:

| Property | Access | Purpose |
| --- | --- | --- |
| `wechat-style` | Read / Write | Per-note layout style ID (`min`, `std`, `mag`, `geek`, `bold`, `neo`, `note`, `zen`, `bento`, `dark`, `muse`, `swiss`, `press`, `song`, `noir`) |
| `wechat-theme` | Read / Write | Per-note ink palette ID (`orange`, `blue`, `teal`, `ink`, `navy`, `violet`, `rose`, `amber`, `morandi`, `forest`, `petrol`, `mist`, `matcha`, `cocoa`, `dusty`, or `custom`) |
| `wechat-color` | Read / Write | Custom `#RRGGBB` hex color when `wechat-theme: custom` |
| `wechat-cover` | Read only | Vault path or `[[wikilink]]` to a PNG/JPG cover image for Draft Push & Colophon slip (falls back to a placeholder if omitted) |
| `title` | Read only | Draft title priority: frontmatter `title` → first `# H1` → filename |

<details>
<summary><strong>Supported Obsidian syntax conversion</strong></summary>

| Obsidian Syntax | Rendered Output |
| --- | --- |
| `![[photo.png]]`, `![[photo.png\|300]]` | Resolved vault image (uploaded on copy/push) |
| `![alt](relative/path.png)` | Resolved relative vault image |
| `[[Note]]`, `[[Note\|Alias]]` | Clean plain text (`Note` or `Alias`) |
| `> [!tip]`, `> [!warning]`, `> [!note]`, `> [!quote]` | Mapped to native editorial callout boxes (`TIP`, `WARN`, `NOTE`, `TLDR`, `QUOTE`) |
| `%%comment%%` | Stripped (inline & multi-line, code fences respected) |
| `==highlight==` | Rendered as styled highlight |
| `![[Embedded Note]]` | Skipped with an explicit panel notice *(not yet supported)* |

</details>

---

## Network Usage & Privacy

> [!IMPORTANT]
> **Zero telemetry, zero analytics, zero background requests.** Every network request goes through Obsidian's `requestUrl` API and occurs **only** when you click an action button.

| User Action | Destination | Purpose |
| --- | --- | --- |
| Copy to WeChat / Transfer Feishu *(if Cloudinary enabled)* | `api.cloudinary.com` | Upload local vault images or Feishu temporary images |
| Push to Draft Box *(if WeChat MP enabled)* | `api.weixin.qq.com` & image hosts in current note | Fetch access token, upload cover & content images, create/update draft |
| Settings → Test Upload / Verify Credentials | `api.cloudinary.com` / `api.weixin.qq.com` | Verify user-entered credentials on demand |

- **Secret Storage**: `cloudinary.apiSecret` and `mp.appSecret` are stored in Obsidian's built-in `app.secretStorage` keychain (`1.11.4+`) and are stripped before writing `data.json`, preventing accidental secret leaks through Git, iCloud, or Obsidian Sync.

---

## Part of the WeChat Studio Ecosystem

This plugin shares the exact layout & publishing engine with [dsh-wechat-studio](https://github.com/lqshow/dsh-wechat-studio), which also ships as a **DeepSeek Harness plugin**, **Antigravity MCP App**, **standalone CLI (`wechat-studio`)**, and **[Chrome Extension](https://chromewebstore.google.com/detail/bpfbalpkkhjembmoonpncflkkbcgcgch)**.

<p align="center">
  <sub>Released under the <a href="LICENSE">MIT License</a> · Crafted by <a href="https://github.com/lqshow">lqshow</a></sub>
</p>
