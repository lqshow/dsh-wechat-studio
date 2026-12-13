import { MarkdownView, Plugin, requestUrl } from 'obsidian'
import { copyToWechat, pushToDraft, transferFeishuInNote } from './actions.js'
import { createDraftPushTracker } from './draft-push-tracker.js'
import { PreviewView, VIEW_TYPE } from './preview-view.js'
import { createRequestFetch } from './request-adapter.js'
import { createSecretStore, hasMp, normalizeSettings, toPersisted } from './settings.js'
import { WechatStudioSettingTab } from './settings-tab.js'

export default class WechatStudioPlugin extends Plugin {
  async onload() {
    this.settings = normalizeSettings(await this.loadData())
    this.secrets = createSecretStore(this.app, this)
    this.settings.cloudinary.apiSecret = await this.secrets.get('cloudinary.apiSecret')
    this.settings.mp.appSecret = await this.secrets.get('mp.appSecret')
    this.fetchImpl = createRequestFetch(requestUrl)
    this.draftPush = createDraftPushTracker()

    this.registerView(VIEW_TYPE, leaf => new PreviewView(leaf, this))
    this.addRibbonIcon('newspaper', '打开公众号排版预览', () => this.openPreview())
    this.addCommand({ id: 'open-preview', name: '打开公众号排版预览', callback: () => this.openPreview() })
    this.addCommand({
      id: 'copy',
      name: '复制到公众号',
      checkCallback: checking => this.withMarkdownFile(checking, file => copyToWechat(this, file)),
    })
    this.addCommand({
      id: 'push-draft',
      name: '推送到公众号草稿箱',
      checkCallback: checking => hasMp(this.settings) && this.withMarkdownFile(checking, file => pushToDraft(this, file)),
    })
    this.addCommand({
      id: 'transfer-feishu',
      name: '转存当前笔记的飞书图片到图床',
      checkCallback: checking => this.withMarkdownFile(checking, file => transferFeishuInNote(this, file)),
    })
    this.addSettingTab(new WechatStudioSettingTab(this.app, this))
  }

  withMarkdownFile(checking, run) {
    const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file
    if (!file) return false
    if (!checking) run(file)
    return true
  }

  async openPreview(file = null) {
    const { workspace } = this.app
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0]
    if (!leaf) {
      leaf = workspace.getRightLeaf(false)
      if (!leaf) return null
      await leaf.setViewState({ type: VIEW_TYPE, active: true })
    }
    await workspace.revealLeaf(leaf)
    if (file && leaf?.view && typeof leaf.view.setFile === 'function' && leaf.view.file !== file) {
      leaf.view.setFile(file)
    }
    return leaf?.view ?? null
  }

  saveSettings() {
    const payload = toPersisted(this.settings)
    this._saveQueue = (this._saveQueue ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.saveData(payload))
    return this._saveQueue
  }

  refreshPreviews() {
    for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) ?? []) {
      leaf.view?.render?.()
    }
  }
}
