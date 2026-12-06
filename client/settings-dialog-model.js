// 设置弹窗的纯视图模型：就绪度统计、跨页未保存检测、品牌样张回退、规则计数与保存补丁构造。
// 不依赖 React 或浏览器 DOM，供单测直接验证；默认值与清洗规则直接复用 src/ 共用模块。
import { COVER_PROVIDERS, providerMeta } from '../src/cover-options.js'
import { DEFAULT_PERSONA } from '../src/cover-persona.js'
import { cleanFixedLines, cleanPreflightWords, DEFAULT_BRAND, firstDisplayChar } from '../src/settings-shared.js'

export { firstDisplayChar }

export function parsePreflightTerms(text) {
  return cleanPreflightWords(String(text || '').split('\n')) ?? []
}

export function countFixedLines(text) {
  return (cleanFixedLines(String(text || '').split('\n')) ?? []).length
}

export function resolveBrandPreview({ author = '', slogan = '' } = {}) {
  const cleanAuthor = String(author || '').trim()
  const cleanSlogan = String(slogan || '').trim()
  const resolvedAuthor = cleanAuthor || DEFAULT_BRAND.author
  const resolvedSlogan = cleanSlogan || DEFAULT_BRAND.slogan
  return {
    author: resolvedAuthor,
    slogan: resolvedSlogan,
    monogram: firstDisplayChar(resolvedAuthor, '公'),
    isDefaultAuthor: !cleanAuthor,
    isDefaultSlogan: !cleanSlogan,
  }
}

export function computeReadinessSummary(settings, { coverProvider = null, portraitUrl = null } = {}) {
  if (!settings) {
    return { readyCount: 0, totalCount: 4, byPage: {} }
  }
  const providerValue = coverProvider ?? settings.coverProvider
  const pMeta = providerMeta(providerValue)
  const external = {
    cover: Boolean(settings[pMeta.keySetField]),
    storage: Boolean(settings.cloudinary?.cloudName && settings.cloudinary?.apiKey && settings.cloudinary?.apiSecretSet),
    quality: Boolean(settings.zhuqueKeySet),
    mp: Boolean(settings.mp?.appSecretSet),
  }
  const values = Object.values(external)
  return {
    readyCount: values.filter(Boolean).length,
    totalCount: values.length,
    byPage: {
      ...external,
      // 参考图可选（「随机人物」也是合法配置），不计入外部能力就绪分母
      persona: Boolean((portraitUrl ?? settings.portraitUrl ?? '').trim()),
    },
  }
}

const COMPAT_DRAFT_FIELDS = [
  ['coverSize', 'compatCoverSize'],
  ['inlineSize', 'compatInlineSize'],
  ['edits', 'compatEdits'],
  ['extraBody', 'compatExtraBody'],
]
const cleanCompatValue = value => (typeof value === 'string' ? value.trim() : value)

function draftModel(meta, draft, providerId) {
  const value = draft.coverModels?.[providerId]
  return meta.freeModel && typeof value === 'string' ? value.trim() : value
}

