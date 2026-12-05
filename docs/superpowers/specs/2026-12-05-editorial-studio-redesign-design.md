# 公众号成稿台 · 宣纸刊物全站重塑与双皮肤体系设计定稿

> 视觉基准样稿：[docs/mockups/draft-home-toc/](../../mockups/draft-home-toc/index.html)（含 6 页完整静态样稿与宣纸/夜墨实时切换：`index.html`、`editor.html`、`prep.html`、`schedule.html`、`insights.html`、`skills.html`）。

## 1. 背景与目标（Why）

当前工作台虽克制整洁，但停留在“灰白线框工具”阶段，在首屏体验与日常高频操作上存在结构性硬伤：
1. **首屏焦虑与重复噪音**：稿面顶部用 40px 巨字催办（且硬编码“有一篇”与事实冲突），下方 6 格卡片反复复读「过点待确认」并把同名副本铺满首屏，与下方「已排期」重复且同状态圆点色自相矛盾。
2. **主稿失衡且主按钮错位**：「继续写」白卡右侧大片死白，健身环式 `ReadyRing` 把 5 道离散出版工序揉成模糊百分比，且缺质检时主按钮仍写「继续排版」，动作与真实阻塞点脱节。
3. **列表栅格失守**：每行 18px 小黑圈分辨度极低；副本折叠按钮挤在行外导致右侧时间列呈锯齿错位；标题中偶尔裸露 Markdown 转义符（如 `CLAUDE\.md`）。
4. **人格分裂**：冷数码系统蓝（`#2456b8`）侧栏、人文宋体标题、黑白线框按钮与表单红告警各说各话，未发挥工作室既有的陶土朱砂（`--dh-terracotta`）与稿纸基因。

**目标**：以「个人出版工作室 · 刊物目录页」为贯穿全站的统一设计语言，分四期重塑全站 6 个核心工作面，同时以**双皮肤机制**保留原简约宿主风格供用户按喜好自由切换。

## 2. 目标、非目标与反目标

* **Goals**
  * 一套升级后的信息架构与交互体验，彻底解决复读催办、按钮错位、列对齐崩坏、副本堆积与低对比度问题。
  * 双皮肤实时切换：`editorial`（宣纸刊物，新默认，含「宣纸浅色」与「夜墨暗宣」双明暗主题）与 `classic`（原简约宿主风，继续跟随 DSH 宿主语义 token）。
  * 全站页脚落款动态读取用户设置的公众号名或自定义品牌名；未配置时不渲染。
  * 分 4 个独立可验收阶段推进（Phase 1 → 2 → 3 → 4），每阶段构建、单测与深浅色均独立达标。
* **Non-goals**
  * 不引入任何新第三方运行时依赖或字体 CDN（继续纯系统宋体/无衬线/等宽字栈）。
  * 不更改现有后端核心业务协议、文章存储格式、AI 改稿/质检/生图/排期/复盘业务语义。
  * 不重写排版预览（`LayoutView`）与一稿多发（`DeriveView`）内部功能逻辑，只保证其外壳与双皮肤协调。
* **Anti-goals**
  * 绝不为了“保留旧皮肤”而维护两套平行的 React 页面组件。
  * 绝不放置假装饰（例如标了 `⌘K` 就必须真实响应快捷键；页脚不硬编码作者名）。
  * 深色模式下「正文稿纸（`.ws-sheet`）」不可变成黑底，必须维持温润浅纸以还原公众号真实阅读态。

## 3. 方案对比与最终拍板（Approaches）

| 方案 | 做法 | 取舍 | 结论 |
| :--- | :--- | :--- | :--- |
| **方案 A（采用）** | **一套新信息架构 + `data-ui-skin` 双视觉皮肤层** | 所有体验修复（聚合校样、五印工序、铅垂对齐、真 `⌘K`）全皮肤共享；皮肤仅通过 CSS token + 少量语义修饰切换，维护成本与单测不翻倍。 | **采用** |
| 方案 B（放弃） | 平行保留旧版 JSX 页面组件 + 新增一套新版页面组件 | 5 个模块代码和单测直接翻倍；切回旧版会把已公认的 UX 硬伤（6 格复读、时间列错位、按钮错位）原样带回。 | 放弃 |

