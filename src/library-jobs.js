// src/library-jobs.js
// 图库后台任务：文生图、图生图（Phase 4 追加局部重绘与整图改写）。任务在进程内跑，结果写进素材库。
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { generateCoverImage, recoverGeneratedImage } from './cover.js'
import { acceptsReferenceImage, providerMeta } from './cover-options.js'
import { addAssetRecord, libraryStoreFor, readLibraryFile, removeLibraryFile, saveLibraryFile } from './image-library.js'
import { imageDimensions } from './image-meta.js'
import { isRecoveryLive, isValidRecoveryId, listImageRecoveries, publicRecovery, readImageRecovery, RECOVERY_MISSING, removeImageRecovery, saveImageRecovery } from './image-recovery.js'
import { loadInlineStyle } from './inline-skill.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { readRefImage, toDataUrl } from './library-refs.js'
import { hasImageProviderAuth, imageProviderConfig, readSettings } from './settings.js'

export const LIBRARY_ASPECTS = {
  cover: { ratio: [47, 20], dims: [3008, 1280], bailian: '2048*872', label: '2.35:1', gemini: '21:9' },
  inline: { ratio: [16, 9], dims: [2048, 1152], bailian: '2048*1152', label: '16:9', gemini: '16:9' },
  square: { ratio: [1, 1], dims: [2048, 2048], bailian: '1536*1536', label: '1:1', gemini: '1:1' },
  portrait: { ratio: [3, 4], dims: [1536, 2048], bailian: '1536*2048', label: '3:4', gemini: '3:4' },
}
const KEEP_FINISHED_MS = 10 * 60 * 1000
const jobTables = new WeakMap()

function redactSecret(text, apiKey) {
  let out = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (apiKey) out = out.split(apiKey).join('[已隐藏]')
  return out
    .replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]')
    .replace(/x-goog-api-key[:=\s]+\S+/gi, 'x-goog-api-key [已隐藏]')
}

export function formatLibraryJobError(err, apiKey = '') {
  if (err?.name === 'TimeoutError') return '生成超时，请重试。'
  const base = redactSecret(err?.message || String(err || '未知错误'), apiKey)
  const details = []
  const seen = new Set()
  const collect = node => {
    if (!node || typeof node !== 'object' || seen.has(node) || details.length >= 3) return
    seen.add(node)
    const code = typeof node.code === 'string' && node.code.trim() ? node.code.trim() : ''
    const msg = typeof node.message === 'string' ? redactSecret(node.message, apiKey) : ''
    const piece = code && msg && !msg.includes(code) ? `${code}: ${msg}` : (msg || code)
    if (piece && !base.includes(piece) && !details.includes(piece)) details.push(piece)
    if (Array.isArray(node.errors)) {
      for (const sub of node.errors) collect(sub)
    }
    if (node.cause) collect(node.cause)
  }
  if (err?.cause && !(err.cause?.name === 'TimeoutError' && /超时|600 秒/.test(base))) collect(err.cause)
  return details.length ? `${base}（${details.join('；')}）` : base
}

export function libraryImageOptions(provider, aspect) {
  const spec = LIBRARY_ASPECTS[aspect]
  if (!spec) throw Object.assign(new Error('图片比例无效。'), { status: 400 })
  if (provider === 'gemini') return { resolution: '2K', size: '2K', aspectRatio: spec.gemini }
  if (provider === 'openai-compat') return { aspectRatio: aspect === 'cover' ? '47:20' : spec.gemini }
  const dims = provider === 'bailian' ? spec.bailian : `${spec.dims[0]}x${spec.dims[1]}`
  return { resolution: dims, size: dims, ...(provider === 'chatgpt-sub' ? { aspectRatio: spec.gemini } : {}) }
}

