# 稿面高级表格插入与单表装裱设计

日期：2026-12-19
状态：待确认

## 1. 背景与目标（Why）

目前「公众号成稿台」对表格的支持存在三处明显断层：

1. **稿面插入菜单无表格入口**：`client/editor-format.js` 仅有「引用与提示」「代码与提示词」「媒体与分隔」，作者无法从稿面快捷插入或可视化编辑表格，也无法直接把 Excel / 飞书 / Notion 表格粘贴转入。
2. **稿面正文未渲染表格**：`client/app.jsx` 将 `kind === 'table'` 直接丢给 `<pre className="ws-pre">{text}</pre>`，写作时只能看到原始 `| --- |` 竖线文本。
3. **公众号排版表格停留在早期全网格样式**：`vendor/layout/layout.js` 丢弃了 Markdown 列对齐语法（`:---` / `:---:` / `---:`），多数风格退回老式 `1px` 全边框格子线，且表格单元格内的 `**加粗**` 会直接套正文黄色荧光笔底色，缺乏移动端窄屏防折行与等宽数字排版，整体气质不够高级。

**核心目标**：

- 在稿面「插入」菜单新增**高级表格**入口，并提供类似「视频装裱卡」的**画廊舞台式可视化编辑与装裱弹窗**（实时预览 + 网格编辑 + 一键粘贴 Excel / 飞书 / Markdown 表格 + 逐列对齐与重点列强调 + 单表独立皮肤）。
- 稿面正文将所有表格块（包括已有的普通 Markdown 表格）直接渲染为真实高级表格预览，带「复制表格 / 编辑表格」快捷操作。
- 全面升级公众号排版引擎的表格渲染品质，内置 **6 套克制高级的表格皮肤**，100% 遵循公众号白名单内联样式，在桌面端（600px）与微信手机端（375px）均呈现出版级排版秩序。

## 2. 非目标与反目标

**非目标（本次不做）**：

- 不做电子表格公式计算、合并单元格（`rowspan` / `colspan`）、排序筛选或富图表嵌入。
- 不在「排版外观」侧边栏额外增加全局表格开关（保持单表独立挑样式 + 默认自动适配文章明暗风格）。
- 不修改小红书图片排版与 SVG 动画卡的既有表格逻辑（但保留 `svg-card-fit.js` 对 `type === 'table'` 的原有推荐能力）。

**反目标（绝不能发生）**：

- 绝不破坏外部 Markdown 兼容性：表格导出到飞书、Obsidian、GitHub、知乎/博客时必须是干净可读的标准 GFM 表格，绝不能降级成无法阅读的私有代码块。
- 绝不在表格单元格内渲染正文的黄色荧光笔底色 `**加粗**`。
- 绝不在微信客户端出现圆角外框失效、双层粗边框叠加、中文短表头竖排折断、或 `dark` / `noir` 暗夜滤镜（`darkFix()` / `noirFix()`）误替换显式浅色表格底色导致字底失衡。
- 绝不破坏 `vendor/layout/layout.js` 的占位色动态换肤机制（`TOK = { main, soft, tint, line, mark }`）。

## 3. 备选方案对比与选型

