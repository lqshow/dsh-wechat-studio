import { DEFAULT_UI_SKIN, normalizeUiSkin } from '../src/ui-skin-shared.js'

const CACHE_KEY = 'ws-ui-skin'

export function readCachedUiSkin(storage) {
  try {
    return normalizeUiSkin((storage ?? globalThis.localStorage)?.getItem(CACHE_KEY))
  } catch {
    return DEFAULT_UI_SKIN
  }
}

export function writeCachedUiSkin(skin, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(CACHE_KEY, normalizeUiSkin(skin))
  } catch {
    // The host's saved preference is available even when this cache is blocked.
  }
}

export function formatColophon(name) {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  return trimmed ? `${trimmed} · 编辑部` : ''
}