export function buildLibraryPrompt({ prompt, aspect, style = null, hasReference = false }) {
  const spec = LIBRARY_ASPECTS[aspect]
  return [
    ...(style ? [style.content, ...(style.guidance ? ['STYLE USAGE GUIDANCE:', style.guidance] : [])] : []),
    ...(hasReference ? ['Use the supplied reference image as the visual starting point. Keep its subject and composition unless the request below says otherwise.'] : []),
    String(prompt).trim(),
    `Compose for a ${spec.label} frame and keep every important element inside the frame. Do not add watermarks or signatures.`,
  ].join('\n\n')
}

function table(store) {
  if (!jobTables.has(store)) jobTables.set(store, new Map())
  return jobTables.get(store)
}

const liveSlots = job => (job.recoverable ?? []).filter(slot => isRecoveryLive(slot))

// 结束超过 10 分钟的任务会被清掉；还有可重新下载的图时留到地址过期为止。
function pruneJobs(jobs, now = Date.now()) {
  for (const [id, job] of jobs) {
    if (job.finishedAt && now - job.finishedAt > KEEP_FINISHED_MS && !liveSlots(job).length) jobs.delete(id)
  }
}

/** 生图已完成但没取回时，把临时地址记在本机，任务里只留 id 与过期时间。 */
async function rememberRecovery(store, job, err, index, context) {
  if (!err?.recovery) return
  try {
    const entry = await saveImageRecovery(store.root, err.recovery, { kind: 'library', jobId: job.id, index, ...context })
    ;(job.recoverable ??= []).push(publicRecovery(entry, index))
  } catch {}
}

/** 进程重启后内存里的任务没了，用本机的重新下载记录补出对应的失败任务，避免已付费的图无处可取。 */
export async function listRecoveredLibraryJobs(store) {
  const jobs = table(store)
  const entries = await listImageRecoveries(store.root, entry => entry.context?.kind === 'library' && !jobs.has(entry.context.jobId))
  const grouped = new Map()
  for (const entry of entries) {
    const { jobId, index, mode, prompt, aspect, count, styleId, referenceRef, bindTo } = entry.context
    if (!grouped.has(jobId)) {
      grouped.set(jobId, {
        id: jobId, kind: mode, status: 'failed', prompt, aspect, count: count ?? 1,
        styleId: styleId ?? null, referenceRef: referenceRef ?? null, bindTo: bindTo ?? null,
        done: count ?? 1, assetIds: [], bindErrors: [], hasMask: false, recoverable: [],
        errors: ['图片已在服务商生成，但没有下载回来。'],
        createdAt: entry.createdAt,
      })
    }
    grouped.get(jobId).recoverable.push(publicRecovery(entry, index))
  }
  return [...grouped.values()]
}

/** 关掉失败任务（或改为重新生成）时，一并丢弃它的重新下载记录。 */
export async function discardLibraryJob(store, jobId) {
  const id = typeof jobId === 'string' ? jobId.trim() : ''
  if (!id) return false
  const job = table(store).get(id)
  if (job?.status === 'running') return false
  dismissLibraryJob(store, id)
  const entries = await listImageRecoveries(store.root, entry => entry.context?.kind === 'library' && entry.context.jobId === id)
  await Promise.all(entries.map(entry => removeImageRecovery(store.root, entry.id)))
  return true
}

/** 只读核实磁盘上图库索引是否已持久化指定 recoveryId，避免在索引已落盘后误删图片文件。 */
async function readLibraryAssetByRecoveryFromDisk(root, recoveryId) {
  let missingCount = 0
  for (const name of ['index.json', 'index.json.bak']) {
    try {
      const data = JSON.parse(await readFile(join(root, 'images', name), 'utf8'))
      if (Array.isArray(data?.assets)) {
        return { status: 'ok', asset: data.assets.find(item => item.recoveryId === recoveryId) ?? null }
      }
      return { status: 'unknown', asset: null }
    } catch (err) {
      if (err?.code === 'ENOENT') missingCount += 1
      else return { status: 'unknown', asset: null }
    }
  }
  return { status: missingCount === 2 ? 'missing' : 'unknown', asset: null }
}

