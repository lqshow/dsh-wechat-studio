# Video Studio Phase 0 — 本地实测决策报告

> [!NOTE]
> **总结论：ALL 10 ACCEPTANCE CHECKS & THRESHOLDS PASS**（生成时间：`2026-12-22T11:14:09.064Z`，总耗时：`255.2s`）
> 
> **汇报边界**：按项目指令，本报告仅提交本地供用户审阅，**尚未回写 GitHub Issue #48，未进入 Phase 1A**。

## 1. 测试环境与执行概况

- **操作系统 / 架构**：`darwin / arm64`
- **Node.js**：`v23.11.0` (`/opt/homebrew/Cellar/node/23.11.0/bin/node`)
- **FFmpeg**：`ffmpeg version 8.0 Copyright (c) 2000-2025 the FFmpeg developers` (`/opt/homebrew/bin/ffmpeg`)
- **ffprobe**：`ffprobe version 8.0 Copyright (c) 2007-2025 the FFmpeg developers` (`/opt/homebrew/bin/ffprobe`)
- **桌面无头浏览器**：`Google Chrome 159.0.8154.113` (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`)
- **MV3 扩展实测浏览器**：`Chromium 128.0.6568.0` (`chromium`, `/Users/linqiong/.cache/rod/browser/chromium-1321438/Chromium.app/Contents/MacOS/Chromium`)
- **临时目录清理检查**：工作根目录已移除；运行结束后 `wechat-studio-phase0-*` / `video-phase0-*` 残留数 = `0`

## 2. 10 项 Phase 0 验收标准总表

| # | 验收项 | 状态 | 关键实测指标 |
| :---: | :--- | :---: | :--- |
| 1 | Task 0 环境预检（Node/FFmpeg/ffprobe/扩展浏览器实测） | **PASS** | Desktop=`true`, Extension=`true`（`Chromium 128.0.6568.0`；共探测 `1` 个候选） |
| 2 | 10s `1080×1440 @ 24fps` (240f) Canvas & DOM 桌面渲染 | **PASS** | Canvas: `10843 ms`, RSS `985.06/423.58 MB`；DOM: `36055 ms`, RSS `1078.72/399.31 MB` |
| 3 | AV-Sync 误差 `<= 1 frame`（Desktop + MV3, 10s & 90s） | **PASS** | Desktop max=`0`f；MV3 max=`0`f；1 帧边界测试=`true` / 2 帧拒绝=`true` |
| 4 | 随机/反向 seek 确定性 + 首帧字体稳定性 | **PASS** | Canvas f0/rev=`true/true`；DOM f0=`true`（注：需 `.p0-cue-chip` `translateZ(0)` 规避 Skia AA 漂移） |
| 5 | SVG 属性驱动 vs SMIL 反向 seek & `foreignObject` 污染探测 | **PASS** | attrSVG=`true`, SMIL=`true`, `foreignObject`=`ok:true/tainted:false/25.9 ms` |
| 6 | 单幕缓存命中（Scene 2 修改）+ Scene 1 时长顺延 (`3s→5s`) AV-Sync | **PASS** | Scene 2 命中 `["s01_hook","s03_outro"]`（4861ms）；Scene 1 顺延 `288f`、标记 `[0.5,5.5,9.5]` |
| 7 | 连续 5 次 10s 导出（Desktop + MV3）崩溃 / 堆 / RSS 增量 | **PASS** | Desktop: crashes=`0`, ΔRun5-1=`0.83 MB`；MV3: heapΔ=`-1.18 MB`, rssΔ=`13.51 MB` |
| 8 | 真实 Chrome MV3 扩展 WebCodecs（Canvas & DOM）+ 队列积压 | **PASS** | Canvas10s=`PASS` (q=11)；DOM10s=`PASS` (q=4, 6129ms)；CSP 违例=`0` |
| 9 | 中途取消进程树与临时目录清理（Desktop + MV3） | **PASS** | Desktop abort@6: `11` PIDs 回收 / 0 存活 / 0 残留；MV3 abort@48: `encodersClosed=true`, `tempRemoved=true` |
| 10 | 90 秒长视频压测（2160 帧 / 18 标记点，Desktop + MV3） | **PASS** | Desktop 90s: `95714ms`, RSS `967.67/421.94MB`, sync=`0f`；MV3 90s: `8913ms`, RSS `936.59 MB`, q=`11`, sync=`0f` |

## 3. 预定义资源与压力阈值评估 (`PHASE0_THRESHOLDS`)

### 3.1 综合最差值（Desktop + MV3）

| 指标 | 实测最差值 | 阈值上限 | 状态 | 说明 |
| :--- | :---: | :---: | :---: | :--- |
| `browserTreePeakRssMb10s` | `1078.72` | `<= 1500` | **PASS** | Desktop 10s (Canvas/DOM) 与 MV3 10s (Canvas/DOM) 最大递归 PID 树 RSS |
| `browserTreePeakRssMb90s` | `967.67` | `<= 2500` | **PASS** | Desktop 90s (Canvas) 与 MV3 90s (Canvas) 最大递归 PID 树 RSS |
| `ffmpegPeakRssMb10s` | `425.25` | `<= 512` | **PASS** | Desktop 10s (Canvas/DOM) FFmpeg 最大进程树 RSS |
| `ffmpegPeakRssMb90s` | `421.94` | `<= 768` | **PASS** | Desktop 90s (Canvas) FFmpeg 最大进程树 RSS |
| `webcodecsMaxQueueBacklog` | `11` | `<= 16` | **PASS** | MV3 WebCodecs (10s/5×10s/DOM/90s) `VideoEncoder + AudioEncoder` 最大队列积压 |
| `consecutive5xHeapDeltaMb` | `-1.18` | `<= 64` | **PASS** | MV3 连续 5 次 10s 导出 Run 5 vs Run 1 结束 JS Heap 差值 |
| `consecutive5xBrowserRssDeltaMb` | `13.51` | `<= 250` | **PASS** | Desktop 5×10s (Run 5 − Run 1) 与 MV3 5×10s (5×峰值 − 单次峰值) 最大值 |
| `avSyncMaxErrorFrames` | `0` | `<= 1` | **PASS** | 全部输出（Desktop 10s/12s/90s + MV3 10s/DOM/90s）最大音画/预期偏差帧数 |

### 3.2 分宿主阈值明细（Desktop vs. MV3）

| 指标 | Desktop 实测 / 状态 | MV3 WebCodecs 实测 / 状态 | 阈值上限 |
| :--- | :---: | :---: | :---: |
| `browserTreePeakRssMb10s` | `1078.72` / **PASS** | `1057.63` / **PASS** | `<= 1500` |
| `browserTreePeakRssMb90s` | `967.67` / **PASS** | `936.59` / **PASS** | `<= 2500` |
| `ffmpegPeakRssMb10s` | `425.25` / **PASS** | N/A（WebCodecs 路径） | `<= 512` |
| `ffmpegPeakRssMb90s` | `421.94` / **PASS** | N/A（WebCodecs 路径） | `<= 768` |
| `webcodecsMaxQueueBacklog` | N/A（FFmpeg 路径） | `11` / **PASS** | `<= 16` |
| `consecutive5xHeapDeltaMb` | N/A（FFmpeg 路径） | `-1.18` / **PASS** | `<= 64` |
| `consecutive5xBrowserRssDeltaMb` | `0.83` / **PASS** | `13.51` / **PASS** | `<= 250` |
| `avSyncMaxErrorFrames` | `0` / **PASS** | `0` / **PASS** | `<= 1` |

## 4. 分项实测详情

### 4.1 Check 1 — 环境预检与 `--load-extension` 浏览器实测

| 候选浏览器 | 类型 | 版本 | 探测结果 | 原因 / 详情 |
| :--- | :--- | :--- | :---: | :--- |
| `/Users/linqiong/.cache/rod/browser/chromium-1321438/Chromium.app/Contents/MacOS/Chromium` | `chromium` | `Chromium 128.0.6568.0` | **PASS** | Loaded chrome-extension://jgmklabneocmiogkccjcmfcdokbmicmh/probe.html and verified window.__phase0ProbeOk === true |
| `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` *(补充独立实测)* | `chrome` | `Google Chrome 159.0.8154.113` | **FAIL (UNSUPPORTED)** | `runEnvPreflight()` 命中首个可用候选 Chromium 128 后即停止；补充直调 `probeExtensionLoadSupport()` 实测：`supported=false`, `probePageLoaded=false` — 未出现 `probe.html`/`sw.js` 目标（忽略 `--load-extension`，仅见内置组件扩展 `nkeimhogjdpnpccoofpliimaahmaaome`, `admccjkmockfdflocgggjfgdacdodkdf`, `fignfifoniblkonapihmkfakmlgkbkcf`） |

### 4.2 Check 2 & Check 3 — Desktop / MV3 成片渲染与 AV-Sync 对齐汇总

| 场景 | 宿主 / 引擎 | 状态 | 帧数 / 分辨率 | 编码 | 体积 | 标记数 | `maxAvSyncFrames` | `maxAudio→Visual` | `maxAudio→Exp` | `maxVisual→Exp` | 耗时 | Browser 树峰值 RSS | FFmpeg 峰值 RSS |
| :--- | :--- | :---: | :---: | :--- | ---: | :---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: |
| 10s baseline | Desktop / `canvas` | **PASS** | 240f (1080×1440) | `h264 / aac` | 1,466,874 B (1.4 MB) | 3/3 | `0` | `0` | `0` | `0` | 10843 ms | 985.06 MB | 423.58 MB |
| 10s baseline | Desktop / `dom` | **PASS** | 240f (1080×1440) | `h264 / aac` | 1,747,890 B (1.67 MB) | 3/3 | `0` | `0` | `0` | `0` | 36055 ms | 1078.72 MB | 399.31 MB |
| 10s Scene 2 edit | Desktop / `canvas` | **PASS** | 240f (1080×1440) | `h264 / aac` | 1,482,556 B (1.41 MB) | 3/3 | `0` | `0` | `0` | `0` | 4861 ms | 951.89 MB | 418.69 MB |
| 12s Scene 1 shift | Desktop / `canvas` | **PASS** | 288f (1080×1440) | `h264 / aac` | 1,702,268 B (1.62 MB) | 3/3 | `0` | `0` | `0` | `0` | 5886 ms | 952.3 MB | 420.44 MB |
| 90s stress | Desktop / `canvas` | **PASS** | 2160f (1080×1440) | `h264 / aac` | 11,821,034 B (11.27 MB) | 18/18 | `0` | `0` | `0` | `0` | 95714 ms | 967.67 MB | 421.94 MB |
| 10s baseline | MV3 / `canvas` | **PASS** | 240f (1080×1440) | `h264 / aac` | 1,864,632 B (1.78 MB) | 3/3 | `0` | `0` | `0` | `0` | 1250 ms | 900.52 MB | N/A |
| 10s `foreignObject` | MV3 / `dom` | **PASS** | 240f (1080×1440) | `h264 / aac` | 2,470,622 B (2.36 MB) | 3/3 | `0` | `0` | `0` | `0` | 6129 ms | 1057.63 MB | N/A |
| 90s stress | MV3 / `canvas` | **PASS** | 2160f (1080×1440) | `h264 / aac` | 15,721,417 B (14.99 MB) | 18/18 | `0` | `0` | `0` | `0` | 8913 ms | 936.59 MB | N/A |

> **1 帧舍入边界校验**：`evaluateSyncAlignment` 对 24fps 下精确 1 帧滞后（`onsetFrames=[13]` vs `0.500s`）返回 `ok=true, maxAvSyncFrames=1`；对 2 帧滞后（`onsetFrames=[14]`）返回 `ok=false, maxAvSyncFrames=2`。

### 4.3 Check 4 & Check 5 — 确定性、字体稳定性、SVG/SMIL 回跳与 `foreignObject` 探测

| 校验维度 | Canvas 2D (`canvas-0.1`) | DOM+SVG Hybrid (`dom-hybrid-0.1`) |
| :--- | :--- | :--- |
| 总状态 | **PASS** | **PASS** |
| 字体就绪 / 图像解码 | `fontsLoaded=true`, `imagesDecoded=1` | `fontsLoaded=true`, `imagesDecoded=1` |
| Frame 0 往返 SHA-256 一致 | `true` | `true` |
| 正向 vs 反向 seek 一致 | `true` | 属性驱动 SVG: `true`；SMIL: `true` |
| 同步闪框校验 `(1060, 20)` | `true` | `true` |
| `foreignObject` 光栅化 | N/A | `ok=true`, `tainted=false`, `nonBlank=true`, `25.9 ms` |
| 阶段纯绘制均值 | `0.1 ms`（纯 Canvas 指令） | `0.321 ms`（layout flush）；rAF 帧均值 `16.383 ms` |
| 严格 MV3 CSP 违例 | `0` | `0` |

- **SMIL 探针细节**：`movedAtMid=true`, `pixelMovedAtMid=true`, `animValMatch=true`, `pixelMatch=true`；`barWidthAnim`: `255 → 792.5 → 255`；`dotCxAnim`: `255 → 792.5 → 255`。
- **DOM Skia 软件光栅化抗锯齿漂移提示**：Task 4 首次运行 `verify-dom.mjs` 时，无隔离层的 `.p0-cue-chip` 圆角胶囊在文字宽度变化后出现 36 像素、`maxD=11/255` 的可复现 Skia 局部重绘 AA 漂移（`frame0Deterministic: false`）；为 `.p0-cue-chip` 添加 `transform: translateZ(0)` 独立合成层后恢复逐字节一致。生产环境若允许任意用户 CSS 卡片进入 DOM 管线，仍可能遇到同类局部 AA 漂移。
- **DOM 校验偶发瞬时失败记录（真实实测）**：在首轮 `run-benchmark.mjs` 运行中（`2026-12-22T11:09:12Z`，修正报告模板语法前），`verifyDomHybridStage()` 曾单次返回 `ok=false`（`smilReverseSeekExact=true`, `foreignObjectRasterize.ok=true`，当时未打印子字段故未留存具体失败字段；已补充失败取证日志）。同批次稍早的 `integration.test.mjs`（1/1）、随后独立复测（3/3）及本次正式基准报告运行（1/1）中均稳定 `PASS`。该偶发不稳定现象进一步支持将纯 Canvas 2D 作为主渲染层。
- **`foreignObject` 实测限定说明**：`nonBlank: true` 仅验证了非空白且无画布污染（`tainted: false`），并未校验 `foreignObject` 克隆节点与实时 DOM 之间的逐像素一致（例如自定义字体、嵌套 SVG SMIL 状态）。

### 4.4 Check 6 — 两级缓存命中与首幕时长顺延验证

- **缓存键契约 sanity**：`ignoresGlobalStart=true`, `differentiatesTemplateId=true`, `differentiatesLocalCuePoints=true`, `subtitleOnlyInvalidated=0` (`subtitles=true, voiceConcat=false, bgmMix=false, finalMux=true`)。
- **Scene 2 文案修改**：`cacheHits=["s01_hook","s03_outro"]`, `cacheMisses=["s02_evidence"]`, 仅重绘 `96/240` 帧，耗时 `4861 ms`（相对全量 10843 ms 加速 **2.23×**），`maxAvSyncFrames=0`。
- **Scene 1 时长顺延（`3.0s → 5.0s`）**：`cacheHits=["s02_evidence","s03_outro"]`, `cacheMisses=["s01_hook"]`, 总帧数 `288`（`12s`），仅重绘 `120` 帧；检测音频标记 `[0.5,5.5,9.5]`、视觉标记 `[0.5,5.5,9.5]`（Scene 2 标记同步平移至 `5.50s`，`maxAvSyncFrames=0`）。

### 4.5 Check 7 — 连续 5 次 10s 导出稳定性（Desktop + MV3）

#### Desktop `canvas` 5× 连续全量导出（每轮独立空缓存，真实执行 240 帧渲染与 FFmpeg 编码）

| Run | 状态 | 耗时 | Browser 树峰值 RSS | FFmpeg 峰值 RSS | `maxAvSyncFrames` |
| :---: | :---: | ---: | ---: | ---: | :---: |
| #1 | **PASS** | 10946 ms | 986.53 MB | 420.33 MB | `0` |
| #2 | **PASS** | 10831 ms | 985.14 MB | 419.84 MB | `0` |
| #3 | **PASS** | 11141 ms | 985.45 MB | 424.72 MB | `0` |
| #4 | **PASS** | 11031 ms | 973.95 MB | 425.25 MB | `0` |
| #5 | **PASS** | 11023 ms | 987.36 MB | 420.67 MB | `0` |

- **Desktop 崩溃数**：`0`；**Run 5 − Run 1 RSS 差值**：`0.83 MB`；**Max − Run 1 RSS 差值**：`0.83 MB`（阈值 `<= 250 MB`）。

#### MV3 WebCodecs `canvas` 5× 连续 10s 导出

| Run | 状态 | 耗时 | JS Heap (`start / peak / end` MB) | `maxQueueBacklog` | CSP 违例 |
| :---: | :---: | ---: | :---: | :---: | :---: |
| #1 | **PASS** | 1207 ms | `0.73 / 12.75 / 9.87` | `11` | `0` |
| #2 | **PASS** | 1026 ms | `9.88 / 16.23 / 8.65` | `11` | `0` |
| #3 | **PASS** | 998 ms | `8.66 / 16.64 / 7.2` | `11` | `0` |
| #4 | **PASS** | 1014 ms | `7.21 / 16.97 / 10.12` | `11` | `0` |
| #5 | **PASS** | 952 ms | `10.13 / 15.85 / 8.69` | `11` | `0` |

- **MV3 崩溃数**：`0`；**Run 5 − Run 1 JS Heap 差值**：`-1.18 MB`（阈值 `<= 64 MB`）；**5× 峰值 RSS vs 单次 10s 差值**：`13.51 MB`（阈值 `<= 250 MB`）；**5× 整体峰值 RSS**：`914.03 MB`。

### 4.6 Check 8 — 真实 Chrome MV3 扩展 WebCodecs 遥测与关键兼容发现

- **Canvas 10s**：**PASS** | 扩展页 `chrome-extension://efeodipmcechjjdocnjakhmkgbehadge/runner.html` | 编码 `avc1.640028 (realtime) + mp4a.40.2` | 队列积压 `max=11 (v=8, a=8)` | JS Heap peak `12.56 MB` | 树峰值 RSS `900.52 MB` | Priming `2112 samples (coreaudio-aac-priming-fallback)` | 首包 `hasDesc=false, prefix=00 00 00 01 27 64 00 28 ac 13 14 60 11 00 b5 e5` | 清理 `stageTempDirRemoved=true, browserPidDead=true`
- **DOM 10s (`foreignObject`)**：**PASS** | 扩展页 `chrome-extension://agalpgjhhhlkjolikfpaimiindkednjf/runner.html` | 编码 `avc1.640028 (realtime) + mp4a.40.2` | 队列积压 `max=4 (v=0, a=4)` | JS Heap peak `68.52 MB` | 树峰值 RSS `1057.63 MB` | Priming `2112 samples (coreaudio-aac-priming-fallback)` | 首包 `hasDesc=false, prefix=00 00 00 01 27 64 00 28 ac 13 14 60 11 00 b5 e5` | 清理 `stageTempDirRemoved=true, browserPidDead=true`
- **Canvas 90s**：**PASS** | 扩展页 `chrome-extension://kjcmhfdgdpfjfohnlhponcehgcaanmpi/runner.html` | 编码 `avc1.640028 (realtime) + mp4a.40.2` | 队列积压 `max=11 (v=8, a=8)` | JS Heap peak `49.11 MB` | 树峰值 RSS `936.59 MB` | Priming `2112 samples (coreaudio-aac-priming-fallback)` | 首包 `hasDesc=false, prefix=00 00 00 01 27 64 00 28 ac 13 14 60 11 00 b5 e5` | 清理 `stageTempDirRemoved=true, browserPidDead=true`

> [!IMPORTANT]
> **MV3 WebCodecs 实测兼容提示（必须带入 Phase 1 验证）**：
> 1. **Chromium 128 H.264 Annex-B 输出怪癖**：即便显式配置 `avc: { format: "avc" }`，macOS 开源 Chromium 128 仍输出 Annex-B 字节流且缺少 `meta.decoderConfig.description`。`mp4-muxer-mini.mjs` 已通过先校验 AVCC 长度帧结构、再回退 Annex-B 提取 SPS/PPS 合成 `avcC`（并在 `elst` 中补偿 B-frame `ctts` 偏移）解决，且 `npm test` 纯单测覆盖 256–511 B 假起始码与 B-frame 场景。
> 2. **Chromium 128 缺失 AAC `AudioDecoder` 与 CoreAudio priming 回退**：开源 Chromium 128 不含专有 `mp4a.40.2` 解码器，导致无法在浏览器内动态实测 priming 延迟，当前触发 `coreaudio-aac-priming-fallback`（按 Apple TN2258 写入 `edts`/`elst` `media_time = 2112` samples ≈ `47.9ms`）。Phase 1 需在**正式版 Google Chrome（macOS/Windows/Linux）**上验证 `decoder-measured` 分支，并在 QuickTime、Safari 与 Chrome `<video>` 中交叉复核 `elst` 播放同步。

### 4.7 Check 9 — 中途取消清理（Desktop & MV3）

- **Desktop (`dom`, frame 6 触发 `AbortController.abort()`)**：**PASS** | 错误类型 `AbortError` | 回收 PID 数 `11`（存活残留 `0`） | `tempDirRemoved=true` | 部分缓存残留 `0` | 半成品 `video.mp4` 存在 `false`。
- **MV3 (`canvas`, frame 48 触发中断)**：**PASS** | `abortedAtFrame=48` | `encodersClosed=true` | `stageTempDirRemoved=true` | `browserPidDead=true` | 树峰值 RSS `874.44 MB`。

### 4.8 Check 10 — 90 秒长视频压测（2160 帧 / 18 标记点）

- **Desktop `canvas` 90s**：**PASS** | 耗时 `95714 ms`（`44.31 ms/帧`） | 成片 `11,821,034 B (11.27 MB)` | 帧数 `2160/2160` | 标记 `audio=18, visual=18` | `maxAvSyncFrames=0` | Browser 树峰值 RSS `967.67 MB`（阈值 `<= 2500 MB`） | FFmpeg 峰值 RSS `421.94 MB`（阈值 `<= 768 MB`）。
- **MV3 WebCodecs `canvas` 90s**：**PASS** | 耗时 `8913 ms`（`4.13 ms/帧`） | 成片 `15,721,417 B (14.99 MB)` | 帧数 `2160/2160` | 标记 `audio=18, visual=18` | `maxAvSyncFrames=0` | `maxQueueBacklog=11`（阈值 `<= 16`） | JS Heap peak `49.11 MB` | Browser 树峰值 RSS `936.59 MB`（阈值 `<= 2500 MB`）。

## 5. Phase 0 失败决策矩阵套用

| 验证结果分支 | 矩阵强制决策 | 本次实测是否命中 | 证据 |
| :--- | :--- | :---: | :--- |
| Canvas 2D 与 DOM/SVG hybrid 均通过全部 10 项 | 按实测帧速度、维护成本与中文排版/视觉质量选型 | **是** | Desktop 10s: Canvas `10843ms` vs DOM `36055ms`（**3.33×** 快）；MV3 10s: Canvas `1250ms` vs DOM `6129ms`；且 DOM 曾触发 Skia 圆角胶囊 AA 漂移 |
| 仅 Canvas 2D 通过 | 统一采用纯 Canvas 2D 作为核心 Block 与 DSL 渲染层 | **否** | Canvas 与 DOM 均通过基准验证 |
| Desktop 通过，MV3 WebCodecs 扩展失败或跳过 | 保留桌面端 MP4 管线；扩展聚焦编辑 + 预览 + 工程/轨道包导出 | **否** | Desktop 与 MV3 WebCodecs（10s/DOM/5×10s/abort/90s）全部实测 PASS |
| Chrome 扩展 90s 内存超阈值 | 扩展导出分辨率限制 720p 或在 Phase 3 实现分段分块编码 | **否** | MV3 90s 树峰值 RSS = `936.59 MB` vs 阈值 `<= 2500 MB` |
| SVG 随机/反向 seek 不稳定 | Phase 1–2 的 SVG 动画限定为 Canvas 绘制或纯属性求值路径（不依赖 SMIL） | **否** | 本次本地 Chromium 上 `attrSvgReverseSeekExact=true`, `smilReverseSeekExact=true`（注：即使单版本 SMIL 通过，跨浏览器 SMIL 兼容仍弱于属性求值与 Canvas） |

## 6. 最终架构建议与 Phase 1 遗留约束

**推荐主渲染层：纯 Canvas 2D（`stage-canvas` 同构架构）作为 Phase 1–3 主渲染与导出内核**；DOM/SVG 仅作为可选静态卡片素材预渲染或编辑态 UI 壳层。

实测依据：① Desktop 10s 渲染 Canvas 比 DOM 快 **3.33×**（`10843ms` vs `36055ms`），RSS 低 **93.7 MB**；② MV3 10s WebCodecs 导出 Canvas 比 DOM `foreignObject` 快 **4.9×**（`1250ms` vs `6129ms`），JS Heap 峰值低约 **56 MB**；③ Canvas 2D 天然支持 `OffscreenCanvas` 与逐字节确定性（无需 DOM `translateZ(0)` 规避 Skia 圆角 AA 漂移）；④ **桌面端 FFmpeg + Chrome 扩展 MV3 WebCodecs 双轨成片方案均已验证可行**，90 秒 2160 帧全流程零漂移（`0f` 误差）、内存水位远低于阈值，但 Phase 1 需补测正式版 Google Chrome 的 `AudioDecoder` 与 `elst` 播放兼容性。

### 强制带入 Phase 1A / 1C 的遗留项
1. **云同步隔离（设计评审记录）**：在 Phase 1C 为 `src/cloud-merge.js` 补齐视频实体冲突副本合并之前，Phase 1A 的 `video_works/` 仅参与本地备份，不进入云端同步，避免 `src/cloud-merge.js:1933` 的文件级合并损坏。
2. **正式版 Chrome 跨平台 WebCodecs 复测**：验证 branded Google Chrome（macOS/Windows/Linux）下的 `VideoEncoder` AVCC 原生封装、`AudioDecoder` 动态 priming（`decoder-measured` 分支）以及 QuickTime / Safari / Chrome `<video>` 对 `edts`/`elst` 的播放同步行为。
3. **扩展侧加载兼容性**：本机 branded Google Chrome 159 实测忽略 `--load-extension`；后续 CI/自动化 MV3 回归必须继续依赖 Chrome for Testing 或 Chromium。
4. **DOM 渲染层防漂移策略**：如后续局部引入 DOM/HTML 卡片，需规避无层隔离的圆角胶囊局部重绘 AA 漂移（如强制合成层或保持全 Canvas 2D 绘制）并禁止依赖 SMIL 动画。
5. **测试套件分离与验证状态**：
   - `node --test test/video-phase0.test.js`（默认 `npm test` 含有的纯单测，零子进程）：**19/19 PASS**（`189.5ms`）。
   - `node --test scripts/video-phase0/integration.test.mjs`（独立重型集成套件）：**5/5 PASS**（`92.4s`）。
   - `npm test`（工作树全量）：主套件 `2064/2065 PASS`、`chrome-build` `0/2 PASS`。3 个失败均非 Phase 0 引入：`test/chrome-build.test.js`（工作树符号链接 `node_modules` 下 `esbuild` 解析 `../../node_modules/pngjs/lib/sync-inflate.js` 报找不到 `assert`，连带 `studio.js` 缺失）与 `test/obsidian-stage-release.test.js`（`reproduced main.js must match release asset byte-for-byte` 断言失败）。
6. **未回写 GitHub Issue #48**：等待用户审阅本报告并确认后再决定是否回写 Issue #48 与启动 Phase 1A。
