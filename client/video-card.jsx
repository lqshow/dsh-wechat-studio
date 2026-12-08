// 公众号视频装裱卡：稿纸内实时展示 + 一键复制富文本 + 画廊舞台式可视化配置弹窗。
import React from 'react'
import {
  formatVideoCardMarkdown,
  isVideoCardText,
  normalizeVideoCard,
  parseVideoCardBlock,
  renderVideoCardHtml,
  VIDEO_CARD_STYLES,
} from '../src/video-card.js'
import { useDialogClose } from './motion.jsx'
import { copyRichText } from './state.js'

export { isVideoCardText, parseVideoCardBlock }

function themeOf(layoutStyle, palette) {
  return {
    st: layoutStyle || 'std',
    main: palette?.main || '#C9643E',
    soft: palette?.soft || '#FCF6F2',
    tint: palette?.tint || '#F7E3D5',
    line: palette?.line || '#DAB196',
    mark: palette?.mark || '#FCE7A6',
  }
}

// 仅用于弹窗舞台「模拟成片」视觉预演，绝不写入 Markdown 或复制到公众号剪贴板
function buildSamplePreviewHtml(styleId, accent, isDark) {
  if (styleId === 'studio') {
    const bg = isDark
      ? 'radial-gradient(circle at 82% 22%,rgba(99,145,255,0.24) 0%,transparent 48%),radial-gradient(circle at 18% 82%,rgba(201,100,62,0.20) 0%,transparent 50%),linear-gradient(180deg,#181B24 0%,#10131A 100%)'
      : 'radial-gradient(circle at 82% 22%,rgba(164,206,255,0.68) 0%,transparent 48%),radial-gradient(circle at 18% 82%,rgba(255,212,186,0.75) 0%,transparent 50%),linear-gradient(180deg,#F4F6FA 0%,#E8EDF6 100%)'
    const winBg = isDark ? 'rgba(28,30,38,0.88)' : 'rgba(255,255,255,0.88)'
    const winBorder = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.96)'
    const barBg = isDark ? 'rgba(255,255,255,0.12)' : '#E8EBF1'
    const labelColor = isDark ? '#A1A1A6' : '#6E6E73'
    return `<section style="height:138px;background:${bg};display:flex;align-items:center;justify-content:center;padding:14px;">`
      + `<section style="width:76%;height:96px;border-radius:10px;background:${winBg};border:1px solid ${winBorder};box-shadow:0 12px 28px rgba(15,23,42,${isDark ? '0.32' : '0.07'});padding:10px 12px;display:flex;flex-direction:column;justify-content:space-between;">`
      + `<section style="display:flex;align-items:center;justify-content:space-between;">`
      + `<span style="font-size:10px;font-weight:600;color:${labelColor};letter-spacing:0.4px;">Workflow Benchmark</span>`
      + `<span style="font-family:ui-monospace,Menlo,monospace;font-size:10px;font-weight:600;color:${accent};">60 FPS</span>`
      + `</section>`
      + `<section style="display:flex;align-items:flex-end;gap:7px;height:42px;">`
      + `<span style="flex:1;height:40%;border-radius:3.5px;background:${barBg};"></span>`
      + `<span style="flex:1;height:64%;border-radius:3.5px;background:${barBg};"></span>`
      + `<span style="flex:1;height:50%;border-radius:3.5px;background:${barBg};"></span>`
      + `<span style="flex:1;height:94%;border-radius:3.5px;background:${accent};"></span>`
      + `<span style="flex:1;height:74%;border-radius:3.5px;background:${barBg};"></span>`
      + `<span style="flex:1;height:82%;border-radius:3.5px;background:${barBg};"></span>`
      + `</section></section></section>`
  }

  if (styleId === 'monitor' || styleId === 'reel') {
    const bg = styleId === 'reel'
      ? 'radial-gradient(circle at 68% 36%,rgba(255,112,67,0.28) 0%,transparent 54%),radial-gradient(circle at 22% 74%,rgba(86,128,196,0.26) 0%,transparent 56%),linear-gradient(155deg,#12141A 0%,#1B1A1F 52%,#0D0E12 100%)'
      : 'radial-gradient(circle at 30% 34%,rgba(92,158,214,0.34) 0%,transparent 54%),radial-gradient(circle at 76% 68%,rgba(218,162,118,0.24) 0%,transparent 56%),linear-gradient(155deg,#11161D 0%,#191C22 54%,#0F1115 100%)'
    return `<section style="height:138px;background:${bg};display:flex;align-items:center;justify-content:center;">`
      + `<section style="width:42px;height:42px;border-radius:50%;background:rgba(20,21,26,0.68);border:1px solid rgba(255,255,255,0.26);box-shadow:0 8px 24px rgba(0,0,0,0.36);display:flex;align-items:center;justify-content:center;">`
      + `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="13" viewBox="0 0 13 14" style="display:block;margin-left:2px;"><polygon points="1.5,1 12,7 1.5,13" fill="#F5F5F7"/></svg>`
      + `</section></section>`
  }
  if (styleId === 'field') {
    const bg = isDark
      ? 'radial-gradient(circle at 72% 30%,rgba(255,90,44,0.26) 0%,transparent 56%),linear-gradient(155deg,#1D1C1A 0%,#141312 100%)'
      : 'radial-gradient(circle at 72% 30%,rgba(255,180,140,0.52) 0%,transparent 56%),radial-gradient(circle at 24% 76%,rgba(196,208,224,0.55) 0%,transparent 55%),linear-gradient(155deg,#EFECE5 0%,#E2DDD2 54%,#D6CFC2 100%)'
    const ringBg = isDark ? 'rgba(24,24,26,0.78)' : 'rgba(23,23,22,0.82)'
    return `<section style="height:138px;background:${bg};display:flex;align-items:center;justify-content:center;">`
      + `<section style="width:42px;height:42px;border-radius:50%;background:${ringBg};border:1px solid rgba(255,255,255,0.22);box-shadow:0 8px 22px rgba(23,23,22,0.18);display:flex;align-items:center;justify-content:center;">`
      + `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="13" viewBox="0 0 13 14" style="display:block;margin-left:2px;"><polygon points="1.5,1 12,7 1.5,13" fill="#FAF7F2"/></svg>`
      + `</section></section>`
  }

  const bg = styleId === 'editorial'
    ? (isDark
      ? 'radial-gradient(circle at 64% 34%,rgba(218,186,148,0.28) 0%,transparent 56%),linear-gradient(160deg,#23201C 0%,#171513 100%)'
      : 'radial-gradient(circle at 64% 34%,rgba(246,226,200,0.86) 0%,transparent 56%),radial-gradient(circle at 24% 70%,rgba(214,222,232,0.65) 0%,transparent 55%),linear-gradient(160deg,#F3F0EA 0%,#E4DDD4 52%,#D7CFC5 100%)')
    : (isDark
      ? 'radial-gradient(circle at 75% 28%,rgba(232,168,128,0.34) 0%,transparent 60%),radial-gradient(circle at 22% 78%,rgba(120,152,204,0.25) 0%,transparent 58%),linear-gradient(145deg,#1A1C22 0%,#232024 52%,#17171A 100%)'
      : 'radial-gradient(circle at 75% 28%,rgba(255,224,198,0.92) 0%,rgba(232,168,128,0.38) 34%,transparent 65%),radial-gradient(circle at 22% 78%,rgba(196,214,242,0.72) 0%,transparent 58%),linear-gradient(145deg,#ECEEF4 0%,#F7F5F2 50%,#E7E2DC 100%)')

  const ringBg = isDark ? 'rgba(28,28,32,0.72)' : 'rgba(255,255,255,0.82)'
  const ringBorder = isDark ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.95)'
  const triColor = isDark ? '#F5F5F7' : '#1D1D1F'

  return `<section style="height:138px;background:${bg};display:flex;align-items:center;justify-content:center;">`
    + `<section style="width:42px;height:42px;border-radius:50%;background:${ringBg};border:1px solid ${ringBorder};box-shadow:0 8px 22px rgba(0,0,0,${isDark ? '0.28' : '0.08'});display:flex;align-items:center;justify-content:center;">`
    + `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="13" viewBox="0 0 13 14" style="display:block;margin-left:2px;"><polygon points="1.5,1 12,7 1.5,13" fill="${triColor}"/></svg>`
    + `</section></section>`
}

