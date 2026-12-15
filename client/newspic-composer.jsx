import React from 'react'
import { hasInput } from './newspic-home-model.js'

const SAMPLE_PROMPT = '把「新手 3 步跑通 n8n 自动化」拆成 6 页公众号贴图，每页一个核心动作'

export function NewspicComposer({
  prompt,
  onPromptChange,
  refs = [],
  style,
  onStyleChange,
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
      {extraSlot}
      {showSample && !prompt.trim() ? (
        <button type="button" className="ws-newspic-sample" onClick={() => onPromptChange(SAMPLE_PROMPT)}>
          试试示例：{SAMPLE_PROMPT}
        </button>
      ) : null}
      <div className="ws-newspic-controls">
        <div className="ws-newspic-meta">
          <label>
            <span>风格</span>
            <select value={style} onChange={e => onStyleChange(e.target.value)}>
              <option value="auto">智能匹配</option>
              <option value="ink">青绿山水</option>
              <option value="magazine">独立杂志</option>
            </select>
          </label>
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
