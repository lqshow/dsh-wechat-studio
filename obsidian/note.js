// 从 vault 读一篇笔记并准备排版所需的一切（Obsidian 胶水，真机验收覆盖）。
import { TFile } from 'obsidian'
import { convertNote } from './convert.js'
import { readLayoutPrefs } from './meta.js'

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif' }

export async function loadNote(plugin, file) {
  const { app, settings } = plugin
  const source = await app.vault.cachedRead(file)
  const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter ?? {}
  const converted = convertNote(source, link => {
    const hit = app.metadataCache.getFirstLinkpathDest(link, file.path)
    return hit ? { path: hit.path } : null
  })
  const prefs = readLayoutPrefs(frontmatter, { style: settings.style, theme: settings.theme, color: settings.color })
  const readLocal = async index => {
    const image = converted.images.find(i => i.kind === 'local' && i.url.endsWith(`/${index}.img`))
    const target = image && app.vault.getAbstractFileByPath(image.path)
    if (!(target instanceof TFile)) return null
    return { bytes: new Uint8Array(await app.vault.readBinary(target)), mime: MIME[target.extension.toLowerCase()] ?? 'application/octet-stream' }
  }
  return { source, frontmatter, ...converted, prefs, brand: settings.brand, readLocal }
}

/** wechat-cover：vault 路径或 [[wikilink]] → 字节，读不到返回 null。 */
export async function readCover(plugin, file, frontmatter) {
  const raw = frontmatter?.['wechat-cover']
  if (typeof raw !== 'string' || !raw.trim()) return null
  const link = raw.trim().replace(/^!?\[\[/, '').replace(/\]\]$/, '').split('|')[0]
  const target = plugin.app.metadataCache.getFirstLinkpathDest(link, file.path)
  return target ? new Uint8Array(await plugin.app.vault.readBinary(target)) : null
}
