# 公众号成稿台 Obsidian 插件 v1.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Obsidian 桌面版里，把当前笔记排成公众号版式预览，一键复制富文本或推送草稿箱，本机图片按三档处理。

**Architecture:** 新目录 `obsidian/`，纯逻辑模块（转换、偏好、图片、请求适配）在 Node 下可测；`main.js` / `preview-view.js` 是薄的 Obsidian 胶水层。排版直接 import `src/layout.js`，图床和公众号直接 import `src/cloudinary.js`、`src/wechat.js`，`src/` 不改。esbuild 打成 CJS 的 `dist-obsidian/main.js`。

**Tech Stack:** Node 20+、`node:test`、esbuild（已有）、Obsidian Plugin API（`obsidian` 包仅作 devDependency 与 external）。

**Spec:** `docs/superpowers/specs/2026-12-10-obsidian-plugin-design.md`

## Global Constraints

- 插件代码只放 `obsidian/`；构建 `scripts/build-obsidian.mjs`，命令 `npm run build:obsidian`，输出 `dist-obsidian/`（`main.js`、`manifest.json`、`styles.css`）。
- `dist-obsidian/` 进 `.gitignore`，不进 `package.json` 的 `files`。
- 不新增 `dependencies`；`obsidian` 只进 `devDependencies`。
- `manifest.json`：`isDesktopOnly: true`；`id` 不含 "obsidian"，定为 `wechat-studio`；`name` 定为 `公众号成稿台`。
- 插件绝不改正文；唯一写操作是用 `app.fileManager.processFrontMatter` 写 `wechat-style` / `wechat-theme` / `wechat-color`。
- frontmatter 字段：`wechat-style`、`wechat-theme`、`wechat-color`、`wechat-cover`；`title` 只读。
- 联网一律经 Obsidian `requestUrl`（经 Task 4 的适配器）；只在用户点按钮时联网。
- 网络图（`https://` 且非 `mmbiz.qpic.cn`）不拦截不上传；确认框只针对本机图和找不到的图。
- 推草稿标题优先级：frontmatter `title` > 正文第一个 H1 > 文件名（去 `.md`）。
- `src/` 原则上不改；必须改时只允许向后兼容的小改动，`npm test` 全过。
- 现有 `npm run build`、`build:antigravity`、`build:chrome`、`npm test`、`check:package`、`smoke:package` 保持通过。
- 用户可见文案用简体中文。

## Review Focus

1. 代码块和行内代码里的 `![[x.png]]`、`[[x]]`、`%%x%%`、`==x==` 必须原样保留，不被转换（Task 2 测试）。
2. 文件名带空格、中文、括号的本机图 `![[我的 图(1).png]]` 能解析，生成的 Markdown 图片地址不含空格（Task 2 测试）。
3. 同一张本机图被引用两次只上传一次；其中一张上传失败时，其余照常替换，失败的那张在确认框里列出，不会静默复制出坏图（Task 5 测试）。
4. 空笔记、只有 frontmatter 的笔记、当前标签不是 Markdown（PDF、画布）时：面板显示提示，复制和推送按钮禁用，不报错（Task 7 的 `panelState` 测试）。
5. 上传进行中切到另一篇笔记：复制结果仍属于发起时的那篇，frontmatter 写入的也是发起时的文件（Task 7 测试：动作快照绑定 `TFile`）。

---

### Task 1: 构建骨架与清单

**Files:**
- Create: `obsidian/manifest.json`、`obsidian/main.js`（先导出一个空 `Plugin` 子类）、`obsidian/styles.css`（空）、`scripts/build-obsidian.mjs`
- Modify: `package.json`（脚本 `build:obsidian`；devDependency `obsidian`）、`.gitignore`（`dist-obsidian/`）
- Test: `test/obsidian-build.test.js`

**Interfaces:**
- Produces: `npm run build:obsidian` → `dist-obsidian/{main.js,manifest.json,styles.css}`；`manifest.json` 的 `version` 由构建脚本从 `package.json` 同步。

