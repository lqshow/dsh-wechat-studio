import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { runCli } from '../src/cli.js'
import { VideoWorkStore } from '../src/video-work-store.js'

function makeIo(extra = {}) {
  let out = ''
  let err = ''
  return {
    stdout: { write(s) { out += String(s) } },
    stderr: { write(s) { err += String(s) } },
    env: {},
    fetchImpl: async () => { throw new Error('unexpected fetch') },
    ...extra,
    read() { return { out, err } },
  }
}

function makePngBuffer(width = 320, height = 240, rgb = [46, 114, 152]) {
  const png = new PNG({ width, height })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgb[0]
    png.data[i + 1] = rgb[1]
    png.data[i + 2] = rgb[2]
    png.data[i + 3] = 255
  }
  return PNG.sync.write(png)
}

function makeMockCtx(replyText) {
  const reply = typeof replyText === 'function' ? replyText : () => replyText
  return {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-1' }) }
      if (name === 'llm') {
        return {
          async prepareCall(_opts, _sig, cb) {
            const controls = {
              config: {},
              async *stream(req) {
                yield { type: 'text-delta', text: String(reply(req)) }
                yield { type: 'finish', reason: { kind: 'stop' } }
              },
            }
            return typeof cb === 'function' ? cb(controls) : controls
          },
        }
      }
      return null
    },
  }
}

