// 独立视频作品持久化存储（与 newspic-store.js 平行）：
// - video_works/<workId>/project.json  完整作品工程（Brief、Facts、AudioClips、AssetManifest、qaWaivers、Scenes）
// - video_works/<workId>/assets/       固化创作素材与已确认音频（随本地备份，暂不云同步）
// - video_works/index.json             可重建的作品摘要索引
// - .video-cache/<workId>/             宿主机本地缓存（不备份、不同步、恢复时原地保留）
// - .video-exports/<workId>/           宿主机默认导出成品（不备份、不同步、恢复时原地保留）
import { createHash } from 'node:crypto'
import { access, mkdir, readdir, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { readJsonSafe, writeFileAtomicReplace, writeJsonAtomic } from './fs-json.js'
import { JsonStore, withFileLock } from './store.js'
import {
  VIDEO_ASSET_MAX_BYTES,
  VIDEO_WORK_SCHEMA_VERSION,
  assertValidVideoAssetId,
  assertValidVideoWorkId,
  createQaWaiver,
  createVideoWork,
  isValidVideoWorkId,
  normalizeVideoAssetExt,
  summarizeVideoWork,
  validateVideoWork,
} from './video-work-model.js'

const INDEX_EMPTY = { schemaVersion: VIDEO_WORK_SCHEMA_VERSION, items: {} }
const PATCH_ALLOWLIST = new Set([
  'title',
  'status',
  'sourceRef',
  'aspectRatio',
  'stylePackId',
  'brief',
  'facts',
  'audioClips',
  'assetManifest',
  'qaWaivers',
  'scenes',
])

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function toBytes(raw) {
  if (raw instanceof Uint8Array && raw.constructor === Uint8Array) return raw
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
  return null
}

function nextRev(work, expectedRev, { allowUnchecked = false } = {}) {
  if (!work || typeof work.rev !== 'number') {
    throw bad('视频作品缺少修订号', 500)
  }
  if (expectedRev === undefined || expectedRev === null) {
    if (!allowUnchecked) throw bad('缺少修订号（expectedRev），请刷新后重试', 400, { code: 'VIDEO_WORK_REV_REQUIRED' })
    return work.rev + 1
  }
  if (work.rev !== expectedRev) {
    throw bad('视频作品已被其他窗口更新，请刷新后重试', 409, {
      code: 'VIDEO_WORK_REV_CONFLICT',
      latest: summarizeVideoWork(work),
    })
  }
  return work.rev + 1
}

export class VideoWorkStore {
  constructor(root) {
    this.root = root
    this.baseDir = join(root, 'video_works')
    this.indexStore = new JsonStore(root, { file: 'video_works/index.json', empty: INDEX_EMPTY })
    this.problems = []
  }

  reset() {
    this.indexStore.reset()
    this.problems = []
  }

  workDir(workId) {
    assertValidVideoWorkId(workId)
    return join(this.baseDir, workId)
  }

  projectFile(workId) {
    return join(this.workDir(workId), 'project.json')
  }

  assetsDir(workId) {
    return join(this.workDir(workId), 'assets')
  }

  workLockFile(workId) {
    assertValidVideoWorkId(workId)
    return join(this.baseDir, '.locks', `${workId}.lock`)
  }

  cacheDirFor(workId) {
    assertValidVideoWorkId(workId)
    return join(this.root, '.video-cache', workId)
  }

  exportsDirFor(workId) {
    assertValidVideoWorkId(workId)
    return join(this.root, '.video-exports', workId)
  }

  async readProjectStrict(workId) {
    assertValidVideoWorkId(workId)
    const file = this.projectFile(workId)
    const res = await readJsonSafe(file)
    if (res.status === 'missing') throw bad(`视频作品不存在：${workId}`, 404)
    if (res.status === 'corrupt') {
      const msg = `视频作品 ${workId} 文件已损坏，已改名保留以便恢复`
      this.problems.push({ workId, file, message: msg })
      throw bad(msg, 500, { code: 'VIDEO_WORK_CORRUPT', recoverable: true })
    }
    if (res.status === 'backup') {
      this.problems.push({ workId, file, message: `视频作品 ${workId} 主文件损坏，已回退到上一版备份` })
    }
    return validateVideoWork(res.value)
  }

  async syncIndexForWork(work) {
    const summary = summarizeVideoWork(work)
    await this.indexStore.update(index => {
      index.schemaVersion = VIDEO_WORK_SCHEMA_VERSION
      index.items ||= {}
      index.items[work.workId] = summary
    })
    return summary
  }

  async removeFromIndex(workId) {
    await this.indexStore.update(index => {
      index.items ||= {}
      delete index.items[workId]
    })
  }

  async rebuildIndex() {
    const dirEntries = await readdir(this.baseDir).catch(err => (err.code === 'ENOENT' ? [] : Promise.reject(err)))
    const items = {}
    const problems = []
    for (const workId of dirEntries) {
      if (!isValidVideoWorkId(workId)) continue
      try {
        const work = await this.readProjectStrict(workId)
        items[workId] = summarizeVideoWork(work)
      } catch (err) {
        problems.push({ workId, message: err.message })
      }
    }
    await this.indexStore.update(index => {
      index.schemaVersion = VIDEO_WORK_SCHEMA_VERSION
      index.items = items
    })
    return { items: Object.values(items), problems }
  }

  async readIndex() {
    const idx = await this.indexStore.read()
    if (!idx || !idx.items || typeof idx.items !== 'object' || Array.isArray(idx.items)) {
      await this.rebuildIndex()
      return this.indexStore.read()
    }
    const existingDirs = await readdir(this.baseDir).catch(err => (err.code === 'ENOENT' ? [] : Promise.reject(err)))
    const validDirs = existingDirs.filter(isValidVideoWorkId)
    if (validDirs.length > 0 && Object.keys(idx.items).length === 0) {
      await this.rebuildIndex()
      return this.indexStore.read()
    }
    return idx
  }

  async list({ sourceArticleId = null, status = null, sortBy = 'updatedAt' } = {}) {
    const idx = await this.readIndex()
    let items = Object.values(idx.items ?? {})
    if (sourceArticleId) items = items.filter(item => item.sourceRef?.id === sourceArticleId)
    if (status) items = items.filter(item => item.status === status)
    items.sort((a, b) => {
      if (sortBy === 'createdAt') {
        return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')) || a.workId.localeCompare(b.workId)
      }
      return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.workId.localeCompare(b.workId)
    })
    return items
  }

  async get(workId) {
    return this.readProjectStrict(workId)
  }

  async create(payload = {}) {
    const work = createVideoWork(payload)
    const file = this.projectFile(work.workId)
    const dir = this.workDir(work.workId)
    return withFileLock(this.workLockFile(work.workId), async () => {
      const existing = await readJsonSafe(file)
      if (existing.status === 'ok' || existing.status === 'backup') {
        throw bad(`视频作品已存在：${work.workId}`, 409)
      }
      await mkdir(dir, { recursive: true })
      await writeJsonAtomic(file, work)
      await this.syncIndexForWork(work)
      return work
    })
  }

  async update(workId, patch, { expectedRev, allowUnchecked = false, now = new Date().toISOString() } = {}) {
    assertValidVideoWorkId(workId)
    const file = this.projectFile(workId)
    return withFileLock(this.workLockFile(workId), async () => {
      const current = await this.readProjectStrict(workId)
      const rev = nextRev(current, expectedRev, { allowUnchecked })
      const draft = structuredClone(current)
      if (typeof patch === 'function') {
        await patch(draft)
      } else if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
        for (const [key, value] of Object.entries(patch)) {
          if (PATCH_ALLOWLIST.has(key) && Object.hasOwn(patch, key)) {
            draft[key] = structuredClone(value)
          }
        }
      }
      draft.schemaVersion = VIDEO_WORK_SCHEMA_VERSION
      draft.workId = current.workId
      draft.createdAt = current.createdAt
      draft.rev = rev
      draft.updatedAt = now
      validateVideoWork(draft)
      await writeJsonAtomic(file, draft)
      await this.syncIndexForWork(draft)
      return draft
    })
  }

  async delete(workId) {
    assertValidVideoWorkId(workId)
    await withFileLock(this.workLockFile(workId), async () => {
      await rm(this.workDir(workId), { recursive: true, force: true })
      await this.removeFromIndex(workId)
    })
  }

  async materializeAsset(workId, {
    id,
    kind = 'image',
    ext,
    bytes,
    sourceType = 'unknown',
    sourceOrigin = '',
    pinned = false,
    now = new Date().toISOString(),
  } = {}) {
    assertValidVideoWorkId(workId)
    const safeId = assertValidVideoAssetId(id)
    const safeExt = normalizeVideoAssetExt(ext)
    const buf = toBytes(bytes)
    if (!buf || buf.byteLength === 0) {
      throw bad('素材内容不能为空', 400)
    }
    if (buf.byteLength > VIDEO_ASSET_MAX_BYTES) {
      throw bad(`素材大小超出 24 MB 上限（实际 ${(buf.byteLength / (1024 * 1024)).toFixed(1)} MB）`, 400)
    }
    const sha256 = createHash('sha256').update(buf).digest('hex')
    const relPath = `assets/${safeId}.${safeExt}`
    const assetsRoot = resolve(this.assetsDir(workId))
    const absPath = resolve(this.workDir(workId), relPath)
    if (!absPath.startsWith(`${assetsRoot}${sep}`)) {
      throw bad(`非法素材目标路径：${relPath}`, 400)
    }
    const entry = {
      id: safeId,
      kind: typeof kind === 'string' && kind.trim() ? kind.trim() : 'image',
      relPath,
      sha256,
      bytes: buf.byteLength,
      sourceType: typeof sourceType === 'string' ? sourceType : 'unknown',
      sourceOrigin: typeof sourceOrigin === 'string' ? sourceOrigin : '',
    }
    const file = this.projectFile(workId)
    await withFileLock(this.workLockFile(workId), async () => {
      const current = await this.readProjectStrict(workId)
      await writeFileAtomicReplace(absPath, buf, { mode: 0o600 })
      const draft = structuredClone(current)
      const prevEntry = [
        ...draft.assetManifest.original,
        ...draft.assetManifest.pinnedGenerated,
      ].find(item => item?.id === safeId)
      draft.assetManifest.original = draft.assetManifest.original.filter(item => item?.id !== safeId)
      draft.assetManifest.pinnedGenerated = draft.assetManifest.pinnedGenerated.filter(item => item?.id !== safeId)
      const targetBucket = pinned === true ? draft.assetManifest.pinnedGenerated : draft.assetManifest.original
      targetBucket.push(structuredClone(entry))
      draft.rev = current.rev + 1
      draft.updatedAt = now
      validateVideoWork(draft)
      await writeJsonAtomic(file, draft)
      await this.syncIndexForWork(draft)
      if (prevEntry?.relPath && prevEntry.relPath !== relPath) {
        const oldAbs = resolve(this.workDir(workId), prevEntry.relPath)
        if (oldAbs.startsWith(`${assetsRoot}${sep}`)) {
          await rm(oldAbs, { force: true }).catch(() => {})
        }
      }
    })
    return entry
  }

  async resolveAssetPath(workId, assetId) {
    assertValidVideoWorkId(workId)
    const safeId = assertValidVideoAssetId(assetId)
    const project = await this.get(workId)
    const allEntries = [
      ...(project.assetManifest?.original ?? []),
      ...(project.assetManifest?.pinnedGenerated ?? []),
    ]
    const entry = allEntries.find(item => item?.id === safeId)
    if (!entry) {
      throw bad(`作品 ${workId} 中未登记素材：${safeId}`, 404)
    }
    if (
      typeof entry.relPath !== 'string'
      || !entry.relPath.startsWith('assets/')
      || entry.relPath.includes('\\')
      || entry.relPath.includes('\0')
      || entry.relPath.split('/').some(seg => !seg || seg === '.' || seg === '..')
    ) {
      throw bad(`非法素材路径：${entry.relPath}`, 400)
    }
    const assetsRoot = resolve(this.assetsDir(workId))
    const absPath = resolve(this.workDir(workId), entry.relPath)
    if (!absPath.startsWith(`${assetsRoot}${sep}`)) {
      throw bad(`素材路径越界：${entry.relPath}`, 400)
    }
    try {
      await access(absPath)
    } catch (err) {
      if (err.code === 'ENOENT') throw bad(`素材文件不存在：${entry.relPath}`, 404)
      throw err
    }
    return { absPath, entry: structuredClone(entry) }
  }

  async addWaiver(workId, waiverRecord, { expectedRev, allowUnchecked = false, now = new Date().toISOString() } = {}) {
    if (!waiverRecord || typeof waiverRecord !== 'object' || Array.isArray(waiverRecord)) {
      throw bad('豁免记录格式无效', 400)
    }
    const normalized = createQaWaiver({
      ...waiverRecord,
      createdAt: waiverRecord.createdAt || now,
    })
    if (!normalized.ruleId) throw bad('豁免记录缺少 ruleId', 400)
    if (!normalized.reason) throw bad('豁免记录必须填写 reason', 400)
    return this.update(workId, draft => {
      draft.qaWaivers.push(normalized)
    }, { expectedRev, allowUnchecked, now })
  }
}