function StyleSwatchThumb({ styleId, accent, soft }) {
  if (styleId === 'editorial') {
    return (
      <div className="ws-video-mini is-editorial" aria-hidden="true">
        <div className="ws-video-mini-ed-head">
          <span className="ws-video-mini-bar" style={{ width: 10, height: 1.5, background: accent }} />
          <span className="ws-video-mini-bar" style={{ width: 28, height: 3, background: '#1D1D1F' }} />
        </div>
        <div className="ws-video-mini-ed-well" />
        <div className="ws-video-mini-row">
          <span className="ws-video-mini-bar" style={{ width: 20, height: 1.5, background: '#C5C5CC' }} />
          <span className="ws-video-mini-bar" style={{ width: 8, height: 1.5, background: '#8E8E93' }} />
        </div>
      </div>
    )
  }
  if (styleId === 'studio') {
    return (
      <div className="ws-video-mini is-studio" aria-hidden="true">
        <div className="ws-video-mini-air-card">
          <div className="ws-video-mini-air-well" />
          <div className="ws-video-mini-air-chin">
            <span className="ws-video-mini-inline">
              <span className="ws-video-mini-chip" style={{ background: soft }} />
              <span className="ws-video-mini-bar" style={{ width: 18, height: 2, background: '#1D1D1F' }} />
            </span>
            <span className="ws-video-mini-bar" style={{ width: 10, height: 1.5, background: '#AEAEB2' }} />
          </div>
        </div>
      </div>
    )
  }
  if (styleId === 'monitor') {
    return (
      <div className="ws-video-mini is-monitor" aria-hidden="true">
        <div className="ws-video-mini-row">
          <span className="ws-video-mini-inline">
            <span className="ws-video-mini-dot" style={{ background: '#FF453A' }} />
            <span className="ws-video-mini-bar" style={{ width: 9, height: 2, background: '#E5E7EB' }} />
          </span>
          <span className="ws-video-mini-vu">
            <span style={{ background: '#E8E4DC' }} />
            <span style={{ background: '#E8E4DC' }} />
            <span style={{ background: '#F5A623' }} />
            <span style={{ background: accent }} />
          </span>
          <span className="ws-video-mini-bar" style={{ width: 7, height: 3, background: '#32D74B' }} />
        </div>
        <div className="ws-video-mini-dark-well" />
        <div className="ws-video-mini-row">
          <span className="ws-video-mini-bar" style={{ width: 22, height: 2, background: '#D4D6DC' }} />
          <span className="ws-video-mini-bar" style={{ width: 10, height: 1.5, background: '#6E717C' }} />
        </div>
      </div>
    )
  }
  if (styleId === 'field') {
    return (
      <div className="ws-video-mini is-field" aria-hidden="true">
        <div className="ws-video-mini-field-hud">
          <span className="ws-video-mini-reel-dot" style={{ borderColor: accent }} />
          <span className="ws-video-mini-wave">
            <span style={{ height: 3, background: '#8E887E' }} />
            <span style={{ height: 6, background: '#FAF7F2' }} />
            <span style={{ height: 7, background: accent }} />
            <span style={{ height: 5, background: '#FAF7F2' }} />
            <span style={{ height: 3, background: '#8E887E' }} />
          </span>
          <span className="ws-video-mini-chip" style={{ width: 7, height: 4, background: accent }} />
        </div>
        <div className="ws-video-mini-ti-well" />
        <div className="ws-video-mini-row">
          <span className="ws-video-mini-bar" style={{ width: 22, height: 2, background: '#171716' }} />
          <span className="ws-video-mini-bar" style={{ width: 9, height: 1.5, background: '#8E887E' }} />
        </div>
      </div>
    )
  }
  if (styleId === 'reel') {
    return (
      <div className="ws-video-mini is-reel" aria-hidden="true">
        <div className="ws-video-mini-row">
          <span className="ws-video-mini-chip" style={{ width: 10, height: 4, background: accent }} />
          <span className="ws-video-mini-bar" style={{ width: 14, height: 2, background: '#8E8C86' }} />
        </div>
        <span className="ws-video-mini-scan" style={{ background: accent }} />
        <div className="ws-video-mini-dark-well" />
        <div className="ws-video-mini-row">
          <span className="ws-video-mini-bar" style={{ width: 20, height: 2, background: '#EAE6DD' }} />
          <span className="ws-video-mini-sprockets">
            <span /><span /><span />
          </span>
        </div>
      </div>
    )
  }
  return (
    <div className="ws-video-mini is-cinema" aria-hidden="true">
      <div className="ws-video-mini-row">
        <span className="ws-video-mini-inline">
          <span className="ws-video-mini-dot" style={{ background: accent }} />
          <span className="ws-video-mini-bar" style={{ width: 14, height: 2, background: '#8F8A80' }} />
        </span>
        <span className="ws-video-mini-pill" />
      </div>
      <div className="ws-video-mini-ti-well" />
      <div className="ws-video-mini-row">
        <span className="ws-video-mini-bar" style={{ width: 24, height: 2.5, background: '#2C2B28' }} />
        <span className="ws-video-mini-bar" style={{ width: 10, height: 2, background: '#9E9A90' }} />
      </div>
    </div>
  )
}

