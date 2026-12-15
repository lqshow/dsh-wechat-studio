import React from 'react'
import { hasInput } from './newspic-home-model.js'

const SAMPLE_PROMPT = '把「新手 3 步跑通 n8n 自动化」拆成 6 页公众号贴图，每页一个核心动作'
const ROLE_LABELS = { content: '资料', original: '原图', style: '风格参考', fixed: '固定元素' }
const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,.md,.markdown,.txt,.pdf,.docx'

function refLabel(ref) {
  if (ref?.kind === 'article') return '稿面'
  const role = (ref?.roles ?? [])[0]
  return ROLE_LABELS[role] || '素材'
}

export function NewspicComposer({
  prompt,
  onPromptChange,
  refs = [],
  onAddFiles,
  onRemoveRef,
  uploading = false,
  pageCount,
  onPageCountChange,
  collapsed,
  onExpand,
  saveState,
  saveError,
  onRetrySave,
  textareaRef,
  selectionRef,
  onFocusChange,
  onComposingChange,
  showSample = false,
  actionsSlot = null,
  extraSlot = null,
}) {
  if (collapsed) {
    return (
      <button type="button" className="ws-newspic-quickbar" onClick={onExpand}>
        <span>{prompt.trim() ? prompt.trim().slice(0, 48) : '输入想法、粘贴截图或 @ 引用备稿与文章…'}</span>
        <span className="ws-muted">展开继续创作</span>
      </button>
    )
  }

  return (
    <section className="ws-newspic-composer" aria-label="贴图创作台">
      <textarea
        ref={textareaRef}
        className="ws-newspic-textarea"
        rows={4}
        value={prompt}
        placeholder="输入想法、粘贴截图，或用 @ 引用备稿、文章与图库…"
        onFocus={() => onFocusChange?.(true)}
        onBlur={event => {
          if (selectionRef) {
            selectionRef.current = {
              start: event.currentTarget.selectionStart ?? 0,
              end: event.currentTarget.selectionEnd ?? 0,
            }
          }
          onFocusChange?.(false)
        }}
        onPaste={event => {
          const files = [...(event.clipboardData?.files ?? [])]
          if (!files.length || !onAddFiles) return
          event.preventDefault()
          onAddFiles(files)
        }}
        onCompositionStart={() => onComposingChange?.(true)}
        onCompositionEnd={() => onComposingChange?.(false)}
        onChange={event => {
          if (selectionRef) {
            selectionRef.current = {
              start: event.currentTarget.selectionStart ?? 0,
              end: event.currentTarget.selectionEnd ?? 0,
            }
          }
          onPromptChange(event.target.value)
        }}
      />
      {refs.length || onAddFiles ? (
        <div className="ws-newspic-refs" aria-label="已添加素材">
          {refs.map(ref => (
            <span key={ref.id} className={`ws-newspic-ref${ref.parseError ? ' is-warn' : ''}`} title={ref.parseError || ''}>
              <em>{refLabel(ref)}</em>
              <span className="ws-newspic-ref-name">{ref.originalName || ref.id}</span>
              {onRemoveRef ? (
                <button type="button" aria-label={`移除 ${ref.originalName || ref.id}`} onClick={() => onRemoveRef(ref.id)}>×</button>
              ) : null}
            </span>
          ))}
          {onAddFiles ? (
            <label className={`ws-newspic-ref-add${uploading ? ' is-busy' : ''}`}>
              {uploading ? '上传中…' : '+ 添加素材'}
              <input
                type="file"
                multiple
                accept={ACCEPT}
                hidden
                disabled={uploading}
                onChange={event => {
                  const files = [...(event.target.files ?? [])]
                  event.target.value = ''
                  if (files.length) onAddFiles(files)
                }}
              />
            </label>
          ) : null}
        </div>
      ) : null}
      {extraSlot}
      {showSample && !prompt.trim() ? (
        <button type="button" className="ws-newspic-sample" onClick={() => onPromptChange(SAMPLE_PROMPT)}>
          试试示例：{SAMPLE_PROMPT}
        </button>
      ) : null}
      <div className="ws-newspic-controls">
        <div className="ws-newspic-meta">
          <label>
            <span>页数</span>
            <select value={pageCount} onChange={e => onPageCountChange(e.target.value)}>
              <option value="auto">自动（5–8 页）</option>
              <option value="6">6 页</option>
              <option value="8">8 页</option>
            </select>
          </label>
          <span className="ws-newspic-ratio">3:4 · 1080×1440</span>
          {saveState === 'saving' ? <span className="ws-muted">正在保存草稿…</span> : null}
          {saveState === 'saved' ? <span className="ws-muted">草稿已自动保存</span> : null}
          {saveState === 'error' ? (
            <span className="ws-warn">
              {saveError}
              <button type="button" className="ws-btn is-ghost" onClick={onRetrySave}>重试</button>
            </span>
          ) : null}
        </div>
        <div className="ws-newspic-actions">
          {actionsSlot ?? (
            <span className="ws-muted ws-small">
              {hasInput({ text: prompt, refs }) ? '草稿已就绪' : '先输入一句话或添加素材'}
            </span>
          )}
        </div>
      </div>
    </section>
  )
}
