# 贴图创作台 · 行内 @ 引用胶囊 设计

日期：2026-12-16 · 分支 `feat/new-work`（PR #40）

## 为什么做

贴图首页创作台现在用原生 `<textarea>`：`@` 选中稿面/备稿/图库后，正文里插入一长串纯文本 `@<标题> `，下方素材托盘又重复显示同一个标签。用户想要飞书 / Notion / Cursor 那样的输入体验：引用在正文里是一个完整的小块，看得清、点得开（稿面直接跳文章）、删得干净，托盘不再重复。

上一提交 `5b9af58` 已修好「托盘 × 不删正文 `@` 文本」，并在引用上记录 `mentionLabel`；本设计在它之上做行内胶囊。

## 目标

1. 正文里的 `@` 引用显示为不可拆分的行内胶囊（类型图标 + 单行截断标题 + 右侧 ×）。
2. 稿面胶囊单击跳到该文章；跳之前保存草稿；回到「贴图」时草稿自动接回。
3. 正文胶囊与 `refs` 双向同步：删正文里某引用的最后一个胶囊 → 该引用从 `refs` 去掉；托盘 × → 正文里它的胶囊一起去掉。
4. 托盘去重：已在正文以胶囊出现、且不是图片的引用（稿面、备稿、模板、非图片附件 @），托盘不再显示；图片和本地上传文件仍在托盘（有缩略图）。
5. `@` 候选菜单支持 `↑` `↓` `Enter` `Esc`。
6. 去掉输入区获焦时的内层直角焦点框（上一提交已对 textarea 做过，新编辑区同样处理）。

## 非目标

- 不改落盘协议：`work.input.prompt` 仍是纯文本（`@<标题> `），`work.input.refs` 仍是引用数组，绝不存 HTML。
- 不改服务端、生成流程、大纲页、画布。
- 不做富文本格式（加粗、列表等）。
- 不改其他模块的输入框。

## 反目标（技术上能用但算失败）

- 中文输入法打字时光标跳动、候选词被打断、字丢失或重复。
- 粘贴网页内容带进外部样式或 HTML。
- 编辑区残留 `<div>` / 孤立 `<br>`，导致明明空了却判成有输入、placeholder 不出现。
- 正文和 `refs` 不一致（胶囊删了引用还在，或反过来）。
- 看完文章回来输入框清空。

## 约束

- 零外部运行时依赖：不改 `package.json` 的 `dependencies`，不引 TipTap / Lexical / ProseMirror。
- `client/newspic-materials.js` 保持零 `node:` / `document` / `window` 依赖。
- 跨宿主：DSH、Antigravity MCP App、Chrome MV3 扩展、Obsidian 构建零报错、零 `node:` 泄漏；验收命令 `npm run build && npm run build:antigravity && npm run build:chrome && npm run build:obsidian && npm run check:package` 与 `npm test`。
- 样式只用现有 CSS 变量，自动适配四套皮肤（classic / editorial / landscape / orbit）、四套色板、暗色主题 `body[data-ds-dark-theme] .ws-root`；不用 `transition: all`；补 `prefers-reduced-motion`。

## 做法

考虑过三种：

| 做法 | 结果 |
|---|---|
| A. 手写 `contenteditable` 编辑器（选定） | 胶囊是真实 DOM，可点击、可点 ×、可整块删除；需要自己处理输入法、粘贴、光标。 |
| B. textarea 上叠一层高亮镜像 | 文字仍在 textarea 里，胶囊只是画出来的，点不了、按不到 ×，达不到「点击跳文章」。 |
| C. 保留 textarea，只把托盘做好 | 正文仍是长串文本，不是用户要的体验。 |

用户在需求里已明确选 A 且禁止引库。

## 设计

### 1. 纯模型（`client/newspic-materials.js`）

新增并导出：

- `parsePromptSegments(text, refs)` → `[{ type: 'text', text } | { type: 'mention', refId, kind, label, raw }]`
  - 每个引用的候选标签：`mentionLabel`，兜底 `originalName`（旧草稿无 `mentionLabel`）。
  - 字面量匹配 `@<label>`（`indexOf`，不拼正则），要求后面是空白或文本结尾（与 `removeMentionToken` 同一边界规则，`@AB` 不算 `@A`）。
  - 多个标签可能互为前缀：同一位置优先匹配最长标签。
  - `raw` 是原文片段（`@<label>`，不含尾随空格）；尾随空格留在下一个 text 片段里。
  - 两个引用同标签：按 `refs` 顺序归第一个。
