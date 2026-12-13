// 右侧预览面板：精简顶部排版工具栏、公众号排版预览 iframe、一体化底部状态与操作坞。
import { debounce, FileView, ItemView, MarkdownView, TFile } from 'obsidian'
import { renderLayout, STYLE_NAMES, STYLES, THEME_NAMES, THEMES, themeColors } from '../src/layout.js'
import { applyLayoutPrefs, clearLayoutPrefs, hasLayoutOverride } from './meta.js'
import { loadNote } from './note.js'
import { errorState, panelState, prefsEditable, snapshotAction } from './panel-state.js'
import { embedPreviewHtml, markLocalImages, withLocalImages, withScrollMemory } from './preview-html.js'
import { imageSummary } from './publish.js'
import { hasCloudinary, hasMp } from './settings.js'
import { copyToWechat, openSettings, pushToDraft, transferFeishuInNote } from './actions.js'
import { writePlainText } from './clipboard.js'
import { createDraftPushLedger } from './draft-push-ledger.js'

export const VIEW_TYPE = 'wechat-studio-preview'

const COPY_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.8"/><path d="M10.5 5.5V3.8A1.8 1.8 0 0 0 8.7 2H3.8A1.8 1.8 0 0 0 2 3.8v4.9a1.8 1.8 0 0 0 1.8 1.8h1.7"/></svg>'
const SEND_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2L7.2 8.8"/><path d="M14 2l-4.2 12-2.6-5.2L2 6.2 14 2Z"/></svg>'
const GEAR_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M13.2 9.6a1.1 1.1 0 0 0 .22 1.2l.04.04a1.3 1.3 0 1 1-1.84 1.84l-.04-.04a1.1 1.1 0 0 0-1.2-.22 1.1 1.1 0 0 0-.66 1v.12a1.3 1.3 0 1 1-2.6 0v-.06a1.1 1.1 0 0 0-.72-1 1.1 1.1 0 0 0-1.2.22l-.04.04a1.3 1.3 0 1 1-1.84-1.84l.04-.04a1.1 1.1 0 0 0 .22-1.2 1.1 1.1 0 0 0-1-.66h-.12a1.3 1.3 0 1 1 0-2.6h.06a1.1 1.1 0 0 0 1-.72 1.1 1.1 0 0 0-.22-1.2l-.04-.04a1.3 1.3 0 1 1 1.84-1.84l.04.04a1.1 1.1 0 0 0 1.2.22h.05a1.1 1.1 0 0 0 .66-1v-.12a1.3 1.3 0 1 1 2.6 0v.06a1.1 1.1 0 0 0 .66 1 1.1 1.1 0 0 0 1.2-.22l.04-.04a1.3 1.3 0 1 1 1.84 1.84l-.04.04a1.1 1.1 0 0 0-.22 1.2v.05a1.1 1.1 0 0 0 1 .66h.12a1.3 1.3 0 1 1 0 2.6h-.06a1.1 1.1 0 0 0-1 .66Z"/></svg>'