- [ ] **Step 1: 写失败测试** `test/obsidian-build.test.js`：用 `spawnSync(process.execPath, ['scripts/build-obsidian.mjs'])` 跑构建，然后断言：
  - 退出码 0；
  - 三个文件都存在；
  - `manifest.id === 'wechat-studio'`、`manifest.isDesktopOnly === true`、`manifest.version === pkg.version`、`!/obsidian/i.test(manifest.id)`；
  - `main.js` 含 `require("obsidian")`，且不含 `node_modules/obsidian` 的源码（即 obsidian 被 external）；
  - `main.js` 体积 < 2 MB；
  - `pkg.files` 不含 `dist-obsidian`。
- [ ] **Step 2: 运行** `node --test test/obsidian-build.test.js`，预期 FAIL（脚本不存在）。
- [ ] **Step 3: 实现 `scripts/build-obsidian.mjs`**：esbuild 入口 `obsidian/main.js`，`bundle: true`、`format: 'cjs'`、`platform: 'node'`、`target: 'chrome120'`、`external: ['obsidian', 'electron', ...builtinModules, ...builtinModules.map(m => 'node:' + m)]`。产物写到 `dist-obsidian/`，复制 `styles.css`，写入带同步版本号的 `manifest.json`。`obsidian/manifest.json` 中 `minAppVersion` 先填 `1.5.0`，Task 6 确认密钥存储方案后再定最终值。在 `package.json` 里加 `"obsidian": "latest"` 并锁定到 `package-lock.json` 的实际版本。
- [ ] **Step 4: 运行** `node --test test/obsidian-build.test.js` 和 `npm test`，预期全过。
- [ ] **Step 5: 提交** `feat(obsidian): scaffold plugin build`

---

### Task 2: Obsidian 写法转换 `convert.js`

**Files:**
- Create: `obsidian/convert.js`
- Test: `test/obsidian-convert.test.js`

**Interfaces:**
- Produces:
  - `convertNote(source: string, resolve: (linkpath: string) => { path: string } | null) => { markdown: string, images: ImageRef[], notices: string[] }`
  - `ImageRef = { url: string, kind: 'remote' | 'local' | 'missing', path?: string, link: string }`。`local` 和 `missing` 的 `url` 是占位地址 `https://ws-local.invalid/<n>`（n 从 0 递增，同一 `path` 复用同一个 n），`remote` 的 `url` 就是原地址。
  - `LOCAL_HOST = 'ws-local.invalid'`（导出常量）。
  - `notices` 里可能出现的文案：`嵌入笔记暂不支持：<名称>`。

占位地址用 `https://ws-local.invalid/…`，原因有两个：一是不含空格，能通过引擎的图片正则；二是 Task 5 推草稿时，`src/wechat.js` 的 `rewriteContentImages` 会把它当网络图交给注入的 `fetchImpl`，适配器在那里返回 vault 文件内容，`src/` 不用改。

- [ ] **Step 1: 写失败测试**，每条对应 spec 5.3 的一行。`resolve` 用假函数（`{'a.png':{path:'img/a.png'}, '我的 图(1).png':{path:'我的 图(1).png'}}`）：
  - `convert frontmatter`：`'---\ntitle: x\n---\n正文'` → markdown 为 `'正文'`。
  - `convert wikilink image`：`'![[a.png]]'` 和 `'![[a.png|300]]'` → `'![](https://ws-local.invalid/0)'`；`images[0]` 为 `{kind:'local', path:'img/a.png', url:'https://ws-local.invalid/0', link:'a.png'}`。
  - `convert relative markdown image`：`'![说明](a.png)'` → `'![说明](https://ws-local.invalid/0)'`。
  - `convert remote image untouched`：`'![](https://x.com/a.png)'` 原样保留，`kind:'remote'`。
  - `convert missing image`：`'![[nope.png]]'` → `kind:'missing'`，占位地址照样生成。
  - `convert same image twice reuses index`：两次 `![[a.png]]` → 两处都是 `/0`，`images.length === 1`。
  - `convert spaces and parens`（Review Focus 2）：`'![[我的 图(1).png]]'` → markdown 中图片地址匹配 `/^https:\/\/ws-local\.invalid\/\d+$/`。
  - `convert wikilinks to text`：`'[[笔记]]'` → `'笔记'`；`'[[笔记|别名]]'` → `'别名'`；`'[[笔记#小节]]'` → `'笔记'`。
  - `convert embedded note dropped`：`'![[某笔记]]'`（resolve 返回 `.md` 路径）→ 被去掉，`notices` 含 `'嵌入笔记暂不支持：某笔记'`。
  - `convert callout mapping`：`'> [!warning]- 小心\n> 内容'` → `'> [!WARN] 小心\n> 内容'`；映射表 info→NOTE；hint/success/check/done→TIP；warning/caution/attention/danger/error/bug/failure→WARN；abstract/summary→TLDR；quote/cite→QUOTE；note/tip/tldr 大写原样；其他类型原样不动。`+`、`-` 折叠标记都去掉。
  - `convert comments`：`'a%%隐藏%%b'` → `'ab'`；跨行的 `%%\n…\n%%` 整段去掉。
  - `convert highlight`：实现时先 grep `vendor/layout/layout.js` 的 `inline()` 是否已支持 `==`。支持就原样保留，测试断言原样；不支持就转成 `**x**`，测试断言 `'**x**'`。
  - `convert tags kept`：`'正文 #标签'` 原样保留。
  - `convert H1 kept`：`'# 标题\n正文'` 原样保留。
  - `convert ignores code`（Review Focus 1）：围栏代码块和行内反引号里的 `![[a.png]]`、`[[x]]`、`%%c%%`、`==h==` 全部原样保留，`images.length === 0`。