export function computeDirtyPages(settings, draft) {
  if (!settings || !draft) return []
  const dirty = []

  const brandAuthor = draft.brand?.author ?? settings.brand?.author ?? ''
  const brandSlogan = draft.brand?.slogan ?? settings.brand?.slogan ?? ''
  if (brandAuthor !== (settings.brand?.author ?? '') || brandSlogan !== (settings.brand?.slogan ?? '')
    || (draft.uiSkin != null && draft.uiSkin !== settings.uiSkin)) {
    dirty.push('brand')
  }

  const savedPersona = settings.persona ?? DEFAULT_PERSONA
  const nextPersona = { ...savedPersona, ...(draft.persona ?? {}) }
  const portraitChanged = draft.portraitUrl !== null && draft.portraitUrl !== (settings.portraitUrl ?? '')
  const personaChanged = nextPersona.gender !== savedPersona.gender
    || nextPersona.outfit !== savedPersona.outfit
    || nextPersona.outfitText !== savedPersona.outfitText
    || nextPersona.appearance !== savedPersona.appearance
  if (portraitChanged || personaChanged) {
    dirty.push('persona')
  }

  const providerValue = draft.coverProvider ?? settings.coverProvider
  let coverChanged = providerValue !== settings.coverProvider
  if (!coverChanged) {
    for (const item of COVER_PROVIDERS) {
      const meta = providerMeta(item.id)
      if (!meta.fixedModel && (draftModel(meta, draft, item.id) ?? settings[meta.modelField]) !== settings[meta.modelField]) {
        coverChanged = true
        break
      }
      if (meta.keyField && (draft.coverKeys?.[item.id] ?? '').trim()) {
        coverChanged = true
        break
      }
      if (meta.baseUrlField && draft.coverBaseUrls?.[item.id] !== undefined) {
        if (draft.coverBaseUrls[item.id].trim() !== (settings[meta.baseUrlField] ?? '')) {
          coverChanged = true
          break
        }
      }
    }
  }
  if (!coverChanged) {
    coverChanged = COMPAT_DRAFT_FIELDS.some(([field, settingField]) => (
      draft.compat?.[field] !== undefined && cleanCompatValue(draft.compat[field]) !== (settings[settingField] ?? (field === 'edits' ? false : ''))
    ))
  }
  if (coverChanged) dirty.push('cover')

  const cloud = draft.cloudinary ?? {}
  const storageChanged = (cloud.cloudName !== undefined && cloud.cloudName !== (settings.cloudinary?.cloudName ?? ''))
    || (cloud.apiKey !== undefined && cloud.apiKey !== (settings.cloudinary?.apiKey ?? ''))
    || Boolean((cloud.apiSecret ?? '').trim())
  if (storageChanged) dirty.push('storage')

  const savedEndpoint = settings.zhuqueEndpointDefault ? '' : (settings.zhuqueEndpoint ?? '')
  const savedFixed = (settings.fixedLines ?? []).join('\n')
  const qualityChanged = Boolean((draft.key ?? '').trim())
    || (draft.endpoint !== null && draft.endpoint !== savedEndpoint)
    || (draft.fixed !== null && draft.fixed !== savedFixed)
  if (qualityChanged) dirty.push('quality')

  const savedPreflight = (settings.preflightWords ?? []).join('\n')
  if (draft.preflightWords !== null && draft.preflightWords !== savedPreflight) {
    dirty.push('preflight')
  }

  if (draft.mp) {
    const mpChanged = (draft.mp.name !== undefined && draft.mp.name !== (settings.mp?.name ?? ''))
      || (draft.mp.author !== undefined && draft.mp.author !== (settings.mp?.author ?? ''))
      || (draft.mp.appId !== undefined && draft.mp.appId !== (settings.mp?.appId ?? ''))
      || Boolean((draft.mp.appSecret ?? '').trim())
    if (mpChanged) dirty.push('mp')
  }

  return dirty
}

export function buildSettingsPatch(settings, draft) {
  const providerValue = draft.coverProvider ?? settings.coverProvider
  const endpointValue = draft.endpoint ?? (settings.zhuqueEndpointDefault ? '' : settings.zhuqueEndpoint)
  const fixedValue = draft.fixed ?? settings.fixedLines.join('\n')

  const out = { zhuqueEndpoint: endpointValue, fixedLines: fixedValue.split('\n') }
  if (draft.preflightWords !== null) out.preflightWords = draft.preflightWords.split('\n')
  out.brand = draft.brand ?? {}
  if (draft.uiSkin != null && draft.uiSkin !== settings.uiSkin) out.uiSkin = draft.uiSkin
  out.coverProvider = providerValue
  for (const item of COVER_PROVIDERS) {
    const meta = providerMeta(item.id)
    if (meta.freeModel) {
      // 自定义接口的模型名是自由文本，只在改过时提交，避免把未配置的空值回写成校验错误。
      const value = draftModel(meta, draft, item.id)
      if (value !== undefined) out[meta.modelField] = value
    } else if (!meta.fixedModel) {
      out[meta.modelField] = draft.coverModels?.[item.id] ?? settings[meta.modelField]
    }
    if (meta.keyField) {
      const trimmedKey = (draft.coverKeys?.[item.id] ?? '').trim()
      if (trimmedKey) out[meta.keyField] = trimmedKey
    }
    if (meta.baseUrlField && draft.coverBaseUrls?.[item.id] !== undefined) {
      out[meta.baseUrlField] = draft.coverBaseUrls[item.id].trim()
    }
  }
  for (const [field, settingField] of COMPAT_DRAFT_FIELDS) {
    if (draft.compat?.[field] !== undefined) out[settingField] = cleanCompatValue(draft.compat[field])
  }
  out.persona = { ...settings.persona, ...(draft.persona ?? {}) }
  // 只有改过才提交，避免把读到的旧值（可能是作者示例照片）再写一遍
  if (draft.portraitUrl !== null) out.portraitUrl = draft.portraitUrl
  if ((draft.key ?? '').trim()) out.zhuqueKey = draft.key.trim()
  out.cloudinary = { ...(draft.cloudinary ?? {}) }
  if (out.cloudinary.apiSecret === '') delete out.cloudinary.apiSecret
  out.mp = { ...(draft.mp ?? {}) }
  if (out.mp.appSecret === '') delete out.mp.appSecret
  return out
}