export class PreviewView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf)
    this.plugin = plugin
    this.file = null
    this.hint = ''
    this.scrollTop = 0
    this.seq = 0
    this.busy = false
    this.hasOverride = false
    this.refresh = debounce(() => this.render(), 300, true)
  }

  getViewType() { return VIEW_TYPE }
  getDisplayText() { return '公众号排版预览' }
  getIcon() { return 'newspaper' }

  async onOpen() {
    const root = this.contentEl
    root.empty()
    root.addClass('wechat-studio-view')

    // ── 顶部精简排版条 ──
    const bar = root.createDiv({ cls: 'wechat-studio-bar' })
    const controls = bar.createDiv({ cls: 'ws-pv-controls' })
    this.styleSelect = controls.createEl('select', { cls: 'ws-pv-select' })
    for (const id of STYLES) this.styleSelect.createEl('option', { value: id, text: STYLE_NAMES[id] })

    const themeWrap = controls.createDiv({ cls: 'ws-pv-theme-wrap' })
    this.themeDot = themeWrap.createSpan({ cls: 'ws-pv-ink' })
    this.themeSelect = themeWrap.createEl('select', { cls: 'ws-pv-select ws-pv-select-theme' })
    for (const id of [...THEMES, 'custom']) this.themeSelect.createEl('option', { value: id, text: THEME_NAMES[id] })

    this.colorInput = controls.createEl('input', { type: 'color', cls: 'ws-pv-color' })
    this.resetButton = controls.createEl('button', {
      text: '恢复默认',
      cls: 'ws-pv-reset',
      attr: { type: 'button', title: '当前笔记已单独指定版式，点击恢复跟随全局默认设置' },
    })
    this.resetButton.toggle(false)

    this.settingsButton = bar.createEl('button', {
      cls: 'ws-pv-icon-btn',
      attr: { type: 'button', title: '打开公众号成稿台设置', 'aria-label': '打开公众号成稿台设置' },
    })
    this.settingsButton.innerHTML = GEAR_SVG
    this.settingsButton.addEventListener('click', () => openSettings(this.plugin))

    this.styleSelect.addEventListener('change', () => this.savePrefs())
    this.themeSelect.addEventListener('change', () => this.savePrefs())
    this.colorInput.addEventListener('change', () => this.savePrefs())
    this.resetButton.addEventListener('click', () => this.resetPrefs())

    this.hintEl = root.createDiv({ cls: 'wechat-studio-hint' })
    this.frame = root.createEl('iframe', { cls: 'wechat-studio-frame', attr: { sandbox: 'allow-scripts', title: '公众号排版预览' } })

    // ── 付梓送印单（推送草稿箱实时进度卡片） ──
    this.ledgerWrap = root.createDiv({ cls: 'ws-dp-wrap' })
    this.ledgerWrap.hidden = true
    this.ledger = createDraftPushLedger(this.ledgerWrap, {
      onRetry: () => this.startDraftPush(),
      onRetryFailed: job => this.startDraftPush({ existingMediaId: job?.mediaId ?? null }),
      onDismiss: job => {
        if (this.file) this.plugin.draftPush?.dismiss(this.file.path, job?.id)
      },
      onCopyIp: ip => writePlainText(ip),
    })

    // ── 底部一体化操作坞（左状态 + 右主按钮） ──
    const dock = root.createDiv({ cls: 'ws-pv-dock' })
    this.statusEl = dock.createDiv({ cls: 'wechat-studio-status' })
    const actions = dock.createDiv({ cls: 'wechat-studio-actions' })
    this.pushButton = actions.createEl('button', { cls: 'ws-pv-btn ws-pv-btn-sec', attr: { type: 'button' } })
    this.pushButton.innerHTML = `${SEND_SVG}<span class="ws-pv-push-label">推送草稿箱</span>`
    this.pushLabelEl = this.pushButton.querySelector('.ws-pv-push-label')
    this.copyButton = actions.createEl('button', { cls: 'ws-pv-btn ws-pv-btn-pri', attr: { type: 'button' } })
    this.copyButton.innerHTML = `${COPY_SVG}<span>复制到公众号</span>`
    this.copyButton.addEventListener('click', () => this.run(copyToWechat))
    this.pushButton.addEventListener('click', () => this.startDraftPush())

    this.unsubDraftPush = this.plugin.draftPush?.subscribe(filePath => {
      if (filePath === this.file?.path) this.syncDraftLedger()
    })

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

  async onClose() {
    this.unsubDraftPush?.()
    this.unsubDraftPush = null
    this.ledger?.destroy()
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
    this.syncDraftLedger()
    this.render()
  }

  startDraftPush({ existingMediaId = null } = {}) {
    if (this.busy || !this.file) return
    if (this.plugin.draftPush?.isRunning(this.file.path)) return
    void pushToDraft(this.plugin, this.file, { existingMediaId, revealPreview: false })
  }

  syncDraftLedger() {
    if (!this.ledger) return
    const job = this.file ? this.plugin.draftPush?.getJob(this.file.path) ?? null : null
    const view = this.ledger.update(job)
    this.pushView = view
    this.updateButtons()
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
    const pushing = Boolean(this.pushView?.isRunning)
    this.copyButton.disabled = this.busy || !ready
    this.pushButton.disabled = this.busy || pushing || !ready
    this.pushButton.toggle(hasMp(this.plugin.settings))
    this.pushButton.classList.toggle('is-pushing', pushing)
    if (this.pushLabelEl) {
      this.pushLabelEl.textContent = pushing ? (this.pushView?.buttonLabel || '推送中…') : '推送草稿箱'
    }
    if (this.feishuButton) this.feishuButton.disabled = this.busy || !ready
    const editable = prefsEditable(this.state, this.file)
    for (const el of [this.styleSelect, this.themeSelect, this.colorInput]) el.disabled = !editable
    this.resetButton.toggle(editable && this.hasOverride)
    this.resetButton.disabled = this.busy || !editable
  }

  async savePrefs() {
    if (!prefsEditable(this.state, this.file)) return
    const theme = this.themeSelect.value
    const prefs = { style: this.styleSelect.value, theme, color: theme === 'custom' ? this.colorInput.value.toUpperCase() : null }
    this.colorInput.toggle(theme === 'custom')
    await snapshotAction(this.file, f => this.app.fileManager.processFrontMatter(f, fm => applyLayoutPrefs(fm, prefs)))
  }

  async resetPrefs() {
    if (!prefsEditable(this.state, this.file)) return
    await snapshotAction(this.file, f => this.app.fileManager.processFrontMatter(f, fm => clearLayoutPrefs(fm)))
  }

  async render() {
    const seq = ++this.seq
    try {
      await this.renderNow(seq)
    } catch (err) {
      if (seq !== this.seq) return
      this.state = errorState(err)
      this.hasOverride = false
      this.hintEl.setText(this.state.message)
      this.hintEl.toggle(true)
      this.frame.toggle(false)
      this.statusEl.empty()
      this.feishuButton = null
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
    if (this.state.mode !== 'ready') {
      this.hasOverride = false
      this.frame.toggle(false)
      this.statusEl.empty()
      this.feishuButton = null
      this.updateButtons()
      return
    }

    const note = await loadNote(this.plugin, file)
    const { prefs } = note
    this.hasOverride = hasLayoutOverride(note.frontmatter)
    const mainColor = themeColors(prefs).main
    this.contentEl.style.setProperty('--ws-pv-accent', mainColor)
    this.themeDot.style.backgroundColor = mainColor
    this.styleSelect.value = prefs.style
    this.themeSelect.value = prefs.theme
    this.colorInput.value = (prefs.color ?? mainColor).toLowerCase()
    this.colorInput.toggle(prefs.theme === 'custom')
    this.updateButtons()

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
    let tone = 'ok'
    if (local.length) {
      lines.push(cloudReady
        ? `${local.length} 张本机图，复制时自动上传`
        : `${local.length} 张本机图，配图床可自动上传`)
      if (!cloudReady) tone = 'warn'
    }
    if (feishu.length) {
      lines.push(cloudReady
        ? `${feishu.length} 张飞书图，复制时自动转存`
        : `${feishu.length} 张飞书临时图，配图床可转存`)
      if (!cloudReady) tone = 'warn'
    }
    if (missing.length) {
      lines.push(`${missing.length} 张图片在 vault 中缺失`)
      tone = 'warn'
    }
    if (remote.length) lines.push(`${remote.length} 张外链图，粘贴时由公众号转存`)
    for (const notice of note.notices) { lines.push(notice); tone = 'warn' }

    this.statusEl.empty()
    this.feishuButton = null
    if (!lines.length) {
      const idle = this.statusEl.createDiv({ cls: 'ws-pv-status-line' })
      idle.createSpan({ cls: 'ws-pv-dot', attr: { 'data-tone': 'ok' } })
      idle.createSpan({ text: '排版就绪，可直接复制' })
      return
    }

    const head = this.statusEl.createDiv({ cls: 'ws-pv-status-line' })
    head.createSpan({ cls: 'ws-pv-dot', attr: { 'data-tone': tone } })
    head.createSpan({ text: lines.join(' · ') })

    if (feishu.length && cloudReady) {
      this.feishuButton = this.statusEl.createEl('button', {
        text: '转存并写回笔记',
        cls: 'ws-pv-inline-btn',
        attr: { type: 'button' },
      })
      this.feishuButton.disabled = this.busy
      this.feishuButton.addEventListener('click', () => this.run(transferFeishuInNote))
    }
    if ((local.length || feishu.length) && !cloudReady) {
      const cfg = this.statusEl.createEl('button', {
        text: '去配置图床',
        cls: 'ws-pv-inline-btn',
        attr: { type: 'button' },
      })
      cfg.addEventListener('click', () => openSettings(this.plugin))
    }
  }
}
