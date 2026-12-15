// 贴图复盘关联与同日同名冲突消歧纯模块。

export const normInsightTitle = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()

export const targetRef = (kind, id) => `${kind}:${id}`

export function parseTargetRef(ref) {
  if (ref === null) return { kind: 'unlinked', id: null }
  if (typeof ref !== 'string' || !ref) return null
  if (ref.startsWith('work:')) return { kind: 'work', id: ref.slice(5) }
  if (ref.startsWith('article:')) return { kind: 'article', id: ref.slice(8) }
  // 兼容旧数据：裸字符串视为 articleId
  return { kind: 'article', id: ref }
}

export const uniqueTarget = candidates => (
  Array.isArray(candidates) && candidates.length === 1 ? candidates[0] : null
)

/**
 * 微信「数据趋势」导出不含文章 ID；同一 (publishedAt, title) 若重复出现相同渠道（例如两行「全部」），
 * 拆分为带稳定出现序号的独立行，防止同日同名长文与贴图数据相互覆盖。
 * 普通不重复行保持原有 `${publishedAt}|${title}` 键 100% 向后兼容。
 */
export function splitDuplicateTendencyRows(rawEntries = []) {
  const groups = new Map()
  for (const row of rawEntries) {
    const baseKey = `${row.publishedAt}|${row.title}`
    if (!groups.has(baseKey)) groups.set(baseKey, [])
    const bucket = groups.get(baseKey)

    let target = bucket.find(entry => {
      if (row.channel === '全部') return !entry.hasTotal
      return !Object.hasOwn(entry.channels, row.channel)
    })
    if (!target) {
      target = {
        baseKey,
        occurrence: bucket.length + 1,
        title: row.title,
        publishedAt: row.publishedAt,
        reads: null,
        share: null,
        channels: {},
        hasTotal: false,
      }
      bucket.push(target)
    }

    if (row.channel === '全部') {
      target.reads = row.reads
      target.share = row.share ?? null
      target.hasTotal = true
    } else if (row.channel) {
      target.channels[row.channel] = row.reads
    }
  }

  const out = []
  for (const bucket of groups.values()) {
    const duplicated = bucket.length > 1
    for (const entry of bucket) {
      const key = duplicated ? `${entry.baseKey}#${entry.occurrence}` : entry.baseKey
      out.push({
        key,
        title: entry.title,
        publishedAt: entry.publishedAt,
        reads: entry.reads ?? Object.values(entry.channels).reduce((s, n) => s + n, 0),
        share: entry.share,
        channels: entry.channels,
        hasTotal: Boolean(entry.hasTotal),
        ...(duplicated ? { duplicatedTitleKey: entry.baseKey, occurrence: entry.occurrence } : {}),
      })
    }
  }
  return out
}

export function findPublicationCandidates(row, { articles = [], workPublications = [] } = {}) {
  const titleNorm = normInsightTitle(row?.title)
  const rowDay = row?.publishedAt ? String(row.publishedAt).slice(0, 10) : null
  const candidates = []

  for (const draft of articles ?? []) {
    if (normInsightTitle(draft?.title) !== titleNorm) continue
    candidates.push({
      ref: targetRef('article', draft.id),
      kind: 'article',
      id: draft.id,
      title: draft.title,
      publishedAt: draft.publishedAt ?? null,
    })
  }

  for (const pub of workPublications ?? []) {
    if (normInsightTitle(pub?.title || pub?.snapshot?.title) !== titleNorm) continue
    const pubDay = pub?.publishedAt ? String(pub.publishedAt).slice(0, 10) : null
    if (rowDay && pubDay && rowDay !== pubDay) continue
    if (row?.appId && pub?.appId && row.appId !== pub.appId) continue
    candidates.push({
      ref: targetRef('work', pub.workId),
      kind: 'work',
      id: pub.workId,
      runId: pub.runId ?? null,
      publicationId: pub.id ?? null,
      title: pub.title || pub.snapshot?.title || '未命名贴图',
      publishedAt: pub.publishedAt ?? null,
    })
  }

  return candidates
}
