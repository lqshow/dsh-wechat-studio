// Shared M1/M2 cloud config, snapshot, incremental sync, GC, and encrypted secrets service across Chrome, DSH, and Antigravity.
// Zero node: imports.
import {
  SYNC_JOURNAL_PATH,
  readSyncConfig,
  readSyncState,
  resetSyncBase,
  writeSyncConfig,
  writeSyncState,
} from './cloud-config.js'
import { repairMissingRemoteBlobs, runCloudGc } from './cloud-gc.js'
import { createR2Backend } from './cloud-r2.js'
import { resetEncryptedSecrets, syncEncryptedSecrets } from './cloud-secrets.js'
import {
  SNAPSHOT_LIMITS,
  createCloudSnapshot,
  deleteCloudSnapshot,
  inspectCloudSnapshot,
  listCloudSnapshots,
  restoreCloudSnapshot,
} from './cloud-snapshots.js'
import {
  checkCloudUpdates,
  publishWorkspaceAsLatest,
  recoverSyncJournal,
  runCloudSync,
} from './cloud-sync.js'

const DEFAULT_PREFIX = 'wechat-studio-sync'
const SYNC_STAGING_DIR = '/workspace/.sync-staging'

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 })
}

/**
 * Mask an API secret for public display without exposing plaintext.
 */
export function maskSecret(value) {
  const secret = typeof value === 'string' ? value.trim() : ''
  if (!secret) return ''
  return secret.length > 8 ? `${secret.slice(0, 3)}••••${secret.slice(-4)}` : '••••'
}

function computeConfigIdentity(config) {
  if (!config || config.backendKind !== 'r2' || !config.r2) return null
  const accountId = String(config.r2.accountId ?? '').trim()
  const bucket = String(config.r2.bucket ?? '').trim()
  const prefix = String(config.r2.prefix ?? '').trim() || DEFAULT_PREFIX
  if (!accountId || !bucket) return null
  return `r2:${accountId}:${bucket}:${prefix}`
}

function toPublicCloudConfig(config, settings, { host }) {
  const imgR2 = settings?.r2 ?? {}
  const r2 = config?.r2 ?? {}
  const secret = typeof r2.secretAccessKey === 'string' ? r2.secretAccessKey : ''
  return {
    backendKind: config?.backendKind ?? null,
    encryptSecrets: Boolean(config?.encryptSecrets),
    identity: computeConfigIdentity(config),
    r2: {
      accountId: String(r2.accountId ?? ''),
      accessKeyId: String(r2.accessKeyId ?? ''),
      bucket: String(r2.bucket ?? ''),
      prefix: String(r2.prefix ?? DEFAULT_PREFIX),
      privateConfirmed: Boolean(r2.privateConfirmed),
      hasSecretAccessKey: Boolean(secret),
      secretAccessKeyMask: maskSecret(secret),
    },
    imageHostR2: {
      available: Boolean(imgR2.accountId && imgR2.accessKeyId && imgR2.secretAccessKey),
      accountId: String(imgR2.accountId ?? ''),
      accessKeyId: String(imgR2.accessKeyId ?? ''),
      bucket: String(imgR2.bucket ?? ''),
      hasSecretAccessKey: Boolean(imgR2.secretAccessKey),
    },
    limits: {
      maxTotalBytes: host === 'chrome' ? SNAPSHOT_LIMITS.chrome : SNAPSHOT_LIMITS.desktop,
      maxKeep: SNAPSHOT_LIMITS.maxKeep,
    },
  }
}

