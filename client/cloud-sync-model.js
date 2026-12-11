// Pure state & action controller for CloudSyncCard (zero React/DOM dependencies, testable in Node).
import { parsePermissionError } from './chrome-model-dialog-model.js'

export const HOST_LABELS = { chrome: 'Chrome 扩展', dsh: 'DSH', antigravity: 'Antigravity' }

export const BACKEND_OPTIONS = [
  { id: 'none', label: '未启用', disabled: false },
  { id: 'r2', label: 'Cloudflare R2 私有桶', disabled: false },
  { id: 'gdrive', label: 'Google Drive（即将支持）', disabled: true, title: '阶段三将支持 Google Drive（drive.file）' },
]

export function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function formatSnapshotTime(iso) {
  if (!iso) return '未知时间'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? String(iso) : date.toLocaleString()
}

export function formFromConfig(cfg) {
  return {
    backendKind: cfg?.backendKind ?? null,
    accountId: cfg?.r2?.accountId ?? '',
    accessKeyId: cfg?.r2?.accessKeyId ?? '',
    secretAccessKey: '',
    bucket: cfg?.r2?.bucket ?? '',
    prefix: cfg?.r2?.prefix ?? 'wechat-studio-sync',
    privateConfirmed: Boolean(cfg?.r2?.privateConfirmed),
    reuseImageR2Credentials: false,
  }
}

export function buildCloudConfigPayload(form, config) {
  if (form.backendKind !== 'r2') {
    return { backendKind: null, encryptSecrets: false }
  }
  const typedSecret = form.secretAccessKey.trim()
  return {
    backendKind: 'r2',
    encryptSecrets: Boolean(config?.encryptSecrets),
    reuseImageR2Credentials: form.reuseImageR2Credentials,
    r2: {
      accountId: form.accountId.trim(),
      accessKeyId: form.accessKeyId.trim(),
      ...(typedSecret ? { secretAccessKey: typedSecret } : {}),
      bucket: form.bucket.trim(),
      prefix: form.prefix.trim(),
      privateConfirmed: form.privateConfirmed,
    },
  }
}

export function r2OriginUrl(accountId) {
  const clean = String(accountId ?? '').trim()
  return /^[a-z0-9-]+$/i.test(clean) ? `https://${clean}.r2.cloudflarestorage.com/` : null
}

export function r2OriginPattern(accountId) {
  const url = r2OriginUrl(accountId)
  return url ? `${url}*` : null
}

export function permissionRequiredError(origin) {
  return Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
    code: 'HOST_PERMISSION_REQUIRED',
    origin,
    status: 403,
  })
}