| 方案 | 做法 | 权衡 | 结论 |
| :--- | :--- | :--- | :--- |
| **方案 A：独立代码块** | 仿照视频装裱卡，新增 ```` ```table warm ```` 围栏块承载元数据与行列 | 弹窗交互统一，但与文章中手写、AI 生成或从飞书导入的普通 `\| a \| b \|` 表格彻底割裂；导出到外部工具变成代码框 | 放弃 |
| **方案 B：标准 GFM 表格 + 单行隐藏样式指令（渐进增强）** | 正文主体保持 100% 标准 GFM 表格，单表装裱属性用紧贴表头上一行的标准 HTML 注释 `<!-- table ... -->` 声明（无空行，`splitMarkdown` 天然归为同一块） | 通吃新旧所有表格；点击普通表格也能直接打开装裱弹窗换皮；跨平台自动隐身、优雅降级为纯标准表格；朱雀质检、SVG 转卡无缝兼容 | **采用** |
| **方案 C：外观面板全局表格风格** | 仿照 `imageFrame` 整篇统一一种表格风格 | 无法满足同一篇文章里不同表格承担不同视觉角色（速览 vs 横评 vs 账单）的诉求 | 放弃 |

## 4. 详细设计

### 4.1 共享纯函数核心模块：`src/table-card.js`

纯 ESM 模块，零运行时依赖（与 `src/video-card.js`、`src/gallery.js` 架构一致，确保 Node、浏览器前端、Chrome 扩展、Obsidian 插件与 Antigravity 面板全端共用）。

#### 4.1.1 Markdown 语法与指令协议

标准 GFM 表格，上方可选紧贴一行 HTML 注释指令（与表头之间无空行）：

```markdown
<!-- table style=warm caption="五大实测场景积分消耗一览" note="按单次完整出片统计 · 单位：Tapies" em=3 total=true -->
| 项目 | 模型与规格 | 实测消耗 |
| :--- | :--- | ---: |
| 客厅 F1 单修镜 4 | 1K 图 + Seedance 2.6 首尾帧 | **272 Tapies** |
```

**指令字段规范**（全部可选，解析器容忍字段顺序与中英文别名）：

| 键 | 类型 / 值域 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `style` | `warm` \| `editorial` \| `atelier` \| `compare` \| `noir` \| `ledger` | 缺省（渲染时按文章明暗自动选 `warm` 或 `noir`） | 单表皮肤 ID |
| `caption` | 双引号字符串（内部 `"` 写作 `\"` 或自动转义，禁止 `-->`） | `""` | 表题，留空不渲染 |
| `note` | 双引号字符串 | `""` | 表注 / 单位说明，留空不渲染 |
| `em` | 1-based 列号整数（`1..colCount`），`0` 或缺省表示不设重点列 | `0` | 重点强调列（`compare` 皮肤同时将其作为高亮对比列） |
| `total` | `true` \| `false` | `false` | 是否将最后一行渲染为「汇总底栏」 |

**语法与规范化细节**：

- **无指令的纯普通 GFM 表格**：`parseTableCardBlock(text)` 同样识别，返回 `explicitStyle: false`、`style: ''`、`caption: ''`、`note: ''`、`emphasisCol: -1`、`hasTotal: false`、`headers`、`alignments`、`rows`。
- **对齐行解析**：严格读取 GFM 分隔行（`:---` → `left`、`:---:` → `center`、`---:` → `right`、`---` → `left`）。
- **转义竖线支持**：单元格内 `\|` 在拆列时不被误切，显示与渲染时还原为字面 `|`；序列化回 Markdown 时自动把单元格中的裸 `|` 转义为 `\|`、把换行压缩为空格。
- **序列化与自动适配一致性（`formatTableCardMarkdown`）**：
  - 弹窗只展示 6 套皮肤，不额外增加“自动”选项。
  - 序列化器接受可选参数 `explicitStyle`（默认 `false`）：当 `style` 等于当前文章明暗自动默认皮肤（浅色文章默认 `warm`，`dark` / `noir` 文章默认 `noir`）且未显式指定 `explicitStyle: true`，且 `caption` / `note` / `em` / `total` 均为空时，省略顶部 `<!-- table ... -->` 指令行，直接输出最纯净的标准 GFM 表格。
  - 若用户在 `dark` / `noir` 文章中主动点选 `warm`（或原块已显式写有 `style=warm`），弹窗传入 `explicitStyle: true`，显式输出 `<!-- table style=warm -->`，保证不随文章暗色背景被翻成暗表。
  - 打开已有无指令的普通表格进行编辑时，默认选中当前文章生效皮肤；若用户只改单元格或补充表题/表注而未手动切换皮肤，保留 `explicitStyle: false`，避免静默锁死皮肤。
