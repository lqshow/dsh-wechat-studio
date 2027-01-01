// 生图已完成但没下载回来时，「重新下载」链接的大致失效时间（#52）。
export function formatRecoveryDeadline(slots, now = new Date()) {
  const times = (slots ?? []).map(slot => Date.parse(slot?.expiresAt)).filter(Number.isFinite)
  if (!times.length) return '稍后'
  const at = new Date(Math.min(...times))
  const sameDay = at.toDateString() === now.toDateString()
  return at.toLocaleString('zh-CN', sameDay
    ? { hour: '2-digit', minute: '2-digit', hour12: false }
    : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}
