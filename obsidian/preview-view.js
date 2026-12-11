// 右侧预览面板：工具栏（风格、配色）、公众号排版预览 iframe、图片状态、复制与推送按钮。
import { debounce, FileView, ItemView, MarkdownView, TFile } from 'obsidian'
import { renderLayout, STYLE_NAMES, STYLES, THEME_NAMES, THEMES, themeColors } from '../src/layout.js'
import { applyLayoutPrefs } from './meta.js'
import { loadNote } from './note.js'
import { errorState, panelState, prefsEditable, snapshotAction } from './panel-state.js'
import { embedPreviewHtml, markLocalImages, withLocalImages, withScrollMemory } from './preview-html.js'
import { imageSummary } from './publish.js'
import { hasCloudinary, hasMp } from './settings.js'
import { copyToWechat, openSettings, pushToDraft, transferFeishuInNote } from './actions.js'

export const VIEW_TYPE = 'wechat-studio-preview'

export class PreviewView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf)
    this.plugin = plugin
    this.file = null
    this.hint = ''
    this.scrollTop = 0
    this.seq = 0
    this.busy = false
    this.refresh = debounce(() => this.render(), 300, true)
  }

  getViewType() { return VIEW_TYPE }
  getDisplayText() { return '公众号排版预览' }
  getIcon() { return 'newspaper' }

  async onOpen() {
    const root = this.contentEl
    root.empty()
    root.addClass('wechat-studio-view')
    const bar = root.createDiv({ cls: 'wechat-studio-bar' })
    this.styleSelect = bar.createEl('select', { cls: 'dropdown' })
    for (const id of STYLES) this.styleSelect.createEl('option', { value: id, text: STYLE_NAMES[id] })
    this.themeSelect = bar.createEl('select', { cls: 'dropdown' })
    for (const id of [...THEMES, 'custom']) this.themeSelect.createEl('option', { value: id, text: THEME_NAMES[id] })
    this.colorInput = bar.createEl('input', { type: 'color' })
    this.styleSelect.addEventListener('change', () => this.savePrefs())
    this.themeSelect.addEventListener('change', () => this.savePrefs())
    this.colorInput.addEventListener('change', () => this.savePrefs())

    this.hintEl = root.createDiv({ cls: 'wechat-studio-hint' })
    this.frame = root.createEl('iframe', { cls: 'wechat-studio-frame', attr: { sandbox: 'allow-scripts', title: '公众号排版预览' } })
    this.statusEl = root.createDiv({ cls: 'wechat-studio-status' })
    const actions = root.createDiv({ cls: 'wechat-studio-actions' })
    this.copyButton = actions.createEl('button', { text: '复制到公众号', cls: 'mod-cta' })
    this.pushButton = actions.createEl('button', { text: '推送草稿箱' })
    this.copyButton.addEventListener('click', () => this.run(copyToWechat))
    this.pushButton.addEventListener('click', () => this.run(pushToDraft))

    this.registerDomEvent(window, 'message', event => {
      if (event.source === this.frame.contentWindow && typeof event.data?.wsPreviewScroll === 'number') this.scrollTop = event.data.wsPreviewScroll
    })
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => this.follow(leaf)))
    this.registerEvent(this.app.vault.on('modify', file => { if (file === this.file) this.refresh() }))
    this.registerEvent(this.app.metadataCache.on('changed', file => { if (file === this.file) this.refresh() }))
    this.registerEvent(this.app.vault.on('delete', file => { if (file === this.file) this.setFile(null) }))

    const md = this.app.workspace.getActiveViewOfType(MarkdownView)
    this.setFile(md?.file ?? this.app.workspace.getActiveFile())
  }

  /** 跟随当前标签：Markdown 换文件；其他文件标签保留上一篇并提示；侧栏等非文件视图忽略。 */
  follow(leaf) {
    const view = leaf?.view
    if (view instanceof MarkdownView && view.file) return this.setFile(view.file)
    if (view instanceof FileView && view.file && view !== this) {
      this.hint = this.file ? `当前标签不是 Markdown，仍显示「${this.file.basename}」` : ''
      if (!this.file) this.setFile(view.file)
      else this.render()
    }
  }

  setFile(file) {
    if (file !== this.file) this.scrollTop = 0
    this.file = file instanceof TFile ? file : null
    this.hint = ''
    this.render()
  }

  async run(action) {
    if (this.busy || !this.file) return
    this.busy = true
    this.updateButtons()
    try {
      await action(this.plugin, this.file)
    } finally {
      this.busy = false
      this.updateButtons()
    }
  }

  updateButtons() {
    const ready = this.state?.mode === 'ready'
    this.copyButton.disabled = this.busy || !ready
    this.pushButton.disabled = this.busy || !ready
    this.pushButton.toggle(hasMp(this.plugin.settings))
    if (this.feishuButton) this.feishuButton.disabled = this.busy || !ready
    const editable = prefsEditable(this.state, this.file)
    for (const el of [this.styleSelect, this.themeSelect, this.colorInput]) el.disabled = !editable
  }

  async savePrefs() {
    if (!prefsEditable(this.state, this.file)) return
    const theme = this.themeSelect.value
    const prefs = { style: this.styleSelect.value, theme, color: theme === 'custom' ? this.colorInput.value.toUpperCase() : null }
    this.colorInput.toggle(theme === 'custom')
    await snapshotAction(this.file, f => this.app.fileManager.processFrontMatter(f, fm => applyLayoutPrefs(fm, prefs)))
  }

  async render() {
    const seq = ++this.seq
    try {
      await this.renderNow(seq)
    } catch (err) {
      if (seq !== this.seq) return
      this.state = errorState(err)
      this.hintEl.setText(this.state.message)
      this.hintEl.toggle(true)
      this.frame.toggle(false)
      this.statusEl.setText('')
      this.updateButtons()
    }
  }

  async renderNow(seq) {
    const file = this.file
    const source = file?.extension === 'md' ? await this.app.vault.cachedRead(file) : ''
    if (seq !== this.seq) return
    this.state = panelState({ file, source })
    this.hintEl.setText(this.state.message ?? this.hint)
    this.hintEl.toggle(Boolean(this.state.message || this.hint))
    this.updateButtons()
    if (this.state.mode !== 'ready') {
      this.frame.toggle(false)
      this.statusEl.setText('')
      return
    }

    const note = await loadNote(this.plugin, file)
    const { prefs } = note
    this.styleSelect.value = prefs.style
    this.themeSelect.value = prefs.theme
    this.colorInput.value = (prefs.color ?? themeColors(prefs).main).toLowerCase()
    this.colorInput.toggle(prefs.theme === 'custom')

    const { html } = await renderLayout(note.markdown, { style: prefs.style, theme: prefs.theme, color: prefs.color ?? undefined, brand: note.brand })
    const localUrls = {}
    await Promise.all(note.images.filter(i => i.kind === 'local').map(async image => {
      const index = Number.parseInt(image.url.split('/').pop(), 10)
      const asset = await note.readLocal(index)
      if (asset) localUrls[image.url] = `data:${asset.mime};base64,${Buffer.from(asset.bytes).toString('base64')}`
    }))
    if (seq !== this.seq) return
    this.frame.toggle(true)
    const page = withLocalImages(embedPreviewHtml(html), localUrls)
    this.frame.srcdoc = withScrollMemory(hasCloudinary(this.plugin.settings) ? page : markLocalImages(page), this.scrollTop)
    this.renderStatus(note)
  }

  renderStatus(note) {
    const { local, feishu, missing, remote } = imageSummary(note.images)
    const cloudReady = hasCloudinary(this.plugin.settings)
    const lines = []
    if (local.length) {
      lines.push(cloudReady
        ? `${local.length} 张本机图片，复制时自动上传到图床`
        : `${local.length} 张本机图片：配置图床可自动上传`)
    }
    if (feishu.length) {
      lines.push(cloudReady
        ? `${feishu.length} 张飞书临时图，复制时自动转存到图床`
        : `${feishu.length} 张飞书临时图（有时效）：配置图床可自动转存`)
    }
    if (missing.length) lines.push(`${missing.length} 张图片在 vault 里找不到`)
    if (remote.length) lines.push(`${remote.length} 张图在外部图床，公众号会尝试转存，失败的要手动重传`)
    for (const notice of note.notices) lines.push(notice)
    this.statusEl.empty()
    this.feishuButton = null
    for (const line of lines) this.statusEl.createDiv({ text: line })
    if (feishu.length && cloudReady) {
      const row = this.statusEl.createDiv({ cls: 'wechat-studio-status-actions' })
      this.feishuButton = row.createEl('button', { text: '转存飞书图并写回笔记', cls: 'wechat-studio-status-btn' })
      this.feishuButton.disabled = this.busy
      this.feishuButton.addEventListener('click', () => this.run(transferFeishuInNote))
    }
    if ((local.length || feishu.length) && !cloudReady) {
      this.statusEl.createEl('a', { text: '去配置图床', href: '#' }).addEventListener('click', e => { e.preventDefault(); openSettings(this.plugin) })
    }
  }
}
