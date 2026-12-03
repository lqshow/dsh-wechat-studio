// 稿面侧栏「本篇带着什么」卡片：把复盘里关联本篇的尝试、以前的结论和同题材最好的开头摆在改稿旁边。
import React from 'react'
import { buildDraftContext, CONTEXT_SEED_PREFIX } from './insights-context-model.js'
import { EXPERIMENT_RESULTS } from './insights.jsx'
import { getState, loadInsights, setState, useStudio } from './state.js'
import { todayJump } from './today-model.js'

export function InsightsContextCard({ article }) {
  const insights = useStudio(s => s.insights)
  // 复盘数据读不到就不出卡片，不提示加载或错误。
  React.useEffect(() => { if (!getState().insights) void loadInsights() }, [])
  const context = React.useMemo(
    () => (article.publishedAt ? null : buildDraftContext({ draftId: article.id, insights })),
    [article.publishedAt, article.id, insights],
  )
  if (!context) return null
  const { attempts, lessons, opening } = context
  const seed = action => setState({ chatOpen: true, chatDraftSeed: { text: CONTEXT_SEED_PREFIX + action, at: Date.now() } })
  const jump = item => setState(todayJump({ type: 'insights-detail', key: item.sourceKey, experimentId: item.id }))
  const from = item => item.sourceTitle ? <span className="ws-muted ws-small">来自《{item.sourceTitle}》</span> : null
  return <section className="ws-ctx-card" aria-label="本篇带着什么">
    <div className="ws-ctx-head">
      <h2 className="ws-pane-title">本篇带着什么</h2>
      <span className="ws-muted ws-small">来自复盘的写作尝试和结论</span>
    </div>
    {attempts.length ? <div className="ws-ctx-group">
      <h3>这篇要试</h3>
      <ul>
        {attempts.map(item => <AttemptItem key={item.id} item={item} from={from(item)} onSeed={() => seed(item.action)} onJump={() => jump(item)} />)}
      </ul>
    </div> : null}
    {lessons.length || opening ? <div className="ws-ctx-group">
      <h3>{lessons.length ? '之前的结论' : '参考'}</h3>
      <div className="ws-pp-ctx-grid">
        {lessons.map(item => <React.Fragment key={item.id}>
          <span className="ws-pp-ctx-label">{EXPERIMENT_RESULTS[item.result]}</span>
          <div className="ws-pp-ctx-body">
            <p className="ws-ctx-action">{item.action}</p>
            {from(item)}
          </div>
        </React.Fragment>)}
        {opening ? <>
          <span className="ws-pp-ctx-label">读得最好</span>
          <div className="ws-pp-ctx-body">
            <p className="ws-ctx-action">《{opening.title}》</p>
            <span className="ws-muted ws-small">同题材 · 发表后 7 天阅读 {opening.reads.toLocaleString('zh-CN')}</span>
            <blockquote className="ws-pp-clamp">{opening.text}</blockquote>
          </div>
        </> : null}
      </div>
    </div> : null}
  </section>
}

// 「这篇要试」一条：正文最多 3 行，超出时才出现展开/收起，只控制这一条。
function AttemptItem({ item, from, onSeed, onJump }) {
  const [open, setOpen] = React.useState(false)
  const [overflowing, setOverflowing] = React.useState(false)
  const ref = React.useRef(null)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const measure = () => { if (!open) setOverflowing(el.scrollHeight > el.clientHeight + 1) }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [item.action, open])
  return <li>
    <p ref={ref} className={`ws-ctx-action${open ? '' : ' ws-pp-clamp'}`}>{item.action}</p>
    {from}
    <div className="ws-ctx-actions">
      {overflowing || open ? <button type="button" className="ws-link" aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? '收起' : '展开'}</button> : null}
      <button type="button" className="ws-link" onClick={onSeed}>改稿时带上</button>
      <button type="button" className="ws-link" onClick={onJump}>看原稿复盘</button>
    </div>
  </li>
}
