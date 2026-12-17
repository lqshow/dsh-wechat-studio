# 贴图创作台行内 @ 胶囊 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把贴图创作台的 `<textarea>` 换成手写 `contenteditable` 编辑器，`@` 引用显示为行内原子胶囊，可点击跳文章、可整块删除，并与 `refs` 双向同步。

**Architecture:** 纯文本 `prompt` + `refs` 仍是落盘与状态的唯一形态；新纯函数把二者解析成片段（text / mention）。编辑器编辑期间以 DOM 为准、每次输入序列化回纯文本，只在外部变化时按片段重建 DOM。首页负责插入、移除、`refs` 同步、跳文章与草稿接回。

**Tech Stack:** React 18（无新依赖）、原生 Selection/Range、node:test、esbuild。

**Spec:** `docs/superpowers/specs/2026-12-16-newspic-inline-mention-chips-design.md`

## Global Constraints

- 不改 `package.json` 的 `dependencies`，不引任何富文本库。
- `work.input.prompt` 只存纯文本（`@<标题> `），`work.input.refs` 存引用数组，绝不存 HTML；服务端不改。
- `client/newspic-materials.js` 零 `node:` / `document` / `window` 依赖。
- 跨宿主构建零报错：`npm run build && npm run build:antigravity && npm run build:chrome && npm run build:obsidian && npm run check:package`；`npm test` 全过。
- 样式只用现有 CSS 变量；适配四套皮肤（classic / editorial / landscape / orbit）、四套色板、暗色 `body[data-ds-dark-theme] .ws-root`；不用 `transition: all`；`prefers-reduced-motion` 去掉过渡。
- 输入法组合中（`compositionstart`~`compositionend`）不改 DOM、不重建、不弹关候选、不处理快捷键。
- 胶囊：`contenteditable="false"`，标题单行省略 `max-width: 240px`，`title` 为完整标题；稿面胶囊 `title="点击查看文章：<完整标题>"`；× 按钮 `aria-label="移除 <完整标题>"`。
- 编辑区：`min-height: 62px; max-height: 240px; overflow-y: auto`；placeholder 文案沿用「输入一句想法、粘贴截图，或输入 @ 引用备稿与文章…」，用 `:empty::before { content: attr(data-placeholder) }`；获焦无内层直角框。
- 新文案只有一条：跳文章失败 toast「这篇文章打不开了」。
- 提交：`git add -- <paths>` / `git commit -m "<msg>" -- <paths>`，结尾 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；`dist/client.js` 单独 `chore: rebuild client bundle` 提交。

## Review Focus

1. 中文输入法打 `@` 或在胶囊旁打中文：组合期间不重建 DOM、不丢字、候选不闪；组合结束后 prompt 与 DOM 一致。（Task 2 浏览器步骤 + Task 3 浏览器步骤）
2. 删光所有内容（含最后一个胶囊）后：编辑区子节点为空、placeholder 显示、`hasInput` 为假、按钮禁用、草稿存空。（Task 1 `syncRefsAfterEdit` 用例 + Task 3 浏览器步骤）
3. 胶囊在行首、行尾、紧邻换行或两个胶囊相邻时，序列化往返无损。（Task 1 往返用例）
4. 接回的草稿在别处已被生成（不再是 draft）或已删除：不接回、清掉记录、输入框为空，不报错。（Task 4 测试）
5. 粘贴网页富文本：只进纯文本，`\r\n` 规整为 `\n`；粘贴图片走上传。（Task 2 浏览器步骤）

---

### Task 1: 片段解析与 refs 同步（纯模型）

**Files:**
- Modify: `client/newspic-materials.js`
- Test: `test/newspic-materials.test.js`

