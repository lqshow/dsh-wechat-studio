// 模板选择、互斥切换与冻结快照纯模型（对齐个人模板分支 resolveTemplateForGeneration 与 templateSnapshot 契约）。

export const templateMode = choice => (
  choice?.templateId ? 'personal' : choice?.kit ? 'kit' : 'auto'
)

export function selectTemplateOption(current = {}, pick = {}) {
  const next = { ...current }
  if (pick.kind === 'personal') {
    next.templateId = pick.templateId || null
    next.templateRevision = pick.templateRevision ?? null
    next.kit = null
    return next
  }
  if (pick.kind === 'kit') {
    next.kit = pick.kit || null
    next.templateId = null
    next.templateRevision = null
    return next
  }
  next.kit = null
  next.templateId = null
  next.templateRevision = null
  return next
}

export async function freezeTemplateSelection(choice = {}, adapter = null) {
  if (!choice?.templateId) return null
  if (!adapter || typeof adapter.resolveTemplateForGeneration !== 'function') {
    throw Object.assign(new Error('当前未接通个人模板库适配器，无法冻结所选个人模板'), { status: 503 })
  }
  const resolved = await adapter.resolveTemplateForGeneration({
    templateId: choice.templateId,
    templateRevision: choice.templateRevision ?? null,
  })
  return structuredClone(resolved)
}

export function resolveTemplateSnapshotForExport(runOrOutline) {
  return runOrOutline?.templateSnapshot ? structuredClone(runOrOutline.templateSnapshot) : null
}