- [ ] **Step 2: 运行** `node --test test/obsidian-convert.test.js`，预期 FAIL。
- [ ] **Step 3: 实现 `convertNote`**：先去 frontmatter，再按行扫描，遇到围栏代码块（```` ``` ```` 或 `~~~`）就跳过；非代码行先把行内代码段切出来保护，其余部分依次做：注释 → 图片 → 嵌入 → 双链 → 高亮。callout 只改引用块首行的 `[!kind]`。
- [ ] **Step 4: 运行** 测试，预期 PASS。
- [ ] **Step 5: 提交** `feat(obsidian): convert Obsidian markdown for the layout engine`

---

### Task 3: 偏好、标题与文章对象 `meta.js`

**Files:**
- Create: `obsidian/meta.js`
- Test: `test/obsidian-meta.test.js`

**Interfaces:**
- Consumes: `resolveLayoutPreferences`、`STYLES`、`THEMES` from `src/layout.js`；`normalizeHex` from `src/custom-theme.js`。
- Produces:
  - `readLayoutPrefs(frontmatter: object|undefined, defaults: {style, theme, color?}) => { style, theme, color }`：用 `resolveLayoutPreferences(defaults, { layoutPreferences: { style: fm['wechat-style'], theme: fm['wechat-theme'], color: fm['wechat-color'] } })`。
  - `applyLayoutPrefs(frontmatter: object, prefs: {style, theme, color?}) => void`：直接改传入对象（给 `processFrontMatter` 回调用）。`theme !== 'custom'` 时删掉 `wechat-color`。
  - `resolveTitle(frontmatter, markdown: string, basename: string) => string`
  - `toArticle({ title, frontmatter, markdown }) => { title, summary, blocks: {text:string}[] }`：`summary` 取 `fm.description ?? fm.summary ?? ''`；`blocks` 按空行切分 markdown。供 `pushWechatDraft` 的 `deriveDigest` 使用。

- [ ] **Step 1: 写失败测试**：
  - `readLayoutPrefs falls back to defaults`：fm 为 `undefined` → `{style:'mag', theme:'blue', color:undefined}`（defaults 为 `{style:'mag', theme:'blue'}`）。
  - `readLayoutPrefs ignores invalid`：`{'wechat-style':'bogus','wechat-theme':'rose'}` → style 用默认值、theme 为 `'rose'`。
  - `readLayoutPrefs custom color`：`{'wechat-theme':'custom','wechat-color':'#123abc'}` → theme 为 `'custom'`，color 为 `'#123ABC'`（以 `normalizeHex` 的实际输出为准）。没有 color 时回退到默认 theme。
  - `applyLayoutPrefs drops stale color`：fm 原有 `wechat-color`，写入 theme `'blue'` 后该字段被删掉；fm 里其他字段保持不变。
  - `resolveTitle order`：fm 有 title 就用 fm 的；没有就用 `'正文\n# 第一个\n# 第二个'` 里的 `'第一个'`；代码块里的 `# x` 不算；都没有就用 basename。
  - `toArticle digest`：`deriveDigest(toArticle({...}))` 取第一段正文。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现** 上述四个函数。
