# 独立贴图工作台 Implementation Plan

[查看产品流程图 · 从创作到复盘的 11 张图解](2026-12-15-newspic-studio-flows.md)

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 让没有文章的用户也能从一句话或一组素材创作贴图，在同一个作品库完成编辑、排期、推送草稿与发布后数据关联。

**Architecture:** 作品拥有独立 ID、输入快照、版本和发布记录。稿面与独立入口通过统一作品服务访问同一套图卡，继续使用现有 XhsPanel、分阶段生成与按卡增量推送。来源索引可以重建，媒体按内容摘要保存，外部调用不占用文件锁。

**Tech Stack:** Node.js ESM、node:test、React JSX、CSS 主题变量、esbuild、JsonStore、Chrome VFS、Antigravity MCP。

---

## 执行起点

- 设计依据为 [独立贴图工作台设计](2026-12-15-newspic-studio-design.md)，设计提交 98fe3c7，产品基线 a1124ed。下列文件路径相对当前 worktree。只在 feat/newspic-studio 工作，主目录的 Git 不登记这个独立本地仓库。
- 先执行下列命令并记录结果。若工作树已有改动，先识别归属，不覆盖他人的文件。当前计划不引入新运行时依赖。

```bash
git status --short --branch
git log -1 --oneline
node --version
npm ci --offline --no-audit --no-fund
node --test test/{derive-shell,xhs-editor,wechat,draft-push,layout-panel-model,derive-draft-model}.test.js
npm test
```

使用 Node 20+ 和 zsh/bash。离线依赖缺失时改用 npm ci。此前六组定向测试共 111 项通过。全量基线在受限环境有失败，先记录具体用例及原因，不能抵消新失败。涉及端口、真实 Chrome 的测试需在可运行的开发机复核。测试用临时工作区、假模型、假微信及内存云端，不动真实文章或对外发稿。

## 六个交付节点

| 阶段 | 依赖 | 阶段验收 |
|---|---|---|
| P1 数据与兼容 | 现有共享画布 | 一文多作品，旧记录可恢复，删文后作品可编辑 |
| P2 入口与作品库 | P1 | 无文章能保存想法、复开草稿、找到旧作品 |
| P3 素材与直出 | P1、P2 | 一句话生成，素材按角色入图，任务可恢复 |
| P4 大纲与局部更新 | P3 的持久化大纲 | 两条路径共用策划结果，锁页、撤销和局部重绘生效 |
| P5 模板与品牌 | P3、P4，个人模板接口 | 模板和品牌相互独立，历史版本离线可导出 |
| P6 发布与交付 | P1–P5 | 跨账号回执隔离，排期与正式发布独立，复盘不误绑 |

P2 完成后可内部预览，P3 才启用直接生成，P4 才启用先看大纲。未接通的入口不呈现可点击的假按钮。仅按阶段合并时，未通过迁移与恢复验收前不切换旧用户的默认读写路径。

## 共用契约与测试规则

下列为拟新增契约。沿用项目原有命名的字段仅在适配层转换。每个任务的代码块给出首个红灯用例及最小实现核心；同任务列出的其他行为逐条重复红绿循环，每次只改一个行为。每次写用例、执行、改一个函数或一个交互、复测、提交分别作为 2–5 分钟的小步。一个任务可包含多轮。纯函数放在列出的第一个源码文件，JSX 只接线，node:test 不直接导入 JSX。测试按下方格式导入任务中的命名函数，同一文件追加时合并 import。

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { workKey } from '../src/newspic-model.js'

