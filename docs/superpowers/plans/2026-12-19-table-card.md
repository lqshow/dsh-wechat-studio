# 稿面高级表格插入与单表装裱 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add first-class high-craft table insertion, paper-surface live table rendering, a gallery-stage visual table builder modal (with Excel/Feishu/Markdown smart paste), and 6 WeChat-safe editorial table skins across the studio editor and WeChat layout engine.

**Architecture:** All table grammar parsing, directive handling (`<!-- table ... -->` tightly paired with standard GFM tables), paste parsing, and pure inline-CSS HTML rendering live in one zero-dependency ESM module (`src/table-card.js`) shared by `vendor/layout/layout.js`, `src/article.js`, `src/derive-markdown.js`, and `client/table-card.jsx`. Plain GFM tables stay 100% portable and automatically upgrade to the new default skin (`warm` on light styles, `noir` on `dark`/`noir` styles) while single tables can opt into any of the 6 skins with optional caption, footnote, column alignment, emphasis column, and summary row.

**Tech Stack:** Pure ESM JavaScript, React (JSX, bundled via existing build scripts), Node built-in test runner (`node:test` + `node:assert/strict`), WeChat Official Account whitelisted inline HTML/CSS.

**Spec:** [docs/superpowers/specs/2026-12-19-table-card-design.md](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/docs/superpowers/specs/2026-12-19-table-card-design.md)

## Global Constraints

- Zero runtime external dependencies in `src/table-card.js` and `client/table-card.jsx` (must bundle cleanly for main app, Antigravity panel, Chrome extension, and Obsidian plugin).
- WeChat HTML output MUST use inline styles only (`<section>`, `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<th>`, `<td>`, `<p>`, `<span>`, `<strong>`, `<code>`, `<a>`, `<sup>`); zero `<style>`, zero `class`, zero CSS variables, zero highlighter backgrounds on `**bold**` inside cells.
- `renderTableCardHtml` MUST use `T.main` / `T.soft` / `T.tint` / `T.line` verbatim without computing derived hexes so `vendor/layout/layout.js`'s `TOK` placeholder color swap (`#0A0B01`–`#0A0B05`) keeps working live.
- `table` element MUST use `border-collapse:separate;border-spacing:0;width:100%;` inside an `overflow-x:auto;-webkit-overflow-scrolling:touch;` wrapper; last body row has no bottom border.
- Preserve existing `媒体与分隔` group label in `client/editor-format.js` and existing `统计：...` report string format in `vendor/layout/layout.js`.
- Paragraph edit limit remains 20,000 characters; modal grid editor & paste importer enforce 2–12 cols × 1–60 data rows, caption ≤ 80 chars, note ≤ 160 chars, while `parseTableCardBlock` and `renderTableCardHtml` accept arbitrary valid GFM dimensions without truncation.

## Review Focus

1. **Escaped pipes (`\|`) & directive quotes (`\"`) surviving `cleanMd()` in `vendor/layout/layout.js`**: `cleanMd()` strips backslashes before `\|` and `\"` globally unless table lines and `<!-- table ... -->` lines are preserved — otherwise cells containing `A \| B` silently split into extra columns. Pinned in Task 2.
2. **Oversized or 1-column legacy GFM tables**: an existing article with 15 columns or 80 rows must still parse, render on paper, export to WeChat HTML, and never lose data or fall back to raw `<pre>`; only the modal editor disables visual editing and directs to「源码」. Pinned in Task 1 & Task 3.
3. **Explicit `style=warm` inside `dark`/`noir` articles & transparent `editorial` on dark paper**: `darkFix()` and `noirFix()` must NOT mutate explicit light table cards into broken half-dark/half-light tables, while transparent `editorial` must switch to ivory ink on `dark`/`noir` paper, and saving a `warm` table from the modal on a dark article must emit `style=warm`. Pinned in Task 1 & Task 2.
4. **Directive injection / malformed comment safety**: user typing `-->` or HTML `<script>` inside caption/note or cells must be sanitized/escaped so it cannot break the HTML comment directive or inject raw markup into WeChat HTML. Pinned in Task 1.
5. **External Markdown degradation & Zhuque plain text**: `plainMd()`, `plainOf()`, and `toPortableMarkdown()` must strip `<!-- table ... -->` completely (never leaking raw HTML comments into Zhuque checks or Zhihu/Blog exports) while preserving table content and cell inline degradation (`==`/`++`). Pinned in Task 2.

