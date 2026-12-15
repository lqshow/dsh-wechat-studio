import {
  XHS_PERSONAL_TEMPLATE_LIMITS,
  bytes,
  normalizePersonalTemplateSnapshot,
  normalizePersonalTemplateSpec,
} from './xhs-template-shared.js'

const CORE_ROLES = ['cover', 'interior', 'end']
const NON_ESSENTIAL_SLOTS = new Set(['meta', 'footer', 'badge'])

function chooseRedundantExemplarIndex(exemplars = []) {
  if (!exemplars.length) return -1
  const roleCounts = new Map()
  for (const ex of exemplars) roleCounts.set(ex.role, (roleCounts.get(ex.role) || 0) + 1)
  // 1. Drop duplicate-role exemplars from the tail
  for (let i = exemplars.length - 1; i >= 0; i--) {
    if ((roleCounts.get(exemplars[i].role) || 0) > 1) return i
  }
  // 2. Drop quote exemplar before core roles
  const quoteIdx = exemplars.findLastIndex(ex => ex.role === 'quote')
  if (quoteIdx >= 0) return quoteIdx
  // 3. Drop non-interior exemplars (end then cover) before interior
  const endIdx = exemplars.findLastIndex(ex => ex.role === 'end')
  if (endIdx >= 0 && exemplars.length > 1) return endIdx
  const coverIdx = exemplars.findLastIndex(ex => ex.role === 'cover')
  if (coverIdx >= 0 && exemplars.length > 1) return coverIdx
  // 4. Last resort: drop the largest exemplar whole (never slice HTML!)
  let maxIdx = 0
  let maxBytes = -1
  for (let i = 0; i < exemplars.length; i++) {
    const b = bytes(exemplars[i])
    if (b > maxBytes) {
      maxBytes = b
      maxIdx = i
    }
  }
  return maxIdx
}

function chooseRedundantLayoutIndex(layouts = []) {
  if (layouts.length <= 1) return -1
  const roleCounts = new Map()
  const roleImgCounts = new Map()
  for (const l of layouts) {
    roleCounts.set(l.role, (roleCounts.get(l.role) || 0) + 1)
    const imgKey = `${l.role}:${Boolean(l.requiresImage)}`
    roleImgCounts.set(imgKey, (roleImgCounts.get(imgKey) || 0) + 1)
  }
  // 1. Drop layouts that duplicate BOTH role AND requiresImage (keeps no-image + image interior variants!)
  for (let i = layouts.length - 1; i >= 0; i--) {
    const imgKey = `${layouts[i].role}:${Boolean(layouts[i].requiresImage)}`
    if ((roleImgCounts.get(imgKey) || 0) > 1) return i
  }
  // 2. Drop duplicate-role layouts from tail
  for (let i = layouts.length - 1; i >= 0; i--) {
    if ((roleCounts.get(layouts[i].role) || 0) > 1) return i
  }
  // 3. Drop quote layout before core roles
  const quoteIdx = layouts.findLastIndex(l => l.role === 'quote')
  if (quoteIdx >= 0) return quoteIdx
  // 4. Drop non-core if any
  for (let i = layouts.length - 1; i >= 0; i--) {
    if (!CORE_ROLES.includes(layouts[i].role)) return i
  }
  return -1
}

function stripOneNonEssentialRegion(layouts = []) {
  for (let i = layouts.length - 1; i >= 0; i--) {
    const regions = layouts[i]?.regions
    if (!Array.isArray(regions) || regions.length <= 1) continue
    const idx = regions.findLastIndex(r => NON_ESSENTIAL_SLOTS.has(r.slot) || r.optional === true)
    if (idx >= 0) {
      regions.splice(idx, 1)
      return true
    }
  }
  return false
}

function dropLowestPriorityMotif(motifs = []) {
  if (!motifs.length) return false
  const order = { low: 0, medium: 1, high: 2 }
  let dropIdx = motifs.length - 1
  let worstScore = order[motifs[dropIdx]?.confidence] ?? 1
  for (let i = motifs.length - 2; i >= 0; i--) {
    const s = order[motifs[i]?.confidence] ?? 1
    if (s < worstScore) {
      worstScore = s
      dropIdx = i
    }
  }
  motifs.splice(dropIdx, 1)
  return true
}

