import test from 'node:test'
import assert from 'node:assert/strict'
import {
  freezeTemplateSelection,
  resolveTemplateSnapshotForExport,
  selectTemplateOption,
  templateMode,
} from '../client/newspic-template-model.js'

test('模板陈列、显式选择与版本冻结', async () => {
  assert.equal(templateMode({ templateId: 'xpt_1', kit: 'ink' }), 'personal')
  assert.equal(templateMode({ kit: 'ink' }), 'kit')
  assert.equal(templateMode({}), 'auto')

  // 切换互斥选项自动清空另一项
  const pickedPersonal = selectTemplateOption({ kit: 'ink' }, { kind: 'personal', templateId: 'xpt_1', templateRevision: 2 })
  assert.equal(pickedPersonal.templateId, 'xpt_1')
  assert.equal(pickedPersonal.kit, null)

  const pickedKit = selectTemplateOption(pickedPersonal, { kind: 'kit', kit: 'magazine' })
  assert.equal(pickedKit.kit, 'magazine')
  assert.equal(pickedKit.templateId, null)

  // 服务端按 resolveTemplateForGeneration 契约冻结快照；删除或修订冲突报 409/404，绝不静默换风格
  const adapter = {
    async resolveTemplateForGeneration({ templateId, templateRevision }) {
      if (templateId === 'xpt_deleted') {
        throw Object.assign(new Error('所选个人模板已删除，请重新选择'), { status: 404 })
      }
      if (templateRevision !== 3) {
        throw Object.assign(new Error('模板已更新到新版本，请确认后重新选择'), { status: 409 })
      }
      return { templateId, revision: 3, name: '我的杂志', tokens: { bg: '#faf8f5' } }
    },
  }

  const frozen = await freezeTemplateSelection({ templateId: 'xpt_1', templateRevision: 3 }, adapter)
  assert.equal(frozen.templateId, 'xpt_1')
  assert.equal(frozen.revision, 3)

  await assert.rejects(() => freezeTemplateSelection({ templateId: 'xpt_deleted', templateRevision: 1 }, adapter), { status: 404 })
  await assert.rejects(() => freezeTemplateSelection({ templateId: 'xpt_1', templateRevision: 1 }, adapter), { status: 409 })

  // 离线导出直接读取版本冻结的快照，绝不再请求已删除模板
  const exported = resolveTemplateSnapshotForExport({ templateSnapshot: frozen })
  assert.deepEqual(exported, frozen)
})