**Interfaces:**
- Consumes: 现有 `removeMentionToken(text, label)`、`removeRefAndMention(prompt, refs, id)`。
- Produces:
  - `refMentionLabels(ref) -> string[]`：`[mentionLabel, originalName]` 去空去重。
  - `parsePromptSegments(text, refs) -> Segment[]`，`Segment = { type: 'text', text } | { type: 'mention', refId, kind, label, raw }`，`raw === '@' + label`。
  - `serializePromptSegments(segments) -> string`。
  - `syncRefsAfterEdit(prevText, nextText, refs) -> refs`。
  - `trayRefs(refs, segments) -> refs`：返回托盘应显示的引用（图片引用 `hash` 且 `mimeType` 以 `image/` 开头，或正文里没有胶囊的引用）。

- [ ] **Step 1: 写失败测试**（追加到 `test/newspic-materials.test.js`）

```js
const R = [
  { id: 'a1', kind: 'article', originalName: '番茄工作法', mentionLabel: '番茄工作法' },
  { id: 'a2', kind: 'article', originalName: '番茄' },                       // 旧草稿无 mentionLabel
  { id: 'p1', kind: 'prep', originalName: 'Note (A+B). 早安！', mentionLabel: 'Note (A+B). 早安！' },
  { id: 'img', kind: 'asset', hash: 'h', mimeType: 'image/png', originalName: 'x.png', mentionLabel: '海报' },
  { id: 'up', kind: 'asset', hash: 'u', mimeType: 'text/markdown', originalName: 'doc.md' },
]
test('parsePromptSegments：最长匹配、特殊字符、兜底 originalName、边界', () => {
  const segs = parsePromptSegments('讲 @番茄工作法 和 @番茄 再看@Note (A+B). 早安！\n@海报 @AB', R)
  assert.deepEqual(segs.filter(s => s.type === 'mention').map(s => s.refId), ['a1', 'a2', 'p1', 'img'])
  assert.equal(segs.find(s => s.refId === 'p1').raw, '@Note (A+B). 早安！')
  assert.ok(segs.every(s => s.type === 'text' || s.raw === '@' + s.label))
  assert.deepEqual(parsePromptSegments('纯文本', R), [{ type: 'text', text: '纯文本' }])
  assert.deepEqual(parsePromptSegments('', R), [])
})
test('serializePromptSegments：往返无损（行首行尾、相邻胶囊、换行、行尾空格）', () => {
  for (const t of ['@番茄 ', '@番茄工作法 @番茄 ', '首\n@海报\n尾  ', '@海报@番茄 ', '  @番茄\n\n', '无'])
    assert.equal(serializePromptSegments(parsePromptSegments(t, R)), t)
})
test('syncRefsAfterEdit：删最后一个胶囊才移除；上传素材不动', () => {
  assert.deepEqual(syncRefsAfterEdit('@番茄 @番茄 x', '@番茄 x', R).map(r => r.id), R.map(r => r.id))
  assert.deepEqual(syncRefsAfterEdit('@番茄 x', ' x', R).map(r => r.id), ['a1', 'p1', 'img', 'up'])
  assert.deepEqual(syncRefsAfterEdit('@海报 ', '', R).map(r => r.id), ['a1', 'a2', 'p1', 'up'])
  assert.deepEqual(syncRefsAfterEdit('doc.md', '', R), R)
})
test('trayRefs：图片与无胶囊引用留在托盘', () => {
  const segs = parsePromptSegments('@番茄工作法 @海报 ', R)
  assert.deepEqual(trayRefs(R, segs).map(r => r.id), ['a2', 'p1', 'img', 'up'])
})
test('newspic-materials.js 零 node:/DOM 依赖', async () => {
  const src = await (await import('node:fs/promises')).readFile(new URL('../client/newspic-materials.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /\bnode:|\bdocument\b|\bwindow\b/)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/newspic-materials.test.js`
Expected: FAIL（`does not provide an export named 'parsePromptSegments'`）

