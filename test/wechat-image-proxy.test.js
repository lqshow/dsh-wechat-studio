import assert from 'node:assert/strict'
import test from 'node:test'
import {
  detectWechatImageMime,
  isWechatImageUrl,
  normalizeWechatImageUrl,
  WECHAT_IMAGE_HOSTS,
  wechatImageProxyPath,
} from '../src/wechat-image-url.js'
import { fetchWechatImage } from '../src/wechat-image-proxy.js'
import { protectWechatImages, wechatReferrerPolicy } from '../client/image-referrer.js'
import { handleMediaRequest } from '../chrome/media-proxy.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const QPIC = 'https://mmbiz.qpic.cn/mmbiz_png/demo/0?wx_fmt=png&from=appmsg'

test('WeChat image URL helpers accept qpic/qlogo hosts and normalize protocol-relative + http to https', () => {
  assert.deepEqual(WECHAT_IMAGE_HOSTS, ['mmbiz.qpic.cn', 'mmbiz.qlogo.cn', 'mmecoa.qpic.cn', 'wx.qlogo.cn', 'thirdwx.qlogo.cn'])
  for (const [input, expected] of [
    [QPIC, QPIC],
    ['//mmbiz.qpic.cn/mmbiz_png/demo/0', 'https://mmbiz.qpic.cn/mmbiz_png/demo/0'],
    ['http://mmbiz.qpic.cn/mmbiz_png/demo/0', 'https://mmbiz.qpic.cn/mmbiz_png/demo/0'],
    ['https://mmbiz.qlogo.cn/mmhead/abc/0', 'https://mmbiz.qlogo.cn/mmhead/abc/0'],
    ['https://wx.qlogo.cn/mmhead/abc/0', 'https://wx.qlogo.cn/mmhead/abc/0'],
    ['https://thirdwx.qlogo.cn/mmhead/abc/0', 'https://thirdwx.qlogo.cn/mmhead/abc/0'],
    ['https://qpic.cn/legacy/a.png', 'https://qpic.cn/legacy/a.png'],
    ['https://legacy.qpic.cn/legacy/a.png', 'https://legacy.qpic.cn/legacy/a.png'],
    ['http://new-edge.qpic.cn/new/a.png', 'https://new-edge.qpic.cn/new/a.png'],
    ['https://qlogo.cn/legacy/avatar', 'https://qlogo.cn/legacy/avatar'],
    ['//legacy.qlogo.cn/avatar', 'https://legacy.qlogo.cn/avatar'],
  ]) {
    assert.equal(isWechatImageUrl(input), true, input)
    assert.equal(normalizeWechatImageUrl(input), expected, input)
  }

  for (const bad of [
    '', 'not a url', 'javascript:alert(1)', 'data:image/png;base64,AAAA',
    'https://example.com/a.png', 'https://qpic.cn.evil.example/a.png', 'https://evilqpic.cn/a.png',
    'https://notqpic.cn/a.png', 'https://qlogo.cn.evil.example/a.png', 'https://evil.qpic.cn.evil.example/a.png',
    'https://user:pass@mmbiz.qpic.cn/a.png', 'ftp://mmbiz.qpic.cn/a.png',
    'https://mmbiz.qpic.cn@evil.example/a.png', 'https://evil.example/mmbiz.qpic.cn/a.png',
  ]) {
    assert.equal(isWechatImageUrl(bad), false, bad)
    assert.equal(normalizeWechatImageUrl(bad), null, bad)
  }

  assert.equal(wechatImageProxyPath(QPIC), `wechat-image?url=${encodeURIComponent(QPIC)}`)
  assert.equal(
    wechatImageProxyPath('http://new-edge.qpic.cn/a.png'),
    `wechat-image?url=${encodeURIComponent('https://new-edge.qpic.cn/a.png')}`,
  )
  assert.equal(wechatImageProxyPath('https://example.com/a.png'), null)
})

test('WeChat image magic-byte detection ignores declared content type', () => {
  assert.equal(detectWechatImageMime(PNG), 'image/png')
  assert.equal(detectWechatImageMime(new Uint8Array([0xff, 0xd8, 0xff])), 'image/jpeg')
  assert.equal(detectWechatImageMime(new TextEncoder().encode('GIF89a')), 'image/gif')
  assert.equal(detectWechatImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'image/webp')
  assert.equal(detectWechatImageMime(new TextEncoder().encode('<html>not an image</html>')), '')
})

test('fetchWechatImage rejects non-WeChat URLs before network access', async () => {
  let calls = 0
  const fetchImpl = async () => { calls++; return new Response(PNG) }
  await assert.rejects(fetchWechatImage('https://example.com/a.png', fetchImpl), error => error.status === 400 && /qpic/.test(error.message))
  assert.equal(calls, 0)
})

test('fetchWechatImage sends a no-referer request, follows an allow-listed redirect, and sniffs the bytes', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (calls.length === 1) {
      return new Response(null, { status: 302, headers: { location: '//mmbiz.qpic.cn/mmbiz_png/redirected/0' } })
    }
    return new Response(PNG, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  const result = await fetchWechatImage(QPIC, fetchImpl)
  assert.equal(result.mime, 'image/png')
  assert.deepEqual([...result.buffer], [...PNG])
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, QPIC)
  assert.equal(calls[1].url, 'https://mmbiz.qpic.cn/mmbiz_png/redirected/0')
  for (const call of calls) {
    assert.equal(call.init.redirect, 'manual')
    assert.equal(call.init.headers.referer, undefined)
    assert.match(call.init.headers['user-agent'], /Chrome/)
    assert.match(call.init.headers.accept, /image/)
    assert.doesNotMatch(call.init.headers.accept, /avif/i)
  }
})

