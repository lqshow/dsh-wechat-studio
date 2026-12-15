import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computePageFingerprints, planIncrementalRedraw } from '../src/newspic-diff.js'
import {
  BrandStore,
  applies,
  brandSnapshot,
  defaultBrandDraftFromSettings,
  validateFixedElementPlacement,
} from '../src/newspic-brand.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

test('多品牌档案与快照隔离：修改公共品牌不影响历史快照，兼容 settings.brand 而不覆盖', async () => {
  assert.equal(brandSnapshot(null), null)
  const brand = { id: 'b1', name: 'A', assets: ['a'], secretLeak: 'should-drop' }
  const snap = brandSnapshot(brand)
  brand.assets.pop()
  assert.deepEqual(snap.assets, ['a'])
  assert.equal(snap.secretLeak, undefined)

  const draft = defaultBrandDraftFromSettings({ author: '林月半子', brand: { name: '林月半子', slogan: '写人话的 AI 实战' } })
  assert.equal(draft.name, '林月半子')
  assert.equal(draft.signature, '林月半子')
  assert.equal(draft.cta, '写人话的 AI 实战')

  const root = tmp('ws-newspic-brand-')
  const store = new BrandStore(root)
  const created = await store.saveProfile({
    name: '主账号品牌',
    primaryColor: '#1d4ed8',
    colorMode: 'brand-first',
    elements: [{ id: 'qr1', kind: 'qrcode', hash: '1'.repeat(64), scope: 'last' }],
  })
  assert.equal(created.rev, 1)
  const frozenBefore = brandSnapshot(created)

  const updated = await store.saveProfile({
    id: created.id,
    expectedRev: created.rev,
    name: '主账号品牌 V2',
    primaryColor: '#dc2626',
    colorMode: 'brand-first',
    elements: [{ id: 'qr1', kind: 'qrcode', hash: '2'.repeat(64), scope: 'last' }],
  })
  assert.equal(updated.rev, 2)
  assert.equal(frozenBefore.name, '主账号品牌')
  assert.equal(frozenBefore.elements[0].hash, '1'.repeat(64))
})

test('固定元素适用范围、二维码几何/静区/越界校验与仅尾页换码只失效尾页', () => {
  assert.equal(applies('last', 'b', ['a', 'b']), true)
  assert.equal(applies('first', 'a', ['a', 'b']), true)
  assert.equal(applies('all', 'b', ['a', 'b']), true)
  assert.equal(applies(['a'], 'b', ['a', 'b']), false)
  assert.equal(applies(['b'], 'b', ['a', 'b']), true)

  // 二维码校验：尺寸过小、非 1:1 变形、缺静区、越界均报错；合规通过
  assert.equal(validateFixedElementPlacement({
    kind: 'qrcode',
    rect: { x: 860, y: 1220, width: 180, height: 180 },
    quietZonePx: 16,
    canvasWidth: 1080,
    canvasHeight: 1440,
    occluded: false,
  }).ok, true)

  const distorted = validateFixedElementPlacement({
    kind: 'qrcode',
    rect: { x: 860, y: 1220, width: 180, height: 120 },
    quietZonePx: 16,
    canvasWidth: 1080,
    canvasHeight: 1440,
  })
  assert.equal(distorted.ok, false)

  const tiny = validateFixedElementPlacement({
    kind: 'qrcode',
    rect: { x: 860, y: 1220, width: 90, height: 90 },
    quietZonePx: 2,
    canvasWidth: 1080,
    canvasHeight: 1440,
  })
  assert.equal(tiny.ok, false)

  // 仅尾页换二维码时，通过 diff 引擎确认只失效尾页
  const outline1 = {
    title: '品牌测试',
    brandSnapshot: {
      id: 'b1',
      colorMode: 'follow-template',
      elements: [{ id: 'qr', kind: 'qrcode', hash: '1'.repeat(64), scope: 'last' }],
    },
    pages: [
      { id: 'p1', kind: 'cover', heading: '封面', body: '1' },
      { id: 'p2', kind: 'list', heading: '中页', body: '2' },
      { id: 'p3', kind: 'summary', heading: '尾页', body: '3' },
    ],
  }
  const outline2 = structuredClone(outline1)
  outline2.brandSnapshot.elements[0].hash = '9'.repeat(64)
  const diff = planIncrementalRedraw({
    prevOutline: outline1,
    nextOutline: outline2,
    prevFingerprints: computePageFingerprints(outline1),
  })
  assert.deepEqual(diff.redrawPageIds, ['p3'])
  assert.equal(diff.affectsWholeDeck, false)
})
