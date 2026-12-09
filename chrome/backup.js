// Workspace .zip backup & restore (spec 5.6). Browser runtime code: no node: imports.
import { createZip } from '../client/zip.js'
import { cleanBaseUrl } from './providers.js'
import { readZipEntries } from './zip-reader.js'

const FORMAT = 'wechat-studio-chrome-backup'
const SCHEMA_VERSION = 1
const MANIFEST = 'backup-manifest.json'
const PROVIDERS = 'providers.json'
const WS = '/workspace'
const STAGING = '.restore-staging'
const SETTINGS = '/workspace/settings.json'

// Real on-disk shape is grouped (zhuque.key, image.<id>.key; see src/settings.js groupedSettings); flat names are legacy.
const SECRET_LABELS = {
  'zhuque.key': '朱雀 Key',
  zhuqueKey: '朱雀 Key', arkKey: '火山方舟 Key', bailianKey: '百炼 Key', minimaxKey: 'MiniMax Key',
  geminiKey: 'Gemini Key', openaiKey: 'OpenAI Key', compatKey: '兼容生图 Key',
  'cloudinary.apiSecret': 'Cloudinary Secret', 'mp.appSecret': '公众号 AppSecret',
}
// Sidecars of atomic JSON writes (src/fs-json.js) and locks may hold old full settings: never export or restore them.
const isSidecar = path => /(\.bak|\.tmp|\.lock)$|\.corrupt-/.test(path.slice(path.lastIndexOf('/') + 1))
const isObj = v => v && typeof v === 'object' && !Array.isArray(v)
const bad = message => Object.assign(new Error(message), { status: 400 })
const enc = new TextEncoder()
const dec = new TextDecoder()

// Secret paths present in `obj` (fixed list + image.*.key).
function secretPaths(obj) {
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
const labelOf = path => SECRET_LABELS[path.join('.')] ?? `生图 Key（${path[1]}）`

function stripSecrets(settings) {
  const out = structuredClone(settings)
  for (const p of secretPaths(out)) deleteAt(out, p)
  return out
}
// Backup settings with every secret replaced by the local value (or removed if local has none).
function keepLocalSecrets(incoming, local) {
  const out = stripSecrets(incoming)
  for (const p of secretPaths(local)) {
    const v = getAt(local, p)
    if (v !== undefined) setAt(out, p, v)
  }
  return out
}
const parseJson = bytes => { try { return JSON.parse(dec.decode(bytes)) } catch { return undefined } }
const stamp = d => {
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}

export async function exportWorkspaceBackup({ vfs, providerStore, includeSecrets = false, version }) {
  const files = (await vfs.listFiles(WS)).filter(p => !p.startsWith(`${WS}/${STAGING}/`) && !isSidecar(p))
  const entries = []
  for (const path of files) {
    let data = Uint8Array.from(await vfs.readFile(path))
    if (path === SETTINGS && !includeSecrets) {
      const s = parseJson(data)
      if (!isObj(s)) continue // unparseable: cannot be sanitized, drop rather than export raw
      data = enc.encode(JSON.stringify(stripSecrets(s)))
    }
    entries.push({ name: `workspace/${path.slice(WS.length + 1)}`, data })
  }
  const providers = includeSecrets ? await providerStore.exportFull() : await providerStore.exportSanitized()
  const manifest = {
    format: FORMAT, schemaVersion: SCHEMA_VERSION, appVersion: version ?? '',
    exportedAt: new Date().toISOString(), includesSecrets: Boolean(includeSecrets), fileCount: entries.length,
  }
  const bytes = createZip([
    { name: MANIFEST, data: enc.encode(JSON.stringify(manifest)) },
    { name: PROVIDERS, data: enc.encode(JSON.stringify(providers)) },
    ...entries,
  ])
  return { bytes, filename: `wechat-studio-backup-${stamp(new Date())}.zip`, fileCount: entries.length, includesSecrets: manifest.includesSecrets }
}

// Validate the whole archive without touching any state.
async function readBackup(zipBytes) {
  const entries = await readZipEntries(zipBytes, {})
  const manifestBytes = entries.get(MANIFEST)
  const manifest = manifestBytes && parseJson(manifestBytes)
  if (!isObj(manifest)) throw bad('备份清单（manifest）缺失或损坏，不是有效的备份文件。')
  if (manifest.format !== FORMAT) throw bad('备份清单（manifest）格式不匹配。')
  if (manifest.schemaVersion !== SCHEMA_VERSION) throw bad(`不支持的备份版本：${manifest.schemaVersion}。`)
  const files = new Map()
  for (const [name, data] of entries) {
    if (name === MANIFEST || name === PROVIDERS || isSidecar(name)) continue
    const rel = name.startsWith('workspace/') ? name.slice(10) : ''
    if (!rel || rel.split('/').some(s => !s || s === '.' || s === STAGING)) throw bad(`备份内含不允许的路径：${name}`)
    files.set(rel, data)
  }
  let providers = []
  if (entries.has(PROVIDERS)) {
    providers = parseJson(entries.get(PROVIDERS))
    if (!Array.isArray(providers)) throw bad('备份内 providers.json 无效。')
    for (const r of providers) {
      if (!isObj(r) || typeof r.id !== 'string' || !r.id) throw bad('备份内 providers.json 含无效服务商记录。')
      cleanBaseUrl(r.baseUrl) // same validation importProviders applies; throws 400
    }
  }
  return { manifest, files, providers }
}

export async function inspectWorkspaceBackup(zipBytes) {
  const { manifest, files, providers } = await readBackup(zipBytes)
  const includesSecrets = manifest.includesSecrets === true
  const secretLabels = []
  if (includesSecrets) {
    const s = parseJson(files.get('settings.json') ?? new Uint8Array())
    if (isObj(s)) for (const p of secretPaths(s)) if (getAt(s, p)) secretLabels.push(labelOf(p))
    if (providers.some(p => p?.apiKey)) secretLabels.push('模型服务商 API Key')
  }
  return {
    version: String(manifest.appVersion ?? ''), exportedAt: String(manifest.exportedAt ?? ''),
    includesSecrets, fileCount: files.size, providerCount: providers.length, secretLabels,
  }
}

/**
 * Restore. A backup flagged includesSecrets is only applied with secrets when allowSecrets is true;
 * otherwise it is treated like a key-less backup (local secrets kept, providers merged sanitized).
 * Safety: the archive is fully validated first; the new tree is staged inside /workspace and only then swapped in,
 * so a write failure (quota etc.) while staging leaves the old workspace intact.
 */
export async function restoreWorkspaceBackup(zipBytes, { vfs, providerStore, allowSecrets = false }) {
  const { manifest, files, providers } = await readBackup(zipBytes)
  const withSecrets = manifest.includesSecrets === true && allowSecrets === true

  return vfs.withLock('workspace-write', async () => {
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
    for (const name of await vfs.readdir(WS)) {
      if (name !== STAGING) await vfs.rm(`${WS}/${name}`, { recursive: true, force: true })
    }
    for (const name of await vfs.readdir(staging)) await vfs.rename(`${staging}/${name}`, `${WS}/${name}`)
    await vfs.rm(staging, { recursive: true, force: true })

    if (providers.length) await providerStore.importProviders(providers, { mode: withSecrets ? 'merge-full' : 'merge-sanitized' })
    vfs.notifyChange({ restored: true })
    return { restoredFiles: files.size, restoredSecrets: withSecrets }
  })
}