export function VideoCardBlock({ text, layoutStyle, palette, onEdit }) {
  const card = React.useMemo(() => parseVideoCardBlock(text), [text])
  const theme = React.useMemo(() => themeOf(layoutStyle, palette), [layoutStyle, palette])
  const html = React.useMemo(() => (card ? renderVideoCardHtml(card, theme) : ''), [card, theme])
  if (!card) return null
  const styleMeta = VIDEO_CARD_STYLES.find(item => item.id === card.style) ?? VIDEO_CARD_STYLES[0]
  return (
    <div className="ws-paper-video">
      <div className="ws-paper-video-bar">
        <span className="ws-tag">视频装裱 · {styleMeta.name}</span>
        <div className="ws-paper-video-actions">
          <button
            type="button"
            className="ws-link"
            onClick={event => {
              event.stopPropagation()
              void copyRichText(html, '已复制视频装裱卡，贴进公众号后删掉框内提示行，点顶部「视频」插入即可')
            }}
          >
            复制装裱卡
          </button>
          {onEdit ? (
            <button
              type="button"
              className="ws-link"
              onClick={event => {
                event.stopPropagation()
                onEdit()
              }}
            >
              编辑装裱
            </button>
          ) : null}
        </div>
      </div>
      <div
        className={`ws-paper-video-stage${layoutStyle === 'dark' ? ' is-dark' : ''}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  )
}

export function VideoCardInsert({ card, layoutStyle, palette, onInsert, onClose, onUpload, Icon }) {
  const fileInput = React.useRef(null)
  const heading = React.useId()
  const existing = React.useMemo(() => parseVideoCardBlock(card.selection), [card.selection])
  const initialTitle = existing ? existing.title : (card.selection?.trim() && !card.selection.includes('\n') ? card.selection.trim() : '实机演示片段')

  const [style, setStyle] = React.useState(existing?.style ?? 'cinema')
  const [index, setIndex] = React.useState(existing ? existing.index : 'CASE 01')
  const [title, setTitle] = React.useState(initialTitle)
  const [model, setModel] = React.useState(existing ? existing.model : '1080P · 60FPS')
  const [duration, setDuration] = React.useState(existing ? existing.duration : '00:30')
  const [spec, setSpec] = React.useState(existing ? existing.spec : 'REC.709')
  const [note, setNote] = React.useState(existing ? existing.note : '')
  const [poster, setPoster] = React.useState(existing ? existing.poster : '')
  const [file, setFile] = React.useState(null)
  const [localPreview, setLocalPreview] = React.useState('')
  const [uploading, setUploading] = React.useState(false)
  const [error, setError] = React.useState('')
  const [previewMode, setPreviewMode] = React.useState('sample')
  const [stagePaper, setStagePaper] = React.useState(layoutStyle === 'dark' ? 'dark' : 'light')
  const [dragOver, setDragOver] = React.useState(false)

  const { closing, requestClose } = useDialogClose(onClose)
  const close = () => { if (!uploading) requestClose() }

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [uploading])

  React.useEffect(() => {
    if (!file) { setLocalPreview(''); return }
    const url = URL.createObjectURL(file)
    setLocalPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const posterInvalid = Boolean(!file && poster.trim() && !/^https?:\/\/\S+$/i.test(poster.trim()))
  const hasRealPoster = Boolean(localPreview || (!posterInvalid && poster.trim()))

  const draftSpec = React.useMemo(() => normalizeVideoCard({
    style,
    index,
    title,
    model,
    duration,
    spec,
    note,
    poster: localPreview ? '' : poster,
  }), [style, index, title, model, duration, spec, note, poster, localPreview])

  const previewSpec = React.useMemo(() => ({
    ...draftSpec,
    poster: localPreview || draftSpec.poster,
  }), [draftSpec, localPreview])

  const theme = React.useMemo(() => themeOf(layoutStyle, palette), [layoutStyle, palette])
  const stageTheme = React.useMemo(
    () => themeOf(stagePaper === 'dark' ? 'dark' : (layoutStyle === 'dark' ? 'std' : layoutStyle), palette),
    [stagePaper, layoutStyle, palette],
  )
  const sampleSlotHtml = React.useMemo(
    () => (previewMode === 'sample' && !hasRealPoster
      ? buildSamplePreviewHtml(style, stageTheme.main, stagePaper === 'dark')
      : ''),
    [previewMode, hasRealPoster, style, stageTheme.main, stagePaper],
  )
  const stageHtml = React.useMemo(
    () => renderVideoCardHtml(previewSpec, stageTheme, { previewSlotHtml: sampleSlotHtml }),
    [previewSpec, stageTheme, sampleSlotHtml],
  )
  // 复制给公众号的富文本永远使用真实文章皮肤与安全空槽（绝不混入模拟成片占位）
  const exportHtml = React.useMemo(() => renderVideoCardHtml(draftSpec, theme), [draftSpec, theme])

  const chooseFile = next => {
    if (!next) return
    if (next.size > 10 * 1024 * 1024) { setError('封面预览图不能超过 10 MB。'); return }
    setFile(next)
    setError('')
  }

  const submit = async event => {
    event.preventDefault()
    if (uploading) return
    setError('')
    try {
      let nextPoster = poster.trim()
      if (file) {
        setUploading(true)
        nextPoster = await onUpload(file)
        setPoster(nextPoster)
        setFile(null)
      }
      if (nextPoster && !/^https?:\/\/\S+$/i.test(nextPoster)) {
        throw new Error('封面地址需要是有效的 HTTP 或 HTTPS 链接。')
      }
      await onInsert(formatVideoCardMarkdown({
        style,
        index,
        title,
        model,
        duration,
        spec,
        note,
        poster: nextPoster,
      }))
    } catch (err) {
      setError(err.message)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onMouseDown={e => { if (e.target === e.currentTarget) close() }}
    >
      <div
        className="ws-dialog ws-video-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
      >
        <form className="ws-video-dialog-form" onSubmit={submit}>
          <div className="ws-dialog-head ws-video-head">
            <div className="ws-video-head-row">
              <h2 id={heading} className="ws-dialog-title">{existing ? '编辑视频装裱' : '视频装裱'}</h2>
              <span className="ws-video-theme-pill">
                <span className="ws-video-theme-dot" style={{ background: theme.main }} aria-hidden="true" />
                联动当前主题色
              </span>
            </div>
            <button type="button" className="ws-icon-btn" aria-label="关闭" disabled={uploading} onClick={close}>
              <Icon name="close" />
            </button>
          </div>

          <div className="ws-video-workbench">
            {/* 左侧：画廊舞台优先 + 材质缩略选择卡 */}
            <aside className="ws-video-stage-col" aria-label="装裱实时预览舞台">
              <div className="ws-video-stage-bar">
                <span className="ws-video-stage-label">LIVE STAGE · 1:1 阅读比例</span>
                <div className="ws-video-stage-toggles">
                  {!hasRealPoster ? (
                    <div className="ws-video-seg" role="group" aria-label="预览画面模式">
                      <button
                        type="button"
                        className={previewMode === 'empty' ? 'is-on' : ''}
                        onClick={() => setPreviewMode('empty')}
                      >
                        空视频槽
                      </button>
                      <button
                        type="button"
                        className={previewMode === 'sample' ? 'is-on' : ''}
                        onClick={() => setPreviewMode('sample')}
                      >
                        模拟成片
                      </button>
                    </div>
                  ) : null}
                  <div className="ws-video-seg" role="group" aria-label="文章纸面明暗">
                    <button
                      type="button"
                      className={stagePaper === 'light' ? 'is-on' : ''}
                      onClick={() => setStagePaper('light')}
                    >
                      浅纸
                    </button>
                    <button
                      type="button"
                      className={stagePaper === 'dark' ? 'is-on' : ''}
                      onClick={() => setStagePaper('dark')}
                    >
                      暗夜
                    </button>
                  </div>
                </div>
              </div>

              <div className="ws-video-stage-center">
                <div className={`ws-video-paper-strip${stagePaper === 'dark' ? ' is-dark' : ''}`}>
                  <div className="ws-video-ghost-line is-short" aria-hidden="true" />
                  <div
                    key={`${style}-${stagePaper}`}
                    className="ws-video-live-card ws-view-enter"
                    dangerouslySetInnerHTML={{ __html: stageHtml }}
                  />
                  <div className="ws-video-ghost-line is-bottom" aria-hidden="true" />
                </div>
              </div>

              <div className="ws-video-stage-bottom">
                <div className="ws-video-swatches" role="radiogroup" aria-label="视频装裱样式">
                  {VIDEO_CARD_STYLES.map(item => {
                    const active = style === item.id
                    const animated = item.id === 'monitor' || item.id === 'field' || item.id === 'reel'
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`ws-video-swatch${active ? ' is-on' : ''}`}
                        title={`${item.name}（${item.tag}）— ${item.desc}`}
                        disabled={uploading}
                        onClick={() => setStyle(item.id)}
                      >
                        <StyleSwatchThumb styleId={item.id} accent={theme.main} soft={theme.soft} />
                        <div className="ws-video-swatch-meta">
                          <span className="ws-video-swatch-name">{item.name}</span>
                          <span className="ws-video-swatch-en">
                            {animated ? <span className="ws-video-swatch-live" style={{ background: theme.main }} aria-hidden="true" /> : null}
                            {item.en}
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
                <p className="ws-video-whisper">
                  <span className="ws-video-whisper-mark" style={{ color: theme.main }} aria-hidden="true">ⓘ</span>
                  <span>
                    <strong>{(VIDEO_CARD_STYLES.find(item => item.id === style) ?? VIDEO_CARD_STYLES[0]).tag}</strong>
                    {' · '}贴进公众号删掉框内提示行，点顶部「视频」插入原片
                  </span>
                </p>
              </div>
            </aside>

            {/* 右侧：极简参数检视栏 */}
            <div className="ws-video-inspector">
              <div className="ws-video-group">
                <div className="ws-video-group-head">
                  <span>展签文案</span>
                  <span className="ws-video-group-en">COPY</span>
                </div>
                <label className="ws-video-field">
                  <span className="ws-video-field-label">视频标题</span>
                  <input
                    className="ws-video-input-hero"
                    value={title}
                    maxLength={60}
                    disabled={uploading}
                    placeholder="实机演示片段"
                    onChange={e => setTitle(e.target.value)}
                  />
                </label>
                <label className="ws-video-field">
                  <span className="ws-video-field-label">
                    <span>底部注记</span>
                    <span className="ws-video-opt">选填 · 导语或演示说明</span>
                  </span>
                  <input
                    value={note}
                    maxLength={140}
                    disabled={uploading}
                    placeholder="例如：一镜到底实测，从打开到出结果全程 30 秒"
                    onChange={e => setNote(e.target.value)}
                  />
                </label>
              </div>

              <div className="ws-video-group">
                <div className="ws-video-group-head">
                  <span>画幅铭牌 · 选填</span>
                  <span className="ws-video-group-en">METADATA</span>
                </div>
                <div className="ws-video-grid-2">
                  <label className="ws-video-field">
                    <span className="ws-video-field-label">编号 / 角标</span>
                    <input
                      className="ws-video-input-mono"
                      value={index}
                      maxLength={24}
                      disabled={uploading}
                      placeholder="CASE 01"
                      onChange={e => setIndex(e.target.value)}
                    />
                  </label>
                  <label className="ws-video-field">
                    <span className="ws-video-field-label">时长</span>
                    <input
                      className="ws-video-input-mono"
                      value={duration}
                      maxLength={16}
                      disabled={uploading}
                      placeholder="00:30"
                      onChange={e => setDuration(e.target.value)}
                    />
                  </label>
                </div>
                <div className="ws-video-grid-2">
                  <label className="ws-video-field">
                    <span className="ws-video-field-label">机型 / 参数</span>
                    <input
                      className="ws-video-input-mono"
                      value={model}
                      maxLength={48}
                      disabled={uploading}
                      placeholder="1080P · 60FPS"
                      onChange={e => setModel(e.target.value)}
                    />
                  </label>
                  <label className="ws-video-field">
                    <span className="ws-video-field-label">色彩 / 规格</span>
                    <input
                      className="ws-video-input-mono"
                      value={spec}
                      maxLength={28}
                      disabled={uploading}
                      placeholder="REC.709"
                      onChange={e => setSpec(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="ws-video-group">
                <div className="ws-video-group-head">
                  <span>稿面预览图 · 选填</span>
                  <span className="ws-video-group-en">POSTER</span>
                </div>
                <div
                  className={`ws-video-poster-strip${dragOver ? ' is-drag-over' : ''}`}
                  onDragOver={e => { e.preventDefault(); if (!uploading) setDragOver(true) }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={e => {
                    e.preventDefault()
                    setDragOver(false)
                    if (!uploading) chooseFile(e.dataTransfer.files?.[0])
                  }}
                >
                  <div className="ws-video-poster-top">
                    <button type="button" className="ws-btn ws-video-upload-btn" disabled={uploading} onClick={() => fileInput.current?.click()}>
                      <Icon name="upload" />{file ? '更换预览画面' : '上传预览画面'}
                    </button>
                    {file || poster ? (
                      <button type="button" className="ws-link" disabled={uploading} onClick={() => { setFile(null); setPoster('') }}>
                        清空
                      </button>
                    ) : (
                      <span className="ws-video-poster-hint">留空则生成安全单行视频槽</span>
                    )}
                  </div>
                  {file ? (
                    <span className="ws-video-poster-file">{file.name}</span>
                  ) : (
                    <>
                      <input
                        className="ws-video-poster-url"
                        value={poster}
                        disabled={uploading}
                        placeholder="或直接粘贴图片 / GIF 地址（https://…）"
                        onChange={e => setPoster(e.target.value)}
                      />
                      {posterInvalid ? <p className="ws-warn ws-small" role="alert">请输入以 http:// 或 https:// 开头的图片地址。</p> : null}
                    </>
                  )}
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
                    hidden
                    onChange={event => {
                      chooseFile(event.target.files?.[0])
                      event.target.value = ''
                    }}
                  />
                </div>
              </div>

              {error ? <p className="ws-warn" role="alert">{error}</p> : null}
            </div>
          </div>

          <div className="ws-dialog-foot ws-video-foot">
            <button
              type="button"
              className="ws-btn"
              disabled={uploading || Boolean(file)}
              title={file ? '上传并插入后可复制完整富文本' : '直接复制公众号富文本装裱卡'}
              onClick={() => void copyRichText(exportHtml, '已复制视频装裱卡，贴进公众号后删掉框内提示行，点顶部「视频」插入即可')}
            >
              复制装裱卡
            </button>
            <span className="ws-grow" />
            <button type="button" className="ws-btn" disabled={uploading} onClick={close}>取消</button>
            <button type="submit" className="ws-btn is-primary" disabled={uploading}>
              {uploading ? '正在上传预览图…' : existing ? '更新装裱卡' : '插入装裱卡'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
