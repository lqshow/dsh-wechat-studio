// Obsidian 草稿箱推送任务台账：纯 JS 状态管理、进度事件归约、微信图床缓存复用与本机缩略图映射。
import { LOCAL_HOST } from './convert.js'

const MAX_MEDIA_CACHE = 400
const LOCAL_PREFIX = `https://${LOCAL_HOST}/`

let seq = 0

function nextJobId() {
  seq += 1
  return `obs-draft-${Date.now()}-${seq}`
}

export function isLocalPlaceholderUrl(url) {
  return String(url ?? '').startsWith(LOCAL_PREFIX)
}

function truncateLabel(name) {
  return name.length > 28 ? `${name.slice(0, 14)}…${name.slice(-10)}` : name
}

export function shortObsidianImageLabel(url, index, imagesByUrl = null) {
  const fallback = `素材 ${String(index + 1).padStart(2, '0')}`
  const raw = String(url ?? '')
  const decodedRaw = raw.replace(/&amp;/g, '&')
  const meta = imagesByUrl?.get(raw) ?? imagesByUrl?.get(decodedRaw) ?? null
  if (meta && (meta.kind === 'local' || meta.kind === 'missing')) {
    const source = String(meta.path || meta.link || '').trim()
    const base = source.split('/').filter(Boolean).pop() || source
    if (base) return truncateLabel(base)
  }
  try {
    const parsed = new URL(decodedRaw)
    const segment = parsed.pathname.split('/').filter(Boolean).pop() ?? ''
    const decoded = decodeURIComponent(segment).trim()
    if (!decoded) return fallback
    return truncateLabel(decoded)
  } catch {
    return fallback
  }
}

function buildImageItem(url, index, imagesByUrl) {
  return {
    index,
    url,
    label: shortObsidianImageLabel(url, index, imagesByUrl),
    status: 'pending',
    format: null,
    originalBytes: null,
    finalBytes: null,
    compressed: false,
    cached: false,
    attempt: 1,
    maxAttempts: 1,
    retried: false,
    error: null,
  }
}

export function createDraftJob({ id = nextJobId(), filePath = '', cover = null, now = Date.now() } = {}) {
  return {
    id,
    filePath,
    status: 'running',
    stage: 'auth',
    failedStage: null,
    startedAt: now,
    finishedAt: null,
    updatedAt: now,
    cover: {
      status: 'pending',
      usingPlaceholder: !cover,
      bytes: cover?.buffer?.length ?? null,
      error: null,
    },
    totalImages: 0,
    images: [],
    previewMap: {},
    mediaId: null,
    updated: false,
    warnings: [],
    colophon: null,
    error: null,
    errcode: null,
  }
}

export function applyDraftProgressEvent(job, event, { imagesByUrl = null, now = Date.now() } = {}) {
  if (!job || !event || typeof event !== 'object') return false
  job.updatedAt = now
  if (event.type === 'stage' && typeof event.stage === 'string') {
    job.stage = event.stage
    if (event.stage === 'cover') {
      job.cover = {
        ...job.cover,
        usingPlaceholder: event.usingPlaceholder !== undefined ? Boolean(event.usingPlaceholder) : job.cover.usingPlaceholder,
        bytes: event.bytes !== undefined ? event.bytes : job.cover.bytes,
      }
    }
    return true
  }
  if (event.type === 'cover') {
    job.cover = {
      status: event.status ?? job.cover.status,
      usingPlaceholder: event.usingPlaceholder !== undefined ? Boolean(event.usingPlaceholder) : job.cover.usingPlaceholder,
      bytes: event.bytes !== undefined ? event.bytes : job.cover.bytes,
      error: event.error ?? null,
    }
    return true
  }
  if (event.type === 'images:init') {
    const urls = Array.isArray(event.urls) ? event.urls : []
    const sameList = job.images.length === urls.length
      && job.images.every((item, idx) => item.url === urls[idx])
    if (!sameList) {
      job.images = urls.map((url, idx) => buildImageItem(url, idx, imagesByUrl))
    }
    job.totalImages = Math.max(urls.length, Number(event.total) || 0)
    return true
  }
  if (event.type === 'image' && Number.isInteger(event.index) && job.images[event.index]) {
    const target = job.images[event.index]
    if (event.status) target.status = event.status
    if (event.format !== undefined) target.format = event.format
    if (event.originalBytes !== undefined) target.originalBytes = event.originalBytes
    if (event.finalBytes !== undefined) target.finalBytes = event.finalBytes
    if (event.compressed !== undefined) target.compressed = Boolean(event.compressed)
    if (event.cached !== undefined) target.cached = Boolean(event.cached)
    if (event.attempt !== undefined) target.attempt = Number(event.attempt) || 1
    if (event.maxAttempts !== undefined) target.maxAttempts = Number(event.maxAttempts) || 1
    if (event.retried !== undefined) target.retried = Boolean(event.retried)
    if (event.error !== undefined) target.error = event.error
    else if (event.status === 'done') target.error = null
    return true
  }
  return false
}

