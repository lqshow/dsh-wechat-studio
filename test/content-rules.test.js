import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  checkLockedFactIntegrity,
  computeWaiverTargetHash,
  createWaiverRecord,
  evaluateVideoContentGate,
  findComplianceHits,
  findMissingSponsoredMustInclude,
  findSponsoredTabooHits,
  sha256Hex,
} from '../src/content-rules.js'
import { runPreflight } from '../src/preflight.js'
import { createVideoWork } from '../src/video-work-model.js'

const PROMO_URL = ['https:/', 'promo.example', 'pro'].join('/')

function makeBaseWork(overrides = {}) {
  return createVideoWork({
    workId: 'vid_abcd1234',
    title: '工具实测短片',
    facts: [
      {
        id: 'f1',
        claim: '我实测了 10 次，其中 7 次成功',
        scopeCondition: '作者个人环境默认参数 10 次样本',
        sourceBlockId: 'b1',
        sourceBlockHash: 'hash_b1',
        sourceQuote: '我实测了 10 次，其中 7 次成功',
        assetIds: [],
        locked: true,
      },
    ],
    scenes: [
      {
        id: 's01',
        templateId: 'hook',
        role: 'hook',
        factIds: [],
        headline: '开场引入',
        lines: [{ id: 'l1', text: '今天我们来实测一款开发工具。' }],
      },
      {
        id: 's02',
        templateId: 'evidence',
        role: 'evidence',
        factIds: ['f1'],
        headline: '实测数据',
        lines: [{ id: 'l2', text: '我这次实测 10 次，其中 7 次成功。' }],
      },
    ],
    ...overrides,
  })
}

test('1. 商单禁忌阻断视频导出；带理由 qaWaiver 可放行，修改场景文案后 targetHash 失效自动重新阻断', () => {
  const brief = {
    partner: 'Cursor',
    mustInclude: [],
    taboo: ['竞品X'],
  }
  const work = makeBaseWork({
    scenes: [
      {
        id: 's01',
        headline: '开场',
        lines: [{ id: 'l1', text: '今天测一个效率工具。' }],
      },
      {
        id: 's02',
        headline: '对比环节',
        lines: [{ id: 'l2', text: '和竞品X相比，它的补全更顺手。' }],
      },
    ],
  })

  // 未豁免 → 阻断导出
  const blocked = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blockers.length, 1)
  assert.equal(blocked.blockers[0].ruleId, 'sponsored-taboo')
  assert.equal(blocked.blockers[0].sceneId, 's02')
  assert.equal(blocked.blockers[0].matchedText, '竞品X')
  assert.equal(blocked.appliedWaivers.length, 0)
  assert.equal(blocked.expiredWaivers.length, 0)

  // 创建豁免必须有非空 reason
  assert.throws(
    () => createWaiverRecord({ ruleId: 'sponsored-taboo', sceneId: 's02', matchedText: '竞品X', reason: '   ', work }),
    /理由|reason/i,
  )

  // 添加持久化豁免 → 进入 appliedWaivers 且清除 blocker
  const waiver = createWaiverRecord({
    ruleId: 'sponsored-taboo',
    sceneId: 's02',
    matchedText: '竞品X',
    reason: '甲方书面允许',
    work,
  })
  assert.match(waiver.id, /^waiv_/)
  assert.match(waiver.targetHash, /^[0-9a-f]{64}$/)
  assert.equal(waiver.targetHash, computeWaiverTargetHash({ ruleId: 'sponsored-taboo', sceneId: 's02', work }))
  work.qaWaivers.push(waiver)

  const waived = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(waived.ok, true)
  assert.equal(waived.blockers.length, 0)
  assert.equal(waived.appliedWaivers.length, 1)
  assert.equal(waived.appliedWaivers[0].id, waiver.id)
  assert.equal(waived.expiredWaivers.length, 0)

  // 修改无关场景 s01 不影响 s02 的豁免
  work.scenes[0].lines[0].text = '开场换一句说法。'
  const stillWaived = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(stillWaived.ok, true)
  assert.equal(stillWaived.appliedWaivers.length, 1)
  assert.equal(stillWaived.expiredWaivers.length, 0)

  // 修改 s02 口播文案 → targetHash 变化，旧豁免进入 expiredWaivers，导出重新被阻断
  work.scenes[1].lines[0].text = '重新改写后依然提到了竞品X，但措辞变了。'
  const expired = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(expired.ok, false)
  assert.equal(expired.blockers.length, 1)
  assert.equal(expired.blockers[0].ruleId, 'sponsored-taboo')
  assert.equal(expired.blockers[0].sceneId, 's02')
  assert.equal(expired.appliedWaivers.length, 0)
  assert.equal(expired.expiredWaivers.length, 1)
  assert.equal(expired.expiredWaivers[0].id, waiver.id)
})

