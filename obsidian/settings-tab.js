import { Notice, PluginSettingTab } from 'obsidian'
import { STYLE_NAMES, STYLES, THEME_NAMES, THEMES, themeColors } from '../src/layout.js'
import { uploadLocalImage } from '../src/cloudinary.js'
import { placeholderPng, verifyCredentials } from '../src/wechat.js'
import { hasCloudinary, hasMp } from './settings.js'

// 15 套版式的一句话说明与微型样张特征，与 vendor/layout/layout.js 保持一致。
const STYLE_DESC = {
  min: '黑白为主、无底色、不加编号、左对齐紧凑底线',
  std: 'PART 大标题、荧光笔高亮与圆角正文卡片',
  mag: '宋体标题居中、细线分割、留白舒展',
  geek: '等宽字标签、虚线框与克制终端感',
  bold: '大色块标题、粗圆角与强视觉对比',
  neo: '巨型数字底纹、细线描边与柔和阴影金句卡',
  note: '便签编号、荧光笔高亮与和纸手账气息',
  zen: '朱印编号、宋体居中与双线古典金句',
  bento: '大圆角色块、胶囊编号与轻盈扁平层次',
  dark: '深色画布、亮色强调与沉静科技质感',
  muse: '美术馆画册风、罗马编号与十字准星留白',
  swiss: '国际主义网格、零圆角与高对比结构线',
  press: '独立刊物新闻纸底、粗细双栏刊头',
  song: '宣纸宋版书韵、卷次牌记与古典留白',
  noir: '暖黑曜石画册、象牙白标题与香槟金细线',
}

const DARK_STYLES = new Set(['dark', 'noir'])
const SERIF_STYLES = new Set(['mag', 'zen', 'muse', 'press', 'song', 'noir'])

const BRAND_SVG = `<svg viewBox="0 0 256 256" aria-hidden="true" class="ws-set-mark">
  <defs>
    <linearGradient id="ws-set-bg" x1="20" y1="16" x2="236" y2="244" gradientUnits="userSpaceOnUse">
      <stop stop-color="#272624"/><stop offset="1" stop-color="#111110"/>
    </linearGradient>
    <clipPath id="ws-set-nib">
      <path d="M128 36C153 68 185 108 189 135C191 149 179 165 165 177H91C77 165 65 149 67 135C71 108 103 68 128 36Z"/>
    </clipPath>
  </defs>
  <rect width="256" height="256" rx="58" fill="url(#ws-set-bg)"/>
  <rect x="2" y="2" width="252" height="252" rx="56" fill="none" stroke="#FFFFFF" stroke-opacity=".12" stroke-width="2"/>
  <path d="M128 36C153 68 185 108 189 135C191 149 179 165 165 177H91C77 165 65 149 67 135C71 108 103 68 128 36Z" fill="#FAF7F2"/>
  <rect x="123" y="36" width="10" height="82" fill="#171716" clip-path="url(#ws-set-nib)"/>
  <path d="M128 102C130.6 116.5 137.5 123.4 152 126C137.5 128.6 130.6 135.5 128 150C125.4 135.5 118.5 128.6 104 126C118.5 123.4 125.4 116.5 128 102Z" fill="#FF5A2C"/>
  <rect x="86" y="193" width="84" height="22" rx="11" fill="#FF5A2C"/>
</svg>`

const EYE_SHOW_SVG = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 10s2.9-5 7.8-5 7.8 5 7.8 5-2.9 5-7.8 5-7.8-5-7.8-5Z"/><circle cx="10" cy="10" r="2.3"/></svg>'
const EYE_HIDE_SVG = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l14 14"/><path d="M8.4 8.5a2.3 2.3 0 0 0 3.1 3.1"/><path d="M5.7 6C3.6 7.3 2.2 10 2.2 10s2.9 5 7.8 5c1.5 0 2.9-.4 4-.9"/><path d="M8.2 5.2c.6-.1 1.2-.2 1.8-.2 4.9 0 7.8 5 7.8 5a12.5 12.5 0 0 1-2.1 2.6"/></svg>'

function make(tag, cls, text) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}

function el(parent, tag, cls, text) {
  const node = make(tag, cls, text)
  parent.appendChild(node)
  return node
}