- **边界限制作用域（解析不截断，仅限可视化编辑与粘贴导入）**：
  - `parseTableCardBlock` 与 `renderTableCardHtml` **不设行列硬上限**，可完整解析和渲染任意合规 GFM 表格（含 1 列、仅表头、超过 12 列或超过 60 行的存量长表），确保既有文章绝不退化回 `<pre>` 原始文本；
  - `2–12 列 × 1–60 数据行` 的护栏仅作用于弹窗网格编辑器（`TableCardInsert`）与粘贴导入（`parsePastedTable`），防止误粘超大表撑爆 20,000 字符段落上限；`caption` 上限 80 字、`note` 上限 160 字。
  - 对于超出可视化编辑上限（>12 列或 >60 行，或仅 1 列）的存量表格，稿面 `<TableCardBlock>` 照常完整渲染与支持复制，但顶栏禁用「编辑表格」并给出明确提示，引导点「源码」直接编辑，绝不静默截断数据。

#### 4.1.2 6 套内置表格皮肤（`TABLE_CARD_STYLES`）

全部经浏览器实景确认保留，默认顺序如下：

1. **`warm` · 暖纸圆角（WARM PAPER · 默认首推）**：致敬参考图。`border: 1px solid #EAE5DC; border-radius: 12px; background: #FFFFFF;`，温润米白表头 `#F7F5F0`（`#4A453E`, `13px`, `600`），极细暖灰水平分割线 `#F0ECE4`，**零竖线**，重点列纯墨黑 `#141311` 加粗。
2. **`editorial` · 编辑部三线（EDITORIAL）**：顶线 `2px solid #18181B`、表头底线 `1px solid #18181B`、底线 `1.5px solid #18181B`，无外框无竖线无圆角，透明表头，重点列采用主题主色（墨黑主题时用 `#111111`）。当处于 `dark` / `noir` 暗色文章底面（或弹窗「暗底」预览）时，保持透明无框的三线气质并自动切换为象牙亮墨配色（结构线 `#E8E4DC`、主字 `#F3F0EA`、次字 `#B8B3AA`、表注 `#9A948A`、重点列 `#F6E0B5`）。
3. **`atelier` · 主题浮卡（ATELIER CARD）**：`border: 1px solid ${T.tint}; border-radius: 14px; box-shadow: 0 6px 24px rgba(17,24,39,0.045);`，表头 `background: ${T.soft}; color: ${T.main};`，重点列与表题圆点使用 `${T.main}`。
4. **`compare` · 焦点横评（SPOTLIGHT）**：外框 `#E6E3DC` 圆角 `12px`，首列降权为中性灰 `#6B665F`，焦点列（`em` 指定列，未指定时默认最后一列）整列铺 `${T.soft}` 柔雾底色并在表头顶部加 `2.5px solid ${T.main}` 冠线。
5. **`noir` · 暗黑遥测（OBSIDIAN）**：暖黑曜石底面 `#14171C`、外框 `#282D36`、表头 `#1C2028` 配银灰字 `#98A4B6`、正文 `#C5CDD9`、首列 `#EEF2F7`、重点列香槟亮字 `#F6E0B5`。
6. **`ledger` · 精密账单（SPEC LEDGER）**：外框 `#E4E4E7` 圆角 `10px`，紧凑精算内边距（`11px 14px`），极轻交替暖灰斑马纹 `#FAFAF8`（与白底色差 < 2%），配汇总底栏 `#F5F3EE` + `1.5px solid #D4D1C8` 顶线。

#### 4.1.3 公众号 HTML 渲染引擎规范（`renderTableCardHtml(spec, theme, opts)`）

