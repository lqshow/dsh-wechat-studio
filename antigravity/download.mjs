// Antigravity 沙箱 iframe 下载适配：
// 1. 优先走 MCP Apps 协议 ui/download-file（由客户端原生弹出保存）
// 2. 宿主不支持、超大文件或调用异常时，通过本机随机 Token 桥接直接写入 ~/Downloads 并提示路径
const MAX_HOST_DOWNLOAD_BYTES = 16 * 1024 * 1024

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'application/zip': '.zip',
  'text/markdown': '.md',
  'text/plain': '.txt',
  'application/json': '.json',
}

export function isTextMimeType(mimeType) {
  const clean = String(mimeType || '').split(';')[0].trim().toLowerCase()
  return clean.startsWith('text/') || clean === 'application/json' || clean === 'application/xml' || clean === 'image/svg+xml'
}

export function parseContentDispositionFilename(header) {
  const raw = String(header || '')
  if (!raw) return ''
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(raw)
  if (star?.[1]) {
    const token = star[1].trim().replace(/^"(.*)"$/, '$1')
    try {
      return decodeURIComponent(token)
    } catch {
      return token
    }
  }
  const quoted = /filename\s*=\s*"([^"\r\n]+)"/i.exec(raw)
  if (quoted?.[1]) return quoted[1].trim()
  const bare = /filename\s*=\s*([^;\r\n]+)/i.exec(raw)
  if (bare?.[1]) return bare[1].trim()
  return ''
}

export function inferFilenameFromResponse(res, fallbackName = '') {
  const explicit = String(fallbackName || '').trim()
  if (explicit) return explicit
  const fromHeader = parseContentDispositionFilename(res?.headers?.get?.('content-disposition'))
  if (fromHeader) return fromHeader
  const mime = String(res?.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase()
  const ext = MIME_TO_EXT[mime] || ''
  return ext ? `wechat-studio-export${ext}` : 'wechat-studio-export'
}

export async function blobToBase64(blob) {
  if (typeof FileReader !== 'undefined' && typeof Blob !== 'undefined' && blob instanceof Blob) {
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(reader.error || new Error('读取导出数据失败'))
        reader.readAsDataURL(blob)
      })
      const comma = dataUrl.indexOf(',')
      if (comma >= 0) return dataUrl.slice(comma + 1)
    } catch {
      // 回退到 ArrayBuffer 分块编码
    }
  }
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64')
  }
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export function createAntigravityDownloader({ app, hostCaps, getApiUrl, fetchImpl = fetch } = {}) {
  async function downloadBlob(blob, filename) {
    const safeName = String(filename || '').trim() || 'wechat-studio-export'
    const mimeType = String(blob?.type || '').trim() || 'application/octet-stream'
    const size = typeof blob?.size === 'number' ? blob.size : 0

    if (hostCaps?.downloadFile && typeof app?.downloadFile === 'function' && size <= MAX_HOST_DOWNLOAD_BYTES) {
      try {
        const uri = `file:///${encodeURIComponent(safeName)}`
        const resource = isTextMimeType(mimeType)
          ? { uri, mimeType, text: await blob.text() }
          : { uri, mimeType, blob: await blobToBase64(blob) }
        const res = await app.downloadFile({
          contents: [{ type: 'resource', resource }],
        })
        if (res?.isError) {
          return { method: 'host', cancelled: true, filename: safeName }
        }
        return { method: 'host', filename: safeName }
      } catch {
        // 宿主不支持或传输失败，自动回退到本地 ~/Downloads 落盘
      }
    }

    const saveUrl = getApiUrl(`antigravity/save-download?filename=${encodeURIComponent(safeName)}`)
    const res = await fetchImpl(saveUrl, {
      method: 'POST',
      headers: { 'content-type': mimeType },
      body: blob,
    })
    let data = null
    try {
      data = await res.json()
    } catch {
      // 非 JSON 按状态码报错
    }
    if (!res.ok) {
      throw new Error(data?.error || `保存文件失败（${res.status}）`)
    }
    return {
      method: 'local-downloads',
      filename: data?.filename || safeName,
      path: data?.path || '',
      displayPath: data?.displayPath || '',
      bytes: data?.bytes ?? size,
    }
  }

  async function downloadUrl(url, explicitFilename = '') {
    const res = await fetchImpl(url)
    if (!res.ok) {
      throw new Error(`下载文件失败（${res.status}）`)
    }
    const filename = inferFilenameFromResponse(res, explicitFilename)
    const blob = await res.blob()
    return downloadBlob(blob, filename)
  }

  return { downloadBlob, downloadUrl }
}