test('2. 商单必带信息默认阻断（mustIncludeMode=block），切换 mustIncludeMode=warn 时降级为提醒', () => {
  const brief = {
    partner: 'Cursor',
    mustInclude: ['14天Pro兑换码', PROMO_URL],
    taboo: [],
  }
  const work = makeBaseWork()

  const blockRes = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(blockRes.ok, false)
  const blockMust = blockRes.blockers.filter(i => i.ruleId === 'sponsored-must-include')
  assert.equal(blockMust.length, 2)
  assert.deepEqual(blockMust.map(i => i.matchedText), ['14天Pro兑换码', PROMO_URL])

  const warnRes = evaluateVideoContentGate(work, { sponsoredBrief: brief, mustIncludeMode: 'warn' })
  assert.equal(warnRes.ok, true)
  assert.equal(warnRes.blockers.length, 0)
  const warnMust = warnRes.warnings.filter(i => i.ruleId === 'sponsored-must-include')
  assert.equal(warnMust.length, 2)
  assert.equal(warnMust[0].severity, 'warn')

  // 补齐必带信息与链接后通过
  work.scenes[1].lines.push({ id: 'l3', text: `评论区领 14天Pro兑换码，入口见 ${PROMO_URL}` })
  const passRes = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(passRes.ok, true)
  assert.equal(passRes.blockers.length, 0)
})

test('3. 锁定事实数字漂移：10 次中 7 次成功被改写成成功率高达 70% 触发 number-drift 阻断', () => {
  const work = makeBaseWork({
    scenes: [
      {
        id: 's02',
        factIds: ['f1'],
        headline: '实测结论',
        lines: [{ id: 'l2', text: '这款工具成功率高达 70%' }],
      },
    ],
  })

  const issues = checkLockedFactIntegrity(work.facts, work.scenes)
  const drift = issues.find(i => i.kind === 'number-drift')
  assert.ok(drift, '应检测到 number-drift')
  assert.equal(drift.factId, 'f1')
  assert.equal(drift.sceneId, 's02')
  assert.equal(drift.severity, 'block')
  assert.equal(drift.sourceQuote, '我实测了 10 次，其中 7 次成功')
  assert.match(drift.actualText, /70%/)

  const gate = evaluateVideoContentGate(work)
  assert.equal(gate.ok, false)
  assert.ok(gate.blockers.some(b => b.kind === 'number-drift' && b.sceneId === 's02'))
})

test('4. 锁定事实保留数字但泛化范围（去掉个人/样本限定并加入普遍/行业）触发 scope-generalized 阻断', () => {
  const work = makeBaseWork({
    scenes: [
      {
        id: 's02',
        factIds: ['f1'],
        headline: '实测表现',
        lines: [{ id: 'l2', text: '这款工具 10 次里普遍稳定成功 7 次，行业领先' }],
      },
    ],
  })

  const issues = checkLockedFactIntegrity(work.facts, work.scenes)
  assert.equal(issues.some(i => i.kind === 'number-drift'), false, '数字 10 与 7 已保留，不应误报 number-drift')
  const gen = issues.find(i => i.kind === 'scope-generalized')
  assert.ok(gen, '应检测到 scope-generalized')
  assert.equal(gen.factId, 'f1')
  assert.equal(gen.sceneId, 's02')
  assert.equal(gen.severity, 'block')
  assert.equal(gen.scopeCondition, '作者个人环境默认参数 10 次样本')

  const gate = evaluateVideoContentGate(work)
  assert.equal(gate.ok, false)
  assert.ok(gate.blockers.some(b => b.kind === 'scope-generalized' && b.sceneId === 's02'))
})

