// 稿面首页「今日台」：把排期、质检、备稿、复盘四处的待办收成最多 6 张卡片，点一下直达。
import React from 'react'
import { act, getState, loadInsights, openPrepBag, setState, useStudio } from './state.js'
import { buildToday, todayJump } from './today-model.js'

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
  if (!items.length) return null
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
  return (
    <section className="ws-today" aria-label="今日台">
      <div className="ws-today-head">
        <div>
          <h2>今日台</h2>
          <span>现在最该处理的事，点一下直达</span>
        </div>
        {total > items.length ? <span>另有 {total - items.length} 项</span> : null}
      </div>
      <ul className="ws-today-list">
        {items.map(item => (
          <li key={item.id}>
            <button type="button" className={`ws-today-item is-${item.kind}`} title={item.title} disabled={Boolean(pending)} onClick={() => void run(item)}>
              <span className="ws-today-label">{item.label}</span>
              <strong>{item.title}</strong>
              <span>{item.note}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