## 4. 系统约束（Constraints）

* **运行环境**：Node `>= 20`，ESM，React 18，esbuild 构建；零新增运行时依赖。
* **双宿主同步**：同时服务 DSH 插件入口（`client/index.jsx`）与 Antigravity MCP App 入口（`antigravity/app-entry.jsx`），两处 `.ws-root` 均需同步 `data-ui-skin` 属性。
* **可读性底线**：`editorial` 浅色三级墨色 `--ink3` 固定为 `#7D776C`（对比度 ~3.95:1，禁止回退至过淡的 `#A39D91`）；深色 `--ink3` 固定为 `#878074`（~4.1:1）。
* **验证门槛**：每阶段结束须通过 `npm test`、`npm run build`、`npm run build:antigravity`。

## 5. 分期架构设计（Phase 1 → Phase 4）

### Phase 1：全站双皮肤色盘、落款数据源与外壳底座
1. **双皮肤持久化与状态模型（`client/ui-skin.js` + `src/settings.js` + `src/host.js`）**
   * 允许值：`UI_SKINS = ['editorial', 'classic']`，默认 `'editorial'`。
   * 后端 `settings.json` 新增 `uiSkin` 字段（`readSettings` 规范化，非法值回落 `'editorial'`；`POST /settings` 支持保存 `uiSkin`；`snapshotState` 下发 `uiSkin`）。
   * 前端 `client/ui-skin.js` 提供 `normalizeUiSkin`、`readCachedUiSkin`、`writeCachedUiSkin`（`localStorage` 键 `ws-ui-skin` 做首帧防闪烁兜底），`client/state.js` 维护 `uiSkin` 状态与 `setUiSkin(skin)`（即时更新 DOM/缓存并静默 PATCH/POST `settings`）。
   * 入口挂载：`client/index.jsx` 与 `antigravity/app-entry.jsx` 在 `.ws-root` 上绑定 `data-ui-skin={uiSkin}`。
2. **双皮肤切换入口**
   * 左侧栏底部（`Rail`，位于「速记」上方）增加轻量皮肤切换按钮（图标 + 文案：`宣纸` / `简约`，tooltip 说明可随时切换）。
   * 设置弹窗（`SettingsDialog` 的品牌/外观区块）同步提供两档分段切换，确保首次配置和日常切换都找得到。
3. **动态页脚落款（`colophonName`）**
   * `src/settings.js` 在 `readSettings` 中额外记录 `brandAuthorCustom: Boolean(brandField(saved.brand?.author, 32))`（区分“用户真填过”与“仅命中 `DEFAULT_BRAND` 兜底”）。
   * `src/host.js:snapshotState` 下发 `colophonName`: 优先取 `settings.mp?.name?.trim()`，其次在 `settings.brandAuthorCustom` 为真时取 `settings.brand.author`，否则返回 `''`。
   * 前端新增轻量公共组件 `EditorialColophon`（`client/editorial-chrome.jsx`）：仅在 `colophonName` 非空时渲染 `{colophonName} · 编辑部`（`classic` 皮肤下极简轻排或隐藏由 CSS 控）。
