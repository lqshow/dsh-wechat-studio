// 独立贴图后台渐进渲染任务引擎：按作品加租约、并发页按页合并、晚到结果拒绝、取消与仅补绘失败页。
import { createHash } from 'node:crypto'
import { acquireJobLeaseSync, readActiveJobLeaseSync } from './job-lease.js'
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

    const resolvedRunId = runId || initialWork.activeRunId || `run_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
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

      // 逐页原子合并写回，严格校验 jobId、cancelled 与 pageInputHash
      await serializeWrite(async () => {
        const latestWork = await newspicStore.get(workId)
        const activeJob = latestWork.jobs?.active
        const expected = activeJob ? {
          id: activeJob.id,
          cancelled: Boolean(activeJob.cancelled),
          hash: activeJob.pages?.[page.id]?.hash,
        } : null
        if (!canApply(expected, { id: jobId, hash })) return

        const currentRun = (await newspicStore.getRun(workId, resolvedRunId)) ?? {
          id: resolvedRunId,
          workId,
          styleId: latestWork.input?.style || 'auto',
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

        const nextPages = structuredClone(activeJob.pages ?? {})
        if (pageError) {
          failedPageIds.push(page.id)
          nextPages[page.id] = { state: 'failed', hash, error: pageError }
          await newspicStore.save(workId, {
            expectedRev: latestWork.rev,
            patch: {
              jobs: {
                active: {
                  ...activeJob,
                  pages: nextPages,
                  completedPages: countReady(nextPages),
                },
              },
            },
            now: now(),
          })
          return
        }

        // 按大纲页序合并当前成功页，保留兄弟页已写入结果
        const cardsById = new Map((currentRun.payload?.cards ?? []).map(c => [c.id, c]))
        cardsById.set(page.id, { ...renderedCard, id: page.id })
        currentRun.payload.cards = outline.pages
          .map(p => cardsById.get(p.id))
          .filter(Boolean)
        currentRun.outlineSnapshot = structuredClone(outline)
        currentRun.editedAt = now()

        nextPages[page.id] = { state: 'ready', hash, error: null }
        const savedRun = await newspicStore.saveRun(workId, {
          expectedRev: latestWork.rev,
          run: currentRun,
          setActive: true,
          now: now(),
        })
        await newspicStore.save(workId, {
          expectedRev: savedRun.work.rev,
          patch: {
            jobs: {
              active: {
                ...activeJob,
                pages: nextPages,
                completedPages: countReady(nextPages),
              },
            },
          },
          now: now(),
        })
      })
    })

    // 收尾状态
    const finalWork = await newspicStore.get(workId)
    const activeJob = finalWork.jobs?.active
    if (!activeJob || activeJob.id !== jobId) {
      return { jobId, runId: resolvedRunId, status: 'superseded', failedPageIds }
    }
    if (activeJob.cancelled) {
      await newspicStore.save(workId, {
        expectedRev: finalWork.rev,
        patch: {
          status: finalWork.runSummaries?.length ? 'editing' : 'awaiting-review',
          jobs: { active: { ...activeJob, status: 'cancelled', finishedAt: now() } },
        },
        now: now(),
      })
      return { jobId, runId: resolvedRunId, status: 'cancelled', failedPageIds }
    }

    const states = Object.entries(activeJob.pages ?? {})
    const remainingFailed = states.filter(([, s]) => s.state !== 'ready').map(([id]) => id)
    const finalStatus = remainingFailed.length === 0 ? 'completed' : 'partial'
    const nextWorkStatus = finalStatus === 'completed' ? 'editing' : 'error'

    await newspicStore.save(workId, {
      expectedRev: finalWork.rev,
      patch: {
        status: nextWorkStatus,
        jobs: {
          active: {
            ...activeJob,
            status: finalStatus,
            completedPages: countReady(activeJob.pages ?? {}),
            finishedAt: now(),
          },
        },
      },
      now: now(),
    })

    return { jobId, runId: resolvedRunId, status: finalStatus, failedPageIds: remainingFailed }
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
  const work = await newspicStore.get(workId)
  const activeJob = work.jobs?.active
  if (!activeJob) return { cancelled: false, work }
  const updated = await newspicStore.save(workId, {
    expectedRev: work.rev,
    patch: {
      jobs: {
        active: { ...activeJob, cancelled: true, status: 'cancelled', cancelledAt: now },
      },
    },
    now,
  })
  return { cancelled: true, work: updated }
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
