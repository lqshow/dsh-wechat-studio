// 工作区公共多品牌档案、白名单快照与固定元素占位校验。
import { JsonStore } from './store.js'

const BRANDS_EMPTY = { v: 1, defaultBrandId: null, profiles: [] }
const SNAPSHOT_ALLOWLIST = [
  'id', 'rev', 'name', 'avatarHash', 'logoHash', 'qrHash',
  'primaryColor', 'accentColor', 'colorMode', 'signature', 'cta',
  'assets', 'elements', 'updatedAt',
]

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export function brandSnapshot(profile) {
  if (profile == null) return null
  if (typeof profile !== 'object') return null
  const out = {}
  for (const key of SNAPSHOT_ALLOWLIST) {
    if (profile[key] !== undefined) out[key] = structuredClone(profile[key])
  }
  return out
}

export function defaultBrandDraftFromSettings(settings = {}) {
  const legacy = settings?.brand && typeof settings.brand === 'object' ? settings.brand : {}
  const author = String(settings?.author || legacy.name || '').trim()
  const slogan = String(legacy.slogan || legacy.tagline || '').trim()
  return {
    name: author || '默认品牌',
    signature: author,
    cta: slogan,
    colorMode: 'follow-template',
    primaryColor: '',
    accentColor: '',
    avatarHash: null,
    logoHash: null,
    qrHash: null,
    elements: [],
  }
}

export function applies(scope, id, ids = []) {
  if (!Array.isArray(ids) || !ids.includes(id)) return false
  if (Array.isArray(scope)) return scope.includes(id)
  return scope === 'all'
    || (scope === 'first' && ids[0] === id)
    || (scope === 'last' && ids.at(-1) === id)
}

export function resolveBrandElementsForPage(brand, pageId, pageIds = []) {
  if (!brand || !Array.isArray(brand.elements)) return []
  return brand.elements.filter(el => applies(el?.scope ?? 'last', pageId, pageIds))
}

/** 保持零运行时依赖：校验固定元素越界、遮挡、等比缩放，以及二维码最小导出边长与静区。 */
export function validateFixedElementPlacement({
  kind = 'logo',
  rect = { x: 0, y: 0, width: 0, height: 0 },
  quietZonePx = 0,
  canvasWidth = 1080,
  canvasHeight = 1440,
  occluded = false,
  minQrSidePx = 140,
  minQrQuietZonePx = 12,
} = {}) {
  const issues = []
  const { x = 0, y = 0, width = 0, height = 0 } = rect ?? {}
  if (width <= 0 || height <= 0) issues.push('固定元素尺寸无效')
  if (x < 0 || y < 0 || x + width > canvasWidth || y + height > canvasHeight) {
    issues.push('固定元素超出画布边界')
  }
  if (occluded) issues.push('固定元素被其他图层遮挡')
  if (kind === 'qrcode') {
    if (Math.min(width, height) < minQrSidePx) {
      issues.push(`二维码边长过小（${Math.round(Math.min(width, height))}px < ${minQrSidePx}px），导出后可能无法扫码`)
    }
    const ratio = height ? width / height : 0
    if (Math.abs(ratio - 1) > 0.02) {
      issues.push('二维码禁止裁切或非等比变形，必须保持 1:1 比例')
    }
    if (Number(quietZonePx) < minQrQuietZonePx) {
      issues.push(`二维码静区留白不足（${quietZonePx}px < ${minQrQuietZonePx}px）`)
    }
  }
  return { ok: issues.length === 0, issues }
}

export class BrandStore {
  constructor(root) {
    this.root = root
    this.store = new JsonStore(root, { file: 'newspic/brands.json', empty: BRANDS_EMPTY })
  }

  reset() {
    this.store.reset()
  }

  async list() {
    const state = await this.store.read()
    return {
      defaultBrandId: state.defaultBrandId ?? null,
      profiles: Array.isArray(state.profiles) ? state.profiles : [],
    }
  }

  async get(brandId) {
    const { profiles } = await this.list()
    return profiles.find(p => p.id === brandId) ?? null
  }

  async saveProfile(input = {}, { now = new Date().toISOString() } = {}) {
    const name = String(input.name ?? '').trim()
    if (!name) throw bad('品牌名称不能为空', 400)
    return this.store.update(state => {
      state.v = 1
      state.profiles ||= []
      if (input.id) {
        const idx = state.profiles.findIndex(p => p.id === input.id)
        if (idx === -1) throw bad(`品牌档案不存在：${input.id}`, 404)
        const prev = state.profiles[idx]
        if (input.expectedRev !== undefined && prev.rev !== input.expectedRev) {
          throw bad('品牌档案已被更新，请刷新后重试', 409)
        }
        const next = {
          ...prev,
          ...brandSnapshot(input),
          id: prev.id,
          rev: prev.rev + 1,
          name,
          updatedAt: now,
        }
        state.profiles[idx] = next
        if (input.setDefault) state.defaultBrandId = next.id
        return next
      }
      const created = {
        ...brandSnapshot(input),
        id: `brand_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        rev: 1,
        name,
        colorMode: input.colorMode || 'follow-template',
        elements: Array.isArray(input.elements) ? structuredClone(input.elements) : [],
        createdAt: now,
        updatedAt: now,
      }
      state.profiles.push(created)
      if (!state.defaultBrandId || input.setDefault) state.defaultBrandId = created.id
      return created
    })
  }

  async deleteProfile(brandId) {
    return this.store.update(state => {
      state.profiles = (state.profiles ?? []).filter(p => p.id !== brandId)
      if (state.defaultBrandId === brandId) {
        state.defaultBrandId = state.profiles[0]?.id ?? null
      }
      return { ok: true, id: brandId }
    })
  }
}
