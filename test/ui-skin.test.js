import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { publicSettings, readSettings, updateSettings } from '../src/settings.js'
import { DEFAULT_BRAND } from '../src/settings-shared.js'
import { Store } from '../src/store.js'
import { normalizeUiSkin } from '../src/ui-skin-shared.js'
import { formatColophon, readCachedUiSkin, writeCachedUiSkin } from '../client/ui-skin.js'

test('old and invalid skin values use the editorial default', () => {
  assert.equal(normalizeUiSkin(undefined), 'editorial')
  assert.equal(normalizeUiSkin('unknown'), 'editorial')
  assert.equal(normalizeUiSkin('classic'), 'classic')
})

test('skin cache round trips and tolerates blocked storage', () => {
  const cache = new Map()
  const storage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) }
  assert.equal(readCachedUiSkin(storage), 'editorial')
  writeCachedUiSkin('classic', storage)
  assert.equal(readCachedUiSkin(storage), 'classic')

  const blocked = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('blocked') },
  }
  assert.equal(readCachedUiSkin(blocked), 'editorial')
  assert.doesNotThrow(() => writeCachedUiSkin('classic', blocked))
})

test('colophon uses the trimmed name and omits empty values', () => {
  assert.equal(formatColophon(' 品牌名 '), '品牌名 · 编辑部')
  assert.equal(formatColophon('  '), '')
  assert.equal(formatColophon(null), '')
})

test('skin writes preserve whether the brand author has been explicitly set', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ws-skin-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'settings.json')
  await writeFile(file, JSON.stringify({ uiSkin: 'unknown', brand: { author: DEFAULT_BRAND.author } }))

  const legacy = await readSettings(root)
  assert.equal(legacy.uiSkin, 'editorial')
  assert.equal(legacy.brandAuthorCustom, false)
  await updateSettings(root, { uiSkin: 'classic' })
  const saved = await readSettings(root)
  assert.equal(publicSettings(saved).uiSkin, 'classic')
  assert.equal(saved.brandAuthorCustom, false)

  await updateSettings(root, { brand: { author: DEFAULT_BRAND.author } })
  assert.equal((await readSettings(root)).brandAuthorCustom, true)
  await updateSettings(root, { brand: { author: ' ' } })
  const reset = await readSettings(root)
  assert.equal(reset.brand.author, DEFAULT_BRAND.author)
  assert.equal(reset.brandAuthorCustom, false)
  await assert.rejects(() => updateSettings(root, { uiSkin: 'unknown' }), { status: 400 })
  assert.equal((await readSettings(root)).uiSkin, 'classic')
})

test('a custom legacy brand survives unrelated settings writes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ws-skin-legacy-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'settings.json'), JSON.stringify({ brand: { author: '旧版品牌' } }))
  await updateSettings(root, { uiSkin: 'classic' })
  const saved = await readSettings(root)
  assert.equal(saved.brand.author, '旧版品牌')
  assert.equal(saved.brandAuthorCustom, true)
})

test('state exposes the selected skin and prefers the configured public-account name', async t => {
  const { route } = await import('../src/host.js')
  const root = await mkdtemp(join(tmpdir(), 'ws-colophon-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const deps = { ctx: { get: () => null }, store: new Store(root), pipeline: { job: () => null } }
  async function state() {
    let result
    await route(deps, { url: '/wechat-studio/state', method: 'GET' }, {
      setHeader() {},
      end(value) { result = JSON.parse(value) },
    })
    return result
  }

  assert.equal((await state()).colophonName, '')
  await updateSettings(root, { uiSkin: 'classic', brand: { author: '品牌名' } })
  const saved = await state()
  assert.equal(saved.uiSkin, 'classic')
  assert.equal(saved.colophonName, '品牌名')
  await updateSettings(root, { mp: { name: ' 公众号名 ' } })
  assert.equal((await state()).colophonName, '公众号名')
})

test('editorial chrome exposes the components and both skins provide its shared tokens', async () => {
  const [source, css] = await Promise.all([
    readFile(new URL('../client/editorial-chrome.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../client/styles.css', import.meta.url), 'utf8'),
  ])
  for (const component of ['EditorialMasthead', 'ProofBar', 'ReadinessSeals', 'EditorialColophon']) {
    assert.ok(source.includes(`export function ${component}(`), component)
  }
  assert.ok(source.includes('formatColophon(name)'))
  for (const skin of ['editorial', 'classic']) {
    const block = css.split(`.ws-root[data-ui-skin="${skin}"] {`)[1]?.split('}')[0]
    assert.ok(block, skin)
    for (const token of ['ink3', 'hair', 'cinnabar-soft', 'cinnabar-ring', 'kraft', 'kraft-line', 'rail-on', 'row-hover']) {
      assert.ok(block.includes(`--${token}:`), `${skin}: --${token}`)
    }
  }
})
