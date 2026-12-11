import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSecretStore, DEFAULT_SETTINGS, hasCloudinary, hasMp, normalizeSettings, SECRET_IDS, toPersisted } from '../obsidian/settings.js'

test('normalizeSettings fills defaults from nothing', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS)
  assert.deepEqual(normalizeSettings({ brand: { author: '我' } }).brand, { author: '我', slogan: '' })
})

test('normalizeSettings falls back on invalid style/theme', () => {
  const s = normalizeSettings({ style: 'bogus', theme: 42, cloudinary: 'x' })
  assert.equal(s.style, 'std')
  assert.equal(s.theme, 'orange')
  assert.deepEqual(s.cloudinary, DEFAULT_SETTINGS.cloudinary)
  assert.equal(normalizeSettings({ style: 'neo', theme: 'rose' }).theme, 'rose')
})

test('normalizeSettings keeps newest 500 upload cache entries', () => {
  const cache = Object.fromEntries(Array.from({ length: 510 }, (_, i) => [`h${i}`, `https://res.cloudinary.com/u${i}`]))
  const kept = Object.keys(normalizeSettings({ uploadCache: cache }).uploadCache)
  assert.equal(kept.length, 500)
  assert.equal(kept[0], 'h10')
  assert.equal(kept.at(-1), 'h509')
})

test('hasCloudinary / hasMp require every field non-blank', () => {
  assert.equal(hasCloudinary({ cloudinary: { cloudName: 'a', apiKey: 'b', apiSecret: 'c' } }), true)
  assert.equal(hasCloudinary({ cloudinary: { cloudName: 'a', apiKey: ' ', apiSecret: 'c' } }), false)
  assert.equal(hasMp({ mp: { appId: 'wx', appSecret: 's', author: '' } }), true)
  assert.equal(hasMp({ mp: { appId: 'wx', appSecret: '  ' } }), false)
})

test('toPersisted strips secrets', () => {
  const s = normalizeSettings({ cloudinary: { cloudName: 'a', apiKey: 'b', apiSecret: 'SECRET' }, mp: { appId: 'wx', appSecret: 'MPSECRET' } })
  const out = JSON.stringify(toPersisted(s))
  assert.ok(!out.includes('SECRET'))
  assert.equal(s.cloudinary.apiSecret, 'SECRET')
})

test('createSecretStore without secretStorage falls back to plugin data', async () => {
  let saved = 0
  const plugin = { settings: normalizeSettings({}), saveSettings: async () => { saved++ } }
  const store = createSecretStore({}, plugin)
  assert.equal(store.kind, 'data')
  await store.set('mp.appSecret', 'abc')
  assert.equal(await store.get('mp.appSecret'), 'abc')
  assert.equal(await store.get('cloudinary.apiSecret'), '')
  assert.equal(saved, 1)
})

test('createSecretStore uses app.secretStorage with valid ids', async () => {
  const kept = new Map()
  const app = { secretStorage: { setSecret: (id, v) => { assert.match(id, /^[a-z0-9-]+$/); kept.set(id, v) }, getSecret: id => kept.get(id) ?? null } }
  const store = createSecretStore(app, { settings: normalizeSettings({}) })
  assert.equal(store.kind, 'keychain')
  await store.set('cloudinary.apiSecret', 'xyz')
  assert.equal(await store.get('cloudinary.apiSecret'), 'xyz')
  assert.equal(kept.get(SECRET_IDS['cloudinary.apiSecret']), 'xyz')
  assert.equal(await store.get('mp.appSecret'), '')
})
