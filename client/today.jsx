// 稿面首页内联的今日校样和跨模块待办入口。
import React from 'react'
import { cleanDisplayTitle } from '../src/article.js'
import { ProofBar } from './editorial-chrome.jsx'
import { act, getState, loadInsights, openPrepBag, setState, useStudio } from './state.js'
import { summarizeTodayProof, todayJump } from './today-model.js'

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
  const renderItem = item => (
    <button type="button" className="ws-proof-entry" disabled={Boolean(pending)} onClick={() => void run(item)}>
      <strong>{cleanDisplayTitle(item.title)}</strong>
      <span>{item.note}</span>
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
          {open === 'all' ? '收起清单 ↑' : `逐条处理 ${total} 项 ↓`}
        </button>
      )}
      expanded={expanded}
    >
      <div className="ws-proof-drawer ws-view-enter" id={drawerId}>
        {visible.map(group => (
          <section key={group.id}>
            <h3>{group.label}</h3>
            <ul>
              {group.items.map(item => (
                <li key={item.id}>
                  {renderItem(item)}
                  {item.copyCount > 0 ? (
                    <details className="ws-proof-copies">
                      <summary>另 {item.copyCount} 份副本</summary>
                      <ul>{item.copies.map(copy => <li key={copy.id}>{renderItem(copy)}</li>)}</ul>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </ProofBar>
  )
}
