// 排版预览右侧「付梓送印单」：真实四道工序印记、暗房素材底片格、压图实况与失败就地指引。
import React from 'react'
import {
  formatElapsed,
  formatImageTileTooltip,
  IMAGE_STATUS_META,
  resolveDraftElapsedOrigin,
} from './draft-push-model.js'

const seenDraftStarts = new Map()

export function useDraftElapsedClock(jobId, active) {
  const [now, setNow] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!active) {
      resolveDraftElapsedOrigin(null, false, Date.now(), seenDraftStarts)
      return undefined
    }
    const tickNow = Date.now()
    resolveDraftElapsedOrigin(jobId, true, tickNow, seenDraftStarts)
    setNow(tickNow)
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [active, jobId])

  if (!active) return '00:00'
  const origin = resolveDraftElapsedOrigin(jobId, true, now, seenDraftStarts) ?? now
  return formatElapsed(now - origin)
}

function CheckGlyph({ size = 9 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path
        d="M2 5.3L4.1 7.4L8.2 2.8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function CrossGlyph({ size = 9 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path
        d="M2.6 2.6L7.4 7.4M7.4 2.6L2.6 7.4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ProofTile({ image }) {
  const [broken, setBroken] = React.useState(false)
  const num = String(image.index + 1).padStart(2, '0')
  const isActive = image.status === 'fetching'
    || image.status === 'compressing'
    || image.status === 'uploading'
    || image.status === 'retrying'
  const meta = IMAGE_STATUS_META[image.status] ?? IMAGE_STATUS_META.pending
  const tooltip = formatImageTileTooltip(image)
  const src = image.url ? image.url.replace(/&amp;/g, '&') : ''

  return (
    <span
      className={`ws-dp-tile is-${image.status}${isActive ? ' is-live' : ''}${image.compressed ? ' is-compressed' : ''}`}
      title={tooltip}
      aria-label={tooltip}
    >
      {src && !broken ? (
        <>
          <img
            className="ws-dp-tile-img"
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
          />
          <span className="ws-dp-tile-num" aria-hidden="true">{num}</span>
        </>
      ) : (
        <span className="ws-dp-tile-fallback" aria-hidden="true">{num}</span>
      )}
      {isActive ? <span className="ws-dp-tile-scan" aria-hidden="true" /> : null}
      {image.status === 'done' ? (
        <span className="ws-dp-tile-mark is-done" aria-hidden="true">
          <CheckGlyph size={8} />
        </span>
      ) : image.status === 'failed' ? (
        <span className="ws-dp-tile-mark is-failed" aria-hidden="true">!</span>
      ) : isActive && meta.badge ? (
        <span className="ws-dp-tile-mark is-live" aria-hidden="true">{meta.badge}</span>
      ) : null}
    </span>
  )
}

export function DraftPushLedger({
  view,
  elapsed,
  onRetry,
  onRetryFailed,
  onDismiss,
  onCopyIp,
  onOpenColophon,
  canOpenColophon = false,
}) {
  const [copiedIp, setCopiedIp] = React.useState(false)
  const [sheetExpanded, setSheetExpanded] = React.useState(() => Boolean(view?.isRunning || view?.imageStats?.failed > 0))
  const copiedTimer = React.useRef(0)

  React.useEffect(() => () => clearTimeout(copiedTimer.current), [])
  React.useEffect(() => {
    setCopiedIp(false)
    if (view?.isRunning || view?.imageStats?.failed > 0) setSheetExpanded(true)
  }, [view?.job?.id, view?.isRunning, view?.imageStats?.failed])

  if (!view) return null

  const {
    job,
    status,
    isRunning,
    isSucceeded,
    isFailed,
    hasImages,
    steps,
    percent,
    headline,
    detail,
    counterText,
    imageStats,
    receiptTags,
    recoveryHint,
    whitelistIp,
    srText,
  } = view

  const compactGrid = imageStats.total > 12
  const showSheet = hasImages && (isRunning || sheetExpanded)
  const failedImages = job.images.filter(item => item.status === 'failed')
  const visibleWarnings = showSheet && failedImages.length
    ? job.warnings.filter(w => !/^第 \d+ 张图没能转存/.test(w))
    : job.warnings

  const handleCopyIp = async () => {
    if (!whitelistIp || !onCopyIp) return
    const ok = await onCopyIp(whitelistIp)
    if (!ok) return
    setCopiedIp(true)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopiedIp(false), 1800)
  }

  return (
    <div
      className={`ws-dp-ledger is-${status}`}
      role={isFailed ? 'alert' : 'status'}
      aria-live="polite"
    >
      <span className="ws-sr">{srText}</span>

      <div className="ws-dp-rail" aria-hidden="true">
        <span className="ws-dp-rail-fill" style={{ width: `${percent}%` }} />
      </div>

      <div className="ws-dp-head">
        <div className="ws-dp-head-main">
          {isRunning ? (
            <span className="ws-dp-beacon" aria-hidden="true" />
          ) : isSucceeded ? (
            <span className="ws-dp-seal is-ok" aria-hidden="true">
              <CheckGlyph size={9} />
            </span>
          ) : (
            <span className="ws-dp-seal is-bad" aria-hidden="true">
              <CrossGlyph size={8} />
            </span>
          )}
          <strong className="ws-dp-title">{headline}</strong>
        </div>

        <div className="ws-dp-head-end">
          <span className="ws-dp-counter" aria-hidden="true">
            {isRunning && !hasImages ? elapsed : counterText}
          </span>
          {!isRunning && onDismiss ? (
            <button
              type="button"
              className="ws-dp-close"
              aria-label="收起送印单"
              title="收起"
              onClick={onDismiss}
            >
              <CrossGlyph size={9} />
            </button>
          ) : null}
        </div>
      </div>

      <ol
        className={`ws-dp-steps is-c${steps.length}`}
        aria-label="推送草稿箱工序"
      >
        {steps.map((step, idx) => (
          <li key={step.id} className={`ws-dp-step is-${step.state}`}>
            <span className="ws-dp-node" aria-hidden="true">
              {step.state === 'done' ? (
                <CheckGlyph size={9} />
              ) : step.state === 'failed' ? (
                <CrossGlyph size={8} />
              ) : step.state === 'active' ? (
                <i className="ws-dp-node-core" />
              ) : (
                <span className="ws-dp-node-num">{step.num}</span>
              )}
            </span>
            <span className="ws-dp-step-label">{step.shortLabel}</span>
            {idx < steps.length - 1 ? (
              <span
                className={`ws-dp-connector${step.state === 'done' ? ' is-done' : ''}`}
                aria-hidden="true"
              />
            ) : null}
          </li>
        ))}
      </ol>

      {isFailed ? (
        <div className="ws-dp-error">
          <p className="ws-dp-error-text">{detail}</p>
          <div className="ws-dp-actions">
            {whitelistIp && onCopyIp ? (
              <button type="button" className="ws-dp-action-sub" onClick={() => void handleCopyIp()}>
                {copiedIp ? '已复制 IP ✓' : `复制 IP · ${whitelistIp}`}
              </button>
            ) : null}
            {onRetry ? (
              <button type="button" className="ws-dp-action-primary" onClick={onRetry}>
                重新推送
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="ws-dp-detail">{detail}</p>
      )}

      {isSucceeded && receiptTags.length ? (
        <div className="ws-dp-tags" aria-label="本次送印摘要">
          {receiptTags.map(tag => (
            <span key={tag} className="ws-dp-tag">{tag}</span>
          ))}
          {hasImages && !showSheet ? (
            <button
              type="button"
              className="ws-dp-tag-btn"
              onClick={() => setSheetExpanded(true)}
            >
              看底片
            </button>
          ) : null}
        </div>
      ) : null}

      {showSheet ? (
        <div className="ws-dp-sheet">
          <div className="ws-dp-sheet-head">
            <span className="ws-dp-sheet-label">正文素材底片</span>
            <span className="ws-dp-sheet-meta">
              {imageStats.settled}/{imageStats.total}
              {imageStats.compressed > 0 ? ` · 压图 ${imageStats.compressed}` : ''}
              {imageStats.failed > 0 ? (
                <span className="is-warn"> · 异常 {imageStats.failed}</span>
              ) : null}
              {!isRunning ? (
                <button
                  type="button"
                  className="ws-dp-sheet-toggle"
                  onClick={() => setSheetExpanded(false)}
                >
                  收起
                </button>
              ) : null}
            </span>
          </div>
          <div
            className={`ws-dp-grid${compactGrid ? ' is-compact' : ''}`}
            aria-label="正文素材同步明细"
          >
            {job.images.map(image => (
              <ProofTile key={`${image.index}-${image.url}`} image={image} />
            ))}
          </div>
          {failedImages.length ? (
            <ul className="ws-dp-failed-list">
              {failedImages.map(item => (
                <li key={`fail-${item.index}`}>
                  <b>{String(item.index + 1).padStart(2, '0')}</b>
                  <span>{item.error || '转存失败，草稿里保留原链'}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {isSucceeded && visibleWarnings.length ? (
        <ul className="ws-dp-warnings" aria-label="推送提醒">
          {visibleWarnings.map((warning, idx) => (
            <li key={`warn-${idx}`}>{warning}</li>
          ))}
        </ul>
      ) : null}

      {isSucceeded && recoveryHint ? (
        <p className="ws-dp-tip">{recoveryHint}</p>
      ) : null}

      {isSucceeded && (canOpenColophon || (imageStats.failed > 0 && (onRetryFailed || onRetry))) ? (
        <div className="ws-dp-foot">
          {canOpenColophon && onOpenColophon ? (
            <button type="button" className="ws-dp-colophon-btn" onClick={onOpenColophon}>
              打开付梓校样单
            </button>
          ) : <span />}
          {imageStats.failed > 0 && (onRetryFailed || onRetry) ? (
            <button
              type="button"
              className="ws-dp-retry-link"
              title="跳过已成功素材，仅补传失败项并原地更新原草稿"
              onClick={onRetryFailed ?? onRetry}
            >
              补传 {imageStats.failed} 张失败素材
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