4. **双皮肤 CSS Token 与公共组件（`client/styles.css` + `client/editorial-chrome.jsx`）**
   * `.ws-root[data-ui-skin="editorial"]`：
     * 浅色宣纸：`--paper-bg:#F4F1EA`、`--sheet:#FBF9F4`、`--ink:#1B1A17`、`--ink2:#5D584F`、`--ink3:#7D776C`、`--line:#DED7C8`、`--hair:#E9E3D7`、`--cinnabar:#A84B2C`、`--cinnabar-soft:#F1E3DA`、`--kraft:#EAE0CE`、`--ok:#2D6A4F`，配极轻 SVG 分形宣纸噪点纹理。
     * 深色夜墨（`body[data-ds-dark-theme] .ws-root[data-ui-skin="editorial"]`）：`--paper-bg:#171512`、`--sheet:#201D19`、`--ink:#EDE8DE`、`--ink2:#B3ACA0`、`--ink3:#878074`、`--line:#342F28`、`--hair:#28241E`、`--cinnabar:#E27D59`、`--cinnabar-soft:rgba(226,125,89,.15)`、`--kraft:#2B241C`、`--ok:#75C49B`。
     * 左侧栏选中态去系统蓝，改为暖墨轻底（`rgba(27,26,23,.065)` / 深色 `rgba(237,232,222,.09)`）。
   * `.ws-root[data-ui-skin="classic"]`：保留现有 DSH 宿主语义 token（`--dsw-alias-*`），无宣纸噪点，点状引线与活字印框自动降级为清爽极简表达。
   * 公共组件 `EditorialMasthead`、`ProofBar`、`EditorialColophon` 供五大模块统一复用。

### Phase 2：稿面首页「刊物目录页」重构
1. **后端摘要与标题清洗（`src/article.js`）**
   * 新增纯函数 `cleanDisplayTitle(title)`：去除裸露 Markdown 反斜杠转义（如 `\.`、`\_`、`\*`、`\-`、`\[`、`\]`）。
   * 新增纯函数 `articleExcerpt(article, maxLen = 96)`：优先取 `article.summary?.trim()`，否则取首个非标题、非代码块、非媒体占位的纯文本段落前 `maxLen` 字。
   * `listMeta(article, opts)` 返回新增字段 `excerpt`（不破坏既有字段）；`title` 保持存储原值，展示侧或 `listMeta` 清洗策略在计划中明确（`cleanDisplayTitle` 放在纯模型/渲染层，避免影响基于原标题的搜索/匹配测试）。
2. **「今日校样」聚合模型与就地展开清单（`client/today-model.js` + `client/today.jsx`）**
   * 保留既有 `buildToday` 输出与单测兼容，新增 `summarizeTodayProof({ articles, placeholders, insights, now })`：
     * 按类聚合为最多 3 枚醒目读数段（过点待确认 / 今日要发 / 标红待降 AI / 备稿临期 / 就绪未排期 / 待导数据 / 尝试待结论），按紧迫度排序；同名副本过点条目自动归拢计数，不再复读 6 遍。
     * 返回 `{ total, buckets, groupedItems }`，其中 `total === 0` 时整条校样安静收起。
   * 点击某个分类读数或右侧「逐条处理 N 项」时，在横线下方就地平滑展开按类别分组的校样清单，点任意条目直达对应模块/稿件侧栏。
3. **案头主稿与五枚活字圆印（`client/draft-home-model.js` + `client/app.jsx`）**
   * 新增 `resolveHeroPlan(draft)` 纯函数：
     * 将 `readiness.items` 映射为固定 5 枚圆印：`文(body)`、`题(title)`、`检(quality)`、`封(cover)`、`幅(banner)`，标注每步状态 `done | next | pending`（第一个未完成项为 `next`）。
     * **主操作按钮精准对齐“下一步”**：
       * 下一步为 `body`/`title` → 「继续写正文 →」/「去定标题 →」（进稿面/文章侧栏）
       * 下一步为 `quality` → 「去做质检 →」（进稿面并打开 `quality` 侧栏）
       * 下一步为 `cover` → 「去生成封面 →」（进稿面并打开 `images` 侧栏）
       * 下一步为 `banner` → 「去配横幅 →」（进 `layout` 视图）
       * 5/5 全部就绪且未排期 → 「去排期发车 →」（跳排期模块并定位该稿）；已排期 → 「继续排版 →」。
     * 副操作保持「回稿面改稿」或「打开排版预览」，右侧提示「还差 N 道工序就能排期」/「五道工序齐备，随时可发」。
   * 每一枚圆印皆为真实 `<button>`，点击直达对应工序面板。
   * **右侧双态封面画框**：
     * 有 `coverId` 时渲染真实 `2.35:1` 封面图（复用 `coverUrl`）+ 四角裁切线 + 下方 `1:1` 居中裁切预览；图片加载失败自动回退至「封面待定」。
     * 无 `coverId` 时渲染斜纹「封面待定」裁切框 + 「生成封面」直达按钮 + `1:1` 次条说明。
