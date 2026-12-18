import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { imageHost, uploadLocalImage as hostUploadLocal } from '../src/image-host.js'
import { placeholderPng } from '../src/wechat.js'
import { transferFeishuImages, uploadInlineImage, uploadLocalImage } from '../src/wechat-image-host.js'
import { webpDimensions } from '../src/image-meta.js'

const PNG = placeholderPng(4, 4)
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(12)])
const fixture = name => readFile(new URL(`./fixtures/webp/${name}`, import.meta.url))
const JPEG_DECODER = await import('jpeg-js').then(module => module.default)
const config = (appId, appSecret = 'secret') => ({ appId, appSecret })

test('imageHost 选择公众号图床时要求 AppID 与 AppSecret 均已配置', () => {
  assert.deepEqual(
    imageHost({ imageHost: 'wechat', mp: { appId: 'wx-a', appSecret: 's' } }),
    { kind: 'wechat', config: { appId: 'wx-a', appSecret: 's' } },
  )
  assert.equal(imageHost({ imageHost: 'wechat', mp: { appId: 'wx-a' } }), null)
  assert.equal(imageHost({ imageHost: 'wechat', mp: { appSecret: 's' } }), null)
  assert.equal(imageHost({ imageHost: 'wechat', cloudinary: { cloudName: 'c', apiKey: 'k', apiSecret: 's' } }), null)
})

test('公众号图床上传本地图片：先换 token，再走 uploadimg，返回 https 微信地址', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    const target = String(url)
    calls.push(target)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-local' })
    if (target.includes('/cgi-bin/media/uploadimg')) {
      assert.equal(init.method, 'POST')
      assert.ok(target.includes('access_token=tok-local'))
      return Response.json({ url: 'http://mmbiz.qpic.cn/mmbiz_png/uploaded/0?from=appmsg' })
    }
    assert.fail(`unexpected request: ${target}`)
  }
  const out = await hostUploadLocal(PNG, imageHost({ imageHost: 'wechat', mp: { appId: 'wx-local', appSecret: 'secret' } }), fetchImpl)
  assert.equal(out, 'https://mmbiz.qpic.cn/mmbiz_png/uploaded/0?from=appmsg')
  assert.equal(calls.filter(url => url.includes('/cgi-bin/token')).length, 1)
  assert.equal(calls.filter(url => url.includes('/cgi-bin/media/uploadimg')).length, 1)
})

