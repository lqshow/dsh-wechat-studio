// 排版预览右栏：全部排版设置。iframe 里的页面只负责画文章，风格 / 配色走 studioLayout，其余走 act。
import React from 'react'
import { END_MARK_STYLES } from '../src/end-mark.js'
import { IMAGE_FRAME_STYLES } from '../src/image-frame.js'
import { act, copyRichText, copyText, setState, toast, useStudio } from './state.js'
import { applyCustomPlan, bannerStatus, customSwatch, nextPending, reviewSummary, sectionSubtitleStats, subtitleStatus } from './layout-panel-model.js'
import { deriveCustomTheme, normalizeHex } from '../src/custom-theme.js'
import { MoreMenu } from './style-row.jsx'

export async function runSectionSubtitles(article) {
  await act('headings/subtitles', { id: article.id })
}

function Section({ title, aside, children, className = '' }) {
  return (
    <section className={`ws-lp-section ${className}`}>
      {title ? (
        <div className="ws-lp-head">
          <h3>{title}</h3>
          {aside ? <span className="ws-lp-aside">{aside}</span> : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}

function ChoiceGrid({ label, cols, items, value, onPick, disabled, small }) {
  return (
    <div role="radiogroup" aria-label={label} className={`ws-lp-grid is-c${cols}${small ? ' is-small' : ''}`}>
      {items.map(item => (
        <button key={item.id} type="button" role="radio" aria-checked={value === item.id} className="ws-lp-chip" title={item.title}
          disabled={disabled} onClick={() => { if (value !== item.id) onPick(item.id) }}>{item.name}</button>
      ))}
    </div>
  )
}

function AvatarField({ frameRef, ready, bad, onEdit, onFallback }) {
  const [value, setValue] = React.useState('')
  const [help, setHelp] = React.useState(false)
  const touched = React.useRef(false)
  const bridge = () => frameRef.current?.contentWindow?.studioLayout
  // 新 iframe 就绪后：用户改过就把输入带过去，没改过就读页面里记着的值
  React.useEffect(() => {
    if (!ready) return
    if (touched.current) bridge()?.setAvatar(value.trim())
    else setValue(bridge()?.avatar() ?? '')
  }, [ready])
  const onChange = event => {
    const next = event.target.value
    touched.current = true
    onEdit()
    setValue(next)
    bridge()?.setAvatar(next.trim())
  }
  return (
    <Section className="is-last">
      <label htmlFor="ws-lp-avatar" className="ws-lp-label">公众号头像</label>
      <input id="ws-lp-avatar" type="text" className="ws-lp-input" placeholder="https://mmbiz.qpic.cn/…" value={value} onChange={onChange}
        aria-invalid={bad || undefined} aria-describedby={bad ? 'ws-lp-avatar-bad' : undefined} />
      {bad ? (
        <p id="ws-lp-avatar-bad" className="ws-lp-note is-bad" role="alert">
          头像地址要以 https://mmbiz.qpic.cn/ 开头（公众号图库里的图）{' '}
          <button type="button" className="ws-lp-text" onClick={onFallback}>改用默认徽章直接复制</button>
        </p>
      ) : null}
      <p className="ws-lp-note">
        不填就用作者首字做徽章。地址要从公众号素材库复制，
        <button type="button" className="ws-lp-text" aria-expanded={help} onClick={() => setHelp(open => !open)}>怎么拿</button>
      </p>
      {help ? (
        <ol className="ws-lp-steps">
          <li>登录公众号后台，在「内容管理 → 素材库」上传头像图片</li>
          <li>点开图片后右键选择「复制图片地址」</li>
          <li>粘贴到上方输入框（以 <code>https://mmbiz.qpic.cn/</code> 开头）</li>
        </ol>
      ) : null}
    </Section>
  )
}

const CUSTOM_PARTS = [['main', '主色'], ['soft', '浅底'], ['tint', '淡色'], ['line', '线色'], ['mark', '高亮']]

function CustomEditor({ text, onText, canApply, busy, onApply, onCancel }) {
  const hex = normalizeHex(text.trim())
  const theme = hex ? deriveCustomTheme(hex) : null
  const bad = text.trim() !== '' && !hex
  return (
    <div className="ws-lp-custom" id="ws-lp-custom"
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onCancel() } }}>
      <div className="ws-lp-custom-row">
        <input type="color" className="ws-lp-picker" aria-label="取色器" value={(hex ?? '#000000').toLowerCase()} disabled={busy}
          onChange={event => onText(event.target.value.toUpperCase())} />
        <input type="text" className="ws-lp-input" aria-label="十六进制颜色" placeholder="#C9643E" spellCheck={false} autoFocus maxLength={12}
          value={text} aria-invalid={bad || undefined} aria-describedby={bad ? 'ws-lp-custom-bad' : undefined} disabled={busy}
          onChange={event => onText(event.target.value)}
          onBlur={() => { if (hex) onText(hex) }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (hex) onText(hex) } }} />
      </div>
      {bad ? <p id="ws-lp-custom-bad" className="ws-lp-note is-bad" role="alert">请输入 6 位十六进制颜色，例如 #C9643E</p> : null}
      {theme ? (
        <div className="ws-lp-custom-chips" role="img" aria-label="推导出的配色">
          {CUSTOM_PARTS.map(([key, name]) => <i key={key} title={name} style={{ background: theme[key] }} />)}
        </div>
      ) : null}
      {theme?.darkened ? <p className="ws-lp-note">这个颜色在白底上太浅，已自动加深到 {theme.main}，正文才看得清。</p> : null}
      <div className="ws-lp-custom-actions">
        <button type="button" className="ws-lp-text" onClick={onCancel}>取消</button>
        <button type="button" className="ws-btn ws-lp-apply" disabled={!canApply || busy} onClick={onApply}>应用</button>
      </div>
    </div>
  )
}

