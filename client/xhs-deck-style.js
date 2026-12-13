import { normalizeVisualMatch } from '../src/xhs-visual-match.js'

const labels = {
  titleFont:'标题字体', titleSize:'标题字号', titleWeight:'标题字重',
  bodyFont:'正文字体', bodySize:'正文字号', bodyWeight:'正文字重',
  header:'页眉', footer:'页脚', folio:'页码', width:'版心宽度', accent:'强调色',
  titleColor:'标题颜色', bodyColor:'正文颜色', paper:'底色', left:'标题左距', foot:'页脚底距', illustration:'插画形式',
}
const tolerance = { titleSize:9, bodySize:4, titleWeight:150, bodyWeight:150, left:36, foot:36, width:64 }

export function displayStyle(key, value) {
  if (typeof value === 'boolean') return value ? '有' : '缺失'
  if (key.endsWith('Font')) return value.split(',')[0].replace(/["']/g, '').trim()
  if (key.endsWith('Size') || key === 'left' || key === 'foot' || key === 'width') return value + 'px'
  return String(value)
}

function close(key, a, b) {
  if (key.endsWith('Font')) return displayStyle(key,a).toLowerCase() === displayStyle(key,b).toLowerCase()
  if (key in tolerance) return Math.abs(a-b) < tolerance[key]
  if (/^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b)) {
    const delta = i => parseInt(a.slice(i,i+2),16) - parseInt(b.slice(i,i+2),16)
    return Math.hypot(delta(1),delta(3),delta(5)) < (key === 'paper' ? 52 : 76)
  }
  return a === b
}

// Use an actual observed value from a tight majority, never average two competing styles.
function comparable(visual,key) {
  // Compare the role's base size, not the larger/smaller local fitting result.
  const value = key === 'bodySize' ? visual.bodyBase ?? visual.bodySize : visual[key]
  return typeof value === 'number' && !Number.isFinite(value) ? undefined : value
}

function consensus(rows, key) {
  const values = rows.map(r => comparable(r.visual,key)).filter(v => v != null)
  const min = Math.max(3, Math.ceil(values.length * .7))
  if (values.length < min) return
  const scores = values.map(value => {
    const peers = values.filter(v => close(key,value,v))
    return { value, count:peers.length, cost:typeof value === 'number' ? peers.reduce((n,v) => n + Math.abs(value-v),0) : 0 }
  })
  scores.sort((a,b) => b.count-a.count || a.cost-b.cost)
  if (scores[0].count >= min) return scores[0].value
}

export function compareDeckStyles(rows, reference = null) {
  const selected = rows.find(row => row.index === reference)
  const standard = {}
  for (const key of Object.keys(labels)) {
    const value = selected ? comparable(selected.visual,key) : consensus(rows,key)
    if (value != null) standard[key] = value
  }
  const pages = rows.map(row => {
    const changes = [], proposed = {}
    for (const [key, target] of Object.entries(standard)) {
      const value = comparable(row.visual,key)
      if (value == null || close(key,value,target)) continue
      // Extra artwork is not itself an error.
      if (key === 'illustration' && target === '无大幅插画') continue
      const locked = row.visual.locked?.includes(key)
      if (target === false) continue
      if (!locked) proposed[key] = key.endsWith('Size') ? Math.round(target) : target
      changes.push({ key, label:labels[key], from:displayStyle(key,value), to:displayStyle(key,target), locked })
    }
    return { ...row, changes, match:normalizeVisualMatch(proposed) }
  })
  return { standard, pages, reference:selected?.index ?? null }
}

export function applyDeckMatches(cards, pages, reset = false) {
  const byIndex = new Map(pages.map(row => [row.index, row.match]))
  return cards.map((card,index) => {
    if (!byIndex.has(index)) return card
    if (reset) {
      const next = { ...card }
      delete next.visualMatch
      return next
    }
    const patch = normalizeVisualMatch(byIndex.get(index))
    return patch ? { ...card, visualMatch:{ ...card.visualMatch, ...patch } } : card
  })
}