- [ ] **Step 4: 运行**，预期 PASS。
- [ ] **Step 5: 提交** `feat(obsidian): layout prefs, title and article helpers`

---

### Task 4: 请求适配 `request-adapter.js`

**Files:**
- Create: `obsidian/request-adapter.js`
- Test: `test/obsidian-request-adapter.test.js`

**Interfaces:**
- Produces:
  - `createRequestFetch(requestUrl: (req) => Promise<{status, headers, arrayBuffer}>) => (url, init?) => Promise<Response>`
  - `createVaultFetch(baseFetch, readLocal: (index: number) => Promise<{ bytes: Uint8Array, mime: string } | null>) => (url, init?) => Promise<Response>`：凡是 host 为 `ws-local.invalid` 的请求都拦下，用 `readLocal` 读取，返回 `200` 加 `content-type`；读不到返回 `404`；其余请求交给 `baseFetch`。

- [ ] **Step 1: 写失败测试**（`requestUrl` 用假函数，记录收到的参数）：
  - `string body`：`init.body` 为字符串时原样传，`method` 和 `headers` 透传，`throw: false`。
  - `FormData body`：`init.body` 为含 Blob 的 FormData → 假 `requestUrl` 收到 `ArrayBuffer` body，`contentType` 以 `multipart/form-data; boundary=` 开头，body 文本含字段名和文件名。
  - `Response shape`：假函数返回 `{status: 201, headers: {'content-type':'application/json'}, arrayBuffer: …}` → `res.status === 201`、`res.ok`、`await res.json()` 正确、`res.headers.get('content-type')` 正确。
  - `non-2xx not thrown`：返回 403 → `res.ok === false`，不抛错。
  - `abort`：`init.signal` 已 abort 时抛 `AbortError`；中途 abort 时 Promise 以 `AbortError` 拒绝。
  - `vault fetch`：`https://ws-local.invalid/2` → `readLocal(2)` 被调用，返回 200 和正确 MIME；`readLocal` 返回 `null` 时得到 404；`https://x.com/a.png` 交给 `baseFetch`。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现**：FormData 和 Blob body 先经 `new Response(body)` 取出 `arrayBuffer()` 和 `content-type`（这一步会自动生成 multipart boundary）。返回值用 `new Response(arrayBuffer, { status, headers })` 构造。`redirect` 参数忽略，因为 `requestUrl` 会自动跟随重定向；在文件头注释写明：重定向中间跳的内网检查因此失效，与 Chrome 扩展 `chrome/fetch-adapter.js` 的取舍一致。
- [ ] **Step 4: 运行**，预期 PASS。
- [ ] **Step 5: 提交** `feat(obsidian): requestUrl fetch adapter and vault image fetch`

---

### Task 5: 复制与推送 `publish.js`（三档图片）

**Files:**
- Create: `obsidian/publish.js`
- Test: `test/obsidian-publish.test.js`

