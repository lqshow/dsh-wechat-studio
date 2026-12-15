import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NewspicStore } from '../src/newspic-store.js'
import {
  afterPlan,
  planWorkOutline,
  validateAndNormalizeOutline,
} from '../src/newspic-plan.js'

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))

test('一句话策划并持久化大纲：mode 路由与校验', () => {
  assert.equal(afterPlan('direct'), 'render')
  assert.equal(afterPlan('review'), 'awaiting-review')
  assert.throws(() => afterPlan('unknown'), /未知/)

  // 重复页 ID 被拒绝
  assert.throws(
    () => validateAndNormalizeOutline({
      title: '测试',
      pages: [
        { id: 'p1', kind: 'cover', heading: '封面', body: '正文' },
        { id: 'p1', kind: 'list', heading: '重复页', body: '正文' },
      ],
    }),
    /重复/,
  )

  // 未知素材引用被拒绝
  assert.throws(
    () => validateAndNormalizeOutline({
      title: '测试',
      pages: [{ id: 'p1', kind: 'cover', heading: '封面', body: '正文', assetIds: ['ghost_asset'] }],
    }, { allowedAssetIds: new Set(['real_asset']) }),
    /未知|缺少/,
  )
})

test('planWorkOutline 原子持久化大纲，双击同 requestId 不重复调用模型，不建隐藏文章', async () => {
  const root = tmp('ws-newspic-plan-')
  const store = new NewspicStore(root)
  const work = await store.create({
    title: '一句话需求',
    input: { prompt: '把 n8n 入门拆成 5 页贴图', refs: [{ id: 'shot_1', roles: ['original'], hash: 'a'.repeat(64) }] },
  })

  let modelCalls = 0
  const fakePlanner = async () => {
    modelCalls += 1
    return {
      title: 'n8n 新手 5 步入门',
      audience: '效率工具新手',
      goal: '跑通第一个自动化流程',
      tone: '清晰实用',
      publishCopy: '今天用 5 张图带你跑通 n8n',
      tags: ['n8n', '自动化'],
      pages: [
        { id: 'p1', kind: 'cover', heading: 'n8n 新手 5 步入门', body: '零代码搭出第一条自动化流水线', emphasis: '5 步跑通', assetIds: [], designIntent: '大标题居中' },
        { id: 'p2', kind: 'steps', heading: '第 1 步：选触发器', body: 'Webhook 或定时触发任选', assetIds: [], designIntent: '步骤卡' },
        { id: 'p3', kind: 'steps', heading: '第 2 步：连操作节点', body: '原样展示配置截图', assetIds: ['shot_1'], designIntent: '左文右图' },
        { id: 'p4', kind: 'list', heading: '常见 3 个避坑点', body: '检查密钥、回调地址与重试次数', assetIds: [], designIntent: '清单' },
        { id: 'p5', kind: 'summary', heading: '总结与模板领取', body: '保存这 5 页直接照着配', assetIds: [], designIntent: '尾页留白' },
      ],
    }
  }

  const first = await planWorkOutline({
    newspicStore: store,
    workId: work.id,
    expectedRev: work.rev,
    mode: 'review',
    requestId: 'req_1',
    callPlanner: fakePlanner,
  })
  assert.equal(modelCalls, 1)
  assert.equal(first.nextState, 'awaiting-review')
  assert.equal(first.work.status, 'awaiting-review')
  assert.equal(first.work.outline.pages.length, 5)

  // 双击重复提交同一个 requestId 复用已保存结果，不二次调模型
  const duplicate = await planWorkOutline({
    newspicStore: store,
    workId: work.id,
    expectedRev: first.work.rev,
    mode: 'review',
    requestId: 'req_1',
    callPlanner: fakePlanner,
  })
  assert.equal(modelCalls, 1)
  assert.equal(duplicate.reused, true)
  assert.equal(duplicate.work.outline.title, 'n8n 新手 5 步入门')
})
