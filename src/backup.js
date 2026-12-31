// Workspace .zip backup & restore, shared by every host (Chrome VFS, DSH / Antigravity disk via backup-disk.js).
// No node: imports: the Chrome build bundles this file as-is.
import { createZip } from './zip.js'
import { readZipEntries } from './zip-reader.js'

const FORMAT = 'wechat-studio-backup'
const LEGACY_FORMATS = new Set(['wechat-studio-chrome-backup']) // Chrome-only backups before the format went cross-host
const HOSTS = new Set(['chrome', 'dsh', 'antigravity', 'doubao'])
const SCHEMA_VERSION = 1
const MANIFEST = 'backup-manifest.json'
const PROVIDERS = 'providers.json'
const WS = '/workspace'
const STAGING = '.restore-staging'
const SETTINGS = '/workspace/settings.json'
const MB = 1024 * 1024
// Shared by export (pre-check) and restore (zip-reader caps): anything we can export, we can restore.
// Per file > image library max (24 MB, src/image-library.js) with margin; entries > 2000 library assets + thumbnails + drafts;
// total stays under the 4 GiB offsets of src/zip.js (no zip64) and fits one in-memory archive.
export const BACKUP_LIMITS = Object.freeze({ maxEntries: 20000, maxFileBytes: 64 * MB, maxTotalBytes: 2048 * MB })

// Real on-disk shape is grouped (zhuque.key, image.<id>.key; see src/settings.js groupedSettings); flat names are legacy.
const SECRET_LABELS = {
  'zhuque.key': '朱雀 Key',
  zhuqueKey: '朱雀 Key', arkKey: '火山方舟 Key', bailianKey: '百炼 Key', minimaxKey: 'MiniMax Key',
  geminiKey: 'Gemini Key', openaiKey: 'OpenAI Key', compatKey: '兼容生图 Key',
  'cloudinary.apiSecret': 'Cloudinary Secret', 'mp.appSecret': '公众号 AppSecret', 'r2.secretAccessKey': 'R2 Secret Access Key',
  'videoTts.minimaxKey': 'MiniMax TTS Key', 'videoTts.minimaxGroupId': 'MiniMax TTS Group ID',
}
// Sidecars of atomic JSON writes (src/fs-json.js) and locks may hold old full settings: never export or restore them.
export const isSidecar = path => /(\.bak|\.tmp|\.lock)$|\.corrupt-/.test(path.slice(path.lastIndexOf('/') + 1))
// Per-machine state that must neither travel nor be wiped by a restore: job leases, restore scratch dirs,
// Antigravity's own model config (.antigravity-llm.json holds an API key) and selection, onboarding marker,
// host-local video caches/exports, and cloud sync state.
export const isHostLocal = rel => /^\.(?:jobs|restore-[^/]*|antigravity-[^/]*|doubao-[^/]*|sync-[^/]*|newspic-cache|video-cache|video-exports|onboarded(?:\.json)?|DS_Store)(?:\/|$)/.test(rel) || rel.endsWith('/.DS_Store')
// Whole files that are secrets (DSH ChatGPT subscription OAuth tokens): exported only with secrets.
export const SECRET_FILES = { 'chatgpt-sub-auth.json': 'ChatGPT 订阅登录' }
const isObj = v => v && typeof v === 'object' && !Array.isArray(v)
const bad = message => Object.assign(new Error(message), { status: 400 })
const enc = new TextEncoder()
const dec = new TextDecoder()

// Secret paths present in `obj` (fixed list + image.*.key).
export function secretPaths(obj) {
  const paths = Object.keys(SECRET_LABELS).map(p => p.split('.'))
  if (isObj(obj?.image)) for (const k of Object.keys(obj.image)) paths.push(['image', k, 'key'])
  return paths
}
const getAt = (obj, path) => path.reduce((o, k) => (isObj(o) ? o[k] : undefined), obj)
function deleteAt(obj, path) {
  const parent = getAt(obj, path.slice(0, -1))
  if (isObj(parent)) delete parent[path.at(-1)]
}
function setAt(obj, path, value) {
  let o = obj
  for (const k of path.slice(0, -1)) o = isObj(o[k]) ? o[k] : (o[k] = {})
  o[path.at(-1)] = value
}
// A kept local secret must keep travelling to the local endpoint, never to one taken from the backup.
// R2: the secret signs for its own account + key id, so those travel with it.
export const ENDPOINT_OF = {
  'zhuque.key': [['zhuque', 'endpoint']], zhuqueKey: [['zhuqueEndpoint']], geminiKey: [['geminiBaseUrl']],
  openaiKey: [['openaiBaseUrl']], compatKey: [['compatBaseUrl']], 'r2.secretAccessKey': [['r2', 'accountId'], ['r2', 'accessKeyId']],
}
const endpointsOf = path => ENDPOINT_OF[path.join('.')] ?? (path[0] === 'image' && path.length === 3 ? [['image', path[1], 'baseUrl']] : [])
const labelOf = path => SECRET_LABELS[path.join('.')] ?? `生图 Key（${path[1]}）`