- **100% 公众号白名单内联样式**：仅输出 `<section>`、`<table>`、`<thead>`、`<tbody>`、`<tr>`、`<th>`、`<td>`、`<p>`、`<span>`、`<strong>`、`<code>`、`<a>`、`<sup>`，零 `<style>`、零 `class`、零 CSS 变量。
- **微信圆角与滚动兼容**：
  - 外层 `<section>` 承担圆角、外框、表题与表注；
  - 内层 `<section style="overflow-x:auto;-webkit-overflow-scrolling:touch;">` 包裹 `<table>`；
  - `<table>` 固定使用 `border-collapse:separate;border-spacing:0;width:100%;` 避免微信 iOS/Android 吞圆角或产生外框双线；
  - 最后一行不加 `border-bottom`，汇总行用 `border-top` 分隔。
- **光学留白与防折行**：
  - 首列左侧、末列右侧适当加大外沿 padding（如 `20px`），与圆角外框视觉对齐；
  - 所有 `<th>` 默认 `white-space:nowrap;` 防止中文短表头折成竖排，并按内容估算合理的 `min-width`；
  - 右对齐列或自动识别为数值/指标的单元格启用 `font-variant-numeric:tabular-nums;font-feature-settings:'tnum' 1;`，短数值不折行，长描述自然 `word-break:break-word;`。
- **表格专属行内解析（去荧光笔）**：
  - `**加粗**` 渲染为纯墨黑 / 皮肤强调色 `font-weight:700`，**绝不**附带正文荧光笔背景；
  - `==标签==` 渲染为克制的微胶囊标签（`padding:1.5px 7px;border-radius:99px;font-size:11px;font-weight:700;`），适合横评里的 `==胜出==` / `==推荐==`；
  - `` `code` `` 渲染为低对比度微等宽胶囊；`~~删除~~` 渲染为灰字删除线；
  - 支持行内链接 `[文字](url)`：当通过 `vendor/layout/layout.js` 调用并传入 `notes` 收集器时，公众号文章外链同样遵循文章的脚注收集规则（`[1]`），`mp.weixin.qq.com` 内链保持 `<a>`。
- **占位色与暗色文章兼容**：
  - 所有主题相关色必须直接使用传入的 `T.main` / `T.soft` / `T.tint` / `T.line` 字符串（不二次派生 hex），确保 `vendor/layout/layout.js` 的 `TOK` 运行时换色脚本自动生效；
  - 未显式指定 `style` 的普通表格：文章风格为 `dark` 或 `noir` 时默认采用 `noir` 皮肤，其余 13 套浅色风格默认采用 `warm` 皮肤；
  - 在 `vendor/layout/layout.js` 的 `darkFix()` 与 `noirFix()` 中，均对 `renderTableCardHtml` 产出的表格段落做免替换保护（内部渲染期用私有哨兵包裹并在 `darkFix()` / `noirFix()` 后统一剥离，最终 HTML 零残留），确保 4 套不透明浅色卡片皮肤（`warm` / `atelier` / `compare` / `ledger`）在暗色文章中被显式选用时保持完整卡片对比度，而透明无框的 `editorial` 皮肤由 `renderTableCardHtml` 根据 `T.st`（`dark` / `noir`）主动输出象牙亮墨版本。

#### 4.1.4 智能粘贴解析（`parsePastedTable(raw, html)`）

供可视化弹窗一键导入外部表格，按优先级支持：
1. 剪贴板 `text/html` 中的 `<table>` DOM（Excel / Numbers / Google Sheets / 飞书文档 / 网页表格直接复制最保真，自动清洗空白与换行）；
2. 制表符分隔（TSV，Excel / 飞书纯文本粘贴）；
3. Markdown 管道表（含可选 `<!-- table ... -->` 指令与对齐行）；
4. 逗号分隔（CSV，支持双引号包裹字段）。

解析后自动推断初始对齐与重点列（若末列多数单元格符合数值/指标特征，默认右对齐并设为重点列，用户可随时修改）。

---

### 4.2 稿面插入、渲染与编辑体验

#### 4.2.1 插入菜单（`client/editor-format.js` & `client/app.jsx`）