---

### Task 1: Core Table Engine (`src/table-card.js`)

**Files:**
- Create: `src/table-card.js`
- Create: `test/table-card.test.js`

**Interfaces:**
- Produces in `src/table-card.js`:
  - `TABLE_CARD_STYLES`: array of 6 style descriptors `{ id, name, en, badge, isDefault?, desc }` in order: `warm`, `editorial`, `atelier`, `compare`, `noir`, `ledger`.
  - `TABLE_CARD_STYLE_IDS`: `string[]` of the 6 ids.
  - `TABLE_LIMITS`: `{ minCols: 2, maxCols: 12, minRows: 1, maxRows: 60, maxCaption: 80, maxNote: 160 }`.
  - `isTableDirectiveLine(line: string) -> boolean`
  - `parseTableDirective(line: string) -> { style: string, explicitStyle: boolean, caption: string, note: string, emphasisCol: number, hasTotal: boolean } | null`
  - `isTableCardText(text: string) -> boolean`
  - `parseTableCardBlock(text: string) -> { style: string, explicitStyle: boolean, caption: string, note: string, emphasisCol: number, hasTotal: boolean, headers: string[], alignments: ('left'|'center'|'right')[], rows: string[][] } | null`
  - `isModalEditableTable(table) -> { ok: boolean, reason: string }`
  - `formatTableCardMarkdown(spec, options?: { explicitStyle?: boolean, layoutStyle?: string }) -> string`
  - `parsePastedTable(rawText: string, rawHtml?: string) -> { headers: string[], rows: string[][], alignments: ('left'|'center'|'right')[], emphasisCol: number } | null`
  - `resolveEffectiveTableStyle(spec, layoutStyle?: string) -> string`
  - `renderTableCardHtml(spec, theme?, options?: { renderLink?: (label, url) => string }) -> string`

- [ ] **Step 1: Write failing unit tests in `test/table-card.test.js`**

Write tests covering:
- `TABLE_CARD_STYLES` exports the exact 6 skins (`warm`, `editorial`, `atelier`, `compare`, `noir`, `ledger`).
- `parseTableCardBlock` parses:
  - bare GFM table with `:---`, `:---:`, `---:` alignments (`explicitStyle: false`, `style: ''`, `emphasisCol: -1`).
  - directive + GFM table (`<!-- table style=compare caption="测试" note="注" em=3 total=true -->`).
  - escaped pipes `A \| B` inside cells without splitting columns, unescaping to `A | B`.
  - oversized table (14 cols, 65 rows) and 1-column table both parse cleanly (`parseTableCardBlock` returns non-null) while `isModalEditableTable` returns `{ ok: false, reason }` with non-empty Chinese reason.
- `formatTableCardMarkdown`:
  - omits `<!-- table ... -->` when `style === 'warm'`, `explicitStyle: false`, light `layoutStyle`, and no caption/note/em/total.
  - emits `<!-- table style=warm -->` when `explicitStyle: true` (e.g. chosen on a `dark`/`noir` article).
  - escapes `|` inside cell values as `\|` and strips `-->` from caption/note so round-trip `parseTableCardBlock(formatTableCardMarkdown(spec))` matches.
- `parsePastedTable`:
  - parses TSV (Excel/Feishu), HTML `<table>` (`rawHtml`), Markdown pipe table, and quoted CSV (`"a,b",100`).
  - rejects >12 cols or >60 rows with a clear Chinese Error (or returns error/throws consistently — let `parsePastedTable` throw descriptive `Error` on over-limit tables and return `null` when input is not tabular).
  - auto-sets right alignment and `emphasisCol` when the last column is predominantly numeric (`272 Tapies`, `¥68`, `9.4 / 10`).