export function createCloudSyncController({
  cloudApi,
  bridge = null,
  hostKind = 'dsh',
  confirmAction,
  refreshWorkspace = async () => {},
  onWorkspaceRestored = null,
  toast = () => {},
  isMounted = () => true,
  setBusy = () => {},
  setConfig = () => {},
  setForm = () => {},
  setSnapshots = () => {},
  setSnapshotsLoading = () => {},
  setTestState = () => {},
  setSnapError = () => {},
  setPermPrompt = () => {},
}) {
  const captureError = (err, retryFn = null, target = 'toast') => {
    const hit = hostKind === 'chrome' ? parsePermissionError(err) : null
    if (hit) {
      setPermPrompt({ origin: hit.origin, retry: retryFn })
    }
    const message = err?.message || String(err || '操作失败')
    if (target === 'test') {
      setTestState({ ok: false, error: message })
    } else if (target === 'snapshots') {
      setSnapError(message)
    } else {
      toast(message, true)
    }
  }

  const requestR2PermSync = accountId => {
    if (hostKind !== 'chrome' || typeof bridge?.requestHostPermission !== 'function') return null
    const url = r2OriginUrl(accountId)
    return url ? bridge.requestHostPermission(url) : null
  }

  const loadSnapshots = async () => {
    if (!cloudApi) return
    setSnapshotsLoading(true)
    setSnapError('')
    try {
      const res = await cloudApi.listSnapshots()
      if (!isMounted()) return
      setSnapshots(Array.isArray(res?.snapshots) ? res.snapshots : [])
      setPermPrompt(prev => (prev?.origin ? null : prev))
    } catch (err) {
      if (!isMounted()) return
      captureError(err, () => loadSnapshots(), 'snapshots')
    } finally {
      if (isMounted()) setSnapshotsLoading(false)
    }
  }

  const authorizeAndRetry = async permPrompt => {
    if (!permPrompt || typeof bridge?.requestHostPermission !== 'function') return false
    const { origin, retry } = permPrompt
    const permPromise = bridge.requestHostPermission(origin)
    setBusy('perm')
    try {
      const granted = await permPromise
      if (!granted) {
        toast(`未获得访问 ${origin} 的授权，无法连接 R2。`, true)
        return false
      }
      setPermPrompt(null)
      if (typeof retry === 'function') await retry()
      return true
    } catch (err) {
      toast(err?.message || String(err), true)
      return false
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const runTest = async ({ form, config }, { skipPermissionRequest = false } = {}) => {
    const payload = buildCloudConfigPayload(form, config)
    const permPromise = !skipPermissionRequest && form.backendKind === 'r2' ? requestR2PermSync(form.accountId) : null
    setBusy('test')
    setTestState({ running: true })
    setPermPrompt(null)
    try {
      if (permPromise && !(await permPromise.catch(() => false))) {
        throw permissionRequiredError(r2OriginPattern(form.accountId) || `https://${form.accountId.trim()}.r2.cloudflarestorage.com/*`)
      }
      await cloudApi.testConnection(payload, { skipPermissionRequest })
      if (!isMounted()) return false
      setTestState({ ok: true })
      return true
    } catch (err) {
      if (isMounted()) captureError(err, () => runTest({ form, config }, { skipPermissionRequest: true }), 'test')
      return false
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const saveConfig = async ({ form, config }) => {
    const payload = buildCloudConfigPayload(form, config)
    const permPromise = form.backendKind === 'r2' ? requestR2PermSync(form.accountId) : null
    setBusy('save')
    setTestState(null)
    setPermPrompt(null)
    try {
      const saved = await cloudApi.saveConfig(payload)
      const permGranted = permPromise ? await permPromise.catch(() => false) : true
      if (!isMounted()) return null
      setConfig(saved)
      setForm(formFromConfig(saved))
      if (!permGranted) {
        toast('已保存配置，但未获得 R2 域名授权；测试或备份前需先授权。', true)
      } else {
        toast(saved.backendKind === 'r2' ? '已保存云端存储配置' : '已停用云端快照备份')
      }
      if (saved.backendKind === 'r2') {
        await loadSnapshots()
      } else {
        setSnapshots([])
        setSnapError('')
      }
      return saved
    } catch (err) {
      if (isMounted()) captureError(err, null, 'toast')
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const refreshSnapshots = async ({ config }) => {
    const permPromise = requestR2PermSync(config?.r2?.accountId)
    if (permPromise) await permPromise.catch(() => false)
    await loadSnapshots()
  }

  const createSnapshot = async ({ config }, { skipPermissionRequest = false } = {}) => {
    const permPromise = !skipPermissionRequest ? requestR2PermSync(config?.r2?.accountId) : null
    setBusy('create')
    setSnapError('')
    setPermPrompt(null)
    try {
      if (permPromise && !(await permPromise.catch(() => false))) {
        throw permissionRequiredError(r2OriginPattern(config?.r2?.accountId) || `https://${config?.r2?.accountId}.r2.cloudflarestorage.com/*`)
      }
      const res = await cloudApi.createSnapshot({ skipPermissionRequest })
      if (!isMounted()) return null
      toast(`已备份云端快照（${res?.snapshot?.fileCount ?? 0} 个文件）`)
      await loadSnapshots()
      return res
    } catch (err) {
      if (isMounted()) captureError(err, () => createSnapshot({ config }, { skipPermissionRequest: true }), 'snapshots')
      return null
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const restoreSnapshot = async (snap, { config }, { skipPermissionRequest = false, confirmed = false } = {}) => {
    let hasConfirmed = confirmed
    const permPromise = !skipPermissionRequest ? requestR2PermSync(config?.r2?.accountId) : null
    setBusy(`restore:${snap.key}`)
    setSnapError('')
    setPermPrompt(null)
    try {
      if (permPromise && !(await permPromise.catch(() => false))) {
        throw permissionRequiredError(r2OriginPattern(config?.r2?.accountId) || `https://${config?.r2?.accountId}.r2.cloudflarestorage.com/*`)
      }
      if (!hasConfirmed) {
        const info = await cloudApi.inspectSnapshot({ key: snap.key }, { skipPermissionRequest })
        if (!isMounted()) return false
        const from = HOST_LABELS[info.host] || snap.host
        const lines = [
          `快照时间：${formatSnapshotTime(info.exportedAt || snap.exportedAt)}${info.version ? `（v${info.version}）` : ''}${from ? `，来自 ${from}` : ''}`,
          `文件：${info.fileCount} 个（${formatBytes(snap.bytes)}）${info.providerCount ? `；模型服务商：${info.providerCount} 个` : ''}`,
          '不含 API 密钥：本机已保存的 API 密钥与云端连接配置（.sync-config.json）会完整保留。',
          ...(info.providerCount && hostKind !== 'chrome' ? [`Chrome 扩展的模型服务商配置（${info.providerCount} 个）不会迁移到 ${HOST_LABELS[hostKind]}，需在本端重新配置模型。`] : []),
          ...(info.host && info.host !== hostKind ? ['跨端恢复：稿件、图库、风格与设置都会恢复；若模型选择失效，请在「模型」页重新选择。'] : []),
          ...(hostKind !== 'chrome' ? ['DSH 与 Antigravity 默认共用同一个工作区目录，恢复后两边都会变化。'] : []),
          '恢复会用该云端快照替换当前工作区的稿件与资产，此操作无法撤销。',
        ]
        if (!(await confirmAction(lines.join('\n'), { title: '从云端快照恢复', confirmText: '恢复', danger: true }))) {
          return false
        }
        hasConfirmed = true
      }
      const out = await cloudApi.restoreSnapshot({ key: snap.key }, { skipPermissionRequest })
      if (!isMounted()) return false
      await refreshWorkspace()
      await onWorkspaceRestored?.()
      toast(`已从云端快照恢复 ${out.restoredFiles} 个文件（本机密钥与云端连接已保留）`)
      return true
    } catch (err) {
      if (isMounted()) {
        captureError(err, () => restoreSnapshot(snap, { config }, { skipPermissionRequest: true, confirmed: hasConfirmed }), 'snapshots')
      }
      return false
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  const deleteSnapshot = async (snap, { config }, { confirmed = false } = {}) => {
    if (!confirmed) {
      const ok = await confirmAction(
        `确定删除 ${formatSnapshotTime(snap.exportedAt)} 的云端快照？删除后无法恢复。`,
        { title: '删除云端快照', confirmText: '删除', danger: true },
      )
      if (!ok) return false
    }
    setBusy(`delete:${snap.key}`)
    setSnapError('')
    setPermPrompt(null)
    try {
      await cloudApi.deleteSnapshot({ key: snap.key }, { skipPermissionRequest: true })
      if (!isMounted()) return false
      toast('已删除云端快照')
      await loadSnapshots()
      return true
    } catch (err) {
      if (isMounted()) {
        captureError(err, () => deleteSnapshot(snap, { config }, { confirmed: true }), 'snapshots')
      }
      return false
    } finally {
      if (isMounted()) setBusy(null)
    }
  }

  return {
    loadSnapshots,
    authorizeAndRetry,
    runTest,
    saveConfig,
    refreshSnapshots,
    createSnapshot,
    restoreSnapshot,
    deleteSnapshot,
  }
}
