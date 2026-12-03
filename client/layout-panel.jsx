// 排版预览右栏：全部排版设置。iframe 里的页面只负责画文章，风格 / 配色走 studioLayout，其余走 act。
import React from 'react'
import { END_MARK_STYLES } from '../src/end-mark.js'
import { IMAGE_FRAME_STYLES } from '../src/image-frame.js'
import { act, useStudio } from './state.js'
import { bannerStatus, sectionSubtitleStats, subtitleStatus } from './layout-panel-model.js'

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

function AvatarField({ frameRef, ready }) {
  const [value, setValue] = React.useState('')
  const [help, setHelp] = React.useState(false)
  const touched = React.useRef(false)
  const bridge = () => frameRef.current?.contentWindow?.studioLayout
  // 新 iframe 就绪后：用户改过就把输入带过去，没改过就读页面里记着的值
  React.useEffect(() => {
    if (!ready) return
    if (touched.current) bridge()?.setAvatar(value)
    else setValue(bridge()?.avatar() ?? '')
  }, [ready])
  const onChange = event => {
    const next = event.target.value
    touched.current = true
    setValue(next)
    bridge()?.setAvatar(next.trim())
  }
  return (
    <Section className="is-last">
      <label htmlFor="ws-lp-avatar" className="ws-lp-label">公众号头像</label>
      <input id="ws-lp-avatar" type="text" className="ws-lp-input" placeholder="https://mmbiz.qpic.cn/…" value={value} onChange={onChange} />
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

export function LayoutPanel({ article, frameRef, info, ready, legacy = false, onSelect }) {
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

  return (
    <aside className="ws-lp" aria-label="排版设置">
      {/* 发出去（复制、推送、自查）：Task 4 在这里加 <Section aria-label="发出去"> */}
      <div className="ws-lp-slot-send" data-slot="send">
        {legacy ? <p className="ws-lp-note">这份排版是旧版本，重启 DSH 后可用</p> : null}
      </div>
      {legacy ? null : (
        <>
          {info ? (
            <>
              <Section title="正文风格">
                <ChoiceGrid label="正文风格" cols={5} value={info.style} disabled={!ready}
                  items={info.styles.map(item => ({ id: item.id, name: item.name, title: item.desc }))}
                  onPick={id => onSelect(id, info.theme)} />
              </Section>
              <Section title="配色" aside={paletteName}>
                <div role="radiogroup" aria-label="配色" className="ws-lp-swatches">
                  {info.palettes.map(item => (
                    <button key={item.id} type="button" role="radio" aria-checked={info.theme === item.id} aria-label={item.name} title={item.name}
                      className="ws-lp-swatch" style={{ background: item.color }} disabled={!ready}
                      onClick={() => { if (info.theme !== item.id) onSelect(info.style, item.id) }} />
                  ))}
                </div>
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
          <AvatarField frameRef={frameRef} ready={ready} />
        </>
      )}
    </aside>
  )
}