const PART = { copy: null, draft: null, banner: 'banner', body: 'body' }
const WHAT = { copy: '全文', banner: '横幅', body: '正文' }

function SendSection({ info, ready, legacy, summary, open, queued, flash, drafting, onRequest, onToggle, onConfirm, onLook, confirmRef, hasBanner }) {
  const gated = Boolean(queued)
  const review = info?.review
  const groups = review ? [
    ['复制前确认', review.before],
    ['到公众号编辑器处理', review.videos],
    ['排版提示', review.notes],
  ] : []
  return (
    <section className="ws-lp-section ws-lp-send" aria-label="发出去">
      <button type="button" className={`ws-lp-copy${gated ? ' is-secondary' : ''}`} disabled={!ready} onClick={() => onRequest('copy')}>
        {flash ? '已复制' : '复制全文到公众号'}
      </button>
      <div className="ws-lp-send-row">
        <button type="button" className="ws-lp-push" disabled={!ready || drafting} onClick={() => onRequest('draft')}>
          {drafting ? '推送中…' : '推送草稿箱'}
        </button>
        <MoreMenu label="其他复制方式" title="其他复制方式" disabled={!ready} items={[
          ...(hasBanner ? [{ label: '只复制横幅', onSelect: () => onRequest('banner') }] : []),
          { label: '只复制正文', onSelect: () => onRequest('body') },
          { label: '复制 Markdown', onSelect: () => onRequest('md') },
        ]} />
      </div>
      {legacy ? null : (
        <div className="ws-lp-review">
          <button type="button" className={`ws-lp-review-row${summary.expandable ? '' : ' is-quiet'}`} aria-expanded={summary.expandable ? open : undefined}
            disabled={!ready || !summary.expandable} onClick={onToggle}>
            {summary.dot ? <i className="ws-lp-dot" aria-hidden="true" /> : null}
            <span>{summary.text}</span>
            {summary.expandable ? <span className="ws-lp-chev" aria-hidden="true">›</span> : null}
          </button>
          <div className="ws-lp-review-list" aria-live="polite">
            {open ? (
              <>
                {groups.map(([title, items]) => (items.length ? (
                  <div key={title} className="ws-lp-review-group">
                    <h4>{title}</h4>
                    <ul>
                      {items.map((item, index) => (
                        <li key={`${title}-${index}`}>
                          {title === '到公众号编辑器处理' ? (
                            <>
                              <span>插入视频：{item}</span>
                              <button type="button" className="ws-lp-text" disabled={!ready} onClick={() => onLook(index)}>在预览里看</button>
                            </>
                          ) : <span>{item}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null))}
                {review?.stats ? <p className="ws-lp-review-stats">{review.stats}</p> : null}
                {queued ? (
                  <button type="button" ref={confirmRef} className="ws-lp-confirm" disabled={!ready || (queued.kind === 'draft' && drafting)} onClick={onConfirm}>
                    {queued.kind === 'draft' ? '确认并推送草稿箱' : '确认并复制全文'}
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      )}
      {legacy ? <p className="ws-lp-note">这份排版是旧版本，重启 DSH 后可用</p> : null}
    </section>
  )
}

export function LayoutPanel({ article, frameRef, info, ready, legacy = false, onSelect, onApplyColor, onLook }) {
  const pending = useStudio(s => s.pending)
  const banner = article.banner
  const job = article.job
  const making = job?.kind === 'banner'
  const failed = Boolean(!making && !banner.ready && article.notice?.error && article.notice.text.startsWith('做开头横幅'))
  const bStatus = bannerStatus({ style: banner.style, ready: banner.ready, warnings: banner.warnings, making, failed })
  const h2Stats = sectionSubtitleStats(article)
  const generatingSubtitles = job?.kind === 'subtitles' || pending === 'headings/subtitles'
  const sStatus = subtitleStatus({ total: h2Stats.total, withSubtitle: h2Stats.withSubtitle, generating: generatingSubtitles })
  const imageFrame = article.imageFrame ?? 'tab'
  const endMark = article.endMark ?? 'horizon'
  const paletteName = info?.palettes.find(item => item.id === info.theme)?.name
  const savedColor = article.layoutPreferences?.color ?? null
  const custom = customSwatch(info, savedColor)
  const [editing, setEditing] = React.useState(false)
  const [colorText, setColorText] = React.useState('')
  const swatchRef = React.useRef(null)
  const editBtnRef = React.useRef(null)
  const restoreFocus = React.useRef(null) // 'swatch' | 'edit'：编辑器关掉后把焦点还给打开它的控件
  const openEditor = from => {
    restoreFocus.current = from
    setColorText(savedColor ?? info?.palettes.find(item => item.id === info.theme)?.color ?? '')
    setEditing(true)
  }
  const applyColor = async () => {
    const color = normalizeHex(colorText.trim())
    if (!color || !info) return
    if (applyCustomPlan(savedColor, color) === 'switch') {
      if (info.theme !== 'custom') onSelect(info.style, 'custom')
      setEditing(false)
      return
    }
    if (await onApplyColor(info.style, color)) setEditing(false)
  }
  const onCustomClick = () => {
    if (!savedColor) { editing ? setEditing(false) : openEditor('swatch'); return }
    if (!custom.selected) { onSelect(info.style, 'custom'); return }
    editing ? setEditing(false) : openEditor('swatch')
  }
  React.useEffect(() => {
    if (editing || !restoreFocus.current || !ready) return
    const target = restoreFocus.current === 'edit' ? editBtnRef.current : null
    ;(target ?? swatchRef.current)?.focus()
    restoreFocus.current = null
  }, [editing, ready])
  const bridge = () => frameRef.current?.contentWindow?.studioLayout
  const [reviewOpen, setReviewOpen] = React.useState(false)
  const [queued, setQueued] = React.useState(null) // { kind, fallback }：等自查确认的复制 / 推送
  const [avatarBad, setAvatarBad] = React.useState(null) // 头像不合法时记下是哪个动作，好让「改用默认徽章」接着做
  const [flash, setFlash] = React.useState(false)
  const flashTimer = React.useRef(0)
  const confirmRef = React.useRef(null)
  React.useEffect(() => () => clearTimeout(flashTimer.current), [])
  const summary = reviewSummary(info?.review)
  const open = reviewOpen || Boolean(queued)
  const collapse = () => { setReviewOpen(false); setQueued(nextPending(queued, { type: 'collapse' }).pending) }
  React.useEffect(() => {
    if (!open) return undefined
    const onKey = event => { if (event.key === 'Escape') collapse() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, queued])
  React.useEffect(() => { if (queued) confirmRef.current?.focus() }, [queued])
  const names = () => {
    const style = info?.styles.find(item => item.id === info.style)?.name ?? ''
    return `${style} · ${paletteName ?? ''}`
  }
  // 点击到剪贴板写入之间不能 await：content() / markdown() 都是同步的
  const perform = ({ kind, fallback }) => {
    const studio = bridge()
    if (!studio) return
    if (kind === 'md') {
      const text = studio.markdown()
      void copyText(text, `已复制 Markdown（${text.length} 字），可以贴到朱雀做检测`, { onFail: () => setState({ manualCopy: text }) })
      return
    }
    const made = studio.content(PART[kind], { fallback })
    if (made.error) {
      setAvatarBad({ kind })
      document.getElementById('ws-lp-avatar')?.focus()
      return
    }
    setAvatarBad(null)
    if (kind === 'draft') {
      void act('wechat/draft', { id: article.id, html: made.html }).then(ok => { if (ok) toast('已推送到公众号草稿箱，去后台「草稿箱」查看') })
      return
    }
    void copyRichText(made.html, `已复制${WHAT[kind]}（${names()}），去公众号编辑器正文里粘贴`, { onFail: () => setState({ manualCopy: made.html }) }).then(ok => {
      if (!ok || kind !== 'copy') return
      setFlash(true)
      clearTimeout(flashTimer.current)
      flashTimer.current = setTimeout(() => setFlash(false), 1800)
    })
  }
  const request = (kind, fallback = false) => {
    if (kind === 'md' || (kind !== 'copy' && kind !== 'draft')) { perform({ kind, fallback }); return }
    // 先校验头像，通过了才看自查拦截
    const studio = bridge()
    if (!studio) return
    if (studio.content(null, { fallback }).error) { perform({ kind, fallback }); return }
    setAvatarBad(null)
    const next = nextPending(queued, { type: 'request', kind, fallback, gate: summary.gate })
    setQueued(next.pending)
    if (next.pending) setReviewOpen(true)
    if (next.run) { setReviewOpen(false); perform(next.run) }
  }
  const confirm = () => {
    const next = nextPending(queued, { type: 'confirm' })
    setQueued(next.pending)
    setReviewOpen(false)
    if (next.run) perform(next.run)
  }

  return (
    <aside className="ws-lp" aria-label="排版设置">
      <SendSection info={info} ready={ready} legacy={legacy} summary={summary} open={open} queued={queued} flash={flash}
        drafting={pending === 'wechat/draft'} hasBanner={Boolean(info?.hasBanner)} confirmRef={confirmRef}
        onRequest={request} onConfirm={confirm} onLook={onLook}
        onToggle={() => (open ? collapse() : setReviewOpen(true))} />
      {legacy ? null : (
        <>
          {info ? (
            <>
              <Section title="正文风格">
                <ChoiceGrid label="正文风格" cols={5} value={info.style} disabled={!ready}
                  items={info.styles.map(item => ({ id: item.id, name: item.name, title: item.desc }))}
                  onPick={id => onSelect(id, info.theme)} />
              </Section>
              <Section title="配色" aside={custom.selected && custom.color ? (
                <>自定义 · {custom.color} <button type="button" ref={editBtnRef} className="ws-lp-text" aria-expanded={editing} aria-controls="ws-lp-custom"
                  disabled={!ready} onClick={() => (editing ? setEditing(false) : openEditor('edit'))}>改色</button></>
              ) : paletteName}>
                <div role="radiogroup" aria-label="配色" className="ws-lp-swatches">
                  {info.palettes.filter(item => item.id !== 'custom').map(item => (
                    <button key={item.id} type="button" role="radio" aria-checked={info.theme === item.id} aria-label={item.name} title={item.name}
                      className="ws-lp-swatch" style={{ background: item.color }} disabled={!ready}
                      onClick={() => { if (info.theme !== item.id) onSelect(info.style, item.id) }} />
                  ))}
                  <button type="button" ref={swatchRef} role="radio" aria-checked={custom.selected} aria-label="自定义" title="自定义"
                    className={`ws-lp-swatch${custom.color ? '' : ' is-empty'}`} style={custom.color ? { background: custom.color } : undefined}
                    disabled={!ready} onClick={onCustomClick}>{custom.color ? null : <span aria-hidden="true">+</span>}</button>
                </div>
                {editing ? <CustomEditor text={colorText} onText={setColorText} canApply={Boolean(normalizeHex(colorText.trim())) && ready}
                  busy={!ready} onApply={applyColor} onCancel={() => setEditing(false)} /> : null}
              </Section>
            </>
          ) : null}
          <Section title="开头横幅" aside={bStatus.text || bStatus.action ? (
            <span className={bStatus.bad ? 'is-bad' : ''} title={bStatus.title}>
              {bStatus.text}
              {bStatus.action ? <>{bStatus.text ? ' · ' : ''}<button type="button" className="ws-lp-text" disabled={Boolean(job)} onClick={() => act('banner/generate')}>{bStatus.action}</button></> : null}
            </span>
          ) : null}>
            <ChoiceGrid label="开头横幅" cols={4} small value={banner.style} disabled={Boolean(job)}
              items={banner.choices.map(choice => ({ id: choice.id, name: choice.id === 'none' ? '不要' : choice.name }))}
              onPick={id => act('banner/style', { style: id })} />
          </Section>
          <Section title="配图框">
            <ChoiceGrid label="配图框" cols={2} small value={imageFrame} disabled={pending === 'layout/image-frame'}
              items={IMAGE_FRAME_STYLES.map(item => ({ id: item.id, name: item.id === 'default' ? '跟随风格' : item.name, title: item.desc }))}
              onPick={id => void act('layout/image-frame', { id: article.id, style: id })} />
          </Section>
          <Section title="文末标识">
            <ChoiceGrid label="文末标识" cols={4} small value={endMark} disabled={pending === 'layout/end-mark'}
              items={END_MARK_STYLES.map(item => ({ id: item.id, name: item.id === 'none' ? '不加' : item.name, title: item.desc }))}
              onPick={id => void act('layout/end-mark', { id: article.id, style: id })} />
          </Section>
          <Section className="is-rows">
            {sStatus ? (
              <div className="ws-lp-row">
                <span className="ws-lp-row-text"><b>小节英文副标题</b><small>{sStatus.text}</small></span>
                {sStatus.action ? (
                  <button type="button" className="ws-lp-chip ws-lp-btn" disabled={Boolean(job) || generatingSubtitles}
                    title="按各小节正文内容，用 AI 自动生成或更新 ## 后的英文副标题（替代固定的 PART 01）"
                    onClick={() => void runSectionSubtitles(article)}>{sStatus.action}</button>
                ) : null}
              </div>
            ) : null}
            <div className="ws-lp-row">
              {typeof article.followCard === 'boolean' ? (
                <>
                  <span id="ws-lp-follow" className="ws-lp-row-text"><b>文末关注卡</b></span>
                  <button type="button" role="switch" aria-checked={article.followCard} aria-labelledby="ws-lp-follow" className="ws-lp-switch"
                    disabled={pending === 'layout/follow-card'}
                    onClick={() => act('layout/follow-card', { id: article.id, enabled: !article.followCard })}><span aria-hidden="true" /></button>
                </>
              ) : (
                <span className="ws-lp-note">文末关注卡 · 完全退出 DSH（⌘Q）并重新打开后可设置</span>
              )}
            </div>
          </Section>
          <AvatarField frameRef={frameRef} ready={ready} bad={Boolean(avatarBad)} onEdit={() => setAvatarBad(null)}
            onFallback={() => request(avatarBad.kind, true)} />
        </>
      )}
    </aside>
  )
}