- [ ] **Step 3: 实现**：在 `client/newspic-materials.js` 实现上述 5 个函数。匹配规则与 `removeMentionToken` 一致（字面量 `indexOf`、`@label` 后须是空白或结尾）；同一位置所有引用的所有标签中取最长；同标签按 `refs` 顺序归第一个。`syncRefsAfterEdit`：在 prevText 里有胶囊、nextText 里没有的 refId 移除。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/newspic-materials.test.js`
Expected: PASS

- [ ] **Step 5: 提交** `feat(newspic): parse prompt into mention segments and sync refs`

---

### Task 2: `NewspicMentionEditor` 编辑器与胶囊样式

**Files:**
- Create: `client/newspic-mention-editor.jsx`
- Modify: `client/styles.css`（新 `ws-newspic-editor` / `ws-newspic-chip*` 段，放在 `.ws-newspic-textarea` 规则旁）
- Test: `test/newspic-mention-editor.test.js`

**Interfaces:**
- Consumes: Task 1 的 `parsePromptSegments`、`serializePromptSegments`。
- Produces:
  - `export function chipView(ref, segment) -> { className, label, title, removeLabel, clickable, icon }`（纯函数）：`className` 含 `ws-newspic-chip is-<kind>`；稿面且有 `ref.id` 时 `clickable: true`、`title: '点击查看文章：' + label`，否则 `title: label`；`removeLabel: '移除 ' + label`；`icon` ∈ `'article'|'prep'|'image'|'template'|'file'`（图库图片/图片附件为 `image`）。
  - `export const NewspicMentionEditor = React.forwardRef(function NewspicMentionEditor({ value, refs, placeholder, composing, onChange, onSelectionChange, onKeyDown, onPaste, onFocusChange, onComposingChange, onChipRemove, onChipOpen }, ref))`
    - `onChange(text)`：每次非组合输入后的序列化文本。
    - `onSelectionChange({ start, end })`：纯文本偏移（胶囊计 `raw` 长度）。
    - `onKeyDown(event) -> boolean`：父级返回 `true` 表示已处理（菜单键），编辑器不再做自己的处理。
    - `onPaste(files)`：剪贴板有文件时调用；纯文本粘贴编辑器自己处理。
    - `onChipRemove(refId)`、`onChipOpen(refId)`。
    - ref 句柄：`{ focus(), setCaret(offset), getCaret() -> { start, end } }`。

- [ ] **Step 1: 写失败测试** `test/newspic-mention-editor.test.js`（esbuild 打包 + `renderToStaticMarkup`，模式同 `test/newspic-page-strip.test.js`）

```js
// chipView
assert.deepEqual(pick(chipView({ id: 'a1', kind: 'article' }, { label: '番茄工作法' })),
  { clickable: true, title: '点击查看文章：番茄工作法', removeLabel: '移除 番茄工作法', icon: 'article' })
