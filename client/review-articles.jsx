// 复盘页「本期文章」：整行列表，点行就地展开诊断（三环节 + 下一篇试试 + 标签）。
import React from 'react'
import { diagnoseArticle } from './article-score.js'
import { HOOKS, HOOK_IDS } from '../src/article.js'
import { matchInsight, setInsightHook } from './state.js'
import { SlidingTabs } from './motion.jsx'
import { STAGE_ACTIONS, scoreFeedback, verdictLabel } from './review-model.js'

const fmt = n => Number(n ?? 0).toLocaleString('zh-CN')
const formatShare = value => new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(value)
const shortDate = d => (d ? d.slice(5).replace('-', '/') : '')

export function HookSelect({ row }) {
  return (
    <label className="ws-review-hook" title={row.hookSource === 'draft' ? '钩子来自稿件，改这里会覆盖' : '手动标注钩子'}>
      <select value={row.hook ?? ''} onChange={e => setInsightHook(row.key, e.target.value || null)} aria-label={`给《${row.title}》标钩子`}>
        <option value="">未记录</option>
        {HOOK_IDS.map(id => <option key={id} value={id}>{id} · {HOOKS[id]}</option>)}
      </select>
    </label>
  )
}

// 「下一篇试试」：卡在哪一环用那一环的改法；同题材可比时再接成绩单的一句。没有卡点就不给。
function nextTry(v) {
  const action = v.stuck ? STAGE_ACTIONS[v.stuck] : null
  if (!action) return null
  const share = v.stages.find(s => s.id === 'share')
  return v.sameTopic && share?.delta != null ? `${action}${scoreFeedback(Math.sign(v.delta), Math.sign(share.delta))}` : action
}

function compareLine(v) {
  if (!['low', 'near', 'high'].includes(v.kind)) return null
  const pct = Math.round(v.delta * 100)
  const base = `比${v.sameTopic ? '同题材' : ''}中位`
  return pct === 0 ? `${base}持平` : `${base}${pct < 0 ? '低' : '高'} ${Math.abs(pct)}%`
}

function StageCells({ v }) {
  const d = v.detail
  const data = diagnoseArticle({ ...d, metrics: d.metrics ?? [], conversion: d.conversion ?? [] })
  const byId = Object.fromEntries(v.stages.map(s => [s.id, s]))
  const mid = s => s?.median == null ? null : `中位 ${formatShare(s.median)}`
  const cells = [
    { id: 'open', title: '1 · 打开', main: byId.open?.value == null ? null : formatShare(byId.open.value),
      notes: [mid(byId.open), data.delivered == null ? null : `送达 ${fmt(data.delivered)} 人`] },
    { id: 'read', title: '2 · 读下去', main: byId.read?.value == null ? null : formatShare(byId.read.value),
      notes: [mid(byId.read), data.duration == null ? null : `平均停留 ${fmt(data.duration)} 秒`] },
    { id: 'share', title: '3 · 分享与关注', main: data.shares == null && data.follows == null ? null : `${data.shares == null ? '—' : fmt(data.shares)} / ${data.follows == null ? '—' : fmt(data.follows)}`,
      notes: ['分享 / 新增关注', byId.share?.value == null ? null : `分享比例 ${formatShare(byId.share.value)}`, mid(byId.share)] },
  ]
  return <div className="ws-review-stages">
    {cells.map(c => <div key={c.id} className={`ws-review-stage${v.stuck === c.id ? ' is-stuck' : ''}`}>
      <span className="ws-review-stage-title">{c.title}</span>
      {c.main == null ? <p className="ws-review-stage-none">这份明细缺少该环节的数据</p> : <>
        <b>{c.main}</b>
        {c.notes.filter(Boolean).map(n => <small key={n}>{n}</small>)}
      </>}
    </div>)}
  </div>
}