test('5. 锁定事实同时保留数字与样本范围限定（含中文数字等价）时检查干净通过', () => {
  const work = makeBaseWork({
    scenes: [
      {
        id: 's02',
        factIds: ['f1'],
        headline: '个人实测',
        lines: [{ id: 'l2', text: '我这次实测 10 次，其中 7 次成功' }],
      },
    ],
  })

  assert.deepEqual(checkLockedFactIntegrity(work.facts, work.scenes), [])
  const gate = evaluateVideoContentGate(work)
  assert.equal(gate.ok, true)
  assert.equal(gate.blockers.length, 0)

  // 中文数字表达等价（十次 / 七次）也应通过
  work.scenes[0].lines[0].text = '我这次实测十次，其中七次成功'
  assert.deepEqual(checkLockedFactIntegrity(work.facts, work.scenes), [])
})

test('6. 广告极限词仅产出带 { sceneId, lineId } 的 warn，永不阻断视频导出', () => {
  const work = makeBaseWork({
    scenes: [
      {
        id: 's01',
        factIds: [],
        headline: '开场',
        lines: [
          { id: 'l1', text: '正常句子，没有风险词。' },
          { id: 'l2', text: '号称全网最低价，绝对有效。' },
        ],
      },
    ],
  })

  const gate = evaluateVideoContentGate(work, { customWords: ['禁提词'] })
  assert.equal(gate.ok, true, '广告极限词绝不阻断导出')
  assert.equal(gate.blockers.length, 0)
  const complianceWarns = gate.warnings.filter(w => w.ruleId === 'compliance-word')
  assert.equal(complianceWarns.length, 2)
  assert.deepEqual(complianceWarns.map(w => w.matchedText), ['全网最低', '绝对有效'])
  for (const w of complianceWarns) {
    assert.equal(w.severity, 'warn')
    assert.equal(w.sceneId, 's01')
    assert.equal(w.lineId, 'l2')
  }
})

test('7. 公众号 preflight 仍保持原有 warn 行为；共享函数与纯 JS SHA-256 及零 node: 导入合规', () => {
  // 公众号商单禁忌与必带信息保持 warn、ok=true
  const articleRes = runPreflight(
    {
      title: '测试文章',
      blocks: [{ id: 'b1', text: '这里提到了竞品X，而且转发抽奖。' }],
    },
    {
      sponsoredBrief: { partner: 'Cursor', mustInclude: ['14天Pro兑换码'], taboo: ['竞品X'] },
    },
  )
  assert.equal(articleRes.ok, true)
  assert.equal(articleRes.counts.blocking, 0)
  assert.ok(articleRes.items.some(i => i.id === 'sponsored-taboo' && i.severity === 'warn'))
  assert.ok(articleRes.items.some(i => i.id === 'sponsored-must-include' && i.severity === 'warn'))
  assert.ok(articleRes.items.some(i => i.id === 'compliance-word' && i.severity === 'warn'))

  // 共享底层匹配函数直调测试
  const hits = findComplianceHits('固定尾注：转发抽奖\n正文全网第一且有自定义词', {
    customWords: ['自定义词'],
    fixedLines: ['固定尾注：转发抽奖'],
  })
  assert.deepEqual(hits.builtinHits, ['全网第一'])
  assert.deepEqual(hits.customHits, ['自定义词'])

  assert.deepEqual(
    findSponsoredTabooHits('这里有竞品x', ['https://other.example'], ['竞品X', 'other.example']),
    ['竞品X', 'other.example'],
  )
  assert.deepEqual(
    findMissingSponsoredMustInclude('只有正文', [PROMO_URL], ['14天Pro兑换码', 'promo.example/pro']),
    ['14天Pro兑换码'],
  )

  // line.text 与 line.ttsText 不一致时产出 notice
  const workWithTtsDiff = makeBaseWork({
    scenes: [
      {
        id: 's01',
        headline: '开场',
        lines: [{ id: 'l1', text: '我这次实测 10 次', ttsText: '我这次实测十次' }],
      },
    ],
  })
  const noticeRes = evaluateVideoContentGate(workWithTtsDiff)
  assert.equal(noticeRes.ok, true)
  assert.ok(noticeRes.notices.some(n => n.ruleId === 'tts-text-divergence' && n.sceneId === 's01' && n.lineId === 'l1'))

  // src/content-rules.js 严禁包含任何 node: 导入（保障 Chrome MV3 打包）
  const srcPath = fileURLToPath(new URL('../src/content-rules.js', import.meta.url))
  const srcCode = readFileSync(srcPath, 'utf8')
  assert.doesNotMatch(srcCode, /['"]node:/)

  // 验证纯 JS SHA-256 与 node:crypto 逐字节一致（含空串、边界块长与中文 UTF-8）
  for (const sample of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), '我实测了 10 次，其中 7 次成功 🚀']) {
    assert.equal(sha256Hex(sample), createHash('sha256').update(sample, 'utf8').digest('hex'))
  }

  // 验证 computeWaiverTargetHash 返回合法 64 位 SHA-256 十六进制且与确定性输入绑定
  const h1 = computeWaiverTargetHash({ ruleId: 'sponsored-taboo', sceneId: 's01', work: workWithTtsDiff })
  const h2 = computeWaiverTargetHash({ ruleId: 'sponsored-taboo', sceneId: 's01', work: workWithTtsDiff })
  assert.equal(h1, h2)
  assert.match(h1, /^[0-9a-f]{64}$/)
  assert.notEqual(h1, createHash('sha256').update('').digest('hex'))
})

