export const UI_SKINS = Object.freeze(['editorial', 'classic'])
export const DEFAULT_UI_SKIN = 'editorial'

export function normalizeUiSkin(value) {
  return UI_SKINS.includes(value) ? value : DEFAULT_UI_SKIN
}
