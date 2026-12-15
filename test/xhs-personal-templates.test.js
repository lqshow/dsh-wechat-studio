import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  computePersonalTemplateFingerprint,
  createPersonalTemplate,
  deletePersonalTemplate,
  getPersonalTemplate,
  listPersonalTemplates,
  readPersonalTemplatePreview,
  renamePersonalTemplate,
  resetPersonalTemplateCaches,
} from '../src/xhs-personal-templates.js'
import { renderTemplatePreviews } from '../src/xhs-template-preview.js'

const FIXTURE_URL = new URL('./fixtures/xhs-personal-template.json', import.meta.url)

async function loadFixtureSpec() {
  const raw = JSON.parse(await readFile(FIXTURE_URL, 'utf8'))
  return raw.spec
}

function makeCaptureInput(spec, overrides = {}) {
  return {
    operationId: overrides.operationId ?? 'op_test_001',
    onSourceConflict: overrides.onSourceConflict ?? 'check',
    source: {
      articleId: 'a1',
      runId: 'r6',
      ...(overrides.source || {}),
    },
    extraction: {
      eligiblePages: 7,
      totalPages: 8,
      referencePage: 2,
      ...(overrides.extraction || {}),
    },
    spec: overrides.spec ?? spec,
    previews: overrides.previews ?? renderTemplatePreviews(overrides.spec ?? spec),
  }
}

test('Task 9: 并行双击幂等去重、异载荷同操作ID拒绝、同源改版冲突确认与另存新版', async t => {
  const root = await mkdtemp(join(tmpdir(), 'xhs-pt-'))
  t.after(async () => {
    resetPersonalTemplateCaches(root)
    await rm(root, { recursive: true, force: true })
  })

  const spec = await loadFixtureSpec()
  const payloadA = makeCaptureInput(spec, { operationId: 'op_dbl_1' })
  const payloadB = makeCaptureInput(spec, { operationId: 'op_dbl_2' })

  // 并行双击收藏：串行锁内只创建一条记录，分别返回 201 与 200 且 ID 相同
  const [a, b] = await Promise.all([
    createPersonalTemplate(root, payloadA),
    createPersonalTemplate(root, payloadB),
  ])
  assert.deepEqual([a.status, b.status].sort(), [200, 201])
  assert.equal(a.id, b.id)
  assert.equal([a.created, b.created].filter(Boolean).length, 1)
  assert.equal(a.template.nameCustomized, false)
  assert.match(a.template.id, /^xpt_[0-9a-f]{8,32}$/)
  assert.equal(a.template.extraction.status, 'basic')

  // 同一 operationId 同载荷重放返回 200 且不新建
  const replay = await createPersonalTemplate(root, payloadA)
  assert.equal(replay.status, 200)
  assert.equal(replay.id, a.id)
  assert.equal(replay.created, false)

  // 同一 operationId 复用异载荷拒绝（409）
  const alteredSpec = structuredClone(spec)
  alteredSpec.tweaks.accent = '#224466'
  await assert.rejects(
    () => createPersonalTemplate(root, makeCaptureInput(alteredSpec, { operationId: 'op_dbl_1' })),
    err => err.status === 409,
  )

  // 同一来源画面已变（指纹变化），onSourceConflict='check' 返回 source_modified，不覆盖原模板
  const changed = await createPersonalTemplate(root, makeCaptureInput(alteredSpec, {
    operationId: 'op_changed_check',
    onSourceConflict: 'check',
  }))
  assert.equal(changed.status, 200)
  assert.equal(changed.conflict, 'source_modified')
  assert.equal(changed.created, false)

  // 用户确认另存新版时使用新的 operationId 和 onSourceConflict='create'
  const forked = await createPersonalTemplate(root, makeCaptureInput(alteredSpec, {
    operationId: 'op_changed_create',
    onSourceConflict: 'create',
  }))
  assert.equal(forked.status, 201)
  assert.equal(forked.created, true)
  assert.notEqual(forked.id, a.id)

  const listed = await listPersonalTemplates(root)
  assert.equal(listed.templates.length, 2)
  assert.equal(listed.warnings.length, 0)

  // 指纹排除时间与缩放，相同视觉特征稳定一致
  const fp1 = computePersonalTemplateFingerprint({ spec, referencePage: 2 })
  const fp2 = computePersonalTemplateFingerprint({ spec: structuredClone(spec), referencePage: 2, zoom: 0.35, timestamp: '2026-12-15T00:00:00Z' })
  const fp3 = computePersonalTemplateFingerprint({ spec: alteredSpec, referencePage: 2 })
  assert.equal(fp1, fp2)
  assert.notEqual(fp1, fp3)
})

