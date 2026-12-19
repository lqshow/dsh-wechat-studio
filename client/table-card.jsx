// 公众号高级表格：稿面实时展示 + 一键复制富文本 + 画廊舞台式可视化编辑弹窗。
import React from 'react'
import {
  formatTableCardMarkdown,
  isModalEditableTable,
  isTableCardText,
  parsePastedTable,
  parseTableCardBlock,
  renderTableCardHtml,
  resolveEffectiveTableStyle,
  TABLE_CARD_STYLES,
  TABLE_LIMITS,
} from '../src/table-card.js'
import { copyRichText } from './state.js'

export {
  formatTableCardMarkdown,
  isModalEditableTable,
  isTableCardText,
  parsePastedTable,
  parseTableCardBlock,
}

function themeOf(layoutStyle, palette) {
  return {
    st: layoutStyle || 'std',
    main: palette?.main || '#C9643E',
    soft: palette?.soft || '#FCF6F2',
    tint: palette?.tint || '#F7E3D5',
    line: palette?.line || '#DAB196',
    mark: palette?.mark || '#FCE7A6',
  }
}

export function TableCardBlock({ text, layoutStyle, palette, onEdit, onEditSource }) {
  const table = React.useMemo(() => parseTableCardBlock(text), [text])
  const theme = React.useMemo(() => themeOf(layoutStyle, palette), [layoutStyle, palette])
  const effectiveStyle = React.useMemo(
    () => (table ? resolveEffectiveTableStyle(table, layoutStyle) : 'warm'),
    [table, layoutStyle],
  )
  const html = React.useMemo(() => (table ? renderTableCardHtml(table, theme) : ''), [table, theme])
  if (!table) return null
  const styleMeta = TABLE_CARD_STYLES.find(item => item.id === effectiveStyle) ?? TABLE_CARD_STYLES[0]
  const editable = isModalEditableTable(table)
  const darkStage = ['dark', 'noir'].includes(layoutStyle) || effectiveStyle === 'noir'

  return (
    <div className="ws-paper-table">
      <div className="ws-paper-table-bar">
        <span className="ws-tag">
          表格 · {styleMeta.name}{!table.explicitStyle ? '（默认）' : ''}
        </span>
        <div className="ws-paper-table-actions">
          <button
            type="button"
            className="ws-link"
            onClick={event => {
              event.stopPropagation()
              void copyRichText(html, '已复制表格富文本，可直接贴进公众号编辑器')
            }}
          >
            复制表格
          </button>
          {onEdit ? (
            <button
              type="button"
              className="ws-link"
              disabled={!editable.ok}
              title={editable.ok ? '打开可视化表格编辑与装裱弹窗' : editable.reason}
              onClick={event => {
                event.stopPropagation()
                if (editable.ok) onEdit()
              }}
            >
              编辑表格
            </button>
          ) : null}
          {onEditSource ? (
            <button
              type="button"
              className="ws-link"
              title="切换为原始 Markdown 源码编辑"
              onClick={event => {
                event.stopPropagation()
                onEditSource()
              }}
            >
              源码
            </button>
          ) : null}
        </div>
      </div>
      <div
        className={`ws-paper-table-stage${darkStage ? ' is-dark' : ''}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  )
}
