// 富文本写剪贴板：先试 Web API，失败退回 Electron（桌面版 Obsidian 一定有）。
export async function writeClipboard(html, text) {
  try {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' }),
    })])
    return
  } catch {
    // 落到 Electron
  }
  // eslint-disable-next-line no-undef
  require('electron').clipboard.write({ html, text })
}

export async function writePlainText(text) {
  const value = String(text ?? '')
  if (!value) return false
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    // 落到 Electron
  }
  try {
    // eslint-disable-next-line no-undef
    require('electron').clipboard.writeText(value)
    return true
  } catch {
    return false
  }
}
