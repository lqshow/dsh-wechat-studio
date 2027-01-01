// src/image-recovery.js
// 服务商已生成、但成稿台没能把图片下载回来时的「重新下载」记录（#52）。
// 记录里有服务商的临时图片地址（常带访问参数），所以只存在本机 <storeRoot>/.jobs/image-recovery/：
// .jobs 不进备份、也不参与云同步。对稿件和界面只暴露 id、第几张和预计过期时间。
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomicReplace } from './fs-json.js'

const ID_RE = /^[a-f0-9-]{36}$/
export const isValidRecoveryId = id => ID_RE.test(String(id ?? ''))
const dirOf = root => join(root, '.jobs', 'image-recovery')
const fileOf = (root, id) => join(dirOf(root), `${id}.json`)
const fail = (status, message) => Object.assign(new Error(message), { status })

export const RECOVERY_MISSING = '这台电脑上没有这张图的重新下载记录（可能是在别的设备生成的，或已经处理过），请到服务商后台保存图片，或重新生成。'
export const RECOVERY_EXPIRED = '图片地址已过期，只能到服务商后台保存图片，或重新生成（会再次计费）。'

export const isRecoveryLive = (entry, now = Date.now()) => Date.parse(entry?.expiresAt ?? '') > now

/** 稿件 / 任务里保存的公开字段，不含图片地址。 */
export const publicRecovery = (entry, index) => ({ id: entry.id, index, expiresAt: entry.expiresAt })

export async function saveImageRecovery(root, recovery, context) {
  await pruneImageRecoveries(root).catch(() => {})
  const id = randomUUID()
  const entry = { id, recovery, context, expiresAt: recovery.expiresAt, createdAt: new Date().toISOString() }
  await mkdir(dirOf(root), { recursive: true, mode: 0o700 })
  // 临时文件写完落盘后再 rename 替换，避免并发扫描把写入中的大记录（如局部重绘 mask）当成坏文件误删。
  await writeFileAtomicReplace(fileOf(root, id), JSON.stringify(entry), { mode: 0o600 })
  return entry
}

export async function readImageRecovery(root, id) {
  if (!isValidRecoveryId(id)) throw fail(400, '无效的重新下载记录。')
  let entry
  try {
    entry = JSON.parse(await readFile(fileOf(root, id), 'utf8'))
  } catch {
    throw fail(404, RECOVERY_MISSING)
  }
  if (!isRecoveryLive(entry)) {
    await removeImageRecovery(root, id)
    throw fail(410, RECOVERY_EXPIRED)
  }
  return entry
}

export async function removeImageRecovery(root, id) {
  if (!isValidRecoveryId(id)) return
  await rm(fileOf(root, id), { force: true }).catch(() => {})
}

/** 列出仍有效的记录，顺手清掉过期和损坏的文件。 */
export async function listImageRecoveries(root, predicate = () => true) {
  let names
  try {
    names = await readdir(dirOf(root))
  } catch {
    return []
  }
  const now = Date.now()
  const live = []
  for (const name of names) {
    const id = name.endsWith('.json') ? name.slice(0, -5) : ''
    if (!ID_RE.test(id)) continue
    let text
    try {
      text = await readFile(fileOf(root, id), 'utf8')
    } catch {
      continue
    }
    let entry = null
    try {
      entry = JSON.parse(text)
    } catch {}
    if (!entry || entry.id !== id || !isRecoveryLive(entry, now)) {
      await removeImageRecovery(root, id)
      continue
    }
    if (predicate(entry)) live.push(entry)
  }
  return live.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
}

export async function pruneImageRecoveries(root) {
  await listImageRecoveries(root, () => false)
}
