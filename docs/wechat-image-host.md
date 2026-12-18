# 公众号图床

成稿台可以把插图直接上传到微信公众号的正文图床，再把得到的 HTTPS 地址写回文章。这样生成插图、图库「用到文章」、本地上传和飞书图片转存都不必再额外配置 Cloudinary 或 R2。

## 配置

1. 打开「设置 → 公众号凭证」，填写并保存 AppID 与 AppSecret。
2. 打开「设置 → 图片图床」，选择「公众号图床」，再点保存。
3. 回到文章，在「配图」里点「插入正文」。

公众号图床复用「公众号凭证」里已保存的 AppID / AppSecret，不会另外保存一份密钥。它也不改变草稿推送、封面生成或已有的 Cloudinary / R2 配置；随时可以在「图片图床」里切回其他图床。

## 上传方式

- **正文插图、本地上传、飞书图片转存**：调用公众号 `media/uploadimg` 接口，拿到 `*.qpic.cn` 或 `*.qlogo.cn` 的图片地址后写回文章。
- **GIF**：正文图床接口不接受 GIF，会改走 `material/add_material?type=image`，作为永久素材上传。
- **大小与格式**：本地图片上限 10 MB；JPG / PNG 超过 1 MB 时会先压缩为 JPEG 再上传；静态 WebP 会先转为 JPEG（透明处铺白）；动态 WebP 不支持；GIF 原样上传（超过 10 MB 会被拒绝）。
- **access_token**：按 AppID / AppSecret 在内存中缓存，并在到期前自动换新；如果微信返回 `40001` / `40014` / `42001`，会清除缓存并重试一次。access_token 不会写进 `settings.json`。
- **失败处理**：单张图片上传失败时会保留原图，并把失败原因显示出来；飞书多图转存会继续处理其余图片，不会因为一张失败而中止整批。
- **防盗链与 CORS**：微信图床会检查 Referer，带第三方 Referer 时可能返回占位图；它同时不会为 `localhost`、`127.0.0.1` 或 `chrome-extension://` 来源返回 CORS 响应头。因此普通预览图会带 `referrerpolicy="no-referrer"`，而需要读取像素或字节的场景（裁剪、图库画布、XHS 卡片导出和 GIF 导出）改由成稿台同源代理 `/wechat-studio/wechat-image?url=...` 取图，Chrome 扩展则由后台 service worker 代理。代理接受任意 `*.qpic.cn` 或 `*.qlogo.cn` 的 http(s) 地址（含根域），以兼容微信图床历史及未来可能返回的子域，限制 10 MB 和 30 秒超时；DSH Host 按手动重定向逐跳校验目标。Chrome 扩展的 `host_permissions` 预授权 `mmbiz.qpic.cn`、`mmbiz.qlogo.cn`、`mmecoa.qpic.cn`、`wx.qlogo.cn`、`thirdwx.qlogo.cn` 五个常用图床域，遇到其他 qpic/qlogo 子域时通过 `optional_host_permissions` 按需申请主机权限。Chrome 扩展代码无法读取中间重定向跳，只能使用适配器跟随浏览器重定向并在拿到响应后再次校验最终地址仍属于微信图床域名，中间跳由用户授予的主机权限约束。Chrome 将图床访问权限拒绝时会保留 `HOST_PERMISSION_REQUIRED` 错误和 403 状态，由前端提示重新授权。第三方图片仍按浏览器默认的 Referer 策略加载。如果自行改写导出 HTML 的 head 或把微信图床地址用于其他网页，需要保留 `no-referrer`。把微信图床地址交给第三方 AI 服务作为参考图时，由对方服务器抓取，能否读取取决于对方是否遵守 Referer 校验。
- **WebP 的限制**：静态 WebP 一律转为 JPEG 后上传，不保证保留 WebP 的无损体积或动画特性；解码前会拒绝损坏文件、动态 WebP 以及超过 4096×3072 的图片。

## 权限与限制

公众号图床调用的是微信公众号官方接口。能不能上传成功取决于公众号主体、认证状态和该账号的接口权限，以微信返回为准。如果微信返回 `48001`（接口未授权），请先检查公众号认证与接口权限；如果返回 `40164`，按提示把当前出口 IP 加入公众号的 IP 白名单后再试。

图床上传与草稿推送是两件事：图片上传成功只说明正文图片已经有了可公开访问的微信地址，不代表已经创建或更新了公众号草稿。写完正文后仍要到「排版预览」里点「推送草稿箱」，把带图的排版推到公众号后台。

该功能不调用公众号的最终发布（`freepublish`）或群发接口。

## 在 DSH、Chrome 扩展和 CLI 中

三端共用同一套 `src/image-host.js` 与设置结构；Chrome 扩展的 manifest 已经包含 `https://api.weixin.qq.com/*` 主机权限，以及 `mmbiz.qpic.cn`、`mmbiz.qlogo.cn`、`mmecoa.qpic.cn`、`wx.qlogo.cn`、`thirdwx.qlogo.cn` 五个常用微信图床域的只读代理预授权。其他 qpic/qlogo 子域通过 `optional_host_permissions` 按需授权。设置里选择「公众号图床」后，各端的行为一致。

## 排查

- **「请先在公众号凭证里保存 AppID 与 AppSecret」**：到「设置 → 公众号凭证」补全并保存。
- **「这个公众号没有该接口的调用权限」**：检查公众号是否具备正文图片上传接口权限；未认证账号可能被微信拒绝。
- **「接口拒绝了请求：本机出口 IP 不在公众号的 IP 白名单里」**：按提示把出口 IP 加入白名单，通常还需要重启网络连接或稍等片刻再试。
- **上传成功但正文没有图**：先确认用的是支持「插入正文」的插图，再检查「排版预览」里的推送是否已经更新到最新正文。