- 在 `insertFormats` 的「媒体与分隔」分组中新增 `['table', '高级表格']`（保持现有分组名 `媒体与分隔`，确保既有测试不回归；置入 `video` 之后、`rule` 之前，并配置专属网格图标 `InsertItemGlyph`）。
- 点击 `高级表格` 打开 `tableCardModal`（与 `videoCardModal` 并列，统一走顶层全屏弹层）；若当前编辑器光标位于已有的表格块内且无选区，自动载入该表格进入编辑模式，保存时整块替换。
- 若用户选中了一段多行表格/TSV/Markdown 文本再点「插入 → 高级表格」，自动用 `parsePastedTable` 预填充进弹窗网格。

#### 4.2.2 稿面正文真实渲染（`client/table-card.jsx` & `client/app.jsx`）

- 替换 `client/app.jsx` 中原先的 `if (kind === 'code' || kind === 'table') return <pre className="ws-pre">{text}</pre>`：
  - `kind === 'table'` 且能被 `parseTableCardBlock(text)` 解析时，渲染 `<TableCardBlock>`；无法解析的畸形文本仍回退 `<pre>` 以免内容不可见。
- `<TableCardBlock>` 视觉结构与 `<VideoCardBlock>` 一致：
  - 顶栏左侧徽标：`表格 · 暖纸圆角`（若未显式指定皮肤且当前为暗色排版风格则显示实际生效皮肤名，如 `表格 · 暗黑遥测（默认）`）；
  - 顶栏右侧操作：`复制表格`（调用 `copyRichText` 直接复制公众号白名单富文本）、`编辑表格`（直接唤起 `tableCardModal`，保存后直接 `block/update` 落盘，无需切入原始 Markdown 文本框）、`改源码`（可选或点击卡片外/进入普通段编辑，便于手改原始 Markdown——具体做成顶栏「源码」按钮进入常规 `Editor` 文本框，避免误触）。
  - 舞台区直接渲染 `renderTableCardHtml` 的真实 HTML，在暗色排版风格（`dark` / `noir`）或 `noir` 表格皮肤下配暗色衬底舞台。

#### 4.2.3 画廊舞台式表格装裱弹窗（`TableCardInsert` in `client/table-card.jsx`）

沿用 `VideoCardInsert` 的设计语言与关闭动效（`useDialogClose`、Escape 关闭、拦截全局快捷键）：

- **上半区 · 实时预览舞台**：
  - 直接渲染当前编辑中的真实公众号 HTML；
  - 舞台顶栏提供：**桌面 600px / 手机 375px** 宽窄切换 + **浅底 / 暗底** 纸面切换 + **实时复制富文本**快捷按钮。
- **风格选择条**：6 套皮肤带微缩 SVG 缩略图（呼应视频装裱卡的 `StyleSwatchThumb`），切换即时刷新舞台。
- **元数据行**：可选 `表题`、`表注 / 单位` 输入框 + `末行为汇总行` 开关。
- **可视化网格编辑器**：
  - 每列表头上方带微型控制条：对齐切换（`左 / 中 / 右`）、`★ 重点列` 开关、左移/右移/删除列；
  - 每行左侧带行操作：上移/下移/删除行；
  - 支持表头与数据单元格内直接输入（含 `**加粗**` / `==标签==` / `` `code` `` 轻量提示）；
  - 底部快捷按钮：`+ 加一行`、`+ 加一列`、`粘贴导入（Excel / 飞书 / Markdown）`（点击展开粘贴框，同时支持在空白处直接 `⌘/Ctrl+V` 智能识别外部表格粘贴，导入后支持「撤销粘贴」一步还原）。
- **底栏**：左侧实时显示行列统计与字数预警（接近 20,000 字符上限时提示），右侧 `取消` / `插入表格`（编辑已有块时显示 `更新表格`）。

---

### 4.3 下游与跨模块衔接