function resolveNextConfig(payload, { existing, settings, forTest = false } = {}) {
  const body = payload && typeof payload === 'object' ? payload : {}
  if (forTest && Object.keys(body).length === 0) {
    if (!existing || !existing.backendKind) throw badRequest('请先配置并启用云端存储后端。')
    return existing
  }
  const backendKind = body.backendKind !== undefined ? (body.backendKind ?? null) : (existing?.backendKind ?? null)
  if (backendKind === 'gdrive') {
    throw badRequest('Google Drive 后端即将支持，当前请选择 Cloudflare R2 私有桶。')
  }
  if (backendKind === null) {
    return { backendKind: null, encryptSecrets: Boolean(body.encryptSecrets) }
  }
  if (backendKind !== 'r2') {
    throw badRequest(`不支持的云端后端类型：${backendKind}`)
  }

  const inR2 = body.r2 && typeof body.r2 === 'object' ? body.r2 : {}
  const reuseImage = body.reuseImageR2Credentials === true
  const imgR2 = settings?.r2 ?? {}
  const prevR2 = existing?.r2 ?? {}

  let accountId = typeof inR2.accountId === 'string' ? inR2.accountId.trim() : String(prevR2.accountId ?? '').trim()
  let accessKeyId = typeof inR2.accessKeyId === 'string' ? inR2.accessKeyId.trim() : String(prevR2.accessKeyId ?? '').trim()
  const typedSecret = typeof inR2.secretAccessKey === 'string' ? inR2.secretAccessKey.trim() : ''
  let secretAccessKey = typedSecret

  if (reuseImage) {
    if (!imgR2.accountId || !imgR2.accessKeyId || !imgR2.secretAccessKey) {
      throw badRequest('图床 R2 凭证未完整配置，无法复用。')
    }
    if (inR2.accountId !== undefined && accountId && accountId !== imgR2.accountId) {
      throw badRequest('当前 Account ID 与图床 R2 不一致，无法复用图床密钥，请直接填写 Secret Access Key。')
    }
    if (inR2.accessKeyId !== undefined && accessKeyId && accessKeyId !== imgR2.accessKeyId) {
      throw badRequest('当前 Access Key ID 与图床 R2 不一致，无法复用图床密钥，请直接填写 Secret Access Key。')
    }
    accountId = imgR2.accountId
    accessKeyId = imgR2.accessKeyId
    if (!secretAccessKey) secretAccessKey = imgR2.secretAccessKey
  } else if (!secretAccessKey) {
    if (prevR2.secretAccessKey && prevR2.accountId === accountId && prevR2.accessKeyId === accessKeyId) {
      secretAccessKey = prevR2.secretAccessKey
    }
  }

  const bucket = typeof inR2.bucket === 'string' ? inR2.bucket.trim() : String(prevR2.bucket ?? '').trim()
  const prefix = typeof inR2.prefix === 'string' ? inR2.prefix.trim() : (prevR2.prefix ?? '')
  const privateConfirmed = inR2.privateConfirmed !== undefined ? inR2.privateConfirmed === true : Boolean(prevR2.privateConfirmed)

  return {
    backendKind: 'r2',
    encryptSecrets: body.encryptSecrets !== undefined ? Boolean(body.encryptSecrets) : Boolean(existing?.encryptSecrets),
    r2: {
      accountId,
      accessKeyId,
      secretAccessKey,
      bucket,
      prefix,
      privateConfirmed,
    },
  }
}

