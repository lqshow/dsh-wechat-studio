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
        {attempts.map(item => <li key={item.id}>
          <p className="ws-ctx-action">{item.action}</p>
          {from(item)}
          <div className="ws-ctx-actions">
            <button type="button" className="ws-link" onClick={() => seed(item.action)}>改稿时带上</button>
            <button type="button" className="ws-link" onClick={() => jump(item)}>看原稿复盘</button>
          </div>
        </li>)}
      </ul>
    </div> : null}
    {lessons.length ? <div className="ws-ctx-group">
      <h3>之前的结论</h3>
      <ul>
        {lessons.map(item => <li key={item.id}>
          <span className={`ws-ctx-result is-${item.result}`}>{EXPERIMENT_RESULTS[item.result]}</span>
          <p className="ws-ctx-action">{item.action}</p>
          {from(item)}
        </li>)}
      </ul>
    </div> : null}
    {opening ? <div className="ws-ctx-group">
      <h3>同题材读得最好的开头</h3>
      <span className="ws-muted ws-small">《{opening.title}》 · 发表后 7 天阅读 {opening.reads.toLocaleString('zh-CN')}</span>
      <blockquote>{opening.text}</blockquote>
    </div> : null}
  </section>
}
