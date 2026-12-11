// 「设置 → 工作区备份与恢复」下的云端快照备份区块（M1：Cloudflare R2 私有桶配置、连通测试与整包快照管理）。
// Chrome 走 hostBridge.cloud（页内 VFS + Web Crypto SigV4）；DSH / Antigravity 走 /wechat-studio/cloud/* 接口。
import React from 'react'
import { parsePermissionError } from './chrome-model-dialog-model.js'
import { DialogIcon } from './model-dialog.jsx'
import { SlidingTabs } from './motion.jsx'
import { apiUrl, getApiTransport, getHostBridge, getHostKind } from './runtime.js'
import { confirmAction, refresh, toast } from './state.js'

const HOST_LABELS = { chrome: 'Chrome 扩展', dsh: 'DSH', antigravity: 'Antigravity' }

const BACKEND_OPTIONS = [
  { id: 'none', label: '未启用', disabled: false },
  { id: 'r2', label: 'Cloudflare R2 私有桶', disabled: false },
  { id: 'gdrive', label: 'Google Drive（即将支持）', disabled: true, title: '阶段三将支持 Google Drive（drive.file）' },
]

function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function formatSnapshotTime(iso) {
  if (!iso) return '未知时间'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? String(iso) : date.toLocaleString()
}

async function requestCloudJson(path, body) {
  const options = body === undefined
    ? { method: 'GET' }
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
  const transport = getApiTransport()
  if (transport) return transport(path, options)
  const res = await fetch(apiUrl(path), options)
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const err = new Error(data?.error || `请求失败（${res.status}）`)
    err.status = res.status
    if (data?.code) err.code = data.code
    throw err
  }
  return data
}

const desktopCloudApi = {
  getConfig: () => requestCloudJson('cloud/config'),
  saveConfig: payload => requestCloudJson('cloud/config', payload),
  testConnection: payload => requestCloudJson('cloud/test', payload ?? {}),
  listSnapshots: () => requestCloudJson('cloud/snapshots'),
  createSnapshot: () => requestCloudJson('cloud/snapshot/create', {}),
  inspectSnapshot: payload => requestCloudJson('cloud/snapshot/inspect', payload),
  restoreSnapshot: payload => requestCloudJson('cloud/snapshot/restore', payload),
  deleteSnapshot: payload => requestCloudJson('cloud/snapshot/delete', payload),
}