test('公众号图床兼容历史或新增的 qpic/qlogo 子域，并把 uploadimg 返回的 http 地址升为 https', async () => {
  let uploads = 0
  const fetchImpl = async url => {
    if (String(url).includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-subdomain' })
    uploads++
    assert.ok(String(url).includes('/cgi-bin/media/uploadimg'))
    return Response.json({
      url: uploads === 1
        ? 'http://legacy.qpic.cn/mmbiz_png/future/0?from=appmsg'
        : 'https://future.qlogo.cn/mmhead/account/0',
    })
  }
  assert.equal(
    await uploadInlineImage(PNG, config('wx-subdomain'), undefined, fetchImpl),
    'https://legacy.qpic.cn/mmbiz_png/future/0?from=appmsg',
  )
  assert.equal(
    await uploadInlineImage(PNG, config('wx-subdomain'), undefined, fetchImpl),
    'https://future.qlogo.cn/mmhead/account/0',
  )
  assert.equal(uploads, 2)
})

test('公众号图床缓存 token，重复上传不重复换 token', async () => {
  let tokenCalls = 0
  let uploadCalls = 0
  const fetchImpl = async url => {
    if (String(url).includes('/cgi-bin/token')) {
      tokenCalls++
      return Response.json({ access_token: 'tok-cache' })
    }
    uploadCalls++
    return Response.json({ url: `https://mmbiz.qpic.cn/mmbiz_png/cached-${uploadCalls}` })
  }
  const cfg = config('wx-cache')
  assert.equal(await uploadInlineImage(PNG, cfg, undefined, fetchImpl), 'https://mmbiz.qpic.cn/mmbiz_png/cached-1')
  assert.equal(await uploadInlineImage(PNG, cfg, undefined, fetchImpl), 'https://mmbiz.qpic.cn/mmbiz_png/cached-2')
  assert.equal(tokenCalls, 1)
  assert.equal(uploadCalls, 2)
})

test('公众号图床遇到 40001 会清缓存、重新换 token 并重试一次', async () => {
  let tokenCalls = 0
  let uploadCalls = 0
  const uploadTokens = []
  const fetchImpl = async url => {
    if (String(url).includes('/cgi-bin/token')) {
      tokenCalls++
      return Response.json({ access_token: `tok-retry-${tokenCalls}` })
    }
    uploadCalls++
    uploadTokens.push(new URL(String(url)).searchParams.get('access_token'))
    if (uploadCalls === 1) return Response.json({ errcode: 40001, errmsg: 'invalid credential' })
    return Response.json({ url: 'https://mmbiz.qpic.cn/mmbiz_png/retry' })
  }
  const out = await uploadInlineImage(PNG, config('wx-retry'), undefined, fetchImpl)
  assert.equal(out, 'https://mmbiz.qpic.cn/mmbiz_png/retry')
  assert.equal(tokenCalls, 2)
  assert.deepEqual(uploadTokens, ['tok-retry-1', 'tok-retry-2'])
})

test('GIF 走永久素材接口，普通图片仍走 uploadimg', async () => {
  const paths = []
  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-gif' })
    paths.push(target)
    if (target.includes('/cgi-bin/material/add_material')) {
      assert.ok(target.includes('type=image'))
      return Response.json({ media_id: 'gif-media', url: 'https://mmbiz.qpic.cn/mmbiz_gif/gif' })
    }
    return Response.json({ url: 'https://mmbiz.qpic.cn/mmbiz_png/normal' })
  }
  const cfg = config('wx-gif')
  assert.equal(await uploadLocalImage(GIF, cfg, fetchImpl), 'https://mmbiz.qpic.cn/mmbiz_gif/gif')
  assert.equal(await uploadLocalImage(PNG, cfg, fetchImpl), 'https://mmbiz.qpic.cn/mmbiz_png/normal')
  assert.ok(paths.some(url => url.includes('/cgi-bin/material/add_material')))
  assert.ok(paths.some(url => url.includes('/cgi-bin/media/uploadimg')))
})

test('公众号图床拒绝非微信图床域名与未配置凭证', async () => {
  const fetchImpl = async url => {
    if (String(url).includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-bad-url' })
    return Response.json({ url: 'https://evil.example/image.png' })
  }
  await assert.rejects(uploadInlineImage(PNG, config('wx-bad-url'), undefined, fetchImpl), /可用的图片地址/)
  await assert.rejects(uploadInlineImage(PNG, {}, undefined, async () => assert.fail('不应请求')), error => (
    error.status === 400 && /公众号凭证/.test(error.message)
  ))
})

test('飞书图片转存到公众号图床：单张失败不影响其余图片', async () => {
  const done = new Map()
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target === 'https://feishu.test/ok.png') return new Response(PNG, { headers: { 'content-type': 'image/png' } })
    if (target === 'https://feishu.test/bad.png') return new Response('nope', { status: 404 })
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-feishu' })
    if (target.includes('/cgi-bin/media/uploadimg')) {
      assert.equal(init.method, 'POST')
      return Response.json({ url: 'https://mmbiz.qpic.cn/mmbiz_png/feishu' })
    }
    assert.fail(`unexpected request: ${target}`)
  }
  const error = await transferFeishuImages(
    ['https://feishu.test/ok.png', 'https://feishu.test/bad.png'],
    config('wx-feishu'),
    (url, result) => done.set(url, result),
    fetchImpl,
  )
  assert.equal(done.get('https://feishu.test/ok.png'), 'https://mmbiz.qpic.cn/mmbiz_png/feishu')
  assert.equal(done.get('https://feishu.test/bad.png'), undefined)
  assert.match(error, /第 2 张飞书图片转存失败：.*404/)
})

