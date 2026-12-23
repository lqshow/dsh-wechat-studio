# 文章转视频制片台（Article-to-Video Studio）设计方案（v2.1）

- **日期**：2026-12-22
- **适用仓库**：`dsh-wechat-studio`（公众号成稿台）
- **状态**：已批准启动 Phase 0 技术验证（Approved for Phase 0）

---

## 1. 背景与核心定位（Why）

写完一篇高质量公众号长文后，创作者最核心的增量诉求是**扩大传播面**——视频号、小红书、抖音、B 站等短视频信息流的传播杠杆远高于纯图文。现有成稿台已经在一稿多吃链路里打通了公众号排版、独立「贴图（小红书/小绿书）」画布、即刻/X 串推与通用 Markdown，**视频是最后一块也是传播放大效应最强的一块拼图**。

**产品北极星定位**：
> **让已经写好一篇文章的作者，用尽可能少的额外创作成本，获得一条（或多条不同切角的）保留自己观点、证据、实测素材和个人表达的可传播视频。**

本功能面向**成稿台全体创作者**，而非单一固定人设或单一审美流派：渲染引擎、配音引擎、剪映导出都是实现上述目标的手段，核心竞争力在于**把一篇好文章科学地编排成一条好视频**。

---

## 2. 竞品拆解与差异化创新

### 2.1 对标 `joeseesun/sip` 的取舍

深入审计 `joeseesun/sip`（Rust + WebKit + macOS CoreGraphics）视频管线源码后的结论：

| 维度 | `joeseesun/sip` 的做法 | 我们的判断与创新超越 |
| :--- | :--- | :--- |
| **音频与时间轴** | 先并发跑 TTS，拿到真实音长与字级起音 `spoken_at`/`wordCues`，驱动 `window.__sipVideoSeek(t)` | **直接吸收**：坚持「音频先行时钟」，绝不按字数估算时长。 |
| **换风格机制** | 解耦 `screenFacts`（画面事实）与 `visualBeat`（拍法），支持保留配音一键重绘 | **升级吸收**：升级为可追溯的 `VideoFact` 结构化事实对象 + 镜头级 `locks` 局部锁定与冲突保护。 |
| **风格模板本质** | 除 3 个原生预设外，其余 30+ 风格仅是 150 字文学 Prompt，让模型临场用 Canvas 手搓，抽卡方差大 | **核心超越**：拆成「**叙事结构模板**（怎么讲）」+「**真视觉样式包**（色板/字体/动效/字幕/BGM/SFX）」+「**创意拍法提示**」三层正交组合。 |
| **可编辑性与安全边界** | 整片焊死在一份 ~12,000-token 单文件 HTML；改一个数字需整片重写，且动态执行任意 JS 难以满足 Chrome 扩展 CSP/商店政策 | **核心超越**：采用「**确定性参数化积木 + 零 `eval` 声明式动效 DSL 关键镜**」混合引擎，满足 MV3 严格 CSP 约束，配合两级缓存与故障隔离降级。 |
| **素材与人设** | 阅读器视角，把陌生人文章改成泛科普，需联网找图或重新生图 | **核心超越**：创作者成稿台视角，**优先复用原文段落事实、实测图、暗房标注图、动效 SVG 卡、独立贴图资产、个人文风与商单规则**，且支持**一篇文章派生多切角视频**。 |
| **跨端能力** | 重度绑定 macOS 原生 Objective-C / Rust / WebKit | **核心超越**：纯前端统一舞台，桌面/CLI 走本机 Chrome+FFmpeg，Chrome 扩展经 Phase 0 验证后分期落地 `WebCodecs` 纯浏览器出片。 |

### 2.2 吸收实战经验（`ai-video-clip` / `/lin-video-studio`）

将已验证的短视频制作实践直接产品化为成稿台内建能力：
- **专属克隆音色 + 单句缓存**：支持 MiniMax 等音色克隆 `voice_id`、单句 `ttsText` 专名纠音、按句 SHA-256 缓存。
- **局部时间单镜快重绘**：局部缓存 + 全局重合成，改单镜无需重跑全片画面与未改动句子的 TTS。
- **双出口交付**：既直出可发布 MP4，又导出**多轨剪映草稿 + 通用标准分轨素材包**（无字幕净版画面 + 纯人声 + BGM/SFX + SRT）。
- **独立海报封面原则**：不敷衍截取视频帧，复用成稿台封面生图与暗房精修独立生成 3:4 / 9:16 大字高辨识度封面。
- **广播级 QA 门禁**：EBU R128 响度母带（`-14 LUFS`）、3 状态抽帧拼图（入场/中段/退场）与 `270px` 手机缩略图可读性自检。

---

## 3. 目标、非目标与反目标