1. **`src/article.js`**：
   - `blockKind(text)` 改用 `isTableCardText(text)`（支持可选前导 `<!-- table ... -->` + GFM 表格），确保带指令行的表格块准确判为 `'table'`；
   - `plainOf(text)` 剥离前导 `<!-- table ... -->` 指令行，避免注释文本混入纯文本提取；
   - `isCheckable(text)` 保持不变（`'table'` 不参与朱雀散文 AI 味检测）。
2. **`src/derive-markdown.js`**：
   - `portableBlocks()` 遇到 `blockKind(trimmed) === 'table'` 时，通过 `parseTableCardBlock` 剥离 `<!-- table ... -->` 指令行，输出干净的标准 GFM 表格（若有 `caption` 则在表前输出 `**表题**`，若有 `note` 则在表后输出引用/小注），同时仍对单元格内 `==` / `++` 做目标平台内联语法降级。
3. **`vendor/layout/layout.js`**：
   - 主解析循环在识别 Markdown 表格前，检测上一行（或当前行）是否为 `<!-- table ... -->` 指令且下一行紧跟有效 GFM 表格；若是则连同指令一起消费；
   - 解析分隔行拿到真实 `alignments`，调用 `renderTableCardHtml(spec, T, { notes, renderLink })` 替代旧的 `table()` 与 `artTable()`；
   - 在 `darkFix()` 与 `noirFix()` 中跳过表格哨兵区间，并在最终输出前剥离哨兵；
   - 在 `cleanMd()` 与 `plainMd()` 中妥善剥离 `<!-- table ... -->` 指令行，确保自查、纯文本提取与清理 Markdown 不残留 HTML 注释；
   - 同步更新 `test/fixtures/layout-golden/expected.json` 以反映全新表格基线（不改动自查报告的 `统计：...` 文案格式，保持原有正则断言通过）。
4. **`client/state.js` & `client/app.jsx`**：
   - 新增 `tableCardModal` 顶层状态并在全局键盘快捷键拦截列表中加入 `state.tableCardModal`。
5. **构建与多端**：
   - `src/table-card.js` 与 `client/table-card.jsx` 为纯 ESM，自动打入主包、Antigravity 面板、Chrome 扩展与 Obsidian 插件构建产物。

## 5. 测试与验证规划

- **`test/table-card.test.js`（新建）**：
  - 解析与序列化 round-trip（纯 GFM、带指令、转义竖线 `\|`、引号转义、对齐解析、非法/超限输入校验）；
  - 智能粘贴解析（HTML `<table>`、TSV、CSV、Markdown 表格）；
  - 6 套皮肤渲染输出校验：无禁用标签/属性、无荧光笔加粗、`border-collapse:separate`、`tabular-nums`、保留 `TOK` 占位色、`dark`/`noir` 自动选暗色皮肤、显式皮肤优先级。
- **`test/layout-golden.test.js`**：
  - 更新 golden baseline，并新增针对表格对齐、指令皮肤、`noir` 不被 `noirFix` 破坏、外链脚注收集的专项回归用例。
- **`test/gallery.test.js` & `src/derive-markdown.js` 相关测试**：
  - 确认 `insertFormats` 含表格项且保留既有分组；验证 `toPortableMarkdown` 剥离表格指令并输出干净 GFM 表格。
- **全量回归与构建**：执行 `npm test` 及项目前端构建命令确保零报错。

## 6. 留给实现的自主决策项

- 网格编辑器的键盘导航细节（Tab/Enter 切单元格、拖拽或按钮调整行列顺序的精确视觉样式）。
- `TableCardInsert` 弹窗内各分区间距、响应式折叠断点与微缩 SVG 皮肤预览图的具体绘制路径。
- 智能粘贴时若当前表格非空，是直接覆盖并提供一键「撤回粘贴」按钮，还是二次确认（建议直接覆盖 + 顶部轻提示「已导入 X 列 × Y 行 · 撤回」，操作最顺滑）。
