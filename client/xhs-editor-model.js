import { deriveDraftKey } from './derive-draft-model.js'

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

export function newspicActionLabel(run, mpAppId = '') {
  return hasSameAccountNewspic(run, mpAppId) ? '更新贴图' : '推送贴图'
}

export function newspicGuide(article, mpAppId, drafts = {}) {
  if (article.newspicJob?.status === 'running') return ['正在推送贴图', '查看推送进度']
  if (article.xhsJob) return ['正在制作贴图', '查看图卡生成进度']
  const record = article.derivatives?.find(item => item.platform === 'xhs')
  const runs = article.xhsRuns ?? []
  const run = runs.find(item => item.id === record?.id) ?? runs.find(item => item.active) ?? record ?? runs.at(-1)
  if (!run) return ['把这篇文章做成贴图', 'AI 提炼正文，生成公众号图卡']
  const local = drafts[deriveDraftKey(article.id, 'xhs', run.id)]
  const count = local?.payload?.cards?.length ?? run.cardCount ?? run.payload?.cards?.length ?? 0
  const stats = `${count} 张图卡 · ${runs.length || 1} 套版本`
  if (record?.stale || run.stale) return ['母稿已更新', '查看贴图，按最新正文生成新版']
  if (local) return ['继续编辑贴图', `${count} 张图卡 · 有未保存修改`]
  if (hasSameAccountNewspic(run, mpAppId)) return ['查看贴图', '曾推送至公众号草稿箱，可更新']
  return ['继续编辑贴图', stats]
}
