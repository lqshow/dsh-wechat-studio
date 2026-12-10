// fetch 接口 → Obsidian requestUrl（绕开渲染进程的跨域限制；公众号接口不给跨域）。
// requestUrl 自动跟随重定向，redirect 参数因此被忽略：src/wechat.js 对重定向中间跳的内网检查随之失效，
// 与 Chrome 扩展 chrome/fetch-adapter.js 的取舍一致（最终地址仍由调用方按自己的规则校验）。
import { LOCAL_HOST } from './convert.js'

const abortError = () => new DOMException('The operation was aborted.', 'AbortError')

function plainHeaders(headers) {
  return headers ? Object.fromEntries(new Headers(headers).entries()) : {}
}

async function encodeBody(body) {
  if (body == null || typeof body === 'string') return { body: body ?? undefined }
  if (body instanceof ArrayBuffer) return { body }
  if (ArrayBuffer.isView(body)) return { body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) }
  // FormData / Blob / URLSearchParams：交给 Response 编码（自动生成 multipart boundary 与 content-type）
  const encoded = new Response(body)
  return { body: await encoded.arrayBuffer(), contentType: encoded.headers.get('content-type') ?? undefined }
}

/** @param {(req: object) => Promise<{status: number, headers: Record<string,string>, arrayBuffer: ArrayBuffer}>} requestUrl */
export function createRequestFetch(requestUrl) {
  return async (url, init = {}) => {
    const { signal } = init
    if (signal?.aborted) throw abortError()
    const aborted = signal && new Promise((_, reject) => signal.addEventListener('abort', () => reject(abortError()), { once: true }))
    aborted?.catch(() => {})
    const headers = plainHeaders(init.headers)
    const { body, contentType } = await encodeBody(init.body)
    if (signal?.aborted) throw abortError()
    const request = requestUrl({
      url: String(url),
      method: init.method ?? 'GET',
      headers,
      body,
      contentType: contentType ?? headers['content-type'],
      throw: false,
    })
    const reply = await (aborted ? Promise.race([request, aborted]) : request)
    const status = reply.status
    const nullBody = status === 204 || status === 205 || status === 304
    return new Response(nullBody ? null : reply.arrayBuffer, { status, headers: reply.headers ?? {} })
  }
}

/** 占位主机 ws-local.invalid/<n>.img 的请求从 vault 读字节，其余交给 baseFetch。 */
export function createVaultFetch(baseFetch, readLocal) {
  return async (url, init) => {
    const parsed = new URL(String(url))
    if (parsed.hostname !== LOCAL_HOST) return baseFetch(url, init)
    const file = await readLocal(Number.parseInt(parsed.pathname.slice(1), 10))
    if (!file) return new Response(null, { status: 404 })
    return new Response(file.bytes, { status: 200, headers: { 'content-type': file.mime } })
  }
}
