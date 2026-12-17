![WeChat Studio overview: 01 Paragraph-level editing and AI-tone QA, 02 Full-screen Darkroom and 7 image engines, 03 15 editorial skins pushed directly to WeChat Drafts, 04 Multi-platform card canvas for WeChat Cards and Xiaohongshu](detail/gallery-en.webp)

> **From a stray note or a Markdown draft to a finished WeChat article, illustrated cards, and performance insights — all on one local-first editorial desk.**

---

## Six Connected Stages

![Six-stage editorial loop: 01 Prep, 02 Draft, 03 Visuals, 04 Typeset, 05 Distribute, 06 Insights — feeding personal voice and data findings back into the next draft](detail/pipeline-en.webp)

Built as a single versioned workflow rather than disconnected utilities, with both **Editorial** and **Classic** UI themes:

| Stage | Purpose | Key Capabilities |
| --- | --- | --- |
| **01 · Prep** | Capture notes, sponsor briefs, and deadlines | Global `⌘J` quick capture, PDF/Word (`.docx`) brief extraction, deterministic brief export & `.md` promote |
| **02 · Draft** | Edit only the paragraphs you pick, with full safety net | Targeted paragraph rewrites, word-level diff & undo, Zhuque AI-tone QA, local preflight check |
| **03 · Visuals** | Generate, retouch, and animate in one version chain | 7 image engines, full-screen Darkroom annotations & seamless inpainting, 12 whitelisted SMIL SVG cards |
| **04 · Typeset** | WYSIWYG inline styling ready for WeChat | 15 skins × 15 palettes + custom Hex, 10 video framing cards, article & feed preview, copy or push to Drafts |
| **05 · Distribute** | Turn one master draft into social cards and threads | WeChat Cards incremental sync, Xiaohongshu 10 canvas styles × 4-up compare × 2× PNG export, X/Jike threads |
| **06 · Insights** | Measure real results and refine your voice | WeChat XLS analytics import, 7-day baseline comparison, distill personal writing Skills from 1–5 past articles |

---

## Highlights

![AI-tone QA and sponsor brief compliance check with inline annotations and diff review](detail/quality.webp)

- **Native DeepSeek Harness Integration**: Reuses your DSH host models out of the box with per-task model slots (drafting, paragraph edits, headlines, extraction) — no duplicate text API keys required.
- **Full-Screen Darkroom**: Separate annotation layers (boxes, arrows, numbering, blur, text), feathered mask inpainting that leaves untouched pixels byte-identical, and before/after slider comparison.
- **Zero Runtime Dependencies**: Pure JavaScript engine running locally on macOS, Windows, and Linux. Data lives in `~/.dsh/wechat-studio/` with cross-process locking, shared across DSH, Antigravity, and the standalone `wechat-studio` CLI, with optional R2 / Google Drive sync for the [Chrome Extension](https://chromewebstore.google.com/detail/bpfbalpkkhjembmoonpncflkkbcgcgch) — plus an official [Obsidian Community Plugin](https://community.obsidian.md/plugins/wechat-studio) sharing the same 15-style typesetting engine.

---

## Quick Start

1. Enable this plugin and open **WeChat Studio** from the DeepSeek Harness sidebar.
2. Press `⌘J` (`Alt+Shift+J` on Windows) anywhere to jot down ideas, or drag a `.md` file directly onto the desk.
3. Run AI-tone QA and preflight checks, generate covers or SMIL SVG cards, and preview across 15 typesetting skins.
4. Copy formatted HTML with one click, or push directly to WeChat Drafts and WeChat Cards.

![WeChat Studio Editorial workbench on desktop](detail/hero.webp)

---

## Links

- Source & Releases: [GitHub · lqshow/dsh-wechat-studio](https://github.com/lqshow/dsh-wechat-studio)
- Chrome Extension: [Chrome Web Store](https://chromewebstore.google.com/detail/bpfbalpkkhjembmoonpncflkkbcgcgch)
- Obsidian Plugin: [Obsidian Community Plugins](https://community.obsidian.md/plugins/wechat-studio) ([GitHub](https://github.com/lqshow/wechat-studio-obsidian))
- Cloud Sync Guide: [R2 / Google Drive Sync](https://github.com/lqshow/dsh-wechat-studio/blob/main/docs/cloud-sync-guide.md)
