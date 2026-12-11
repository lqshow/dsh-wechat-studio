// 「设置 → 工作区备份与恢复」：.zip 导出（默认不含密钥）、导入前预检与确认，三端通用、备份可跨端恢复。
// Chrome 走 chrome/app-entry.jsx 注入的 hostBridge（页内 VFS）；DSH / Antigravity 走 /wechat-studio/backup/* 接口。
import React from 'react'
import { CloudSyncCard } from './cloud-sync-card.jsx'
import { apiUrl, getHostBridge, getHostKind } from './runtime.js'
import { confirmAction, refresh, toast } from './state.js'

const mb = bytes => `${(Number(bytes || 0) / 1024 / 1024).toFixed(1)} MB`
const HOST_LABELS = { chrome: 'Chrome 扩展', dsh: 'DSH', antigravity: 'Antigravity' }

async function call(path, init) {
  const res = await fetch(apiUrl(path), init)
  if (res.ok) return res
  const body = await res.json().catch(() => null)
  throw Object.assign(new Error(body?.error || `请求失败（${res.status}）`), { status: res.status })
}

// DSH / Antigravity: same shape as the Chrome bridge methods.
const serverBackup = {
  async exportBackup({ includeSecrets }) {
    const res = await call('backup/export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ includeSecrets }) })
    if (/json/.test(res.headers.get('content-type') || '')) return (await res.json()) // Antigravity: saved to Downloads server-side
    const filename = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'wechat-studio-backup.zip'
    return { bytes: await res.arrayBuffer(), filename }
  },
  inspectBackup: async file => (await call('backup/inspect', { method: 'POST', body: file })).json(),
  restoreBackup: async (file, { allowSecrets }) => (await call(`backup/restore${allowSecrets ? '?secrets=1' : ''}`, { method: 'POST', body: file })).json(),
}

function download(bridge, blob, filename) {
  if (bridge?.downloadBlob) return bridge.downloadBlob(blob, filename) // Antigravity sandboxed iframe
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function BackupCard() {
  const hostKind = getHostKind()
  const bridge = getHostBridge()
  const api = hostKind === 'chrome' ? bridge : serverBackup
  const [estimate, setEstimate] = React.useState(null)
  const [includeSecrets, setIncludeSecrets] = React.useState(false)
  const [busy, setBusy] = React.useState(null)
  const fileRef = React.useRef(null)

  React.useEffect(() => {
    bridge?.getStorageEstimate?.().then(setEstimate, () => setEstimate({}))
  }, [bridge])

  const exportZip = async () => {
    if (includeSecrets && !(await confirmAction('备份将包含朱雀、生图、图床、公众号与模型服务商的 API 密钥。仅用于个人换机迁移，请妥善保管这个文件。继续导出？', { title: '导出含密钥的备份', confirmText: '导出' }))) return
    setBusy('export')
    try {
      const { bytes, filename, saved } = await api.exportBackup({ includeSecrets })
      if (saved) toast(`已导出到 ${saved.displayPath || saved.path}`)
      else {
        await download(hostKind === 'chrome' ? null : bridge, new Blob([bytes], { type: 'application/zip' }), filename)
        toast(`已导出 ${filename}`)
      }
    } catch (err) {
      toast(err?.message || String(err), true)
    } finally {
      setBusy(null)
    }
  }

  const importZip = async file => {
    if (!file) return
    setBusy('import')
    try {
      const info = await api.inspectBackup(file)
      const from = HOST_LABELS[info.host]
      const lines = [
        `备份时间：${info.exportedAt ? new Date(info.exportedAt).toLocaleString() : '未知'}${info.version ? `（v${info.version}）` : ''}${from ? `，来自 ${from}` : ''}`,
        `文件：${info.fileCount} 个${info.providerCount ? `；模型服务商：${info.providerCount} 个` : ''}`,
        info.includesSecrets
          ? `包含密钥：${info.secretLabels.join('、') || '无'}。恢复后将覆盖本机对应密钥。`
          : '不含密钥：本机已保存的密钥会保留。',
        ...(info.providerCount && hostKind !== 'chrome' ? [`Chrome 扩展的模型服务商配置（${info.providerCount} 个）不会迁移到 ${HOST_LABELS[hostKind]}，需在本端重新配置模型。`] : []),
        ...(info.host && info.host !== hostKind ? ['跨端恢复：稿件、图库、风格与设置都会恢复；若模型选择失效，请在「模型」页重新选择。'] : []),
        ...(hostKind !== 'chrome' ? ['DSH 与 Antigravity 默认共用同一个工作区目录，恢复后两边都会变化。'] : []),
        '恢复会用备份替换当前工作区的稿件与资产，此操作无法撤销。',
      ]
      if (!(await confirmAction(lines.join('\n'), { title: '从备份恢复', confirmText: '恢复', danger: true }))) return
      const out = await api.restoreBackup(file, { allowSecrets: info.includesSecrets })
      await refresh()
      toast(`已恢复 ${out.restoredFiles} 个文件${out.restoredSecrets ? '（含密钥）' : ''}`)
      bridge?.getStorageEstimate?.().then(setEstimate, () => {})
    } catch (err) {
      toast(err?.message || String(err), true)
    } finally {
      setBusy(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="ws-st-section ws-chrome-backup">
      {hostKind === 'chrome' ? (
        <p className="ws-chrome-backup-usage">
          本机存储占用：{estimate ? (estimate.usage != null ? `${mb(estimate.usage)}${estimate.quota ? ` / ${mb(estimate.quota)}` : ''}` : '无法读取') : '正在读取…'}
        </p>
      ) : null}
      <div className="ws-chrome-backup-row">
        <div>
          <strong>导出备份（.zip）</strong>
          <p className="ws-st-note">稿件、备稿、图库、封面插图、自定义风格、排期、复盘与非密钥设置。</p>
          <label className="ws-chrome-backup-check">
            <input type="checkbox" checked={includeSecrets} disabled={Boolean(busy)} onChange={e => setIncludeSecrets(e.target.checked)} />
            <span>同时包含 API 密钥（仅用于个人换机迁移，请妥善保管）</span>
          </label>
        </div>
        <button type="button" className="ws-btn ws-st-btn" disabled={Boolean(busy)} onClick={() => void exportZip()}>{busy === 'export' ? '正在导出…' : '导出'}</button>
      </div>
      <div className="ws-chrome-backup-row">
        <div>
          <strong>从备份恢复</strong>
          <p className="ws-st-note">先校验备份内容并给出摘要，确认后才会替换当前工作区。Chrome、DSH、Antigravity 导出的备份可互相恢复。</p>
        </div>
        <button type="button" className="ws-btn ws-st-btn" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()}>{busy === 'import' ? '正在恢复…' : '选择 .zip'}</button>
        <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={e => void importZip(e.target.files?.[0])} />
      </div>
      <div className="ws-st-divider" />
      <CloudSyncCard
        onWorkspaceRestored={() => {
          bridge?.getStorageEstimate?.().then(setEstimate, () => {})
        }}
      />
    </div>
  )
}
