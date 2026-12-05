import React from 'react'
import { COVER_PROVIDERS, modelsFor, providerMeta } from '../src/cover-options.js'
import { UI_SKINS } from '../src/ui-skin-shared.js'
import { DialogIcon, RadioMark } from './model-dialog.jsx'
import { SlidingTabs, useDialogClose, useSlidingIndicator } from './motion.jsx'
import {
  buildSettingsPatch,
  computeDirtyPages,
  computeReadinessSummary,
  countFixedLines,
  firstDisplayChar,
  parsePreflightTerms,
  resolveBrandPreview,
} from './settings-dialog-model.js'
import { copyText, loadSettings, saveSettings, setState, testWechat, testZhuque, toast, uploadPortrait, useStudio } from './state.js'

function SecretInput({ value, placeholder, onChange, disabled }) {
  const [revealed, setRevealed] = React.useState(false)
  const canToggle = Boolean(value)
  return (
    <div className="ws-st-secret">
      <input
        type={revealed && canToggle ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={onChange}
      />
      {canToggle ? (
        <button
          type="button"
          className="ws-st-secret-toggle"
          disabled={disabled}
          aria-label={revealed ? '隐藏内容' : '显示内容'}
          title={revealed ? '隐藏' : '显示'}
          onClick={() => setRevealed(v => !v)}
        >
          <DialogIcon name={revealed ? 'eyeOff' : 'eye'} size={14} />
        </button>
      ) : null}
    </div>
  )
}

export function SettingsDialog({ onOpenPlugin }) {
  const settings = useStudio(s => s.settings)
  const update = useStudio(s => s.update)
  const settingsPage = useStudio(s => s.settingsPage)
  const [page, setPage] = React.useState(settingsPage ?? 'brand')
  const [cloudinary, setCloudinary] = React.useState({})
  const [brand, setBrand] = React.useState({})
  const [uiSkin, setUiSkin] = React.useState(null)
  const [coverProvider, setCoverProvider] = React.useState(null)
  const [coverModels, setCoverModels] = React.useState({})
  const [coverKeys, setCoverKeys] = React.useState({})
  const [coverBaseUrls, setCoverBaseUrls] = React.useState({})
  const [portraitUrl, setPortraitUrl] = React.useState(null)
  const [persona, setPersona] = React.useState({})
  const [portraitBusy, setPortraitBusy] = React.useState(false)
  // 预览只在上传成功或输入框失焦时更新，避免手输地址时每敲一个字就请求一次图片
  const [portraitPreview, setPortraitPreview] = React.useState(null)
  const [portraitPreviewFailed, setPortraitPreviewFailed] = React.useState(false)
  const portraitInput = React.useRef(null)
  const [key, setKey] = React.useState('')
  const [endpoint, setEndpoint] = React.useState(null)
  const [fixed, setFixed] = React.useState(null)
  const [preflightWords, setPreflightWords] = React.useState(null)
  const [test, setTest] = React.useState(null)
  const [mp, setMp] = React.useState(null)
  const [mpTest, setMpTest] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [copiedContact, setCopiedContact] = React.useState(null)

  const formRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const copyTimerRef = React.useRef(null)
  const mountedRef = React.useRef(true)
  const uploadSeqRef = React.useRef(0)
  const doSaveRef = React.useRef(null)

  React.useEffect(() => {
    mountedRef.current = true
    loadSettings()
    return () => {
      mountedRef.current = false
      uploadSeqRef.current += 1
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const { closing, requestClose: close } = useDialogClose(() => setState({ dialog: null, settingsPage: null }))
  const { containerRef: navRef, hasThumb: navHasThumb, thumbProps: navThumb } = useSlidingIndicator(settings ? page : '', { selector: 'button[aria-current="page"]' })

  const copyContact = async (id, text, message) => {
    const ok = await copyText(text, message)
    if (!ok) return
    setCopiedContact(id)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedContact(prev => (prev === id ? null : prev)), 1600)
  }

  const resetDrafts = React.useCallback(() => {
    uploadSeqRef.current += 1
    setPortraitBusy(false)
    setCloudinary({})
    setBrand({})
    setUiSkin(null)
    setCoverProvider(null)
    setCoverModels({})
    setCoverKeys({})
    setCoverBaseUrls({})
    setPortraitUrl(null)
    setPersona({})
    setPortraitPreview(null)
    setPortraitPreviewFailed(false)
    setKey('')
    setEndpoint(null)
    setFixed(null)
    setPreflightWords(null)
    setTest(null)
    setMp(null)
    setMpTest(null)
  }, [])

  const draft = React.useMemo(() => ({
    brand,
    uiSkin,
    coverProvider,
    coverModels,
    coverKeys,
    coverBaseUrls,
    portraitUrl,
    persona,
    cloudinary,
    key,
    endpoint,
    fixed,
    preflightWords,
    mp,
  }), [brand, uiSkin, coverProvider, coverModels, coverKeys, coverBaseUrls, portraitUrl, persona, cloudinary, key, endpoint, fixed, preflightWords, mp])

  const dirtyPages = React.useMemo(() => computeDirtyPages(settings, draft), [settings, draft])
  const dirtySet = React.useMemo(() => new Set(dirtyPages), [dirtyPages])
  const hasChanges = dirtyPages.length > 0

  const doSave = React.useCallback(async () => {
    if (!settings || busy) return
    setBusy(true)
    const ok = await saveSettings(buildSettingsPatch(settings, draft))
    if (!mountedRef.current) return
    setBusy(false)
    if (ok) close()
  }, [busy, close, draft, settings])

  doSaveRef.current = doSave

  const submit = async event => {
    event.preventDefault()
    await doSave()
  }

  // 打开时把焦点放进弹窗，关闭后还给原来的元素（仅挂载时运行一次，避免输入期间抢焦点）
  React.useEffect(() => {
    const previous = document.activeElement
    formRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  // Escape 关闭、⌘S / Ctrl+S 保存与 Tab / Shift+Tab 焦点锁定
  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!busy) close()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopPropagation()
        void doSaveRef.current?.()
        return
      }
      if (event.key === 'Tab') {
        const box = formRef.current
        if (!box) return
        const focusables = [...box.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([hidden]), textarea:not(:disabled), select:not(:disabled), summary')]
          .filter(el => el.offsetParent !== null)
        if (!focusables.length) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!box.contains(document.activeElement) || document.activeElement === box) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [busy, close])

  const switchPage = nextPage => {
    setPage(nextPage)
    if (canvasRef.current) canvasRef.current.scrollTo({ top: 0, behavior: 'auto' })
  }

  if (!settings) {
    return (
      <div className={`ws-scrim${closing ? ' is-closing' : ''}`} onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
        <div ref={formRef} tabIndex={-1} className="ws-dialog ws-md-dialog ws-st-dialog" role="dialog" aria-modal="true" aria-label="设置">
          <header className="ws-md-head ws-st-head">
            <div className="ws-md-head-row">
              <div className="ws-md-heading">
                <h2 className="ws-md-title">设置</h2>
                <span className="ws-st-live"><span className="ws-md-dot is-muted" aria-hidden="true" /><span>正在读取配置…</span></span>
              </div>
              <button type="button" className="ws-icon-btn ws-md-close" aria-label="关闭" onClick={close}><DialogIcon name="close" /></button>
            </div>
          </header>
          <div className="ws-st-body ws-st-skeleton" aria-busy="true">
            <div className="ws-md-rail">
              <span className="ws-md-skel-bar is-short" />
              <span className="ws-md-skel-bar" />
              <span className="ws-md-skel-bar" />
              <span className="ws-md-skel-bar is-short" />
              <span className="ws-md-skel-bar" />
            </div>
            <div className="ws-st-canvas">
              <span className="ws-md-skel-head" />
              <span className="ws-md-skel-row" />
              <span className="ws-md-skel-row" />
              <span className="ws-md-skel-card" />
            </div>
          </div>
          <footer className="ws-md-foot ws-st-foot">
            <span className="ws-st-foot-meta">正在读取本地设置…</span>
            <span className="ws-st-foot-acts">
              <button type="button" className="ws-btn" onClick={close}>关闭</button>
            </span>
          </footer>
        </div>
      </div>
    )
  }

  const providerValue = coverProvider ?? settings.coverProvider
  const pMeta = providerMeta(providerValue)
  const readiness = computeReadinessSummary(settings, { coverProvider: providerValue, portraitUrl })
  const portraitConfigured = readiness.byPage.persona

  const pages = [
    { id: 'brand', group: '账号与形象', title: '公众号品牌', icon: 'doc', description: '定制文章开头横幅与文末关注卡呈现的品牌标识。' },
    { id: 'persona', group: '账号与形象', title: 'IP 人物形象', icon: 'user', description: '设定封面出镜人物的参考照、性别、穿搭与外貌特征。', statusBadge: { ok: portraitConfigured, label: portraitConfigured ? '已设参考图' : '随机人物' } },
    { id: 'cover', group: '视觉与媒体', title: '生图模型', icon: 'spark', description: pMeta.description, ready: readiness.byPage.cover, link: pMeta.link, linkLabel: pMeta.linkLabel },
    { id: 'storage', group: '视觉与媒体', title: '图片图床', icon: 'upload', description: '接入 Cloudinary，自动转存飞书插图与本地上传的参考照片。', ready: readiness.byPage.storage, link: 'https://console.cloudinary.com/settings/api-keys', linkLabel: 'Cloudinary 控制台' },
    { id: 'quality', group: '质检与发布', title: '朱雀质检', icon: 'scan', description: '管理腾讯云 EdgeOne 检测密钥，以及检测前自动排除的固定文案。', ready: readiness.byPage.quality, link: 'https://console.cloud.tencent.com/edgeone', linkLabel: 'EdgeOne 控制台' },
    { id: 'preflight', group: '质检与发布', title: '发布体检', icon: 'shield', description: '配置本地发布体检的自定义提醒词，仅做人工复核提示，不阻断发布。' },
    { id: 'mp', group: '质检与发布', title: '公众号凭证', icon: 'key', description: '配置微信公众号 AppID 与 AppSecret，用于一键推送排版至草稿箱。', ready: readiness.byPage.mp, link: 'https://developers.weixin.qq.com/platform', linkLabel: '微信开发者平台' },
    { id: 'about', group: '其他', title: '关于', icon: 'info', description: '公众号成稿台的版本信息、作者与反馈渠道。' },
  ]

  const selected = pages.find(item => item.id === page) ?? pages[0]
  const dirtyTitleSummary = dirtyPages.map(id => pages.find(p => p.id === id)?.title).filter(Boolean).join('、')

  const brandAuthorValue = brand.author ?? settings.brand?.author ?? ''
  const brandSloganValue = brand.slogan ?? settings.brand?.slogan ?? ''
  const brandPreview = resolveBrandPreview({ author: brandAuthorValue, slogan: brandSloganValue })

  const endpointValue = endpoint ?? (settings.zhuqueEndpointDefault ? '' : settings.zhuqueEndpoint)
  const fixedValue = fixed ?? settings.fixedLines.join('\n')
  const fixedRuleCount = countFixedLines(fixedValue)
  const preflightWordsValue = preflightWords ?? (settings.preflightWords ?? []).join('\n')
  const parsedPreflightTerms = parsePreflightTerms(preflightWordsValue)

  const portraitValue = portraitUrl ?? settings.portraitUrl ?? ''
  const previewUrl = portraitPreview ?? settings.portraitUrl ?? ''
  const showPortraitPreview = /^https:\/\//.test(previewUrl) && !portraitPreviewFailed
  const updatePortraitPreview = value => { setPortraitPreview(value); setPortraitPreviewFailed(false) }
  const personaValue = { ...settings.persona, ...persona }
  const cloudReady = readiness.byPage.storage

  const pickPortraitFile = async file => {
    if (!file) return
    if (file.size > 10 * 1024 * 1024) { toast('照片不能超过 10 MB。', true); return }
    if (file.type === 'image/gif') { toast('参考照片请用 PNG、JPEG 或 WebP。', true); return }
    const seq = ++uploadSeqRef.current
    setPortraitBusy(true)
    try {
      const url = await uploadPortrait(file)
      if (!mountedRef.current || uploadSeqRef.current !== seq) return
      setPortraitUrl(url)
      updatePortraitPreview(url)
    } catch (err) {
      if (!mountedRef.current || uploadSeqRef.current !== seq) return
      toast(err.message, true)
    } finally {
      if (mountedRef.current && uploadSeqRef.current === seq) setPortraitBusy(false)
    }
  }

  const runTest = async () => {
    setTest({ running: true })
    setTest(await testZhuque({ zhuqueKey: key.trim(), zhuqueEndpoint: endpointValue }))
  }
  const runMpTest = async () => {
    setMpTest({ running: true })
    const curMp = mp ?? {}
    // 没填的项用已保存的值：和后端「填了就试新的，没填就试已保存的」约定对齐
    setMpTest(await testWechat({ mpAppId: curMp.appId?.trim() || undefined, mpAppSecret: curMp.appSecret?.trim() || undefined }))
  }
  const clearKey = async () => {
    if (await saveSettings({ zhuqueKey: '' })) { setKey(''); setTest(null) }
  }

  const activeCoverModels = modelsFor(providerValue)
  const currentCoverModel = coverModels[providerValue] ?? settings[pMeta.modelField]
  const mpNameValue = mp?.name ?? settings.mp?.name ?? ''
  const mpAuthorValue = mp?.author ?? settings.mp?.author ?? ''
  const mpAppIdValue = mp?.appId ?? settings.mp?.appId ?? ''
  const showMpCard = Boolean(settings.mp?.headImg || mpTest?.nickname || mpNameValue.trim() || mpAppIdValue.trim())

  const selectedBadge = selected.statusBadge
    ?? (selected.ready !== undefined ? { ok: selected.ready, label: selected.ready ? '已配置' : '未配置' } : null)

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) close() }}
    >
      <form
        ref={formRef}
        tabIndex={-1}
        className="ws-dialog ws-md-dialog ws-st-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onSubmit={submit}
      >
        {/* 顶栏：衬线标题 + 能力就绪/修改状态 + 还原与关闭 */}
        <header className="ws-md-head ws-st-head">
          <div className="ws-md-head-row">
            <div className="ws-md-heading">
              <h2 className="ws-md-title">设置</h2>
              {hasChanges ? (
                <span className="ws-st-live is-dirty">
                  <span className="ws-md-dot is-pinned" aria-hidden="true" />
                  <span>{dirtyPages.length} 项分类有未保存修改</span>
                </span>
              ) : (
                <span className="ws-st-live">
                  <span className={`ws-md-dot ${readiness.readyCount === readiness.totalCount ? 'is-ok' : 'is-muted'}`} aria-hidden="true" />
                  <span>已就绪 <b>{readiness.readyCount}/{readiness.totalCount}</b> 项外部能力</span>
                </span>
              )}
            </div>
            <div className="ws-md-head-acts">
              {hasChanges ? (
                <button type="button" className="ws-md-reset-btn" disabled={busy} onClick={resetDrafts}>
                  <DialogIcon name="undo" size={13} />
                  <span>还原修改</span>
                </button>
              ) : null}
              <button type="button" className="ws-icon-btn ws-md-close" aria-label="关闭" disabled={busy} onClick={close}>
                <DialogIcon name="close" size={15} />
              </button>
            </div>
          </div>
        </header>

        {/* 主体：左温润档案索引栏 + 右编辑工坊画布 */}
        <div className="ws-st-body">
          <nav
            ref={navRef}
            className={`ws-md-rail ws-st-nav ws-seg-host${navHasThumb ? ' has-thumb' : ''}`}
            aria-label="设置分类"
          >
            <span {...navThumb} className={`${navThumb.className} ws-md-rail-thumb`} />
            {pages.map((item, index) => {
              const isDirty = dirtySet.has(item.id)
              return (
                <React.Fragment key={item.id}>
                  {index === 0 || pages[index - 1].group !== item.group
                    ? <span className="ws-st-nav-group">{item.group}</span> : null}
                  <button
                    type="button"
                    className={`ws-md-rail-item ws-st-nav-item${page === item.id ? ' is-on' : ''}`}
                    aria-current={page === item.id ? 'page' : undefined}
                    onClick={() => switchPage(item.id)}
                  >
                    <span className="ws-st-nav-ico" aria-hidden="true"><DialogIcon name={item.icon} size={14} /></span>
                    <span className="ws-md-rail-name">{item.title}</span>
                    {isDirty ? (
                      <span className="ws-st-nav-dot is-dirty" title="有未保存修改" aria-label="有未保存修改" />
                    ) : item.id === 'about' && update ? (
                      <span className="ws-st-nav-badge" aria-label={`发现新版本 v${update.latest}`}>新版本</span>
                    ) : item.ready === true ? (
                      <span className="ws-st-nav-dot is-ready" title="已配置" aria-hidden="true" />
                    ) : null}
                  </button>
                </React.Fragment>
              )
            })}
          </nav>

          <div ref={canvasRef} className="ws-st-canvas">
            {/* 分类抬头 */}
            <div key={page} className="ws-st-page-head ws-view-enter">
              <div className="ws-st-page-top">
                <h3>{selected.title}</h3>
                <div className="ws-st-page-meta">
                  {selectedBadge ? (
                    <span className={`ws-st-pill ${selectedBadge.ok ? 'is-ok' : 'is-muted'}`}>
                      <i className={`ws-md-dot ${selectedBadge.ok ? 'is-ok' : 'is-muted'}`} aria-hidden="true" />
                      <span>{selectedBadge.label}</span>
                    </span>
                  ) : null}
                  {selected.link ? (
                    <a className="ws-st-ext-link" href={selected.link} target="_blank" rel="noreferrer">
                      <span>{selected.linkLabel}</span>
                      <DialogIcon name="arrowUpRight" size={12} />
                    </a>
                  ) : null}
                </div>
              </div>
              <p className="ws-st-page-desc">{selected.description}</p>
            </div>

            {/* 1. 公众号品牌 */}
            <fieldset className="ws-st-pane" hidden={page !== 'brand'}>
              <fieldset className="ws-st-section ws-st-appearance" disabled={busy}>
                <legend>界面风格</legend>
                <div className="ws-st-skin-options">
                  {UI_SKINS.map(skin => (
                    <label key={skin}>
                      <input
                        type="radio"
                        name="ui-skin"
                        value={skin}
                        checked={(uiSkin ?? settings.uiSkin) === skin}
                        onChange={() => setUiSkin(skin)}
                      />
                      <span>{skin === 'editorial' ? '刊物' : '简约'}</span>
                    </label>
                  ))}
                </div>
                <p className="ws-st-note">随时可切回</p>
              </fieldset>
              <div className="ws-st-section">
                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>账号名称</span>
                    <span className="ws-st-counter">{brandAuthorValue.length} / 32</span>
                  </span>
                  <input
                    value={brandAuthorValue}
                    maxLength={32}
                    placeholder="留空保存可恢复默认名称"
                    onChange={e => setBrand({ ...brand, author: e.target.value })}
                  />
                </label>
                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>Slogan</span>
                    <span className="ws-st-counter">{brandSloganValue.length} / 80</span>
                  </span>
                  <input
                    value={brandSloganValue}
                    maxLength={80}
                    placeholder="留空保存可恢复默认 Slogan"
                    onChange={e => setBrand({ ...brand, slogan: e.target.value })}
                  />
                </label>
              </div>

              {/* 实时排版样张预览 */}
              <div className="ws-st-specimen" aria-label="实时样张预览">
                <div className="ws-st-specimen-head">
                  <span>实时样张预览</span>
                  <span>{brandPreview.isDefaultAuthor || brandPreview.isDefaultSlogan ? '含默认兜底文案' : '已实时同步输入'}</span>
                </div>
                <div className="ws-st-specimen-grid">
                  <div className="ws-st-banner-mock">
                    <span className="ws-st-mock-kicker">开头横幅</span>
                    <div className="ws-st-banner-strip">
                      <span className="ws-st-banner-rule" aria-hidden="true" />
                      <div className="ws-st-banner-copy">
                        <strong>{brandPreview.author}</strong>
                        <span>{brandPreview.slogan}</span>
                      </div>
                    </div>
                  </div>
                  <div className="ws-st-card-mock">
                    <span className="ws-st-mock-kicker">文末关注卡</span>
                    <div className="ws-st-follow-card">
                      {settings.mp?.headImg ? (
                        <img className="ws-st-follow-avatar" src={settings.mp.headImg} alt="" referrerPolicy="no-referrer" />
                      ) : (
                        <span className="ws-st-follow-seal" aria-hidden="true">{brandPreview.monogram}</span>
                      )}
                      <div className="ws-st-follow-copy">
                        <strong>{brandPreview.author}</strong>
                        <span>{brandPreview.slogan}</span>
                      </div>
                      <span className="ws-st-follow-btn" aria-hidden="true">关注</span>
                    </div>
                  </div>
                </div>
                <p className="ws-st-note">清空字段并保存即可恢复插件内置默认文案。</p>
              </div>
            </fieldset>

            {/* 2. IP 人物形象 */}
            <fieldset className="ws-st-pane" hidden={page !== 'persona'}>
              <div className="ws-st-portrait-stage">
                <div className={`ws-st-portrait-frame${showPortraitPreview ? ' has-img' : ''}`}>
                  {showPortraitPreview ? (
                    <img
                      src={previewUrl}
                      alt="IP 人物参考图预览"
                      referrerPolicy="no-referrer"
                      onError={() => setPortraitPreviewFailed(true)}
                    />
                  ) : (
                    <span className="ws-st-portrait-empty" aria-hidden="true">
                      <DialogIcon name="user" size={22} />
                      <span>{portraitPreviewFailed ? '无法预览' : '未设参考图'}</span>
                    </span>
                  )}
                </div>
                <div className="ws-st-portrait-controls">
                  <label className="ws-st-field">
                    <span className="ws-st-label"><span>参考图地址（HTTPS）</span></span>
                    <input
                      type="url"
                      spellCheck={false}
                      value={portraitValue}
                      placeholder="https://…/portrait.png，留空则随机生成人物"
                      onChange={e => setPortraitUrl(e.target.value)}
                      onBlur={e => updatePortraitPreview(e.target.value.trim())}
                    />
                  </label>
                  <div className="ws-st-portrait-acts">
                    <button
                      type="button"
                      className="ws-btn ws-st-btn"
                      disabled={!cloudReady || portraitBusy}
                      onClick={() => portraitInput.current?.click()}
                    >
                      <DialogIcon name="upload" size={13} />
                      <span>{portraitBusy ? '正在上传…' : '上传本地照片'}</span>
                    </button>
                    {portraitValue.trim() ? (
                      <button
                        type="button"
                        className="ws-st-ghost-btn"
                        disabled={portraitBusy}
                        onClick={() => { setPortraitUrl(''); updatePortraitPreview('') }}
                      >
                        清空
                      </button>
                    ) : null}
                    <input
                      ref={portraitInput}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      onChange={e => { void pickPortraitFile(e.target.files?.[0]); e.target.value = '' }}
                    />
                  </div>
                  <p className="ws-st-note">
                    {portraitPreviewFailed
                      ? <span className="ws-st-text-bad">该图片地址无法打开，请检查是否公网可访问。</span>
                      : cloudReady
                        ? '建议上传清晰正脸半身照（可看清上衣），上传后自动转存至 Cloudinary。'
                        : '本地上传需先在「图片图床」配置 Cloudinary；也可以直接粘贴公网图片地址。'}
                  </p>
                </div>
              </div>

              {portraitUrl === null && settings.portraitIsAuthorSample ? (
                <div className="ws-md-alert is-subtle" role="status">
                  <span>当前参考图仍是插件作者的示例照片。如果你不是作者本人，请换成自己的照片，或点右侧「清空」。</span>
                </div>
              ) : null}

              <div className="ws-st-section">
                <div className="ws-st-field">
                  <span className="ws-st-label"><span>人物性别</span></span>
                  <SlidingTabs activeKey={personaValue.gender} className="ws-st-seg" role="radiogroup" aria-label="人物性别">
                    {[
                      { id: 'auto', label: '自动 · 按参考图' },
                      { id: 'male', label: '男' },
                      { id: 'female', label: '女' },
                    ].map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={personaValue.gender === opt.id}
                        className={personaValue.gender === opt.id ? 'is-on' : ''}
                        onClick={() => setPersona({ ...persona, gender: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </SlidingTabs>
                </div>

                <div className="ws-st-field">
                  <span className="ws-st-label"><span>服装来源</span></span>
                  <SlidingTabs activeKey={personaValue.outfit} className="ws-st-seg" role="radiogroup" aria-label="服装来源">
                    {[
                      { id: 'photo', label: '沿用参考图衣服' },
                      { id: 'simple', label: '简约纯色上衣' },
                      { id: 'custom', label: '自定义描述' },
                    ].map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={personaValue.outfit === opt.id}
                        className={personaValue.outfit === opt.id ? 'is-on' : ''}
                        onClick={() => setPersona({ ...persona, outfit: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </SlidingTabs>
                  <p className="ws-st-note">半身照推荐「沿用参考图衣服」；若只传了大头头像，选「简约纯色上衣」更稳。</p>
                </div>

                {personaValue.outfit === 'custom' ? (
                  <label className="ws-st-field">
                    <span className="ws-st-label">
                      <span>服装描述</span>
                      <span className="ws-st-counter">{(personaValue.outfitText ?? '').length} / 300</span>
                    </span>
                    <textarea
                      rows={3}
                      maxLength={300}
                      value={personaValue.outfitText}
                      placeholder="例如：午夜绿（#004953）宽松华夫格短袖 Polo，落肩，领口敞开"
                      onChange={e => setPersona({ ...persona, outfitText: e.target.value })}
                    />
                  </label>
                ) : null}

                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>外貌补充</span>
                    <span className="ws-st-counter">{(personaValue.appearance ?? '').length} / 120</span>
                  </span>
                  <input
                    maxLength={120}
                    value={personaValue.appearance}
                    placeholder="例如：短黑发，戴细黑框眼镜（无参考图或羊毛毡风格时生效）"
                    onChange={e => setPersona({ ...persona, appearance: e.target.value })}
                  />
                </label>
              </div>
            </fieldset>

            {/* 3. 生图模型 */}
            <fieldset className="ws-st-pane" hidden={page !== 'cover'}>
              <div className="ws-st-field">
                <span className="ws-st-label"><span>生图提供方</span></span>
                <div className="ws-st-providers" role="radiogroup" aria-label="生图提供方">
                  {COVER_PROVIDERS.map(item => {
                    const meta = providerMeta(item.id)
                    const ready = Boolean(settings[meta.keySetField])
                    const active = providerValue === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`ws-st-provider${active ? ' is-on' : ''}`}
                        onClick={() => setCoverProvider(item.id)}
                      >
                        <span className="ws-st-provider-top">
                          <strong>{item.name}</strong>
                          {ready ? <span className="ws-st-provider-dot" title="已配置 API Key" aria-label="已配置" /> : null}
                        </span>
                        {meta.subtitle ? <small>{meta.subtitle}</small> : null}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="ws-st-field">
                <span className="ws-st-label">
                  <span>图片模型</span>
                  <span className="ws-st-counter">{activeCoverModels.length} 款可选</span>
                </span>
                <div className="ws-st-ledger" role="radiogroup" aria-label="图片模型">
                  {activeCoverModels.map(model => {
                    const on = currentCoverModel === model.id
                    return (
                      <button
                        key={model.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={`ws-st-ledger-row${on ? ' is-on' : ''}`}
                        onClick={() => setCoverModels(prev => ({ ...prev, [providerValue]: model.id }))}
                      >
                        <RadioMark selected={on} saving={false} />
                        <span className="ws-st-ledger-main">
                          <span className="ws-st-ledger-name">{model.name}</span>
                          <code className="ws-st-ledger-id">{model.id}</code>
                        </span>
                        {on ? (
                          <span className="ws-md-state is-on">当前选用</span>
                        ) : (
                          <span className="ws-md-state is-hover" aria-hidden="true">选用</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="ws-st-section">
                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>API Key</span>
                    {settings[pMeta.keySetField] ? <span className="ws-st-saved-tag">已保存密钥</span> : null}
                  </span>
                  <SecretInput
                    value={coverKeys[providerValue] ?? ''}
                    disabled={busy}
                    placeholder={settings[pMeta.keySetField] ? '已保存，留空保持不变' : pMeta.keyPlaceholder}
                    onChange={e => setCoverKeys(prev => ({ ...prev, [providerValue]: e.target.value }))}
                  />
                </label>

                {pMeta.baseUrlField ? (
                  <label className="ws-st-field">
                    <span className="ws-st-label">
                      <span>API 地址（选填）</span>
                      <span className="ws-st-counter">默认官方接口</span>
                    </span>
                    <input
                      type="url"
                      spellCheck={false}
                      value={coverBaseUrls[providerValue] ?? settings[pMeta.baseUrlField] ?? ''}
                      placeholder={`${pMeta.defaultBaseUrl}，留空使用官方地址`}
                      onChange={e => setCoverBaseUrls(prev => ({ ...prev, [providerValue]: e.target.value }))}
                    />
                  </label>
                ) : null}

                {pMeta.hint ? <p className="ws-st-note">{pMeta.hint}</p> : null}
              </div>
            </fieldset>

            {/* 4. 图片图床 */}
            <fieldset className="ws-st-pane" hidden={page !== 'storage'}>
              <div className="ws-st-section">
                <div className="ws-st-grid-2">
                  <label className="ws-st-field">
                    <span className="ws-st-label"><span>Cloud Name</span></span>
                    <input
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="例如 my-studio-cloud"
                      value={cloudinary.cloudName ?? settings.cloudinary?.cloudName ?? ''}
                      onChange={e => setCloudinary({ ...cloudinary, cloudName: e.target.value })}
                    />
                  </label>
                  <label className="ws-st-field">
                    <span className="ws-st-label"><span>API Key</span></span>
                    <input
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="输入 Cloudinary API Key"
                      value={cloudinary.apiKey ?? settings.cloudinary?.apiKey ?? ''}
                      onChange={e => setCloudinary({ ...cloudinary, apiKey: e.target.value })}
                    />
                  </label>
                </div>
                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>API Secret</span>
                    {settings.cloudinary?.apiSecretSet ? <span className="ws-st-saved-tag">已保存密钥</span> : null}
                  </span>
                  <SecretInput
                    value={cloudinary.apiSecret ?? ''}
                    disabled={busy}
                    placeholder={settings.cloudinary?.apiSecretSet ? '已保存，留空保持不变' : '粘贴 Cloudinary API Secret'}
                    onChange={e => setCloudinary({ ...cloudinary, apiSecret: e.target.value })}
                  />
                </label>
              </div>
              <div className="ws-st-callout">
                <strong>用途说明</strong>
                <p>从飞书导入文章或上传本地插图 / 人物参考照时，插件会自动转存到你的 Cloudinary 空间并生成公网直链，便于公众号排版预览与推送。凭证仅存在本机。</p>
              </div>
            </fieldset>

            {/* 5. 朱雀质检 */}
            <fieldset className="ws-st-pane" hidden={page !== 'quality'}>
              <div className="ws-st-section">
                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>EdgeOne Makers API Key</span>
                    {settings.zhuqueKeySet ? <span className="ws-st-saved-tag">已保存 · 末四位 {settings.zhuqueKeyTail}</span> : null}
                  </span>
                  <SecretInput
                    value={key}
                    disabled={busy}
                    placeholder={settings.zhuqueKeySet ? '留空保持当前密钥' : '粘贴 EdgeOne Makers 的 API Key'}
                    onChange={e => { setKey(e.target.value); setTest(null) }}
                  />
                </label>
                <p className="ws-st-note">在腾讯云 EdgeOne 控制台的「Makers → Models → API Key」中创建。密钥仅留在本机，检测时直连腾讯云接口。</p>

                <div className="ws-st-action-bar">
                  <button
                    type="button"
                    className="ws-btn ws-st-btn"
                    disabled={test?.running || (!key.trim() && !settings.zhuqueKeySet)}
                    onClick={runTest}
                  >
                    {test?.running ? '正在测试…' : '测试连接'}
                  </button>
                  {settings.zhuqueKeySet ? (
                    <button type="button" className="ws-st-ghost-btn is-bad" onClick={clearKey}>
                      清除已保存密钥
                    </button>
                  ) : null}
                  {test?.ok ? (
                    <span className="ws-st-receipt is-ok">
                      <DialogIcon name="check" size={13} />
                      <span>连接可用{test.tokens !== null && test.tokens !== undefined ? ` · 本次消耗 ${test.tokens} token` : ''}</span>
                    </span>
                  ) : null}
                </div>
                {test?.error ? <p className="ws-st-text-bad">{test.error}</p> : null}

                <details className="ws-st-fold">
                  <summary>高级 · 自定义接口地址</summary>
                  <div className="ws-st-fold-body">
                    <label className="ws-st-field">
                      <span className="ws-st-label"><span>接口地址</span></span>
                      <input
                        type="url"
                        value={endpointValue}
                        spellCheck={false}
                        placeholder="留空使用默认的 EdgeOne 网关"
                        onChange={e => { setEndpoint(e.target.value); setTest(null) }}
                      />
                    </label>
                  </div>
                </details>
              </div>

              <div className="ws-st-divider" />

              <div className="ws-st-section">
                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>检测时排除的固定句</span>
                    <span className="ws-st-counter">{fixedRuleCount} / 20 条</span>
                  </span>
                  <textarea
                    rows={3}
                    value={fixedValue}
                    placeholder="每行一句，例如：设为「星标」"
                    onChange={e => setFixed(e.target.value)}
                  />
                </label>
                <p className="ws-st-note">每行一句。每篇都一样的开头语、文末关注引导会和正文混在同一检测片段里拉高 AI 分数，列入后检测时会自动整行剔除。</p>
              </div>
            </fieldset>

            {/* 6. 发布体检 */}
            <fieldset className="ws-st-pane" hidden={page !== 'preflight'}>
              <div className="ws-st-section">
                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>自定义提醒词（每行一个）</span>
                    <span className="ws-st-counter">{parsedPreflightTerms.length} / 100</span>
                  </span>
                  <textarea
                    rows={6}
                    value={preflightWordsValue}
                    placeholder={'每行输入一个敏感词或内部代号，例如：\n竞品名\n客户禁用词\n内部项目代号'}
                    onChange={e => setPreflightWords(e.target.value)}
                  />
                </label>

                {parsedPreflightTerms.length > 0 ? (
                  <div className="ws-st-term-preview" aria-label="已解析词条预览">
                    {parsedPreflightTerms.slice(0, 16).map(term => (
                      <span key={term} className="ws-st-term-chip">{term}</span>
                    ))}
                    {parsedPreflightTerms.length > 16 ? (
                      <span className="ws-st-term-chip is-more">+{parsedPreflightTerms.length - 16} 项</span>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="ws-st-callout">
                <strong>体检规则说明</strong>
                <p>正文命中上述词条时会在「发布防踩坑体检」中标出（自动跳过代码块与固定句），仅提醒不阻断发布。风险词检查仅供人工复核，不代表微信官方审核结论。</p>
              </div>
            </fieldset>

            {/* 7. 公众号凭证 */}
            <fieldset className="ws-st-pane" hidden={page !== 'mp'}>
              {showMpCard ? (
                <div className="ws-st-mp-card">
                  {settings.mp?.headImg ? (
                    <img className="ws-st-mp-avatar" src={settings.mp.headImg} alt="" referrerPolicy="no-referrer" />
                  ) : (
                    <span className="ws-st-mp-seal" aria-hidden="true">
                      {firstDisplayChar(mpTest?.nickname || mpNameValue, '公')}
                    </span>
                  )}
                  <div className="ws-st-mp-info">
                    <strong>{mpTest?.nickname || mpNameValue || '未命名公众号'}</strong>
                    <span>{mpAppIdValue ? `AppID · ${mpAppIdValue}` : '尚未填写 AppID'}</span>
                  </div>
                  <span className={`ws-st-pill ${mpTest?.ok || settings.mp?.appSecretSet ? 'is-ok' : 'is-muted'}`}>
                    <i className={`ws-md-dot ${mpTest?.ok || settings.mp?.appSecretSet ? 'is-ok' : 'is-muted'}`} aria-hidden="true" />
                    <span>{mpTest?.ok ? '验证通过' : settings.mp?.appSecretSet ? '已保存凭证' : '待完善'}</span>
                  </span>
                </div>
              ) : null}

              <div className="ws-st-section">
                <div className="ws-st-grid-2">
                  <label className="ws-st-field">
                    <span className="ws-st-label"><span>公众号名称</span></span>
                    <input
                      value={mpNameValue}
                      maxLength={100}
                      placeholder="用于识别账号"
                      onChange={e => setMp({ ...mp, name: e.target.value })}
                    />
                  </label>
                  <label className="ws-st-field">
                    <span className="ws-st-label"><span>AppID</span></span>
                    <input
                      spellCheck={false}
                      autoComplete="off"
                      value={mpAppIdValue}
                      placeholder="例如 wx1234567890abcdef"
                      onChange={e => { setMp({ ...mp, appId: e.target.value }); setMpTest(null) }}
                    />
                  </label>
                </div>

                <label className="ws-st-field">
                  <span className="ws-st-label"><span>草稿作者</span></span>
                  <input
                    value={mpAuthorValue}
                    maxLength={32}
                    placeholder="留空则不在草稿中显示作者"
                    onChange={e => setMp({ ...mp, author: e.target.value })}
                  />
                  <span className="ws-st-note">仅用于微信草稿的作者字段，与品牌账号名称互不影响。微信上限 8 字，英文、数字等半角字符按 0.5 字计算，超长会在推送时截断。</span>
                </label>

                <label className="ws-st-field">
                  <span className="ws-st-label">
                    <span>AppSecret</span>
                    {settings.mp?.appSecretSet ? <span className="ws-st-saved-tag">已保存密钥</span> : null}
                  </span>
                  <SecretInput
                    value={mp?.appSecret ?? ''}
                    disabled={busy}
                    placeholder={settings.mp?.appSecretSet ? '已保存，留空保持不变' : '粘贴 32 位 AppSecret'}
                    onChange={e => { setMp({ ...mp, appSecret: e.target.value }); setMpTest(null) }}
                  />
                </label>

                <div className="ws-st-action-bar">
                  <button
                    type="button"
                    className="ws-btn ws-st-btn"
                    disabled={mpTest?.running
                      || (!mp?.appSecret?.trim() && !settings.mp?.appSecretSet)
                      || (!mp?.appId?.trim() && !settings.mp?.appId)}
                    onClick={runMpTest}
                  >
                    {mpTest?.running ? '正在验证…' : '验证凭证'}
                  </button>
                  {mpTest?.ok ? (
                    <span className="ws-st-receipt is-ok">
                      <DialogIcon name="check" size={13} />
                      <span>凭证有效{mpTest.nickname ? ` · ${mpTest.nickname}` : ''}</span>
                    </span>
                  ) : null}
                </div>
                {mpTest?.error ? <p className="ws-st-text-bad">{mpTest.error}</p> : null}
              </div>

              <div className="ws-st-callout">
                <strong>获取凭证与 IP 白名单</strong>
                <p>在微信开发者平台「我的业务 → 公众号/服务号 → 基础信息 → 开发密钥」查看 AppID / AppSecret。凭证仅存本机，若验证或推送提示 IP 不在白名单，把报错里的 IP 加入白名单即可。</p>
              </div>
            </fieldset>

            {/* 8. 关于（版本志） */}
            <div className="ws-st-pane" hidden={page !== 'about'}>
              <div className="ws-st-colophon">
                <div className="ws-st-colophon-top">
                  <div>
                    <h4 className="ws-st-colophon-title">公众号成稿台</h4>
                    <p className="ws-st-colophon-sub">DeepSeek Harness 写作、改稿、质检、排版与一稿多发工作台</p>
                  </div>
                  {settings.version ? <span className="ws-st-version-seal">v{settings.version}</span> : null}
                </div>
                {update ? (
                  <div className="ws-st-update-bar">
                    <span>发现新版本 <strong>v{update.latest}</strong> 可用</span>
                    <a
                      className="ws-st-ext-link"
                      href="https://github.com/lqshow/dsh-wechat-studio/releases/latest"
                      target="_blank"
                      rel="noreferrer"
                      onClick={event => { if (onOpenPlugin?.()) { event.preventDefault(); close() } }}
                    >
                      <span>前往更新</span>
                      <DialogIcon name="arrowUpRight" size={12} />
                    </a>
                  </div>
                ) : null}
              </div>

              <div className="ws-st-section">
                <div className="ws-st-author-row">
                  <span className="ws-st-author-seal" aria-hidden="true">林</span>
                  <div>
                    <div className="ws-st-author-name">林月半子</div>
                    <div className="ws-st-author-desc">作者 · 点击下方微信号或公众号名一键复制，加好友请备注「成稿台」</div>
                  </div>
                </div>
                <div className="ws-st-contact-pills">
                  <button
                    type="button"
                    className={`ws-st-contact-pill${copiedContact === 'wechat' ? ' is-copied' : ''}`}
                    onClick={() => copyContact('wechat', 'cloud-native-101', '已复制微信号：cloud-native-101')}
                    title="点击复制微信号"
                  >
                    <DialogIcon name={copiedContact === 'wechat' ? 'check' : 'chat'} size={14} />
                    <span>微信 cloud-native-101</span>
                  </button>
                  <button
                    type="button"
                    className={`ws-st-contact-pill${copiedContact === 'official' ? ' is-copied' : ''}`}
                    onClick={() => copyContact('official', '林月半子的AI笔记', '已复制公众号：林月半子的AI笔记')}
                    title="点击复制公众号名称"
                  >
                    <DialogIcon name={copiedContact === 'official' ? 'check' : 'doc'} size={14} />
                    <span>公众号 林月半子的AI笔记</span>
                  </button>
                  <a
                    className="ws-st-contact-pill"
                    href="https://github.com/lqshow/dsh-wechat-studio"
                    target="_blank"
                    rel="noreferrer"
                  >
                    <DialogIcon name="globe" size={14} />
                    <span>GitHub 仓库</span>
                    <DialogIcon name="arrowUpRight" size={12} />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 底部操作栏：实时未保存汇总 + 快捷键提示 + 取消/保存 */}
        <footer className="ws-md-foot ws-st-foot">
          <div className="ws-st-foot-left">
            {hasChanges ? (
              <span className="ws-st-foot-dirty">
                <i className="ws-md-dot is-pinned" aria-hidden="true" />
                <span>已修改：{dirtyTitleSummary}</span>
              </span>
            ) : (
              <span className="ws-st-foot-meta">所有分类修改将在点击保存后统一生效</span>
            )}
          </div>
          <div className="ws-st-foot-acts">
            <span className="ws-md-foot-keys ws-st-foot-keys" aria-hidden="true">
              <span><kbd>⌘S</kbd> 保存</span>
              <span><kbd>Esc</kbd> 关闭</span>
            </span>
            <button type="button" className="ws-btn ws-st-btn" disabled={busy} onClick={close}>取消</button>
            <button type="submit" className={`ws-btn is-primary ws-st-btn${hasChanges ? '' : ' is-calm'}`} disabled={busy}>
              {busy ? '正在保存…' : '保存设置'}
            </button>
          </div>
        </footer>
      </form>
    </div>
  )
}
