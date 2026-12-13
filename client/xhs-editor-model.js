const GRID_GAP = 28
const GRID_MAX_COLS = 3

// 大卡片网格：按可用宽度铺满，最多 3 列
export function fitGrid({ width, count }) {
  const cols = Math.min(GRID_MAX_COLS, Math.max(1, count))
  const raw = (width - (cols - 1) * GRID_GAP) / (cols * 1080)
  const zoom = Math.round(Math.max(0.14, Math.min(0.5, raw)) * 100) / 100
  return { cols, zoom, totalWidth: cols * Math.round(1080 * zoom) + (cols - 1) * GRID_GAP }
}

// Fit the original 1080 × 1440 artboard inside the stage, including fractional layouts.
export function fitPreview(width, height) {
  const unit = Math.max(0, Math.floor(Math.min(width / 3, height / 4)))
  return { width: unit * 3, height: unit * 4, zoom: unit / 360 }
}

export function hasSameAccountNewspic(run, mpAppId = '') {
  const saved = run?.wechatNewspic
  if (!saved?.mediaId) return false
  const cleanAppId = String(mpAppId ?? '').trim()
  if (cleanAppId && saved.appId) return saved.appId === cleanAppId
  if (typeof saved.sameAccount === 'boolean') return saved.sameAccount
  return !saved.appId
}

export function newspicMenuActionLabel(run, mpAppId = '') {
  return hasSameAccountNewspic(run, mpAppId) ? '更新公众号小绿书草稿' : '推送公众号小绿书草稿'
}
