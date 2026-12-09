// 稿面首页内联的今日校样和跨模块待办入口。
import React from 'react'
import { cleanDisplayTitle } from '../src/article.js'
import { ProofBar } from './editorial-chrome.jsx'
import { act, getState, loadInsights, openPrepBag, setState, useStudio } from './state.js'
import { summarizeTodayProof, todayJump } from './today-model.js'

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

export function TodayStrip({ data, now }) {
  const insights = useStudio(s => s.insights)
  const pending = useStudio(s => s.pending)
  const [open, setOpen] = React.useState(null)
  const drawerId = React.useId()
  // 复盘数据只为多出两类条目；读不到就少两类，不提示加载或错误。
  React.useEffect(() => { if (!getState().insights) void loadInsights() }, [])
  const { buckets, groups, total } = React.useMemo(
    () => summarizeTodayProof({ articles: data.articles, placeholders: data.prepPlaceholders, insights, now }),
    [data.articles, data.prepPlaceholders, insights, now],
  )
  const run = async ({ action }) => {
    if (pending) return
    const patch = todayJump(action)
    if (patch) return setState(patch)
    if (action.type === 'bag') return openPrepBag(action.bagId)
    if (action.type !== 'quality') return
    const id = action.draftId
    if (id !== data.current?.id && !await act('articles/select', { id })) return
    setState({ module: 'paper', paperHome: false, view: 'paper', editing: null, sideTabSeed: { articleId: id, tab: 'quality' } })
  }
  if (!total) return null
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
  return (
    <ProofBar
      label="今日校样"
      items={buckets.map(bucket => (
        <button key={bucket.id} type="button" className={`ws-proof-count is-${bucket.tone}`}
          aria-controls={drawerId} aria-expanded={open === bucket.id} onClick={() => toggle(bucket.id)}>
          <b>{bucket.count}</b> {bucket.text}
        </button>
      ))}
      action={(
        <button type="button" className="ws-proof-all" aria-controls={drawerId} aria-expanded={open === 'all'} onClick={() => toggle('all')}>
          <span>{open === 'all' ? '收起清单' : `逐条处理 ${total} 项`}</span>
          <span className="ws-proof-all-arrow" aria-hidden="true">↓</span>
        </button>
      )}
      expanded={expanded}
    >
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
    </ProofBar>
  )
}
