// 公众号与独立视频作品共用的内容合规、商单校验、锁定事实完整性与可审计豁免引擎。
// 零 node: / DOM 依赖，确保服务端、CLI、Chrome MV3 扩展与浏览器环境均可直接打包运行。
import { createQaWaiver } from './video-work-model.js'

export const DEFAULT_COMPLIANCE_WORDS = {
  share: ['转发抽奖', '转发到朋友圈', '分享到朋友圈', '集赞领', '点击在看领', '点在看领', '不转不是', '转给身边'],
  extreme: ['全网第一', '全网最低', '绝对有效', '100%有效', '根治', '包治百病', '国家级', '最高级'],
}

export const SCOPE_QUALIFIERS = Object.freeze([
  '实测',
  '本次',
  '这次',
  '个人',
  '默认参数',
  '默认配置',
  '样本',
  '内测',
  '测试环境',
  '个人环境',
  '作者',
  '自己',
  '小样本',
  '特定条件',
  '仅在',
  '单次',
  '我',
])

export const UNIVERSAL_CLAIM_MARKERS = Object.freeze([
  '普遍',
  '行业',
  '全网',
  '所有',
  '稳定达到',
  '高达',
  '绝对',
  '100%',
  '100％',
  '百分之百',
  '百分百',
  '永远',
  '必然',
  '全部',
  '通杀',
  '碾压',
])

const URL_LIKE_ENTRY_RE = /(?:https?:\/\/|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}\/)/i
const BARE_URL_RE = /https?:\/\/[^\s<>"'`）)】》」』，。！？；：、]+/gi
const MD_LINK_URL_RE = /\[[^\]]+\]\(<?(https?:\/\/[^)\s>]+)>?(?:\s+"[^"]*")?\)/gi

// FIPS 180-4 SHA-256 constants (zero node:crypto dependency for MV3 Chrome compatibility)
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
])

const TEXT_ENCODER = new TextEncoder()

function rotr(value, bits) {
  return (value >>> bits) | (value << (32 - bits))
}

/**
 * 纯 JS 同步 SHA-256（FIPS 180-4），返回 64 位小写十六进制摘要。
 * @param {string} input
 * @returns {string}
 */
