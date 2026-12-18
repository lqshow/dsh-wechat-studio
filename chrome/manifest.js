// MV3 manifest generator (spec 5.1). Exact hosts only: no wildcard-subdomain entries in host_permissions.
import { WECHAT_IMAGE_HOSTS } from '../src/wechat-image-url.js'

export const IMAGE_RESULT_ORIGINS = Object.freeze({
  ark: ['https://*.volces.com/*'],
  bailian: ['https://*.aliyuncs.com/*'],
  openai: ['https://*.blob.core.windows.net/*'],
})

export const GDRIVE_OAUTH_SCOPE = 'https://www.googleapis.com/auth/drive.file'

export function buildChromeManifest({ version, gdriveClientId = '' }) {
  const cleanGDriveClientId = String(gdriveClientId ?? '').trim()
  return {
    manifest_version: 3,
    name: '公众号成稿台',
    description: '公众号写作、封面与排版工作台（浏览器内本地运行）。',
    version,
    minimum_chrome_version: '120',
    icons: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
    action: { default_title: '打开工作台' },
    background: { service_worker: 'background.js', type: 'module' },
    side_panel: { default_path: 'sidepanel.html' },
    // Static WebP conversion embeds a WebAssembly module in the extension bundle.
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    permissions: ['storage', 'unlimitedStorage', 'sidePanel', 'contextMenus'],
    optional_permissions: ['identity'],
    ...(cleanGDriveClientId
      ? {
          oauth2: {
            client_id: cleanGDriveClientId,
            scopes: [GDRIVE_OAUTH_SCOPE],
          },
        }
      : {}),
    host_permissions: [
      'https://api.deepseek.com/*',
      'https://api.openai.com/*',
      'https://generativelanguage.googleapis.com/*',
      'https://openrouter.ai/*',
      'https://api.minimaxi.com/*',
      'https://api.minimax.io/*',
      'https://api.moonshot.cn/*',
      'https://open.bigmodel.cn/*',
      'https://dashscope.aliyuncs.com/*',
      'https://ark.cn-beijing.volces.com/*',
      'https://api.minimax.cn/*',
      'https://api.cloudinary.com/*',
      'https://res.cloudinary.com/*',
      'https://r2.cloudnative101.net/*',
      // 公众号图床图片需要由 MV3 background 代取，才能避开 qpic.cn 对本地源/扩展源的 CORS 拦截。
      // The shared URL helper uses the same allow-list, so unsupported hosts are rejected up front.
      ...WECHAT_IMAGE_HOSTS.map(host => `https://${host}/*`),
      'https://ai-gateway.edgeone.link/*',
      'https://api.weixin.qq.com/*',
      'https://www.googleapis.com/*',
      'https://oauth2.googleapis.com/*',
    ],
    optional_host_permissions: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'],
  }
}