- `serializePromptSegments(segments)` → 纯文本；`serializePromptSegments(parsePromptSegments(t, refs)) === t` 对任意 `t` 成立（无损往返）。
- `removeMentionToken(text, label)` 已存在，沿用。
- 新增 `syncRefsAfterEdit(prevText, nextText, refs)` → `refs`：上一版文本里有胶囊、新文本里一个都不剩的引用被移除；其余（含从未有过胶囊的上传素材）保持不动。正文 Backspace 删胶囊靠它同步 `refs`。

### 2. 编辑器组件 `NewspicMentionEditor`（新文件 `client/newspic-mention-editor.jsx`）

替换 `client/newspic-composer.jsx` 里的 `<textarea>`。

**单一真相源**：编辑期间以 DOM 为准；每次 `input`（非输入法组合中）把 DOM 序列化为纯文本调用 `onChange(text)`。外部驱动的变化（加载草稿、点示例、新建清空、托盘 ×、插入胶囊）才由组件命令式重建 DOM：比较「传入的 value」与「上次自己序列化出的文本」，不同才重建；组合输入中不重建，等 `compositionend` 后再比。

**DOM 形态**（`white-space: pre-wrap`，换行就是文本里的 `\n`）：

```
<div class="ws-newspic-editor" contenteditable="true" role="textbox" aria-multiline="true" data-placeholder="…">
  文本节点
  <span class="ws-newspic-chip is-article" contenteditable="false" data-ref-id="…" data-raw="@标题" title="点击查看文章：标题">
    <span class="ws-newspic-chip-icon">…</span><span class="ws-newspic-chip-label">标题</span>
    <button class="ws-newspic-chip-x" aria-label="移除 标题">×</button>
  </span>
  文本节点（以空格开头）
</div>
```

- 序列化：文本节点取原文；胶囊取 `data-raw`；忽略 builder 为显示末尾换行加的哨兵 `<br data-sentinel>`；浏览器自己插进来的 `<div>` / `<br>` 按换行处理后在下一次重建时被规整掉。
- 空文本时编辑区子节点为空，placeholder 用 `:empty::before { content: attr(data-placeholder) }`。
- 高度：`min-height: 62px; max-height: 240px; overflow-y: auto`。

**光标与 `@` 触发**：

- `getCaretOffset()`：从编辑区起点到当前 Selection 的序列化长度（胶囊计 `data-raw` 长度）。继续把 `{ start, end }` 写进 `selectionRef`，`matchMentionQuery(prompt, selectionRef.start, { composing })` 照旧工作。
- 选中候选：在纯文本上用现有 `insertMentionToken` / `insertMentionAfterEdit` 得到新文本与光标偏移 → 编辑器重建 DOM 并把光标放到偏移处（即胶囊后的空格之后）。插入走「改文本 + 重建」一条路径，不手工拼 Range。（我的决定：一条路径更稳，视觉效果与原地替换相同。）
- 组件暴露 ref 句柄 `{ focus(), setCaret(offset) }` 取代原 `textareaRef` 的 `focus` / `setSelectionRange` 用法。

**键盘**：

- `Backspace`：选区折叠且光标紧跟胶囊（或胶囊后只隔空字符串文本节点）→ 整块删除胶囊，序列化、同步。`Delete` 对称处理光标前方的胶囊。
- `Enter`：阻止默认，在选区插入 `\n` 文本；`Shift+Enter` 同样。
- 候选菜单打开时：`↑` `↓` 移动高亮（循环），`Enter` 选中高亮项，`Esc` 关闭；这些键在菜单打开时都 `preventDefault`，不落到编辑区。输入法组合中不处理任何快捷键。

**粘贴**：剪贴板含文件 → 拦截、走 `onAddFiles`；否则拦截默认，只取 `text/plain`，规整 `\r\n` → `\n`，按当前选区插入纯文本。拖拽文本进编辑区同样只取纯文本。

**输入法**：`compositionstart` ~ `compositionend` 之间不改 DOM、不重建、不弹关候选（沿用 `composing` 状态）；`compositionend` 后序列化一次。

### 3. 胶囊

