import test from 'node:test'
import assert from 'node:assert/strict'
import { buildInsights, enrichRows } from '../src/insights.js'
import {
  splitDuplicateTendencyRows,
  targetRef,
  uniqueTarget,
} from '../src/newspic-insights.js'

test('基础复盘关联与同名冲突：唯一候选自动匹配，同日同名长文与贴图冲突不误绑', () => {
  assert.equal(uniqueTarget(['article:a', 'work:w']), null)
  assert.equal(uniqueTarget(['work:w']), 'work:w')
  assert.equal(targetRef('work', 'w1'), 'work:w1')

  // 同一天同标题出现两行「全部」渠道时拆为两行稳定键，绝不覆写合并
  const split = splitDuplicateTendencyRows([
    { publishedAt: '2026-12-15', title: '同名主题', channel: '全部', reads: 1200, share: 100 },
    { publishedAt: '2026-12-15', title: '同名主题', channel: '朋友圈', reads: 400, share: 33 },
    { publishedAt: '2026-12-15', title: '同名主题', channel: '全部', reads: 3500, share: 100 },
  ])
  assert.equal(split.length, 2)
  assert.notEqual(split[0].key, split[1].key)
  assert.equal(split[0].reads, 1200)
  assert.equal(split[1].reads, 3500)
})

test('同日同名长文与贴图不误绑；手工绑定/解除重导保留；贴图不污染长文维度对比和规则提炼', () => {
  const articles = [
    { id: 'art_1', title: 'AI 工作流实战', publishedAt: '2026-12-15T09:00:00.000Z', hook: 'H1', bannerStyle: 'classic', blocks: [] },
    { id: 'art_2', title: '独立长文A', publishedAt: '2026-12-10T09:00:00.000Z', hook: 'H1', blocks: [] },
  ]
  const workPublications = [
    { id: 'pub_1', workId: 'nw_1', runId: 'run_1', appId: 'wx_A', title: 'AI 工作流实战', publishedAt: '2026-12-15T10:00:00.000Z' },
    { id: 'pub_2', workId: 'nw_2', runId: 'run_2', appId: 'wx_A', title: '纯贴图作品', publishedAt: '2026-12-14T10:00:00.000Z' },
  ]

  const baseState = {
    v: 1,
    tendency: {
      fileName: 'export.xls',
      importedAt: '2026-12-15T12:00:00.000Z',
      window: { from: '2026-12-01', to: '2026-12-15' },
      daily: [{ date: '2026-12-15', reads: 5000, shares: 100 }],
      articles: [
        { key: '2026-12-15|AI 工作流实战', title: 'AI 工作流实战', publishedAt: '2026-12-15', reads: 2000, channels: {} },
        { key: '2026-12-14|纯贴图作品', title: '纯贴图作品', publishedAt: '2026-12-14', reads: 1500, channels: {} },
      ],
    },
    matches: {},
    hooks: {},
    details: [],
    experiments: [],
  }

  // 同日同名同时存在长文和贴图 -> 自动匹配返回未绑并列出两个候选，绝不误绑
  const rows1 = enrichRows(baseState, articles, { workPublications })
  const conflictRow = rows1.find(r => r.title === 'AI 工作流实战')
  assert.equal(conflictRow.matched, false)
  assert.equal(conflictRow.ambiguousCandidates.length, 2)

  // 纯贴图作品唯一命中 work:nw_2
  const workRow = rows1.find(r => r.title === '纯贴图作品')
  assert.equal(workRow.matched, true)
  assert.equal(workRow.targetType, 'work')
  assert.equal(workRow.workId, 'nw_2')

  // 贴图记录不混入长文专属 hook/banner/skin 对比
  const insights = buildInsights(baseState, articles, 'all', { workPublications })
  const hookArticles = insights.compare.hook.flatMap(g => g.articles)
  assert.equal(hookArticles.some(a => a.title === '纯贴图作品'), false)

  // 手工选择与显式解除（null）优先保留
  const manualState = {
    ...baseState,
    matches: {
      '2026-12-15|AI 工作流实战': 'work:nw_1',
      '2026-12-14|纯贴图作品': null,
    },
  }
  const rows2 = enrichRows(manualState, articles, { workPublications })
  assert.equal(rows2.find(r => r.title === 'AI 工作流实战').workId, 'nw_1')
  assert.equal(rows2.find(r => r.title === '纯贴图作品').matched, false)
})
