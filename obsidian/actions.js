// 复制与推送两个动作：面板按钮和命令共用。动作发起时固定文件（snapshotAction）。
import { Modal, Notice } from 'obsidian'
import { coverFrom, prepareCopy, pushDraft } from './publish.js'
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
      const willUpload = hasCloudinary(plugin.settings) && note.images.some(i => i.kind === 'local')
      if (willUpload) progress = new Notice('正在上传本机图片到图床…', 0)
      const out = await prepareCopy({ ...note, settings: plugin.settings, fetchImpl: plugin.fetchImpl, cache: plugin.settings.uploadCache })
      progress?.hide()
      await plugin.saveSettings()
      if (out.unresolved.length) {
        const choice = await ask(plugin.app, out.unresolved)
        if (choice === 'settings') return openSettings(plugin)
        if (choice !== 'copy') return
      }
      await writeClipboard(out.html, out.text)
      new Notice(willUpload && !out.unresolved.length ? '图片已上传并复制，去公众号后台粘贴' : '已复制，去公众号后台粘贴')
    } catch (err) {
      progress?.hide()
      new Notice(`复制失败：${err.message}`, 8000)
    }
  })
}

export function pushToDraft(plugin, file) {
  return snapshotAction(file, async f => {
    const notice = new Notice('正在推送到草稿箱…', 0)
    try {
      const note = await loadNote(plugin, f)
      const { cover, warnings: coverWarnings } = coverFrom(await readCover(plugin, f, note.frontmatter))
      const { warnings } = await pushDraft({
        ...note,
        settings: plugin.settings,
        title: resolveTitle(note.frontmatter, note.markdown, f.basename),
        cover,
        fetchImpl: plugin.fetchImpl,
      })
      notice.hide()
      new Notice(['已推送到草稿箱', ...coverWarnings, ...warnings].join('\n'), warnings.length + coverWarnings.length ? 15000 : 4000)
    } catch (err) {
      notice.hide()
      new Notice(`推送失败：${err.message}`, 10000)
    }
  })
}