test('derive video <sample.md> --prompt-only --json 输出提示词、模板、预算与真实图片候选', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-video-cli-prompt-'))
  try {
    const imgPath = join(dir, 'bench.png')
    const mdPath = join(dir, 'sample.md')
    await writeFile(imgPath, makePngBuffer())
    await writeFile(mdPath, [
      '# 实测新模型推理速度',
      '',
      '我在个人 M4 Mac 上按默认参数连续跑了 10 次真实任务，其中 7 次一次通过，实测成功率 70%。',
      '',
      '![实测吞吐对比](./bench.png)',
      '',
      '对比上一代模型，同样提示词下延迟降到了 1.4 秒，但复杂多步规划还是需要人工复核。',
      '',
    ].join('\n'), 'utf8')

    const io = makeIo()
    const code = await runCli([
      'derive', 'video', mdPath,
      '--narrative', 'experiment-review',
      '--duration', '60',
      '--aspect', '3:4',
      '--prompt-only',
      '--data-dir', dir,
      '--json',
    ], io)

    assert.equal(code, 0, `expected exit 0, stderr=${io.read().err}, stdout=${io.read().out}`)
    const res = JSON.parse(io.read().out)
    assert.equal(res.ok, true)
    assert.equal(res.promptOnly, true)
    assert.equal(res.narrativeTemplateId, 'experiment-review')
    assert.equal(res.targetDurationSec, 60)
    assert.equal(res.aspectRatio, '3:4')
    assert.equal(typeof res.system, 'string')
    assert.ok(res.system.length > 50)
    assert.equal(typeof res.user, 'string')
    assert.match(res.user, /实测新模型推理速度/)
    assert.ok(Array.isArray(res.availableImages))
    assert.equal(res.availableImages.length, 1)
    assert.equal(res.availableImages[0].id, 'img_01')
    assert.equal(res.availableImages[0].alt, '实测吞吐对比')

    // 非法叙事模板 / 时长 / 画幅返回 USAGE (exit 2)
    const badNarrativeIo = makeIo()
    assert.equal(await runCli(['derive', 'video', mdPath, '--narrative', 'unknown-tpl', '--prompt-only', '--data-dir', dir, '--json'], badNarrativeIo), 2)
    assert.equal(JSON.parse(badNarrativeIo.read().out).code, 'USAGE')

    const badDurationIo = makeIo()
    assert.equal(await runCli(['derive', 'video', mdPath, '--duration', '0', '--prompt-only', '--data-dir', dir, '--json'], badDurationIo), 2)
    assert.equal(JSON.parse(badDurationIo.read().out).code, 'USAGE')

    const badAspectIo = makeIo()
    assert.equal(await runCli(['derive', 'video', mdPath, '--aspect', '21:9', '--prompt-only', '--data-dir', dir, '--json'], badAspectIo), 2)
    assert.equal(JSON.parse(badAspectIo.read().out).code, 'USAGE')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('derive video apply 固化图片素材并独立于原 Markdown 与原 PNG 存活', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-video-cli-apply-'))
  try {
    const srcDir = join(dir, 'external-src')
    const dataDir = join(dir, 'workspace')
    const pngBytes = makePngBuffer(400, 300, [194, 109, 83])
    const imgPath = join(srcDir, 'proof.png')
    const mdPath = join(srcDir, 'sample.md')
    const directorJsonPath = join(dir, 'mock-director.json')

    await writeFile(join(dir, 'keep'), 'ok')
    await import('node:fs/promises').then(fs => fs.mkdir(srcDir, { recursive: true }))
    await writeFile(imgPath, pngBytes)
    await writeFile(mdPath, [
      '# 实测开源模型本地部署',
      '',
      '本次个人实测在默认参数下跑了 10 次代码生成，其中 7 次一次跑通，成功率 70%。',
      '',
      '![终端实测截图](./proof.png)',
      '',
      '如果你日常写脚本，这个速度已经足够顺手。',
      '',
    ].join('\n'), 'utf8')

    // 先拿 prompt-only 拿到真实的 blockId 和 imageId
    const promptIo = makeIo()
    assert.equal(await runCli(['derive', 'video', mdPath, '--prompt-only', '--data-dir', dataDir, '--json'], promptIo), 0)
    const promptRes = JSON.parse(promptIo.read().out)
    const firstBlockId = promptRes.extractedBlocks[0].id
    const imageId = promptRes.availableImages[0].id
    assert.equal(imageId, 'img_01')

    const mockDirector = {
      brief: {
        audience: '开发者与科技读者',
        objective: '展示个人实测数据与真实截图',
        angle: '默认参数 10 次跑通 7 次，实测到底值不值得用',
        narrativeTemplateId: 'experiment-review',
        targetDurationSec: 60,
        mustKeepFacts: ['fact_01'],
        mustUseAssets: [imageId],
        forbiddenClaims: [],
        cta: '评论区聊聊你的实测体验',
      },
      facts: [
        {
          id: 'fact_01',
          claim: '本次个人实测默认参数 10 次跑通 7 次，成功率 70%',
          scopeCondition: '本次个人实测默认参数',
          sourceBlockId: firstBlockId,
          sourceQuote: '本次个人实测在默认参数下跑了 10 次代码生成，其中 7 次一次跑通，成功率 70%。',
          assetIds: [imageId],
          locked: true,
        },
      ],
      scenes: [
        {
          id: 's01',
          templateId: 'hook-hero',
          role: 'hook',
          factIds: ['fact_01'],
          headline: '本次实测 10 次跑通 7 次',
          props: { metric: '70%' },
          lines: [
            { id: 's01_l1', text: '本次实测默认参数 10 次跑通 7 次，成功率 70%。' },
          ],
        },
        {
          id: 's02',
          templateId: 'media-focus',
          role: 'evidence',
          factIds: ['fact_01'],
          headline: '终端实测截图核验',
          props: { mediaRef: imageId, caption: '默认参数实测 10 次 7 次成功（70%）' },
          lines: [
            { id: 's02_l1', text: '看我这次实测截图，10 次里 7 次一次跑通，成功率 70%。' },
          ],
        },
        {
          id: 's03',
          templateId: 'quote-outro',
          role: 'conclusion',
          factIds: [],
          headline: '日常脚本已经足够顺手',
          props: { cta: '评论区聊聊你的实测体验' },
          lines: [
            { id: 's03_l1', text: '如果你日常写脚本，这个速度已经足够顺手。' },
          ],
        },
      ],
    }
    await writeFile(directorJsonPath, JSON.stringify(mockDirector, null, 2), 'utf8')

    const applyIo = makeIo()
    const applyCode = await runCli([
      'derive', 'video', 'apply', mdPath, directorJsonPath,
      '--aspect', '3:4',
      '--data-dir', dataDir,
      '--json',
    ], applyIo)

    assert.equal(applyCode, 0, `expected exit 0, stderr=${applyIo.read().err}, stdout=${applyIo.read().out}`)
    const applied = JSON.parse(applyIo.read().out)
    assert.equal(applied.ok, true)
    assert.match(applied.workId, /^vid_[a-z0-9]{8,32}$/)

    // 验证 project.json 与 index.json 均已持久化
    const projectPath = join(dataDir, 'video_works', applied.workId, 'project.json')
    const indexPath = join(dataDir, 'video_works', 'index.json')
    const project = JSON.parse(await readFile(projectPath, 'utf8'))
    const index = JSON.parse(await readFile(indexPath, 'utf8'))
    assert.equal(project.workId, applied.workId)
    assert.ok(index.items[applied.workId])
    assert.equal(project.assetManifest.original.length, 1)

    const materializedAsset = project.assetManifest.original[0]
    assert.match(materializedAsset.relPath, /^assets\/asset_img_01\.png$/)
    assert.equal(materializedAsset.bytes, pngBytes.byteLength)

    const persistedPngPath = join(dataDir, 'video_works', applied.workId, materializedAsset.relPath)
    const pngStat = await stat(persistedPngPath)
    assert.equal(pngStat.size, pngBytes.byteLength)

    // 场景和事实中的引用已改写为持久化 assetId
    const mediaScene = project.scenes.find(s => s.id === 's02')
    assert.equal(mediaScene.props.mediaRef, materializedAsset.id)

    // 删除原始 sample.md 和原始 proof.png 后，store.resolveAssetPath() 依然完整可用
    await rm(srcDir, { recursive: true, force: true })
    const videoStore = new VideoWorkStore(dataDir)
    const resolved = await videoStore.resolveAssetPath(applied.workId, materializedAsset.id)
    const resolvedBytes = await readFile(resolved.absPath)
    assert.equal(Buffer.compare(resolvedBytes, pngBytes), 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('derive video render --dry-run 阻断未豁免商单禁忌与锁定事实漂移/泛化；waive 放行后改稿自动失效重阻断', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-video-cli-gate-'))
  try {
    const dataDir = join(dir, 'workspace')
    const mdPath = join(dir, 'sponsored.md')
    await writeFile(mdPath, [
      '# 实测云端工作流加速',
      '',
      '本次个人实测在默认参数下跑了 10 次，其中 7 次一次通过，实测成功率 70%。',
      '',
    ].join('\n'), 'utf8')

    const promptIo = makeIo()
    assert.equal(await runCli(['derive', 'video', mdPath, '--prompt-only', '--data-dir', dataDir, '--json'], promptIo), 0)
    const blockId = JSON.parse(promptIo.read().out).extractedBlocks[0].id

    // 1. 商单禁忌场景：s02 命中 taboo "竞品X"
    const tabooDirectorPath = join(dir, 'taboo-director.json')
    await writeFile(tabooDirectorPath, JSON.stringify({
      brief: {
        audience: '开发者',
        objective: '商单实测',
        angle: '云端工作流实测',
        narrativeTemplateId: 'experiment-review',
        targetDurationSec: 30,
        partner: '示例云厂商',
        mustInclude: ['示例云'],
        taboo: ['竞品X'],
      },
      facts: [
        {
          id: 'fact_01',
          claim: '本次个人实测 10 次跑通 7 次，成功率 70%',
          scopeCondition: '本次个人实测默认参数',
          sourceBlockId: blockId,
          sourceQuote: '本次个人实测在默认参数下跑了 10 次，其中 7 次一次通过，实测成功率 70%。',
          assetIds: [],
          locked: true,
        },
      ],
      scenes: [
        {
          id: 's01',
          templateId: 'hook-hero',
          role: 'hook',
          factIds: ['fact_01'],
          headline: '本次实测 10 次里 7 次一次通过',
          lines: [{ id: 's01_l1', text: '示例云本次个人实测 10 次里 7 次一次通过，成功率 70%。' }],
        },
        {
          id: 's02',
          templateId: 'compare-split',
          role: 'comparison',
          factIds: [],
          headline: '和竞品X的部署耗时对比',
          lines: [{ id: 's02_l1', text: '相比竞品X，配置步骤少了一半。' }],
        },
      ],
    }, null, 2), 'utf8')

    const applyIo = makeIo()
    assert.equal(await runCli(['derive', 'video', 'apply', mdPath, tabooDirectorPath, '--data-dir', dataDir, '--json'], applyIo), 0)
    const { workId } = JSON.parse(applyIo.read().out)

    // 未豁免时 --dry-run 返回非零并包含 costEstimate 与 contentGate
    const dryBlockedIo = makeIo()
    const dryBlockedCode = await runCli(['derive', 'video', 'render', workId, '--dry-run', '--data-dir', dataDir, '--json'], dryBlockedIo)
    assert.notEqual(dryBlockedCode, 0)
    const dryBlockedRes = JSON.parse(dryBlockedIo.read().out)
    assert.equal(dryBlockedRes.ok, false)
    assert.ok(dryBlockedRes.costEstimate && typeof dryBlockedRes.costEstimate.totalLines === 'number')
    assert.equal(dryBlockedRes.contentGate.ok, false)
    assert.ok(dryBlockedRes.contentGate.blockers.some(b => b.ruleId === 'sponsored-taboo' && b.sceneId === 's02' && b.matchedText === '竞品X'))

    // 正式 render（非 dry-run）也必须在任何网络 TTS 调用前拦截
    let fetchCalled = false
    const liveBlockedIo = makeIo({
      fetchImpl: async () => { fetchCalled = true; throw new Error('should not fetch') },
    })
    const liveBlockedCode = await runCli(['derive', 'video', 'render', workId, '--data-dir', dataDir, '--json'], liveBlockedIo)
    assert.notEqual(liveBlockedCode, 0)
    assert.equal(fetchCalled, false)

    // waive 缺 reason 报 USAGE (exit 2)
    const badWaiveIo = makeIo()
    assert.equal(await runCli(['derive', 'video', 'waive', workId, '--rule', 'sponsored-taboo', '--scene', 's02', '--match', '竞品X', '--data-dir', dataDir, '--json'], badWaiveIo), 2)

    // 登记带理由的可审计豁免 -> 持久化 qaWaivers[]
    const waiveIo = makeIo()
    const waiveCode = await runCli([
      'derive', 'video', 'waive', workId,
      '--rule', 'sponsored-taboo',
      '--scene', 's02',
      '--match', '竞品X',
      '--reason', '甲方确认',
      '--data-dir', dataDir,
      '--json',
    ], waiveIo)
    assert.equal(waiveCode, 0, `waive failed: ${waiveIo.read().err} ${waiveIo.read().out}`)
    const waiveRes = JSON.parse(waiveIo.read().out)
    assert.equal(waiveRes.ok, true)
    assert.equal(waiveRes.waiver.ruleId, 'sponsored-taboo')
    assert.equal(waiveRes.waiver.sceneId, 's02')
    assert.equal(waiveRes.waiver.reason, '甲方确认')
    assert.ok(waiveRes.waiver.targetHash && waiveRes.waiver.targetHash.length === 64)

    const videoStore = new VideoWorkStore(dataDir)
    const afterWaive = await videoStore.get(workId)
    assert.equal(afterWaive.qaWaivers.length, 1)

    // 豁免后 --dry-run 通过 (exit 0)
    const dryUnblockedIo = makeIo()
    const dryUnblockedCode = await runCli(['derive', 'video', 'render', workId, '--dry-run', '--data-dir', dataDir, '--json'], dryUnblockedIo)
    assert.equal(dryUnblockedCode, 0, `expected unblocked, got: ${dryUnblockedIo.read().out}`)
    const dryUnblockedRes = JSON.parse(dryUnblockedIo.read().out)
    assert.equal(dryUnblockedRes.ok, true)
    assert.equal(dryUnblockedRes.contentGate.ok, true)
    assert.equal(dryUnblockedRes.contentGate.appliedWaivers.length, 1)

    // 随后修改 s02 文案（仍含 竞品X）-> targetHash 变化，旧豁免自动失效并重新阻断！
    await videoStore.update(workId, draft => {
      const s02 = draft.scenes.find(s => s.id === 's02')
      s02.lines[0].text = '改稿后再次提到竞品X，配置依然更快。'
    }, { expectedRev: afterWaive.rev })

    const dryExpiredIo = makeIo()
    const dryExpiredCode = await runCli(['derive', 'video', 'render', workId, '--dry-run', '--data-dir', dataDir, '--json'], dryExpiredIo)
    assert.notEqual(dryExpiredCode, 0)
    const dryExpiredRes = JSON.parse(dryExpiredIo.read().out)
    assert.equal(dryExpiredRes.ok, false)
    assert.equal(dryExpiredRes.contentGate.ok, false)
    assert.equal(dryExpiredRes.contentGate.expiredWaivers.length, 1)
    assert.ok(dryExpiredRes.contentGate.blockers.some(b => b.ruleId === 'sponsored-taboo' && b.sceneId === 's02'))

    // 2. 锁定事实数字漂移 & 范围泛化阻断
    const factDriftDirectorPath = join(dir, 'fact-drift-director.json')
    await writeFile(factDriftDirectorPath, JSON.stringify({
      brief: {
        narrativeTemplateId: 'experiment-review',
        targetDurationSec: 30,
      },
      facts: [
        {
          id: 'fact_01',
          claim: '本次个人实测 10 次跑通 7 次，成功率 70%',
          scopeCondition: '本次个人实测默认参数',
          sourceBlockId: blockId,
          sourceQuote: '本次个人实测在默认参数下跑了 10 次，其中 7 次一次通过，实测成功率 70%。',
          assetIds: [],
          locked: true,
        },
      ],
      scenes: [
        {
          id: 's01',
          templateId: 'hook-hero',
          role: 'hook',
          factIds: ['fact_01'],
          headline: '行业稳定达到 85% 成功率',
          lines: [{ id: 's01_l1', text: '全网稳定达到 85%，几乎一次全过。' }],
        },
      ],
    }, null, 2), 'utf8')

    const applyDriftIo = makeIo()
    assert.equal(await runCli(['derive', 'video', 'apply', mdPath, factDriftDirectorPath, '--data-dir', dataDir, '--json'], applyDriftIo), 0)
    const driftWorkId = JSON.parse(applyDriftIo.read().out).workId

    const dryDriftIo = makeIo()
    const dryDriftCode = await runCli(['derive', 'video', 'render', driftWorkId, '--dry-run', '--data-dir', dataDir, '--json'], dryDriftIo)
    assert.notEqual(dryDriftCode, 0)
    const dryDriftRes = JSON.parse(dryDriftIo.read().out)
    assert.equal(dryDriftRes.ok, false)
    assert.ok(dryDriftRes.contentGate.blockers.some(b => b.ruleId === 'locked-fact-number-drift'))
    assert.ok(dryDriftRes.contentGate.blockers.some(b => b.ruleId === 'locked-fact-scope-generalized'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('derive video 带 mock LLM ctx 可直接生成并固化独立 VideoWork', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-video-cli-gen-'))
  try {
    const imgPath = join(dir, 'chart.png')
    const mdPath = join(dir, 'article.md')
    await writeFile(imgPath, makePngBuffer(200, 200))
    await writeFile(mdPath, '# 自动化工作流实测\n\n本次个人实测用 3 分钟完成了全流程构建。\n\n![流程图](./chart.png)\n', 'utf8')

    const ctx = makeMockCtx(req => {
      const userMsg = req.messages[0].content[0].text
      const jsonMatch = userMsg.slice(userMsg.indexOf('{'))
      const parsed = JSON.parse(jsonMatch)
      const blockId = parsed.blocks[0].id
      const imgId = parsed.availableImages[0].id
      return JSON.stringify({
        brief: {
          audience: '技术人员',
          objective: '复盘自动化流程',
          angle: '3 分钟跑通工作流',
          narrativeTemplateId: 'tutorial-walkthrough',
          targetDurationSec: 45,
          mustKeepFacts: ['fact_01'],
          mustUseAssets: [imgId],
          cta: '试试这个流程',
        },
        facts: [
          {
            id: 'fact_01',
            claim: '本次个人实测 3 分钟完成全流程构建',
            scopeCondition: '本次个人实测',
            sourceBlockId: blockId,
            sourceQuote: '本次个人实测用 3 分钟完成了全流程构建。',
            assetIds: [imgId],
            locked: true,
          },
        ],
        scenes: [
          {
            id: 's01',
            templateId: 'media-focus',
            role: 'hook',
            factIds: ['fact_01'],
            headline: '本次实测 3 分钟跑通',
            props: { mediaRef: imgId },
            lines: [{ id: 's01_l1', text: '本次实测用 3 分钟完成了全流程构建。' }],
          },
        ],
      })
    })

    const io = makeIo({ ctx })
    const code = await runCli([
      'derive', 'video', mdPath,
      '--narrative', 'tutorial-walkthrough',
      '--duration', '45',
      '--aspect', '9:16',
      '--data-dir', dir,
      '--json',
    ], io)

    assert.equal(code, 0, `expected exit 0, got: ${io.read().err} ${io.read().out}`)
    const res = JSON.parse(io.read().out)
    assert.equal(res.ok, true)
    assert.match(res.workId, /^vid_/)
    assert.equal(res.aspectRatio, '9:16')
    assert.equal(res.assetCount, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('derive video 覆盖 --help、stdin 脚本、关联商单袋稿件继承与 --only-scene 参数校验', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-video-cli-edge-'))
  try {
    // --help 返回 0
    const helpIo = makeIo()
    assert.equal(await runCli(['derive', 'video', '--help'], helpIo), 0)
    assert.match(helpIo.read().out, /derive video apply/)
    assert.match(helpIo.read().out, /derive video waive/)
    assert.match(helpIo.read().out, /derive video render/)

    // 创建商单袋 -> 升格为工作区稿件 -> 通过 articleId + stdin '-' 跑 derive video apply
    const bagIo = makeIo()
    assert.equal(await runCli([
      'prep', 'bag', 'create', '商单视频测试',
      '--sponsored',
      '--partner', '云帆科技',
      '--must-include', '专属优惠码YF2026',
      '--taboo', '禁止词Y',
      '--data-dir', dir,
      '--json',
    ], bagIo), 0)
    const bagId = JSON.parse(bagIo.read().out).bag.id

    const srcMd = join(dir, 'sponsored-article.md')
    await writeFile(srcMd, '# 云帆引擎实测体验\n\n本次实测云帆引擎 5 次任务全部跑通。\n', 'utf8')
    const promoteIo = makeIo()
    assert.equal(await runCli([
      'prep', 'bag', 'promote', bagId,
      '--markdown', srcMd,
      '--data-dir', dir,
      '--json',
    ], promoteIo), 0)
    const articleId = JSON.parse(promoteIo.read().out).articleId

    // 通过 articleId + stdin '-' 传入导演脚本（脚本本身未写 taboo，但应自动继承商单袋规则）
    const stdinDirector = JSON.stringify({
      brief: { narrativeTemplateId: 'experiment-review', targetDurationSec: 30 },
      facts: [],
      scenes: [
        {
          id: 's01',
          templateId: 'hook-hero',
          role: 'hook',
          headline: '实测体验来了',
          lines: [{ id: 's01_l1', text: '今天聊聊禁止词Y的对比表现。' }],
        },
        {
          id: 's02',
          templateId: 'quote-outro',
          role: 'conclusion',
          headline: '总结',
          lines: [{ id: 's02_l1', text: '整体体验挺稳。' }],
        },
      ],
    })

    const applyStdinIo = makeIo({ stdin: stdinDirector })
    const applyCode = await runCli(['derive', 'video', 'apply', articleId, '-', '--data-dir', dir, '--json'], applyStdinIo)
    assert.equal(applyCode, 0, `apply stdin failed: ${applyStdinIo.read().err} ${applyStdinIo.read().out}`)
    const { workId } = JSON.parse(applyStdinIo.read().out)

    // 继承的商单禁忌（禁止词Y）与商单必带（云帆引擎）同时触发阻断
    const dryIo = makeIo()
    const dryCode = await runCli(['derive', 'video', 'render', workId, '--dry-run', '--only-scene', 's01', '--data-dir', dir, '--json'], dryIo)
    assert.notEqual(dryCode, 0)
    const dryRes = JSON.parse(dryIo.read().out)
    assert.equal(dryRes.costEstimate.totalLines, 1)
    assert.ok(dryRes.contentGate.blockers.some(b => b.ruleId === 'sponsored-taboo' && b.matchedText === '禁止词Y'))
    assert.ok(dryRes.contentGate.blockers.some(b => b.ruleId === 'sponsored-must-include' && b.matchedText === '专属优惠码YF2026'))

    // 不存在的 --only-scene 返回 USAGE (exit 2)
    const badSceneIo = makeIo()
    assert.equal(await runCli(['derive', 'video', 'render', workId, '--dry-run', '--only-scene', 's99', '--data-dir', dir, '--json'], badSceneIo), 2)
    assert.equal(JSON.parse(badSceneIo.read().out).code, 'USAGE')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
