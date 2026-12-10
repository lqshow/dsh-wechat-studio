# 公众号成稿台 · Obsidian 插件

在 Obsidian 里打开一篇笔记，右侧面板就是公众号排版预览；一键复制进公众号后台，或推送到草稿箱。排版引擎与成稿台 DSH / Antigravity / CLI / Chrome 各端相同。

- 仅桌面版（`isDesktopOnly`），需要 Obsidian 1.11.4 及以上。
- 不需要任何 API Key 即可预览和复制。

## 安装（社区市场上架前）

```bash
git clone https://github.com/lqshow/dsh-wechat-studio.git
cd dsh-wechat-studio
npm ci
npm run build:obsidian
```

把 `dist-obsidian/` 里的 `main.js`、`manifest.json`、`styles.css` 复制到你的 vault 的 `.obsidian/plugins/wechat-studio/`，在「设置 → 第三方插件」里启用「公众号成稿台」。

## 用法

- 左侧功能区的报纸图标，或命令「打开公众号排版预览」。
- 面板顶部切换风格和配色；选择会写进笔记属性 `wechat-style`、`wechat-theme`、`wechat-color`，下次打开自动套用。插件不改正文。
- 「复制到公众号」后，到公众号后台编辑器直接粘贴。
- 推草稿：标题取属性 `title`，没有就取正文第一个一级标题，再没有就用文件名；封面取属性 `wechat-cover`（vault 里的 PNG/JPG，可写 `[[封面.png]]`），没有就用占位图。

支持的 Obsidian 写法：`![[图.png]]`、相对路径图片、`[[双链]]`（转成纯文本）、callout（`> [!warning]` 等映射成引擎的提示框）、`%%注释%%`（去掉）、`==高亮==`。嵌入笔记 `![[另一篇]]` 暂不支持。

## 图片怎么处理

| 你的配置 | 本机图片 | 网络图片 |
| --- | --- | --- |
| 什么都没配 | 复制前提醒你哪几张要在公众号后台手动补传；预览里用虚线框标出 | 公众号粘贴时自动转存 |
| 配了 Cloudinary | 复制时自动上传，换成公网地址（笔记不改） | 同上 |
| 配了公众号 AppID/AppSecret | 「推送草稿箱」把本机图和网络图都转存到公众号 | 同左 |

推草稿需要把本机公网 IP 加入公众号后台「IP 白名单」。

## 联网与隐私

插件只在以下时刻联网，且都由你主动触发：

- 点「复制到公众号」且配置了 Cloudinary：上传本机图片到 `api.cloudinary.com`；
- 点「推送草稿箱」：访问 `api.weixin.qq.com`，并下载正文里的网络图片转存；
- 设置页的「测试上传」「验证凭证」按钮。

不收集任何数据。密钥存在 Obsidian 的密钥存储里（`app.secretStorage`），不写进 vault。
