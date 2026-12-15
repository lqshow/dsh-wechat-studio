// src/newspic-routes.js
// /wechat-studio/newspic/* 独立贴图路由模块，从 host.js 分流挂载，避免继续膨胀 host.js。
import { NEWSPIC_ASSET_LIMITS } from './newspic-assets.js'
import { BrandStore } from './newspic-brand.js'
import {
  clearWorkSchedule,
  listAllWorkSchedules,
  markWorkPublished,
  setWorkSchedule,
} from './newspic-delivery.js'
import { cancelRenderJob, retryFailedPages, startRenderJob } from './newspic-jobs.js'
import { applyOutlineRevision, planWorkOutline, undoOutlineRevision } from './newspic-plan.js'
import {
  archiveNewspicWork,
  buildLegacyOutlineCandidate,
  copyNewspicWork,
  createNewspicWork,
  deleteNewspicRun,
  deleteNewspicWork,
  getNewspicStore,
  getWork,
  listWorks,
  loadNewspicAsset,
  restoreNewspicWork,
  saveNewspicRun,
  saveNewspicWork,
  selectNewspicRun,
  uploadNewspicAsset,
} from './newspic-service.js'

export function isNewspicPath(path) {
  return path === 'newspic' || path.startsWith('newspic/')
}

async function handleNewspic(deps, req, res, path, url, helpers) {
  const { store } = deps
  const newspicStore = getNewspicStore(deps)

  if (req.method === 'GET') {
    if (path === 'newspic/list') {
      const q = url.searchParams
      const result = await listWorks({
        store,
        newspicStore,
        includeArchived: q.get('includeArchived') === '1' || q.get('includeArchived') === 'true',
        onlyArchived: q.get('onlyArchived') === '1' || q.get('onlyArchived') === 'true',
        sourceKind: q.get('sourceKind') || null,
        sourceId: q.get('sourceId') || null,
        status: q.get('status') || null,
        query: q.get('q') || '',
        sortBy: q.get('sortBy') || 'updatedAt',
        offset: Number(q.get('offset') || 0),
        limit: Number(q.get('limit') || 100),
      })
      return helpers.json(res, 200, result)
    }

    if (path === 'newspic/get') {
      const q = url.searchParams
      const workId = q.get('id') || q.get('workId') || ''
      const includeRuns = q.get('includeRuns') === '1' || q.get('includeRuns') === 'true'
      const runId = q.get('runId') || null
      const result = await getWork({ newspicStore, store, workId, includeRuns, runId })
      return helpers.json(res, 200, result)
    }

    if (path === 'newspic/assets') {
      const hash = String(url.searchParams.get('hash') ?? '').trim().toLowerCase()
      const asset = await loadNewspicAsset({ store, hash })
      res.setHeader('content-type', asset.mimeType)
      res.setHeader('cache-control', 'private, max-age=31536000, immutable')
      res.setHeader('x-content-type-options', 'nosniff')
      res.writeHead(200)
      return res.end(asset.buffer)
    }

    if (path === 'newspic/brands') {
      const brandStore = new BrandStore(store.root)
      return helpers.json(res, 200, await brandStore.list())
    }

    if (path === 'newspic/schedules') {
      return helpers.json(res, 200, { items: await listAllWorkSchedules(newspicStore) })
    }

    return helpers.json(res, 404, { error: '未知的贴图接口' })
  }

  if (req.method !== 'POST') {
    return helpers.json(res, 405, { error: '方法不支持' })
  }

  if (path === 'newspic/assets') {
    const buffer = await helpers.readBuffer(req, NEWSPIC_ASSET_LIMITS.maxBytes)
    const filename = url.searchParams.get('name') || req.headers?.['x-file-name'] || 'upload'
    const declaredMime = req.headers?.['content-type'] || ''
    const saved = await uploadNewspicAsset({ store, buffer, filename, declaredMime })
    return helpers.json(res, 200, { ok: true, asset: saved })
  }

  const body = await helpers.readJson(req)

  switch (path) {
    case 'newspic/create':
      return helpers.json(res, 200, await createNewspicWork({
        newspicStore,
        store,
        title: body.title,
        source: body.source ?? null,
        input: body.input ?? null,
        outline: body.outline ?? null,
      }))

    case 'newspic/save':
      return helpers.json(res, 200, await saveNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        patch: body.patch ?? body,
      }))

    case 'newspic/archive':
      return helpers.json(res, 200, await archiveNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
      }))

    case 'newspic/restore':
      return helpers.json(res, 200, await restoreNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
      }))

    case 'newspic/copy':
      return helpers.json(res, 200, await copyNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
        title: body.title,
      }))

    case 'newspic/delete':
      return helpers.json(res, 200, await deleteNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
      }))

    case 'newspic/run/save':
      return helpers.json(res, 200, await saveNewspicRun({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        run: body.run,
        setActive: body.setActive !== false,
      }))

    case 'newspic/run/select':
      return helpers.json(res, 200, await selectNewspicRun({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        runId: body.runId,
      }))

    case 'newspic/run/delete':
      return helpers.json(res, 200, await deleteNewspicRun({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        runId: body.runId,
      }))

    case 'newspic/outline/candidate':
      return helpers.json(res, 200, await buildLegacyOutlineCandidate({
        newspicStore,
        store,
        workId: body.workId || body.id,
        runId: body.runId ?? null,
      }))

    case 'newspic/plan':
      return helpers.json(res, 200, await planWorkOutline({
        newspicStore,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        mode: body.mode || 'direct',
        requestId: body.requestId ?? null,
        sourceText: body.sourceText ?? '',
        callPlanner: deps.planNewspicOutline ?? body.callPlanner,
      }))

    case 'newspic/outline/revise': {
      const workId = body.workId || body.id
      const current = await newspicStore.get(workId)
      const revised = applyOutlineRevision({
        currentOutline: current.outline,
        nextOutline: body.outline,
      })
      const work = await newspicStore.save(workId, {
        expectedRev: body.expectedRev,
        patch: { outline: revised.outline, outlineUndo: revised.undoSnapshot },
      })
      return helpers.json(res, 200, { work, outline: work.outline })
    }

    case 'newspic/outline/undo': {
      const workId = body.workId || body.id
      const current = await newspicStore.get(workId)
      const undone = undoOutlineRevision({
        currentOutline: current.outline,
        undoSnapshot: current.outlineUndo,
      })
      const work = await newspicStore.save(workId, {
        expectedRev: body.expectedRev,
        patch: { outline: undone.outline, outlineUndo: null },
      })
      return helpers.json(res, 200, { work, outline: work.outline })
    }

    case 'newspic/render':
      return helpers.json(res, 200, await startRenderJob({
        root: store.root,
        newspicStore,
        workId: body.workId || body.id,
        runId: body.runId ?? null,
        targetPageIds: body.targetPageIds ?? null,
        renderPage: deps.renderNewspicPage ?? body.renderPage,
        concurrency: body.concurrency ?? 2,
        host: deps.hostLabel || 'dsh',
        ownerId: deps.ownerId ?? null,
      }))

    case 'newspic/retry':
      return helpers.json(res, 200, await retryFailedPages({
        root: store.root,
        newspicStore,
        workId: body.workId || body.id,
        renderPage: deps.renderNewspicPage ?? body.renderPage,
        concurrency: body.concurrency ?? 2,
        host: deps.hostLabel || 'dsh',
        ownerId: deps.ownerId ?? null,
      }))

    case 'newspic/cancel':
      return helpers.json(res, 200, await cancelRenderJob({
        newspicStore,
        workId: body.workId || body.id,
      }))

    case 'newspic/brands/save': {
      const brandStore = new BrandStore(store.root)
      const profile = await brandStore.saveProfile(body)
      return helpers.json(res, 200, { profile, ...(await brandStore.list()) })
    }

    case 'newspic/brands/delete': {
      const brandStore = new BrandStore(store.root)
      await brandStore.deleteProfile(body.id)
      return helpers.json(res, 200, { ok: true, ...(await brandStore.list()) })
    }

    case 'newspic/schedule/set':
      return helpers.json(res, 200, {
        work: await setWorkSchedule({
          newspicStore,
          workId: body.workId || body.id,
          expectedRev: body.expectedRev,
          runId: body.runId,
          appId: body.appId,
          at: body.at,
        }),
      })

    case 'newspic/schedule/clear':
      return helpers.json(res, 200, {
        work: await clearWorkSchedule({
          newspicStore,
          workId: body.workId || body.id,
          expectedRev: body.expectedRev,
          runId: body.runId,
          appId: body.appId,
        }),
      })

    case 'newspic/publish':
      return helpers.json(res, 200, {
        work: await markWorkPublished({
          newspicStore,
          workId: body.workId || body.id,
          expectedRev: body.expectedRev,
          runId: body.runId,
          appId: body.appId,
          at: body.at,
        }),
      })

    default:
      if (path === 'newspic/brands') {
      const brandStore = new BrandStore(store.root)
      return helpers.json(res, 200, await brandStore.list())
    }

    if (path === 'newspic/schedules') {
      return helpers.json(res, 200, { items: await listAllWorkSchedules(newspicStore) })
    }

    return helpers.json(res, 404, { error: '未知的贴图接口' })
  }
}

export async function routeNewspic(deps, req, res, path, url, helpers) {
  try {
    return await handleNewspic(deps, req, res, path, url, helpers)
  } catch (err) {
    const status = err?.status || 500
    const payload = {
      error: err?.message || '贴图操作失败',
      ...(err?.code ? { code: err.code } : {}),
      ...(err?.latest ? { latest: err.latest } : {}),
    }
    return helpers.json(res, status, payload)
  }
}
