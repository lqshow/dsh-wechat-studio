// 复制与推送两个动作：面板按钮和命令共用。动作发起时固定文件（snapshotAction）。
import { Modal, Notice } from 'obsidian'
import { feishuImageUrls, replaceFeishuImages } from '../src/markdown-images.js'
import { primeCraftAudio } from '../client/sound-craft.js'
import { buildObsidianColophonPayload, recordObsidianDraftPush } from './colophon-data.js'
import { coverFrom, prepareCopy, pushDraft, transferNoteFeishuImages } from './publish.js'
import { resolveTitle } from './meta.js'
import { loadNote, readCover } from './note.js'
import { snapshotAction } from './panel-state.js'
import { writeClipboard } from './clipboard.js'
import { hasCloudinary } from './settings.js'

class MissingImagesModal extends Modal {
  constructor(app, unresolved, onChoose) {
    super(app)
    this.unresolved = unresolved
    this.onChoose = onChoose
  }

  onOpen() {
    const { contentEl } = this
    this.setTitle(`有 ${this.unresolved.length} 张图片粘贴后会缺失`)
    const list = contentEl.createEl('ul', { cls: 'wechat-studio-missing' })
    for (const { link, reason } of this.unresolved) list.createEl('li', { text: `${link} — ${reason}` })
    const row = contentEl.createDiv({ cls: 'modal-button-container' })
    row.createEl('button', { text: '去配置图床' }).addEventListener('click', () => this.choose('settings'))
    row.createEl('button', { text: '仍然复制', cls: 'mod-cta' }).addEventListener('click', () => this.choose('copy'))
  }

  choose(value) {
    this.chosen = value
    this.close()
  }

  onClose() {
    this.contentEl.empty()
    this.onChoose(this.chosen ?? 'cancel')
  }
}

const ask = (app, unresolved) => new Promise(resolve => new MissingImagesModal(app, unresolved, resolve).open())

export function openSettings(plugin) {
  plugin.app.setting?.open()
  plugin.app.setting?.openTabById(plugin.manifest.id)
}

export function copyToWechat(plugin, file) {
  return snapshotAction(file, async f => {
    let progress = null
    try {
      const note = await loadNote(plugin, f)
      const willUpload = hasCloudinary(plugin.settings) && note.images.some(i => i.kind === 'local' || i.kind === 'feishu')
      if (willUpload) progress = new Notice('正在上传并转存图片到图床…', 0)
      const out = await prepareCopy({ ...note, settings: plugin.settings, fetchImpl: plugin.fetchImpl, cache: plugin.settings.uploadCache })
      progress?.hide()
      await plugin.saveSettings()
      if (out.unresolved.length) {
        const choice = await ask(plugin.app, out.unresolved)
        if (choice === 'settings') return openSettings(plugin)
        if (choice !== 'copy') return
      }
      await writeClipboard(out.html, out.text)
      new Notice(willUpload && !out.unresolved.length ? '图片已转存到图床并复制，去公众号后台粘贴' : '已复制，去公众号后台粘贴')
    } catch (err) {
      progress?.hide()
      new Notice(`复制失败：${err.message}`, 8000)
    }
  })
}

export function transferFeishuInNote(plugin, file) {
  return snapshotAction(file, async f => {
    if (!hasCloudinary(plugin.settings)) {
      new Notice('请先配置 Cloudinary 图床，再转存飞书图片')
      openSettings(plugin)
      return
    }
    let progress = null
    try {
      const source = await plugin.app.vault.read(f)
      const total = feishuImageUrls([{ text: source }]).length
      if (!total) {
        new Notice('当前笔记没有需要转存的飞书临时图片')
        return
      }
      progress = new Notice(`正在转存 ${total} 张飞书图片到图床…`, 0)
      const result = await transferNoteFeishuImages({
        source,
        settings: plugin.settings,
        fetchImpl: plugin.fetchImpl,
        cache: plugin.settings.uploadCache,
      })
      await plugin.saveSettings()
      if (result.replacements.size) {
        await plugin.app.vault.process(f, latest => replaceFeishuImages(latest, result.replacements))
      }
      progress.hide()
      if (result.failed === 0) {
        new Notice(`已将 ${result.transferred} 张飞书图片转存到图床并写回笔记`)
      } else if (result.transferred > 0) {
        new Notice(`已转存 ${result.transferred}/${result.total} 张并写回笔记；${result.failed} 张失败：${result.error}`, 12000)
      } else {
        new Notice(`飞书图片转存失败：${result.error}`, 10000)
      }
    } catch (err) {
      progress?.hide()
      new Notice(`飞书图片转存失败：${err.message}`, 10000)
    }
  })
}