### 目标（Goals）
1. **文章理解与导演编排**：把长文科学提炼为可追溯事实、多切角策略、叙事结构模板与符合个人文风的高完播口播稿，支持「快速模式一键出初稿」与「专业模式先确认口播再付费配音」及目标时长校准闭环。
2. **一稿多切角 × 独立作品体系**：对齐现已独立的「贴图（`newspic`）」架构，同一篇文章可派生多个共享事实与素材的不同切角视频，同时也支持无母稿独立创作与独立贴图一键转视频。
3. **逐镜可控与锁定保护**：可视化预览、点选改词、换图、切模板、单镜重做，并通过镜头级 `locks` 与显式冲突提示保护作者精修结果。
4. **双轨音频与真实时钟**：支持多引擎商用 AI 配音（含克隆音色 + 配音前成本预估）、**独立 `AudioClip` 真人录音模型**（按句录与整镜连续录后切句校准）、桌面/CLI 端本机免费语音兜底。
5. **双出口与全端演进（方案 A）**：直出 MP4 + 独立封面 + 多平台文案，同时导出剪映 5.x 草稿与通用分轨素材包；经 Phase 0 验证后，分阶段打通桌面/CLI 与 Chrome 扩展纯前端出片。

### 非目标（Non-Goals）
- 不做通用多轨非线性视频剪辑软件（如 PR/剪映的逐帧关键帧时间线编辑器）。
- 不接入文本直出长视频生成模型（Sora/Veo 全片生成）。
- **Phase 1–2 不做单镜内嵌本地 `.mp4` 视频片段（如软件录屏/真人实拍画中画）**：成稿台聚焦把图文、暗房标注、动效图表和口播做成高完成度底片；需要叠真人实拍或软件录屏混剪的作者，统一通过出口 B（剪映草稿 / 分轨素材包）完成（Phase 4 再按需评估轻度嵌入）。
- 不搭建云端视频渲染集群，坚持成稿台「本地优先、零遥测」原则。
- Obsidian 插件首期不内嵌重型视频工作台（通过共享工作区或 CLI 联动）。

### 反目标（Anti-Goals：技术跑通也算失败的红线）
- 把作者的个体实测经验（如「我实测 10 次成功 7 次」）篡改泛化为无限定普遍断言（如「工具成功率 70%」），或虚构原文没有的数据。
- 任何自动操作（换风格、源稿同步、QA 自动修复、时长校准）隐式解除用户已设置的 `locks` 或静默覆盖精修内容。
- 修改前镜时长或调整镜头顺序后，因错误复用旧全局音轨/字幕轨导致后续镜头音画错位。
- 恢复工作区备份时误删用户已经导出的成品 MP4 或剪映草稿，或因缓存/成品误入备份触发 64 MB 单文件上限导致整库备份失败。
- 商单禁忌词或未授权删减的商单必带信息在未经拦截/人工确认的情况下直接导出。
- 在 Chrome 扩展中引入 `eval` / `new Function` / 模型生成内联脚本，违反 MV3 CSP 策略。

---

## 4. 架构选型对比（Approaches）

| 路线 | 核心思路 | 权衡与取舍 | 结论 |
| :--- | :--- | :--- | :--- |
| **路线 1：确定性镜头积木 + 零 `eval` 声明式 DSL 混合制片引擎（原生纯 JS）** | 新建与「贴图」平行的独立 `VideoWork` 实体、导演编排引擎与纯前端统一舞台，常规镜走可编辑参数化积木，关键 Hero 镜走零 `eval` 声明式动效 DSL；桌面端用 Chrome+FFmpeg，Chrome 扩展经 Phase 0 验证后分期落地 WebCodecs | 零外部 Python/Rust 依赖，符合 Chrome MV3 CSP 与五端架构，兼容 Antigravity 免 Key 协同，兼顾可控性与创意上限；需先过 Phase 0 验证并按 7 阶段稳步交付 | **✅ 选定** |
| **路线 2：成稿台策划 + 桥接外部 `ai-video-clip` CLI** | 成稿台只产出 `script.json`，子进程调外部 Python 脚本渲染与导剪映 | 桌面端最快见效，但强依赖本机 Python 与外部仓库，违背零依赖原则，且 Chrome 扩展无法出片 | ❌ 放弃（仅吸收其规范与实践经验） |
| **路线 3：贴图画布直接加动效录屏** | 不建视频分镜模型，直接给现有小红书卡片配音加翻页动画 | 改动最小，但上限被锁死在「会动的图文 PPT」，缺乏口播导演编排、叙事结构与原理演示能力 | ❌ 放弃主路线（保留「独立/关联贴图一键转为视频初稿」入口） |

---

## 5. 文章理解与导演编排引擎（核心差异化能力）

视频能否传播，**70% 决定于「文章如何变成口播与分镜」，而非渲染特效**。整个创作自由度由五个正交维度组合而成：

```text
文章内容 × 选题切角（VideoBrief） × 叙事模板（NarrativeTemplate） × 视觉风格（VideoStylePack） × 配音音色
                                       ↓
                                独立视频作品（VideoWork）
```

例如 6 套叙事模板 × 5 套视觉风格 × 3 种音色即可产出 90 种高可控基础组合，无需依赖不稳定的纯 Prompt 抽卡。

### 5.1 导演编排 9 步流水线

