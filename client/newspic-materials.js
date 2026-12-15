// 独立贴图素材角色与 @ 引用纯模型（零 node: / DOM 依赖）。

export const MATERIAL_ROLES = Object.freeze(['content', 'original', 'style', 'fixed'])

export const roles = ref => {
  if (!ref || typeof ref !== 'object') return []
  const list = ref.manual ?? ref.suggested ?? ref.roles ?? []
  return Array.isArray(list) ? list.filter(r => MATERIAL_ROLES.includes(r)) : []
}

export const refKey = (kind, id) => JSON.stringify([String(kind ?? ''), String(id ?? '')])

export function applyAsyncClassification(refs = [], updates = []) {
  const grouped = new Map()
  for (const update of updates ?? []) {
    if (!update?.refId) continue
    if (!grouped.has(update.refId)) grouped.set(update.refId, [])
    grouped.get(update.refId).push(update)
  }
  return (Array.isArray(refs) ? refs : []).map(ref => {
    const list = grouped.get(ref.id)
    if (!list?.length) return ref
    const next = { ...ref }
    for (const patch of list) {
      // 校验素材摘要一致，防止素材已被替换或删除后晚到结果污染
      if (patch.hash && ref.hash && patch.hash !== ref.hash) continue
      if (Array.isArray(patch.suggested)) {
        next.suggested = patch.suggested.filter(r => MATERIAL_ROLES.includes(r))
      }
      if (typeof patch.extractedText === 'string') {
        next.extractedText = patch.extractedText
      }
      if (typeof patch.parseError === 'string' || patch.parseError === null) {
        next.parseError = patch.parseError
      }
    }
    // 手动角色优先，绝不被异步建议覆盖
    next.roles = roles(next)
    return next
  })
}

export function matchMentionQuery(text, cursor, { composing = false } = {}) {
  if (composing) return null
  const src = String(text ?? '')
  const pos = Math.max(0, Math.min(src.length, Number(cursor) || 0))
  const before = src.slice(0, pos)
  const at = before.lastIndexOf('@')
  if (at === -1) return null
  if (at > 0 && !/[\s，。、；：！？(\[【]/.test(before[at - 1])) return null
  const query = before.slice(at + 1)
  if (/[\s\n]/.test(query)) return null
  return { start: at, end: pos, query }
}

export function searchMentionCandidates({
  query = '',
  attachments = [],
  prepNotes = [],
  articles = [],
  library = [],
  templates = [],
} = {}) {
  const q = String(query ?? '').trim().toLowerCase()
  const match = text => !q || String(text ?? '').toLowerCase().includes(q)
  const out = []

  for (const item of attachments ?? []) {
    const label = item.name || item.originalName || item.id
    if (match(label)) {
      out.push({ kind: 'asset', id: item.id, key: refKey('asset', item.id), label, sourceLabel: '本次附件', hash: item.hash ?? null, thumbnail: item.thumbnail ?? null })
    }
  }
  for (const item of prepNotes ?? []) {
    const label = item.name || item.title || item.text?.slice(0, 24) || item.id
    if (match(label)) {
      out.push({ kind: 'prep', id: item.id, key: refKey('prep', item.id), label, sourceLabel: '备稿' })
    }
  }
  for (const item of articles ?? []) {
    const label = item.title || '未命名文章'
    if (match(label)) {
      out.push({ kind: 'article', id: item.id, key: refKey('article', item.id), label, sourceLabel: '稿面' })
    }
  }
  for (const item of library ?? []) {
    const label = item.title || item.name || item.id
    if (match(label)) {
      out.push({ kind: 'library', id: item.id, key: refKey('library', item.id), label, sourceLabel: '图库', thumbnail: item.thumbnail ?? null })
    }
  }
  for (const item of templates ?? []) {
    const label = item.name || item.id
    if (match(label)) {
      out.push({ kind: 'template', id: item.id, key: refKey('template', item.id), label, sourceLabel: '模板', revision: item.revision ?? null })
    }
  }
  return out
}

export function insertMentionToken(text, range, candidate) {
  const src = String(text ?? '')
  const label = candidate.label || candidate.id
  const inserted = `@${label} `
  const nextText = src.slice(0, range.start) + inserted + src.slice(range.end)
  return {
    text: nextText,
    cursor: range.start + inserted.length,
    token: {
      key: refKey(candidate.kind, candidate.id),
      kind: candidate.kind,
      id: candidate.id,
      label,
      ...(candidate.hash ? { hash: candidate.hash } : {}),
      ...(candidate.revision != null ? { revision: candidate.revision } : {}),
    },
  }
}

export function affectedPagesForAsset(assetId, pages = []) {
  if (!assetId || !Array.isArray(pages)) return []
  return pages.filter(page => Array.isArray(page?.assetIds) && page.assetIds.includes(assetId))
}
