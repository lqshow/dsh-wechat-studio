// dsh-wechat-studio 浏览器半片：侧栏入口 + main 面板。
import React from 'react'
import iconUrl from '../icon.svg'
import { Studio } from './app.jsx'
import { refresh, seedOnboarding, setState, useStudio } from './state.js'
import css from './styles.css'

const PANEL_ID = 'wechat-studio'
const LABEL = '公众号成稿台'

function Panel({ onOpenPlugin }) {
  const uiSkin = useStudio(s => s.uiSkinPreview ?? s.uiSkin)
  const uiPalette = useStudio(s => s.uiPalettePreview ?? s.uiPalette)
  React.useEffect(() => {
    let alive = true
    void seedOnboarding().then(({ seeded, loaded }) => {
      if (!alive) return
      if (seeded) setState({ module: 'paper', paperHome: false, view: 'paper', editing: null })
      else if (!loaded) void refresh()
    })
    return () => { alive = false }
  }, [])
  return (
    <div className="ws-root" data-ui-skin={uiSkin} data-ui-palette={uiPalette}>
      <style>{css}</style>
      <Studio onOpenPlugin={onOpenPlugin} />
    </div>
  )
}

function PanelIcon({ size = 16 }) {
  return (
    <img
      src={iconUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      style={{ display: 'block', width: size, height: size, flexShrink: 0 }}
    />
  )
}

export const inject = ['slots']

export function apply(ctx) {
  const onOpenPlugin = () => {
    try {
      const navigation = ctx.get('pluginNavigation')
      if (typeof navigation?.openBundle !== 'function') return false
      navigation.openBundle('dsh-wechat-studio')
      return true
    } catch {
      return false
    }
  }
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, props => <Panel {...props} onOpenPlugin={onOpenPlugin} />))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 6, label: () => LABEL }, PanelIcon))
}
