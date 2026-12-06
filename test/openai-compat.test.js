import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { COVER_PROVIDERS, INLINE_IMAGE_SIZES, acceptsReferenceImage, modelsFor, providerFormats, providerMeta } from '../src/cover-options.js'
import { normalizeCompatBaseUrl } from '../src/cover.js'
import { hasImageProviderAuth, imageProviderConfig, publicSettings, readSettings, updateSettings } from '../src/settings.js'

const crcTable = (() => {
  const table = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()
const crc32 = buf => {
  let crc = 0xffffffff
  for (const byte of buf) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
export function makePng(width, height) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 2
  const raw = Buffer.alloc((width * 3 + 1) * height)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const tempRoot = () => mkdtempSync(join(tmpdir(), 'ws-compat-'))
const COMPAT = {
  compatBaseUrl: 'https://relay.example.com/v1',
  compatKey: 'sk-compat-secret-9876',
  compatModel: 'Qwen/Qwen-Image',
}

test('openai-compat：提供方注册与参考图能力', () => {
  assert.ok(COVER_PROVIDERS.some(p => p.id === 'openai-compat'))
  assert.deepEqual(modelsFor('openai-compat'), [])
  const meta = providerMeta('openai-compat')
  assert.equal(meta.freeModel, true)
  assert.equal(meta.fixedResolution, true)
  assert.equal(meta.keySetField, 'compatReady')
  assert.equal(meta.keyField, 'compatKey')
  assert.equal(meta.modelField, 'compatModel')
  assert.equal(meta.baseUrlField, 'compatBaseUrl')
  assert.equal(meta.envKey, 'OPENAI_COMPAT_API_KEY')
  assert.equal(meta.baseUrlEnvKey, 'OPENAI_COMPAT_BASE_URL')
  assert.deepEqual(providerFormats('openai-compat'), ['png', 'jpeg'])
  assert.equal(INLINE_IMAGE_SIZES['openai-compat'], '1536x1024')
  assert.equal(acceptsReferenceImage('openai-compat', { compatEdits: false }), false)
  assert.equal(acceptsReferenceImage('openai-compat', {}), false)
  assert.equal(acceptsReferenceImage('openai-compat', { compatEdits: true }), true)
  assert.equal(acceptsReferenceImage('openai', {}), true)
  assert.equal(acceptsReferenceImage('chatgpt-sub', null), true)
})

test('openai-compat：接口地址归一与协议限制', () => {
  assert.equal(normalizeCompatBaseUrl('https://api.siliconflow.cn/v1/'), 'https://api.siliconflow.cn/v1')
  assert.equal(normalizeCompatBaseUrl(' https://relay.example.com/v1/images/generations '), 'https://relay.example.com/v1')
  assert.equal(normalizeCompatBaseUrl('https://relay.example.com/v1/images/edits'), 'https://relay.example.com/v1')
  assert.equal(normalizeCompatBaseUrl('https://relay.example.com'), 'https://relay.example.com')
  assert.equal(normalizeCompatBaseUrl('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1')
  assert.equal(normalizeCompatBaseUrl('http://localhost:3000/v1/'), 'http://localhost:3000/v1')
  assert.equal(normalizeCompatBaseUrl('http://[::1]:3000/v1'), 'http://[::1]:3000/v1')
  for (const bad of ['http://192.168.1.2/v1', 'http://relay.example.com/v1', 'ftp://relay.example.com', 'https://u:p@relay.example.com/v1', 'https://relay.example.com/v1?x=1', 'not a url', '']) {
    assert.throws(() => normalizeCompatBaseUrl(bad), err => err.status === 400, bad)
  }
})

test('openai-compat：设置读写、校验、就绪与公开字段', async () => {
  const root = tempRoot()
  const fresh = await readSettings(root)
  assert.equal(fresh.compatBaseUrl, '')
  assert.equal(fresh.compatModel, '')
  assert.equal(fresh.compatCoverSize, '1536x1024')
  assert.equal(fresh.compatInlineSize, '1536x1024')
  assert.equal(fresh.compatEdits, false)
  assert.equal(fresh.compatExtraBody, '')
  assert.equal(publicSettings(fresh).compatReady, false)

  const saved = await updateSettings(root, {
    ...COMPAT,
    compatBaseUrl: 'https://relay.example.com/v1/images/generations',
    compatModel: '  Qwen/Qwen-Image  ',
    compatCoverSize: '',
    compatInlineSize: '1024x576',
    compatEdits: true,
    compatExtraBody: '{"watermark":false,"extra":{"a":1}}',
    coverProvider: 'openai-compat',
  })
  assert.equal(saved.compatBaseUrl, 'https://relay.example.com/v1')
  assert.equal(saved.compatModel, 'Qwen/Qwen-Image')
  assert.equal(saved.compatCoverSize, '')
  assert.equal(saved.compatInlineSize, '1024x576')
  assert.equal(saved.compatEdits, true)
  assert.equal(saved.coverProvider, 'openai-compat')

  const file = JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))
  assert.deepEqual(file.image['openai-compat'], {
    key: COMPAT.compatKey,
    model: 'Qwen/Qwen-Image',
    baseUrl: 'https://relay.example.com/v1',
    coverSize: '',
    inlineSize: '1024x576',
    edits: true,
    extraBody: '{"watermark":false,"extra":{"a":1}}',
  })
  const reread = await readSettings(root)
  assert.equal(reread.compatInlineSize, '1024x576')
  assert.equal(reread.compatEdits, true)

  const pub = publicSettings(reread)
  assert.equal(pub.compatKeySet, true)
  assert.equal(pub.compatReady, true)
  assert.equal(pub.compatModel, 'Qwen/Qwen-Image')
  assert.equal(pub.compatEdits, true)
  assert.ok(!JSON.stringify(pub).includes(COMPAT.compatKey))

  for (const bad of [
    { compatCoverSize: '1024*576' },
    { compatInlineSize: 'big' },
    { compatExtraBody: '[1]' },
    { compatExtraBody: '"x"' },
    { compatExtraBody: '{bad json' },
    { compatExtraBody: '{"prompt":"a"}' },
    { compatExtraBody: JSON.stringify({ pad: 'x'.repeat(4100) }) },
    { compatBaseUrl: 'http://10.0.0.2/v1' },
    { compatModel: 'm'.repeat(201) },
  ]) {
    await assert.rejects(updateSettings(root, bad), err => err.status === 400, JSON.stringify(bad).slice(0, 60))
  }
  await updateSettings(root, { compatModel: '' })
  assert.equal(publicSettings(await readSettings(root)).compatReady, false)
})

test('openai-compat：hasImageProviderAuth 与 imageProviderConfig', async () => {
  const root = tempRoot()
  const base = { ...COMPAT, compatCoverSize: '1536x1024', compatInlineSize: '', compatEdits: false, compatExtraBody: '{"watermark":false}' }
  assert.equal(await hasImageProviderAuth(root, base, 'openai-compat'), true)
  assert.equal(await hasImageProviderAuth(root, { ...base, compatModel: '' }, 'openai-compat'), false)
  assert.equal(await hasImageProviderAuth(root, { ...base, compatBaseUrl: '' }, 'openai-compat'), false)
  assert.equal(await hasImageProviderAuth(root, { ...base, compatKey: '' }, 'openai-compat'), false)
  assert.equal(await hasImageProviderAuth(root, { ...base, compatKey: '' }, 'openai-compat', { OPENAI_COMPAT_API_KEY: 'sk-env' }), true)
  assert.equal(await hasImageProviderAuth(root, { ...base, compatBaseUrl: '' }, 'openai-compat', { OPENAI_COMPAT_BASE_URL: 'https://env.example.com/v1' }), true)

  assert.deepEqual(imageProviderConfig(base, 'openai-compat'), {
    apiKey: COMPAT.compatKey,
    model: 'Qwen/Qwen-Image',
    baseUrl: 'https://relay.example.com/v1',
    compat: { coverSize: '1536x1024', inlineSize: '', extraBody: { watermark: false }, edits: false },
  })
  const envCfg = imageProviderConfig(base, 'openai-compat', { OPENAI_COMPAT_API_KEY: 'sk-env', OPENAI_COMPAT_BASE_URL: 'https://env.example.com/v1' })
  assert.equal(envCfg.apiKey, 'sk-env')
  assert.equal(envCfg.baseUrl, 'https://env.example.com/v1')
  assert.deepEqual(imageProviderConfig({ arkKey: 'ak', arkModel: 'doubao' }, 'ark'), { apiKey: 'ak', model: 'doubao', baseUrl: '', compat: null })
  assert.deepEqual(imageProviderConfig({ chatgptSubModel: 'gpt-image-2.6-flare' }, 'chatgpt-sub'), { apiKey: '', model: 'gpt-image-2.6-flare', baseUrl: '', compat: null })
})