export function stripSecrets(settings) {
  const out = structuredClone(settings)
  for (const p of secretPaths(out)) deleteAt(out, p)
  return out
}
// Backup settings with every secret replaced by the local value (or removed if local has none).
export function keepLocalSecrets(incoming, local) {
  const out = stripSecrets(incoming)
  for (const p of secretPaths(local)) {
    const v = getAt(local, p)
    if (v === undefined) continue
    setAt(out, p, v)
    for (const ep of endpointsOf(p)) {
      const localEp = getAt(local, ep)
      if (localEp === undefined) deleteAt(out, ep)
      else setAt(out, ep, localEp)
    }
  }
  return out
}
const parseJson = bytes => { try { return JSON.parse(dec.decode(bytes)) } catch { return undefined } }
const stamp = d => {
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}

const fmtMb = n => `${Math.round(n / MB)} MB`
const tooBig = msg => bad(`${msg}，无法生成可恢复的备份。请先清理图库或旧稿件后再导出。`)

export async function exportWorkspaceBackup({ vfs, providerStore, includeSecrets = false, version, host = 'chrome', limits = BACKUP_LIMITS }) {
  const files = (await vfs.listFiles(WS)).filter(p => !isHostLocal(p.slice(WS.length + 1)) && !isSidecar(p))
    .filter(p => includeSecrets || !SECRET_FILES[p.slice(WS.length + 1)])
  if (files.length + 2 > limits.maxEntries) throw tooBig(`工作区文件数（${files.length}）超过备份上限 ${limits.maxEntries - 2} 个`)
  const entries = []
  let total = 0
  for (const path of files) {
    let data = Uint8Array.from(await vfs.readFile(path))
    if (data.length > limits.maxFileBytes) throw tooBig(`文件 ${path.slice(WS.length + 1)} 超过单文件上限 ${fmtMb(limits.maxFileBytes)}`)
    total += data.length
    if (total > limits.maxTotalBytes) throw tooBig(`工作区总大小超过备份上限 ${fmtMb(limits.maxTotalBytes)}`)
    if (path === SETTINGS && !includeSecrets) {
      const s = parseJson(data)
      if (!isObj(s)) continue // unparseable: cannot be sanitized, drop rather than export raw
      data = enc.encode(JSON.stringify(stripSecrets(s)))
    }
    entries.push({ name: `workspace/${path.slice(WS.length + 1)}`, data })
  }
  // Only Chrome keeps BYOK text-model providers outside the workspace; DSH keeps its model in settings.json.
  const providers = !providerStore ? null : includeSecrets ? await providerStore.exportFull() : await providerStore.exportSanitized()
  const providersBytes = providers ? enc.encode(JSON.stringify(providers)) : new Uint8Array()
  if (total + providersBytes.length + 4096 > limits.maxTotalBytes) throw tooBig(`工作区总大小超过备份上限 ${fmtMb(limits.maxTotalBytes)}`)
  const manifest = {
    format: FORMAT, schemaVersion: SCHEMA_VERSION, appVersion: version ?? '', host,
    exportedAt: new Date().toISOString(), includesSecrets: Boolean(includeSecrets), fileCount: entries.length,
  }
  const bytes = createZip([
    { name: MANIFEST, data: enc.encode(JSON.stringify(manifest)) },
    ...(providers ? [{ name: PROVIDERS, data: providersBytes }] : []),
    ...entries,
  ])
  return { bytes, filename: `wechat-studio-backup-${stamp(new Date())}.zip`, fileCount: entries.length, includesSecrets: manifest.includesSecrets }
}

// Validate the whole archive without touching any state.
async function readBackup(zipBytes, limits = BACKUP_LIMITS, providerStore) {
  const { maxEntries, maxFileBytes, maxTotalBytes } = limits
  const entries = await readZipEntries(zipBytes, { maxEntries, maxFileBytes, maxTotalBytes })
  const manifestBytes = entries.get(MANIFEST)
  const manifest = manifestBytes && parseJson(manifestBytes)
  if (!isObj(manifest)) throw bad('备份清单（manifest）缺失或损坏，不是有效的备份文件。')
  if (manifest.format !== FORMAT && !LEGACY_FORMATS.has(manifest.format)) throw bad('备份清单（manifest）格式不匹配。')
  if (manifest.schemaVersion !== SCHEMA_VERSION) throw bad(`不支持的备份版本：${manifest.schemaVersion}。`)
  const files = new Map()
  for (const [name, data] of entries) {
    if (name === MANIFEST || name === PROVIDERS || isSidecar(name)) continue
    const rel = name.startsWith('workspace/') ? name.slice(10) : ''
    if (!rel || rel.split('/').some(s => !s || s === '.' || s === STAGING)) throw bad(`备份内含不允许的路径：${name}`)
    if (isHostLocal(rel)) continue
    files.set(rel, data)
  }
  let providers = []
  if (entries.has(PROVIDERS)) {
    providers = parseJson(entries.get(PROVIDERS))
    if (!Array.isArray(providers)) throw bad('备份内 providers.json 无效。')
    for (const r of providers) {
      if (!isObj(r) || typeof r.id !== 'string' || !r.id) throw bad('备份内 providers.json 含无效服务商记录。')
      providerStore?.checkRecord?.(r) // same validation importProviders applies; throws 400
    }
  }
  const host = LEGACY_FORMATS.has(manifest.format) ? 'chrome' : HOSTS.has(manifest.host) ? manifest.host : ''
  return { manifest, host, files, providers }
}