assert.equal(chipView({ id: 'p', kind: 'prep' }, { label: '备' }).clickable, false)
assert.equal(chipView({ id: 'i', kind: 'asset', hash: 'h', mimeType: 'image/png' }, { label: '海报' }).icon, 'image')
assert.equal(chipView({ id: 't', kind: 'template' }, { label: 'T' }).icon, 'template')
// 静态渲染：编辑区壳
const html = renderToStaticMarkup(<NewspicMentionEditor value="" refs={[]} placeholder="输入一句想法、粘贴截图，或输入 @ 引用备稿与文章…" />)
assert.match(html, /contenteditable="true"/)
assert.match(html, /role="textbox"/)
assert.match(html, /aria-multiline="true"/)
assert.match(html, /data-placeholder="输入一句想法、粘贴截图，或输入 @ 引用备稿与文章…"/)
```

- [ ] **Step 2: 跑测试确认失败** — `node --test test/newspic-mention-editor.test.js`，Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `client/newspic-mention-editor.jsx`
  - React 只渲染空的 `<div className="ws-newspic-editor" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" data-placeholder>`；子节点全部由 `useLayoutEffect` 命令式构建。
  - 重建条件：`value !== lastSerializedRef.current` 且不在组合中；按 `parsePromptSegments(value, refs)` 生成文本节点与胶囊 `<span contenteditable="false" data-ref-id data-raw>`（结构见 spec「DOM 形态」，用 `chipView` 取类名/文案/图标）；文本以 `\n` 结尾时追加 `<br data-sentinel>`；空文本不留任何子节点。`refs` 中胶囊标签变化（如 `refs` 新增引用）也触发重建。
  - 序列化（`input` 事件，非组合中；`compositionend` 后一次）：遍历子树，文本节点取 `nodeValue`，胶囊取 `data-raw`，`data-sentinel` 忽略，浏览器插入的 `<br>` 计 `\n`、块级 `<div>` 前补 `\n`；结果写入 `lastSerializedRef` 再 `onChange`。
  - 光标偏移 ↔ DOM 位置换算：同一遍历规则；`setCaret(offset)` 落到胶囊边界时放在胶囊之后。
  - 键盘：先调 `onKeyDown(event)`，返回 `true` 则停止；`Enter`/`Shift+Enter` → 阻止默认、插入 `\n`；`Backspace` 选区折叠且前一个兄弟（跳过空文本节点）是胶囊 → 删掉它；`Delete` 对称处理后一个胶囊；之后都序列化一次。
  - 粘贴/拖放：有文件 → `preventDefault` + `onPaste(files)`；否则 `preventDefault`，取 `text/plain`，`\r\n`→`\n`，在选区插入文本节点，序列化。
  - 胶囊点击：× → `stopPropagation` + `onChipRemove(refId)`；主体且 `clickable` → `onChipOpen(refId)`；其他 → 光标放到胶囊后。
  - CSS（`client/styles.css`）：`.ws-newspic-editor`（继承原 `.ws-newspic-textarea` 字号行高、`white-space: pre-wrap`、`word-break: break-word`、高度规则、`outline: 0`；`.ws-root .ws-newspic-editor:focus-visible { outline: 0 }`；`:empty::before` placeholder 用 `var(--ink3)`、`pointer-events: none`）；`.ws-newspic-chip`（`display: inline-flex`、`vertical-align` 对齐基线、浅底 `color-mix(in srgb, var(--accent) 9%, var(--card))`、`1px solid color-mix(in srgb, var(--accent) 22%, var(--line))`、圆角 6px、字号小一号、`user-select: all`）、`.ws-newspic-chip-label`（`max-width: 240px` 单行省略）、`.ws-newspic-chip.is-clickable:hover`（手型 + 底色加深）、`.ws-newspic-chip-x`（16px 圆角按钮、`:focus-visible` 描边）；暗色下底色用 `--accent` 18%；`@media (prefers-reduced-motion: reduce)` 去掉 chip 过渡。

- [ ] **Step 4: 跑测试确认通过** — `node --test test/newspic-mention-editor.test.js`，Expected: PASS

- [ ] **Step 5: 浏览器自测（临时页面，不提交）**：用 esbuild 把编辑器打成临时页面（放 scratchpad），在内置浏览器里验证：重建后光标位置、Enter 换行与行尾换行可见、Backspace 删胶囊、粘贴网页富文本只剩纯文本、中文输入法组合期间不重建（模拟：`compositionstart` 后改 `value` 不重建，`compositionend` 后再同步）。在报告里写结果。

- [ ] **Step 6: 提交** `feat(newspic): contenteditable mention editor with atomic chips`

---

### Task 3: 接入创作台：插入、删除、同步、托盘、菜单键盘

**Files:**
- Modify: `client/newspic-composer.jsx`、`client/newspic-home.jsx`、`client/material-mentions.jsx`
- Test: `test/newspic-materials.test.js`（如需补）、`test/newspic-composer-tray.test.js`（新，静态渲染）、`test/newspic-home-hooks.test.js`（保持通过）