function CloudSecretInput({ value, placeholder, onChange, disabled }) {
  const [revealed, setRevealed] = React.useState(false)
  const canToggle = Boolean(value)
  return (
    <div className="ws-st-secret">
      <input
        type={revealed && canToggle ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={onChange}
      />
      {canToggle ? (
        <button
          type="button"
          className="ws-st-secret-toggle"
          disabled={disabled}
          aria-label={revealed ? '隐藏内容' : '显示内容'}
          title={revealed ? '隐藏' : '显示'}
          onClick={() => setRevealed(v => !v)}
        >
          <DialogIcon name={revealed ? 'eyeOff' : 'eye'} size={14} />
        </button>
      ) : null}
    </div>
  )
}

function formFromConfig(cfg) {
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

export function CloudSyncCard({ onWorkspaceRestored } = {}) {
  const hostKind = getHostKind()
  const bridge = getHostBridge()
  const cloudApi = hostKind === 'chrome' ? bridge?.cloud : desktopCloudApi

  const [loading, setLoading] = React.useState(true)
  const [config, setConfig] = React.useState(null)
  const [form, setForm] = React.useState(() => formFromConfig(null))
  const [snapshots, setSnapshots] = React.useState([])
  const [snapshotsLoading, setSnapshotsLoading] = React.useState(false)
  const [busy, setBusy] = React.useState(null)
  const [testState, setTestState] = React.useState(null)
  const [snapError, setSnapError] = React.useState('')
  const [permPrompt, setPermPrompt] = React.useState(null) // { origin, retry }
  const mountedRef = React.useRef(true)

  const captureError = React.useCallback((err, retryFn = null, target = 'toast') => {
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
  }, [hostKind])

  const requestR2PermSync = React.useCallback(accountId => {
    if (hostKind !== 'chrome' || typeof bridge?.requestHostPermission !== 'function') return null
    const clean = String(accountId ?? '').trim()
    if (!/^[a-z0-9-]+$/i.test(clean)) return null
    return bridge.requestHostPermission(`https://${clean}.r2.cloudflarestorage.com/`)
  }, [bridge, hostKind])

  const loadSnapshots = React.useCallback(async () => {
    if (!cloudApi) return
    setSnapshotsLoading(true)
    setSnapError('')
    try {
      const res = await cloudApi.listSnapshots()
      if (!mountedRef.current) return
      setSnapshots(Array.isArray(res?.snapshots) ? res.snapshots : [])
      setPermPrompt(prev => (prev?.origin ? null : prev))
    } catch (err) {
      if (!mountedRef.current) return
      captureError(err, () => loadSnapshots(), 'snapshots')
    } finally {
      if (mountedRef.current) setSnapshotsLoading(false)
    }
  }, [captureError, cloudApi])

  React.useEffect(() => {
    mountedRef.current = true
    if (!cloudApi) {
      setLoading(false)
      return () => { mountedRef.current = false }
    }
    ;(async () => {
      try {
        const cfg = await cloudApi.getConfig()
        if (!mountedRef.current) return
        setConfig(cfg)
        setForm(formFromConfig(cfg))
        if (cfg?.backendKind === 'r2') {
          await loadSnapshots()
        }
      } catch (err) {
        if (mountedRef.current) toast(err?.message || '读取云端同步配置失败', true)
      } finally {
        if (mountedRef.current) setLoading(false)
      }
    })()
    return () => { mountedRef.current = false }
  }, [cloudApi, loadSnapshots])

  if (!cloudApi) return null

  const activeMode = form.backendKind === 'r2' ? 'r2' : 'none'
  const savedR2 = config?.r2 ?? {}
  const imageR2 = config?.imageHostR2 ?? {}
  const sameBucketConflict = Boolean(
    form.backendKind === 'r2'
    && imageR2.bucket
    && form.bucket.trim()
    && form.bucket.trim() === imageR2.bucket,
  )
  const keepsSavedSecret = Boolean(
    savedR2.hasSecretAccessKey
    && !form.reuseImageR2Credentials
    && form.accountId.trim() === savedR2.accountId
    && form.accessKeyId.trim() === savedR2.accessKeyId,
  )

  const isDirty = Boolean(config) && (
    (form.backendKind ?? null) !== (config.backendKind ?? null)
    || (form.backendKind === 'r2' && (
      form.accountId.trim() !== (savedR2.accountId ?? '')
      || form.accessKeyId.trim() !== (savedR2.accessKeyId ?? '')
      || Boolean(form.secretAccessKey.trim())
      || form.reuseImageR2Credentials
      || form.bucket.trim() !== (savedR2.bucket ?? '')
      || (form.prefix.trim() || 'wechat-studio-sync') !== (savedR2.prefix || 'wechat-studio-sync')
      || form.privateConfirmed !== Boolean(savedR2.privateConfirmed)
    ))
  )

  const buildPayload = () => {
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

  const updateR2Field = (field, value) => {
    setTestState(null)
    setForm(prev => {
      const next = { ...prev, [field]: value }
      if (field === 'secretAccessKey' && value.trim()) {
        next.reuseImageR2Credentials = false
      }
      if (field === 'accountId' && value.trim() !== imageR2.accountId) {
        next.reuseImageR2Credentials = false
      }
      if (field === 'accessKeyId' && value.trim() !== imageR2.accessKeyId) {
        next.reuseImageR2Credentials = false
      }
      return next
    })
  }

  const reuseImageR2 = () => {
    if (!imageR2.available) return
    setTestState(null)
    setForm(prev => ({
      ...prev,
      backendKind: 'r2',
      accountId: imageR2.accountId,
      accessKeyId: imageR2.accessKeyId,
      secretAccessKey: '',
      reuseImageR2Credentials: true,
    }))
  }

  const authorizeAndRetry = async () => {
    if (!permPrompt || typeof bridge?.requestHostPermission !== 'function') return
    const { origin, retry } = permPrompt
    const permPromise = bridge.requestHostPermission(origin)
    setBusy('perm')
    try {
      const granted = await permPromise
      if (!granted) {
        toast(`未获得访问 ${origin} 的授权，无法连接 R2。`, true)
        return
      }
      setPermPrompt(null)
      if (typeof retry === 'function') await retry()
    } catch (err) {
      toast(err?.message || String(err), true)
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const runTest = async () => {
    const payload = buildPayload()
    const permPromise = form.backendKind === 'r2' ? requestR2PermSync(form.accountId) : null
    setBusy('test')
    setTestState({ running: true })
    setPermPrompt(null)
    try {
      if (permPromise && !(await permPromise.catch(() => false))) {
        const origin = `https://${form.accountId.trim()}.r2.cloudflarestorage.com/*`
        throw Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
          code: 'HOST_PERMISSION_REQUIRED',
          origin,
          status: 403,
        })
      }
      await cloudApi.testConnection(payload)
      if (!mountedRef.current) return
      setTestState({ ok: true })
    } catch (err) {
      if (mountedRef.current) captureError(err, () => runTest(), 'test')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const saveConfig = async () => {
    const payload = buildPayload()
    const permPromise = form.backendKind === 'r2' ? requestR2PermSync(form.accountId) : null
    setBusy('save')
    setTestState(null)
    setPermPrompt(null)
    try {
      const saved = await cloudApi.saveConfig(payload)
      const permGranted = permPromise ? await permPromise.catch(() => false) : true
      if (!mountedRef.current) return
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
    } catch (err) {
      if (mountedRef.current) captureError(err, null, 'toast')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const refreshSnapshots = () => {
    const permPromise = requestR2PermSync(config?.r2?.accountId)
    void (async () => {
      if (permPromise) await permPromise.catch(() => false)
      await loadSnapshots()
    })()
  }

  const createSnapshot = async () => {
    const permPromise = requestR2PermSync(config?.r2?.accountId)
    setBusy('create')
    setSnapError('')
    setPermPrompt(null)
    try {
      if (permPromise && !(await permPromise.catch(() => false))) {
        const origin = `https://${config?.r2?.accountId}.r2.cloudflarestorage.com/*`
        throw Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
          code: 'HOST_PERMISSION_REQUIRED',
          origin,
          status: 403,
        })
      }
      const res = await cloudApi.createSnapshot()
      if (!mountedRef.current) return
      toast(`已备份云端快照（${res?.snapshot?.fileCount ?? 0} 个文件）`)
      await loadSnapshots()
    } catch (err) {
      if (mountedRef.current) captureError(err, () => createSnapshot(), 'snapshots')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const restoreSnapshot = async snap => {
    const permPromise = requestR2PermSync(config?.r2?.accountId)
    setBusy(`restore:${snap.key}`)
    setSnapError('')
    setPermPrompt(null)
    try {
      if (permPromise && !(await permPromise.catch(() => false))) {
        const origin = `https://${config?.r2?.accountId}.r2.cloudflarestorage.com/*`
        throw Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
          code: 'HOST_PERMISSION_REQUIRED',
          origin,
          status: 403,
        })
      }
      const info = await cloudApi.inspectSnapshot({ key: snap.key })
      if (!mountedRef.current) return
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
      if (!(await confirmAction(lines.join('\n'), { title: '从云端快照恢复', confirmText: '恢复', danger: true }))) return
      const out = await cloudApi.restoreSnapshot({ key: snap.key })
      if (!mountedRef.current) return
      await refresh()
      await onWorkspaceRestored?.()
      toast(`已从云端快照恢复 ${out.restoredFiles} 个文件（本机密钥与云端连接已保留）`)
    } catch (err) {
      if (mountedRef.current) captureError(err, () => restoreSnapshot(snap), 'snapshots')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const deleteSnapshot = async snap => {
    const ok = await confirmAction(
      `确定删除 ${formatSnapshotTime(snap.exportedAt)} 的云端快照？删除后无法恢复。`,
      { title: '删除云端快照', confirmText: '删除', danger: true },
    )
    if (!ok) return
    const permPromise = requestR2PermSync(config?.r2?.accountId)
    setBusy(`delete:${snap.key}`)
    setSnapError('')
    setPermPrompt(null)
    try {
      if (permPromise && !(await permPromise.catch(() => false))) {
        const origin = `https://${config?.r2?.accountId}.r2.cloudflarestorage.com/*`
        throw Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
          code: 'HOST_PERMISSION_REQUIRED',
          origin,
          status: 403,
        })
      }
      await cloudApi.deleteSnapshot({ key: snap.key })
      if (!mountedRef.current) return
      toast('已删除云端快照')
      await loadSnapshots()
    } catch (err) {
      if (mountedRef.current) captureError(err, () => deleteSnapshot(snap), 'snapshots')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const isSavedR2 = config?.backendKind === 'r2'
  const limitMb = Math.round((config?.limits?.maxTotalBytes || (hostKind === 'chrome' ? 128 : 512) * 1024 * 1024) / 1024 / 1024)
  const maxKeep = config?.limits?.maxKeep || 10

  return (
    <div className="ws-st-section ws-cloud-sync">
      <div className="ws-cloud-head">
        <div>
          <strong>云端快照备份（M1）</strong>
          <p className="ws-st-note">把不含 API 密钥的工作区整包快照存到自己的私有云端桶，随时在 Chrome、DSH、Antigravity 间一键恢复。</p>
        </div>
        <span className={`ws-st-pill ${isDirty ? 'is-pending' : isSavedR2 ? 'is-ok' : 'is-muted'}`}>
          <i className={`ws-md-dot ${isDirty ? 'is-pinned' : isSavedR2 ? 'is-ok' : 'is-muted'}`} aria-hidden="true" />
          <span>{isDirty ? '有未保存修改' : isSavedR2 ? '已连接 R2 私有桶' : '未启用'}</span>
        </span>
      </div>

      {loading ? (
        <p className="ws-st-note">正在读取云端存储配置…</p>
      ) : (
        <>
          <div className="ws-st-field">
            <span className="ws-st-label"><span>云端存储后端</span></span>
            <SlidingTabs activeKey={activeMode} className="ws-st-seg" role="radiogroup" aria-label="云端存储后端">
              {BACKEND_OPTIONS.map(opt => {
                const selected = activeMode === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={opt.disabled || Boolean(busy)}
                    title={opt.title}
                    className={selected ? 'is-on' : ''}
                    onClick={() => {
                      if (opt.disabled) return
                      setTestState(null)
                      setForm(prev => ({ ...prev, backendKind: opt.id === 'r2' ? 'r2' : null }))
                    }}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </SlidingTabs>
          </div>

          {form.backendKind === 'r2' ? (
            <div className="ws-st-section">
              {imageR2.available ? (
                <div className="ws-cloud-reuse-bar">
                  <span className="ws-st-note">
                    图床已配置 R2（{imageR2.bucket || '已设账号'}），可复用同一套 Account ID 与 API Key。
                  </span>
                  <button
                    type="button"
                    className="ws-btn ws-st-btn"
                    disabled={Boolean(busy)}
                    onClick={reuseImageR2}
                  >
                    复用图床 R2 Account / Key
                  </button>
                </div>
              ) : null}

              <div className="ws-st-grid-2">
                <label className="ws-st-field">
                  <span className="ws-st-label"><span>Account ID</span></span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={Boolean(busy)}
                    placeholder="32 位 Cloudflare 账户 ID"
                    value={form.accountId}
                    onChange={e => updateR2Field('accountId', e.target.value)}
                  />
                </label>

                <label className="ws-st-field">
                  <span className="ws-st-label"><span>Access Key ID</span></span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={Boolean(busy)}
                    placeholder="在 R2 API 令牌页创建"
                    value={form.accessKeyId}
                    onChange={e => updateR2Field('accessKeyId', e.target.value)}
                  />
                </label>

                <label className="ws-st-field">
                  <span className="ws-st-label"><span>私有 Bucket</span></span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={Boolean(busy)}
                    placeholder="例如 wechat-studio-private"
                    value={form.bucket}
                    onChange={e => updateR2Field('bucket', e.target.value)}
                  />
                </label>

                <label className="ws-st-field">
                  <span className="ws-st-label"><span>目录前缀 Prefix</span></span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={Boolean(busy)}
                    placeholder="wechat-studio-sync"
                    value={form.prefix}
                    onChange={e => updateR2Field('prefix', e.target.value)}
                  />
                </label>
              </div>

              <label className="ws-st-field">
                <span className="ws-st-label">
                  <span>Secret Access Key</span>
                  {form.reuseImageR2Credentials ? (
                    <span className="ws-st-saved-tag">将复用图床 R2 密钥</span>
                  ) : keepsSavedSecret ? (
                    <span className="ws-st-saved-tag">已保存 {savedR2.secretAccessKeyMask}</span>
                  ) : null}
                </span>
                <CloudSecretInput
                  value={form.secretAccessKey}
                  disabled={Boolean(busy)}
                  placeholder={
                    form.reuseImageR2Credentials
                      ? '将复用图床 R2 Secret Access Key（或输入新密钥覆盖）'
                      : keepsSavedSecret
                        ? '已保存，留空保持不变'
                        : '粘贴 R2 Secret Access Key'
                  }
                  onChange={e => updateR2Field('secretAccessKey', e.target.value)}
                />
              </label>

              {sameBucketConflict ? (
                <p className="ws-st-text-bad">
                  同步桶不能与公网图床 R2 Bucket（{imageR2.bucket}）同名，请单独新建一个私有 Bucket。
                </p>
              ) : null}

              <div className="ws-st-callout ws-cloud-risk">
                <strong>私有桶安全确认</strong>
                <p>云端快照会包含全部文章、草稿与备稿素材。客户端无法自动验证 Bucket 是否绑定了公网域名或开启 r2.dev，请务必仅使用未公开访问的私有 Bucket。</p>
                <label className="ws-chrome-backup-check">
                  <input
                    type="checkbox"
                    checked={form.privateConfirmed}
                    disabled={Boolean(busy)}
                    onChange={e => updateR2Field('privateConfirmed', e.target.checked)}
                  />
                  <span>我已确认该 Bucket 为私有且未开启公网访问</span>
                </label>
              </div>

              <div className="ws-st-action-bar">
                <button
                  type="button"
                  className="ws-btn ws-st-btn"
                  disabled={Boolean(busy) || sameBucketConflict}
                  onClick={() => void runTest()}
                >
                  {busy === 'test' || testState?.running ? '正在测试…' : '测试连接'}
                </button>
                <button
                  type="button"
                  className="ws-btn is-primary ws-st-btn"
                  disabled={Boolean(busy) || sameBucketConflict || !form.privateConfirmed}
                  onClick={() => void saveConfig()}
                >
                  {busy === 'save' ? '正在保存…' : '保存配置'}
                </button>
                {testState?.ok ? (
                  <span className="ws-st-receipt is-ok">
                    <DialogIcon name="check" size={13} />
                    <span>连接可用</span>
                  </span>
                ) : null}
              </div>

              {testState?.error ? <p className="ws-st-text-bad">{testState.error}</p> : null}
            </div>
          ) : (
            <>
              <p className="ws-st-note">选择「Cloudflare R2 私有桶」即可把工作区整包快照备份到自己的私有存储桶，密钥仅保存在本机 `.sync-config.json` 中。</p>
              {config?.backendKind ? (
                <div className="ws-st-action-bar">
                  <button
                    type="button"
                    className="ws-btn is-primary ws-st-btn"
                    disabled={Boolean(busy)}
                    onClick={() => void saveConfig()}
                  >
                    {busy === 'save' ? '正在保存…' : '保存停用设置'}
                  </button>
                </div>
              ) : null}
            </>
          )}

          {permPrompt ? (
            <div className="ws-cloud-perm" role="alert">
              <span>需要授权访问 <code>{permPrompt.origin}</code> 才能连接你的 R2 存储桶。</span>
              <button
                type="button"
                className="ws-btn is-primary ws-st-btn"
                disabled={Boolean(busy)}
                onClick={() => void authorizeAndRetry()}
              >
                {busy === 'perm' ? '正在授权…' : '授权访问并重试'}
              </button>
            </div>
          ) : null}

          {isSavedR2 ? (
            <div className="ws-cloud-snapshots">
              <div className="ws-cloud-snap-head">
                <div>
                  <strong>云端快照列表</strong>
                  <p className="ws-st-note">不含 API 密钥；单包上限 {limitMb} MB，最多保留最近 {maxKeep} 份并自动轮转。</p>
                </div>
                <div className="ws-st-action-bar">
                  <button
                    type="button"
                    className="ws-btn ws-st-btn"
                    disabled={Boolean(busy) || snapshotsLoading}
                    onClick={refreshSnapshots}
                  >
                    {snapshotsLoading ? '刷新中…' : '刷新'}
                  </button>
                  <button
                    type="button"
                    className="ws-btn is-primary ws-st-btn"
                    disabled={Boolean(busy)}
                    onClick={() => void createSnapshot()}
                  >
                    {busy === 'create' ? '正在备份…' : '立即备份快照到云端'}
                  </button>
                </div>
              </div>

              {snapError ? <p className="ws-st-text-bad">{snapError}</p> : null}

              {snapshotsLoading && !snapshots.length ? (
                <p className="ws-st-note">正在加载云端快照列表…</p>
              ) : !snapshots.length ? (
                <p className="ws-st-note">云端暂无快照，点击右上角「立即备份快照到云端」即可创建第一份。</p>
              ) : (
                <div className="ws-cloud-snap-list" role="list">
                  {snapshots.map(snap => {
                    const hostLabel = HOST_LABELS[snap.host] || snap.host || '未知来源'
                    const deviceInfo = snap.deviceName && snap.deviceName !== hostLabel && snap.deviceName !== snap.host
                      ? `${hostLabel} · ${snap.deviceName}`
                      : hostLabel
                    const isRestoringThis = busy === `restore:${snap.key}`
                    const isDeletingThis = busy === `delete:${snap.key}`
                    return (
                      <div key={snap.key} className="ws-cloud-snap-row" role="listitem">
                        <div className="ws-cloud-snap-meta">
                          <strong>{formatSnapshotTime(snap.exportedAt)}</strong>
                          <span className="ws-st-note">
                            {deviceInfo}
                            {snap.appVersion ? ` · v${snap.appVersion}` : ''}
                            {` · ${snap.fileCount ?? 0} 个文件 · ${formatBytes(snap.bytes)}`}
                          </span>
                        </div>
                        <div className="ws-cloud-snap-acts">
                          <button
                            type="button"
                            className="ws-btn ws-st-btn"
                            disabled={Boolean(busy)}
                            onClick={() => void restoreSnapshot(snap)}
                          >
                            {isRestoringThis ? '正在恢复…' : '恢复'}
                          </button>
                          <button
                            type="button"
                            className="ws-st-ghost-btn is-bad"
                            disabled={Boolean(busy)}
                            onClick={() => void deleteSnapshot(snap)}
                          >
                            {isDeletingThis ? '删除中…' : '删除'}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
