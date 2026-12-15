// 独立贴图后台渐进渲染任务引擎：按作品加租约、并发页按页合并、晚到结果拒绝、取消与仅补绘失败页。
import { createHash } from 'node:crypto'
import { synthesizeCardHtml } from '../client/xhs-card-html.js'
import { acquireJobLeaseSync, readActiveJobLeaseSync } from './job-lease.js'
import { newspicAssetUrl } from './newspic-assets.js'
import { resolveBrandElementsForPage } from './newspic-brand.js'
import { resolveTrustedOriginalSlot } from './newspic-input.js'
import { canDeliver } from './newspic-service.js'

const NEWSPIC_JOB_SCOPE = 'newspic-work'

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function pageInputHash(page, index, total) {
  return createHash('sha256')
    .update(JSON.stringify({
      id: page.id,
      kind: page.kind,
      heading: page.heading,
      body: page.body,
      emphasis: page.emphasis,
      assetIds: page.assetIds ?? [],
      designIntent: page.designIntent ?? '',
      index,
      total,
    }))
    .digest('hex')
    .slice(0, 16)
}

export const canApply = (job, result) => Boolean(
  job
  && !job.cancelled
  && result
  && job.id === result.id
  && job.hash === result.hash,
)

export function assertWorkDeliverable(workOrDetail) {
  const work = workOrDetail?.work ?? workOrDetail
  if (!work) throw bad('作品不存在', 404)
  const activeJob = work.jobs?.active
  if (activeJob && activeJob.status !== 'completed') {
    const pageStates = Object.values(activeJob.pages ?? {})
    if (!canDeliver({ pages: pageStates })) {
      throw bad('当前作品仍有未完成或失败的页面，请先补绘完成后再导出或推送', 409, {
        code: 'WORK_INCOMPLETE',
      })
    }
  }
  const runs = Array.isArray(workOrDetail?.runs) ? workOrDetail.runs : null
  if (runs) {
    const activeRun = runs.find(r => r.id === work.activeRunId) ?? runs.at(-1)
    if (!activeRun?.payload?.cards?.length) {
      throw bad('当前版本没有可交付的图卡页面', 409, { code: 'WORK_EMPTY' })
    }
  }
  return true
}

async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.min(items.length || 1, Number(concurrency) || 2))
  let cursor = 0
  await Promise.all(Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor++
      await worker(items[idx], idx)
    }
  }))
}