export function freezeSnapshot(template, compiled, { maxBytes = XHS_PERSONAL_TEMPLATE_LIMITS.maxSnapshotBytes } = {}) {
  const snap = normalizePersonalTemplateSnapshot({
    id: template.id,
    name: template.name,
    revision: template.revision,
    spec: structuredClone(compiled),
  }, { maxBytes })
  if (bytes(snap) > maxBytes) {
    throw Object.assign(new Error('模板快照超出预算'), { status: 400, code: 'template_snapshot_too_large' })
  }
  return snap
}

/**
 * 在生成启动时（尚未获得新稿蓝图页序前）从完整个人模板构建紧凑的 ≤16 KiB 不可变候选快照。
 * 按角色覆盖、图片需求差异与代表性优先保留，不预判未生成页内容，也绝不截断坏 HTML。
 */
export function compilePersonalTemplateSnapshot(templateRecord, {
  maxBytes = XHS_PERSONAL_TEMPLATE_LIMITS.maxSnapshotBytes,
} = {}) {
  if (!templateRecord || typeof templateRecord !== 'object') {
    throw Object.assign(new Error('缺少有效的个人模板记录。'), { status: 400 })
  }
  const baseSpec = normalizePersonalTemplateSpec(templateRecord.spec)
  const working = structuredClone(baseSpec)
  const wrap = () => ({
    id: templateRecord.id,
    name: templateRecord.name,
    revision: templateRecord.revision,
    spec: working,
  })

  // Step 1: Compact duplicate-role/same-requiresImage layouts first if already over budget
  while (bytes(wrap()) > maxBytes) {
    let changed = false

    // 1. Trim low-priority pageCss on exemplars before dropping exemplars whole
    if (Array.isArray(working.exemplars) && working.exemplars.length) {
      const dropExIdx = chooseRedundantExemplarIndex(working.exemplars)
      if (dropExIdx >= 0 && working.exemplars.length > 1) {
        working.exemplars.splice(dropExIdx, 1)
        changed = true
        continue
      }
    }

    // 2. Drop redundant layouts (preserving distinct role + requiresImage coverage)
    if (Array.isArray(working.layouts) && working.layouts.length > 1) {
      const dropLayoutIdx = chooseRedundantLayoutIndex(working.layouts)
      if (dropLayoutIdx >= 0) {
        working.layouts.splice(dropLayoutIdx, 1)
        changed = true
        continue
      }
    }

    // 3. Drop remaining exemplars whole (never slice HTML)
    if (Array.isArray(working.exemplars) && working.exemplars.length > 0) {
      working.exemplars.pop()
      if (!working.exemplars.length) delete working.exemplars
      changed = true
      continue
    }

    // 4. Trim optional / non-essential regions
    if (Array.isArray(working.layouts) && stripOneNonEssentialRegion(working.layouts)) {
      changed = true
      continue
    }

    // 5. Trim lower-confidence motifs, avoid, tags
    if (Array.isArray(working.motifs) && working.motifs.length > 2) {
      dropLowestPriorityMotif(working.motifs)
      changed = true
      continue
    }
    if (Array.isArray(working.avoid) && working.avoid.length > 0) {
      working.avoid.pop()
      if (!working.avoid.length) delete working.avoid
      changed = true
      continue
    }
    if (Array.isArray(working.tags) && working.tags.length > 0) {
      working.tags.pop()
      if (!working.tags.length) delete working.tags
      changed = true
      continue
    }
    if (Array.isArray(working.motifs) && working.motifs.length > 0) {
      dropLowestPriorityMotif(working.motifs)
      if (!working.motifs.length) delete working.motifs
      changed = true
      continue
    }

    if (!changed) break
  }

  return freezeSnapshot(templateRecord, working, { maxBytes })
}