**Interfaces:**
- Consumes: Task 1 全部；Task 2 `NewspicMentionEditor` 与句柄。
- Produces: `NewspicComposer` 新增 props `editorRef`、`onChipRemove(refId)`、`onChipOpen(refId)`、`onEditorKeyDown(event) -> boolean`，删除 `textareaRef`；`MaterialMentionsMenu` 继续用 `activeIndex` prop（已有）。

- [ ] **Step 1: 写失败测试** `test/newspic-composer-tray.test.js`：静态渲染 `NewspicComposer`，`prompt='@番茄工作法 讲'`，`refs` 含稿面 a1（mentionLabel 番茄工作法）、图片 img、上传 doc.md：

```js
assert.doesNotMatch(html, /<textarea/)
assert.match(html, /ws-newspic-editor/)
assert.doesNotMatch(html, /移除 番茄工作法/)   // 编辑区静态渲染为空，出现即来自托盘：稿面不应重复
assert.match(html, /移除 x\.png/)               // 图片仍在托盘
assert.match(html, /移除 doc\.md/)              // 上传文件仍在托盘
```

- [ ] **Step 2: 跑测试确认失败** — `node --test test/newspic-composer-tray.test.js`，Expected: FAIL（仍渲染 textarea）

- [ ] **Step 3: 实现**
  - `newspic-composer.jsx`：`<textarea>` 换成 `NewspicMentionEditor`（传 `value=prompt`、`refs`、`composing`、回调）；`onChange` 时同时 `onSelectionChange` 写 `selectionRef`；托盘改为渲染 `trayRefs(refs, parsePromptSegments(prompt, refs))`；示例按钮条件不变；删掉 textarea 自适应高度的 `useLayoutEffect`。
  - `newspic-home.jsx`：
    - `textareaRef` → `editorRef`；`focus()` 调用点不变语义；`expandComposer` 改为 `editorRef.current?.focus(); editorRef.current?.setCaret(selectionRef.current.start)`。
    - `onPromptChange(next)`：`setRefs(prev => syncRefsAfterEdit(prompt, next, prev))` 后 `setPrompt(next)`。
    - 插入候选（普通与图库两条路径）后：`requestAnimationFrame(() => editorRef.current?.setCaret(新光标偏移))`；普通路径用 `insertMentionToken` 返回的 `cursor`；图库路径用插入后文本中该 token 结尾 + 1。
    - `onChipRemove(refId)` 与托盘 × 共用现有 `removeRefAndMention`。
    - 菜单键盘：新增 `mentionActive` 状态（候选变化时归零）；`onEditorKeyDown`：菜单打开且非组合时 `ArrowDown/ArrowUp` 循环移动、`Enter` 选中 `mentionCandidates[mentionActive]`、`Escape` → `setMentionDismissed(true)`，均 `preventDefault` 并返回 `true`；否则返回 `false`。把 `activeIndex={mentionActive}` 传给 `MaterialMentionsMenu`。
    - `onChipOpen` 本任务先留空函数（Task 4 实现）。
  - 所有新 Hook 放在 `NewspicHomeView` 第一个提前 return 之前。

- [ ] **Step 4: 跑测试** — `node --test test/newspic-composer-tray.test.js test/newspic-materials.test.js test/newspic-home-hooks.test.js`，Expected: PASS；再 `npm test` 全过。

- [ ] **Step 5: 浏览器验证**（`npm run build` 后，开发服务器 `PORT=4197 npm run dev` 后台启动、内置浏览器打开、结束后关掉自己启的进程）：`@` 选稿面出胶囊、光标在胶囊后空格之后；`↑↓ Enter Esc`；胶囊 × 与 Backspace 都使胶囊和托盘同步、`refs` 同步（看「已存草稿」后重开草稿验证）；托盘 × 删图片时正文图片胶囊一起消失；删光后 placeholder 出现、按钮禁用；中文输入法下打字（若无法驱动真实输入法，用 `compositionstart/end` 事件模拟并说明）。