- `renderTableCardHtml`:
  - for all 6 skins with `TOK` placeholder theme (`main: '#0A0B01'`, `soft: '#0A0B02'`, `tint: '#0A0B03'`, `line: '#0A0B04'`, `mark: '#0A0B05'`):
    - uses `border-collapse:separate;border-spacing:0;` and `overflow-x:auto;`
    - strips `<script>` / escapes raw HTML in cells, caption, note
    - `**272 Tapies**` renders `<strong style="font-weight:700;color:...` with NO `linear-gradient` and NO `#0A0B05` highlighter
    - `==胜出==` renders rounded pill `<span>`, `` `51s` `` renders `<code>`, `~~旧~~` renders line-through
    - respects `text-align:right` / `text-align:center` from `alignments`
    - preserves `TOK` tokens verbatim in `atelier` and `compare` skins
  - bare table (`style: ''`) resolves to `warm` on `std` and `noir` on `dark`/`noir`.
  - `editorial` with `{ st: 'dark' }` or `{ st: 'noir' }` switches rules/text to ivory (`#E8E4DC` / `#F3F0EA`) on transparent background.
  - custom `renderLink` callback is invoked for `[label](url)` inside cells.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/table-card.test.js`
Expected: FAIL with module not found (`Cannot find module '../src/table-card.js'`).

- [ ] **Step 3: Implement `src/table-card.js`**

Implement all exported functions matching the exact visual tokens verified in the browser showcase (`warm`, `editorial` light+dark, `atelier`, `compare`, `noir`, `ledger`), GFM alignment + escaped-pipe splitting, directive tokenizer (`style`, `caption`, `note`, `em`, `total` with safe quote/comment-end sanitization), `parsePastedTable` (HTML `<table>` regex/tag-safe parser that works in both Node & browser without DOM dependency, TSV, Markdown, CSV), and `renderTableCardHtml`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/table-card.test.js`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/table-card.js test/table-card.test.js
git commit -m "feat(table): add pure table-card parser, paste importer, and 6-skin WeChat HTML engine"
```

---

### Task 2: Layout Engine, Article Model & Portable Export Integration

**Files:**
- Modify: `vendor/layout/layout.js` (`cleanMd`, `plainMd`, `darkFix`, `noirFix`, `table`, `artTable`, main loop lines ~1925-1934)
- Modify: `src/article.js:174-200` (`blockKind`, `plainOf`)
- Modify: `src/derive-markdown.js:115-182` (`portableBlocks`)
- Modify: `test/fixtures/layout-golden/expected.json`
- Modify: `test/layout-golden.test.js`
- Modify: `test/table-card.test.js`

**Interfaces:**
- Consumes from Task 1 (`src/table-card.js`): `isTableCardText`, `isTableDirectiveLine`, `parseTableCardBlock`, `renderTableCardHtml`.
- Produces:
  - `vendor/layout/layout.js` renders both bare GFM tables and directive-prefixed tables through `renderTableCardHtml`, protects table blocks from `darkFix()`/`noirFix()` using an internal sentinel stripped right after `darkFix`/`noirFix`, preserves `\|` and directive lines in `cleanMd()`, and strips `<!-- table ... -->` in `plainMd()`.
  - `src/article.js` `blockKind(text)` returns `'table'` for directive-prefixed and bare GFM tables; `plainOf(text)` strips leading `<!-- table ... -->`.
  - `src/derive-markdown.js` `portableBlocks()` degrades directive tables to clean GFM tables (plus optional `**caption**` above and `> note` below) with inline WeChat syntax (`==`/`++`) downgraded.

- [ ] **Step 1: Write failing integration tests in `test/table-card.test.js` and `test/layout-golden.test.js`**

Add tests asserting:
- `blockKind` returns `'table'` for `<!-- table style=editorial -->\n| A | B |\n| --- | ---: |\n| 1 | 2 |`; `isCheckable` returns `false`; `plainOf` does not contain `<!-- table`.
- `toPortableMarkdown` strips `<!-- table ... -->`, outputs `**表题**` before and `> 表注` after when present, keeps clean GFM table, and converts `==胜出==` to `**胜出**`.
- `renderFragment` in `vendor/layout/layout.js`:
  - preserves right/center alignment (`text-align:right`, `text-align:center`) from GFM separator row.
  - respects `<!-- table style=compare caption="横评" em=3 -->` and does not render the HTML comment as a paragraph.
  - preserves escaped pipe `A \| B` inside a cell as `A | B` without splitting columns.
  - collects external `[Factory](https://factory.ai)` links inside table cells into article footnotes (`[1]`) while keeping `mp.weixin.qq.com` as `<a>`.
  - in `style: 'noir'` and `style: 'dark'`:
    - bare table defaults to `noir` skin (`#14171C`).
    - explicit `style=warm` stays white card (`background:#FFFFFF`, NOT mangled by `darkFix`/`noirFix` into `#191715` or `#151A21`) and leaves zero sentinel markers in HTML.
    - explicit `style=editorial` adapts to ivory ink (`#E8E4DC` / `#F3F0EA`).
  - `plainMd` strips `<!-- table ... -->` directive lines.

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `node --test test/table-card.test.js test/layout-golden.test.js`
Expected: FAIL on new assertions.

- [ ] **Step 3: Wire `src/table-card.js` into `src/article.js`, `src/derive-markdown.js`, and `vendor/layout/layout.js`**

- In `src/article.js`: import `isTableCardText`, `isTableDirectiveLine` from `./table-card.js`; use `isTableCardText(text)` in `blockKind(text)`; strip directive lines in `plainOf(text)`.
- In `src/derive-markdown.js`: import `parseTableCardBlock` from `./table-card.js`; handle `blockKind(trimmed) === 'table'` in `portableBlocks()` by stripping the directive, rebuilding clean GFM lines (applying `transformInlineSyntax`), prepending `**caption**` if set and appending `> note` if set.
- In `vendor/layout/layout.js`:
  - Import `isTableDirectiveLine`, `parseTableCardBlock`, `renderTableCardHtml` from `../../src/table-card.js`.
  - In `cleanMd(md)`: preserve `isTableDirectiveLine(strip(ln))` untouched, and on table rows (lines starting/containing `|` outside fences) preserve `\|` so `ESC_RE` does not unescape pipe delimiters.
  - In `plainMd(md)`: skip `isTableDirectiveLine(s)`.
  - In `renderBody`: when `isTableDirectiveLine(s)` is immediately followed by a valid GFM table (`i + 1` header + `i + 2` separator), consume the directive line + table lines together and pass to `renderTableCardHtml(parsed, T, { renderLink })`; do the same for bare GFM tables. Wrap emitted table HTML in internal sentinels (`\uE000TABLE_CARD\uE001...\uE000/TABLE_CARD\uE001`), skip sentinel regions inside `darkFix()` and `noirFix()`, and strip sentinels before returning from `renderPage` / `renderFragment` (ensure `fixEmpty` or post-process strips sentinels for ALL styles!).
  - Remove now-unused legacy `table()` and `artTable()` helpers (confirm no other call sites exist).
  - Regenerate `test/fixtures/layout-golden/expected.json`'s `page.bytes` and `page.sha256` from the verified new `renderPage` output (verify report line `统计：图片 2，图注 3，视频占位 1，动画卡 4，滑动卡 1` is unchanged and diff only reflects the upgraded table HTML).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/table-card.test.js test/layout-golden.test.js`
Expected: PASS (including byte-accurate golden snapshot and all 5 art styles regression checks).

- [ ] **Step 5: Commit**

```bash
git add src/article.js src/derive-markdown.js vendor/layout/layout.js test/table-card.test.js test/layout-golden.test.js test/fixtures/layout-golden/expected.json
git commit -m "feat(layout): upgrade WeChat table rendering with 6 skins, GFM alignment, and portable export"
```

---

### Task 3: Insert Menu Entry & Paper Live Table Block (`TableCardBlock`)

**Files:**
- Modify: `client/editor-format.js`
- Create: `client/table-card.jsx` (initial `TableCardBlock` + shared swatch/theme helpers; `TableCardInsert` added in Task 4)
- Modify: `client/app.jsx` (`InsertItemGlyph`, `BlockBody`, paper block branch around L2314-2339, `Editor.format` around L1717-1748)
- Modify: `client/styles.css` (insert menu icon color `.ws-fp-ico.is-table` + `.ws-paper-table*`)
- Modify: `test/gallery.test.js`

**Interfaces:**
- Consumes from Task 1: `isTableCardText`, `parseTableCardBlock`, `isModalEditableTable`, `resolveEffectiveTableStyle`, `renderTableCardHtml`, `formatTableCardMarkdown`, `TABLE_CARD_STYLES`.
- Produces in `client/editor-format.js`:
  - `insertFormats` includes `['table', '高级表格']` in the `媒体与分隔` group (before `['rule', '分隔线']`).
  - `cardMarkdown('table', title, value)` delegates to `formatTableCardMarkdown(value)`.
  - `formatSelection` fallback for `'table'` inserts a clean 3-column default Markdown table when called without `card`.
- Produces in `client/table-card.jsx`:
  - `TableCardBlock({ text, layoutStyle, palette, onEdit, onEditSource })`: renders live WeChat-safe table HTML on the paper with top bar (`表格 · <皮肤名>`), `复制表格`, `编辑表格` (disabled with clear tooltip if `!isModalEditableTable(table).ok`), and `源码`.

- [ ] **Step 1: Write failing test in `test/gallery.test.js` (or `test/table-card.test.js`)**

Test that:
- `insertFormats.find(g => g.label === '媒体与分隔').items` includes `['table', '高级表格']`.
- `formatSelection('', 0, 0, 'table')` produces a valid GFM table recognized by `isTableCardText`.
- `cardMarkdown('table', '', { style: 'editorial', headers: ['项目', '数值'], alignments: ['left', 'right'], rows: [['A', '10']] })` produces the expected directive + GFM table.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/gallery.test.js test/table-card.test.js`
Expected: FAIL (missing `'table'` item in `insertFormats` and `cardMarkdown` handling).

- [ ] **Step 3: Implement `client/editor-format.js`, `TableCardBlock` in `client/table-card.jsx`, and wire into `client/app.jsx` & `client/styles.css`**

- Update `client/editor-format.js` with `['table', '高级表格']` in `媒体与分隔`, `cardMarkdown('table', ...)`, and `formatSelection` fallback.
- Create `client/table-card.jsx` exporting `isTableCardText`, `TableCardBlock`, and a stub/placeholder `TableCardInsert` (completed in Task 4 — or keep modal wiring in Task 4 so Task 3 compiles cleanly and renders real tables on paper immediately!).
- Update `client/app.jsx`:
  - Add `case 'table':` table-grid SVG icon in `InsertItemGlyph`.
  - In `BlockBody`: for `kind === 'table'`, if `parseTableCardBlock(text)` succeeds, render `<TableCardBlock text={text} layoutStyle={layoutPreferences?.style} palette={palette} onEdit={onEdit} onEditSource={onEditSource} />`; otherwise keep `<pre className="ws-pre">{text}</pre>`.
  - In paper block list (around L2314-2339): add `isTableCardText(block.text)` branch (alongside `isSvgCardText` and `isVideoCardText`) so clicking `复制表格` / `编辑表格` / `源码` works without nested `<button>` issues, and unsaved draft indicator still renders.
- Add `.ws-paper-table*` and `.ws-fp-ico.is-table` styles in `client/styles.css` matching `.ws-paper-video*`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/gallery.test.js test/table-card.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/editor-format.js client/table-card.jsx client/app.jsx client/styles.css test/gallery.test.js test/table-card.test.js
git commit -m "feat(paper): add table insert menu entry and live paper TableCardBlock rendering"
```

---

### Task 4: Gallery-Stage Visual Table Builder Modal (`TableCardInsert`)

**Files:**
- Modify: `client/table-card.jsx` (implement full `TableCardInsert` + `TableStyleSwatch`)
- Modify: `client/app.jsx` (`Editor.format` `'table'` modal open, paper `TableCardBlock` `onEdit` modal open, `tableCardModal` global keyboard guard L5071, top-level mount L5786/L5852)
- Modify: `client/styles.css` (`.ws-table-dialog*`, grid editor, column controls, paste bar, skin swatches)

**Interfaces:**
- Consumes from Task 1: `TABLE_CARD_STYLES`, `TABLE_LIMITS`, `parseTableCardBlock`, `parsePastedTable`, `formatTableCardMarkdown`, `resolveEffectiveTableStyle`, `renderTableCardHtml`, `isModalEditableTable`.
- Consumes from `client/motion.jsx` & `client/state.js`: `useDialogClose`, `copyRichText`.
- Produces:
  - `TableCardInsert({ card, layoutStyle, palette, onInsert, onClose, Icon })`: modal dialog mirroring `VideoCardInsert`.
  - Top-level `tableCardModal` state slot in `client/app.jsx` (identical pattern to `videoCardModal`).

- [ ] **Step 1: Implement `TableCardInsert` in `client/table-card.jsx`**

Build the complete interactive modal matching the approved spec:
- **Initialization**:
  - If `card.selection` parses via `parseTableCardBlock` and passes `isModalEditableTable`, load its headers, rows, alignments, `emphasisCol`, `hasTotal`, `caption`, `note`, `explicitStyle`, and effective `style`.
  - Else if `card.selection` parses via `parsePastedTable` (user selected raw TSV/CSV/pipe text), prefill from pasted table.
  - Else seed with a clean 3-column × 3-row starter template (or realistic placeholder like `项目 / 说明 / 数值` with last column right-aligned).
- **Preview Stage (top/left)**:
  - Live `renderTableCardHtml` output.
  - Controls: `桌面 600px` / `手机 375px` width toggle, `浅底` / `暗底` stage background toggle (passes `st: 'dark'` when dark stage selected so `editorial` dark ink previews faithfully!), and `复制富文本` button.
- **Skin Picker**:
  - 6 cards with crisp miniature SVG swatches (`TableStyleSwatch`) reflecting each skin's actual visual geometry (`warm` rounded card, `editorial` three horizontal rules, `atelier` tinted header card, `compare` highlighted column band, `noir` dark obsidian panel, `ledger` subtle zebra + summary line).
  - Clicking a skin sets `style` and marks `explicitStyle = true` whenever the chosen skin differs from the article's auto-default (`noir` on dark/noir, `warm` on light) OR when explicitly re-selecting `warm` on a dark/noir article.
- **Metadata Controls**:
  - Optional `表题` (max 80 chars), `表注 / 单位` (max 160 chars), and `末行为汇总行` checkbox/toggle.
- **Visual Grid Editor**:
  - Header controls per column: alignment cycle (`左` / `中` / `右`), `★ 重点列` toggle, move left/right, delete column (disabled when `cols <= 2`).
  - Row controls per row: move up/down, delete row (disabled when `rows <= 1`).
  - Inline `<input>` cells for headers & body with Tab/Enter smooth navigation and subtle inline-syntax hint (`支持 **加粗**、==标签==、\`代码\``).
  - Action strip: `+ 加一行` (capped at 60), `+ 加一列` (capped at 12), `粘贴导入 Excel / 飞书 / Markdown` toggleable paste box + dialog-level `onPaste` listener (when pasting multi-cell HTML `<table>` or multi-line TSV outside a single-line plain paste) with one-click「撤回粘贴」banner!
- **Footer**:
  - Shows `X 列 × Y 行` + generated Markdown character count (error message if > 20,000 chars or invalid).
  - `取消` and `插入表格` / `更新表格` submit buttons (handles async `onInsert` errors cleanly like `VideoCardInsert`).

- [ ] **Step 2: Wire `tableCardModal` into `client/app.jsx` and add styles in `client/styles.css`**

- In `client/app.jsx`:
  - Add `'table'` to `opensModal` list in the insert popover (L1848) and modal intercept list in `Editor.format` (L1717).
  - When `id === 'table'` in `Editor.format`: if `start === end && isTableCardText(draft.text)`, select the whole block (`0..draft.text.length`); check `isModalEditableTable` if existing table is oversized (show toast directing to source editing instead of opening truncated modal); otherwise open `setState({ tableCardModal: { ... } })`.
  - In paper block `isTableCardText(block.text)` branch: pass `onEdit` opening `tableCardModal` that saves via `act('block/update', ...)` and clears `paragraphDrafts`, and `onEditSource` calling `openParagraph(article.id, block.id)`.
  - Add `state.tableCardModal` to global keydown guard (L5071).
  - Read `const tableCardModal = useStudio(s => s.tableCardModal)` and render `{tableCardModal ? <TableCardInsert {...tableCardModal} Icon={Icon} /> : null}` next to `videoCardModal` (L5852).
- In `client/styles.css`: add refined, clean styles for `.ws-table-dialog`, preview stage (600px / 375px), 6-skin mini swatches, grid editor, column control bars, paste import drawer, and dark-mode compatibility.

- [ ] **Step 3: Build frontend and verify zero bundling or syntax errors**

Run: `npm run build`
Expected: Clean build with exit code 0.

- [ ] **Step 4: Commit**

```bash
git add client/table-card.jsx client/app.jsx client/styles.css
git commit -m "feat(editor): add gallery-stage TableCardInsert visual builder and smart paste"
```

---

### Task 5: Full Verification, Multi-Target Build & Live Browser Smoke Check

**Files:**
- Verify all modified/created files and build outputs (do not commit unrelated generated artifacts unless tracked by repo build rules — check `git status`).

- [ ] **Step 1: Run the entire test suite**

Run: `npm test`
Expected: 100% PASS, zero failures or regressions.

- [ ] **Step 2: Verify Antigravity, Chrome, and Obsidian builds compile cleanly**

Run: `npm run build && npm run build:antigravity && npm run build:chrome && npm run build:obsidian` (check `package.json` scripts first and avoid dirtying tracked dist files unless expected).
Expected: All builds succeed with exit code 0.

- [ ] **Step 3: Check `git status` and review diff against every requirement in the spec**

Run: `git status --short && git diff --stat`
Expected: Only clean, intentional files changed; every spec requirement verified.

---

## Self-Review Checklist (Completed)

- **Spec coverage**: §4.1 (`src/table-card.js` grammar, 6 skins, WeChat HTML, smart paste) → Task 1; §4.3 (`src/article.js`, `src/derive-markdown.js`, `vendor/layout/layout.js` including `darkFix`/`noirFix`/`cleanMd`/`plainMd` + golden baseline) → Task 2; §4.2.1–4.2.2 (insert menu, glyph, `TableCardBlock` on paper) → Task 3; §4.2.3 (`TableCardInsert` gallery-stage modal + `tableCardModal` wiring) → Task 4; §5 (tests & multi-target build verification) → Task 5.
- **Interface consistency**: All exported symbol names (`TABLE_CARD_STYLES`, `TABLE_LIMITS`, `isTableCardText`, `isTableDirectiveLine`, `parseTableCardBlock`, `isModalEditableTable`, `formatTableCardMarkdown`, `parsePastedTable`, `resolveEffectiveTableStyle`, `renderTableCardHtml`, `TableCardBlock`, `TableCardInsert`, `tableCardModal`) match across every task.
- **Review Focus coverage**: All 5 high-risk failure modes are explicitly pinned with tests in their owning tasks.
