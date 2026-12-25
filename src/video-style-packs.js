// 纯前端/跨端视频样式包与安全区定义（零 node: / DOM 依赖，供舞台渲染、服务端与客户端共用）。

export const DEFAULT_VIDEO_ASPECT_RATIO = '3:4'
export const DEFAULT_VIDEO_STYLE_PACK_ID = 'storm-retro'

export const VIDEO_ASPECT_DIMENSIONS = Object.freeze({
  '3:4': Object.freeze({ width: 1080, height: 1440 }),
  '9:16': Object.freeze({ width: 1080, height: 1920 }),
  '16:9': Object.freeze({ width: 1920, height: 1080 }),
  '1:1': Object.freeze({ width: 1080, height: 1080 }),
})

export const VIDEO_SAFE_ZONES = Object.freeze({
  '9:16': Object.freeze({ top: 0.12, bottom: 0.20, left: 0.06, right: 0.06 }),
  '3:4': Object.freeze({ top: 0.08, bottom: 0.16, left: 0.06, right: 0.06 }),
  '16:9': Object.freeze({ top: 0.06, bottom: 0.12, left: 0.05, right: 0.05 }),
  '1:1': Object.freeze({ top: 0.08, bottom: 0.14, left: 0.06, right: 0.06 }),
})

const STORM_RETRO_PALETTE = Object.freeze({
  terracotta: '#C26D53',
  sage: '#6F8672',
  slateBlue: '#5D748A',
  ochre: '#C69850',
  plum: '#8C6676',
})

export const VIDEO_STYLE_PACKS = Object.freeze({
  'storm-retro': Object.freeze({
    id: 'storm-retro',
    name: '风暴复古 · 莫兰迪纸墨',
    description: '温润米纸（#F1ECE2）与炭黑（#1D1B18）交替的编辑部质感，配五色莫兰迪与高对比胶囊字幕',
    surfaces: Object.freeze({
      paper: Object.freeze({
        id: 'paper',
        bg: '#F1ECE2',
        surface: '#F8F4EC',
        surfaceMuted: '#E6DFD1',
        border: '#D4CBB8',
        borderStrong: '#B5A992',
        textPrimary: '#1D1B18',
        textSecondary: '#544E46',
        textMuted: '#837A6E',
        gridDot: 'rgba(29, 27, 24, 0.06)',
        scrim: 'rgba(29, 27, 24, 0.05)',
      }),
      charcoal: Object.freeze({
        id: 'charcoal',
        bg: '#1D1B18',
        surface: '#282521',
        surfaceMuted: '#141210',
        border: '#3C3731',
        borderStrong: '#5A5248',
        textPrimary: '#F1ECE2',
        textSecondary: '#CBC2B3',
        textMuted: '#8E867A',
        gridDot: 'rgba(241, 236, 226, 0.06)',
        scrim: 'rgba(241, 236, 226, 0.04)',
      }),
    }),
    defaultSurfaceByTemplate: Object.freeze({
      'hook-hero': 'charcoal',
      'media-focus': 'paper',
      'compare-split': 'charcoal',
      'quote-outro': 'paper',
      'broll-sizzle': 'charcoal',
      'code2video-3d': 'charcoal',
      'terminal-broll': 'charcoal',
      'divider-beat': 'paper',
    }),
    defaultHookSurfaceByStyle: Object.freeze({
      'proof-whip': 'paper',
      '3d-object': 'charcoal',
      'kinetic-starburst': 'charcoal',
    }),
    palette: STORM_RETRO_PALETTE,
    triad: Object.freeze([
      STORM_RETRO_PALETTE.terracotta,
      STORM_RETRO_PALETTE.sage,
      STORM_RETRO_PALETTE.slateBlue,
    ]),
    typography: Object.freeze({
      sans: '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", "Heiti SC", sans-serif',
      serif: '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif',
      mono: '"SF Mono", "Menlo", "Monaco", "Consolas", monospace',
    }),
    subtitle: Object.freeze({
      bg: 'rgba(29, 27, 24, 0.92)',
      border: 'rgba(198, 152, 80, 0.48)',
      text: '#F8F4EC',
      highlight: '#E8B968',
      highlightBg: 'rgba(232, 185, 104, 0.18)',
      radius: 20,
      marginAboveSafeBottom: 16,
    }),
    motion: Object.freeze({
      enterSec: 0.42,
      kenBurnsOverscan: 1.06,
      kenBurnsZoomSpan: 0.10,
      kenBurnsPanX: 30,
      kenBurnsPanY: 18,
    }),
    syncMarkerColor: '#FFFFFF',
  }),
})

export function getVideoDimensions(aspectRatio = DEFAULT_VIDEO_ASPECT_RATIO) {
  const key = typeof aspectRatio === 'string' && Object.hasOwn(VIDEO_ASPECT_DIMENSIONS, aspectRatio.trim())
    ? aspectRatio.trim()
    : DEFAULT_VIDEO_ASPECT_RATIO
  return VIDEO_ASPECT_DIMENSIONS[key]
}

export function getVideoSafeZone(aspectRatio = DEFAULT_VIDEO_ASPECT_RATIO) {
  const key = typeof aspectRatio === 'string' && Object.hasOwn(VIDEO_SAFE_ZONES, aspectRatio.trim())
    ? aspectRatio.trim()
    : DEFAULT_VIDEO_ASPECT_RATIO
  return VIDEO_SAFE_ZONES[key]
}

export function getVideoStylePack(id = DEFAULT_VIDEO_STYLE_PACK_ID) {
  const key = typeof id === 'string' && Object.hasOwn(VIDEO_STYLE_PACKS, id.trim())
    ? id.trim()
    : DEFAULT_VIDEO_STYLE_PACK_ID
  return VIDEO_STYLE_PACKS[key]
}
