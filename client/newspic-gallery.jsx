import React from 'react'
import { previewIndex } from './newspic-home-model.js'

export function NewspicGallery({
  works = [],
  loading = false,
  query,
  onQueryChange,
  sourceFilter,
  onSourceFilterChange,
  statusFilter,
  onStatusFilterChange,
  sortBy,
  onSortByChange,
  onOpenWork,
  onCopyWork,
  onArchiveWork,
  onRestoreWork,
}) {
  const [hoverCard, setHoverCard] = React.useState({})

  return (
    <section className="ws-newspic-gallery" aria-label="我的作品">
      <div className="ws-newspic-gallery-head">
        <h2>我的作品<span>{works.length}</span></h2>
        <div className="ws-newspic-filters">
          <input
            type="search"
            placeholder="搜索作品或来源…"
            value={query}
            onChange={e => onQueryChange(e.target.value)}
          />
          <select aria-label="来源筛选" value={sourceFilter} onChange={e => onSourceFilterChange(e.target.value)}>
            <option value="all">全部来源</option>
            <option value="standalone">独立创作</option>
            <option value="article">来自稿面</option>
          </select>
          <select aria-label="状态筛选" value={statusFilter} onChange={e => onStatusFilterChange(e.target.value)}>
            <option value="all">未归档</option>
            <option value="draft">草稿</option>
            <option value="awaiting-review">待确认大纲</option>
            <option value="generating">生成中</option>
            <option value="editing">编辑中</option>
            <option value="archived">已归档</option>
          </select>
          <select aria-label="排序" value={sortBy} onChange={e => onSortByChange(e.target.value)}>
            <option value="updatedAt">最近编辑</option>
            <option value="createdAt">创建时间</option>
          </select>
        </div>
      </div>

      {loading && works.length === 0 ? (
        <p className="ws-muted">正在加载作品…</p>
      ) : works.length === 0 ? (
        <p className="ws-muted">还没有贴图作品。直接在上方输入想法即可开始。</p>
      ) : (
        <div className="ws-newspic-grid">
          {works.map(item => {
            const cardCount = item.cardCount || 0
            const activeIdx = hoverCard[item.id] ?? 0
            return (
              <article
                key={item.id}
                className="ws-newspic-card"
                onMouseMove={event => {
                  if (cardCount <= 1) return
                  const rect = event.currentTarget.getBoundingClientRect()
                  const ratio = rect.width ? (event.clientX - rect.left) / rect.width : 0
                  const nextIdx = previewIndex(ratio, cardCount)
                  if (nextIdx !== null && nextIdx !== activeIdx) {
                    setHoverCard(prev => ({ ...prev, [item.id]: nextIdx }))
                  }
                }}
              >
                <button
                  type="button"
                  className="ws-newspic-card-cover"
                  onClick={() => void onOpenWork(item)}
                  onKeyDown={event => {
                    if (cardCount <= 1) return
                    if (event.key === 'ArrowRight') {
                      event.preventDefault()
                      setHoverCard(prev => ({ ...prev, [item.id]: (activeIdx + 1) % cardCount }))
                    } else if (event.key === 'ArrowLeft') {
                      event.preventDefault()
                      setHoverCard(prev => ({ ...prev, [item.id]: (activeIdx - 1 + cardCount) % cardCount }))
                    }
                  }}
                >
                  <span className="ws-newspic-card-badge">{cardCount ? `${activeIdx + 1} / ${cardCount} 页` : '草稿'}</span>
                  {item.jobStatus === 'running' ? (
                    <span className="ws-newspic-card-progress">已完成 {item.completedPages}/{item.totalPages || '?'} 页</span>
                  ) : null}
                </button>
                <div className="ws-newspic-card-body">
                  <h3>{item.title}</h3>
                  <p className="ws-muted ws-small">
                    {item.sourceTitle ? `来自《${item.sourceTitle}》` : '独立创作'} · {item.status}
                  </p>
                  <div className="ws-newspic-card-ops">
                    <button type="button" className="ws-btn is-ghost" onClick={() => void onOpenWork(item)}>继续</button>
                    <button type="button" className="ws-btn is-ghost" onClick={() => void onCopyWork(item)}>复制</button>
                    {item.archivedAt ? (
                      <button type="button" className="ws-btn is-ghost" onClick={() => void onRestoreWork(item)}>恢复</button>
                    ) : (
                      <button type="button" className="ws-btn is-ghost" onClick={() => void onArchiveWork(item)}>归档</button>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
