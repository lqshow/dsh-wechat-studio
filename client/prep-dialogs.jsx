import React from 'react'
import { SlidingTabs, useDialogClose } from './motion.jsx'
import { importPrepBriefFile, prepAct, toast } from './state.js'
import { PrepIcon } from './prep-shared.jsx'

const MAX_BRIEF_LIST_ITEMS = 20

const MAX_BRIEF_LIST_ITEM_LEN = 120

const MAX_RAW_BRIEF_CHARS = 20000

function parseListTokens(raw) {
  return String(raw ?? '')
    .split(/[\r\n,，]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

export function CreateBagDialog({ initialTitle = '', noteIds = null, onCreated, onClose }) {
  const { closing, requestClose } = useDialogClose(onClose)
  const [type, setType] = React.useState('topic')
  const [title, setTitle] = React.useState(initialTitle)
  const [targetDate, setTargetDate] = React.useState('')
  const [partner, setPartner] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const titleRef = React.useRef(null)
  const headingId = React.useId()

  React.useEffect(() => {
    requestAnimationFrame(() => titleRef.current?.focus())
  }, [])

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault()
        event.stopPropagation()
        requestClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [requestClose, submitting])

  const submit = async event => {
    event.preventDefault()
    if (submitting) return
    const trimmed = title.trim()
    if (!trimmed) {
      toast('请填写选题方向标题', true)
      titleRef.current?.focus()
      return
    }
    setSubmitting(true)
    try {
      const brief = type === 'sponsored' && partner.trim()
        ? { partner: partner.trim(), sellingPoints: '', mustInclude: [], taboo: [], rawText: '' }
        : undefined
      let res
      if (Array.isArray(noteIds) && noteIds.length > 0) {
        res = await prepAct('prep/notes/batch', {
          action: 'create-bag',
          noteIds,
          title: trimmed,
          type,
          targetDate: targetDate || null,
          ...(brief ? { brief } : {}),
          onlyFree: true,
        })
      } else {
        res = await prepAct('prep/bags', {
          title: trimmed,
          type,
          targetDate: targetDate || null,
          ...(brief ? { brief } : {}),
        })
      }
      if (res?.bag) {
        if (res.skippedIds?.length) {
          toast(`已建袋，跳过 ${res.skippedIds.length} 条已移动或不存在的纸条`)
        } else {
          toast(type === 'sponsored' ? '已新建商单袋' : '已新建选题袋')
        }
        onCreated?.(res.bag)
        onClose()
      } else if (res && Array.isArray(noteIds) && !res.bag) {
        toast('选中的纸条已归入其他袋子或不存在', true)
        onClose()
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onClick={e => { if (e.target === e.currentTarget && !submitting) requestClose() }}
    >
      <form className="ws-dialog ws-prep-modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={submit}>
        <div className="ws-dialog-head">
          <h2 id={headingId} className="ws-dialog-title">
            {noteIds?.length ? `合成新选题袋（${noteIds.length} 条纸条）` : '新建选题袋'}
          </h2>
          <button type="button" className="ws-prep-icon-btn" aria-label="关闭" disabled={submitting} onClick={requestClose}>
            <PrepIcon name="close" />
          </button>
        </div>

        <div className="ws-prep-type-row">
          <SlidingTabs activeKey={type} className="ws-tabs ws-prep-seg" role="tablist" aria-label="袋子类型">
            <button type="button" role="tab" aria-selected={type === 'topic'} className={type === 'topic' ? 'is-on' : ''} onClick={() => setType('topic')}>
              普通选题
            </button>
            <button type="button" role="tab" aria-selected={type === 'sponsored'} className={type === 'sponsored' ? 'is-on' : ''} onClick={() => setType('sponsored')}>
              商单
            </button>
          </SlidingTabs>
          <span className="ws-muted ws-small">
            {type === 'sponsored' ? '自带甲方要点卡，成稿后自动对接商单防踩坑体检' : '随时可一键切换为商单'}
          </span>
        </div>

        <label className="ws-field">
          <span>选题方向</span>
          <input
            ref={titleRef}
            value={title}
            maxLength={120}
            required
            placeholder={type === 'sponsored' ? '例如：Cursor 2.0 重构实战：真实提效还是营销话术？' : '写一句方向或暂定标题…'}
            onChange={e => setTitle(e.target.value)}
          />
        </label>

        {type === 'sponsored' ? (
          <label className="ws-field">
            <span>合作方 / 产品名（选填，可在抽屉继续完善要点卡）</span>
            <input
              value={partner}
              maxLength={60}
              placeholder="例如：Cursor / 飞书 / 某产品"
              onChange={e => setPartner(e.target.value)}
            />
          </label>
        ) : null}

        <label className="ws-field">
          <span>
            目标交稿 / 发稿日（选填）
            {targetDate ? <em className="ws-prep-sched-dot">● 将在排期占位</em> : null}
          </span>
          <div className="ws-prep-date-inline">
            <input type="date" value={targetDate} min="2000-01-01" max="2100-12-31" onChange={e => setTargetDate(e.target.value)} />
            {targetDate ? (
              <button type="button" className="ws-prep-text-btn" onClick={() => setTargetDate('')}>清除日期</button>
            ) : null}
          </div>
        </label>

        <div className="ws-dialog-foot">
          <button type="button" className="ws-prep-btn is-ghost" disabled={submitting} onClick={requestClose}>取消</button>
          <button type="submit" className="ws-prep-btn is-primary" disabled={submitting || !title.trim()}>
            {submitting ? '正在创建…' : '创建并打开'}
          </button>
        </div>
      </form>
    </div>
  )
}

export function ExtractBriefDialog({ bag, onApplied, onClose }) {
  const { closing, requestClose } = useDialogClose(onClose)
  const [rawText, setRawText] = React.useState(bag.brief?.rawText ?? '')
  const [importing, setImporting] = React.useState(false)
  const [importFeedback, setImportFeedback] = React.useState(null)
  const fileRef = React.useRef(null)
  const [extracting, setExtracting] = React.useState(false)
  const [applying, setApplying] = React.useState(false)
  const [preview, setPreview] = React.useState(null)
  const [applyDate, setApplyDate] = React.useState(true)
  const headingId = React.useId()
  const textareaRef = React.useRef(null)

  React.useEffect(() => {
    requestAnimationFrame(() => textareaRef.current?.focus())
  }, [])

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !importing && !extracting && !applying) {
        event.preventDefault()
        event.stopPropagation()
        requestClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [requestClose, importing, extracting, applying])

  const importFile = async event => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || importing) return
    setImportFeedback(null)
    if (!/\.(pdf|docx)$/i.test(file.name) || file.size > 10 * 1024 * 1024) {
      setImportFeedback({ error: '请选择不超过 10 MB 的 PDF 或 Word（.docx）文件。' })
      return
    }
    setImporting(true)
    try {
      const { text, warning } = await importPrepBriefFile(file)
      const combined = [rawText.trimEnd(), text].filter(Boolean).join('\n\n')
      if (combined.length > MAX_RAW_BRIEF_CHARS) {
        setImportFeedback({ error: '原文与导入内容合计超过 20,000 字。请缩短原文后再导入。' })
        return
      }
      setRawText(combined)
      setImportFeedback({ message: warning || `已导入 ${file.name}，核对原文后可开始提炼。` })
    } catch (err) {
      setImportFeedback({ error: err.message })
    } finally {
      setImporting(false)
    }
  }

  const runExtract = async event => {
    event?.preventDefault()
    if (importing || extracting) return
    const trimmed = rawText.trim()
    if (!trimmed) {
      toast('请先粘贴甲方聊天记录或 Brief 原文', true)
      return
    }
    setExtracting(true)
    try {
      const result = await prepAct('prep/ai/extract-brief', { rawText: trimmed.slice(0, MAX_RAW_BRIEF_CHARS) }, { refreshState: false })
      if (result) {
        setPreview(result)
        setApplyDate(Boolean(result.targetDate && !bag.articleId))
      }
    } finally {
      setExtracting(false)
    }
  }

  const confirmApply = async () => {
    if (!preview || applying) return
    setApplying(true)
    try {
      const patch = {
        id: bag.id,
        brief: {
          partner: preview.partner ?? '',
          sellingPoints: preview.sellingPoints ?? '',
          mustInclude: Array.isArray(preview.mustInclude) ? preview.mustInclude : [],
          taboo: Array.isArray(preview.taboo) ? preview.taboo : [],
          rawText: rawText.trim().slice(0, MAX_RAW_BRIEF_CHARS),
        },
      }
      if (applyDate && preview.targetDate && !bag.articleId) {
        patch.targetDate = preview.targetDate
      }
      const res = await prepAct('prep/bags/update', patch)
      if (res?.bag) {
        toast('已回填甲方要点卡')
        onApplied?.(res.bag)
        onClose()
      }
    } finally {
      setApplying(false)
    }
  }

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onClick={e => { if (e.target === e.currentTarget && !importing && !extracting && !applying) requestClose() }}
    >
      <div className="ws-dialog ws-prep-modal ws-prep-extract-modal" role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <div className="ws-dialog-head">
          <div>
            <h2 id={headingId} className="ws-dialog-title">✦ 贴甲方原文提炼</h2>
            <p className="ws-muted ws-small">粘贴原文或导入文件。预览提炼结果后，确认回填要点卡。</p>
          </div>
          <button type="button" className="ws-prep-icon-btn" aria-label="关闭" disabled={importing || extracting || applying} onClick={requestClose}>
            <PrepIcon name="close" />
          </button>
        </div>

        {!preview ? (
          <form className="ws-prep-extract-form" onSubmit={runExtract}>
            <label className="ws-field">
              <span>甲方原文（最多 {MAX_RAW_BRIEF_CHARS.toLocaleString()} 字）</span>
              <textarea
                ref={textareaRef}
                rows={9}
                maxLength={MAX_RAW_BRIEF_CHARS}
                value={rawText}
                disabled={importing || extracting}
                placeholder="直接粘贴甲方发来的合作说明、群聊要点、必带链接与禁用词…"
                onChange={e => setRawText(e.target.value)}
              />
            </label>
            <div>
              <input ref={fileRef} type="file" accept=".pdf,.docx" hidden onChange={importFile} />
              <button type="button" className="ws-prep-btn is-ghost" disabled={importing || extracting} onClick={() => fileRef.current?.click()}>
                {importing ? '正在读取文件…' : '上传 PDF / Word'}
              </button>
              {importFeedback?.error ? <p className="ws-warn" role="alert">{importFeedback.error}</p> : null}
              {importFeedback?.message ? <p className="ws-small ws-muted" role="status">{importFeedback.message}</p> : null}
            </div>
            <div className="ws-dialog-foot">
              <button type="button" className="ws-prep-btn is-ghost" disabled={importing || extracting} onClick={requestClose}>取消</button>
              <button type="submit" className="ws-prep-btn is-primary" disabled={importing || extracting || !rawText.trim()}>
                {extracting ? '正在提炼要点…' : '✦ 开始提炼'}
              </button>
            </div>
          </form>
        ) : (
          <div className="ws-prep-extract-preview">
            <div className="ws-prep-extract-card">
              <div className="ws-prep-extract-row">
                <span>合作方 / 产品</span>
                <strong>{preview.partner || '（未提及）'}</strong>
              </div>
              <div className="ws-prep-extract-row">
                <span>核心卖点</span>
                <p className="ws-prep-selling-points-preview">{preview.sellingPoints || '（未提及）'}</p>
              </div>
              <div className="ws-prep-extract-row">
                <span>必带信息</span>
                {preview.mustInclude?.length ? (
                  <div className="ws-prep-pill-list">
                    {preview.mustInclude.map((item, idx) => <span key={idx} className="ws-prep-brief-pill">{item}</span>)}
                  </div>
                ) : <p className="ws-muted">（未提及）</p>}
              </div>
              <div className="ws-prep-extract-row">
                <span>禁忌红线</span>
                {preview.taboo?.length ? (
                  <div className="ws-prep-pill-list">
                    {preview.taboo.map((item, idx) => <span key={idx} className="ws-prep-brief-pill is-taboo">{item}</span>)}
                  </div>
                ) : <p className="ws-muted">（未提及）</p>}
              </div>
              {preview.targetDate ? (
                <label className="ws-prep-extract-date">
                  <input
                    type="checkbox"
                    checked={applyDate}
                    disabled={Boolean(bag.articleId)}
                    onChange={e => setApplyDate(e.target.checked)}
                  />
                  <span>
                    同步更新目标日期为 <b>{preview.targetDate}</b>
                    {bag.articleId ? '（已成稿袋子请去排期修改文章排期）' : ''}
                  </span>
                </label>
              ) : null}
            </div>
            <div className="ws-dialog-foot">
              <button type="button" className="ws-prep-btn is-ghost" disabled={applying} onClick={() => setPreview(null)}>返回修改原文</button>
              <button type="button" className="ws-prep-btn is-ghost" disabled={applying} onClick={requestClose}>取消</button>
              <button type="button" className="ws-prep-btn is-primary" disabled={applying} onClick={confirmApply}>
                {applying ? '正在回填…' : '确认回填要点卡'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function ClusterNotesDialog({ notes, onCreated, onClose }) {
  const { closing, requestClose } = useDialogClose(onClose)
  const [loading, setLoading] = React.useState(true)
  const [clusters, setClusters] = React.useState([])
  const [error, setError] = React.useState('')
  const [creating, setCreating] = React.useState(false)
  const headingId = React.useId()

  const noteById = React.useMemo(() => new Map((notes ?? []).map(n => [n.id, n])), [notes])

  React.useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    prepAct('prep/ai/cluster-notes', {}, { refreshState: false, quiet: true })
      .then(res => {
        if (!active) return
        if (!res) {
          setError('聚拢选题角度失败，请检查模型配置后重试。')
          setClusters([])
          return
        }
        const list = Array.isArray(res.clusters) ? res.clusters : []
        setClusters(list.map((c, idx) => ({
          key: idx,
          selected: true,
          title: c.title,
          angle: c.angle,
          noteIds: c.noteIds,
        })))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  React.useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !creating) {
        event.preventDefault()
        event.stopPropagation()
        requestClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [requestClose, creating])

  const selectedClusters = clusters.filter(c => c.selected && c.title.trim())

  const confirmCreate = async () => {
    if (!selectedClusters.length || creating) return
    setCreating(true)
    let createdCount = 0
    let skippedCount = 0
    let lastBagId = null
    try {
      for (const item of selectedClusters) {
        const res = await prepAct('prep/notes/batch', {
          action: 'create-bag',
          noteIds: item.noteIds,
          title: item.title.trim(),
          type: 'topic',
          onlyFree: true,
        })
        if (res?.bag) {
          createdCount += 1
          lastBagId = res.bag.id
        }
        if (res?.skippedIds?.length) {
          skippedCount += res.skippedIds.length
        }
      }
      if (createdCount > 0) {
        toast(skippedCount > 0
          ? `已生成 ${createdCount} 个选题袋（跳过 ${skippedCount} 条已移动或已删除的纸条）`
          : `已生成 ${createdCount} 个选题袋`)
        onCreated?.(lastBagId)
        onClose()
      } else {
        toast('选中的纸条已均归入其他袋子或不存在，未生成新袋', true)
        onClose()
      }
    } finally {
      setCreating(false)
    }
  }

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onClick={e => { if (e.target === e.currentTarget && !creating) requestClose() }}
    >
      <div className="ws-dialog ws-prep-modal ws-prep-cluster-modal" role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <div className="ws-dialog-head">
          <div>
            <h2 id={headingId} className="ws-dialog-title">✦ 理出可写角度</h2>
            <p className="ws-muted ws-small">仅给出聚类建议，勾选确认后才会把对应自由纸条收进新选题袋。</p>
          </div>
          <button type="button" className="ws-prep-icon-btn" aria-label="关闭" disabled={creating} onClick={requestClose}>
            <PrepIcon name="close" />
          </button>
        </div>

        {loading ? (
          <div className="ws-prep-cluster-state">
            <span className="ws-shimmer">正在翻看你的自由纸条，寻找可写角度…</span>
          </div>
        ) : error ? (
          <div className="ws-prep-cluster-state">
            <p className="ws-warn">{error}</p>
          </div>
        ) : clusters.length === 0 ? (
          <div className="ws-prep-cluster-state">
            <p className="ws-muted">暂未聚拢出明显相关的选题组合，可以再攒几条纸条试试。</p>
          </div>
        ) : (
          <div className="ws-prep-cluster-list">
            {clusters.map((cluster, idx) => (
              <div key={cluster.key} className={`ws-prep-cluster-card${cluster.selected ? ' is-selected' : ''}`}>
                <div className="ws-prep-cluster-head">
                  <input
                    type="checkbox"
                    aria-label={`选择建议 ${idx + 1}`}
                    checked={cluster.selected}
                    disabled={creating}
                    onChange={e => setClusters(prev => prev.map(item =>
                      item.key === cluster.key ? { ...item, selected: e.target.checked } : item))}
                  />
                  <input
                    className="ws-prep-cluster-title"
                    value={cluster.title}
                    maxLength={120}
                    disabled={creating}
                    aria-label="建议选题标题"
                    onChange={e => setClusters(prev => prev.map(item =>
                      item.key === cluster.key ? { ...item, title: e.target.value } : item))}
                  />
                  <span className="ws-prep-cluster-count">{cluster.noteIds.length} 条纸条</span>
                </div>
                {cluster.angle ? <p className="ws-prep-cluster-angle">{cluster.angle}</p> : null}
                <ul className="ws-prep-cluster-notes">
                  {cluster.noteIds.map(id => {
                    const n = noteById.get(id)
                    if (!n) return null
                    const label = n.kind === 'image' ? `[截图] ${n.text || n.image?.name || '图片'}` : n.text
                    return <li key={id}>{label}</li>
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}

        <div className="ws-dialog-foot">
          <button type="button" className="ws-prep-btn is-ghost" disabled={creating} onClick={requestClose}>关闭</button>
          {clusters.length > 0 ? (
            <button
              type="button"
              className="ws-prep-btn is-primary"
              disabled={creating || selectedClusters.length === 0}
              onClick={confirmCreate}
            >
              {creating ? '正在建袋…' : `确认生成选题袋（${selectedClusters.length} 个）`}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export function BriefTokenField({ label, placeholder, items, onChange, tone = 'normal', disabled = false }) {
  const [draft, setDraft] = React.useState('')

  const commitTokens = raw => {
    const tokens = parseListTokens(raw)
    if (!tokens.length) return
    const next = [...items]
    for (const token of tokens) {
      if (next.length >= MAX_BRIEF_LIST_ITEMS) {
        toast(`${label}最多只能填写 ${MAX_BRIEF_LIST_ITEMS} 条`, true)
        break
      }
      const trimmed = token.slice(0, MAX_BRIEF_LIST_ITEM_LEN)
      if (!next.includes(trimmed)) next.push(trimmed)
    }
    setDraft('')
    onChange(next)
  }

  const removeAt = index => {
    onChange(items.filter((_, i) => i !== index))
  }

  return (
    <div className="ws-prep-token-field">
      <span className="ws-prep-token-label">
        {label}
        <small className="ws-muted">{items.length}/{MAX_BRIEF_LIST_ITEMS}</small>
      </span>
      <div className={`ws-prep-token-box${tone === 'taboo' ? ' is-taboo' : ''}`}>
        {items.map((item, idx) => (
          <span key={`${item}-${idx}`} className={`ws-prep-brief-pill${tone === 'taboo' ? ' is-taboo' : ''}`}>
            <span>{item}</span>
            <button
              type="button"
              aria-label={`移除${item}`}
              disabled={disabled}
              onClick={() => removeAt(idx)}
            >
              ×
            </button>
          </span>
        ))}
        <input
          value={draft}
          disabled={disabled || items.length >= MAX_BRIEF_LIST_ITEMS}
          maxLength={MAX_BRIEF_LIST_ITEM_LEN}
          placeholder={items.length >= MAX_BRIEF_LIST_ITEMS ? '已达条数上限' : placeholder}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
              e.preventDefault()
              commitTokens(draft)
            } else if (e.key === 'Backspace' && !draft && items.length > 0) {
              removeAt(items.length - 1)
            }
          }}
          onBlur={() => { if (draft.trim()) commitTokens(draft) }}
          onPaste={e => {
            const pasted = e.clipboardData?.getData('text') || ''
            if (/[\r\n,，]/.test(pasted)) {
              e.preventDefault()
              commitTokens(draft ? `${draft}\n${pasted}` : pasted)
            }
          }}
        />
      </div>
    </div>
  )
}
