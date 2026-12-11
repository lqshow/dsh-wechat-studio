import { Notice, PluginSettingTab, Setting } from 'obsidian'
import { STYLE_NAMES, STYLES, THEME_NAMES, THEMES } from '../src/layout.js'
import { uploadLocalImage } from '../src/cloudinary.js'
import { placeholderPng, verifyCredentials } from '../src/wechat.js'

export class WechatStudioSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin)
    this.plugin = plugin
  }

  display() {
    const { containerEl, plugin } = this
    const s = plugin.settings
    const save = () => plugin.saveSettings()
    containerEl.empty()

    if (plugin.secrets.kind === 'data') {
      containerEl.createDiv({ cls: 'wechat-studio-warning', text: '密钥保存在插件设置文件里，会随 vault 同步，请勿公开此 vault。' })
    }

    new Setting(containerEl).setName('默认版式').setHeading()
    new Setting(containerEl).setName('风格').addDropdown(d => d
      .addOptions(Object.fromEntries(STYLES.map(id => [id, STYLE_NAMES[id]])))
      .setValue(s.style).onChange(v => { s.style = v; save() }))
    new Setting(containerEl).setName('配色').addDropdown(d => d
      .addOptions(Object.fromEntries(THEMES.map(id => [id, THEME_NAMES[id]])))
      .setValue(THEMES.includes(s.theme) ? s.theme : 'orange').onChange(v => { s.theme = v; save() }))

    new Setting(containerEl).setName('署名').setHeading()
    new Setting(containerEl).setName('作者').addText(t => t.setValue(s.brand.author).onChange(v => { s.brand.author = v; save() }))
    new Setting(containerEl).setName('标语').addText(t => t.setValue(s.brand.slogan).onChange(v => { s.brand.slogan = v; save() }))

    const secret = (setting, group, field, key) => setting.addText(t => {
      t.inputEl.type = 'password'
      t.setValue(s[group][field]).onChange(async v => { const trimmed = v.trim(); s[group][field] = trimmed; await plugin.secrets.set(key, trimmed) })
    })

    new Setting(containerEl).setName('Cloudinary 图床').setDesc('配置后，复制时自动把本机图片上传成公网地址。').setHeading()
    new Setting(containerEl).setName('Cloud name').addText(t => t.setValue(s.cloudinary.cloudName).onChange(v => { s.cloudinary.cloudName = v.trim(); save() }))
    new Setting(containerEl).setName('API Key').addText(t => t.setValue(s.cloudinary.apiKey).onChange(v => { s.cloudinary.apiKey = v.trim(); save() }))
    secret(new Setting(containerEl).setName('API Secret'), 'cloudinary', 'apiSecret', 'cloudinary.apiSecret')
    new Setting(containerEl).addButton(b => b.setButtonText('测试上传').onClick(async () => {
      try {
        const url = await uploadLocalImage(placeholderPng(8, 8), s.cloudinary, plugin.fetchImpl)
        new Notice(`上传成功：${url}`)
      } catch (err) {
        new Notice(`上传失败：${err.message}`)
      }
    }))

    new Setting(containerEl).setName('公众号').setDesc('推草稿需要把本机公网 IP 加入公众号后台「IP 白名单」。').setHeading()
    new Setting(containerEl).setName('AppID').addText(t => t.setValue(s.mp.appId).onChange(v => { s.mp.appId = v.trim(); save() }))
    secret(new Setting(containerEl).setName('AppSecret'), 'mp', 'appSecret', 'mp.appSecret')
    new Setting(containerEl).setName('作者名').addText(t => t.setValue(s.mp.author).onChange(v => { s.mp.author = v; save() }))
    new Setting(containerEl).addButton(b => b.setButtonText('验证凭证').onClick(async () => {
      try {
        const { nickname } = await verifyCredentials(s.mp.appId, s.mp.appSecret, plugin.fetchImpl)
        new Notice(`凭证可用${nickname ? `：${nickname}` : ''}`)
      } catch (err) {
        new Notice(`验证失败：${err.message}`)
      }
    }))
  }
}