/**
 * 重新下载图库任务里已生成、没取回的图，按原任务方式裁切 / 合成后入库，不重新调用生图接口。
 * bind(bindTo, record) 由路由层提供，负责按原任务的预选目标绑定。
 */
export async function recoverLibraryImage(deps, { jobId, recoveryId }, { bind = null } = {}) {
  if (!isValidRecoveryId(recoveryId)) throw Object.assign(new Error('无效的重新下载记录。'), { status: 400 })
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  // 跨进程租约覆盖「下载 → 入库 → 绑定 → 清理」全流程，防止双进程并发重复下载或重复绑定。
  const lease = store?.root
    ? acquireJobLeaseSync(store.root, recoveryId, 'image-recovery', {
        ownerId, host: hostLabel, label: '重新下载图片', kind: 'image-recovery', jobId: recoveryId,
      })
    : null
  try {
    const job = table(store).get(String(jobId ?? '')) ?? null
    const dropSlot = async () => {
      await removeImageRecovery(store.root, recoveryId)
      if (job) job.recoverable = (job.recoverable ?? []).filter(slot => slot.id !== recoveryId)
    }
    let entry
    try {
      entry = await readImageRecovery(store.root, recoveryId)
    } catch (err) {
      if (err.status === 410) await dropSlot()
      throw err
    }
    const context = entry.context ?? {}
    if (context.kind !== 'library' || context.jobId !== jobId) throw Object.assign(new Error(RECOVERY_MISSING), { status: 404 })
    const libraryStore = libraryStoreFor(store)
    const finishJob = (recordId, bindError = null) => {
      if (!job) return
      job.recoverable = (job.recoverable ?? []).filter(slot => slot.id !== recoveryId)
      if (!job.assetIds.includes(recordId)) job.assetIds.push(recordId)
      job.errors = context.mode === 'inpaint' || context.mode === 'rewrite'
        ? []
        : job.errors.filter(error => !error.startsWith(`第 ${context.index} 张：`))
      if (bindError) job.bindErrors.push(`第 ${context.index} 张绑定失败：${bindError}`)
      if (job.status !== 'running') job.status = (job.errors.length || job.bindErrors.length) ? 'partial' : 'succeeded'
      if (job.status === 'succeeded') job.mask = null
    }
    const hasReadableFile = async (asset, expectedBytes = null) => {
      if (!asset?.id || !asset?.format) return false
      try {
        const bytes = await readLibraryFile(store.root, asset.id, asset.format)
        if (!Buffer.isBuffer(bytes) || !bytes.length) return false
        if (Buffer.isBuffer(expectedBytes)) return bytes.equals(expectedBytes)
        if (Number.isInteger(asset.bytes) && asset.bytes > 0 && bytes.length !== asset.bytes) return false
        const dims = imageDimensions(bytes)
        if (!dims || dims.format !== asset.format) return false
        if (Number.isInteger(asset.width) && asset.width > 0 && dims.width !== asset.width) return false
        if (Number.isInteger(asset.height) && asset.height > 0 && dims.height !== asset.height) return false
        const { decodeImage } = await import('../dist/image-ops.mjs')
        decodeImage(bytes)
        return true
      } catch {
        return false
      }
    }
    const hasBinding = (asset, bindTo) => (asset?.bindings ?? []).some(item =>
      item.target === bindTo.target
      && (item.articleId ?? null) === (bindTo.articleId ?? null)
      && (item.blockId ?? null) === (bindTo.blockId ?? null)
      && (item.bagId ?? null) === (bindTo.bagId ?? null),
    )
    const finalize = async (asset, expectedBytes = null) => {
      // 只有确认图片文件完整可读且索引记录存在，才补偿未完成的预选绑定并删除恢复记录。
      if (!(await hasReadableFile(asset, expectedBytes))) {
        throw Object.assign(new Error('图库图片文件缺失或已损坏，请稍后重试重新下载。'), { status: 500 })
      }
      let bindError = null
      if (context.bindTo && bind && !hasBinding(asset, context.bindTo)) {
        try {
          await bind(context.bindTo, asset)
        } catch (err) {
          bindError = err.message
        }
      }
      await removeImageRecovery(store.root, recoveryId)
      finishJob(asset.id, bindError)
      return { record: asset, bindError }
    }
    // 幂等：如果上次入库已成功但在绑定或删记录前中断，先确认图片文件可读，再补偿未完成的绑定并收尾；
    // 若旧记录对应的图片文件已经缺失，不给虚假成功，而是继续重新下载并替换残缺记录。
    const prior = ((await libraryStore.read()).assets ?? []).find(item => item.recoveryId === recoveryId)
    if (prior && await hasReadableFile(prior)) {
      return await finalize(prior)
    }
    const settings = await readSettings(store.root)
    const { apiKey, baseUrl } = imageProviderConfig(settings, entry.recovery.provider)
    let raw
    try {
      raw = await recoverGeneratedImage(entry.recovery, { apiKey, baseUrl }, fetchImpl)
    } catch (err) {
      if (err.linkGone) await dropSlot()
      throw Object.assign(new Error(formatLibraryJobError(err, apiKey)), { status: err.linkGone ? 410 : err.authRequired ? 409 : 502 })
    }
    const ops = await import('../dist/image-ops.mjs')
    let finished
    if (context.mode === 'inpaint') {
      const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(context.mask ?? ''))
      const [state, library] = await Promise.all([store.read(), libraryStore.read()])
      const original = match
        ? await readRefImage({ root: store.root, articles: state.articles, library, fetchImpl }, context.referenceRef).catch(() => null)
        : null
      if (!original) throw Object.assign(new Error('原图或涂抹区域已不存在，无法完成局部重绘。可以到服务商后台保存图片。'), { status: 409 })
      finished = ops.finishInpaint(original, raw, Buffer.from(match[1], 'base64'))
    } else if (context.mode === 'rewrite') {
      finished = ops.encodeImage(ops.fitToSize(ops.decodeImage(raw), context.width, context.height), 'png')
    } else {
      finished = ops.toRatio(raw, LIBRARY_ASPECTS[context.aspect]?.ratio ?? LIBRARY_ASPECTS.inline.ratio)
    }
    const file = await saveLibraryFile(store.root, finished)
    // 先入库成功再删记录；异常时先核实磁盘索引是否已持久化，确认未引用本次文件才删孤立文件。
    let record
    let duplicate = false
    try {
      const outcome = await libraryStore.update(async state => {
        const existing = (state.assets ?? []).find(item => item.recoveryId === recoveryId)
        if (existing) {
          if (await hasReadableFile(existing)) return { record: existing, duplicate: true }
          state.assets = state.assets.filter(item => item.id !== existing.id)
        }
        const created = addAssetRecord(state, {
          file, origin: context.mode, prompt: context.prompt, provider: entry.recovery.provider, model: context.model,
          parentRef: context.referenceRef ?? null,
        })
        created.recoveryId = recoveryId
        return { record: created, duplicate: false }
      })
      record = outcome.record
      duplicate = outcome.duplicate
    } catch (err) {
      const disk = await readLibraryAssetByRecoveryFromDisk(store.root, recoveryId)
      const referencedOnDisk = disk.status === 'unknown' || disk.asset?.id === file.id
      if (!referencedOnDisk) await removeLibraryFile(store.root, file.id, file.format).catch(() => {})
      throw err
    }
    if (duplicate) await removeLibraryFile(store.root, file.id, file.format).catch(() => {})
    return await finalize(record, duplicate ? null : finished)
  } finally {
    lease?.release()
  }
}