test('同一篇文章可拥有两个独立作品', () => {
  assert.notEqual(workKey('w1', 'v1'), workKey('w2', 'v1'))
})
```

- **持久化**　newspic/works/<workId>/work.json 保存 schemaVersion、id、rev、source、input、outline、activeRunId、runSummaries、deliveries、archivedAt；渲染任务进度是本机状态，存于宿主本地的 .jobs/newspic-works/<workId>.json，读取时叠加进作品，不进 work.json，不推进 rev，也不参与同步；重型图卡 HTML 与版本快照分片存于 newspic/works/<workId>/runs/<runId>.json，避免改标题或切版本时整包重写历史图卡。newspic/index.json 保存可重建的作品摘要与来源索引，列表只读索引不加载完整 HTML。媒体二进制（含品牌图片）按内容摘要存于 newspic/assets/<sha256>，另存安全 MIME、尺寸和原名；预览缓存与临时产物固定落入 .newspic-cache/ 等宿主本地忽略目录。禁止将用户文件名拼进路径。新 ID 由服务端生成，外部 ID 先校验再访问。
- **并发**　所有写请求带 workId、expectedRev，命令返回新 rev。写锁内重读、校验、在副本上修改，失败时 reset 缓存；耗时提取和模型请求在锁外。异步结果额外核对 jobId、runId、pageId 和输入摘要。并行页按页合并，不因同任务兄弟页先写入就丢弃结果。冲突返回 409 和最新摘要，保留用户输入。
- **跨宿主与发包**　所有被 src/backup.js、src/cloud-*.js 导入的同步辅助模块（如 src/newspic-sync.js）必须零 node: 内置导入，确保 Chrome 扩展可原样打包。严禁 src/ 或 bin/ 导入未列入 package.json#files 的 client/ 文件；双端共用纯函数统一放在 src/。新增媒体 GET 路由须同步注册进 chrome/media-proxy.js，新增 store 须同步接入 chrome/engine.js 的缓存失效与中断任务恢复。
- **接口**　沿用 src/host.js 路由和 client/state.js 传输，新增路由抽入独立模块 src/newspic-routes.js 挂载，避免继续膨胀 host.js。新增 newspic/list、get、create、save、archive、copy、assets、plan、render、retry、schedule、publish 等操作，按现有请求方式注册。列表分页、详情按需读。原 wechat/newspic/start 的 ZIP 通道继续负责推送。旧 articleId 与新 workId 显式区分。
- **范围**　首期默认 3:4、1080×1440。自动生成沿用现有 5–8 页策划约束，手改与推送分别校验，不能把微信 20 张上限直接用作生成范围。暂不接联网研究、自动搜图、完整预设、专项 AI 复盘或新 CLI 命令。


## P1 · 独立作品与原有文章兼容

### Task 01 · 拆开作品、版本和来源

- 新增 `src/newspic-model.js`
- 修改 `client/derive-draft-model.js`
- 新增 `test/newspic-model.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-model.js` 导入对应函数。

```js
assert.notEqual(workKey('w1', 'v1'), workKey('w2', 'v1'))
```

- [ ] 2. 运行 `node --test test/newspic-model.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const workKey = (workId, runId) => JSON.stringify(['newspic', workId, runId])
```

- [ ] 4. 定义 createWork，服务端传入 ID 与时间，初始 rev 为 1，空版本、空回执，来源可空。
- [ ] 5. 为同源不同作品、同作品不同版本、不同入口同版本各写一例。旧 deriveDraftKey 保持兼容，首次读取时按映射转移草稿。
- [ ] 6. 复制时深拷贝输入与所选内容，生成新作品和版本 ID，清掉排期、任务、推送和已发布状态。
- [ ] 7. 运行 `node --test test/newspic-model.test.js test/derive-draft-model.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-model.js client/derive-draft-model.js test/newspic-model.test.js
git diff --cached --check && git commit -m "feat(newspic): separate work identity from source and version"
```

### Task 02 · 作品读写与并发冲突

- 新增 `src/newspic-store.js`
- 修改 `src/store.js`
- 修改 `chrome/engine.js`
- 新增 `test/newspic-store.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-store.js` 导入对应函数。

```js
assert.throws(() => nextRev({rev: 3}, 2), {status: 409})
```

- [ ] 2. 运行 `node --test test/newspic-store.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export function nextRev(work, expectedRev) {
  if (work.rev !== expectedRev) throw Object.assign(new Error('作品已更新'), {status: 409})
  return work.rev + 1
}
```

- [ ] 4. 在 src/store.js 复用 JsonStore，按作品目录分片落盘（work.json 存摘要、大纲、任务与交付，runs/<runId>.json 存图卡 HTML 快照），并维护可重建的 newspic/index.json 摘要与来源索引。先创建父目录再取锁，拒绝路径穿越、空 ID 和未知 schema。
- [ ] 5. 用两个实例提交同一 rev，断言一个成功一个 409。模拟落盘失败，重置缓存并重读，保证旧内容仍可恢复；在 chrome/engine.js 将作品 store 纳入 invalidateCaches，确保备份还原、云同步与跨页签更新不读脏缓存。
- [ ] 6. 实现 list/get/create/save/archive/copy 与 rebuildIndex。读取损坏文件显示恢复信息，禁止以空对象覆盖；列表只读摘要索引，不序列化完整 HTML 和媒体。
- [ ] 7. 运行 `node --test test/newspic-store.test.js test/store.test.js test/chrome-providers-engine.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-store.js src/store.js chrome/engine.js test/newspic-store.test.js
git diff --cached --check && git commit -m "feat(newspic): persist versioned works with revision checks"
```

### Task 03 · 独立素材与安全引用

- 新增 `src/newspic-assets.js`
- 续写 `src/newspic-store.js`
- 修改 `chrome/media-proxy.js`
- 新增 `test/newspic-assets.test.js`
- 修改 `test/chrome-media-proxy.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-assets.js` 导入对应函数。

```js
assert.throws(() => assetPath('../outside'), /摘要/)
```

- [ ] 2. 运行 `node --test test/newspic-assets.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export function assetPath(hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('无效素材摘要')
  return 'newspic/assets/' + hash
}
```

- [ ] 4. 复用既有上传限制，按文件签名和解码结果核验实际类型，限制体积和图像尺寸。写临时文件、校验摘要再落盘；同步把 newspic/assets 二进制读取路由注册进 chrome/media-proxy.js 的 MEDIA_ROUTE_PATHS 与 handleMediaRequest，确保 Chrome 扩展离线可加载原图和品牌图片。
- [ ] 5. 同字节不同文件名共用原件，角色和说明属于引用。备稿、文章、图库引入时复制本地依赖，不保存 blob URL。
- [ ] 6. 验证归档、旧版本、品牌和发布快照仍引用时不清理。首期无法证明无引用的文件保留。
- [ ] 7. 运行 `node --test test/newspic-assets.test.js test/chrome-media-proxy.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-assets.js src/newspic-store.js chrome/media-proxy.js test/newspic-assets.test.js test/chrome-media-proxy.test.js
git diff --cached --check && git commit -m "feat(newspic): preserve self-contained work assets"
```

### Task 04 · 旧文章图卡迁移与删除保护

- 新增 `src/newspic-migrate.js`
- 修改 `src/derive.js`
- 修改 `src/host.js`
- 新增 `test/newspic-migrate.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-migrate.js` 导入对应函数。

```js
assert.equal(legacyKey('a1'), legacyKey('a1'))
assert.notEqual(legacyKey('a1'), legacyKey('a2'))
```

- [ ] 2. 运行 `node --test test/newspic-migrate.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const legacyKey = articleId => JSON.stringify(['legacy-xhs', articleId])
```

- [ ] 4. 用 xhsRunsOf 读取单槽及历史版本，建立稳定来源键，映射只指向原始迁移作品。保留活动版本、手改、账号与素材回执；首次读取贴图作品库或访问含历史图卡的文章时幂等触发迁移，确保老用户在统一作品库中立即可见全部历史作品。
- [ ] 5. 按来源键加锁，扫描并复制历史版本及卡片 HTML 中引用的本地图片（/wechat-studio/inline-diagrams/image、prep/assets、library/file 等）到 newspic/assets/<sha256> 并重写引用，校验版本数与摘要后发布。模拟映射写入前崩溃，重跑通过来源键找回作品，不能重复创建。
- [ ] 6. 在 articles/delete 和删除来源资产前验证依赖已独立。失败时保留旧数据和读取路径；成功后删除文章不删作品。
- [ ] 7. 旧作品无大纲可直接导出。主动返回大纲才生成候选并等待确认。验证归档和删除作品不会触发旧数据再次导入。
- [ ] 8. 运行 `node --test test/newspic-migrate.test.js test/derive.test.js`，预期新增断言和相关回归均通过。
- [ ] 9. 核对差异后提交。

```bash
git add -- src/newspic-migrate.js src/derive.js src/host.js test/newspic-migrate.test.js
git diff --cached --check && git commit -m "feat(newspic): migrate legacy decks without losing receipts"
```

### Task 05 · 路由和共享画布统一寻址

- 新增 `src/newspic-service.js`
- 新增 `src/newspic-routes.js`
- 续写 `src/host.js`
- 修改 `src/cli.js`
- 修改 `antigravity/collab.mjs`
- 修改 `client/state.js`
- 修改 `client/derive.jsx`
- 修改 `client/layout-panel.jsx`
- 新增 `test/newspic-routes.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-service.js` 导入对应函数。

```js
assert.equal(resolveWork(['a','b'], 'b'), 'b')
assert.equal(resolveWork([], null), null)
```

- [ ] 2. 运行 `node --test test/newspic-routes.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const resolveWork = (ids, last) => ids.includes(last) ? last : ids[0] ?? null
```

- [ ] 4. 在 src/newspic-routes.js 独立挂载 newspic/* 路由（类似 src/library-routes.js），避免继续膨胀 src/host.js。按最近编辑时间和 ID 稳定排序关联作品；无作品时仅预填来源，首次有效操作才创建；多作品提供切换和新建。
- [ ] 5. 为 XhsPanel 抽取读写适配，切换、保存、重设计、删除、对比、推送均传同一个 workId/runId。独立作品不得调用 mustFind 查文章。
- [ ] 6. 兼容 derive/generate、update、delete、xhs/select、xhs/delete-run 和 redesign-card。同步改造 src/cli.js（derive xhs history/use/render）与 antigravity/collab.mjs（xhs / xhs_redesign_card），统一经作品服务读写已迁移内容，彻底消除双写分叉。
- [ ] 7. 集成用例从稿面、贴图作品库、小红书及旧 CLI/协作读写同一版本，再删除文章后复开；确认长文和串推不被修改。
- [ ] 8. 运行 `node --test test/newspic-routes.test.js test/derive-routes.test.js test/xhs-editor.test.js test/cli.test.js test/antigravity.test.js`，预期新增断言和相关回归均通过。
- [ ] 9. 核对差异后提交。

```bash
git add -- src/newspic-service.js src/newspic-routes.js src/host.js src/cli.js antigravity/collab.mjs client/state.js client/derive.jsx client/layout-panel.jsx test/newspic-routes.test.js
git diff --cached --check && git commit -m "refactor(newspic): share one canvas across article and studio routes"
```

### Task 06 · 备份同步先覆盖新增数据

- 新增 `src/newspic-sync.js`（零 `node:` 导入）
- 修改 `src/backup.js`
- 修改 `src/backup-disk.js`
- 修改 `src/cloud-manifest.js`
- 修改 `src/cloud-merge.js`
- 修改 `src/cloud-sync.js`
- 新增 `test/newspic-sync.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-sync.js` 导入对应函数。

```js
assert.equal(isWorkFile('newspic/works/w1/work.json'), true)
assert.equal(isWorkFile('newspic/works/w1/work.json.lock'), false)
```

- [ ] 2. 运行 `node --test test/newspic-sync.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const isWorkFile = path => /^newspic\/works\/[a-zA-Z0-9_-]+\/work\.json$/.test(path)
```

- [ ] 4. 沿用现有备份/同步的排除法机制：扩展 src/backup.js 的 isHostLocal/isSidecar 与 src/backup-disk.js 的 keepInPlace，明确排除 .newspic-cache/、锁、凭证与临时文件，让作品目录、分片版本、安全素材和品牌文件自动纳入备份与同步；恢复时先校验素材再重建 newspic/index.json。src/newspic-sync.js 保持零 node: 内置导入，确保 Chrome 打包通过。
- [ ] 5. 在 src/cloud-merge.js 为 newspic/works/<id>/* 与品牌档案新增实体级 3-way 合并分支（不落入仅改后缀的 resolveIndependentFiles）：双向修改冲突时保留远端并为本机副本分配新作品 ID、清空副本远端推送回执；newspic/assets/<sha256> 不可变文件跳过冲突改名。同步后重建来源索引，回执不得跨账号覆盖。
- [ ] 6. 用临时目录和 VFS 跑往返测试，删除母稿再恢复，断言历史版本及原图仍可导出，且预览缓存不进入备份包。
- [ ] 7. 运行 `node --test test/newspic-sync.test.js test/backup-cross-host.test.js test/chrome-backup.test.js test/cloud-sync.test.js test/chrome-build.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-sync.js src/backup.js src/backup-disk.js src/cloud-manifest.js src/cloud-merge.js src/cloud-sync.js test/newspic-sync.test.js
git diff --cached --check && git commit -m "feat(newspic): include independent works in backup and sync"
```


## P2 · 导航、创作台与作品库

### Task 07 · 允许空工作区进入贴图

- 新增 `client/newspic-home-model.js`
- 修改 `client/app.jsx`
- 新增 `client/newspic-home.jsx`
- 修改 `client/styles.css`
- 修改 `antigravity/mcp-server.mjs`
- 续写 `chrome/engine.js`
- 新增 `test/newspic-home.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../client/newspic-home-model.js` 导入对应函数。

```js
assert.equal(homeTarget('newspic', null), 'studio')
```

- [ ] 2. 运行 `node --test test/newspic-home.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const homeTarget = (module, current) => module === 'newspic' ? 'studio' : current ? 'paper' : 'empty'
```

- [ ] 4. 在稿面之后注册贴图模块，复用双菱形图标。独立挂载在文章空状态判断之前，不修改当前文章；同步在 antigravity/mcp-server.mjs 的 VALID_MODULES 与 open_studio schema 注册 'newspic'。
- [ ] 5. 保留文章顶部贴图、排版引导和一稿多发默认 Markdown。返回作品库恢复筛选与滚动，返回稿面恢复原位置；检查 chrome/engine.js 的 seedOnboardingArticleOnce，确保首次直达贴图或在无文章状态使用贴图时不会被动塞入示例文章。
- [ ] 6. 空数据和有文章各走一次。确认无虚拟文章、无空作品记录，四套皮肤使用已有变量。
- [ ] 7. 运行 `node --test test/newspic-home.test.js test/derive-shell.test.js test/antigravity.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- client/newspic-home-model.js client/app.jsx client/newspic-home.jsx client/styles.css antigravity/mcp-server.mjs chrome/engine.js test/newspic-home.test.js
git diff --cached --check && git commit -m "feat(newspic): add an article-independent studio entry"
```

### Task 08 · 输入自动保存和快捷收展

- 续写 `client/newspic-home-model.js`
- 新增 `client/newspic-composer.jsx`
- 续写 `client/newspic-home.jsx`
- 续写 `client/state.js`
- 续写 `client/styles.css`
- 续写 `test/newspic-home.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../client/newspic-home-model.js` 导入对应函数。

```js
assert.equal(hasInput({text:'  ', refs:[]}), false)
assert.equal(hasInput({text:'', refs:['r']}), true)
```

- [ ] 2. 运行 `node --test test/newspic-home.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const hasInput = ({text, refs}) => Boolean(text.trim() || refs.length)
```

- [ ] 4. 加入多行输入、主次操作位、智能风格、自动页数及 3:4 提示。焦点、拖入、中文输入法组合中禁止自动收起。
- [ ] 5. 首次有效输入创建一次作品；合并连续保存并串行更新 rev。离开、新建、切换前 flush，失败保留输入、错误提示及重试。
- [ ] 6. 用延迟响应测试旧保存不能覆盖新内容；快捷栏展开后恢复引用、选区和光标。减少动效时关闭位移动画。
- [ ] 7. 运行 `node --test test/newspic-home.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- client/newspic-home-model.js client/newspic-composer.jsx client/newspic-home.jsx client/state.js client/styles.css test/newspic-home.test.js
git diff --cached --check && git commit -m "feat(newspic): autosave composer drafts and preserve focus"
```

### Task 09 · 作品画廊和后台进度

- 续写 `client/newspic-home-model.js`
- 新增 `client/newspic-gallery.jsx`
- 续写 `client/newspic-home.jsx`
- 续写 `client/state.js`
- 续写 `client/styles.css`
- 续写 `test/newspic-home.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../client/newspic-home-model.js` 导入对应函数。

```js
assert.equal(previewIndex(1, 6), 5)
assert.equal(previewIndex(0.5, 0), null)
```

- [ ] 2. 运行 `node --test test/newspic-home.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const previewIndex = (x, n) => n ? Math.max(0, Math.min(n - 1, Math.floor(x*n))) : null
```

- [ ] 4. 摘要卡按作品去重，首图叠页、标题、来源、状态、页数、最近修改时间；无首图提供草稿占位。
- [ ] 5. 接搜索、来源和状态筛选、排序、归档恢复、复制。仅可见卡请求缩略图，切换时回收 URL；键盘、触控也可翻阅。
- [ ] 6. 只有运行任务时轮询摘要，完成后停止；异步回包按作品 ID 分发。验证离开画布后能看到完成页数。
- [ ] 7. 运行 `node --test test/newspic-home.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- client/newspic-home-model.js client/newspic-gallery.jsx client/newspic-home.jsx client/state.js client/styles.css test/newspic-home.test.js
git diff --cached --check && git commit -m "feat(newspic): browse and resume works in a cover gallery"
```


## P3 · 素材、引用与直接生成

### Task 10 · 统一素材入口与用途覆盖

- 新增 `client/newspic-materials.js`
- 续写 `client/newspic-composer.jsx`
- 续写 `src/newspic-assets.js`
- 续写 `src/newspic-routes.js`
- 新增 `test/newspic-materials.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../client/newspic-materials.js` 导入对应函数。

```js
assert.deepEqual(roles({manual:['original'], suggested:['style']}), ['original'])
```

- [ ] 2. 运行 `node --test test/newspic-materials.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const roles = ref => ref.manual ?? ref.suggested ?? []
```

- [ ] 4. 接入粘贴、拖放和文件选择。文本、Markdown、文档复用 src/prep-brief-text.js 支持范围，逐件显示提取结果和失败原因。
- [ ] 5. 后台识别与编辑并行，回写核对引用 ID 与摘要。内容和原图可共用；纯风格及固定元素隔离。识图不可用时允许补说明或保留原图。
- [ ] 6. 测试删除后晚到的结果、手动选择优先、部分失败重试和空资料不触发生成。
- [ ] 7. 运行 `node --test test/newspic-materials.test.js test/prep.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- client/newspic-materials.js client/newspic-composer.jsx src/newspic-assets.js src/newspic-routes.js test/newspic-materials.test.js
git diff --cached --check && git commit -m "feat(newspic): classify material roles without overriding user intent"
```

### Task 11 · @ 引用和素材来源

- 续写 `client/newspic-materials.js`
- 新增 `client/material-mentions.jsx`
- 续写 `client/newspic-composer.jsx`
- 修改 `client/prep-page.jsx`
- 续写 `client/styles.css`
- 续写 `src/newspic-service.js`
- 续写 `test/newspic-materials.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../client/newspic-materials.js` 导入对应函数。

```js
assert.notEqual(refKey('asset','1'), refKey('template','1'))
```

- [ ] 2. 运行 `node --test test/newspic-materials.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const refKey = (kind, id) => JSON.stringify([kind, id])
```

- [ ] 4. 统一候选接口，按名称和来源检索本次附件、备稿、稿面、图库。模板候选由 P5 注册。保留来源 ID、版本、显示名和快照。
- [ ] 5. 编辑器保存文本段与引用段，中文组合输入结束再匹配 @；实现上下键、回车、Esc、粘贴和整段退格。
- [ ] 6. 备稿可主动送入贴图。测试重名、改名、来源删除、替换引用和切换作品；移除素材先列出受影响页面。
- [ ] 7. 运行 `node --test test/newspic-materials.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- client/newspic-materials.js client/material-mentions.jsx client/newspic-composer.jsx client/prep-page.jsx client/styles.css src/newspic-service.js test/newspic-materials.test.js
git diff --cached --check && git commit -m "feat(newspic): resolve typed mentions across content sources"
```

### Task 12 · 分离内容事实、视觉参考与真实图片

- 新增 `src/newspic-input.js`
- 续写 `src/derive.js`
- 修改 `src/derive-shared.js`
- 新增 `test/newspic-input.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-input.js` 导入对应函数。

```js
assert.deepEqual(factIds([{id:'a',roles:['style']},{id:'b',roles:['content','original']}]), ['b'])
```

- [ ] 2. 运行 `node --test test/newspic-input.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const factIds = refs => refs.filter(r => r.roles.includes('content')).map(r => r.id)
```

- [ ] 4. 生成请求拆为用户要求、来源文字与事实、风格参考、原图绑定和固定元素。替换仅允许母稿 blocks 提供事实的旧约束，旧文章路径维持默认语义。
- [ ] 5. 资料作为数据传入；限制引用数量和提示词体积并提示超限。纯想法可生成观点与示例，禁止虚构实测数据、价格和评价。
- [ ] 6. 假模型检查请求不含密钥和无关附件；纯风格图不得成为事实，未识别的关键资料不能默默忽略。
- [ ] 7. 运行 `node --test test/newspic-input.test.js test/derive-shared.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-input.js src/derive.js src/derive-shared.js test/newspic-input.test.js
git diff --cached --check && git commit -m "feat(newspic): separate factual material from visual references"
```

### Task 13 · 可信原图槽位和离线导出

- 续写 `src/newspic-input.js`
- 修改 `client/xhs-card-html.js`
- 修改 `client/xhs-card-render.js`
- 续写 `client/derive.jsx`
- 修改 `src/xhs-cli-export.js`
- 续写 `test/newspic-input.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-input.js` 导入对应函数。

```js
assert.deepEqual(pageAssets(['b','a'], new Set(['a','b'])), ['b','a'])
assert.throws(() => pageAssets(['c'], new Set()), /缺少/)
```

- [ ] 2. 运行 `node --test test/newspic-input.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export function pageAssets(ids, allowed) {
  if (ids.some(id => !allowed.has(id))) throw new Error('缺少已绑定素材')
  return [...new Set(ids)]
}
```

- [ ] 4. 按 pageId 解析白名单绑定，模型只返回占位 ID。使用受控加载器填入原始图片，默认完整展示，保存裁切和占比。
- [ ] 5. 画布、全屏、ZIP、离线导出和推送复用相同渲染路径。改造 client/xhs-card-render.js 的 hydrateArtboardImages，受控原图或固定元素加载失败时抛出带 pageId/assetId 的阻塞错误，不再静默替换为 .cd-slot 占位框；改造 src/xhs-cli-export.js，在 file:// 无头渲染前把 newspic/assets/<sha256> 内联为 DataURL 或解析为临时目录相对路径。缺图显示替换入口并阻止缺图导出，禁止模型伪造原图。
- [ ] 6. 用带细字的测试截图对比预览与导出，检查原始字节摘要及裁切参数一致。
- [ ] 7. 运行 `node --test test/newspic-input.test.js test/xhs-card-html.test.js test/xhs-card-render.test.js test/xhs-cli-export.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-input.js client/xhs-card-html.js client/xhs-card-render.js client/derive.jsx src/xhs-cli-export.js test/newspic-input.test.js
git diff --cached --check && git commit -m "feat(newspic): render bound originals consistently across outputs"
```

### Task 14 · 一句话策划并持久化大纲

- 新增 `src/newspic-plan.js`
- 续写 `src/derive.js`
- 续写 `src/newspic-routes.js`
- 续写 `client/state.js`
- 续写 `client/newspic-composer.jsx`
- 新增 `test/newspic-plan.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-plan.js` 导入对应函数。

```js
assert.equal(afterPlan('direct'), 'render')
assert.equal(afterPlan('review'), 'awaiting-review')
```

- [ ] 2. 运行 `node --test test/newspic-plan.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export function afterPlan(mode) {
  if (!['direct','review'].includes(mode)) throw new Error('未知生成方式')
  return mode === 'direct' ? 'render' : 'awaiting-review'
}
```

- [ ] 4. 从 generateDerivative 提取一次策划和按已保存结果渲染两个入口。大纲保存标题、受众、目标、语气、发布文案、话题、稳定页 ID、类型、完整文字、强调、素材、设计意图。
- [ ] 5. 先校验再原子保存策划结果及下一状态。接入直接生成，双击复用请求 ID。无文章从一句话到画布，断言模型策划一次且文章数不变。
- [ ] 6. 用假模型检查缺页、重复 ID、未知引用、超限和无效输出均可纠正，不直接进入精绘。
- [ ] 7. 运行 `node --test test/newspic-plan.test.js test/derive.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-plan.js src/derive.js src/newspic-routes.js client/state.js client/newspic-composer.jsx test/newspic-plan.test.js
git diff --cached --check && git commit -m "feat(newspic): persist planning output before card generation"
```

### Task 15 · 后台渐进设计、取消和补绘

- 新增 `src/newspic-jobs.js`
- 修改 `src/job-lease.js`
- 修改 `chrome/shims/job-lease.js`
- 续写 `chrome/engine.js`
- 续写 `src/derive.js`
- 续写 `src/newspic-routes.js`
- 续写 `client/state.js`
- 续写 `client/newspic-gallery.jsx`
- 续写 `antigravity/collab.mjs`
- 续写 `antigravity/mcp-server.mjs`
- 新增 `test/newspic-jobs.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-jobs.js` 导入对应函数。

```js
assert.equal(canApply({id:'n',hash:'b'}, {id:'n',hash:'a'}), false)
```

- [ ] 2. 运行 `node --test test/newspic-jobs.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const canApply = (job, result) => !!job && !job.cancelled && job.id === result.id && job.hash === result.hash
```

- [ ] 4. 按作品取得租约（同步更新 chrome/shims/job-lease.js 保持 API 与文案同构），沿用当前并发与版式质检。按 workId/runId/pageId 路由后再比较任务 ID 与页输入摘要。扩展 antigravity/mcp-server.mjs（studio_get_prompt、studio_apply_result、studio_agy_run 及 onJobEnd 清理）支持 workId，协作模式逐步写回同一任务。
- [ ] 5. 持久化已完成页和失败原因，重新进入先读取任务；在 chrome/engine.js 的 markInterruptedJobs 补齐独立作品孤立 running 任务的中断态标记。有活跃租约只观察，过期后由用户恢复未完成页。禁止发布不完整作品。
- [ ] 6. 测试乱序、兄弟页并发、取消、旧结果晚到、断线重开及仅重试失败页，核对模型调用次数。
- [ ] 7. 运行 `node --test test/newspic-jobs.test.js test/derive-routes.test.js test/antigravity.test.js test/chrome-providers-engine.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-jobs.js src/job-lease.js chrome/shims/job-lease.js chrome/engine.js src/derive.js src/newspic-routes.js client/state.js client/newspic-gallery.jsx antigravity/collab.mjs antigravity/mcp-server.mjs test/newspic-jobs.test.js
git diff --cached --check && git commit -m "feat(newspic): resume partial renders and reject stale page writes"
```


## P4 · 大纲编辑与增量设计

### Task 16 · 先看大纲与版本快照

- 新增 `client/newspic-outline-model.js`
- 新增 `client/newspic-outline.jsx`
- 续写 `client/newspic-composer.jsx`
- 续写 `client/newspic-home.jsx`
- 续写 `src/newspic-plan.js`
- 续写 `client/styles.css`
- 新增 `test/newspic-outline.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../client/newspic-outline-model.js` 导入对应函数。

```js
assert.equal(canRender('awaiting-review', false), false)
```

- [ ] 2. 运行 `node --test test/newspic-outline.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const canRender = (state, confirmed) => state === 'render' || (state === 'awaiting-review' && confirmed === true)
```

- [ ] 4. 启用先看大纲，页面卡片默认展开完整文字，折叠设计意图。支持改字、页级素材绑定、增删、复制新 ID、拖拽及键盘移动。
- [ ] 5. 确认前检查素材、封面、文案和页数。服务端按已确认大纲修订启动，重复确认复用任务。重启后仍暂停，不重复策划。
- [ ] 6. 每版本冻结大纲。直接生成可回看，旧版无大纲需先确认重建候选，不能改写原有卡片。
- [ ] 7. 运行 `node --test test/newspic-outline.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- client/newspic-outline-model.js client/newspic-outline.jsx client/newspic-composer.jsx client/newspic-home.jsx src/newspic-plan.js client/styles.css test/newspic-outline.test.js
git diff --cached --check && git commit -m "feat(newspic): edit and approve page copy before rendering"
```

### Task 17 · 对话修改、锁页和撤销

- 续写 `src/newspic-plan.js`
- 续写 `client/newspic-outline-model.js`
- 续写 `client/newspic-outline.jsx`
- 续写 `src/newspic-routes.js`
- 续写 `test/newspic-plan.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-plan.js` 导入对应函数。

```js
assert.throws(() => assertLocks([{id:'a',locked:true}], []), /锁定/)
```

- [ ] 2. 运行 `node --test test/newspic-plan.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export function assertLocks(before, after) {
  before.forEach((page,i) => {
    if (page.locked && JSON.stringify(page) !== JSON.stringify(after[i])) throw new Error('锁定页发生变更')
  })
}
```

- [ ] 4. 服务端先规范化字段顺序，再校验整组候选。既按页 ID 校验锁定页文案与素材不变，也保护锁定页的绝对页位不变（前置增删页导致锁定页位移时一并整批拒绝并指出冲突的锁定页，提示用户解锁后再改）。
- [ ] 5. 单页重写限定修改范围，整套对话预览差异和受影响页，确认才写入；保存上一次大纲供原子撤销。
- [ ] 6. 测试锁定页被移动、文案或素材被替换、对话期间发生手改、撤销后版本恢复。
- [ ] 7. 运行 `node --test test/newspic-plan.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-plan.js client/newspic-outline-model.js client/newspic-outline.jsx src/newspic-routes.js test/newspic-plan.test.js
git diff --cached --check && git commit -m "feat(newspic): protect locked pages during outline revisions"
```

### Task 18 · 按依赖确定重绘范围

- 新增 `src/newspic-diff.js`
- 续写 `client/derive.jsx`
- 续写 `client/newspic-outline.jsx`
- 续写 `src/newspic-jobs.js`
- 新增 `test/newspic-diff.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-diff.js` 导入对应函数。

```js
assert.deepEqual(changedPages({a:'1',b:'2'}, {a:'1',b:'3'}), ['b'])
```

- [ ] 2. 运行 `node --test test/newspic-diff.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const changedPages = (old, next) => Object.keys(next).filter(id => old[id] !== next[id])
```

- [ ] 4. 稳定序列化上图文字、设计意图、原图摘要与裁切、模板品牌快照、实际页码和跨页依赖。发布文案单独计算。删除页从输出移除。
- [ ] 5. 映射手改文本回填；无法映射的自由布局标手改，覆盖前提供保留或另存，锁页保持原样。换整套风格先说明影响。
- [ ] 6. 先展示影响清单，再按页替换成功结果。验证只改第三页只请求一次，排序时只重绘依赖序号的页，失败保留原画。
- [ ] 7. 运行 `node --test test/newspic-diff.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-diff.js client/derive.jsx client/newspic-outline.jsx src/newspic-jobs.js test/newspic-diff.test.js
git diff --cached --check && git commit -m "feat(newspic): redraw only affected pages and retain manual edits"
```


## P5 · 个人模板和品牌资产

个人模板依赖位于相邻的 xhs-personal-templates 工作区（分支 feat/xhs-personal-templates-milestone-a，最新核对 HEAD 为 9de46e1，工作树干净且已合入 origin/main）。当前仓库独立，不能假设该分支在本地可见。先用假适配器开发选择器，等个人模板合入主线后再接真实接口，不复制另一个工作区的未合入文件。接入时直接复用 src/xhs-personal-templates.js 的 listPersonalTemplates、getPersonalTemplate、resolveTemplateForGeneration，以及 src/xhs-template-compile.js 的 compilePersonalTemplateSnapshot 与 templateSnapshot 契约。运行 node --test test/xhs-personal-templates.test.js test/xhs-template-compile.test.js test/xhs-template-routes.test.js。未完成真实接入时不得把 P5 记为通过。

### Task 19 · 模板陈列、显式选择与版本冻结

- 新增 `client/newspic-template-model.js`
- 新增 `client/newspic-templates.jsx`
- 续写 `client/newspic-composer.jsx`
- 续写 `client/material-mentions.jsx`
- 续写 `src/newspic-plan.js`
- 续写 `client/styles.css`
- 新增 `test/newspic-template.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../client/newspic-template-model.js` 导入对应函数。

```js
assert.equal(templateMode({templateId:'xpt_1', kit:'ink'}), 'personal')
```

- [ ] 2. 运行 `node --test test/newspic-template.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const templateMode = choice => choice.templateId ? 'personal' : choice.kit ? 'kit' : 'auto'
```

- [ ] 4. 使用真实预览、键盘翻页及全部模板入口。切换时清空互斥选项。风格参考和自由设计通过独立指令传入，@模板只绑定视觉要求。
- [ ] 5. 显式选择优先于提示词推断；传 templateId、templateRevision，服务端冻结 templateSnapshot。模板删除或修订冲突提示重新选择，不静默换风格。
- [ ] 6. 验证单页重做、补绘、协作写回和离线导出读取生成时快照，不请求已删除模板。
- [ ] 7. 运行 `node --test test/newspic-template.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- client/newspic-template-model.js client/newspic-templates.jsx client/newspic-composer.jsx client/material-mentions.jsx src/newspic-plan.js client/styles.css test/newspic-template.test.js
git diff --cached --check && git commit -m "feat(newspic): connect the shared template library and freeze selections"
```

### Task 20 · 多品牌档案与旧配置兼容

- 新增 `src/newspic-brand.js`
- 修改 `src/settings.js`
- 续写 `src/newspic-routes.js`
- 新增 `client/newspic-brand.jsx`
- 续写 `client/newspic-composer.jsx`
- 续写 `client/styles.css`
- 新增 `test/newspic-brand.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-brand.js` 导入对应函数。

```js
assert.equal(brandSnapshot(null), null)
const brand = {name:'A', assets:['a']}
const snap = brandSnapshot(brand)
brand.assets.pop()
assert.deepEqual(snap.assets,['a'])
```

- [ ] 2. 运行 `node --test test/newspic-brand.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const brandSnapshot = profile => profile == null ? null : structuredClone(profile)
```

- [ ] 4. 仅将白名单字段传给快照函数。读取原作者和标语作新建默认值，不覆盖 settings.brand。按工作区存储多档案、修订号和资源引用；品牌图片（头像、Logo、二维码）统一存入 newspic/assets/<sha256>，直接复用 Task 03 的安全校验与 Chrome media-proxy 通道。
- [ ] 5. 可创建、修改、切换、本次不用和删除。未配置时隐藏选择器，更多设置保留创建入口。品牌不改变公众号账号。
- [ ] 6. 为头像、Logo、主辅色、署名、引导、二维码和适用页面保存规则。编辑品牌后主动选择应用新版，验证旧版与备份仍可恢复。
- [ ] 7. 运行 `node --test test/newspic-brand.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-brand.js src/settings.js src/newspic-routes.js client/newspic-brand.jsx client/newspic-composer.jsx client/styles.css test/newspic-brand.test.js
git diff --cached --check && git commit -m "feat(brand): add reusable profiles with versioned assets"
```

### Task 21 · 固定元素占位与输出验证

- 续写 `src/newspic-brand.js`
- 续写 `client/xhs-card-html.js`
- 续写 `client/xhs-card-render.js`
- 修改 `client/xhs-quality.js`
- 续写 `src/newspic-diff.js`
- 续写 `test/newspic-brand.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-brand.js` 导入对应函数。

```js
assert.equal(applies('last', 'b', ['a','b']), true)
assert.equal(applies(['a'], 'b', ['a','b']), false)
```

- [ ] 2. 运行 `node --test test/newspic-brand.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export function applies(scope, id, ids) {
  if (!ids.includes(id)) return false
  if (Array.isArray(scope)) return scope.includes(id)
  return scope === 'all' || (scope === 'first' && ids[0] === id) || (scope === 'last' && ids.at(-1) === id)
}
```

- [ ] 4. 固定区域进入策划和版式约束。按页 ID 和封面、尾页、全页规则渲染原件。主题色遵从跟随模板或优先品牌色。
- [ ] 5. 保持零运行时依赖：自动校验避让、越界、最小导出像素边长、1:1 等比无裁切、静区留白与高对比度。用已知内容的测试码，在最终导出和压缩后通过实机扫码（或可用环境的 BarcodeDetector）验收比对，无法识别则修正尺寸再测。
- [ ] 6. 仅尾页换码时只失效尾页，确认历史发布快照仍保留旧码。
- [ ] 7. 运行 `node --test test/newspic-brand.test.js test/xhs-quality.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-brand.js client/xhs-card-html.js client/xhs-card-render.js client/xhs-quality.js src/newspic-diff.js test/newspic-brand.test.js
git diff --cached --check && git commit -m "feat(newspic): reserve and validate fixed brand elements"
```


## P6 · 发布、排期、复盘与交付

### Task 22 · 按作品、版本和账号保留推送历史

- 新增 `src/newspic-delivery.js`
- 续写 `src/host.js`
- 续写 `src/derive.js`
- 修改 `src/wechat.js`
- 修改 `client/xhs-editor-model.js`
- 续写 `client/derive.jsx`
- 续写 `client/state.js`
- 新增 `test/newspic-delivery.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-delivery.js` 导入对应函数。

```js
assert.notEqual(targetKey('w','r','a'), targetKey('w','r','b'))
assert.throws(() => targetKey('w','r',''))
```

- [ ] 2. 运行 `node --test test/newspic-delivery.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export function targetKey(workId, runId, appId) {
  if (![workId,runId,appId].every(v => typeof v === 'string' && v.trim())) throw new Error('推送目标不完整')
  return JSON.stringify([workId, runId, appId.trim()])
}
```

- [ ] 4. 由服务端当前凭证确认账号。保留旧 wechatNewspic 兼容投影，无法确认旧账号时禁止原地更新。推送前展示账号、版本、张数、新建或更新。
- [ ] 5. 复用 planNewspicIncrementalPush 和 startWechatNewspicJob。以提交时快照记录 mediaId、页摘要、正文、时间和结果，不把返回时的新编辑标记为已推送。
- [ ] 6. A→B→A 仍命中 A 的媒体。纯文案改动不重传，改单页只上传一张。失败保留上次回执，超时结果不明时先核对，避免自动重复新建。
- [ ] 7. 运行 `node --test test/newspic-delivery.test.js test/draft-push.test.js test/wechat.test.js test/xhs-editor.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-delivery.js src/host.js src/derive.js src/wechat.js client/xhs-editor-model.js client/derive.jsx client/state.js test/newspic-delivery.test.js
git diff --cached --check && git commit -m "feat(newspic): retain account-specific draft receipts and snapshots"
```

### Task 23 · 排期与发布分开保存

- 续写 `src/newspic-delivery.js`
- 续写 `src/newspic-routes.js`
- 续写 `src/host.js`
- 修改 `client/schedule-week-model.js`
- 修改 `client/schedule.jsx`
- 修改 `client/schedule-week.jsx`
- 修改 `client/schedule-dock.jsx`
- 续写 `client/derive.jsx`
- 续写 `test/newspic-delivery.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-delivery.js` 导入对应函数。

```js
assert.equal(publishState({scheduledFor:'2026-01-01',mediaId:'m'}), 'draft')
assert.equal(publishState({publishedAt:'2026-02-01'}), 'published')
```

- [ ] 2. 运行 `node --test test/newspic-delivery.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const publishState = row => row.publishedAt ? 'published' : row.mediaId ? 'draft' : 'unsubmitted'
```

- [ ] 4. 把排期作为独立字段展示，另算已推快照与当前内容差异。复用 scheduleTime 校验时间，绑定 workId、runId、账号；服务端通过统一排期视图或在状态快照中附带轻量 newspicSchedules 汇总长文与贴图，日历条目键带类型前缀（如 work:<workId>:<runId>:<appId>）并区分图标。
- [ ] 5. 画布及日历支持设定、改期、取消、标记已发布。归档和已发布校验与长文一致。切换版本不改排期，过期不发稿，未来时间不能标为已发布。
- [ ] 6. 已发布后保留不可变快照和真实时间，后续再推走新草稿。测试跨日、相同 ID 不同类型和多账号排期。
- [ ] 7. 运行 `node --test test/newspic-delivery.test.js test/schedule.test.js test/schedule-week-model.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-delivery.js src/newspic-routes.js src/host.js client/schedule-week-model.js client/schedule.jsx client/schedule-week.jsx client/schedule-dock.jsx client/derive.jsx test/newspic-delivery.test.js
git diff --cached --check && git commit -m "feat(schedule): track photo plans independently from publication"
```

### Task 24 · 基础复盘关联与同名冲突

- 新增 `src/newspic-insights.js`
- 修改 `src/insights.js`
- 续写 `src/host.js`
- 修改 `client/insights.jsx`
- 修改 `client/insights-context-model.js`
- 新增 `test/newspic-insights.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-insights.js` 导入对应函数。

```js
assert.equal(uniqueTarget(['article:a','work:w']), null)
assert.equal(uniqueTarget(['work:w']), 'work:w')
```

- [ ] 2. 运行 `node --test test/newspic-insights.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const uniqueTarget = candidates => candidates.length === 1 ? candidates[0] : null
```

- [ ] 4. 先改造 parseTendency 的日期加标题聚合：保留有来源 ID 的不同记录；微信「数据趋势」导出不含 appId/文章 ID，当同一 (publishedAt, title) 重复出现相同渠道（如多行「全部」）时拆分为独立行并生成稳定的出现序号/特征键，确保重导同一文件时手工绑定不漂移，不凭标题拆分渠道或重复计算阅读。
- [ ] 5. 扩展 enrichRows 和 buildInsights。手工选择和显式解除优先，保留旧 articleId；按可用账号、发布日期、标题匹配到发布快照。已关联为贴图的记录参与阅读总览与趋势，但从长文专属的 compareDimension（hook/banner/skin）和 buildRules 中过滤，避免污染长文「未记录」分桶与写作规则提炼。
- [ ] 6. 验证同日同名、渠道重复、重导、手工纠正、缺失数据和删除来源。只显示实际可得指标，不触发专项 AI 分析。
- [ ] 7. 运行 `node --test test/newspic-insights.test.js test/insights.test.js test/insights-context-model.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-insights.js src/insights.js src/host.js client/insights.jsx client/insights-context-model.js test/newspic-insights.test.js
git diff --cached --check && git commit -m "feat(insights): link photo publications without ambiguous title matches"
```

### Task 25 · 跨阶段恢复与宿主交付

- 续写 `src/newspic-service.js`
- 续写 `test/newspic-routes.test.js`
- 修改 `README.md`
- 新增 `test/newspic-acceptance.test.js`

- [ ] 1. 在测试文件加入下面的断言，用本任务标题命名用例。先从 `../src/newspic-service.js` 导入对应函数。

```js
assert.equal(canDeliver({pages:[]}), false)
assert.equal(canDeliver({pages:[{state:'ready'},{state:'failed'}]}), false)
```

- [ ] 2. 运行 `node --test test/newspic-acceptance.test.js`，确认新增用例因目标函数缺失或行为不符而失败。
- [ ] 3. 实现首个可测行为。

```js
export const canDeliver = ({pages}) => pages.length > 0 && pages.every(p => p.state === 'ready')
```

- [ ] 4. 在服务端依据已保存的页面状态而非客户端声明判断完整性；一并校验版本存在、素材可读、内容修订与推送页数。
- [ ] 5. 使用同一临时工作区串起无文章创建、@引用、暂停重启、审批、单页失败补绘、推送、排期、发布、导入与恢复。检查完整调用次数和最终记录。
- [ ] 6. README 增补新入口、旧图卡迁移、删除语义、草稿与实际发布区别。运行下方交付矩阵后记录结果。
- [ ] 7. 运行 `node --test test/newspic-acceptance.test.js test/newspic-jobs.test.js test/newspic-delivery.test.js`，预期新增断言和相关回归均通过。
- [ ] 8. 核对差异后提交。

```bash
git add -- src/newspic-service.js test/newspic-routes.test.js README.md test/newspic-acceptance.test.js
git diff --cached --check && git commit -m "test(newspic): cover the standalone workflow and recovery path"
```

## 验收与回退

```bash
node --test test/newspic-*.test.js
node --test test/derive*.test.js test/xhs-editor.test.js test/draft-push.test.js test/wechat.test.js
node --test test/backup-cross-host.test.js test/chrome-backup.test.js test/cloud-sync.test.js
npm run build && npm run build:antigravity && npm run build:chrome && npm run build:obsidian
npm run check:package && npm run smoke:package
npm test
git diff --check
git status --short
```

预期新用例和回归均通过，四端构建与发包检查成功，无未解释的产物变化。下列为交付清单，不代表已经执行。每个阶段提交只带本阶段变更。最终核对受版本控制的 dist/client.js、antigravity/studio-app.html，按仓库约定提交产物，不强制添加被忽略的打包目录。

| 检查点 | 操作 | 通过标准 |
|---|---|---|
| DSH | 使用临时 DSH_HOME 启动 npm run dev，用假模型分别验证两条路径 | 首页无文章可进入，直接生成只策划一次，先看大纲确认前零页精绘 |
| Chrome | 加载 dist-chrome，空工作区直达贴图、上传原图与二维码、切换页签、关页重开并导出备份 | 首启不塞示例稿阻塞，media-proxy 正常预览与导出原图，VFS 保留输入与缓存同步失效，中断任务可恢复，备份可还原且不含 .newspic-cache |
| Antigravity | 分别验证 open_studio({ module: 'newspic' })、直连与无文章 workId 协作，延迟回写旧任务 | MCP 入口与协作闭环畅通，正确版本才接受结果，模板快照与原图不丢失 |
| Obsidian | 检查 obsidian/main.js 的独立构建及现有预览、草稿流程 | 既有插件无回归。独立插件不视为已自带完整 React 工作台 |
| 视觉 | 四种皮肤，窄窗、桌面、暗色、中文输入、键盘、减少动效 | 输入不折叠丢焦点，滚动不跳，长标题和菜单不越界 |
| 成本 | 记录假模型、图片渲染器和微信上传计数 | 只改发布文案三者均为零，单页无依赖改动各一，草稿更新请求另计 |
| 迁移与回退 | 备份旧工作区，在副本中模拟断电、重复迁移、删文和恢复 | 不重复建作品，原图和回执完好，作品不依赖原文文件 |

**故障处理**　迁移前保留完整备份。写入或校验失败时不发布映射，保留来源，允许重试。已发生新编辑后需要回退时先冻结写入并另存包含新增作品、品牌和媒体的工作区副本，验证恢复后再切换版本。旧版本不会自动理解独立作品，不能直接覆盖新目录。云端有冲突时先用隔离副本恢复，避免把回退误同步为批量删除。

**合回主仓库**　核对源分支、目标分支及共同祖先，再在有权限的环境合入。重点复查个人模板分支共同修改的 src/derive.js、client/derive.jsx 和生成产物。冲突解决后从源码重新构建，不手工拼接压缩文件。记录最终提交、测试总数、环境阻塞及未验证项。