async function loadLocalPreviews(note) {
  const locals = (note.images ?? []).filter(i => i.kind === 'local')
  if (!locals.length || typeof note.readLocal !== 'function') return {}
  const entries = await Promise.all(locals.map(async image => {
    const index = Number.parseInt(String(image.url).split('/').pop(), 10)
    if (!Number.isFinite(index)) return null
    try {
      const asset = await note.readLocal(index)
      if (!asset?.bytes) return null
      return [image.url, `data:${asset.mime};base64,${Buffer.from(asset.bytes).toString('base64')}`]
    } catch {
      return null
    }
  }))
  return Object.fromEntries(entries.filter(Boolean))
}

function hasOpenPreview(plugin) {
  return Boolean(plugin?.app?.workspace?.getLeavesOfType?.('wechat-studio-preview')?.length)
}

export function pushToDraft(plugin, file, { existingMediaId = null, revealPreview = true } = {}) {
  primeCraftAudio()
  return snapshotAction(file, async f => {
    const tracker = plugin.draftPush
    if (tracker?.isRunning(f.path)) return
    if (revealPreview && typeof plugin.openPreview === 'function') {
      try {
        await plugin.openPreview(f)
      } catch {
        // 无法自动展开侧边栏时退回 Notice 提示
      }
    }
    const useLedger = Boolean(tracker && hasOpenPreview(plugin))
    const fallbackNotice = useLedger ? null : new Notice('正在推送到草稿箱…', 0)
    const job = tracker?.start(f.path)
    try {
      const note = await loadNote(plugin, f)
      const imagesByUrl = new Map((note.images ?? []).map(i => [i.url, i]))
      const { cover, warnings: coverWarnings } = coverFrom(await readCover(plugin, f, note.frontmatter))
      if (tracker && job) {
        tracker.updateCoverMeta(f.path, job.id, cover)
        void loadLocalPreviews(note)
          .then(map => tracker.setPreviewUrls(f.path, job.id, map))
          .catch(() => {})
      }
      const uploadedCache = tracker?.createUploadCache({
        appId: plugin.settings?.mp?.appId,
        images: note.images ?? [],
        resolveLocalVersion: path => {
          const tf = plugin.app?.vault?.getAbstractFileByPath?.(path)
          return tf?.stat ? `${tf.stat.mtime}:${tf.stat.size}` : ''
        },
      }) ?? null
      const noteTitle = resolveTitle(note.frontmatter, note.markdown, f.basename)
      const result = await pushDraft({
        ...note,
        settings: plugin.settings,
        title: noteTitle,
        cover,
        fetchImpl: plugin.fetchImpl,
        uploadedCache,
        existingMediaId,
        onProgress: tracker && job
          ? event => tracker.progress(f.path, job.id, event, imagesByUrl)
          : undefined,
      })
      const allWarnings = [...coverWarnings, ...result.warnings]
      plugin.settings.colophonHistory ??= {}
      const now = Date.now()
      const { isFirstPush, rounds } = recordObsidianDraftPush(plugin.settings.colophonHistory, f.path, now)
      await plugin.saveSettings?.()
      const colophon = buildObsidianColophonPayload({
        filePath: f.path,
        title: noteTitle,
        markdown: note.markdown,
        createdAt: f.stat?.ctime ?? null,
        prefs: note.prefs,
        settings: plugin.settings,
        cover,
        history: plugin.settings.colophonHistory,
        isFirstPush,
        rounds,
        now,
      })
      if (tracker && job) {
        tracker.succeed(f.path, job.id, {
          mediaId: result.mediaId,
          updated: result.updated,
          warnings: allWarnings,
          colophon,
        })
      }
      fallbackNotice?.hide()
      if (!useLedger) {
        const title = result.updated ? '已更新公众号草稿' : '已推送到草稿箱'
        new Notice([title, ...allWarnings].join('\n'), allWarnings.length ? 15000 : 4000)
      }
    } catch (err) {
      if (tracker && job) tracker.fail(f.path, job.id, err)
      fallbackNotice?.hide()
      if (!useLedger) {
        new Notice(`推送失败：${err.message}`, 10000)
      }
    }
  })
}