test('8. 作品级豁免（sponsored-must-include）与锁定事实修改均会触发 targetHash 失效', () => {
  const brief = { partner: 'Cursor', mustInclude: ['14天Pro兑换码'], taboo: [] }
  const work = makeBaseWork()

  const workWaiver = createWaiverRecord({
    ruleId: 'sponsored-must-include',
    sceneId: null,
    matchedText: '14天Pro兑换码',
    reason: '兑换码改放在视频置顶评论区',
    work,
  })
  work.qaWaivers.push(workWaiver)

  const okRes = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.appliedWaivers.length, 1)
  assert.equal(okRes.expiredWaivers.length, 0)

  // 修改任意场景文案都会使作品级豁免过期
  work.scenes[0].lines[0].text = '改过开场白。'
  const expiredRes = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(expiredRes.ok, false)
  assert.equal(expiredRes.appliedWaivers.length, 0)
  assert.equal(expiredRes.expiredWaivers.length, 1)
  assert.equal(expiredRes.blockers.length, 1)
})

test('9. 中文数字解析回归：成语守卫不伤真实数值、十万/十五万/一万亿/百分之 70 正确解析、非比例「成」词组不误报', () => {
  const checkPair = (sourceQuote, sceneText, expectPass = true, label = '') => {
    const facts = [{ id: 'f1', sourceQuote, scopeCondition: '', locked: true }]
    const scenes = [{ id: 's01', factIds: ['f1'], headline: '', lines: [{ id: 'l1', text: sceneText }] }]
    const issues = checkLockedFactIntegrity(facts, scenes)
    if (expectPass) {
      assert.deepEqual(issues, [], `应等价通过（${label}）：${sourceQuote} <=> ${sceneText}`)
    } else {
      assert.ok(issues.some(i => i.kind === 'number-drift'), `应触发 number-drift（${label}）：${sourceQuote} vs ${sceneText}`)
    }
  }

  // Finding 1: 成语守卫不破坏真实数字
  checkPair('提速一点五倍', '提速 1.5 倍', true, '一点五倍')
  checkPair('成绩二十一点五分', '成绩 21.5 分', true, '二十一点五')
  checkPair('日活一千万', '日活 1000 万', true, '一千万')
  checkPair('预算两千万', '预算 2000 万', true, '两千万')
  checkPair('营收两亿三千万', '营收 2.3 亿', true, '两亿三千万')
  checkPair('耗时十分钟', '耗时 10 分钟', true, '十分钟')
  checkPair('耗时二十分', '耗时 20 分钟', true, '二十分')
  checkPair('耗时三十分钟', '耗时 30 分钟', true, '三十分钟')
  checkPair('共一万一千条', '共 11000 条', true, '一万一千')
  checkPair('共一百万一千条', '共 1001000 条', true, '一百万一千')
  // 真实成语仍被忽略，不产生幽灵数字
  checkPair('有一点慢，十分明显，千万别急，万一出错，共测 10 次', '本次测试共 10 次', true, '真实成语忽略')

  // Finding 2: 十万 / 十亿 / 十五万 / 十二亿 / 一万亿 / 二点七万亿 / 百分之 70
  checkPair('样本十万条', '样本 10 万条', true, '十万')
  checkPair('参数十亿', '参数 10 亿', true, '十亿')
  checkPair('用户十五万', '用户 15 万', true, '十五万')
  checkPair('收入十二亿', '收入 12 亿', true, '十二亿')
  checkPair('参数规模一万亿', '参数规模 1 万亿', true, '一万亿')
  checkPair('参数规模二点七万亿', '参数规模 2.7 万亿', true, '二点七万亿')
  checkPair('成功率百分之 70', '成功率 70%', true, '百分之 70')
  // 确保数值不等时仍正确阻断（不是因为漏提取才通过）
  checkPair('参数规模一万亿', '参数规模 1 亿', false, '一万亿 vs 1亿 必须阻断')
  checkPair('用户十五万', '用户 15 人', false, '十五万 vs 15 必须阻断')
  checkPair('成功率百分之 70', '成功率 70 次', false, '百分之 70 vs 70 次 必须阻断')

  // Finding 3: 非比例「成」复合词不注入幽灵 percent:10，真实比例仍生效
  for (const phrase of ['这一成功', '这一成果', '这一成绩', '这一成本', '第一成为', '有一成员', '一成熟', '一成立', '一成长', '一成交', '一成型', '一成品', '一成套', '一成不变']) {
    checkPair(`${phrase}，我实测了 10 次，其中 7 次成功`, '我这次实测 10 次，其中 7 次成功', true, phrase)
  }
  checkPair('我实测七成成功', '我这次实测 70% 成功', true, '七成成功')
  checkPair('我实测三成员工参与', '我这次实测 30% 员工参与', true, '三成员工')
  checkPair('成本降了一成', '成本降了 10%', true, '一成比例')
  checkPair('成本降了一成', '成本降了 20%', false, '一成 vs 20% 必须阻断')
})