```text
文章 / 独立贴图 / 无母稿输入
        │
        ▼  ① 内容理解与结构化事实提取（VideoFact[]，绑定段落 blockId 与原图 assetId）
        ▼  ② 选题切角与叙事模板选择（生成 1–4 个可选 VideoBrief + 匹配 NarrativeTemplate）
        ▼  ③ 时长预算分配与口播稿生成（按个人文风去书卷气、3 秒反常识钩子、严守限定语与字数预算）
        ▼  ④ 作者确认口播稿（专业模式停留确认 + 付费 TTS 字符数/缓存命中/费用预估；快速模式可直通）
        ▼  ⑤ 分镜规划与原文素材匹配（绑定 factIds、原文实测图/暗房标注与积木/DSL 类型）
        ▼  ⑥ 配音与真实时间轴 + 时长校准闭环（AI 缓存合成 / 真人录音切句校准 → 偏差检测与校准）
        ▼  ⑦ 局部时间渲染 + 全局合成（镜头局部缓存 + 全局字幕/人声/BGM/混音合成）
        ▼  ⑧ 质检门禁（内容合规、锁定事实核对、安全区/对比度硬检 + 3 状态/270px 抽检）
        ▼  ⑨ 双出口交付（MP4 + 独立封面 + 多平台文案 / 剪映 5.x 草稿 + 通用分轨素材包）
```

### 5.2 导演简报（`VideoBrief`）与叙事结构模板（`NarrativeTemplate`）

**导演简报 `VideoBrief`**：
```json
{
  "audience": "对 AI 编程工具感兴趣的普通创作者",
  "objective": "让观众看清工具真实能力边界并收藏复用",
  "angle": "实测 10 次后发现的反常识结论",
  "narrativeTemplateId": "experiment-review",
  "targetDurationSec": 60,
  "mustKeepFacts": ["fact_01", "fact_03"],
  "mustUseAssets": ["img_12", "img_19"],
  "forbiddenClaims": ["不要把个人 10 次实测泛化为全行业准确率"],
  "cta": "评论区留言领取完整配置，点赞收藏备用"
}
```

**叙事结构模板 `NarrativeTemplate`**（明确“整条视频怎么讲”的节奏骨架）：

| 模板 ID | 叙事类型 | 标准镜头结构 | 落地阶段 |
| :--- | :--- | :--- | :---: |
| `experiment-review` | 实测评测型 | 先给结果 → 说明环境 → 实测过程 → 数据对比 → 个人结论 | Phase 1A |
| `opinion-punch` | 观点表达型 | 反常识观点 → 常见误区 → 核心论据 → 作者判断 | Phase 1A |
| `tutorial-walkthrough` | 教程教学型 | 展示成果 → 准备条件 → 操作步骤 → 注意事项 → 总结 | Phase 1A |
| `personal-story` | 个人故事型 | 遇到问题 → 尝试 → 转折 → 结果 → 感悟 | Phase 2 |
| `product-showcase` | 产品展示型 | 用户痛点 → 产品演示 → 核心价值 → 使用建议 | Phase 2 |
| `listicle-roundup` | 清单盘点型 | 提出主题 → 逐项展示 → 对比总结 → 推荐选择 | Phase 2 |

结构定义示例：
```json
{
  "id": "experiment-review",
  "name": "实测评测型",
  "beats": [
    { "role": "hook", "durationRatio": 0.08, "suggestedTemplates": ["hook-hero"] },
    { "role": "context", "durationRatio": 0.12, "suggestedTemplates": ["media-focus"] },
    { "role": "evidence", "durationRatio": 0.45, "suggestedTemplates": ["media-focus", "metric-bars"] },
    { "role": "comparison", "durationRatio": 0.20, "suggestedTemplates": ["compare-split"] },
    { "role": "conclusion", "durationRatio": 0.15, "suggestedTemplates": ["quote-outro"] }
  ]
}
```

### 5.3 一文多切角、双模式与目标时长校准闭环

- **一篇文章，多条切角视频**：同一篇长文可一键生成 2–4 个互补切角建议（如 30s 成果展示 / 45s 痛点解决 / 60s 个人故事 / 90s 干货教程），每条派生出的 `VideoWork` 共享原文与事实索引，各自拥有独立口播、分镜与导出记录。
- **快速模式 vs 专业模式**：
  - **快速模式**：选定默认切角与叙事模板后直通生成可预览初稿。
  - **专业模式**：在「选切角 → 确认口播 → 确认分镜」设轻确认节点；触发任何付费 TTS 合成前明确展示**总字符数、命中缓存句数、新增待付费句数与预估费用**。
- **目标时长预算与校准闭环**（当 `targetDurationSec > 0` 时生效）：
  1. **预算分配**：按目标时长扣除过场/尾停预算后，结合 `NarrativeTemplate.beats[].durationRatio` 与语速（默认中文 `4.2–4.6 字/秒`）为各镜分配字数预算并生成口播；
  2. **实测偏差分级处理**（TTS / 真人录音完成后按真实总时长计算偏差）：

| 实测时长偏差 | 系统处理策略 |
| :--- | :--- |
| **`<= 5%`** | 直接接受，不触发额外操作 |
| **`5% – 15%`** | 优先在允许范围内微调**未锁定镜头**的 `pauseBeforeSec`、`tailPadSec` 与纯视觉过场时长（零额外 TTS 费用） |
| **`> 15%`** | 不自动静默重写；生成针对超长/偏短镜头的**局部精简或扩充建议**，展示预计二次 TTS 字符消耗，经作者确认后才重合成（单轮最多 1 次自动校准建议，禁止无限重试烧费） |
| **因 `locks` 无法满足目标** | 明确弹出冲突提示（如「已锁定音频总长 68s，超出 60s 目标」），由作者选择放宽目标时长或解除指定镜头锁定 |

