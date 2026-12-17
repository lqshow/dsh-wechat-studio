import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imageHost, uploadLocalImage as hostUploadLocal } from '../src/image-host.js'
import { placeholderPng } from '../src/wechat.js'
import { transferFeishuImages, uploadInlineImage, uploadLocalImage } from '../src/wechat-image-host.js'

const PNG = placeholderPng(4, 4)
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(12)])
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
