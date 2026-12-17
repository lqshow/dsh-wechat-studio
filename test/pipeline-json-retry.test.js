import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { normalizeSpec } from '../src/banner.js'
import { Pipeline } from '../src/pipeline.js'
import { Store } from '../src/store.js'

function mockContext(handler) {
  const calls = []
  const llm = {
    prepareCall: async ({ maxTokens, model, provider }) => ({
      config: {},
      async *stream({ system, messages }) {
        const userText = messages[0].content[0].text
        const entry = { maxTokens, model, provider, system, userText }
        calls.push(entry)
        const reply = handler(entry, calls.length - 1)
        if (reply.text) yield { type: 'text-delta', text: reply.text }
        yield { type: 'finish', reason: { kind: reply.finishKind ?? 'stop' } }
      },
    }),
  }
  const services = { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock-thinking' }) } }
  return { ctx: { get: name => services[name] }, calls }
}

test('Pipeline.titles：首次因 max-tokens 截断时自动扩容重试并成功', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ws-titles-retry-'))
  try {
    const store = new Store(dir)
    const article = createArticle({ markdown: '# 原标题\n\n这是一篇测试文章。' })
    await store.update(s => { s.articles.push(article) })
    const { ctx, calls } = mockContext((_entry, idx) => {
      if (idx === 0) return { text: '{"titles":[{"text":"半截', finishKind: 'max-tokens' }
      return {
        text: JSON.stringify({
          titles: [{ text: '完整新标题', hook: 'B' }],
          summary: '一句精简摘要。',
          recommendationReason: '反差更强。',
        }),
        finishKind: 'stop',
      }
    })
    const pipeline = new Pipeline({ ctx, store })
    await pipeline.titles(article.id)
    assert.deepEqual(calls.map(c => c.maxTokens), [6000, 12000])
    assert.match(calls[1].userText, /截断/)
    const updated = (await store.read()).articles.find(a => a.id === article.id)
    assert.equal(updated.titles.length, 1)
    assert.equal(updated.titles[0].text, '完整新标题')
    assert.equal(updated.notice?.error ?? false, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Pipeline.titles：连续截断失败时给出明确截断原因', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ws-titles-fail-'))
  try {
    const store = new Store(dir)
    const article = createArticle({ markdown: '# 原标题\n\n这是一篇测试文章。' })
    await store.update(s => { s.articles.push(article) })
    const { ctx, calls } = mockContext(() => ({ text: '', finishKind: 'length' }))
    const pipeline = new Pipeline({ ctx, store })
    await pipeline.titles(article.id)
    assert.deepEqual(calls.map(c => c.maxTokens), [6000, 12000])
    const updated = (await store.read()).articles.find(a => a.id === article.id)
    assert.equal(updated.notice?.error, true)
    assert.match(updated.notice.text, /出标题失败：模型没有给出可用的标题/)
    assert.match(updated.notice.text, /截断/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Pipeline.banner：首次空输出后扩容重试并兼容数组输出', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ws-banner-retry-'))
  try {
    const store = new Store(dir)
    const article = createArticle({ markdown: '# 标题卡测试\n\n这是一篇测试文章。' })
    article.bannerStyle = 'card'
    await store.update(s => { s.articles.push(article) })
    const { ctx, calls } = mockContext((_entry, idx) => {
      if (idx === 0) return { text: '', finishKind: 'stop' }
      return {
        text: JSON.stringify([
          {
            slug: 'card-demo',
            title: '开头横幅 · 标题卡 · 测试',
            style: 'card',
            card: {
              eyebrow: 'DEMO',
              title1: '第一行标题',
              title2: '第二行标题',
              sub: '简短副标题',
              right: 'steps',
              steps: [{ icon: 'code', label: '步骤一' }, { icon: 'spark', label: '步骤二' }],
              result: '完成',
            },
          },
        ]),
        finishKind: 'stop',
      }
    })
    const pipeline = new Pipeline({ ctx, store })
    await pipeline.banner(article.id)
    assert.deepEqual(calls.slice(0, 2).map(c => c.maxTokens), [6000, 12000])
    const updated = (await store.read()).articles.find(a => a.id === article.id)
    assert.equal(updated.banners?.card?.spec?.style, 'card')
    assert.equal(updated.banners?.card?.spec?.card?.title1, '第一行标题')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('normalizeSpec：兼容数组、外层 spec 包装和平铺字段，且拒绝错误风格', () => {
  const fromArray = normalizeSpec([{ style: 'card', card: { title1: '一', title2: '二', theme: 'blue' } }], 'card')
  assert.equal(fromArray?.style, 'card')
  assert.equal(fromArray?.card?.title1, '一')
  assert.equal(fromArray?.card?.theme, undefined)

  const fromWrapped = normalizeSpec({ spec: { slug: 'ok', card: { title1: '一' } } }, 'card')
  assert.equal(fromWrapped?.slug, 'ok')
  assert.equal(fromWrapped?.card?.title1, '一')

  const fromFlat = normalizeSpec({ slug: 'flat', style: 'card', title1: '一', title2: '二', right: 'steps' }, 'card')
  assert.equal(fromFlat?.slug, 'flat')
  assert.equal(fromFlat?.card?.title1, '一')
  assert.equal(fromFlat?.card?.style, undefined)

  assert.equal(normalizeSpec({ card: {} }, 'poster'), null)
  assert.equal(normalizeSpec({ style: 'card', title1: '一' }, 'poster'), null)
})