function shortRandomToken() {
  const bytes = new Uint8Array(4)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

async function resolveDeviceInfo(vfs, { host, deviceName }) {
  let state = null
  try {
    state = await readSyncState(vfs)
  } catch {
    state = null
  }
  if (state?.deviceId) {
    return {
      deviceId: state.deviceId,
      deviceName: state.deviceName || deviceName || host,
    }
  }
  const nextDeviceId = `d${shortRandomToken().slice(0, 7)}`
  const nextDeviceName = deviceName || host
  await writeSyncState(vfs, {
    ...(state || {}),
    deviceId: nextDeviceId,
    deviceName: nextDeviceName,
    backendKind: state?.backendKind ?? null,
    backendIdentity: state?.backendIdentity ?? null,
    baseRevision: state?.baseRevision ?? null,
    baseFiles: state?.baseFiles ?? {},
    baseProviders: state?.baseProviders ?? {},
    lastSecretsGenerationId: state?.lastSecretsGenerationId ?? null,
    lastSecretsRevision: state?.lastSecretsRevision ?? 0,
    lastSecretsFieldHashes: state?.lastSecretsFieldHashes ?? {},
  })
  return { deviceId: nextDeviceId, deviceName: nextDeviceName }
}

function requireSnapshotKey(payload) {
  const key = typeof payload?.key === 'string' ? payload.key.trim() : ''
  if (!key) throw badRequest('缺少云端快照标识 key。')
  return key
}

/**
 * Create the host-agnostic M1 cloud config and snapshot API over a VFS and settings reader.
 */
export function createCloudApi({
  vfs,
  readSettings,
  host = 'chrome',
  version = '',
  deviceName = '',
  providerStore = null,
  isBusy = () => false,
  fetchImpl = globalThis.fetch,
  createCloudBackend = null,
  onRestored = null,
  ensurePermission = null,
} = {}) {
  async function loadConfigAndSettings() {
    const [config, settings] = await Promise.all([
      readSyncConfig(vfs),
      Promise.resolve(readSettings()).catch(() => ({})),
    ])
    return { config, settings }
  }

  async function buildBackend(config, { interactive = false } = {}) {
    if (!config || !config.backendKind) {
      throw badRequest('请先配置并保存云端存储后端。')
    }
    if (config.backendKind === 'r2') {
      if (!config.r2?.accountId || !config.r2?.accessKeyId || !config.r2?.secretAccessKey || !config.r2?.bucket) {
        throw badRequest('R2 配置不完整，请填写 Account ID、Access Key ID、Secret Access Key 和 Bucket。')
      }
      if (typeof ensurePermission === 'function') {
        await ensurePermission(config.r2.accountId, { interactive })
      }
      if (typeof createCloudBackend === 'function') {
        return createCloudBackend(config, { fetchImpl, vfs })
      }
      return createR2Backend(config.r2, fetchImpl)
    }
    if (typeof createCloudBackend === 'function') {
      return createCloudBackend(config, { fetchImpl, vfs })
    }
    throw badRequest(`暂不支持的云端后端类型：${config.backendKind}`)
  }

  async function loadSyncMeta() {
    const [state, hasPendingJournal] = await Promise.all([
      readSyncState(vfs).catch(() => null),
      vfs.readFile(SYNC_JOURNAL_PATH).then(() => true, () => false),
    ])
    return {
      deviceId: state?.deviceId ?? null,
      deviceName: state?.deviceName || deviceName || host,
      backendIdentity: state?.backendIdentity ?? null,
      baseRevision: state?.baseRevision ?? null,
      lastSyncedAt: state?.lastSyncedAt ?? null,
      hasPendingJournal,
      lastSecretsGenerationId: state?.lastSecretsGenerationId ?? null,
      lastSecretsRevision: Number(state?.lastSecretsRevision ?? 0),
    }
  }

  const api = {
    async getConfig() {
      const [{ config, settings }, sync] = await Promise.all([
        loadConfigAndSettings(),
        loadSyncMeta(),
      ])
      return { ...toPublicCloudConfig(config, settings, { host }), sync }
    },

    async saveConfig(payload) {
      const { config: existing, settings } = await loadConfigAndSettings()
      const nextConfig = resolveNextConfig(payload, { existing, settings, forTest: false })
      const saved = await writeSyncConfig(vfs, nextConfig, { imageR2Bucket: settings?.r2?.bucket })

      const nextIdentity = computeConfigIdentity(saved)
      let syncState = null
      try {
        syncState = await readSyncState(vfs)
      } catch {
        syncState = null
      }
      if (syncState && syncState.backendIdentity && syncState.backendIdentity !== nextIdentity) {
        await resetSyncBase(vfs, syncState, nextIdentity)
      }

      if (saved.backendKind === 'r2' && saved.r2?.accountId && typeof ensurePermission === 'function') {
        await ensurePermission(saved.r2.accountId, { interactive: true }).catch(() => false)
      }

      const sync = await loadSyncMeta()
      return { ...toPublicCloudConfig(saved, settings, { host }), sync }
    },

    async testConnection(payload, opts = {}) {
      const { config: existing, settings } = await loadConfigAndSettings()
      const candidate = resolveNextConfig(payload, { existing, settings, forTest: true })
      const imageBucket = typeof settings?.r2?.bucket === 'string' ? settings.r2.bucket.trim() : ''
      if (candidate.backendKind === 'r2' && imageBucket && candidate.r2?.bucket === imageBucket) {
        throw badRequest('同步桶不能与公网图床 R2 Bucket 同名，请使用独立的私有 Bucket。')
      }
      const backend = await buildBackend(candidate, { interactive: !opts?.skipPermissionRequest })
      const result = await backend.test()
      return { ok: true, identity: backend.identity, ...(result && typeof result === 'object' ? result : {}) }
    },

    async checkUpdates(opts = {}) {
      const [config, syncMeta] = await Promise.all([
        readSyncConfig(vfs),
        loadSyncMeta(),
      ])
      if (!config || !config.backendKind) {
        return {
          configured: false,
          offline: false,
          hasUpdate: false,
          needsFirstSync: false,
          hasPendingJournal: syncMeta.hasPendingJournal,
          backendIdentityChanged: false,
          backendIdentity: null,
          localBaseRevision: syncMeta.baseRevision,
          remoteRevision: null,
          remoteUpdatedBy: null,
          remoteUpdatedAt: null,
          localFileCount: 0,
          hasSecretsUpdate: false,
          remoteSecretsGenerationId: null,
          remoteSecretsRevision: null,
          ...syncMeta,
        }
      }
      try {
        const backend = await buildBackend(config, { interactive: Boolean(opts?.interactive) })
        const result = await checkCloudUpdates({ vfs, backend })
        return {
          configured: true,
          offline: false,
          ...result,
          lastSyncedAt: syncMeta.lastSyncedAt,
          deviceId: syncMeta.deviceId,
          deviceName: syncMeta.deviceName,
          lastSecretsGenerationId: syncMeta.lastSecretsGenerationId,
          lastSecretsRevision: syncMeta.lastSecretsRevision,
        }
      } catch (err) {
        if (opts?.silent === true) {
          const isPerm = err?.code === 'HOST_PERMISSION_REQUIRED'
          return {
            configured: true,
            offline: !isPerm,
            ...(isPerm ? { permissionRequired: true, origin: err.origin } : {}),
            error: err?.message || '检查云端更新失败',
            hasUpdate: false,
            needsFirstSync: false,
            hasPendingJournal: syncMeta.hasPendingJournal,
            backendIdentityChanged: false,
            backendIdentity: computeConfigIdentity(config),
            localBaseRevision: syncMeta.baseRevision,
            remoteRevision: null,
            remoteUpdatedBy: null,
            remoteUpdatedAt: null,
            localFileCount: 0,
            hasSecretsUpdate: false,
            remoteSecretsGenerationId: null,
            remoteSecretsRevision: null,
            ...syncMeta,
          }
        }
        throw err
      }
    },

    check(opts = {}) {
      return api.checkUpdates(opts)
    },

    async sync(payload = {}, opts = {}) {
      const config = await readSyncConfig(vfs)
      const skipPerm = Boolean(opts?.skipPermissionRequest ?? payload?.skipPermissionRequest)
      const backend = await buildBackend(config, { interactive: !skipPerm })
      const device = await resolveDeviceInfo(vfs, { host, deviceName })
      const res = await runCloudSync({
        vfs,
        backend,
        providerStore,
        host,
        deviceName: device.deviceName,
        isBusy,
        firstSyncStrategy: payload?.firstSyncStrategy ?? null,
      })
      if (res?.status === 'synced' || res?.status === 'recovered') {
        await onRestored?.()
      }
      return res
    },

    async recover(payload = {}, opts = {}) {
      const config = await readSyncConfig(vfs)
      const skipPerm = Boolean(opts?.skipPermissionRequest ?? payload?.skipPermissionRequest)
      const backend = await buildBackend(config, { interactive: !skipPerm })
      const device = await resolveDeviceInfo(vfs, { host, deviceName })
      const res = await recoverSyncJournal({
        vfs,
        backend,
        providerStore,
        host,
        deviceName: device.deviceName,
        isBusy,
        firstSyncStrategy: payload?.firstSyncStrategy ?? null,
      })
      if (res?.recovered && res.status !== 'needs_first_sync') {
        await onRestored?.()
      }
      return res
    },

    async gc(payload = {}, opts = {}) {
      const config = await readSyncConfig(vfs)
      const skipPerm = Boolean(opts?.skipPermissionRequest ?? payload?.skipPermissionRequest)
      const backend = await buildBackend(config, { interactive: !skipPerm })
      const graceMs = Number.isFinite(payload?.graceMs) && payload.graceMs >= 0 ? payload.graceMs : undefined
      return runCloudGc({
        backend,
        ...(graceMs !== undefined ? { graceMs } : {}),
      })
    },

    async repair(payload = {}, opts = {}) {
      const config = await readSyncConfig(vfs)
      const skipPerm = Boolean(opts?.skipPermissionRequest ?? payload?.skipPermissionRequest)
      const backend = await buildBackend(config, { interactive: !skipPerm })
      return repairMissingRemoteBlobs({ vfs, backend, providerStore })
    },

    async syncSecrets(payload = {}, opts = {}) {
      const config = await readSyncConfig(vfs)
      const backend = await buildBackend(config, { interactive: !opts?.skipPermissionRequest })
      const res = await syncEncryptedSecrets({
        vfs,
        backend,
        providerStore,
        passphrase: payload?.passphrase,
        isBusy,
      })
      await onRestored?.()
      return res
    },

    async resetSecrets(payload = {}, opts = {}) {
      const config = await readSyncConfig(vfs)
      const backend = await buildBackend(config, { interactive: !opts?.skipPermissionRequest })
      const newPassphrase = payload?.newPassphrase ?? payload?.passphrase
      const res = await resetEncryptedSecrets({
        vfs,
        backend,
        providerStore,
        newPassphrase,
        isBusy,
      })
      await onRestored?.()
      return res
    },

    async listSnapshots() {
      const config = await readSyncConfig(vfs)
      if (!config || !config.backendKind) {
        return { configured: false, identity: null, snapshots: [] }
      }
      const backend = await buildBackend(config, { interactive: false })
      const snapshots = await listCloudSnapshots(backend)
      return { configured: true, identity: backend.identity, snapshots }
    },

    async createSnapshot(opts = {}) {
      const config = await readSyncConfig(vfs)
      const backend = await buildBackend(config, { interactive: !opts?.skipPermissionRequest })
      const device = await resolveDeviceInfo(vfs, { host, deviceName })
      const snapshot = await createCloudSnapshot({
        vfs,
        backend,
        providerStore,
        host,
        version,
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        isBusy,
      })
      return { snapshot }
    },

    async inspectSnapshot(payload, opts = {}) {
      const key = requireSnapshotKey(payload)
      const config = await readSyncConfig(vfs)
      const backend = await buildBackend(config, { interactive: !opts?.skipPermissionRequest })
      const info = await inspectCloudSnapshot({ backend, key, providerStore })
      return { key, ...info }
    },

    async restoreSnapshot(payload, opts = {}) {
      const key = requireSnapshotKey(payload)
      const publishLatest = payload?.publishLatest === true
      const config = await readSyncConfig(vfs)
      const backend = await buildBackend(config, { interactive: !opts?.skipPermissionRequest })
      const out = await restoreCloudSnapshot({ vfs, backend, key, providerStore, isBusy })
      await onRestored?.()
      if (publishLatest) {
        const device = await resolveDeviceInfo(vfs, { host, deviceName })
        const syncResult = await publishWorkspaceAsLatest({
          vfs,
          backend,
          providerStore,
          host,
          deviceName: device.deviceName,
          isBusy,
        })
        await onRestored?.()
        return { key, ...out, publishLatest: true, syncResult }
      }
      await vfs.withLock('workspace-write', async (txVfs = vfs) => {
        const currentState = await readSyncState(txVfs).catch(() => null)
        await txVfs.rm(SYNC_JOURNAL_PATH, { force: true })
        await txVfs.rm(SYNC_STAGING_DIR, { recursive: true, force: true })
        await resetSyncBase(txVfs, currentState, backend.identity)
      })
      return { key, ...out, publishLatest: false }
    },

    async deleteSnapshot(payload, opts = {}) {
      const key = requireSnapshotKey(payload)
      const config = await readSyncConfig(vfs)
      const backend = await buildBackend(config, { interactive: !opts?.skipPermissionRequest })
      return deleteCloudSnapshot({ backend, key })
    },
  }

  return api
}