export async function inspectWorkspaceBackup(zipBytes, { limits, providerStore } = {}) {
  const { manifest, host, files, providers } = await readBackup(zipBytes, limits, providerStore)
  const includesSecrets = manifest.includesSecrets === true
  const secretLabels = []
  if (includesSecrets) {
    const s = parseJson(files.get('settings.json') ?? new Uint8Array())
    if (isObj(s)) for (const p of secretPaths(s)) if (getAt(s, p)) secretLabels.push(labelOf(p))
    for (const [file, label] of Object.entries(SECRET_FILES)) if (files.has(file)) secretLabels.push(label)
    if (providers.some(p => p?.apiKey)) secretLabels.push('模型服务商 API Key')
  }
  return {
    version: String(manifest.appVersion ?? ''), exportedAt: String(manifest.exportedAt ?? ''), host,
    includesSecrets, fileCount: files.size, providerCount: providers.length, secretLabels,
  }
}

/**
 * Restore. A backup flagged includesSecrets is only applied with secrets when allowSecrets is true;
 * otherwise it is treated like a key-less backup (local secrets kept, providers merged sanitized).
 * Safety: the archive is fully validated first; the new tree is staged inside /workspace and then swapped in by
 * vfs.replaceTree in ONE IndexedDB transaction, so a failure (quota, crash, closed page) at any point leaves either the
 * old or the new workspace, never a mix. A leftover staging dir is therefore never the only copy and is safe to drop.
 */
export async function restoreWorkspaceBackup(zipBytes, { vfs, providerStore, allowSecrets = false, limits, isBusy = () => false }) {
  const { manifest, files, providers } = await readBackup(zipBytes, limits, providerStore)
  const withSecrets = manifest.includesSecrets === true && allowSecrets === true
  const refuseIfBusy = () => {
    if (isBusy()) throw Object.assign(new Error('有任务正在生成，请等待完成后再恢复'), { status: 409 })
  }
  refuseIfBusy()

  return vfs.withLock('workspace-write', async (txVfs = vfs) => {
    const settingsBytes = files.get('settings.json')
    const incoming = settingsBytes && parseJson(settingsBytes)
    if (!withSecrets) {
      let local = await vfs.readFile(SETTINGS).then(parseJson, () => undefined)
      if (!isObj(local)) local = await vfs.readFile(`${SETTINGS}.bak`).then(parseJson, () => undefined)
      const base = isObj(incoming) ? incoming : {}
      if (isObj(incoming) || isObj(local)) {
        files.set('settings.json', enc.encode(JSON.stringify(isObj(local) ? keepLocalSecrets(base, local) : stripSecrets(base))))
      }
    }
    // Secret files: key-less restore keeps the local copy; a keyed backup without one keeps the local copy too.
    for (const file of Object.keys(SECRET_FILES)) {
      if (withSecrets && files.has(file)) continue
      files.delete(file)
      const local = await vfs.readFile(`${WS}/${file}`).catch(() => undefined)
      if (local) files.set(file, Uint8Array.from(local))
    }

    const staging = `${WS}/${STAGING}`
    await vfs.rm(staging, { recursive: true, force: true })
    try {
      await vfs.mkdir(staging, { recursive: true })
      for (const [rel, data] of files) {
        const dest = `${staging}/${rel}`
        await vfs.mkdir(dest.slice(0, dest.lastIndexOf('/')), { recursive: true })
        await vfs.writeFile(dest, data)
      }
    } catch (err) {
      await vfs.rm(staging, { recursive: true, force: true }).catch(() => {})
      throw err
    }
    try {
      refuseIfBusy() // a job may have started in another window while staging
      // Staging writes stay on vfs (outside inWorkspace, preserving vfs.writeFile spy hooks); replaceTree targets WS so it uses txVfs.
      await txVfs.replaceTree(staging, WS, { keep: isHostLocal })
    } catch (err) {
      await vfs.rm(staging, { recursive: true, force: true }).catch(() => {})
      throw err
    }

    const providersSkipped = providerStore ? 0 : providers.length
    if (providers.length && providerStore) await providerStore.importProviders(providers, { mode: withSecrets ? 'merge-full' : 'merge-sanitized' })
    vfs.notifyChange({ restored: true })
    return { restoredFiles: files.size, restoredSecrets: withSecrets, providersSkipped }
  })
}
