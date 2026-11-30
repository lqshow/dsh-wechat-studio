# 公众号成稿台插件规则（Antigravity）

本规则随 `wechat-studio` 插件启用，用于配合本插件自带的 `wechat-studio_studio` MCP 服务器、内置 CLI（`bin/wechat-studio.js`）与相关 Skills。

## 使用约定

- **打开可视化工作台（`open_studio` MCP 工具）**：
  - 当用户想打开「公众号成稿台」面板、管理备稿纸条与选题袋、查看/编辑草稿、预览公众号排版、生成小红书卡片或查看数据复盘时，调用 `open_studio` 工具展示交互式工作台（在 Antigravity App v2.34.0+ 中以侧边栏或全屏视图打开；在 CLI/IDE 等无界面环境下可直接调用命令行能力）。
  - 可选传入 `module`（`paper` / `prep` / `schedule` / `insights` / `skills`）与 `articleId` 直接定位到对应模块或稿件。
- **默认共享工作区，按需隔离**：
  - 本插件默认与 DeepSeek Harness（DSH）插件及内置 CLI 共享 `<DSH_HOME>/wechat-studio`（默认 `~/.dsh/wechat-studio`），用户在同一台电脑切换入口时可直接看到同一批稿件、备稿纸条与排期表。
  - Antigravity 面板的选稿焦点独立保存，不会覆盖 DSH 中当前正在编辑的稿件；对同一篇稿件的封面、插图、正文与一稿多发后台任务已内置跨进程互斥锁与段落版本冲突保护。
  - 如需将 Antigravity 与 DSH 隔离为独立工作区，可设置环境变量 `WECHAT_STUDIO_DATA_DIR`（或在启动参数中传 `--data-dir`）。
- **调用内置 CLI 与工作区对齐**：
  - 默认共享模式下，内置 CLI 与 Antigravity 面板天然共用 `<DSH_HOME>/wechat-studio`。若用户自定义了 `WECHAT_STUDIO_DATA_DIR` 或需确认当前有效路径，先调用 `studio_workspace` 获取 `dataDir` 与 `cliPath`，并在 CLI 命令中显式传入 `--data-dir "<dataDir>" --json`。
- **模型与对话协作（双轨模式）**：
  - **轨道 1（默认 · 零额外 Key 对话协作）**：Antigravity 面板默认不读取或修改 DSH 的模型设置。用户从侧边栏或对话发起以下任一任务时，直接使用用户当前选用的 Antigravity 套餐模型（Gemini / Claude 等）按「两步闭环」执行：
    1. 先调用 `studio_get_prompt({ task, articleId, params })` 读取母稿、内置/自定义写作与设计技能及输出格式（支持 `draft`、`chat`、`titles`、`banner`、`subtitles`、`fix_block`、`fix_all`、`thread`、`xhs`、`xhs_redesign_card`）；
    2. 严格按提示词生成完整结果后，调用 `studio_apply_result({ task, articleId, params, result })` 直接写回共享工作区（画布与稿面会自动同步刷新，无需用户手工复制粘贴）。
  - **写回冲突保护**：改写单个段落（`fix_block` 或 `studio_apply_edits(action="update_block")`）或重设计小红书单页（`xhs_redesign_card`）时，透传 `expectedText` / `baseCardHash` 以启用版本冲突保护；若返回冲突错误，应先重新读取最新内容再重试，不要盲目覆盖用户修改。
  - **轨道 2（可选 · 面板直连 API）**：用户可在面板右上角「Antigravity 对话」中按需配置自有 OpenAI 兼容 API（支持 Google Gemini / DeepSeek / OpenRouter / OpenAI 等，仅保存在 `${PLUGIN_DATA}/antigravity-llm.json`，与 DSH 相互独立），以启用全屏画布内全部 18 项后台流式生成。
- **不要修改只读插件目录**：
  - 插件目录在通过 `agy plugin install` 安装后为只读副本，不要在插件目录内执行 `npm install` 或写入临时文件；运行时产物已预打包且零外部依赖。
- **免 Key 闭环**：
  - 批量自动化或无额外模型 Key 场景下，可配合 `--json` 和 `--prompt-only` 使用，详细参数参见 `wechat-studio-cli` Skill。
