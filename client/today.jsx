// 稿面首页「今日台」：把排期、质检、备稿、复盘四处的待办收成最多 6 张卡片，点一下直达。
import React from 'react'
import { act, getState, loadInsights, openPrepBag, setState, useStudio } from './state.js'
import { buildToday, todayHeadline, todayJump, todayTone } from './today-model.js'

export function TodayStrip({ data }) {
  const insights = useStudio(s => s.insights)
  const pending = useStudio(s => s.pending)
  const [now, setNow] = React.useState(() => Date.now())
  // 复盘数据只为多出两类条目；读不到就少两类，不提示加载或错误。
  React.useEffect(() => { if (!getState().insights) void loadInsights() }, [])
  React.useEffect(() => {
    const update = () => setNow(Date.now())
    const visible = () => { if (document.visibilityState === 'visible') update() }
    const timer = setInterval(update, 60000)
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [])
  const { items, total } = React.useMemo(
    () => buildToday({ articles: data.articles, placeholders: data.prepPlaceholders, insights, now }),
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
  const date = new Date(now)
  const dateText = `${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(date)}`
  const { lead, rest } = todayHeadline({ items, total })
  return (
    <section className="ws-today" aria-label="今日">
      <span className="ws-today-date">{dateText}</span>
      <h1 className="ws-today-headline">{lead}{rest ? <><br /><span>{rest}</span></> : null}</h1>
      {items.length ? (
        <ul className="ws-today-list">
          {items.map(item => (
            <li key={item.id}>
              <button type="button" className="ws-today-item ws-calm-row" title={item.title} disabled={Boolean(pending)} onClick={() => void run(item)}>
                <span className="ws-today-meta"><i className={`ws-today-dot is-${todayTone(item.kind)}`} aria-hidden="true" />{item.label} · {item.note}</span>
                <strong>{item.title}</strong>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {total > items.length ? <span className="ws-today-more">另有 {total - items.length} 项</span> : null}
    </section>
  )
}
