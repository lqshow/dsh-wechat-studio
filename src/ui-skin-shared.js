export const UI_SKINS = Object.freeze(['editorial', 'classic', 'landscape', 'orbit'])
export const DEFAULT_UI_SKIN = 'orbit'

export function normalizeUiSkin(value) {
  return UI_SKINS.includes(value) ? value : DEFAULT_UI_SKIN
}

export const UI_PALETTES = Object.freeze(['pine', 'seal', 'iris', 'plum'])
export const DEFAULT_UI_PALETTE = 'pine'

export function normalizeUiPalette(value) {
  return UI_PALETTES.includes(value) ? value : DEFAULT_UI_PALETTE
}