---

## 6. 核心数据模型、音频时钟、锁定冲突与资产安全

### 6.1 目录隔离架构与备份/恢复安全（P0 数据保护）

对照 [src/backup-disk.js](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/src/backup-disk.js#L97)（桌面端恢复通过 `replaceTree` 按顶级目录整树替换工作区）与 [src/backup.js](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/src/backup.js#L32)（`isHostLocal()` 同时控制备份排除与 [src/cloud-sync.js](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/src/cloud-sync.js#L289) 同步排除），**绝不能将本地导出成品嵌套在 `video_works/` 内部**，否则恢复工作区备份时会整体替换 `video_works/` 而误删用户已导出的全部视频。

因此采用**顶级三目录彻底隔离**：

```text
workspace/
├── video_works/                  # ✅ 参与备份与云同步（轻量工程数据 + 持久化创作素材）
│   ├── index.json                # 独立视频作品索引（平行于 newspic/index.json）
│   └── vid_xxx/
│       ├── project.json          # 完整作品状态（Brief、Facts、AudioClips、Scenes、Locks）
│       └── assets/               # 真人录音原片、已固化付费音频、独立上传图、封面、自定义 BGM
├── .video-cache/                 # ❌ 宿主机本地临时缓存（不备份、不同步、恢复时原地保留）
│   └── vid_xxx/
│       ├── tts/                  # 未固化单句 TTS 缓存
│       ├── scenes/               # 镜头局部净版画面/字幕/人声缓存
│       └── global/               # 全局合成缓存
└── .video-exports/               # ❌ 宿主机默认成品目录（不备份、不同步、恢复时原地保留）
    └── vid_xxx/
        └── <timestamp>/          # MP4、净版 MP4、剪映草稿、通用分轨包、QA 拼图
```

同时桌面端与 CLI 支持配置**工作区外部导出目录**（如 `~/Movies/WeChatStudio`）。

**Phase 1A 同步落地的仓库安全改动**：
1. [src/backup.js](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/src/backup.js#L32)：扩展 `isHostLocal(rel)` 排除 `.video-cache/` 与 `.video-exports/`（自动覆盖 `.zip` 备份与 `src/cloud-sync.js`，避免触发 64 MB 单文件上限）；同时在 `SECRET_LABELS` / `secretPaths()` 中纳入新增 TTS API Key。
2. [src/backup-disk.js](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/src/backup-disk.js#L97)：确保 `keepInPlace(name)` 原地保留 `.video-cache` 与 `.video-exports`（与 Chrome VFS 恢复逻辑保持一致），并补充回归测试：**验证执行工作区备份与恢复后，已导出的 MP4 和剪映草稿 100% 完好存在**。

### 6.2 可追溯结构化事实模型：`VideoFact[]`

```json
{
  "id": "fact_01",
  "claim": "本次实测 10 次，其中 7 次成功",
  "scopeCondition": "作者个人环境、默认参数下 10 次样本",
  "sourceBlockId": "block_38",
  "sourceBlockHash": "sha256_block_38",
  "sourceQuote": "我实测了 10 次，其中 7 次成功。",
  "assetIds": ["img_12"],
  "locked": true
}
```

- 每个 `scene` 通过 `factIds` 引用事实并关联证据配图 `assetIds`。
- **段落级源稿同步**：母稿变更后仅比对被引用的 `sourceBlockId` 哈希，精确提示「原文第 38 段已更新，可能影响事实 `fact_01` 与镜头 `s03`」，由作者决定忽略、同步事实或重生成受影响镜头。

### 6.3 独立音频片段模型（`AudioClip`）与完整时长规则

```json
{
  "id": "clip_01",
  "sceneId": "s02_evidence",
  "source": "recording",          // "tts" | "recording" | "imported"
  "assetId": "rec_01",
  "durationSec": 12.0,
  "pinned": true,                 // true = 已确认资产，持久化存入 video_works/<id>/assets/
  "segments": [
    { "lineId": "l1", "start": 0.0, "end": 3.2, "stale": false },
    { "lineId": "l2", "start": 3.2, "end": 8.1, "stale": false },
    { "lineId": "l3", "start": 8.1, "end": 12.0, "stale": false }
  ]
}
```

4 条明确语义：
1. **整镜连续录音切句**：支持按句单录（1 clip = 1 segment）与整镜一次念完（1 clip = N segments）；整镜录音后先由本地静音能量检测（VAD）自动给初始切点，再提供可拖拽波形校准条人工微调。
2. **修改已绑录音的字幕**：保留原录音，仅将对应 segment 标为 `stale: true` 并提醒「字幕已修改，建议重录或确认沿用」。
3. **删除某句台词**：从 `segments` 移除映射，原录音资产保留在作品回收区支持撤销，直到用户主动清理。
4. **统一局部时长公式**：
   - 有口播镜：`localDurationSec = max(visualDurationSec ?? 0, sum(segmentDur + line.pauseBeforeSec)) + scene.tailPadSec`
   - 无口播纯视觉过场镜（`lines: []`）：必填显式 `visualDurationSec`（如 `sizzle` 默认 `3.6s`、`chapter-divider` 默认 `1.8s`），`localDurationSec = visualDurationSec`。

### 6.4 镜头级局部锁定（`locks`）与冲突解决原则

每镜维护 5 项独立锁：`locks: { script, audio, visual, assets, timing }`。

**统一冲突处理原则**：
> **任何自动操作（换风格、重生成口播、源稿同步、时长校准、QA 自动修复）都不得隐式解除用户锁定。发生依赖冲突时，必须保留原版本，并生成待用户确认的修改建议。**

典型冲突处理矩阵：

| 冲突场景 | 系统行为（绝不静默破坏） | 提供给用户的明确操作 |
| :--- | :--- | :--- |
| `locks.audio = true` 时重新生成口播 | 阻止直接替换绑定口播，生成草稿对照 | ① 保留原口播与音频 ② 采纳新口播并解除音频锁重配 |
| `locks.timing = true` 时新配音超长（如锁 5.2s，新音 7.4s） | 保留原版本并标红冲突镜头 | ① 按 5.2s 预算精简口播 ② 解除时长锁并延长镜头 ③ 保留当前版本 |
| `locks.assets = true` 时源文章删除了所引用图片 | 资产已在图库/作品侧保留引用副本则继续可用；若外部路径失效则标为缺失警告，不自动替换成别的图 | ① 手动重新选图 ② 解除素材锁由 AI 重新匹配 |
| `locks.visual = true` 时切换全片视觉风格 | 保持该镜布局、模板/DSL 结构与构图不变，默认不改动；提示是否仅同步新色板与字体 | ① 保持该镜完全不变 ② 仅同步色板与字体 ③ 解除视觉锁按新风格重排 |
| `facts[].locked = true` 时自动 QA / 改写企图修改数字或范围 | 阻断自动改写并高亮对照 `sourceQuote` | ① 保留锁定事实并修正画面/旁白 ② 人工编辑并确认更新事实 |

### 6.5 `AssetManifest` 与云同步保守冲突策略

在 `project.json` 中维护 `assetManifest`，严格区分三类资源：
1. **原始创作资产**（引用的持久化图库/暗房图 ID、独立上传图片、独立封面、真人录音原片、自定义 BGM）：随作品同步与备份（单文件沿用 24 MB 校验）。
2. **已确认的付费生成资产**（用户确认定稿并 `pinned: true` 的克隆音色音频）：固化存入 `video_works/<id>/assets/pinned_audio/` 随作品同步，避免换设备重复付费或音色波动。
3. **可重建缓存与大体积导出成品**：隔离在 `.video-cache/` 与 `.video-exports/`，绝不进入同步与备份。

**云同步冲突策略（对齐 [src/cloud-sync.js](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/src/cloud-sync.js#L659) 的 `newspic-work` 机制）**：
- 在 `src/cloud-merge.js` 与 `src/cloud-sync.js` 中新增 `item.kind === 'video-work'` 与 `video_works/index.json` 实体级同步处理；
- **单端修改**：正常增量同步；
- **双端并发修改（保守复制策略，绝不自动逐字段合并时间轴）**：保留两份完整独立作品，为冲突副本分配新 `workId`（标题追加冲突时间戳标识），完整复制其 `project.json` 与 `assets/` 下全部录音、固化音频及素材引用并写入 `video_works/index.json`，避免因自动字段合并破坏口播、录音、字幕与动画之间的时序依赖。

---

## 7. 混合视觉引擎、两级分层缓存与双出口交付

### 7.1 舞台渲染底层选型（由 Phase 0 实测拍板）

舞台统一暴露确定性契约（零 `eval`、零 `setTimeout`、零 `Math.random()`、零外链）：
- `VideoStageRuntime.init(project, resolvedAssets)`
- `VideoStageRuntime.renderSceneAt(sceneId, localT, { showSubtitles })`

**架构门控**：不在 Phase 1 盲目假设任意 DOM/CSS/SMIL SVG 都能在 Chrome 扩展内稳定光栅化。先在 Phase 0 用 10 秒标准测试片与 90 秒压力工程实测桌面端与扩展端表现，根据实测数据敲定积木底层以 Canvas 2D 为主还是 DOM/SVG 混合光栅化。

### 7.2 混合视觉层与真样式包

- **Layer 1：确定性参数化镜头积木**
  - **Phase 1A 首批 4 类核心积木**：`hook-hero`（3 秒钩子）、`media-focus`（原文截图/暗房标注推镜聚光）、`compare-split`（前后/双栏对比）、`quote-outro`（核心判断金句 + 三连收尾）。
  - **Phase 2 扩展积木（+4 类）**：`metric-bars`（零网格柱状数值揭晓）、`device-demo`（悬浮视窗/终端/手机气泡）、`chapter-divider`（留白过渡/Sizzle 卡点）、`svg-motion`（复用成稿台现有 **12 套动效 SVG 卡**并按 `localT` 驱动进度）。
- **Layer 2：零 `eval` 声明式动效 DSL 关键镜（Phase 2）**
  - 仅用于关键 1–2 个 Hero 镜；模型输出经 Schema 校验的结构化 JSON 动画树（图元：`rect`/`roundRect`/`circle`/`path`/`text`/`image`/`chart`/`particles`/`clipMask`/`group` + 关键帧 `keyframes` 支持绝对秒数/局部进度/`wordCues` 关键词锚点 + 场景级 `camera` 轨道），由静态 `VideoDslRenderer` 绘制，满足 Chrome MV3 `script-src 'self' 'wasm-unsafe-eval'` 零 `eval` 约束。
  - 预检失败触发单镜修复 1 次，仍不通过则自动降级为基于本镜 `factIds` 的 Layer 1 积木卡，不阻断整片导出。
- **Layer 3：真视觉样式包（`VideoStylePack`）**
  - 由可执行设计 Token 构成（色板交替节奏、字体栈、动效曲线、字幕样式、默认 BGM/SFX 映射）。
  - Phase 1A 做精 1 套（`storm-retro`）；Phase 2 扩至 5 套（`editorial-flagship`、`warm-paper`、`apple-clean`、`obsidian-data`）并支持一键同步公众号墨色与本地样式收藏；Phase 4 支持完整自定义风格包导入导出与自定义 BGM/SFX 包。
  - 风格包的默认语速与停顿**仅在首次新建时写入**；后续换风格默认保留已生成音频，声音参数需显式确认后才应用。

### 7.3 两级分层缓存与完整失效矩阵（P0 音画同步保障）

彻底区分 **镜头局部缓存** 与 **全局合成缓存**，保证任意修改后音画绝对对齐、绝不因复用旧全局轨而错位：

| 缓存层级 | 缓存内容（存放于 `.video-cache/<workId>/`） | 说明 |
| :--- | :--- | :--- |
| **第一级：镜头局部缓存** | ① 单镜净版画面（`scene_clean`） ② 单镜局部字幕数据 ③ 单句 TTS 音频 ④ 单镜人声片段 ⑤ 单镜局部 SFX 事件 | 严格基于镜头局部时间 `localT` 生成，**与全局 `computedStartSec` 无关** |
| **第二级：全局合成缓存** | ① 全局字幕时间轴（`.srt` / 渲染层） ② 全局人声拼接轨 ③ 全局 BGM 闪避与混音轨（EBU R128） ④ 最终带字幕/净版封装 MP4 | 任何影响全局时间轴、镜序或音频的操作均触发对应全局步骤重建 |

**单镜净版缓存键 `sceneCleanKey`**（覆盖决定视觉输出的全部要素）：
```js
sceneCleanKey = sha256({
  rendererVersion,
  templateVersion,
  visualProps,         // 含文案、布局参数与 DSL 树
  localDuration,
  localCuePoints,      // 关键词触发时间点（即使总时长不变，卡点变了也必须重绘）
  width,
  height,
  fps,
  visualStyleTokens,
  fontFingerprint,
  referencedAssetsHash
})
```

**完整操作 → 缓存失效与重建矩阵**：

| 用户操作 | 保留复用 | 必须重新执行 |
| :--- | :--- | :--- |
| 修改一句口播文本 | 其余所有句级 TTS 与其余镜头局部缓存 | 该句 TTS、对应单镜局部缓存（画面/人声/字幕）、**全部全局合成步骤** |
| 仅修正字幕错别字（不重配音、不影响卡点） | 所有单镜净版画面与全部人声/混音轨 | 全局字幕时间轴与字幕层最终封装 |
| 替换单镜截图 | 其余镜头局部缓存与全部音轨 | 对应单镜净版画面、最终视频拼接封装 |
| 修改第 1 镜时长 | 第 2..N 镜全部局部缓存（净版画面/人声/句级 TTS） | 第 1 镜局部缓存、**全局时间轴重排、全局字幕时间轴、全局人声拼接、BGM 闪避与混音、最终封装** |
| 调换镜头顺序 | 全部镜头局部缓存（净版画面/人声/句级 TTS） | **全局时间轴重排、全局字幕时间轴、全局人声拼接、BGM 闪避与混音、最终封装** |
| 更换 BGM / 调整混音音量 | 全部画面缓存与纯人声轨 | 全局 BGM 闪避、全局混音与最终封装 |
| 修改独立封面 | 整条视频全部缓存 | 仅重新生成封面 |

- **可量化性能验收目标**：在 Apple Silicon（M1 及以上）本机桌面端、`1080×1440 @ 24fps`、单镜 5 秒、命中其余镜局部缓存条件下，单镜修改后的重绘与全局重合成端到端目标时间 `<= 5s`（在 Phase 0 实测校准）。

### 7.4 配音渠道与双出口交付

- **TTS 适配器（`src/video-tts.js`）**：
  - Phase 1A：MiniMax TTS（扩展 `settings.js` 的 `minimax` 分组增加 `minimaxGroupId`/`minimaxTtsModel`/`minimaxVoiceId`，直接支持专属克隆音色）+ SHA-256 单句缓存 + `ttsText` 纠音；
  - Phase 1B：Chrome 扩展同步在 `chrome/permissions.js` 完成商用 TTS 域名按需授权；
  - Phase 1C：OpenAI / OpenAI 兼容 TTS + 桌面/CLI 端探测本机可用 `edge-tts` CLI 或系统语音（macOS `say`）作为零 Key 兜底（保持 `package.json` 零运行依赖，不硬编码逆向微软私有协议）；
  - Phase 4：火山豆包、Fish Audio、ElevenLabs。
- **音效与 BGM**：14 种 UI 音效走纯 JS 程序化音频合成（零音频文件、MIT 合规）；内置 2–3 段短循环 CC0 免版权 BGM + 支持本地自定义 BGM。
- **出口 A（直接发布套装）**：`video.mp4`（带字幕成品）+ `video_clean.mp4`（无字幕净版）+ 独立生成的 `cover_poster.png`（Phase 2 接入成稿台封面暗房闭环）+ `social_copy.md`。
- **出口 B（剪映 5.x 草稿 + 通用分轨素材包）**：
  - 纯 JS 生成剪映专业版 5.x 明文草稿（同时写 `draft_content.json` 与 macOS `draft_info.json`，使用原生相对路径占位符），包含 4 条轨道（无字幕净版视频轨 + 纯人声轨 + BGM/SFX 轨 + 原生可编辑字幕轨）；
  - 随附标准 `subtitles.srt` 与完整分轨目录（`clean_video.mp4`、`voice.wav`、`bgm_sfx.wav`、`subtitles.srt`），确保剪映 6.x 加密版、CapCut、PR/FCP 用户可直接拖轨复原。

---

## 8. 质检门禁与平台安全区（精准复用仓库规则）

### 8.1 内容合规与事实红线（抽取 `src/content-rules.js`）

从 [src/preflight.js](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/src/preflight.js#L381-L469)（广告极限词、商单禁忌词、商单必带信息）与 [src/prep.js](file:///Users/linqiong/workspace/practice/dsh-wechat-studio/src/prep.js#L120-L144)（商单字段规范化）抽取公共纯函数模块 `src/content-rules.js`。公众号排版体检保持原有 `warn` 行为不变，视频导出门禁按以下分级执行：

| 检查项 | 门禁等级与行为 |
| :--- | :--- |
| 商单禁忌词命中 | **阻断导出**（允许勾选人工豁免并留痕） |
| 商单必带信息遗漏 | 关联商单时**默认阻断导出**（支持按商单设置切为仅警告或人工豁免） |
| 锁定事实（`facts[].locked`）关键数字/范围被篡改 | **阻断自动通过**，高亮对照原文 `sourceQuote` 需人工确认 |
| 广告极限词 / 自定义提醒词 | **警告并定位**到具体镜头与句号 |
| 字幕 `text` 与 `ttsText` 差异过大或录音 `stale: true` | **提醒复核** |

### 8.2 统一画幅安全区与视觉抽检

字幕默认位置与离线质检共享同一份安全区常量表，默认配置天然通过自身质检：

| 画幅 | 典型投放平台 | 顶部安全区 | 底部安全区 | 单行建议字数 |
| :--- | :--- | :---: | :---: | :---: |
| `9:16` | 视频号 / 抖音 / 小红书竖屏 | `12%` | `20%` | `<= 14` 汉字 |
| `3:4`（默认） | 小红书视频流 / 视频号通用 | `8%` | `16%` | `<= 15` 汉字 |
| `16:9` | B 站 / YouTube / 公众号横屏 | `6%` | `12%` | `<= 22` 汉字 |
| `1:1` | 朋友圈 / 即刻 | `8%` | `14%` | `<= 16` 汉字 |

---

## 9. 分阶段实施路线图与 Phase 0 量化验收标准

### 9.1 Phase 0：渲染与跨端技术验证（独立 Spike）

在投入任何业务代码前，先用包含中文字体、原文截图、数字动画、字幕与 SVG 动效的 **10 秒测试片**及一份 **90 秒压力工程**，完成以下 10 项量化验收：

| 验证项 | 明确验收标准 |
| :--- | :--- |
| 1. 基础视频输出 | `1080×1440`、`24fps`、10 秒、精确 240 帧，桌面端与扩展端均生成标准可播 H.264/AAC MP4 |
| 2. 音画同步精度 | 在已知测试节拍/语音标记点处，画面触发与音频波形误差 **`<= 1 帧`（<= 41.7ms）** |
| 3. 随机跳转一致性 | 同一运行环境下，乱序或重复调用 `renderSceneAt(sceneId, t)` 得到的像素/帧哈希一致 |
| 4. 中文字体稳定性 | 字体就绪门控生效，首帧及任意跳转帧无字体加载闪烁、缺字或意外系统回退 |
| 5. SVG 动画可控性 | 暂停、倒退、随机跳转后 SVG 动画状态与目标时间 `localT` 精确一致 |
| 6. 单镜局部缓存验证 | 修改第 2 镜文案后，第 1、3..N 镜净版缓存命中率 **100%**，全局音轨/字幕正确重合成无错位 |
| 7. 连续导出稳定性 | 连续执行 5 次完整导出，无崩溃、无进程泄漏、无明显持续内存增长 |
| 8. MV3 扩展实测 | 在真实 Chrome MV3 扩展环境（`script-src 'self' 'wasm-unsafe-eval'`）跑通逐帧编码与导出 |
| 9. 中途取消清理 | 渲染中途触发取消后，及时终止子进程/Encoder 并释放临时文件与内存句柄 |
| 10. 90 秒压力测试 | 额外跑通一次 90 秒工程导出，记录桌面端与 Chrome 扩展峰值内存与总耗时，作为 Phase 3 上限依据 |

Phase 0 结束后输出简短验证报告，正式拍板积木渲染底层（Canvas 2D 为主 vs DOM/SVG 混合光栅化）并进入 Phase 1A。

### 9.2 后续渐进分期（基础设施前置至 Phase 1A）

| 阶段 | 核心交付范围 | 明确验收标准 |
| :--- | :--- | :--- |
| **Phase 1A：最小出片闭环 + 安全底座** | **`VideoWork` 基础存储与 `video_works/index.json`**、**`AssetManifest` 基础结构**、**`.video-cache/` 与 `.video-exports/` 备份/恢复/云同步隔离（含 `backup.js`/`backup-disk.js` 恢复不删成品回归测试）**、**最小 CLI 入口（`wechat-studio derive video`）**、**基础 `content-rules.js` 事实与商单检查**、**`localT` 单镜渲染契约**；文章理解 + `VideoBrief` + `VideoFact` + 首批 3 套 `NarrativeTemplate` + 口播改写与时长校准 + 4 类首批积木 + `storm-retro` 风格包 + MiniMax TTS（克隆音色/单句缓存）+ 桌面/CLI 直出 MP4 | 用一篇真实 3000+ 字公众号文章端到端生成可发布 60 秒 MP4（保留作者观点、原图、个人声音）；工作区备份与恢复回归测试全部通过，不污染同步也不删成品 |
| **Phase 1B：独立可编辑工作台** | 顶级 `视频` 模块三栏 UI、快速/专业双模式与付费配音前费用预估、`locks` 局部锁定与冲突弹窗、`AudioClip` 真人录音（按句录 + 整镜录 VAD 切句与拖拽校准）、段落级源稿变更精准提示、Chrome 扩展商用 TTS 域名按需授权 | 作者可在工作台点选改字/换图/重录单镜并锁定满意部分；锁定冲突有明确选项且绝不静默覆盖 |
| **Phase 1C：专业交付与多端协同** | 完整两级分层缓存（镜头局部 + 全局合成）、剪映 5.x 明文草稿 + 通用分轨包、OpenAI 兼容 TTS + 本机 `edge-tts`/系统语音兜底、程序化 UI 音效 + CC0 BGM + EBU R128 混音、`cloud-merge.js`/`cloud-sync.js` 冲突保守复制（`video-work`）、Antigravity 轨道 1 双轨协同（`video_script`/`video_scene_fix`/`video_copy`） | 剪映 5.x 打开四轨无离线；通用分轨包可拖入其他剪辑软件；双端并发修改同步自动产生完整独立副本且不损毁时间轴 |
| **Phase 2：视觉表现力与多切角跃升** | 零 `eval` 声明式 DSL 关键镜与字级 `wordCues`、补齐其余 3 套 `NarrativeTemplate` 与 4 类扩展积木（含 12 套动效 SVG 卡直嵌）、5 套风格包与本地样式收藏、暗房红框推镜聚焦、一文多切角派生、独立/关联贴图一键转视频、3 状态/270px QA 与 VLM 单镜修、独立封面海报与多平台文案 | 关键镜满足 MV3 零 `eval` 约束；同一篇文章可派生多切角视频；270px 缩略图可读与独立封面闭环跑通 |
| **Phase 3：Chrome 扩展纯前端直出（方案 A 闭环）** | 扩展内 `WebCodecs` + `mp4-muxer` + `Web Audio OfflineAudioContext` 纯前端直出 MP4 与剪映 `.zip` 草稿包、IndexedDB 配额与缓存治理 | Chrome 扩展零本机依赖完成 90s 以内 `1080p`（或按 Phase 0 压测校准上限）MP4 导出与草稿包下载 |
| **Phase 4：生态与复盘闭环** | 个人视频风格包完整编辑与导入导出、自定义 BGM/SFX 包、更多 TTS 渠道（火山豆包/Fish/ElevenLabs）、按需评估单镜轻度 `.mp4` 录屏嵌入、与「复盘」打通图文 vs 视频传播数据对比 | 形成个人视频风格资产沉淀与图文/视频双端数据复盘闭环 |

---

## 10. 留给 Phase 0 与实现计划决定的细节

- Phase 0 实测拍板的积木底层光栅化路径（Canvas 2D 为主 vs DOM/SVG 混合）与桌面端 CDP 抓帧并发度。
- Chrome 扩展 `mp4-muxer` 具体库选型与 Phase 2 `VideoDslRenderer` 精确 JSON Schema 草案。
- 单元测试、备份恢复回归测试、视觉回归测试与 CI 校验的具体用例拆分。