**Interfaces:**
- Consumes: Task 2 的 `ImageRef`、`LOCAL_HOST`；Task 3 的 `toArticle`；Task 4 的 `createVaultFetch`；`renderWechatHtml` from `src/layout.js`；`uploadLocalImage`、`detectImageFormat` from `src/cloudinary.js`；`pushWechatDraft` from `src/wechat.js`。
- Produces:
  - `imageSummary(images: ImageRef[]) => { local: ImageRef[], missing: ImageRef[], remote: ImageRef[] }`
  - `prepareCopy({ markdown, images, prefs, brand, settings, readLocal, fetchImpl, cache }) => Promise<{ html: string, text: string, unresolved: { link: string, reason: string }[] }>`
    - `settings.cloudinary` 配全时（第 1 档）：每张 `local` 图按 `path` 去重后读字节，先查 `cache`（`Map<sha256 hex, url>`），没命中再 `uploadLocalImage(Buffer.from(bytes), settings.cloudinary, fetchImpl)` 并写入缓存；HTML 里把占位地址替换成上传后的地址。单张失败就记进 `unresolved`（reason 取错误信息），其余照常替换。
    - 没配 Cloudinary（第 3 档）：所有 `local` 图都进 `unresolved`，reason 为 `'本机图片，需要在公众号后台手动补传'`。
    - `missing` 图一律进 `unresolved`，reason 为 `'在 vault 里找不到这张图'`。
    - `text` 为纯文本版本（去掉 HTML 标签后的正文）。
  - `pushDraft({ markdown, images, prefs, brand, settings, title, frontmatter, cover, readLocal, fetchImpl }) => Promise<{ mediaId: string, warnings: string[] }>`
    - 用 `renderWechatHtml` 生成 HTML，保留占位地址，再调 `pushWechatDraft({ article: toArticle(...), html, settings: { mp: settings.mp }, cover, fetchImpl: createVaultFetch(fetchImpl, readLocal) })`，由 `rewriteContentImages` 统一把网络图和本机图转存到公众号。`missing` 图额外加一条警告。
    - `cover` 为 `{ buffer, format: 'png' | 'jpeg' } | null`；调用方负责从 `wechat-cover` 读取。格式不是 png/jpeg 时传 `null`，并追加警告 `'封面只支持 PNG/JPG，已用占位图'`。

- [ ] **Step 1: 写失败测试**（`fetchImpl` 为假函数，按 URL 路由到 Cloudinary 或微信的假响应；`readLocal` 返回内存里的 PNG 字节）：
  - `tier1 uploads and replaces`：两张本机图 → HTML 中不再含 `ws-local.invalid`，含两个 `res.cloudinary.com` 地址；`unresolved` 为空。
  - `tier1 dedupe`（Review Focus 3）：同一张图引用两次，Cloudinary 只收到 1 次请求。
  - `tier1 cache`：第二次调用传同一个 `cache`，不再发上传请求。
  - `tier1 partial failure`（Review Focus 3）：第二张上传返回 500 → 第一张已替换，`unresolved` 恰好 1 项，且其 `link` 为第二张图的名字。
  - `tier3 no config`：`unresolved.length` 等于本机图数量，reason 为规定文案；HTML 照样生成。
  - `missing listed`：missing 图进 `unresolved`，reason 为规定文案。
  - `remote untouched`：网络图地址原样出现在 HTML 里，不发任何请求。
  - `push uses vault fetch`：假的微信接口依次收到 token → 封面 add_material → uploadimg（这次的请求体是 vault 字节）→ draft/add；`draft/add` 的 payload 中 `content` 不含 `ws-local.invalid`，`title` 为传入的 title。
  - `push without cover`：`cover: null` → `warnings` 含 `pushWechatDraft` 自带的占位提示。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现** `imageSummary`、`prepareCopy`、`pushDraft`。
- [ ] **Step 4: 运行** `node --test test/obsidian-publish.test.js`，然后跑 `npm test`，预期全过。
- [ ] **Step 5: 提交** `feat(obsidian): copy and draft push with three image tiers`

---

### Task 6: 设置与密钥 `settings.js` + 设置页

**Files:**
- Create: `obsidian/settings.js`（纯逻辑）、`obsidian/settings-tab.js`（`PluginSettingTab`）
- Test: `test/obsidian-settings.test.js`

**Interfaces:**
- Produces:
  - `DEFAULT_SETTINGS = { style: 'std', theme: 'orange', color: '', brand: { author: '', slogan: '' }, cloudinary: { cloudName: '', apiKey: '', apiSecret: '' }, mp: { appId: '', appSecret: '', author: '' }, uploadCache: {} }`
  - `normalizeSettings(raw: unknown) => Settings`：缺省字段补默认值，非法的 style/theme 回退默认值，`uploadCache` 最多保留 500 条（按插入顺序淘汰最早的）。
  - `hasCloudinary(s) => boolean`、`hasMp(s) => boolean`：要求所有字段都非空（字段值先 trim）。
  - `createSecretStore(app, plugin) => { get(key): Promise<string>, set(key, value): Promise<void>, kind: 'keychain' | 'data' }`：Obsidian 有密钥存储 API 时用 `'keychain'`，否则回退到 `plugin.saveData` 的 `'data'`。密钥 key 为 `cloudinary.apiSecret`、`mp.appSecret`。
