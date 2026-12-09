// 稿面首页内联的今日校样、时段人情味文案、旧纸条翻牌与跨模块待办入口。
import React from 'react'
import { cleanDisplayTitle } from '../src/article.js'
import { dayKey } from '../src/schedule-time.js'
import { playPaperFlip } from './sound-craft.js'
import { act, getState, loadInsights, loadPrep, openPrepBag, setState, useStudio } from './state.js'
import {
  buildArchiveSlips,
  buildToday,
  buildTodayDeskVoice,
  pickDailySlipIndex,
  summarizeTodayProof,
  todayHeadline,
  todayJump,
} from './today-model.js'

const ARCHIVE_FOLD_KEY = 'wechat-studio:archive-slip-fold:v1'

function isSlipFoldedToday(todayKey) {
  try {
    return localStorage.getItem(ARCHIVE_FOLD_KEY) === todayKey
  } catch {
    return false
  }
}

function setSlipFoldedToday(todayKey, folded) {
  try {
    if (folded) localStorage.setItem(ARCHIVE_FOLD_KEY, todayKey)
    else localStorage.removeItem(ARCHIVE_FOLD_KEY)
  } catch {
    // 忽略存储受限
  }
}

const GROUP_META = {
  overdue: { tone: 'warn', caption: '已过原定发出时间，待确认去留', unit: '篇' },
  today: { tone: 'calm', caption: '排定今日发出的稿件', unit: '篇' },
  review: { tone: 'warn', caption: '含审校标红段落，需回稿面处理', unit: '篇' },
  'bag-due': { tone: 'warn', caption: '临近或已过目标日期的备稿', unit: '份' },
  ready: { tone: 'calm', caption: '已就绪，尚未排入发布日程', unit: '篇' },
  'needs-data': { tone: 'calm', caption: '发布已满 7 天，待导入单篇明细', unit: '篇' },
  experiment: { tone: 'calm', caption: '对照数据已齐，可写复盘结论', unit: '项' },
}

function renderProofMeta(item) {
  if (item.kind === 'overdue') return <span className="ws-proof-meta is-action">去确认</span>
  if (item.kind === 'today' && item.time) return <span className="ws-proof-meta is-time"><b>{item.time}</b> 发出</span>
  if (item.kind === 'review') {
    const match = /^(\d+)\s*段/.exec(item.note || '')
    if (match) return <span className="ws-proof-meta is-metric"><b>{match[1]}</b> 段标红</span>
  }
  if (item.kind === 'ready') return <span className="ws-proof-meta is-action">去排期</span>
  if (item.kind === 'needs-data') return <span className="ws-proof-meta is-action">去导明细</span>
  if (item.kind === 'experiment') return <span className="ws-proof-meta is-action">去写结论</span>
  return <span className="ws-proof-meta">{item.note}</span>
}

/** 每分钟（以及切回页面时）刷新一次的当前时间，卸载时清掉计时器。 */
export function useMinuteNow() {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const update = () => setNow(Date.now())
    const visible = () => { if (document.visibilityState === 'visible') update() }
    const timer = setInterval(update, 60000)
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [])
  return now
}

const pad2 = value => String(value).padStart(2, '0')