export function createWechatUploadCache(storeMap, { appId = '', images = [], resolveLocalVersion = null } = {}) {
  const prefix = String(appId ?? '').trim()
  if (!prefix || !(storeMap instanceof Map)) return null
  const byUrl = new Map()
  for (const image of images) {
    if (image?.url) byUrl.set(image.url, image)
  }
  const cacheKeyFor = decodedUrl => {
    const raw = String(decodedUrl ?? '').trim()
    if (!raw) return null
    if (isLocalPlaceholderUrl(raw)) {
      const meta = byUrl.get(raw)
      if (!meta || meta.kind !== 'local' || !meta.path) return null
      const ver = typeof resolveLocalVersion === 'function' ? String(resolveLocalVersion(meta.path) ?? '') : ''
      return `${prefix}\u0000vault:${meta.path}:${ver}`
    }
    return `${prefix}\u0000url:${raw}`
  }
  return {
    get(decodedUrl) {
      const key = cacheKeyFor(decodedUrl)
      return key ? (storeMap.get(key) ?? null) : null
    },
    set(decodedUrl, entry) {
      const key = cacheKeyFor(decodedUrl)
      if (!key || !entry?.url) return
      if (storeMap.has(key)) storeMap.delete(key)
      storeMap.set(key, { ...entry, updatedAt: Date.now() })
      while (storeMap.size > MAX_MEDIA_CACHE) {
        const oldest = storeMap.keys().next().value
        if (oldest === undefined) break
        storeMap.delete(oldest)
      }
    },
  }
}

export function createDraftPushTracker() {
  const jobs = new Map()
  const mediaCache = new Map()
  const listeners = new Set()

  const emit = filePath => {
    for (const listener of listeners) {
      try {
        listener(filePath, jobs.get(filePath) ?? null)
      } catch {
        // 单个订阅者异常不影响其余视图
      }
    }
  }

  return {
    mediaCache,

    getJob(filePath) {
      return filePath ? (jobs.get(filePath) ?? null) : null
    },

    isRunning(filePath) {
      return Boolean(filePath && jobs.get(filePath)?.status === 'running')
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },

    start(filePath, { cover = null } = {}) {
      const job = createDraftJob({ filePath, cover })
      jobs.set(filePath, job)
      emit(filePath)
      return job
    },

    updateCoverMeta(filePath, jobId, cover) {
      const job = jobs.get(filePath)
      if (!job || job.id !== jobId) return
      job.cover = {
        ...job.cover,
        usingPlaceholder: !cover,
        bytes: cover?.buffer?.length ?? null,
      }
      job.updatedAt = Date.now()
      emit(filePath)
    },

    progress(filePath, jobId, event, imagesByUrl = null) {
      const job = jobs.get(filePath)
      if (!job || job.id !== jobId) return
      if (applyDraftProgressEvent(job, event, { imagesByUrl })) emit(filePath)
    },

    setPreviewUrls(filePath, jobId, entries) {
      const job = jobs.get(filePath)
      if (!job || job.id !== jobId || !entries) return
      let changed = false
      for (const [url, dataUrl] of Object.entries(entries)) {
        if (dataUrl && job.previewMap[url] !== dataUrl) {
          job.previewMap[url] = dataUrl
          changed = true
        }
      }
      if (changed) emit(filePath)
    },

    succeed(filePath, jobId, { mediaId = null, updated = false, warnings = [], colophon = null } = {}) {
      const job = jobs.get(filePath)
      if (!job || job.id !== jobId) return
      const now = Date.now()
      job.status = 'succeeded'
      job.stage = 'done'
      job.finishedAt = now
      job.updatedAt = now
      job.mediaId = mediaId
      job.updated = Boolean(updated)
      job.warnings = Array.isArray(warnings) ? warnings.filter(Boolean).map(String) : []
      job.colophon = colophon ?? null
      emit(filePath)
    },

    fail(filePath, jobId, err) {
      const job = jobs.get(filePath)
      if (!job || job.id !== jobId) return
      const now = Date.now()
      job.status = 'failed'
      job.failedStage = job.stage
      job.finishedAt = now
      job.updatedAt = now
      job.error = err?.message ? String(err.message) : '推送到公众号草稿箱失败，请稍后重试。'
      job.errcode = err?.errcode ?? null
      emit(filePath)
    },

    dismiss(filePath, jobId) {
      const job = jobs.get(filePath)
      if (!job || job.status === 'running') return false
      if (jobId && job.id !== jobId) return false
      jobs.delete(filePath)
      emit(filePath)
      return true
    },

    createUploadCache(options) {
      return createWechatUploadCache(mediaCache, options)
    },
  }
}