- 实现前先查本仓库安装的 `obsidian` 包 `obsidian.d.ts` 里是否有密钥存储接口（例如 `SecretStorage`）：有就照它实现，并把 `manifest.minAppVersion` 设为该接口首次出现的版本；没有就只实现 `'data'`。两种情况都在提交信息里写明。

- [ ] **Step 1: 写失败测试**：`normalizeSettings` 的补默认值、非法值回退和缓存截断三条；`hasCloudinary` 和 `hasMp` 对空白字段返回 false；`createSecretStore` 传入假 app（无密钥存储接口）时 `kind === 'data'`，`set` 后 `get` 能读回。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现 `settings.js`。** 再实现 `settings-tab.js`，分四个区块：
  - 「默认版式」：风格和配色下拉框，选项来自 `STYLE_NAMES` 和 `THEME_NAMES`。
  - 「署名」：作者、标语两个输入框。
  - 「Cloudinary 图床」：三个输入框，外加「测试上传」按钮，用 `placeholderPng(8, 8)` 调 `uploadLocalImage`，结果用 `Notice` 显示。
  - 「公众号」：AppID、AppSecret、作者名，外加「验证凭证」按钮（调 `verifyCredentials`，错误用 `friendlyWechatError` 显示），并附说明文案：`推草稿需要把本机公网 IP 加入公众号后台「IP 白名单」。`
  - `kind === 'data'` 时在页顶显示警示：`密钥保存在插件设置文件里，会随 vault 同步，请勿公开此 vault。`
- [ ] **Step 4: 运行** 测试，预期 PASS。
- [ ] **Step 5: 提交** `feat(obsidian): settings, secret storage and settings tab`

---

### Task 7: 预览面板、命令与剪贴板

**Files:**
- Create: `obsidian/panel-state.js`（纯逻辑）、`obsidian/preview-view.js`、`obsidian/clipboard.js`
- Modify: `obsidian/main.js`、`obsidian/styles.css`
- Test: `test/obsidian-panel-state.test.js`

**Interfaces:**
- Consumes: Task 2–6 的全部接口；`renderPage`（经 `src/layout.js` 的 `renderLayout`）。
- Produces:
  - `VIEW_TYPE = 'wechat-studio-preview'`
  - `panelState({ file: {path, extension} | null, source: string }) => { mode: 'empty' | 'unsupported' | 'ready', message?: string }`。不是 `.md` 文件时返回 `unsupported`，文案为 `请打开一篇 Markdown 笔记`；去掉 frontmatter 后正文为空时返回 `empty`，文案为 `这篇笔记还没有正文`。
  - `snapshotAction(file, run: (file) => Promise<T>) => Promise<T>`：动作发起时就把 `file` 固定下来；后续读写 frontmatter 和 vault 都用这个 `file`，不再读取 `workspace.getActiveFile()`。
  - `writeClipboard(html: string, text: string) => Promise<void>`：先试 `navigator.clipboard.write([new ClipboardItem({'text/html':…, 'text/plain':…})])`，失败再用 `require('electron').clipboard.write({ html, text })`。

- [ ] **Step 1: 写失败测试**：
  - `panelState`：`null` 文件 → unsupported；`.pdf` → unsupported；`'---\na: 1\n---\n'` → empty；`'正文'` → ready（Review Focus 4）。
  - `snapshotAction`（Review Focus 5）：传入 fileA，`run` 内部 await 一个延迟，期间把假 workspace 的当前文件切到 fileB；断言 `run` 收到的是 fileA，假 `processFrontMatter` 记录的也是 fileA。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现 `panel-state.js`**，跑测试预期 PASS。
