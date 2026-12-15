import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { storeNewspicAsset } from '../src/newspic-assets.js'
import {
  buildNewspicPromptChannels,
  factIds,
  inlineNewspicAssetsInHtml,
  pageAssets,
  resolveTrustedOriginalSlot,
} from '../src/newspic-input.js'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)

test('分离内容事实、视觉参考与真实图片：纯风格参考图绝不进入事实通道，凭证不泄露', () => {
  assert.deepEqual(factIds([{ id: 'a', roles: ['style'] }, { id: 'b', roles: ['content', 'original'] }]), ['b'])

  const channels = buildNewspicPromptChannels({
    prompt: '参考海报风格，第 3 页放操作截图',
    refs: [
      { id: 'style_1', roles: ['style'], extractedText: '海报上写的999元促销', hash: '1'.repeat(64) },
      { id: 'shot_1', roles: ['content', 'original'], extractedText: '真实报错：ECONNREFUSED', hash: '2'.repeat(64), pageHint: 3 },
      { id: 'qr_1', roles: ['fixed'], hash: '3'.repeat(64), pageHint: 'last' },
      { id: 'unparsed_1', roles: ['content'], extractedText: '', parseError: 'OCR 超时', hash: '4'.repeat(64) },
    ],
    credentials: { appSecret: 'TOP_SECRET_KEY_123' },
  })

  assert.deepEqual(channels.facts.map(f => f.id), ['shot_1'])
  assert.deepEqual(channels.styleRefs.map(s => s.id), ['style_1'])
  assert.deepEqual(channels.originals.map(o => o.id), ['shot_1'])
  assert.deepEqual(channels.fixedElements.map(f => f.id), ['qr_1'])
  assert.equal(channels.warnings.some(w => w.includes('unparsed_1') || w.includes('OCR')), true)

  const serialized = JSON.stringify(channels)
  assert.doesNotMatch(serialized, /TOP_SECRET_KEY_123/)
  // 风格参考图中的文字不混入 facts 通道
  assert.doesNotMatch(JSON.stringify(channels.facts), /999元促销/)
})

test('纯想法模式带不虚构事实规则，超限输入明确报错', () => {
  const ideaOnly = buildNewspicPromptChannels({ prompt: '聊聊为什么 AI 工作流要拆成小步骤', refs: [] })
  assert.equal(ideaOnly.isIdeaOnly, true)
  assert.match(ideaOnly.factGuardrail, /严禁虚构|不得虚构|不捏造/)

  assert.throws(
    () => buildNewspicPromptChannels({ prompt: 'x'.repeat(25000), refs: [], maxChars: 1000 }),
    /超限|过长/,
  )
})

test('可信原图槽位白名单校验与离线导出内联（缺图阻断）', async () => {
  assert.deepEqual(pageAssets(['b', 'a'], new Set(['a', 'b'])), ['b', 'a'])
  assert.throws(() => pageAssets(['c'], new Set()), /缺少/)

  const root = mkdtempSync(join(tmpdir(), 'ws-newspic-inline-'))
  const stored = await storeNewspicAsset(root, TINY_PNG, { filename: 'step3.png' })

  const slot = resolveTrustedOriginalSlot({
    pageId: 'page_3',
    assetId: 'shot_1',
    boundRefs: [{ id: 'shot_1', hash: stored.hash, originalName: 'step3.png', roles: ['original'], crop: { fit: 'contain' } }],
  })
  assert.equal(slot.trustedOriginal, true)
  assert.equal(slot.fit, 'contain')
  assert.equal(slot.src, `/wechat-studio/newspic/assets?hash=${stored.hash}`)

  const html = `<div class="card"><img data-trusted-original="1" data-page-id="page_3" data-asset-id="shot_1" src="${slot.src}" /></div>`
  const inlined = await inlineNewspicAssetsInHtml(html, root)
  assert.match(inlined, /data:image\/png;base64,/)
  assert.doesNotMatch(inlined, /\/wechat-studio\/newspic\/assets/)

  // 缺失素材时必须抛错阻止缺图导出
  const missingHtml = `<img data-trusted-original="1" src="/wechat-studio/newspic/assets?hash=${'f'.repeat(64)}" />`
  await assert.rejects(() => inlineNewspicAssetsInHtml(missingHtml, root), /不存在|缺少/)
})