function ArchiveSlipCard({ slips, todayKey, now, pending, onAction }) {
  const [folded, setFolded] = React.useState(() => isSlipFoldedToday(todayKey))
  const [offset, setOffset] = React.useState(0)
  const [flipTick, setFlipTick] = React.useState(0)

  React.useEffect(() => {
    setFolded(isSlipFoldedToday(todayKey))
  }, [todayKey])

  if (!slips.length) return null

  const baseIdx = pickDailySlipIndex(slips.length, now)
  const index = (baseIdx + offset) % slips.length
  const slip = slips[index]
  const many = slips.length > 1

  const flip = () => {
    playPaperFlip()
    setOffset(n => (n + 1) % slips.length)
    setFlipTick(n => n + 1)
  }

  const toggleFold = nextFolded => {
    setFolded(nextFolded)
    setSlipFoldedToday(todayKey, nextFolded)
    if (!nextFolded) playPaperFlip()
  }

  if (folded) {
    return (
      <div className="ws-slip-desk is-folded">
        <button type="button" className="ws-slip-restore" onClick={() => toggleFold(false)}>
          <span className="ws-slip-restore-stack" aria-hidden="true" />
          翻一张旧纸条
          {many ? <em>{slips.length}</em> : null}
        </button>
      </div>
    )
  }

  return (
    <section className="ws-slip-desk" aria-label="旧纸条翻牌">
      <div className={`ws-slip-stack${many ? ' is-many' : ''}`}>
        <article
          key={`slip-${slip.id}-${flipTick}`}
          className={`ws-slip-paper is-${slip.kind}${flipTick > 0 ? ' is-dealt' : ''}`}
        >
          <header className="ws-slip-head">
            <span className="ws-slip-kind">{slip.badge}</span>
            {slip.date ? <time className="ws-slip-date">{slip.date}</time> : null}
            {many ? (
              <span className="ws-slip-folio" aria-label={`第 ${index + 1} 张，共 ${slips.length} 张`}>
                {pad2(index + 1)}<i>/</i>{pad2(slips.length)}
              </span>
            ) : null}
          </header>
          <blockquote className="ws-slip-quote">
            <p>「{slip.text}」</p>
          </blockquote>
          <footer className="ws-slip-source">{slip.sourceTitle}</footer>
        </article>
      </div>
      <div className="ws-slip-ops">
        {many ? (
          <button type="button" className="ws-slip-op is-flip" onClick={flip}>
            <span aria-hidden="true">↻</span>翻一张
          </button>
        ) : null}
        <button type="button" className="ws-slip-op is-go" disabled={Boolean(pending)} onClick={() => onAction(slip.action)}>
          {slip.actionLabel}
        </button>
        <button type="button" className="ws-slip-op is-quiet" onClick={() => toggleFold(true)}>
          今日收起
        </button>
      </div>
    </section>
  )
}