function specimenHeading(styleId) {
  if (styleId === 'std') return { prefix: 'PART 01', title: '让每一篇长文都有呼吸感' }
  if (styleId === 'geek') return { prefix: '// 01', title: '让每一篇长文都有呼吸感' }
  if (styleId === 'neo' || styleId === 'swiss') return { prefix: '01', title: '让每一篇长文都有呼吸感' }
  if (styleId === 'zen') return { prefix: '壹', title: '让每一篇长文都有呼吸感' }
  if (styleId === 'bento' || styleId === 'note') return { prefix: '01', title: '让每一篇长文都有呼吸感' }
  if (styleId === 'muse') return { prefix: 'I.', title: '让每一篇长文都有呼吸感' }
  if (styleId === 'song') return { prefix: '卷一', title: '让每一篇长文都有呼吸感' }
  return { prefix: '', title: '让每一篇长文都有呼吸感' }
}

export class WechatStudioSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin)
    this.plugin = plugin
  }

  display() {
    const { containerEl, plugin } = this
    const s = plugin.settings
    const save = () => {
      plugin.saveSettings()
      plugin.refreshPreviews?.()
    }
    containerEl.empty()

    const root = el(containerEl, 'div', 'ws-set')
    const activeTheme = () => (THEMES.includes(s.theme) ? s.theme : 'orange')
    const activeStyle = () => (STYLES.includes(s.style) ? s.style : 'std')

    const syncThemeVars = () => {
      const c = themeColors({ theme: activeTheme() })
      root.style.setProperty('--ws-t-main', c.main)
      root.style.setProperty('--ws-t-soft', c.soft)
      root.style.setProperty('--ws-t-tint', c.tint)
      root.style.setProperty('--ws-t-line', c.line)
      root.style.setProperty('--ws-t-mark', c.mark)
    }
    syncThemeVars()

    // ── 页眉：印记、标题与实时就绪状态 ──
    const masthead = el(root, 'header', 'ws-set-head')
    const brand = el(masthead, 'div', 'ws-set-brand')
    const markWrap = el(brand, 'div', 'ws-set-mark-wrap')
    markWrap.innerHTML = BRAND_SVG
    const brandText = el(brand, 'div', 'ws-set-brand-copy')
    const titleRow = el(brandText, 'div', 'ws-set-title-row')
    const h1 = el(titleRow, 'div', 'ws-set-h1', '公众号成稿台')
    h1.setAttribute('role', 'heading')
    h1.setAttribute('aria-level', '1')
    if (plugin.manifest?.version) el(titleRow, 'span', 'ws-set-ver', `v${plugin.manifest.version}`)
    el(brandText, 'div', 'ws-set-sub', '默认排版风格、署名印记与发布通道')

    const ledger = el(masthead, 'div', 'ws-set-ledger')
    const cloudDot = el(ledger, 'div', 'ws-set-stat')
    const mpDot = el(ledger, 'div', 'ws-set-stat')
    const updateLedger = () => {
      const cOk = hasCloudinary(s)
      const mOk = hasMp(s)
      cloudDot.dataset.ready = String(cOk)
      cloudDot.replaceChildren(make('span', 'ws-set-dot'), document.createTextNode(cOk ? '图床已就绪' : '图床未配置'))
      mpDot.dataset.ready = String(mOk)
      mpDot.replaceChildren(make('span', 'ws-set-dot'), document.createTextNode(mOk ? '公众号已就绪' : '公众号未配置'))
    }
    updateLedger()

    if (plugin.secrets.kind === 'data') {
      el(root, 'div', 'wechat-studio-warning ws-set-callout', '当前 Obsidian 版本不支持系统密钥存储，密钥保存在插件配置中并随 vault 同步，请勿公开此 vault。')
    }

    const heading2 = (parent, text) => {
      const h = el(parent, 'div', 'ws-set-h2', text)
      h.setAttribute('role', 'heading')
      h.setAttribute('aria-level', '2')
      return h
    }

    // ── 板块 1：默认版式（实时样张 + 15 套版式矩阵 + 15 套墨色盘） ──
    const layoutSec = el(root, 'section', 'ws-set-sec')
    const layoutHead = el(layoutSec, 'div', 'ws-set-sec-head')
    const layoutTitle = el(layoutHead, 'div', 'ws-set-sec-copy')
    heading2(layoutTitle, '默认版式')
    el(layoutTitle, 'div', 'ws-set-desc', '新建或未单独指定属性的笔记默认套用这套版式；在预览面板可按篇覆盖。')
    const layoutSummary = el(layoutHead, 'div', 'ws-set-meta-readout')

    // 实时样张卡片
    const specimenStage = el(layoutSec, 'div', 'ws-specimen-stage')
    const specimen = el(specimenStage, 'div', 'ws-specimen')
    const specHead = el(specimen, 'div', 'ws-spec-head')
    const specPrefix = el(specHead, 'span', 'ws-spec-prefix')
    const specTitle = el(specHead, 'span', 'ws-spec-title')
    const specBody = el(specimen, 'p', 'ws-spec-body')
    specBody.append(
      document.createTextNode('正文段落遵循公众号阅读尺幅，'),
      make('strong', 'ws-spec-strong', '重点语句'),
      document.createTextNode('随当前版式与主题墨色自然呼应。'),
    )
    const specQuote = el(specimen, 'div', 'ws-spec-quote', '好排版像干净的纸张，让读者忘了格式，只记住你的判断。')
    const specFoot = el(specimen, 'div', 'ws-spec-foot')
    const specAuthor = el(specFoot, 'span', 'ws-spec-author')
    const specSlogan = el(specFoot, 'span', 'ws-spec-slogan')

    // 版式风格选择区
    const styleBlock = el(layoutSec, 'div', 'ws-set-group')
    const styleLabelRow = el(styleBlock, 'div', 'ws-set-label-row')
    el(styleLabelRow, 'span', 'ws-set-label', '版式风格')
    const styleHint = el(styleLabelRow, 'span', 'ws-set-label-hint')
    const styleGrid = el(styleBlock, 'div', 'ws-style-grid')
    styleGrid.setAttribute('role', 'radiogroup')
    styleGrid.setAttribute('aria-label', '版式风格')

    const styleTiles = new Map()
    for (const id of STYLES) {
      const tile = el(styleGrid, 'button', 'ws-style-tile')
      tile.type = 'button'
      tile.setAttribute('role', 'radio')
      tile.dataset.style = id
      tile.title = STYLE_DESC[id] ?? STYLE_NAMES[id]
      const glyph = el(tile, 'span', 'ws-style-glyph')
      glyph.dataset.tone = DARK_STYLES.has(id) ? 'dark' : 'light'
      glyph.dataset.family = SERIF_STYLES.has(id) ? 'serif' : 'sans'
      el(glyph, 'i', 'ws-g-bar')
      el(glyph, 'i', 'ws-g-line')
      el(tile, 'span', 'ws-style-name', STYLE_NAMES[id])
      tile.addEventListener('click', () => {
        s.style = id
        save()
        syncLayoutUI()
      })
      styleTiles.set(id, tile)
    }

    // 主题配色选择区
    const themeBlock = el(layoutSec, 'div', 'ws-set-group')
    const themeLabelRow = el(themeBlock, 'div', 'ws-set-label-row')
    el(themeLabelRow, 'span', 'ws-set-label', '主题配色')
    const themeHint = el(themeLabelRow, 'span', 'ws-set-label-hint ws-set-mono')
    const themeGrid = el(themeBlock, 'div', 'ws-theme-grid')
    themeGrid.setAttribute('role', 'radiogroup')
    themeGrid.setAttribute('aria-label', '主题配色')

    const themeTiles = new Map()
    for (const id of THEMES) {
      const colors = themeColors({ theme: id })
      const swatch = el(themeGrid, 'button', 'ws-theme-tile')
      swatch.type = 'button'
      swatch.setAttribute('role', 'radio')
      swatch.dataset.theme = id
      swatch.title = `${THEME_NAMES[id]} ${colors.main}`
      const well = el(swatch, 'span', 'ws-ink-well')
      well.style.setProperty('--well-main', colors.main)
      well.style.setProperty('--well-tint', colors.tint)
      el(swatch, 'span', 'ws-theme-name', THEME_NAMES[id])
      swatch.addEventListener('click', () => {
        s.theme = id
        save()
        syncLayoutUI()
      })
      themeTiles.set(id, swatch)
    }

    const syncSpecimenFoot = () => {
      const author = s.brand.author.trim()
      const slogan = s.brand.slogan.trim()
      specAuthor.textContent = author || '你的署名'
      specAuthor.dataset.placeholder = String(!author)
      specSlogan.textContent = slogan || '在下方「署名印记」填写作者与标语'
      specSlogan.dataset.placeholder = String(!slogan)
    }

    const syncLayoutUI = () => {
      const st = activeStyle()
      const th = activeTheme()
      const c = themeColors({ theme: th })
      syncThemeVars()
      specimen.dataset.style = st
      specimen.dataset.dark = String(DARK_STYLES.has(st))
      specimen.dataset.serif = String(SERIF_STYLES.has(st))
      const h = specimenHeading(st)
      specPrefix.textContent = h.prefix
      specPrefix.hidden = !h.prefix
      specTitle.textContent = h.title
      layoutSummary.textContent = `${STYLE_NAMES[st]} · ${THEME_NAMES[th]}`
      styleHint.textContent = STYLE_DESC[st] ?? ''
      themeHint.textContent = `${THEME_NAMES[th]} · ${c.main}`
      for (const [id, tile] of styleTiles) tile.setAttribute('aria-checked', String(id === st))
      for (const [id, tile] of themeTiles) tile.setAttribute('aria-checked', String(id === th))
      syncSpecimenFoot()
    }
    syncLayoutUI()

    // ── 通用输入字段构造器（网格友好，带密钥显隐） ──
    const field = (parent, { label, value, placeholder = '', secret = false, note = '', onInput }) => {
      const wrap = el(parent, 'label', 'ws-field')
      const top = el(wrap, 'span', 'ws-field-top')
      el(top, 'span', 'ws-field-label', label)
      if (note) el(top, 'span', 'ws-field-note', note)
      const box = el(wrap, 'span', 'ws-input-box')
      const input = el(box, 'input', 'ws-input')
      input.type = secret ? 'password' : 'text'
      input.value = value
      input.placeholder = placeholder
      input.autocomplete = 'off'
      input.spellcheck = false
      input.addEventListener('input', () => onInput(input.value))
      if (secret) {
        const toggle = el(box, 'button', 'ws-eye-btn')
        toggle.type = 'button'
        toggle.title = '显示或隐藏密钥'
        toggle.setAttribute('aria-label', `显示或隐藏 ${label}`)
        toggle.innerHTML = EYE_SHOW_SVG
        toggle.addEventListener('click', e => {
          e.preventDefault()
          const show = input.type === 'password'
          input.type = show ? 'text' : 'password'
          toggle.innerHTML = show ? EYE_HIDE_SVG : EYE_SHOW_SVG
        })
      }
      return input
    }

    const secretNote = plugin.secrets.kind === 'keychain' ? '钥匙串加密' : '本地保存'

    // ── 板块 2：署名印记 ──
    const brandSec = el(root, 'section', 'ws-set-sec')
    const brandHead = el(brandSec, 'div', 'ws-set-sec-head')
    const brandCopy = el(brandHead, 'div', 'ws-set-sec-copy')
    heading2(brandCopy, '署名印记')
    el(brandCopy, 'div', 'ws-set-desc', '显示在文章开头横幅与尾注署名中，改动会实时呈现在上方样张底部。')
    const brandGrid = el(brandSec, 'div', 'ws-grid ws-grid-brand')
    field(brandGrid, {
      label: '作者',
      value: s.brand.author,
      placeholder: '例如：林月半子',
      onInput: v => { s.brand.author = v; save(); syncSpecimenFoot() },
    })
    field(brandGrid, {
      label: '标语',
      value: s.brand.slogan,
      placeholder: '例如：AI 工程实践与内容工具笔记',
      onInput: v => { s.brand.slogan = v; save(); syncSpecimenFoot() },
    })

    // ── 板块 3：Cloudinary 图床 ──
    const cloudSec = el(root, 'section', 'ws-set-sec')
    const cloudHead = el(cloudSec, 'div', 'ws-set-sec-head')
    const cloudCopy = el(cloudHead, 'div', 'ws-set-sec-copy')
    heading2(cloudCopy, 'Cloudinary 图床')
    el(cloudCopy, 'div', 'ws-set-desc', '配置后，点击「复制到公众号」会自动上传本机图片并替换为公网链接。')
    const cloudBtn = el(cloudHead, 'button', 'ws-action-btn', '测试上传')
    cloudBtn.type = 'button'
    const cloudGrid = el(cloudSec, 'div', 'ws-grid ws-grid-2')
    field(cloudGrid, {
      label: 'Cloud name',
      value: s.cloudinary.cloudName,
      placeholder: '例如：dsh-studio',
      onInput: v => { s.cloudinary.cloudName = v.trim(); save(); updateLedger() },
    })
    field(cloudGrid, {
      label: 'API Key',
      value: s.cloudinary.apiKey,
      placeholder: '15 位数字 Key',
      onInput: v => { s.cloudinary.apiKey = v.trim(); save(); updateLedger() },
    })
    const cloudSecretWrap = el(cloudSec, 'div', 'ws-grid ws-grid-1')
    field(cloudSecretWrap, {
      label: 'API Secret',
      value: s.cloudinary.apiSecret,
      placeholder: '粘贴你的 Cloudinary API Secret',
      secret: true,
      note: secretNote,
      onInput: async v => {
        const trimmed = v.trim()
        s.cloudinary.apiSecret = trimmed
        updateLedger()
        await plugin.secrets.set('cloudinary.apiSecret', trimmed)
        plugin.refreshPreviews?.()
      },
    })
    const cloudFeedback = el(cloudSec, 'div', 'ws-feedback')
    cloudFeedback.hidden = true
    cloudBtn.addEventListener('click', async () => {
      if (cloudBtn.disabled) return
      cloudBtn.disabled = true
      cloudBtn.textContent = '上传测试中…'
      cloudFeedback.hidden = true
      try {
        const url = await uploadLocalImage(placeholderPng(8, 8), s.cloudinary, plugin.fetchImpl)
        cloudFeedback.dataset.kind = 'ok'
        cloudFeedback.textContent = `连接正常，样图已上传至 ${url}`
        cloudFeedback.hidden = false
        new Notice(`上传成功：${url}`)
      } catch (err) {
        cloudFeedback.dataset.kind = 'err'
        cloudFeedback.textContent = `测试失败：${err.message}`
        cloudFeedback.hidden = false
        new Notice(`上传失败：${err.message}`)
      } finally {
        cloudBtn.disabled = false
        cloudBtn.textContent = '测试上传'
      }
    })

    // ── 板块 4：微信公众号 ──
    const mpSec = el(root, 'section', 'ws-set-sec')
    const mpHead = el(mpSec, 'div', 'ws-set-sec-head')
    const mpCopy = el(mpHead, 'div', 'ws-set-sec-copy')
    heading2(mpCopy, '微信公众号')
    el(mpCopy, 'div', 'ws-set-desc', '用于直推草稿箱；推送前请先把本机公网 IP 加入公众号后台「IP 白名单」。')
    const mpBtn = el(mpHead, 'button', 'ws-action-btn', '验证凭证')
    mpBtn.type = 'button'
    const mpGrid = el(mpSec, 'div', 'ws-grid ws-grid-mp')
    field(mpGrid, {
      label: 'AppID',
      value: s.mp.appId,
      placeholder: 'wx 开头的开发者 ID',
      onInput: v => { s.mp.appId = v.trim(); save(); updateLedger() },
    })
    field(mpGrid, {
      label: '作者名',
      value: s.mp.author,
      placeholder: '草稿默认作者（最多 8 字）',
      onInput: v => { s.mp.author = v; save() },
    })
    const mpSecretWrap = el(mpSec, 'div', 'ws-grid ws-grid-1')
    field(mpSecretWrap, {
      label: 'AppSecret',
      value: s.mp.appSecret,
      placeholder: '粘贴你的公众号开发者密钥',
      secret: true,
      note: secretNote,
      onInput: async v => {
        const trimmed = v.trim()
        s.mp.appSecret = trimmed
        updateLedger()
        await plugin.secrets.set('mp.appSecret', trimmed)
        plugin.refreshPreviews?.()
      },
    })
    const mpFeedback = el(mpSec, 'div', 'ws-feedback')
    mpFeedback.hidden = true
    mpBtn.addEventListener('click', async () => {
      if (mpBtn.disabled) return
      mpBtn.disabled = true
      mpBtn.textContent = '验证中…'
      mpFeedback.hidden = true
      try {
        const { nickname } = await verifyCredentials(s.mp.appId, s.mp.appSecret, plugin.fetchImpl)
        mpFeedback.dataset.kind = 'ok'
        mpFeedback.textContent = nickname ? `凭证可用 · 已连接公众号「${nickname}」` : '凭证可用 · 已成功换取接口令牌'
        mpFeedback.hidden = false
        new Notice(`凭证可用${nickname ? `：${nickname}` : ''}`)
      } catch (err) {
        mpFeedback.dataset.kind = 'err'
        mpFeedback.textContent = `验证失败：${err.message}`
        mpFeedback.hidden = false
        new Notice(`验证失败：${err.message}`)
      } finally {
        mpBtn.disabled = false
        mpBtn.textContent = '验证凭证'
      }
    })
  }
}