- [ ] **Step 6: 提交** `feat(newspic): composer uses inline mention chips`；`dist/client.js` 单独提交。

---

### Task 4: 稿面胶囊跳文章与草稿接回

**Files:**
- Modify: `client/state.js`、`client/newspic-home.jsx`、`client/newspic-home-model.js`
- Test: `test/newspic-home.test.js`、`test/newspic-generate-wiring.test.js` 风格的源码断言（新 `test/newspic-draft-restore.test.js`）

**Interfaces:**
- Consumes: `openArticleInPaper(articleId)`（`client/prep-shared.jsx`，返回 boolean）、`openNewspicWork(workId, { includeRuns })`、`loadDraftIntoComposer(work)`、`flushSave(...)`。
- Produces:
  - `state.js` 初始快照新增 `newspicComposerDraftId: null`。
  - `newspic-home-model.js`：`export function restorableDraft(work) -> boolean`（`work?.status === 'draft' && !work?.archivedAt`）。

- [ ] **Step 1: 写失败测试**

```js
assert.equal(restorableDraft({ status: 'draft' }), true)
assert.equal(restorableDraft({ status: 'generating' }), false)
assert.equal(restorableDraft({ status: 'draft', archivedAt: '2026-12-16T00:00:00Z' }), false)
assert.equal(restorableDraft(null), false)
// 源码断言（newspic-draft-restore.test.js）
assert.match(src, /newspicComposerDraftId: null/)            // state.js
assert.match(homeSrc, /await flushSave\([^)]*\)[\s\S]{0,200}openArticleInPaper\(/)
assert.match(homeSrc, /这篇文章打不开了/)
```

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 实现**
  - `draftWorkId` 变化 → `setState({ newspicComposerDraftId: draftWorkId })`（`resetDraft` 置空后同步为 null）。
  - 挂载时（effect，Hook 在提前 return 之前）：读 `getState().newspicComposerDraftId`，有值且当前无 `draftWorkId` → `openNewspicWork(id, { includeRuns: false })`；`restorableDraft(detail?.work)` 为真 → `loadDraftIntoComposer(detail.work)`；否则 `setState({ newspicComposerDraftId: null, activeWorkId: null, activeWork: null })`；请求失败同样清掉，不 toast。
  - `onChipOpen(refId)`：找到 `kind === 'article'` 的 ref；`const ok = await flushSave(prompt, refs, style, pageCount)`；`!ok` 返回（保存错误已由 saveState 展示）；`const opened = await openArticleInPaper(ref.id)`；`!opened` → `toast('这篇文章打不开了', true)`。

- [ ] **Step 4: 跑测试确认通过**，再 `npm test` 全过。

- [ ] **Step 5: 浏览器验证**：`@` 一篇稿面 → 点胶囊 → 进入该文章；从侧栏回到「贴图」，输入框与胶囊还在；从侧栏切「图库」再回来同样接回；点「新建贴图」后切走再回来为空。

- [ ] **Step 6: 提交** `feat(newspic): article chips open the article and the draft comes back`

---

### Task 5: 跨宿主构建与收尾

**Files:**
- Modify: 仅在构建或检查失败时修对应文件；`dist/client.js`（及各宿主构建产物若被跟踪）

- [ ] **Step 1: 跑全部构建与检查**

Run: `npm run build && npm run build:antigravity && npm run build:chrome && npm run build:obsidian && npm run check:package`
Expected: 全部成功，无 `node:` 泄漏报错。

- [ ] **Step 2: 跑全量测试** — `npm test`，Expected: 0 fail。

- [ ] **Step 3: 浏览器全流程走查**（Task 3、4 的场景合并走一遍，加深色模式与「刊物」皮肤下胶囊外观截图）。

- [ ] **Step 4: 提交** 被跟踪的构建产物（`git status` 列出的才提交），`chore: rebuild client bundle`。