- [ ] **Step 4: 实现 `preview-view.js`（`ItemView`）**：
  - 工具栏：风格下拉、配色下拉（含「自定义」，选中时显示 `<input type="color">`）。改动后经 `snapshotAction` 调 `processFrontMatter(file, fm => applyLayoutPrefs(fm, prefs))`，然后重新渲染。
  - 预览区：`renderLayout(converted.markdown with 占位地址 → app.vault.getResourcePath(file), { style, theme, color, brand })` 得到 HTML，放进 `<iframe sandbox="allow-scripts" srcdoc>`。在 `</head>` 前注入一段 CSS：隐藏页面自带的复制按钮区（`#copy-all`、`#copy-menu`、`#review-copy`）和设置面板（`#layout-settings`、`#settings-toggle`）。如果 iframe 里内联脚本被拦（控制台报 CSP），改用 `chrome/layout-csp.js` 的 `transformLayoutHtmlForChrome`，并把 `chrome/layout-preview.js` 的内容作为内联 blob 注入。
  - 状态行：根据 `imageSummary` 显示「N 张本机图片：配置图床可自动上传」或「N 张找不到」；网络图那条沿用引擎报告的文案，不弹窗。
  - 按钮：「复制到公众号」和「推送草稿箱」（只在 `hasMp` 时显示）。`panelState` 不是 ready 时两个都禁用。
  - 刷新：监听 `workspace.on('active-leaf-change')` 和 `vault.on('modify')`，300 ms 防抖；当前标签不是 Markdown 时保持显示上一篇，并给出提示。
- [ ] **Step 5: 实现复制流程**：`snapshotAction` → `prepareCopy`。`unresolved` 非空时先弹 `Modal`，标题 `有 N 张图片粘贴后会缺失`，逐行列出 `link — reason`，按钮为「仍然复制」和「去配置图床」（后者打开设置页）。用户确认后调 `writeClipboard`，再 `new Notice('已复制，去公众号后台粘贴')`。
- [ ] **Step 6: 实现推送流程**：`snapshotAction` → 读 `wechat-cover`（用 `getFirstLinkpathDest` 解析，`detectImageFormat` 判断格式）→ `pushDraft`。成功显示 `Notice('已推送到草稿箱')`，有警告则逐条附上；失败把错误信息显示在 Notice 里。
- [ ] **Step 7: 改 `main.js`**：`loadSettings` 走 `normalizeSettings`；注册 view、左侧图标（图标名 `newspaper`），以及三条命令：
  - `open-preview`「打开公众号排版预览」；
  - `copy`「复制到公众号」；
  - `push-draft`「推送到公众号草稿箱」，用 `checkCallback` 实现，仅在 `hasMp` 时可用。
  再注册设置页。
- [ ] **Step 8: 运行** `npm run build:obsidian && npm test`，预期全过。
- [ ] **Step 9: 提交** `feat(obsidian): preview view, copy and push commands`

---

### Task 8: 文档与真机验收

**Files:**
- Create: `obsidian/README.md`（安装方法、三档图片说明、联网声明：只在点击「复制/推送」和设置页测试按钮时访问 Cloudinary 与 `api.weixin.qq.com`，不收集数据）
- Modify: `README.md`（「快速开始」表格加一行 Obsidian 插件，链接到 `obsidian/README.md`）

- [ ] **Step 1: 写文档。**
- [ ] **Step 2: 真机验收**：把 `dist-obsidian/` 复制到测试 vault 的 `.obsidian/plugins/wechat-studio/`，启用插件。准备一篇笔记，包含：frontmatter、H1、`![[本机.png]]`、带空格文件名的图、网络图、`> [!warning]-` callout、`[[双链]]`、`%%注释%%`、代码块里的 `![[x.png]]`。逐项检查：
  1. 预览显示正确，callout 渲染成「注意」提示框，本机图有「需补传」标记；
  2. 切换风格后，frontmatter 出现 `wechat-style`，正文字节不变（用 `git diff` 或文件哈希对比）；
  3. 未配置图床时复制：弹窗列出本机图；粘进公众号后台后，版式正常，网络图被转存；
  4. 配置 Cloudinary 后复制：无弹窗，粘进去所有图片都正常；
  5. 配置公众号凭证后推送：草稿箱出现文章，标题正确，正文图片地址都是 mmbiz；
  6. 打开 PDF 标签时，面板给出提示，按钮禁用。
  把结果记录到 PR 描述里。
- [ ] **Step 3: 跑全量** `npm test && npm run build && npm run build:chrome && npm run build:obsidian && npm run check:package`，预期全过。
- [ ] **Step 4: 提交** `docs(obsidian): plugin README and install notes`