4. **目录式稿件台账（`client/app.jsx` + `client/styles.css`）**
   * 彻底替换 18px `ReadyRing` 为 5 点微缩刻度（已完成墨黑、当前下一步/标红朱砂、未到浅灰）。
   * 严格 4 列 Grid（`44px minmax(0,1fr) auto 86px`）：标题 + 可点击的 `案头` 印/`另 N 份副本` 轻标 + 点状引线（`.ws-toc-lead`，窄屏 `@container (max-width: 680px)` 下自动隐藏）+ 状态 + 等宽时间，保证时间列绝对铅垂对齐。
   * hover 行时，行尾状态与时间平滑淡出，原地淡入 `创建副本 / 归档`（归档页含 `删除`），零列宽抖动；触控设备保持可见。
   * 接入真实 `⌘K` / `Ctrl+K` 聚焦搜索框、`Esc` 清空并失焦。
   * `已发布`（按月折叠 + 目录引线 + 阅读量细条）与 `已归档` 同步采用同套目录语言。

### Phase 3：正文稿纸页（`PaperModule`）外壳与夜墨暗宣升级
* 顶栏（`.ws-top`）、左栏改稿对话（`.ws-chat`）、中栏稿纸与纸边批注（`.ws-sheet-wrap`）、右栏工具（`.ws-side`）统一接入双皮肤变量。
* 右栏顶部嵌入微缩版「文 · 题 · 检 · 封 · 幅」五印条（复用 Phase 2 的 `resolveHeroPlan`），点击任意圆印可原地切换侧栏 Tab 或视图，与稿面首页形成完整闭环。
* 深色模式（`夜墨暗宣`）下四周工作台沉入 `#171512 / #201D19`，中栏 `.ws-sheet` 保持温润浅宣 `#F6F2E8` 与干净边线，段间零阴影接缝。

### Phase 4：备稿 / 排期 / 复盘 / 技能 四大模块逐一焕新
* **备稿（`client/prep-page.jsx`、`client/prep-notes.jsx`）**：换用 `EditorialMasthead` + `ProofBar`（标签「备稿提示」）；极简细线随手记输入框；选题袋切角耳标 + `--kraft` 牛皮纸商单区分 + 临期朱砂圆戳；右侧活字方标（`链 / 文 / 图`）散纸条 + 底部 `EditorialColophon`。
* **排期（`client/schedule.jsx`、`client/schedule-week.jsx`、`client/schedule-dock.jsx`）**：`EditorialMasthead` + `ProofBar`（标签「发版提醒」）；顶部「下一篇」宋体大号倒计时；七天活页周历（过点收束为朱砂圆点 + 时间，今日白纸列齐平收口，空版虚线撑满）；下方集中「过点待确认」操作行与双列 5 点「待排」坞 + `EditorialColophon`。
* **复盘（`client/insights.jsx`、`client/review-trend.jsx`、`client/review-articles.jsx`、`client/review-patterns.jsx`）**：`EditorialMasthead` + `ProofBar`（标签「本期提要」）；6 项大号宋体无框指标栏；SVG 折线图独立 46px 左侧 Y 轴槽（消除撞线，动态读 CSS 变量支持夜墨深色）；「每篇成绩」接入点状目录引线；底部「从数据里读出来的规矩」按钮降级为细框按钮 + `EditorialColophon`。
* **技能（`client/skills-page.jsx`）**：`EditorialMasthead`；删去多余顶部复述大标题，直入「你的风格」（朱砂竖线口吻标本 + 封面样张 + 插图）；内置技能双列活字方印（`写 题 去 朱 幅 封 图 卡 串 书`，自定义版本亮朱砂框）；统一细框按钮层级 + `EditorialColophon`。