export function TodayStrip({ data, now }) {
  const insights = useStudio(s => s.insights)
  const prep = useStudio(s => s.prep)
  const pending = useStudio(s => s.pending)
  const [open, setOpen] = React.useState(null)
  const drawerId = React.useId()
  const todayKey = dayKey(new Date(now))

  // 复盘与备稿数据静默加载：读不到就少对应条目，不打扰稿面。
  React.useEffect(() => {
    if (!getState().insights) void loadInsights()
    if (!getState().prep) void loadPrep()
  }, [])

  const { buckets, groups, total } = React.useMemo(
    () => summarizeTodayProof({ articles: data.articles, placeholders: data.prepPlaceholders, insights, now }),
    [data.articles, data.prepPlaceholders, insights, now],
  )
  const headline = React.useMemo(() => {
    if (total === 0) return null
    return todayHeadline(buildToday({ articles: data.articles, placeholders: data.prepPlaceholders, insights, now }))
  }, [data.articles, data.prepPlaceholders, insights, now, total])
  const voice = React.useMemo(
    () => buildTodayDeskVoice({ articles: data.articles, prep, total, now }),
    [data.articles, prep, total, now],
  )
  const archiveSlips = React.useMemo(
    () => buildArchiveSlips({ prep, articles: data.articles, now }),
    [prep, data.articles, now],
  )

  const run = async ({ action }) => {
    if (pending) return
    const patch = todayJump(action)
    if (patch) return setState(patch)
    if (action.type === 'bag') return openPrepBag(action.bagId)
    if (action.type === 'new-from-note') {
      const seedText = String(action.text ?? '').trim()
      const topicGuess = seedText.split(/[。！？\n]/)[0].slice(0, 32).trim()
      setState({
        dialog: 'new',
        newDialogDraft: { tab: 'write', topic: topicGuess, material: seedText, markdown: '' },
      })
      return
    }
    if (action.type === 'open-article') {
      const id = action.draftId
      if (id !== data.current?.id && !await act('articles/select', { id })) return
      setState({ module: 'paper', paperHome: false, view: 'paper', editing: null })
      return
    }
    if (action.type !== 'quality') return
    const id = action.draftId
    if (id !== data.current?.id && !await act('articles/select', { id })) return
    setState({ module: 'paper', paperHome: false, view: 'paper', editing: null, sideTabSeed: { articleId: id, tab: 'quality' } })
  }

  const visible = open === 'all' ? groups : groups.filter(group => group.id === open)
  const expanded = visible.length > 0
  const toggle = id => setOpen(value => value === id ? null : id)
  const renderItem = (item, { isCopy = false } = {}) => (
    <button type="button" className={`ws-proof-entry${isCopy ? ' is-copy' : ''}`} disabled={Boolean(pending)} onClick={() => void run(item)}>
      <span className="ws-proof-title">{cleanDisplayTitle(item.title)}</span>
      <span className="ws-proof-tail">
        {renderProofMeta(item)}
        <span className="ws-proof-arrow" aria-hidden="true">→</span>
      </span>
    </button>
  )

  const lead = total > 0 ? (headline?.lead ?? '') : voice.headlineLead
  const rest = total > 0 ? (headline?.rest ?? '') : voice.headlineRest

  return (
    <section className={`ws-today-band${archiveSlips.length ? ' has-slip' : ''}`} aria-label="今日台">
      <div className="ws-today-hero">
        <div className="ws-today-voice">
          <span className="ws-today-kicker">{voice.periodLabel}</span>
          <h2 className="ws-today-headline">
            {lead}
            {rest ? <span>{rest}</span> : null}
          </h2>
          {voice.line ? <p className="ws-today-whisper">{voice.line}</p> : null}

          {total > 0 ? (
            <div className="ws-today-ledger">
              {buckets.map(bucket => (
                <button
                  key={bucket.id}
                  type="button"
                  className={`ws-ledger-item is-${bucket.tone}`}
                  aria-controls={drawerId}
                  aria-expanded={open === bucket.id}
                  onClick={() => toggle(bucket.id)}
                >
                  <b>{bucket.count}</b>
                  <span>{bucket.text}</span>
                </button>
              ))}
              <button
                type="button"
                className="ws-proof-all"
                aria-controls={drawerId}
                aria-expanded={open === 'all'}
                onClick={() => toggle('all')}
              >
                <span>{open === 'all' ? '收起清单' : `逐条处理 ${total} 项`}</span>
                <span className="ws-proof-all-arrow" aria-hidden="true">↓</span>
              </button>
            </div>
          ) : voice.whisper ? (
            <p className="ws-today-tally">{voice.whisper}</p>
          ) : null}
        </div>

        <ArchiveSlipCard
          slips={archiveSlips}
          todayKey={todayKey}
          now={now}
          pending={pending}
          onAction={action => void run({ action })}
        />
      </div>

      {expanded ? (
        <div className="ws-proof-drawer ws-view-enter" id={drawerId}>
          {visible.map(group => {
            const meta = GROUP_META[group.id] || { tone: 'calm', caption: '', unit: '项' }
            const count = group.items.reduce((sum, item) => sum + 1 + (item.copyCount || 0), 0)
            return (
              <section key={group.id} className={`ws-proof-group is-${meta.tone}`}>
                <header className="ws-proof-group-head">
                  <div className="ws-proof-group-top">
                    <h3>{group.label}</h3>
                    <span className="ws-proof-group-count">
                      <b>{count}</b>
                      <span>{meta.unit}</span>
                    </span>
                  </div>
                  {meta.caption ? <p className="ws-proof-group-caption">{meta.caption}</p> : null}
                </header>
                <ul className="ws-proof-list">
                  {group.items.map(item => (
                    <li key={item.id}>
                      {renderItem(item)}
                      {item.copyCount > 0 ? (
                        <details className="ws-proof-copies">
                          <summary>另 {item.copyCount} 份副本</summary>
                          <ul>{item.copies.map(copy => <li key={copy.id}>{renderItem(copy, { isCopy: true })}</li>)}</ul>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      ) : null}

    </section>
  )
}