export function listLibraryJobs(store) {
  const jobs = table(store)
  pruneJobs(jobs)
  return [...jobs.values()]
    .map(({ finishedAt, mask, recoverable, ...job }) => {
      const slots = liveSlots({ recoverable })
      return { ...job, hasMask: Boolean(mask), ...(slots.length ? { recoverable: slots } : {}) }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function getLibraryJobMask(store, jobId) {
  const jobs = table(store)
  pruneJobs(jobs)
  const job = jobs.get(String(jobId ?? ''))
  if (!job?.mask) throw Object.assign(new Error('未找到对应的涂抹区域，可能已过期。'), { status: 404 })
  return job.mask
}

export function dismissLibraryJob(store, jobId) {
  const id = typeof jobId === 'string' ? jobId.trim() : ''
  if (!id) return false
  const jobs = table(store)
  const job = jobs.get(id)
  if (!job || job.status === 'running') return false
  return jobs.delete(id)
}

export async function resolveImageProvider(root) {
  const settings = await readSettings(root)
  const provider = settings.coverProvider
  const meta = providerMeta(provider)
  if (!(await hasImageProviderAuth(root, settings, provider))) throw Object.assign(new Error(meta.missingKeyError), { status: 400 })
  return { provider, ...imageProviderConfig(settings, provider), acceptsReference: acceptsReferenceImage(provider, settings) }
}

export async function validateGenerateInput(deps, body) {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) throw Object.assign(new Error('请先写一句提示词。'), { status: 400 })
  if (prompt.length > 2000) throw Object.assign(new Error('提示词不能超过 2000 字。'), { status: 400 })
  if (!LIBRARY_ASPECTS[body.aspect]) throw Object.assign(new Error('图片比例无效。'), { status: 400 })
  const count = body.count ?? 1
  if (!Number.isInteger(count) || count < 1 || count > 4) throw Object.assign(new Error('生成张数需要在 1 至 4 之间。'), { status: 400 })
  let bindTo = null
  if (body.bindTo != null) {
    const target = body.bindTo?.target
    if (target !== 'cover' && target !== 'inline' && target !== 'bag') {
      throw Object.assign(new Error('生成后仅支持绑定到封面候选、正文插图或选题袋。'), { status: 400 })
    }
    if ((target === 'cover' || target === 'inline') && !body.bindTo.articleId) {
      throw Object.assign(new Error('请选择要绑定的文章。'), { status: 400 })
    }
    if (target === 'inline') {
      if (!body.bindTo.blockId) throw Object.assign(new Error('请选择要挂插图的段落。'), { status: 400 })
      if (count > 1) throw Object.assign(new Error('预选绑定到插图段落时，每次只能生成 1 张。'), { status: 400 })
    }
    if (target === 'bag' && !body.bindTo.bagId) throw Object.assign(new Error('请选择要绑定的选题袋。'), { status: 400 })
    bindTo = {
      target,
      articleId: body.bindTo.articleId ?? null,
      blockId: body.bindTo.blockId ?? null,
      bagId: body.bindTo.bagId ?? null,
    }
  }
  const styleId = body.styleId || null
  const style = styleId ? await loadInlineStyle(styleId, join(deps.store.root, 'skills'), { storeRoot: deps.store.root }) : null
  const retryJobId = typeof body.retryJobId === 'string' && body.retryJobId.trim() ? body.retryJobId.trim() : null
  return { prompt, aspect: body.aspect, count, styleId, style, referenceRef: body.referenceRef ?? null, bindTo, retryJobId }
}

/** 启动文生图或图生图；立即返回任务对象，结果异步写入素材库。 */
export async function startLibraryGeneration(deps, input, { bindAfter = null } = {}) {
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const provider = await resolveImageProvider(store.root)
  if (input.referenceRef && !provider.acceptsReference) {
    throw Object.assign(new Error('当前自定义生图接口未开启图生图，不能基于参考图生成或精修。可以在「设置 → 生图模型」里开启（需要该服务支持 /images/edits）。'), { status: 400 })
  }
  const libraryStore = libraryStoreFor(store)
  let referenceImage = null
  if (input.referenceRef) {
    const [state, library] = await Promise.all([store.read(), libraryStore.read()])
    referenceImage = toDataUrl(await readRefImage({ root: store.root, articles: state.articles, library, fetchImpl }, input.referenceRef))
  }
  const job = {
    id: randomUUID(), kind: input.referenceRef ? 'img2img' : 'generate', status: 'running',
    prompt: input.prompt, aspect: input.aspect, count: input.count,
    styleId: input.styleId ?? null,
    referenceRef: input.referenceRef ?? null,
    bindTo: input.bindTo ?? null,
    done: 0, assetIds: [], errors: [], bindErrors: [],
    createdAt: new Date().toISOString(),
  }
  const lease = acquireJobLeaseSync(store.root, 'library', `gen-${job.id.slice(0, 8)}`, { ownerId, host: hostLabel, label: '图库生图', kind: 'library', jobId: job.id })
  table(store).set(job.id, job)
  if (input.retryJobId) await discardLibraryJob(store, input.retryJobId)
  const prompt = buildLibraryPrompt({ ...input, hasReference: Boolean(referenceImage) })
  const options = { ...libraryImageOptions(provider.provider, input.aspect), apiKey: provider.apiKey, model: provider.model, baseUrl: provider.baseUrl, ...(provider.compat ? { compat: provider.compat } : {}), format: 'png', referenceImage, storeRoot: store.root, subject: '图片' }
  const run = async () => {
    const { toRatio } = await import('../dist/image-ops.mjs')
    for (let index = 1; index <= input.count; index++) {
      let record = null
      try {
        const raw = await generateCoverImage(provider.provider, prompt, options, fetchImpl)
        const file = await saveLibraryFile(store.root, toRatio(raw, LIBRARY_ASPECTS[input.aspect].ratio))
        record = await libraryStore.update(state => addAssetRecord(state, {
          file, origin: job.kind, prompt: input.prompt, provider: provider.provider, model: provider.model,
          parentRef: input.referenceRef ?? null,
        }))
        job.assetIds.push(record.id)
      } catch (err) {
        const reason = formatLibraryJobError(err, provider.apiKey)
        console.error(`[library-jobs] ${job.kind} failed (job=${job.id}, provider=${provider.provider}, model=${provider.model || '-'}, baseUrl=${provider.baseUrl || 'default'}, index=${index}): ${reason}`)
        job.errors.push(`第 ${index} 张：${reason}`)
        await rememberRecovery(store, job, err, index, {
          mode: job.kind, prompt: input.prompt, aspect: input.aspect, count: input.count, styleId: input.styleId ?? null,
          model: provider.model, referenceRef: input.referenceRef ?? null, bindTo: input.bindTo ?? null,
        })
        if (err.nonRetryable) {
          job.done = index
          break
        }
        job.done = index
        continue
      }
      if (bindAfter && record) {
        try {
          await bindAfter(record)
        } catch (err) {
          job.bindErrors.push(`第 ${index} 张绑定失败：${err.message}`)
        }
      }
      job.done = index
    }
  }
  run().finally(() => {
    job.status = !job.assetIds.length ? 'failed' : (job.errors.length || job.bindErrors.length) ? 'partial' : 'succeeded'
    job.finishedAt = Date.now()
    lease.release()
  })
  return job
}

export const INPAINT_PROMPT = instruction => [
  'Edit the supplied image. A bright magenta outline marks the only region you may change.',
  `Inside that region: ${instruction}`,
  'Outside the outline, reproduce the image exactly: same composition, framing, colors, text and details.',
  'Do not draw the magenta outline in the result. Keep the same aspect ratio.',
].join('\n')

export const REWRITE_PROMPT = instruction => [
  'Use the supplied image as the base.',
  instruction,
  'Keep the overall composition and aspect ratio unless the instruction asks otherwise. Do not add watermarks, logos or extra text.',
].join('\n')

const nearestAspect = (width, height) => {
  const ratio = width / height
  return Object.entries(LIBRARY_ASPECTS).sort(([, a], [, b]) => Math.abs(a.ratio[0] / a.ratio[1] - ratio) - Math.abs(b.ratio[0] / b.ratio[1] - ratio))[0][0]
}

export async function startLibraryEdit(deps, body) {
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
  if (!instruction) throw Object.assign(new Error('请先写一句改法。'), { status: 400 })
  if (instruction.length > 1000) throw Object.assign(new Error('改法不能超过 1000 字。'), { status: 400 })
  if (!['inpaint', 'rewrite'].includes(body.mode)) throw Object.assign(new Error('精修方式无效。'), { status: 400 })
  let mask = null
  if (body.mode === 'inpaint') {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.mask ?? ''))
    if (!match) throw Object.assign(new Error('请先涂出要修改的区域。'), { status: 400 })
    mask = Buffer.from(match[1], 'base64')
  }
  const provider = await resolveImageProvider(store.root)
  if (!provider.acceptsReference) {
    throw Object.assign(new Error('当前自定义生图接口未开启图生图，不能基于参考图生成或精修。可以在「设置 → 生图模型」里开启（需要该服务支持 /images/edits）。'), { status: 400 })
  }
  const libraryStore = libraryStoreFor(store)
  const [state, library] = await Promise.all([store.read(), libraryStore.read()])
  const original = await readRefImage({ root: store.root, articles: state.articles, library, fetchImpl }, body.ref)
  const ops = await import('../dist/image-ops.mjs')
  const { width, height } = ops.decodeImage(original)
  const reference = body.mode === 'inpaint' ? ops.inpaintReference(original, mask) : original
  const job = {
    id: randomUUID(), kind: body.mode, status: 'running', prompt: instruction, aspect: nearestAspect(width, height),
    referenceRef: body.ref ?? null,
    mask: body.mode === 'inpaint' ? String(body.mask) : null,
    count: 1, done: 0, assetIds: [], errors: [], bindErrors: [], createdAt: new Date().toISOString(),
  }
  const lease = acquireJobLeaseSync(store.root, 'library', `edit-${job.id.slice(0, 8)}`, {
    ownerId, host: hostLabel, label: body.mode === 'inpaint' ? '局部重绘' : '整图改写', kind: 'library', jobId: job.id,
  })
  table(store).set(job.id, job)
  if (body.retryJobId) await discardLibraryJob(store, body.retryJobId)
  const prompt = body.mode === 'inpaint' ? INPAINT_PROMPT(instruction) : REWRITE_PROMPT(instruction)
  const options = {
    ...libraryImageOptions(provider.provider, job.aspect),
    apiKey: provider.apiKey, model: provider.model, baseUrl: provider.baseUrl,
    ...(provider.compat ? { compat: provider.compat } : {}),
    format: 'png', referenceImage: toDataUrl(reference), storeRoot: store.root, subject: '图片',
  }
  const run = async () => {
    try {
      const raw = await generateCoverImage(provider.provider, prompt, options, fetchImpl)
      const finished = body.mode === 'inpaint'
        ? ops.finishInpaint(original, raw, mask)
        : ops.encodeImage(ops.fitToSize(ops.decodeImage(raw), width, height), 'png')
      const file = await saveLibraryFile(store.root, finished)
      const record = await libraryStore.update(next => addAssetRecord(next, {
        file, origin: body.mode, prompt: instruction, provider: provider.provider, model: provider.model, parentRef: body.ref,
      }))
      job.assetIds.push(record.id)
    } catch (err) {
      const reason = formatLibraryJobError(err, provider.apiKey)
      console.error(`[library-jobs] ${job.kind} failed (job=${job.id}, provider=${provider.provider}, model=${provider.model || '-'}, baseUrl=${provider.baseUrl || 'default'}): ${reason}`)
      job.errors.push(reason)
      await rememberRecovery(store, job, err, 1, {
        mode: body.mode, prompt: instruction, aspect: job.aspect, count: 1, model: provider.model,
        referenceRef: body.ref ?? null, mask: job.mask, width, height,
      })
    } finally {
      job.done = 1
    }
  }
  run().finally(() => {
    job.status = job.assetIds.length ? 'succeeded' : 'failed'
    if (job.status === 'succeeded') job.mask = null
    job.finishedAt = Date.now()
    lease.release()
  })
  return job
}