export function sha256Hex(input) {
  const bytes = TEXT_ENCODER.encode(String(input ?? ''))
  const len = bytes.length
  const totalLen = ((len + 9 + 63) >> 6) << 6
  const padded = new Uint8Array(totalLen)
  padded.set(bytes)
  padded[len] = 0x80

  const view = new DataView(padded.buffer)
  const bitLen = len * 8
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(totalLen - 4, bitLen >>> 0, false)

  let h0 = SHA256_INIT[0]
  let h1 = SHA256_INIT[1]
  let h2 = SHA256_INIT[2]
  let h3 = SHA256_INIT[3]
  let h4 = SHA256_INIT[4]
  let h5 = SHA256_INIT[5]
  let h6 = SHA256_INIT[6]
  let h7 = SHA256_INIT[7]

  const w = new Uint32Array(64)

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ ((~e) & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map(v => (v >>> 0).toString(16).padStart(8, '0'))
    .join('')
}

function canonicalizeJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeJson).join(',')}]`
  }
  const keys = Object.keys(value).sort()
  const entries = []
  for (const key of keys) {
    if (value[key] === undefined) continue
    entries.push(`${JSON.stringify(key)}:${canonicalizeJson(value[key])}`)
  }
  return `{${entries.join(',')}}`
}

function normalizeList(list) {
  return [...new Set(
    (Array.isArray(list) ? list : [])
      .map(s => String(s ?? '').trim())
      .filter(Boolean),
  )]
}

function stripFixedLines(text, fixedLines) {
  if (!fixedLines.length) return String(text ?? '')
  return String(text ?? '')
    .split('\n')
    .filter(line => !fixedLines.some(needle => line.includes(needle)))
    .join('\n')
}

function defaultBuiltinWords() {
  return [...DEFAULT_COMPLIANCE_WORDS.share, ...DEFAULT_COMPLIANCE_WORDS.extreme]
}

/**
 * 扫描文本中的内置合规提醒词与用户自定义提醒词（跳过 fixedLines）。
 * @param {string} text
 * @param {{ builtinWords?: string[], customWords?: string[], fixedLines?: string[] }} [options]
 * @returns {{ builtinHits: string[], customHits: string[] }}
 */
export function findComplianceHits(text, { builtinWords, customWords, fixedLines } = {}) {
  const normalizedFixed = (Array.isArray(fixedLines) ? fixedLines : [])
    .map(s => String(s ?? '').trim())
    .filter(Boolean)
  const checkText = stripFixedLines(text, normalizedFixed)
  const builtins = builtinWords === undefined ? defaultBuiltinWords() : normalizeList(builtinWords)
  const customs = normalizeList(customWords)

  return {
    builtinHits: builtins.filter(word => checkText.includes(word)),
    customHits: customs.filter(word => checkText.includes(word)),
  }
}

/**
 * 扫描可见文本及真实链接中命中的商单禁忌红线（大小写不敏感）。
 * @param {string} text
 * @param {string[]} links
 * @param {string[]} tabooWords
 * @returns {string[]}
 */
export function findSponsoredTabooHits(text, links, tabooWords) {
  const normalizedTaboo = normalizeList(tabooWords)
  if (!normalizedTaboo.length) return []
  const visibleLower = String(text ?? '').toLowerCase()
  const linksLower = (Array.isArray(links) ? links : []).map(u => String(u ?? '').toLowerCase())
  return normalizedTaboo.filter(word => {
    const lower = word.toLowerCase()
    return visibleLower.includes(lower) || linksLower.some(u => u.includes(lower))
  })
}

/**
 * 核对商单必带信息（URL 片段查真实链接 + 可见正文，普通文本仅查可见正文，大小写不敏感），返回缺失项列表。
 * @param {string} corpusText
 * @param {string[]} links
 * @param {string[]} mustInclude
 * @returns {string[]}
 */
export function findMissingSponsoredMustInclude(corpusText, links, mustInclude) {
  const normalizedMust = normalizeList(mustInclude)
  if (!normalizedMust.length) return []
  const fullVisibleLower = String(corpusText ?? '').toLowerCase()
  const allLinksLower = (Array.isArray(links) ? links : []).map(u => String(u ?? '').toLowerCase())
  const missing = []
  for (const entry of normalizedMust) {
    const needle = entry.toLowerCase()
    const matched = URL_LIKE_ENTRY_RE.test(entry)
      ? (fullVisibleLower.includes(needle) || allLinksLower.some(u => u.includes(needle)))
      : fullVisibleLower.includes(needle)
    if (!matched) missing.push(entry)
  }
  return missing
}

function extractTextUrls(text) {
  const raw = String(text ?? '')
  if (!raw) return []
  const seen = new Set()
  const urls = []
  const push = candidate => {
    let clean = String(candidate ?? '').trim()
    while (clean.length && /[.,;:!?'"，。！？；：、》」』】）]/.test(clean.at(-1))) {
      clean = clean.slice(0, -1)
    }
    if (clean && /^https?:\/\//i.test(clean) && !seen.has(clean)) {
      seen.add(clean)
      urls.push(clean)
    }
  }
  const withoutMd = raw.replace(MD_LINK_URL_RE, (_, url) => {
    push(url)
    return ' '
  })
  for (const m of withoutMd.matchAll(BARE_URL_RE)) {
    push(m[0])
  }
  return urls
}

const TECHNICAL_PROP_KEYS = new Set([
  'hookStyle', 'surface', 'variant', 'mediaRef', 'assetId', 'assetIds',
  'kind', 'tone', 'accent', 'color', 'bg1', 'bg2', 'ink', 'stripe',
  'top', 'left', 'right', 'rim', 'slashLeft', 'showStamp', 'hero',
])
const HEX_COLOR_VALUE_RE = /^#[0-9a-f]{3,8}$/i

function extractPropsText(props) {
  if (!props || typeof props !== 'object') return []
  const out = []
  const walk = value => {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed) out.push(trimmed)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value).sort()) {
        walk(value[key])
      }
    }
  }
  walk(props)
  return out
}

function extractVisiblePropsText(props) {
  if (!props || typeof props !== 'object') return []
  const out = []
  const walk = (value, keyName = '') => {
    if (keyName && TECHNICAL_PROP_KEYS.has(keyName)) return
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed && !HEX_COLOR_VALUE_RE.test(trimmed)) out.push(trimmed)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, '')
      return
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value).sort()) {
        walk(value[key], key)
      }
    }
  }
  walk(props, '')
  return out
}

function normalizeFactFingerprint(fact) {
  return {
    id: String(fact?.id ?? ''),
    claim: String(fact?.claim ?? ''),
    scopeCondition: String(fact?.scopeCondition ?? ''),
    sourceQuote: String(fact?.sourceQuote ?? ''),
    locked: Boolean(fact?.locked),
  }
}

function sceneFingerprint(scene, factById) {
  if (!scene || typeof scene !== 'object') return null
  const factIds = Array.isArray(scene.factIds) ? scene.factIds.map(String) : []
  const refFacts = factIds
    .map(id => factById.get(id))
    .filter(Boolean)
    .map(normalizeFactFingerprint)
  const lines = Array.isArray(scene.lines)
    ? scene.lines.map(line => ({
      id: String(line?.id ?? ''),
      text: String(line?.text ?? ''),
      ttsText: line?.ttsText == null ? null : String(line.ttsText),
    }))
    : []
  return {
    id: String(scene.id ?? ''),
    headline: String(scene.headline ?? ''),
    narration: typeof scene.narration === 'string' ? scene.narration : null,
    propsText: extractPropsText(scene.props),
    propsCanonical: scene.props && typeof scene.props === 'object' ? canonicalizeJson(scene.props) : null,
    lines,
    factIds,
    facts: refFacts,
  }
}

/**
 * 计算豁免目标内容的确定性 SHA-256 摘要：
 * - 场景级豁免（sceneId 非空）：绑定该场景的 headline、口播/字幕文案、props 文本与所引用 facts；
 * - 作品级豁免（sceneId 为 null）：绑定全作品标题、全部场景文本与全部 facts。
 * @param {{ ruleId: string, sceneId?: string | null, work: object }} input
 * @returns {string}
 */
export function computeWaiverTargetHash({ ruleId, sceneId = null, work } = {}) {
  const cleanRuleId = String(ruleId ?? '').trim()
  const cleanSceneId = typeof sceneId === 'string' && sceneId.trim() ? sceneId.trim() : null
  const facts = Array.isArray(work?.facts) ? work.facts : []
  const scenes = Array.isArray(work?.scenes) ? work.scenes : []
  const factById = new Map(facts.map(f => [String(f?.id ?? ''), f]))

  const payload = cleanSceneId
    ? {
      v: 1,
      scope: 'scene',
      ruleId: cleanRuleId,
      sceneId: cleanSceneId,
      scene: sceneFingerprint(scenes.find(s => s?.id === cleanSceneId) ?? null, factById),
    }
    : {
      v: 1,
      scope: 'work',
      ruleId: cleanRuleId,
      title: String(work?.title ?? ''),
      scenes: scenes.map(s => sceneFingerprint(s, factById)),
      facts: facts.map(normalizeFactFingerprint),
    }

  return sha256Hex(canonicalizeJson(payload))
}

/**
 * 构造可持久化的可审计豁免记录（QaWaiver），强制要求非空 reason，并绑定当前内容的 targetHash。
 * @param {{ ruleId: string, sceneId?: string | null, matchedText: string, reason: string, work: object, id?: string, createdAt?: string }} input
 */
export function createWaiverRecord({ ruleId, sceneId = null, matchedText, reason, work, id, createdAt } = {}) {
  const cleanRuleId = String(ruleId ?? '').trim()
  if (!cleanRuleId) {
    throw Object.assign(new Error('创建豁免记录时 ruleId 不能为空。'), { status: 400 })
  }
  const cleanReason = String(reason ?? '').trim()
  if (!cleanReason) {
    throw Object.assign(new Error('创建豁免记录必须填写非空理由（reason）。'), { status: 400 })
  }
  const cleanSceneId = typeof sceneId === 'string' && sceneId.trim() ? sceneId.trim() : null
  const targetHash = computeWaiverTargetHash({ ruleId: cleanRuleId, sceneId: cleanSceneId, work })
  return createQaWaiver({
    id,
    ruleId: cleanRuleId,
    sceneId: cleanSceneId,
    matchedText: String(matchedText ?? ''),
    reason: cleanReason,
    createdAt,
    targetHash,
  })
}

// --- 锁定事实完整性校验（数字漂移 + 范围泛化）---

const CN_DIGIT = Object.freeze({
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
})

const CN_SMALL_UNIT = Object.freeze({
  十: 10,
  百: 100,
  千: 1000,
})

const CN_NON_NUMERIC_IDIOMS_RE = /(?<![零〇一二两三四五六七八九十百千万亿])(?:一般|一定|一起|一直|一样|一下|一切|一致|一贯|一再|一味|一概|一律|一面|一边|一开始|一方面|一点(?![零〇一二三四五六七八九]))|统一|唯一|单一|(?<![零〇一二两三四五六七八九十百千万亿])十分(?!钟|之)|十足|(?<![零〇一二两三四五六七八九十百])千万|(?<![零〇一二两三四五六七八九十百千])万一(?![十百千])|(?<![零〇一二两三四五六七八九十百千])万分|百般|千方百计/g

function parseChineseInteger(raw) {
  const str = String(raw ?? '').trim()
  if (!str) return null
  if (/^\d+(?:\.\d+)?$/.test(str)) return Number(str)
  let yiTotal = 0
  let wanTotal = 0
  let section = 0
  let number = 0
  let seenAny = false

  for (const ch of str) {
    if (Object.hasOwn(CN_DIGIT, ch)) {
      number = CN_DIGIT[ch]
      seenAny = true
    } else if (Object.hasOwn(CN_SMALL_UNIT, ch)) {
      const unit = CN_SMALL_UNIT[ch]
      if (number === 0) number = 1
      section += number * unit
      number = 0
      seenAny = true
    } else if (ch === '万') {
      const val = (section + number) || 1
      wanTotal += val * 1e4
      section = 0
      number = 0
      seenAny = true
    } else if (ch === '亿') {
      const val = (wanTotal + section + number) || 1
      yiTotal += val * 1e8
      wanTotal = 0
      section = 0
      number = 0
      seenAny = true
    } else {
      return null
    }
  }
  if (!seenAny) return null
  return yiTotal + wanTotal + section + number
}

function parseChineseNumber(raw) {
  const str = String(raw ?? '').trim()
  if (!str) return null
  const dotIdx = str.indexOf('点')
  if (dotIdx !== -1) {
    const intPart = parseChineseInteger(str.slice(0, dotIdx))
    const fracRaw = str.slice(dotIdx + 1)
    if (intPart === null || !fracRaw) return null
    let fracDigits = ''
    for (const ch of fracRaw) {
      if (!Object.hasOwn(CN_DIGIT, ch)) return null
      fracDigits += String(CN_DIGIT[ch])
    }
    return Number(`${intPart}.${fracDigits}`)
  }
  return parseChineseInteger(str)
}

function formatCanonicalNumber(value) {
  if (!Number.isFinite(value)) return null
  return String(Number(value.toFixed(6)))
}

const ARABIC_UNIT_SUFFIX_RE = /^(?:ms|s|min|h|hr|hz|fps|px|kb|mb|gb|tb|k|m|b|g|t|x)(?![a-z0-9_])/i
const CN_SCALE_MAP = Object.freeze({ 千: 1e3, 万: 1e4, 亿: 1e8, 万亿: 1e12 })

function extractNumericTokens(text) {
  const tokens = new Set()
  let work = String(text ?? '').replace(CN_NON_NUMERIC_IDIOMS_RE, ' ')

  // 1. 中文百分数：百分之七十 / 百分之 70 / 百分之百 / 百分百
  work = work.replace(/百分百/g, () => {
    tokens.add('percent:100')
    return ' '
  })
  work = work.replace(/百分之\s*([零〇一二两三四五六七八九十百千万点\d.]+)/g, (_, body) => {
    const val = /^\d+(?:\.\d+)?$/.test(body) ? Number(body) : parseChineseNumber(body)
    const fmt = formatCanonicalNumber(val)
    if (fmt !== null) tokens.add(`percent:${fmt}`)
    return ' '
  })

  // 2. 中文「成」比例：七成 / 九成五（排除「这一成功 / 成果 / 成绩 / 成本 / 成员 / 成为」等非比例词组）
  work = work.replace(
    /(?<![第这那每某另统唯单])([一二两三四五六七八九])成(?:([一二三四五六七八九])|(?![功果绩本为熟立长交型品套就分语因像片名]|不变|员(?!工)))/g,
    (_, d1, d2) => {
      const val = CN_DIGIT[d1] * 10 + (d2 ? CN_DIGIT[d2] : 0)
      tokens.add(`percent:${val}`)
      return ' '
    },
  )

  // 3. 阿拉伯数字（整数、千分位、小数、百分比与量级单位）
  const arabicRe = /(?<![A-Za-z0-9_])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(万亿|亿|万|千)?\s*(%|％)?/g
  for (const match of work.matchAll(arabicRe)) {
    const idx = match.index
    // 排除型号连字符后的版本号，如 GPT-4 / Claude-3.5
    if (idx >= 2 && work[idx - 1] === '-' && /[A-Za-z]/.test(work[idx - 2])) continue
    const endIdx = idx + match[0].length
    const trailing = work.slice(endIdx)
    // 若数字后紧跟未知英文字母后缀（如 4o），视为型号而非指标数字
    if (/^[A-Za-z]/.test(trailing) && !ARABIC_UNIT_SUFFIX_RE.test(trailing)) continue

    const base = Number(match[1].replace(/,/g, ''))
    if (!Number.isFinite(base)) continue
    const scale = match[2] ? CN_SCALE_MAP[match[2]] : 1
    const value = base * scale
    const fmt = formatCanonicalNumber(value)
    if (fmt === null) continue
    tokens.add(match[3] ? `percent:${fmt}` : `num:${fmt}`)
  }

  // 4. 中文小数：三点五 / 一点五 / 二十一点五 / 二点七万亿
  work = work.replace(
    /([零〇一二两三四五六七八九十百千]+)点([零〇一二三四五六七八九]+)(万亿|亿|万|千)?/g,
    (_, intRaw, fracRaw, scaleRaw) => {
      const base = parseChineseNumber(`${intRaw}点${fracRaw}`)
      const scale = scaleRaw ? CN_SCALE_MAP[scaleRaw] : 1
      const fmt = base === null ? null : formatCanonicalNumber(base * scale)
      if (fmt !== null) tokens.add(`num:${fmt}`)
      return ' '
    },
  )

  // 5. 多字中文整数（十二、二十五、十万、十五万、十二亿、一万亿、一千万、两亿三千万、一万一千等）
  work = work.replace(
    /(?:[一二两三四五六七八九][十百千万亿][零〇一二两三四五六七八九十百千万亿]*|十[一二三四五六七八九百千万亿][零〇一二两三四五六七八九十百千万亿]*)/g,
    raw => {
      const val = parseChineseInteger(raw)
      const fmt = formatCanonicalNumber(val)
      if (fmt !== null) tokens.add(`num:${fmt}`)
      return ' '
    },
  )

  // 6. 带量词的单字中文数字（十次、七次、三倍、一次等）
  const cnQuantifiedRe = /([二两三四五六七八九十])(?=[次个条项款家倍分秒毫秒小时天周月年元块人名位张页步轮组批份台核卡帧级档版])|([一])(?=[次倍秒毫秒分钟小时天周月年元块帧万亿千百])/g
  for (const match of work.matchAll(cnQuantifiedRe)) {
    const ch = match[1] || match[2]
    const val = parseChineseInteger(ch)
    const fmt = formatCanonicalNumber(val)
    if (fmt !== null) tokens.add(`num:${fmt}`)
  }

  return tokens
}

function getSceneCheckTexts(scene) {
  const headlineText = typeof scene?.headline === 'string' ? scene.headline.trim() : ''
  const narrationParts = []
  const spokenNarrationParts = []
  let hasDistinctTts = false

  if (typeof scene?.narration === 'string' && scene.narration.trim()) {
    narrationParts.push(scene.narration.trim())
    spokenNarrationParts.push(scene.narration.trim())
  }
  if (Array.isArray(scene?.lines)) {
    for (const line of scene.lines) {
      const text = typeof line?.text === 'string' ? line.text.trim() : ''
      const tts = typeof line?.ttsText === 'string' ? line.ttsText.trim() : ''
      if (text) narrationParts.push(text)
      else if (tts) narrationParts.push(tts)

      if (tts && tts !== text) {
        hasDistinctTts = true
        spokenNarrationParts.push(tts)
      } else if (text) {
        spokenNarrationParts.push(text)
      }
    }
  }

  const visiblePropEntries = extractVisiblePropsText(scene?.props)
  const propsText = visiblePropEntries.join('\n')
  const narrationText = narrationParts.join('\n')
  const spokenNarrationText = hasDistinctTts ? spokenNarrationParts.join('\n') : null
  const actualText = narrationText
    ? [headlineText, narrationText].filter(Boolean).join('\n')
    : [headlineText, propsText].filter(Boolean).join('\n')
  const visualAndNarrationText = [headlineText, propsText, narrationText].filter(Boolean).join('\n')
  const spokenText = hasDistinctTts ? [headlineText, spokenNarrationText].filter(Boolean).join('\n') : null

  return {
    headlineText,
    visiblePropEntries,
    propsText,
    narrationText,
    spokenNarrationText,
    actualText,
    visualAndNarrationText,
    spokenText,
  }
}

function hasAnyMissingToken(expectedSet, actualSet) {
  for (const token of expectedSet) {
    if (!actualSet.has(token)) return true
  }
  return false
}

function hasCustomScopeMatch(scopeCondition, sceneText) {
  const trimmed = String(scopeCondition ?? '').trim()
  if (!trimmed) return false
  if (sceneText.includes(trimmed)) return true
  // 提取 2 字以上非纯数字关键词作为自定义环境限定匹配
  const phrases = trimmed.match(/[\u4e00-\u9fa5]{2,}|[A-Za-z][A-Za-z0-9._-]{1,}/g) ?? []
  return phrases.some(p => sceneText.includes(p))
}

function isChannelScopeGeneralized(channelText, { sourceQuote, scopeCondition, presetQualifiersInFact }) {
  if (!channelText) return false
  const introducedUniversal = UNIVERSAL_CLAIM_MARKERS.filter(
    marker => channelText.includes(marker) && !sourceQuote.includes(marker),
  )
  if (introducedUniversal.length === 0) return false
  const keepsPresetQualifier = SCOPE_QUALIFIERS.some(q => channelText.includes(q))
  const keepsCustomQualifier = presetQualifiersInFact.length === 0
    && hasCustomScopeMatch(scopeCondition, channelText)
  return !keepsPresetQualifier && !keepsCustomQualifier
}

/**
 * 校验所有锁定事实（fact.locked === true）在关联场景中的数字一致性与范围限定完整性。
 * @param {Array<object>} facts
 * @param {Array<object>} scenes
 * @returns {Array<{ factId: string, sceneId: string, kind: 'number-drift' | 'scope-generalized', sourceQuote: string, scopeCondition: string, actualText: string, severity: 'block' }>}
 */
export function checkLockedFactIntegrity(facts, scenes) {
  const factList = Array.isArray(facts) ? facts : []
  const sceneList = Array.isArray(scenes) ? scenes : []
  const lockedFactById = new Map()
  for (const fact of factList) {
    if (fact && fact.locked === true && fact.id) {
      lockedFactById.set(String(fact.id), fact)
    }
  }
  if (lockedFactById.size === 0) return []

  const issues = []

  for (const scene of sceneList) {
    if (!scene || !Array.isArray(scene.factIds) || !scene.factIds.length) continue
    const {
      headlineText,
      visiblePropEntries,
      narrationText,
      spokenNarrationText,
      actualText,
      visualAndNarrationText,
      spokenText,
    } = getSceneCheckTexts(scene)
    const sceneNums = extractNumericTokens(actualText)
    const spokenNums = spokenText ? extractNumericTokens(spokenText) : null

    for (const rawFactId of scene.factIds) {
      const fact = lockedFactById.get(String(rawFactId))
      if (!fact) continue

      const sourceQuote = String(fact.sourceQuote ?? '').trim()
      const scopeCondition = String(fact.scopeCondition ?? '').trim()
      const referenceQuote = sourceQuote || String(fact.claim ?? '').trim()

      // 1. 数字漂移检查（number-drift）
      const sourceNums = extractNumericTokens(referenceQuote)
      if (sourceNums.size > 0) {
        const visibleDrift = hasAnyMissingToken(sourceNums, sceneNums)
        const spokenDrift = spokenNums ? hasAnyMissingToken(sourceNums, spokenNums) : false
        if (visibleDrift || spokenDrift) {
          issues.push({
            factId: String(fact.id),
            sceneId: String(scene.id ?? ''),
            kind: 'number-drift',
            sourceQuote,
            scopeCondition,
            actualText: visibleDrift ? actualText : spokenText,
            severity: 'block',
          })
        }
      }

      // 2. 范围泛化检查（scope-generalized）：分别检查标题与口播/字幕通道，防止标题或口播单侧越界泛化
      const scopeBasis = `${scopeCondition}\n${sourceQuote}`
      const presetQualifiersInFact = SCOPE_QUALIFIERS.filter(q => scopeBasis.includes(q))
      const hasScopeInFact = presetQualifiersInFact.length > 0 || scopeCondition.length > 0
      if (hasScopeInFact) {
        const channels = [headlineText, ...visiblePropEntries, narrationText, spokenNarrationText].filter(Boolean)
        const generalizedChannel = channels.find(ch => isChannelScopeGeneralized(ch, {
          sourceQuote,
          scopeCondition,
          presetQualifiersInFact,
        }))
        if (generalizedChannel) {
          const fromProps = visiblePropEntries.includes(generalizedChannel)
          issues.push({
            factId: String(fact.id),
            sceneId: String(scene.id ?? ''),
            kind: 'scope-generalized',
            sourceQuote,
            scopeCondition,
            actualText: generalizedChannel === spokenNarrationText
              ? spokenText
              : (fromProps ? visualAndNarrationText : actualText),
            severity: 'block',
          })
        }
      }
    }
  }

  return issues
}

function collectSceneTabooTarget(scene) {
  const parts = []
  const links = []
  const pushText = value => {
    const s = String(value ?? '')
    if (!s) return
    parts.push(s)
    links.push(...extractTextUrls(s))
  }
  pushText(scene?.headline)
  pushText(scene?.narration)
  for (const p of extractPropsText(scene?.props)) pushText(p)
  if (Array.isArray(scene?.lines)) {
    for (const line of scene.lines) {
      pushText(line?.text)
      if (typeof line?.ttsText === 'string' && line.ttsText !== line?.text) {
        pushText(line.ttsText)
      }
    }
  }
  return { text: parts.join('\n'), links }
}

function findMatchingLineId(scene, word) {
  if (!Array.isArray(scene?.lines)) return null
  const lower = String(word ?? '').toLowerCase()
  for (const line of scene.lines) {
    const textLower = String(line?.text ?? '').toLowerCase()
    const ttsLower = String(line?.ttsText ?? '').toLowerCase()
    if (textLower.includes(lower) || ttsLower.includes(lower)) {
      return line?.id ?? null
    }
  }
  return null
}

/**
 * 评估独立视频作品的导出内容门禁：
 * - 商单禁忌、缺失必带信息（默认 block，可降级 warn）、锁定事实漂移/范围泛化进入 blockers；
 * - 广告极限词、诱导分享词、自定义提醒词永远只进入 warnings（附带 { sceneId, lineId }）；
 * - 仅当持久化 qaWaivers 中的 ruleId / sceneId / matchedText / 非空 reason / targetHash 全部精准匹配时才放行，
 *   否则自动归入 expiredWaivers 并维持阻断。
 * @param {object} work
 * @param {{ sponsoredBrief?: object | null, builtinWords?: string[], customWords?: string[], fixedLines?: string[], mustIncludeMode?: 'block' | 'warn' }} [options]
 */
export function evaluateVideoContentGate(
  work,
  {
    sponsoredBrief = undefined,
    builtinWords = undefined,
    customWords = [],
    fixedLines = [],
    mustIncludeMode = 'block',
  } = {},
) {
  const brief = sponsoredBrief !== undefined
    ? sponsoredBrief
    : (work?.brief && typeof work.brief === 'object' ? work.brief : null)
  const sponsoredPartner = String(brief?.partner ?? '').trim()
  const sponsoredTaboo = normalizeList(brief?.taboo)
  const sponsoredMustInclude = normalizeList(brief?.mustInclude)
  const scenes = Array.isArray(work?.scenes) ? work.scenes : []
  const facts = Array.isArray(work?.facts) ? work.facts : []
  const waivers = Array.isArray(work?.qaWaivers) ? work.qaWaivers : []

  const rawBlockers = []
  const warnings = []
  const notices = []

  const workCorpusParts = []
  const workLinks = []

  // 1. 作品标题：纳入全篇语料并检查商单禁忌
  const workTitle = String(work?.title ?? '').trim()
  if (workTitle) {
    workCorpusParts.push(workTitle)
    const titleLinks = extractTextUrls(workTitle)
    workLinks.push(...titleLinks)

    if (sponsoredTaboo.length) {
      const titleTabooHits = findSponsoredTabooHits(workTitle, titleLinks, sponsoredTaboo)
      if (titleTabooHits.length) {
        const targetHash = computeWaiverTargetHash({ ruleId: 'sponsored-taboo', sceneId: null, work })
        for (const word of titleTabooHits) {
          rawBlockers.push({
            ruleId: 'sponsored-taboo',
            severity: 'block',
            category: 'sponsored',
            sceneId: null,
            lineId: null,
            matchedText: word,
            title: `视频标题命中商单禁忌：${word}`,
            detail: sponsoredPartner
              ? `命中商单（${sponsoredPartner}）禁忌红线「${word}」，导出前需修改或登记带理由的豁免。`
              : `命中商单禁忌红线「${word}」，导出前需修改或登记带理由的豁免。`,
            targetHash,
          })
        }
      }
    }
  }

  // 2. 逐场景扫描：商单禁忌、合规/极限词提醒、口播/字幕差异提示
  for (const scene of scenes) {
    const sceneId = String(scene?.id ?? '')
    const { text: sceneText, links: sceneLinks } = collectSceneTabooTarget(scene)
    if (sceneText) workCorpusParts.push(sceneText)
    if (sceneLinks.length) workLinks.push(...sceneLinks)

    // 2a. 商单禁忌红线（默认阻断视频导出）
    if (sponsoredTaboo.length) {
      const tabooHits = findSponsoredTabooHits(sceneText, sceneLinks, sponsoredTaboo)
      if (tabooHits.length) {
        const targetHash = computeWaiverTargetHash({ ruleId: 'sponsored-taboo', sceneId, work })
        for (const word of tabooHits) {
          rawBlockers.push({
            ruleId: 'sponsored-taboo',
            severity: 'block',
            category: 'sponsored',
            sceneId,
            lineId: findMatchingLineId(scene, word),
            matchedText: word,
            title: `场景 ${sceneId} 命中商单禁忌：${word}`,
            detail: sponsoredPartner
              ? `命中商单（${sponsoredPartner}）禁忌红线「${word}」，导出前需修改或登记带理由的豁免。`
              : `命中商单禁忌红线「${word}」，导出前需修改或登记带理由的豁免。`,
            targetHash,
          })
        }
      }
    }

    // 2b. 广告极限词 / 诱导分享词 / 自定义词（永远只报 warn，附带精确 { sceneId, lineId }）
    const seenSceneLevelCompliance = new Set()
    const pushComplianceWarnings = (text, lineId) => {
      if (!text) return
      const { builtinHits, customHits } = findComplianceHits(text, { builtinWords, customWords, fixedLines })
      for (const word of builtinHits) {
        if (lineId === null) {
          const dedupKey = `compliance-word:${word}`
          if (seenSceneLevelCompliance.has(dedupKey)) continue
          seenSceneLevelCompliance.add(dedupKey)
        }
        warnings.push({
          ruleId: 'compliance-word',
          severity: 'warn',
          category: 'compliance',
          sceneId,
          lineId,
          matchedText: word,
          title: `场景 ${sceneId} 命中广告/合规提醒词：${word}`,
          detail: '可能触发广告极限词或诱导分享审核，仅供人工复核，不阻断导出。',
        })
      }
      for (const word of customHits) {
        if (lineId === null) {
          const dedupKey = `custom-banned-word:${word}`
          if (seenSceneLevelCompliance.has(dedupKey)) continue
          seenSceneLevelCompliance.add(dedupKey)
        }
        warnings.push({
          ruleId: 'custom-banned-word',
          severity: 'warn',
          category: 'compliance',
          sceneId,
          lineId,
          matchedText: word,
          title: `场景 ${sceneId} 命中自定义提醒词：${word}`,
          detail: '命中自定义提醒词，请人工复核，不阻断导出。',
        })
      }
    }

    pushComplianceWarnings(scene?.headline, null)
    if (typeof scene?.narration === 'string' && scene.narration) {
      pushComplianceWarnings(scene.narration, null)
    }
    const visiblePropsText = extractVisiblePropsText(scene?.props).join('\n')
    if (visiblePropsText) {
      pushComplianceWarnings(visiblePropsText, null)
    }

    if (Array.isArray(scene?.lines)) {
      for (const line of scene.lines) {
        const lineId = line?.id ?? null
        const lineText = typeof line?.text === 'string' ? line.text : ''
        const lineTts = typeof line?.ttsText === 'string' ? line.ttsText : ''
        const combinedLineText = lineTts && lineTts !== lineText
          ? `${lineText}\n${lineTts}`
          : lineText
        pushComplianceWarnings(combinedLineText, lineId)

        // 2c. 字幕与 TTS 口播文本差异提醒（notice）
        if (lineTts.trim() && lineTts.trim() !== lineText.trim()) {
          notices.push({
            ruleId: 'tts-text-divergence',
            severity: 'notice',
            category: 'audio',
            sceneId,
            lineId,
            matchedText: lineTts.trim(),
            title: `场景 ${sceneId} 字幕与口播文本存在差异`,
            detail: '当前台词设置了独立的 ttsText，请确认画面字幕与配音播报语义一致。',
          })
        }

        if (line?.audioStale === true) {
          notices.push({
            ruleId: 'stale-audio',
            severity: 'notice',
            category: 'audio',
            sceneId,
            lineId,
            matchedText: lineText,
            title: `场景 ${sceneId} 配音音频已过期`,
            detail: '台词文本已变更，建议重新合成或录制配音后再导出。',
          })
        }
      }
    }
  }

  // 3. 商单必带信息检查（mustIncludeMode='block' 默认阻断，'warn' 降级提醒）
  if (sponsoredMustInclude.length) {
    const missingEntries = findMissingSponsoredMustInclude(
      workCorpusParts.join('\n'),
      workLinks,
      sponsoredMustInclude,
    )
    if (missingEntries.length) {
      const targetHash = mustIncludeMode === 'warn'
        ? null
        : computeWaiverTargetHash({ ruleId: 'sponsored-must-include', sceneId: null, work })
      for (const entry of missingEntries) {
        const item = {
          ruleId: 'sponsored-must-include',
          severity: mustIncludeMode === 'warn' ? 'warn' : 'block',
          category: 'sponsored',
          sceneId: null,
          lineId: null,
          matchedText: entry,
          title: `商单必带信息未出现：${entry}`,
          detail: sponsoredPartner
            ? `商单（${sponsoredPartner}）要求包含「${entry}」，当前视频脚本与链接中未检测到。`
            : `商单要求包含「${entry}」，当前视频脚本与链接中未检测到。`,
        }
        if (mustIncludeMode === 'warn') {
          warnings.push(item)
        } else {
          rawBlockers.push({ ...item, targetHash })
        }
      }
    }
  }

  // 4. 锁定事实完整性检查（数字漂移 & 范围泛化）
  const factIssues = checkLockedFactIntegrity(facts, scenes)
  for (const issue of factIssues) {
    const ruleId = issue.kind === 'number-drift'
      ? 'locked-fact-number-drift'
      : 'locked-fact-scope-generalized'
    const targetHash = computeWaiverTargetHash({ ruleId, sceneId: issue.sceneId, work })
    rawBlockers.push({
      ruleId,
      severity: 'block',
      category: 'fact',
      sceneId: issue.sceneId,
      lineId: null,
      factId: issue.factId,
      kind: issue.kind,
      sourceQuote: issue.sourceQuote,
      scopeCondition: issue.scopeCondition,
      actualText: issue.actualText,
      matchedText: issue.factId,
      title: issue.kind === 'number-drift'
        ? `场景 ${issue.sceneId} 锁定事实 ${issue.factId} 出现数字漂移`
        : `场景 ${issue.sceneId} 锁定事实 ${issue.factId} 出现范围泛化`,
      detail: issue.kind === 'number-drift'
        ? `原事实「${issue.sourceQuote}」中的关键数值在场景文案中被改写或丢失。`
        : `原事实限定条件「${issue.scopeCondition || issue.sourceQuote}」在场景中被省略并引入了全称/绝对化表述。`,
      targetHash,
    })
  }

  // 5. 匹配持久化 qaWaivers：必须 ruleId + sceneId + matchedText + 非空 reason + targetHash 全部吻合
  const appliedWaivers = []
  const expiredWaivers = []
  const waivedBlockerIndices = new Set()

  for (const waiver of waivers) {
    if (!waiver || typeof waiver !== 'object') continue
    const wRuleId = String(waiver.ruleId ?? '').trim()
    const wSceneId = typeof waiver.sceneId === 'string' && waiver.sceneId.trim() ? waiver.sceneId.trim() : null
    const wMatchedText = String(waiver.matchedText ?? '')
    const wReason = String(waiver.reason ?? '').trim()
    const wTargetHash = String(waiver.targetHash ?? '')

    const currentHash = computeWaiverTargetHash({ ruleId: wRuleId, sceneId: wSceneId, work })
    if (!wReason || !wTargetHash || wTargetHash !== currentHash) {
      expiredWaivers.push(waiver)
      continue
    }

    const matchIndex = rawBlockers.findIndex((blocker, idx) => (
      !waivedBlockerIndices.has(idx)
      && blocker.ruleId === wRuleId
      && (blocker.sceneId ?? null) === wSceneId
      && blocker.matchedText === wMatchedText
      && blocker.targetHash === wTargetHash
    ))

    if (matchIndex !== -1) {
      waivedBlockerIndices.add(matchIndex)
      appliedWaivers.push(waiver)
    } else {
      expiredWaivers.push(waiver)
    }
  }

  const blockers = rawBlockers.filter((_, idx) => !waivedBlockerIndices.has(idx))

  return {
    ok: blockers.length === 0,
    blockers,
    warnings,
    notices,
    appliedWaivers,
    expiredWaivers,
  }
}