test('Task 9: 原子暂存故障清理、未提交/坏包/符号链接隔离与缓存重置', async t => {
  const root = await mkdtemp(join(tmpdir(), 'xhs-pt-edge-'))
  const outsideDir = await mkdtemp(join(tmpdir(), 'xhs-pt-outside-'))
  t.after(async () => {
    resetPersonalTemplateCaches(root)
    await rm(root, { recursive: true, force: true })
    await rm(outsideDir, { recursive: true, force: true })
  })

  const spec = await loadFixtureSpec()

  // 注入写入失败：不留半成品目录，也不残留已提交记录
  let writeCount = 0
  const failingFs = {
    ...(await import('node:fs/promises')),
    async writeFile(filePath, ...rest) {
      writeCount += 1
      if (String(filePath).endsWith('template.json')) {
        const err = new Error('disk_full_simulated')
        err.code = 'ENOSPC'
        throw err
      }
      const fsMod = await import('node:fs/promises')
      return fsMod.writeFile(filePath, ...rest)
    },
  }
  await assert.rejects(
    () => createPersonalTemplate(root, makeCaptureInput(spec, { operationId: 'op_fail_write' }), { fs: failingFs }),
    err => err.code === 'ENOSPC',
  )
  assert.ok(writeCount >= 1)
  const afterFail = await listPersonalTemplates(root)
  assert.equal(afterFail.templates.length, 0)
  const dirEntries = await readdir(join(root, 'xhs-templates')).catch(() => [])
  assert.deepEqual(dirEntries.filter(n => n.startsWith('.staging-') || n.startsWith('xpt_')), [])

  // 正常写入一套，再放一个损坏包、一个未提交暂存目录和一个越界符号链接
  const ok = await createPersonalTemplate(root, makeCaptureInput(spec, { operationId: 'op_good_1' }))
  assert.equal(ok.status, 201)

  const templatesDir = join(root, 'xhs-templates')
  await mkdir(join(templatesDir, 'xpt_deadbeef'), { recursive: true })
  await writeFile(join(templatesDir, 'xpt_deadbeef', 'template.json'), '{corrupt json')
  await mkdir(join(templatesDir, '.staging-xpt_11223344-abcd'), { recursive: true })
  await writeFile(join(templatesDir, '.staging-xpt_11223344-abcd', 'preview-end.svg'), '<svg/>')

  await writeFile(join(outsideDir, 'template.json'), JSON.stringify(ok.template))
  await symlink(outsideDir, join(templatesDir, 'xpt_feedface'))

  const scan = await listPersonalTemplates(root)
  assert.equal(scan.templates.length, 1)
  assert.equal(scan.templates[0].id, ok.id)
  assert.ok(scan.warnings.length >= 2, '损坏包与符号链接目录应记录告警而不阻塞正常列表')

  // 越界 ID 或符号链接预览读取直接拒绝
  await assert.rejects(() => getPersonalTemplate(root, '../escape'), err => err.status === 400)
  await assert.rejects(() => readPersonalTemplatePreview(root, 'xpt_feedface', 'end'), err => err.status === 400)

  // 预览读取返回白名单校验后的 SVG，且改名/删除遵守修订冲突保护
  const preview = await readPersonalTemplatePreview(root, ok.id, 'end')
  assert.ok(preview?.svg)
  assert.match(preview.svg, /viewBox="0 0 1080 1440"/)

  const renamed = await renamePersonalTemplate(root, { id: ok.id, name: '我的横卷', expectedRevision: 1 })
  assert.equal(renamed.name, '我的横卷')
  assert.equal(renamed.nameCustomized, true)
  assert.equal(renamed.revision, 2)
  await assert.rejects(
    () => renamePersonalTemplate(root, { id: ok.id, name: '过期改名', expectedRevision: 1 }),
    err => err.status === 409,
  )

  // resetPersonalTemplateCaches 清空内存操作回执
  resetPersonalTemplateCaches(root)
  const deleted = await deletePersonalTemplate(root, { id: ok.id, expectedRevision: 2 })
  assert.equal(deleted.deleted, true)
  assert.equal(await getPersonalTemplate(root, ok.id), null)
})