async function executeRenderPages({
  root,
  newspicStore,
  workId,
  runId = null,
  targetPageIds = null,
  renderPage,
  concurrency = 2,
  host = 'dsh',
  ownerId = null,
  now = () => new Date().toISOString(),
}) {
  if (typeof renderPage !== 'function') throw bad('缺少页面渲染执行器', 503)
  const lease = acquireJobLeaseSync(root, workId, NEWSPIC_JOB_SCOPE, {
    ownerId,
    host,
    label: '生成贴图页面',
    kind: NEWSPIC_JOB_SCOPE,
  })
  const jobId = lease.lease.jobId

  try {
    const initialWork = await newspicStore.get(workId)
    const outline = initialWork.outline
    if (!outline?.pages?.length) throw bad('请先完成大纲策划后再开始设计', 400)

    // 整套生成永远产出新版本，旧版本（含用户手改）原样保留；只有按页补绘/重绘才在既有版本上逐页合并
    const isFullRender = !targetPageIds
    const resolvedRunId = runId
      || (!isFullRender && initialWork.activeRunId)
      || `run_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
    const existingRun = await newspicStore.getRun(workId, resolvedRunId)
    const existingCardsById = new Map(
      (existingRun?.payload?.cards ?? []).map(card => [card.id, card]),
    )

    const total = outline.pages.length
    const targetSet = targetPageIds ? new Set(targetPageIds) : new Set(outline.pages.map(p => p.id))
    const pageMeta = {}
    const pageHashes = {}
    outline.pages.forEach((page, idx) => {
      const hash = pageInputHash(page, idx, total)
      pageHashes[page.id] = hash
      const alreadyReady = !targetSet.has(page.id) && existingCardsById.has(page.id)
      pageMeta[page.id] = {
        state: alreadyReady ? 'ready' : 'pending',
        hash,
        error: null,
      }
    })

    const countReady = pagesObj => Object.values(pagesObj).filter(p => p.state === 'ready').length
    await newspicStore.save(workId, {
      expectedRev: initialWork.rev,
      patch: {
        status: 'generating',
        jobs: {
          active: {
            id: jobId,
            runId: resolvedRunId,
            status: 'running',
            cancelled: false,
            pages: pageMeta,
            completedPages: countReady(pageMeta),
            totalPages: total,
            startedAt: now(),
          },
        },
      },
      now: now(),
    })

    const pagesToRender = outline.pages
      .map((page, index) => ({ page, index, hash: pageHashes[page.id] }))
      .filter(item => targetSet.has(item.page.id))

    const failedPageIds = []
    let writeChain = Promise.resolve()

    const serializeWrite = fn => {
      const next = writeChain.then(fn, fn)
      writeChain = next.catch(() => {})
      return next
    }

    await runWithConcurrency(pagesToRender, concurrency, async ({ page, index, hash }) => {
      // 渲染前先检查是否已取消
      const pre = await newspicStore.get(workId)
      if (pre.jobs?.active?.id !== jobId || pre.jobs?.active?.cancelled) return

      let renderedCard = null
      let pageError = null
      try {
        renderedCard = await renderPage({ work: pre, outline, page, index, total, runId: resolvedRunId })
      } catch (err) {
        pageError = err?.message || '单页生成失败'
      }

      // 逐页原子合并写回，严格校验 jobId、cancelled 与 pageInputHash（单次锁内同时更新 run 与 work）
      await serializeWrite(async () => {
        if (pageError) {
          failedPageIds.push(page.id)
          await newspicStore.save(workId, {
            allowUnchecked: true,
            mutate(draft) {
              const activeJob = draft.jobs?.active
              const expected = activeJob ? {
                id: activeJob.id,
                cancelled: Boolean(activeJob.cancelled),
                hash: activeJob.pages?.[page.id]?.hash,
              } : null
              if (!canApply(expected, { id: jobId, hash })) return
              activeJob.pages ||= {}
              activeJob.pages[page.id] = { state: 'failed', hash, error: pageError }
              activeJob.completedPages = countReady(activeJob.pages)
            },
            now: now(),
          })
          return
        }

        const mergeIntoRun = existingRunNow => {
          const baseRun = existingRunNow ?? {
            id: resolvedRunId,
            workId,
            styleId: initialWork.input?.style || 'auto',
            createdAt: now(),
            outlineSnapshot: structuredClone(outline),
            templateSnapshot: outline.templateSnapshot ? structuredClone(outline.templateSnapshot) : null,
            brandSnapshot: outline.brandSnapshot ? structuredClone(outline.brandSnapshot) : null,
            payload: {
              title: outline.title,
              body: outline.publishCopy || '',
              tags: outline.tags ?? [],
              cards: [],
            },
          }
          baseRun.payload ||= { cards: [] }
          const cardsById = new Map((baseRun.payload.cards ?? []).map(c => [c.id, c]))
          cardsById.set(page.id, { ...renderedCard, id: page.id })
          baseRun.payload.cards = outline.pages
            .map(p => cardsById.get(p.id))
            .filter(Boolean)
          baseRun.outlineSnapshot = structuredClone(outline)
          baseRun.editedAt = now()
          return baseRun
        }

        await newspicStore.saveRunAndMutateWork(workId, {
          allowUnchecked: true,
          runId: resolvedRunId,
          run: mergeIntoRun,
          setActive: true,
          mutateWork(draft) {
            const activeJob = draft.jobs?.active
            const expected = activeJob ? {
              id: activeJob.id,
              cancelled: Boolean(activeJob.cancelled),
              hash: activeJob.pages?.[page.id]?.hash,
            } : null
            if (!canApply(expected, { id: jobId, hash })) return false
            activeJob.pages ||= {}
            activeJob.pages[page.id] = { state: 'ready', hash, error: null }
            activeJob.completedPages = countReady(activeJob.pages)
            return true
          },
          now: now(),
        })
      })
    })

    // 锁内原子收尾状态
    let finalOutcome = { jobId, runId: resolvedRunId, status: 'superseded', failedPageIds }
    await newspicStore.save(workId, {
      allowUnchecked: true,
      mutate(draft) {
        const activeJob = draft.jobs?.active
        if (!activeJob || activeJob.id !== jobId) {
          finalOutcome = { jobId, runId: resolvedRunId, status: 'superseded', failedPageIds }
          return
        }
        if (activeJob.cancelled) {
          draft.status = draft.runSummaries?.length ? 'editing' : 'awaiting-review'
          draft.jobs.active = { ...activeJob, status: 'cancelled', finishedAt: now() }
          finalOutcome = { jobId, runId: resolvedRunId, status: 'cancelled', failedPageIds }
          return
        }
        const states = Object.entries(activeJob.pages ?? {})
        const remainingFailed = states.filter(([, s]) => s.state !== 'ready').map(([id]) => id)
        const finalStatus = remainingFailed.length === 0 ? 'completed' : 'partial'
        draft.status = finalStatus === 'completed' ? 'editing' : 'error'
        draft.jobs.active = {
          ...activeJob,
          status: finalStatus,
          completedPages: countReady(activeJob.pages ?? {}),
          finishedAt: now(),
        }
        finalOutcome = { jobId, runId: resolvedRunId, status: finalStatus, failedPageIds: remainingFailed }
      },
      now: now(),
    })

    return finalOutcome
  } finally {
    lease.release()
  }
}

export async function startRenderJob(params) {
  return executeRenderPages(params)
}

export async function retryFailedPages({ root, newspicStore, workId, renderPage, concurrency = 2, host = 'dsh', ownerId = null } = {}) {
  const work = await newspicStore.get(workId)
  const activeJob = work.jobs?.active
  const targetPageIds = Object.entries(activeJob?.pages ?? {})
    .filter(([, meta]) => meta.state !== 'ready')
    .map(([id]) => id)
  if (!targetPageIds.length) {
    return { status: 'completed', runId: activeJob?.runId ?? work.activeRunId, failedPageIds: [] }
  }
  return executeRenderPages({
    root,
    newspicStore,
    workId,
    runId: activeJob?.runId ?? work.activeRunId,
    targetPageIds,
    renderPage,
    concurrency,
    host,
    ownerId,
  })
}

export async function cancelRenderJob({ newspicStore, workId, now = new Date().toISOString() } = {}) {
  let cancelled = false
  const updated = await newspicStore.save(workId, {
    allowUnchecked: true,
    mutate(draft) {
      const activeJob = draft.jobs?.active
      if (!activeJob) return
      cancelled = true
      draft.jobs.active = { ...activeJob, cancelled: true, status: 'cancelled', cancelledAt: now }
    },
    now,
  })
  return { cancelled, work: updated }
}

function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * 默认单页渲染执行器：将大纲页合成为标准 1080×1440 卡片 HTML，
 * 并将本页绑定的受控原图与品牌固定元素以受保护标记（data-trusted-original / data-fixed-brand）注入，供前端与 CLI 缺图校验。
 */
export function createDefaultPageRenderer() {
  return async function defaultPageRenderer({ work, outline, page, index, total }) {
    const lines = String(page.body || '').split(/\n+/).map(s => s.trim()).filter(Boolean)
    const cardModel = {
      id: page.id,
      kind: page.kind || (index === 0 ? 'cover' : 'list'),
      heading: page.heading || outline?.title || `第 ${index + 1} 页`,
      points: lines.length ? lines.map(text => ({ title: text.slice(0, 24), detail: text })) : [],
      body: page.body || '',
    }
    const baseHtml = synthesizeCardHtml(cardModel, {
      index,
      total,
      author: outline?.brandSnapshot?.signature || outline?.brandSnapshot?.name || '',
      deckStyle: work?.input?.style && ['tech', 'editorial', 'bold'].includes(work.input.style) ? work.input.style : 'tech',
    })

    const boundRefs = Array.isArray(work?.input?.refs) ? work.input.refs : []
    const originalTags = (Array.isArray(page.assetIds) ? page.assetIds : [])
      .filter(assetId => boundRefs.some(r => (r?.id === assetId || r?.hash === assetId) && r?.hash))
      .map(assetId => {
        const slot = resolveTrustedOriginalSlot({ pageId: page.id, assetId, boundRefs })
        return `<figure class="ws-trusted-original"><img data-trusted-original="1" data-page-id="${escapeAttr(page.id)}" data-asset-id="${escapeAttr(slot.assetId)}" src="${escapeAttr(slot.src)}" alt="${escapeAttr(slot.alt)}" style="object-fit:${escapeAttr(slot.fit)};max-width:100%;" /></figure>`
      })

    const pageIds = (outline?.pages ?? []).map(p => p.id)
    const brandEls = resolveBrandElementsForPage(outline?.brandSnapshot, page.id, pageIds)
    const brandTags = brandEls
      .filter(el => el?.hash)
      .map(el => {
        const src = newspicAssetUrl(el.hash)
        return `<figure class="ws-fixed-brand" data-kind="${escapeAttr(el.kind || 'logo')}"><img data-fixed-brand="1" data-page-id="${escapeAttr(page.id)}" data-asset-id="${escapeAttr(el.id || el.hash)}" src="${escapeAttr(src)}" alt="${escapeAttr(el.label || el.kind || '品牌元素')}" /></figure>`
      })

    const injected = [...originalTags, ...brandTags].join('')
    const html = injected
      ? (baseHtml.includes('</div>') ? baseHtml.replace(/<\/div>\s*$/, `${injected}</div>`) : `${baseHtml}${injected}`)
      : baseHtml

    return {
      ...cardModel,
      html,
    }
  }
}

/** 宿主重启后扫描所有处于 running 但无活跃租约的独立贴图任务，标记为可恢复的 interrupted。 */
export async function reconcileInterruptedWorkJobs({ root, newspicStore, now = new Date().toISOString() } = {}) {
  const { items } = await newspicStore.list({ includeArchived: true, limit: 500 })
  let interruptedCount = 0
  for (const item of items) {
    if (item.jobStatus !== 'running' && item.status !== 'generating') continue
    if (readActiveJobLeaseSync(root, item.id, NEWSPIC_JOB_SCOPE)) continue
    try {
      const work = await newspicStore.get(item.id)
      const activeJob = work.jobs?.active
      if (!activeJob || activeJob.status !== 'running') continue
      await newspicStore.save(item.id, {
        expectedRev: work.rev,
        patch: {
          status: 'error',
          jobs: {
            active: { ...activeJob, status: 'interrupted', interruptedAt: now },
          },
        },
        now,
      })
      interruptedCount += 1
    } catch {}
  }
  return { interruptedCount }
}