- 所有经 `@` 插入、能在 `refs` 中找到的引用都显示为胶囊；图标按类型：稿面（文档）、备稿（便签）、图库/图片附件（图片）、模板（版式）、其他附件（文件）。
- 标题单行省略，`max-width: 240px`，`title` 显示完整标题。
- 稿面胶囊（`kind === 'article'` 且 `ref.id` 存在）：hover 手型 + 轻微高亮，`title="点击查看文章：<完整标题>"`；单击主体 → `onOpenArticle(ref)`；其他类型胶囊点主体只把光标放到胶囊后。
- 胶囊 `×`：阻止冒泡，只移除该引用（等同托盘 ×：`removeRefAndMention`）。
- 样式：浅主题色底（`color-mix` 自 `--accent`）、细边框（`--line`）、圆角 6px、字号比正文小一号、与文字基线对齐；暗色主题、四套皮肤走变量；`:focus-visible` 给 × 按钮；`prefers-reduced-motion` 去掉 hover 过渡。

### 4. 托盘

- 托盘只显示：图片引用（有缩略图）以及正文里没有胶囊的引用（通常是「添加素材 / 拖拽 / 粘贴」上传的文件）。
- 托盘 × → `removeRefAndMention`，正文胶囊随之消失（编辑器收到新 value 重建）。

### 5. 跳文章与草稿接回

- `client/state.js` 新增 `newspicComposerDraftId: null`。
- 首页：创作台连着草稿时（`draftWorkId` 非空）把它写进 `newspicComposerDraftId`；`resetDraft()`（新建 / 生成后）清空。
- 首页挂载时：若 `newspicComposerDraftId` 有值，找到该作品（先看作品列表；不在则按 id 拉取），状态仍是 draft 就 `loadDraftIntoComposer(work)`；已不是 draft 或不存在则清掉该字段，输入框保持空。
- 稿面胶囊单击：`await flushSave(prompt, refs, style, pageCount)`；失败则 toast 原错误、不跳转；成功则 `openArticleInPaper(ref.id)`；跳转失败 toast「这篇文章打不开了」。
- 范围（我的决定）：不只「跳文章回来」，从侧栏切到别的模块再回来也接回同一份草稿——一个合理的用户会这样期待。

### 6. 收起态与其他使用 prompt 的地方

- `NewspicQuickbar` 预览继续用纯文本 `prompt`（含 `@标题` 原文），不渲染胶囊。
- `hasInput({ text: prompt, refs })`、自动保存、生成流程都只看纯文本与 `refs`，不变。

## 测试

- `test/newspic-materials.test.js`：
  - `parsePromptSegments` / `serializePromptSegments`：中英混排、标题含空格与标点/正则特殊字符（`！` `.` `+` `()`）、多个连续 `@`、同一引用多次、互为前缀的标签取最长、两引用同标签、旧草稿无 `mentionLabel` 兜底 `originalName`、纯文本无引用、`@AB` 不当 `@A`、往返无损（含 `\n`、行尾空格）。
  - `removeMentionToken`：已有用例保留。
  - `syncRefsAfterEdit`：删最后一个胶囊移除引用、还剩一个胶囊保留、上传素材不受影响。
  - 零依赖：读取 `client/newspic-materials.js` 源码断言不含 `node:`、`document`、`window`。
- 组件静态渲染测试（esbuild + `renderToStaticMarkup`，同 `test/newspic-page-strip.test.js` 模式）：胶囊标记、`title`、`aria-label`、托盘去重。
- 浏览器实测（内置浏览器，开发服务器）：`@` 选稿面 → 出现胶囊；点胶囊 × 与正文 Backspace 都同步删胶囊和 `refs`；点稿面胶囊 → 保存 → 跳文章 → 切回「贴图」草稿还在；粘贴带格式网页文本只剩纯文本；中文输入法输入 `@` 与普通中文不乱；`↑↓ Enter Esc`；空态 placeholder；深色模式与「刊物」皮肤。
- 全部构建与 `npm test` 通过。

## 留给实现者

- 光标偏移 ↔ DOM 位置换算、哨兵 `<br>` 处理、浏览器插入的 `<div>` 规整的具体写法。
- 胶囊图标的 SVG 细节（沿用托盘现有图标风格）。
- `syncRefsAfterEdit` 与 `parsePromptSegments` 是否共用一个内部「找标签位置」函数。
