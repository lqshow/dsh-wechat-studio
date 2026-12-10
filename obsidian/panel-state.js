// 预览面板的状态判断与动作快照（纯逻辑，可在 Node 下测）。
import { convertNote } from './convert.js'

export function panelState({ file, source }) {
  if (!file || file.extension !== 'md') return { mode: 'unsupported', message: '请打开一篇 Markdown 笔记' }
  if (!convertNote(source ?? '', () => null).markdown.trim()) return { mode: 'empty', message: '这篇笔记还没有正文' }
  return { mode: 'ready' }
}

/** 动作发起时固定文件：之后读写都用这个 file，不再看当前活动笔记。 */
export async function snapshotAction(file, run) {
  if (!file) return undefined
  return run(file)
}

/** 只有 ready 的 Markdown 笔记能改版式（否则可能对 PDF 调 processFrontMatter）。 */
export const prefsEditable = (state, file) => state?.mode === 'ready' && file?.extension === 'md'

export const errorState = err => ({ mode: 'error', message: `预览出错：${err?.message ?? err}` })
