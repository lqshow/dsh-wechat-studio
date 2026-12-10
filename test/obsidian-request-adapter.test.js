import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequestFetch, createVaultFetch } from '../obsidian/request-adapter.js'

const enc = s => new TextEncoder().encode(s).buffer
function fakeRequestUrl(reply = { status: 200, headers: {}, arrayBuffer: enc('') }, delay = 0) {
  const calls = []
  const fn = async req => {
    calls.push(req)
    if (delay) await new Promise(r => setTimeout(r, delay))
    return reply
  }
  return { fn, calls }
}

test('string body：原样透传 method、headers，且 throw:false', async () => {
  const { fn, calls } = fakeRequestUrl()
  await createRequestFetch(fn)('https://api.x/y', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' })
  assert.equal(calls[0].url, 'https://api.x/y')
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].body, '{"a":1}')
  assert.equal(calls[0].headers['content-type'], 'application/json')
  assert.equal(calls[0].throw, false)
})

test('FormData body：编码成 multipart ArrayBuffer', async () => {
  const { fn, calls } = fakeRequestUrl()
  const form = new FormData()
  form.set('api_key', 'k')
  form.set('file', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'local.png')
  await createRequestFetch(fn)('https://api.x/upload', { method: 'POST', body: form })
  assert.ok(calls[0].body instanceof ArrayBuffer)
  assert.match(calls[0].contentType, /^multipart\/form-data; boundary=/)
  const text = new TextDecoder().decode(calls[0].body)
  assert.match(text, /name="api_key"/)
  assert.match(text, /filename="local.png"/)
})

test('Response shape：status、ok、json、headers', async () => {
  const { fn } = fakeRequestUrl({ status: 201, headers: { 'content-type': 'application/json' }, arrayBuffer: enc('{"ok":true}') })
  const res = await createRequestFetch(fn)('https://api.x/')
  assert.equal(res.status, 201)
  assert.equal(res.ok, true)
  assert.equal(res.headers.get('content-type'), 'application/json')
  assert.deepEqual(await res.json(), { ok: true })
})

test('non-2xx not thrown', async () => {
  const { fn } = fakeRequestUrl({ status: 403, headers: {}, arrayBuffer: enc('no') })
  const res = await createRequestFetch(fn)('https://api.x/')
  assert.equal(res.ok, false)
  assert.equal(res.status, 403)
})

test('abort：已中止直接拒绝，中途中止也拒绝', async () => {
  const { fn, calls } = fakeRequestUrl(undefined, 50)
  const fetchImpl = createRequestFetch(fn)
  await assert.rejects(fetchImpl('https://api.x/', { signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(calls.length, 0)
  const ctl = new AbortController()
  const pending = fetchImpl('https://api.x/', { signal: ctl.signal })
  ctl.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('vault fetch：占位主机从 vault 读，其余交给 baseFetch', async () => {
  const seen = []
  const base = async url => { seen.push(url); return new Response('remote') }
  const readLocal = async index => (index === 2 ? { bytes: new Uint8Array([9, 9]), mime: 'image/png' } : null)
  const fetchImpl = createVaultFetch(base, readLocal)

  const hit = await fetchImpl('https://ws-local.invalid/2.img', { redirect: 'manual' })
  assert.equal(hit.status, 200)
  assert.equal(hit.headers.get('content-type'), 'image/png')
  assert.deepEqual([...new Uint8Array(await hit.arrayBuffer())], [9, 9])

  assert.equal((await fetchImpl('https://ws-local.invalid/5.img')).status, 404)
  assert.equal(await (await fetchImpl('https://x.com/a.png')).text(), 'remote')
  assert.deepEqual(seen, ['https://x.com/a.png'])
})