test('静态 WebP 会转成 JPEG 上传：透明处铺白，不把 WebP 交给 uploadimg', async () => {
  const alpha = await fixture('alpha-red-half.webp')
  const uploads = []
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-webp' })
    if (target.includes('/cgi-bin/media/uploadimg')) {
      const file = init.body.get('media')
      uploads.push({ type: file.type, name: file.name, bytes: Buffer.from(await file.arrayBuffer()) })
      return Response.json({ url: 'https://mmbiz.qpic.cn/mmbiz_jpg/converted/0?from=appmsg' })
    }
    assert.fail(`unexpected request: ${target}`)
  }
  const out = await uploadLocalImage(alpha, config('wx-webp'), fetchImpl)
  assert.equal(out, 'https://mmbiz.qpic.cn/mmbiz_jpg/converted/0?from=appmsg')
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].type, 'image/jpeg')
  assert.equal(uploads[0].name, 'img.jpg')
  assert.ok(uploads[0].bytes.length < 1_000_000)
  const decoded = JPEG_DECODER.decode(uploads[0].bytes, { useTArray: true })
  assert.equal(decoded.width, 64)
  assert.equal(decoded.height, 64)
  // 原图是半透明红；铺白后红通道约 255，绿蓝约 127（允许 JPEG 压缩误差）。
  assert.ok(decoded.data[0] > 235)
  assert.ok(decoded.data[1] > 100 && decoded.data[1] < 160)
  assert.ok(decoded.data[2] > 100 && decoded.data[2] < 160)
})

test('动态 WebP、损坏 WebP 与超限 GIF 在本地拒绝，且 status 为 400', async () => {
  let uploads = 0
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-reject' })
    uploads++
    return Response.json({ url: 'https://mmbiz.qpic.cn/should-not-happen' })
  }
  const cfg = config('wx-reject')
  await assert.rejects(uploadLocalImage(await fixture('animated.webp'), cfg, fetchImpl), error => (
    error.status === 400 && /动态 WebP/.test(error.message)
  ))
  await assert.rejects(uploadLocalImage(Buffer.from('RIFF0000WEBPVP8 '), cfg, fetchImpl), error => (
    error.status === 400 && /WebP/.test(error.message)
  ))
  const hugeGif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(10_000_000 - 5)])
  await assert.rejects(uploadLocalImage(hugeGif, cfg, fetchImpl), error => (
    error.status === 400 && /GIF.*10 MB/.test(error.message)
  ))
  assert.equal(uploads, 0, '被拒绝的格式不应调用微信上传接口')
})

test('本地图片为空时给出准确提示', async () => {
  await assert.rejects(uploadLocalImage(Buffer.alloc(0), config('wx-empty'), async () => {
    assert.fail('空文件不应请求网络')
  }), error => error.status === 400 && /为空/.test(error.message))
})

test('WebP 尺寸解析拒绝截断/错误文件头，并支持 4096×3072 边界', () => {
  const vp8x = (width, height) => {
    const b = Buffer.alloc(30)
    b.write('RIFF', 0, 'ascii')
    b.writeUInt32LE(22, 4)
    b.write('WEBP', 8, 'ascii')
    b.write('VP8X', 12, 'ascii')
    b.writeUInt32LE(10, 16)
    b[20] = 0
    b.writeUIntLE(width - 1, 24, 3)
    b.writeUIntLE(height - 1, 27, 3)
    return b
  }
  assert.deepEqual(webpDimensions(vp8x(4096, 3072)), { format: 'webp', width: 4096, height: 3072, animated: false })
  assert.equal(webpDimensions(vp8x(4096, 3072).subarray(0, 29)), null)

  const vp8l = Buffer.alloc(25)
  vp8l.write('RIFF', 0, 'ascii')
  vp8l.writeUInt32LE(17, 4)
  vp8l.write('WEBP', 8, 'ascii')
  vp8l.write('VP8L', 12, 'ascii')
  vp8l.writeUInt32LE(5, 16)
  vp8l[20] = 0x2f
  vp8l.writeUInt32LE((64 - 1) | ((48 - 1) << 14), 21)
  assert.deepEqual(webpDimensions(vp8l), { format: 'webp', width: 64, height: 48, animated: false })
  assert.equal(webpDimensions(vp8l.subarray(0, 24)), null)
})

test('恰好 10,000,000 字节的 GIF 可以通过本地预检', async () => {
  const maxGif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(10_000_000 - 6)])
  let uploads = 0
  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok-gif-limit' })
    if (target.includes('/cgi-bin/material/add_material')) {
      uploads++
      return Response.json({ media_id: 'gif-limit', url: 'https://mmbiz.qpic.cn/mmbiz_gif/limit' })
    }
    assert.fail(`unexpected request: ${target}`)
  }
  assert.equal(await uploadLocalImage(maxGif, config('wx-gif-limit'), fetchImpl), 'https://mmbiz.qpic.cn/mmbiz_gif/limit')
  assert.equal(uploads, 1)
})