test('fetchWechatImage refuses redirects off the WeChat image allow-list', async () => {
  const fetchImpl = async () => new Response(null, { status: 302, headers: { location: 'https://example.com/a.png' } })
  await assert.rejects(fetchWechatImage(QPIC, fetchImpl), error => error.status === 502 && /非微信图床/.test(error.message))
})

test('fetchWechatImage accepts qpic/qlogo subdomains outside the Chrome pre-grant list', async () => {
  const calls = []
  const fetchImpl = async url => {
    calls.push(url)
    return new Response(PNG, { status: 200 })
  }
  for (const [input, expected] of [
    ['http://legacy.qpic.cn/legacy/a.png', 'https://legacy.qpic.cn/legacy/a.png'],
    ['https://new-edge.qpic.cn/new/a.png', 'https://new-edge.qpic.cn/new/a.png'],
    ['//legacy.qlogo.cn/avatar', 'https://legacy.qlogo.cn/avatar'],
  ]) {
    const result = await fetchWechatImage(input, fetchImpl)
    assert.equal(result.mime, 'image/png')
    assert.equal(calls.at(-1), expected)
  }
})

test('fetchWechatImage rejects a Chrome-side redirect whose final response URL is outside the allow-list', async () => {
  const response = new Response(PNG, { status: 200 })
  Object.defineProperty(response, 'url', { value: 'https://example.com/a.png' })
  await assert.rejects(fetchWechatImage(QPIC, async () => response), error => error.status === 502 && /非微信图床/.test(error.message))
})

test('fetchWechatImage bounds and validates upstream responses', async () => {
  const respond = (response, url = QPIC) => fetchWechatImage(url, async () => response)
  await assert.rejects(respond(new Response(null, { status: 404 })), error => error.status === 502 && /HTTP 404/.test(error.message))
  await assert.rejects(respond(new Response(null, { status: 200, headers: { 'content-length': String(10 * 1024 * 1024 + 1) } })), error => error.status === 413)
  await assert.rejects(respond(new Response(new Uint8Array(), { status: 200 })), error => error.status === 502 && /空图片/.test(error.message))
  await assert.rejects(respond(new Response('<html>not an image</html>', { status: 200 })), error => error.status === 415)
  await assert.rejects(fetchWechatImage(QPIC, async () => { throw new Error('offline') }), error => error.status === 502 && /下载公众号图片失败/.test(error.message))
})

test('fetchWechatImage preserves Chrome host-permission errors for the UI prompt', async () => {
  const permissionError = Object.assign(new Error('需要授权访问公众平台图床域名'), {
    code: 'HOST_PERMISSION_REQUIRED',
    origin: 'https://mmbiz.qpic.cn/*',
    status: 403,
  })
  await assert.rejects(fetchWechatImage(QPIC, async () => { throw permissionError }), error => (
    error === permissionError && error.code === 'HOST_PERMISSION_REQUIRED' && error.status === 403
  ))

  const res = await handleMediaRequest(`https://example.test/wechat-studio/wechat-image?url=${encodeURIComponent(QPIC)}`, {
    fetchImpl: async () => { throw permissionError },
  })
  assert.equal(res.status, 403)
  assert.match(new TextDecoder().decode(res.body), /需要授权访问/)
})

test('protectWechatImages strips Referer only from WeChat CDN images', () => {
  const makeImg = src => ({ src, getAttribute: name => (name === 'src' ? src : null), referrerPolicy: '' })
  const wechat = [makeImg(QPIC), makeImg('//mmbiz.qpic.cn/mmbiz_png/demo/0'), makeImg('https://legacy.qpic.cn/legacy/a.png')]
  const thirdParty = [makeImg('https://cdn.example.com/a.png')]
  protectWechatImages({ querySelectorAll: selector => (selector === 'img' ? [...wechat, ...thirdParty] : []) })
  assert.deepEqual(wechat.map(img => img.referrerPolicy), ['no-referrer', 'no-referrer', 'no-referrer'])
  assert.equal(thirdParty[0].referrerPolicy, '')
  assert.doesNotThrow(() => protectWechatImages(null))
})

test('wechatReferrerPolicy only targets WeChat CDN image elements', () => {
  assert.equal(wechatReferrerPolicy(QPIC), 'no-referrer')
  assert.equal(wechatReferrerPolicy('//wx.qlogo.cn/mmhead/abc/0'), 'no-referrer')
  assert.equal(wechatReferrerPolicy('https://legacy.qpic.cn/legacy/a.png'), 'no-referrer')
  assert.equal(wechatReferrerPolicy('https://cdn.example.com/a.png'), undefined)
  assert.equal(wechatReferrerPolicy('/wechat-studio/library/file?id=abc'), undefined)
  assert.equal(wechatReferrerPolicy(''), undefined)
})