function Diagnosis({ row, v, drafts, onOpenDetail, onImport, renderExperiment }) {
  const [recording, setRecording] = React.useState(false)
  const [saved, setSaved] = React.useState(false)
  const suggestion = v.kind === 'none' || v.kind === 'partial' ? null : nextTry(v)
  const line = compareLine(v)
  return <div className="ws-review-diag">
    {v.kind === 'none' ? <div className="ws-review-diag-note">
      <p>导入这篇的单篇明细后，可以看到卡在哪一步。</p>
      <div className="ws-review-diag-actions"><button type="button" className="ws-review-btn" onClick={onImport}>导入</button></div>
    </div> : v.kind === 'partial' ? <div className="ws-review-diag-note">
      <p>这篇的单篇明细还不满发表后 7 天，满了再导入一次就能比较。</p>
      <div className="ws-review-diag-actions"><button type="button" className="ws-review-btn" onClick={() => onOpenDetail(v.detail.key)}>全部数据</button></div>
    </div> : <>
      <StageCells v={v} />
      {line ? <p className="ws-review-diag-line">{line}</p> : null}
      {suggestion ? <p className="ws-review-diag-try"><strong>下一篇试试：</strong>{suggestion}</p> : null}
      <div className="ws-review-diag-actions">
        <button type="button" className="ws-review-btn is-primary" aria-expanded={recording} onClick={() => { setRecording(!recording); setSaved(false) }}>记成写作尝试</button>
        <button type="button" className="ws-review-btn" onClick={() => onOpenDetail(v.detail.key)}>全部数据</button>
      </div>
      {recording ? renderExperiment({ detail: v.detail, initialAction: suggestion ?? '', onDone: () => { setRecording(false); setSaved(true) } }) : null}
      {saved ? <p className="ws-review-diag-saved" role="status">已记成写作尝试。</p> : null}
    </>}
    <div className="ws-review-tags">
      <span>标题套路</span><HookSelect row={row} />
      <span className={row.banner ? '' : 'is-none'}>{row.bannerName ?? '横幅未记录'}</span>
      <span className={row.skin ? '' : 'is-none'}>{row.skinName ?? '皮肤未记录'}</span>
      {!row.matched ? <label className="ws-review-hook">
        <span>对应稿件</span>
        <select value="" onChange={e => e.target.value && matchInsight(row.key, e.target.value)} aria-label={`给《${row.title}》选对应稿件`}>
          <option value="">手动选一篇…</option>
          {drafts.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
        </select>
      </label> : null}
    </div>
  </div>
}

const NO_VERDICT = { kind: 'none', detail: null, delta: null, sameTopic: false, stages: [], stuck: null }

export function ArticleList({ rows, verdicts, drafts, sort, onSort, filterGroup, onClearFilter, openKey, onToggle, onOpenDetail, onImport, renderExperiment }) {
  const max = Math.max(1, ...rows.map(r => r.reads ?? 0))
  // 刚收起的那一行多留一帧内容，收起也走高度过渡。
  const lastOpen = React.useRef(openKey)
  const closing = lastOpen.current !== openKey ? lastOpen.current : null
  React.useEffect(() => { lastOpen.current = openKey })
  return <section className="ws-review-articles" aria-labelledby="ws-review-articles-title">
    <div className="ws-review-head">
      <h2 id="ws-review-articles-title">本期文章</h2>
      <span className="ws-review-head-hint">按发表后 7 天和平时比</span>
      {filterGroup ? <button type="button" className="ws-review-chip" onClick={onClearFilter} aria-label={`取消筛选：${filterGroup.name}`}>{filterGroup.name} ✕</button> : null}
      <SlidingTabs activeKey={sort} className="ws-tabs ws-review-tabs" role="group" aria-label="排序">
        <button type="button" className={sort === 'reads' ? 'is-on' : ''} aria-pressed={sort === 'reads'} onClick={() => onSort('reads')}>按阅读</button>
        <button type="button" className={sort === 'date' ? 'is-on' : ''} aria-pressed={sort === 'date'} onClick={() => onSort('date')}>按日期</button>
      </SlidingTabs>
    </div>
    {rows.length ? <ul className="ws-review-rows">
      {rows.map((row, index) => {
        const v = verdicts.get(row.key) ?? NO_VERDICT
        const label = verdictLabel(v)
        const open = openKey === row.key
        const panelId = `ws-review-panel-${index}`
        return <li key={row.key} className={`ws-review-row${open ? ' is-open' : ''}`}>
          <button type="button" className="ws-review-row-btn ws-calm-row" aria-expanded={open} aria-controls={panelId} onClick={() => onToggle(open ? null : row.key)}>
            <span className="ws-review-row-date">{shortDate(row.publishedAt)}</span>
            <span className="ws-review-row-title-wrap">
              <span className="ws-review-row-title">{row.title}</span>
              <i className="ws-toc-lead" aria-hidden="true" />
            </span>
            <span className={`ws-review-row-reads${v.kind === 'low' ? ' is-low' : ''}`}>
              <i aria-hidden="true"><b style={{ width: `${(row.reads ?? 0) / max * 100}%` }} /></i>{fmt(row.reads)}
            </span>
            <span className={`ws-review-row-verdict${label.bad ? ' is-bad' : ''}`}>{label.bad ? <i className="ws-review-dot" aria-hidden="true" /> : null}{label.text}</span>
          </button>
          <div className="ws-review-expand" id={panelId}>
            <div>{open || closing === row.key ? <Diagnosis row={row} v={v} drafts={drafts} onOpenDetail={onOpenDetail} onImport={onImport} renderExperiment={renderExperiment} /> : null}</div>
          </div>
        </li>
      })}
    </ul> : <p className="ws-review-empty">{filterGroup ? '没有符合筛选的文章。' : '这个范围里没有文章。'}</p>}
  </section>
}
