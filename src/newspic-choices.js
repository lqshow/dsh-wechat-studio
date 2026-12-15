// 独立贴图生成选择冻结：作品输入里的个人模板 / 内置风格 / 品牌，在策划时解析成快照写进大纲，
// 之后的逐页设计、导出只读快照，模板库或品牌库再变化也不影响这套作品。
import { BrandStore, brandSnapshot } from './newspic-brand.js'
import { resolveTemplateForGeneration, touchPersonalTemplateLastUsed } from './xhs-personal-templates.js'
import { compilePersonalTemplateSnapshot } from './xhs-template-compile.js'
import { XHS_DESIGN_STYLE_OPTIONS } from './xhs-style-kits.js'

/** 由服务端冻结、客户端改大纲时不可覆盖的字段。 */
export const FROZEN_OUTLINE_KEYS = Object.freeze(['templateId', 'templateRevision', 'templateSnapshot', 'kit', 'brandId', 'brandSnapshot'])

export async function freezeGenerationChoices(root, input = {}) {
  const templateId = String(input?.templateId ?? '').trim()
  let template = null
  if (templateId) {
    const record = await resolveTemplateForGeneration(root, { templateId, templateRevision: input.templateRevision ?? null })
    template = { id: templateId, revision: record.revision, snapshot: compilePersonalTemplateSnapshot(record) }
    await touchPersonalTemplateLastUsed(root, templateId).catch(() => {})
  }
  const kitId = String(input?.kit ?? input?.style ?? '').trim().toLowerCase()
  const kit = !template && kitId !== 'auto' && XHS_DESIGN_STYLE_OPTIONS.some(o => o.id === kitId) ? kitId : null
  let brand = null
  if (input?.useBrand !== false && input?.brandId) {
    const profile = await new BrandStore(root).get(input.brandId)
    if (!profile) {
      throw Object.assign(new Error('所选品牌已被删除，请重新选择品牌或关闭品牌'), { status: 404, code: 'BRAND_NOT_FOUND' })
    }
    brand = brandSnapshot(profile)
  }
  return {
    templateId: template?.id ?? null,
    templateRevision: template?.revision ?? null,
    templateSnapshot: template?.snapshot ?? null,
    kit,
    brandId: brand?.id ?? null,
    brandSnapshot: brand,
  }
}