test('10. 新版积木 scene.props 画面文案纳入锁定事实范围泛化、极限词警告与数值豁免哈希失效', () => {
  const brief = { partner: 'MiniMax', mustInclude: [], taboo: ['竞品Z'] }
  const work = makeBaseWork({
    scenes: [
      {
        id: 's01',
        templateId: 'hook-hero',
        factIds: ['f1'],
        headline: '我实测 10 次成功 7 次',
        props: {
          hookStyle: '3d-object',
          headlineTop: '实测 10 次成功 7 次',
          headlineAccent: '全网第一，100%碾压所有模型，吊打竞品Z',
          metric: { label: '样本数', from: 0, to: 7, unit: '次' },
        },
        lines: [{ id: 'l1', text: '我这次个人环境实测了 10 次，其中 7 次成功。' }],
      },
    ],
  })

  const gate1 = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(gate1.ok, false)
  // props.headlineAccent 触发锁定事实 scope-generalized 阻断
  assert.ok(
    gate1.blockers.some(b => b.ruleId === 'locked-fact-scope-generalized' && b.sceneId === 's01'),
    'props.headlineAccent 中的无限定全称夸张词必须触发 locked-fact-scope-generalized',
  )
  // props.headlineAccent 同步触发内置极限词警告（不因跳过 props 漏报）
  assert.ok(
    gate1.warnings.some(w => w.ruleId === 'compliance-word' && w.sceneId === 's01'),
    'props.headlineAccent 中的广告极限词必须触发 compliance-word 警告',
  )

  // 修正泛化词后为商单禁忌登记豁免，再仅修改 props.metric.to 数值，豁免必须自动失效
  work.scenes[0].props.headlineAccent = '我个人样本对比竞品Z记录'
  const waiver = createWaiverRecord({
    ruleId: 'sponsored-taboo',
    sceneId: 's01',
    matchedText: '竞品Z',
    reason: '甲方确认允许提及',
    work,
  })
  work.qaWaivers.push(waiver)
  const waivedGate = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(waivedGate.ok, true)

  // 仅修改数值 props.metric.to (7 -> 99)，targetHash 必须变化并使旧豁免过期
  work.scenes[0].props.metric.to = 99
  const afterNumericEdit = evaluateVideoContentGate(work, { sponsoredBrief: brief })
  assert.equal(afterNumericEdit.ok, false)
  assert.equal(afterNumericEdit.appliedWaivers.length, 0)
  assert.equal(afterNumericEdit.expiredWaivers.length, 1)
})
