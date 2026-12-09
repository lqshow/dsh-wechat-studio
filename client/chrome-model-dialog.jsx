// Chrome 扩展宿主的 AI 模型弹窗：「分场景模型」复用 DSH 同款 5 槽位选择器，「服务商与密钥」管理 BYOK 服务商。
// 只在 getHostKind() === 'chrome' 时由 app.jsx 渲染；服务商读写走 chrome/app-entry.jsx 注入的 hostBridge。
import React from 'react'
import { defaultChromeModelTab } from './chrome-model-dialog-model.js'
import { DialogIcon, DshModelDialog } from './model-dialog.jsx'
import { useDialogClose, useSlidingIndicator } from './motion.jsx'
import { getHostBridge } from './runtime.js'
import { confirmAction, refresh, setState } from './state.js'

const TABS = [
  { id: 'slots', label: '分场景模型', hint: '全局默认 + 4 个场景' },
  { id: 'providers', label: '服务商与密钥', hint: 'API Key 只存本机浏览器' },
]
const hostOf = url => { try { return new URL(url).host } catch { return '' } }
const emptyForm = () => ({ id: '', preset: 'custom', name: '', baseUrl: '', apiKey: '', clearKey: false, models: [] })

function ChromeModelTabs({ tab, onTab }) {
  const { containerRef, hasThumb, thumbProps } = useSlidingIndicator(tab, { selector: '[aria-selected="true"]' })
  return (
    <div ref={containerRef} className={`ws-md-scenes ws-am-engines ws-seg-host${hasThumb ? ' has-thumb' : ''}`} role="tablist" aria-label="模型设置">
      <span {...thumbProps} className={`${thumbProps.className} ws-md-scene-thumb`} />
      {TABS.map(item => (
        <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={`ws-md-scene ws-am-engine${tab === item.id ? ' is-on' : ''}`} onClick={() => onTab(item.id)}>
          <span className="ws-md-scene-name"><span>{item.label}</span></span>
          <span className="ws-md-scene-val ws-am-engine-val is-inherit"><span>{item.hint}</span></span>
        </button>
      ))}
    </div>
  )
}

export function ChromeModelDialog({ initialSlot = 'default' } = {}) {
  const [tab, setTab] = React.useState(initialSlot !== 'default' ? 'slots' : null)
  const [providers, setProviders] = React.useState(null)
  const reload = React.useCallback(async () => {
    const list = await getHostBridge().listProviders()
    setProviders(list)
    return list
  }, [])
  React.useEffect(() => {
    reload().then(list => setTab(prev => prev ?? defaultChromeModelTab(list)), () => setTab(prev => prev ?? 'providers'))
  }, [reload])
  const tabs = <ChromeModelTabs tab={tab ?? 'providers'} onTab={setTab} />
  if (tab === 'slots') return <DshModelDialog initialSlot={initialSlot} headerExtra={tabs} />
  return <ProvidersDialog tabs={tabs} providers={providers} reload={reload} />
}

function ProvidersDialog({ tabs, providers, reload }) {
  const bridge = getHostBridge()
  const [form, setForm] = React.useState(emptyForm)
  const [busy, setBusy] = React.useState(null)
  const [notice, setNotice] = React.useState(null)
  const [newModel, setNewModel] = React.useState('')
  const { closing, requestClose: close } = useDialogClose(() => setState({ dialog: null }))

  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.key !== 'Escape' || busy) return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [busy, close])

  // 首次进入：选中第一个已添加的服务商
  React.useEffect(() => {
    if (providers?.length && !form.id && !form.baseUrl) edit(providers[0])
  }, [providers]) // eslint-disable-line react-hooks/exhaustive-deps

  const edit = p => { setForm({ ...emptyForm(), ...p, apiKey: '', clearKey: false, models: p.models ?? [] }); setNotice(null) }
  const addPreset = p => { setForm({ ...emptyForm(), preset: p.preset, name: p.name, baseUrl: p.baseUrl, models: p.models }); setNotice(null) }
  const saved = providers?.find(p => p.id === form.id) ?? null
  const patch = () => {
    const key = form.apiKey.trim()
    return {
      ...(form.id ? { id: form.id } : {}),
      preset: form.preset, name: form.name.trim() || hostOf(form.baseUrl) || '自定义服务商', baseUrl: form.baseUrl.trim(), models: form.models, enabled: true,
      ...(key ? { apiKey: key } : form.clearKey ? { apiKey: null } : {}),
    }
  }

  // 自定义地址不在必选 host_permissions 里：必须在点击手势内先申请权限，再发请求。
  const run = (kind, fn) => async () => {
    if (busy) return
    const granted = bridge.requestHostPermission(form.baseUrl.trim())
    setBusy(kind)
    setNotice(null)
    try {
      if (!(await granted)) throw new Error(`没有获得访问 ${hostOf(form.baseUrl) || '该地址'} 的授权，无法连接这个服务商。`)
      await fn()
    } catch (err) {
      setNotice({ bad: true, text: err?.message || String(err) })
    } finally {
      setBusy(null)
    }
  }
  const save = run('save', async () => {
    const next = await bridge.saveProvider(patch())
    await reload()
    edit(next)
    setNotice({ text: `已保存「${next.name}」${next.hasApiKey ? '' : '，还需要填写 API Key'}` })
    void refresh()
  })
  const test = run('test', async () => {
    const out = await bridge.testProvider(patch())
    setNotice({ text: `连通正常 · ${out.model}` })
  })
  const fetchModels = run('fetch', async () => {
    const list = await bridge.fetchProviderModels(patch())
    const have = new Map(form.models.map(m => [m.id, m]))
    setForm(prev => ({ ...prev, models: [...prev.models, ...list.filter(m => !have.has(m.id))] }))
    setNotice({ text: list.length ? `拉到 ${list.length} 个模型，新的已加入下方列表（记得保存）` : '这个服务商没有返回模型列表，请手动添加模型 ID' })
  })
  const remove = async () => {
    if (!saved || busy || !(await confirmAction(`删除服务商「${saved.name}」和它的 API Key？`, { danger: true, confirmText: '删除' }))) return
    setBusy('delete')
    setNotice(null)
    try {
      await bridge.deleteProvider(saved.id)
      const list = await reload()
      if (list[0]) edit(list[0])
      else setForm(emptyForm())
      void refresh()
    } catch (err) {
      setNotice({ bad: true, text: err?.message || String(err) })
    } finally {
      setBusy(null)
    }
  }
  const addModel = () => {
    const id = newModel.trim()
    if (!id || form.models.some(m => m.id === id)) return
    setForm(prev => ({ ...prev, models: [...prev.models, { id, name: id, supportsImages: false }] }))
    setNewModel('')
  }
  const setModel = (id, change) => setForm(prev => ({ ...prev, models: change ? prev.models.map(m => (m.id === id ? { ...m, ...change } : m)) : prev.models.filter(m => m.id !== id) }))

  const added = new Set((providers ?? []).map(p => p.preset))
  const presets = (bridge.presets ?? []).filter(p => p.preset === 'custom' || !added.has(p.preset))
  const noKeyYet = providers && !providers.some(p => p.hasApiKey)
  const keyChanged = saved && hostOf(saved.baseUrl) !== hostOf(form.baseUrl) && !form.apiKey.trim()

  return (
    <div className={`ws-scrim${closing ? ' is-closing' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget && !busy) close() }}>
      <div className="ws-dialog ws-md-dialog ws-am-dialog ws-chrome-md" role="dialog" aria-modal="true" aria-label="AI 模型">
        <header className="ws-md-head">
          <div className="ws-md-head-row">
            <div className="ws-md-heading"><h2 className="ws-md-title">AI 模型</h2></div>
            <div className="ws-md-head-acts">
              <button type="button" className="ws-icon-btn ws-md-close" aria-label="关闭" disabled={Boolean(busy)} onClick={close}><DialogIcon name="close" size={15} /></button>
            </div>
          </div>
          {tabs}
        </header>
        <div className="ws-am-body">
          {!providers ? <p className="ws-muted">正在读取服务商…</p> : (
            <div className="ws-am-form">
              {noKeyYet ? (
                <p className="ws-chrome-md-tip">1 分钟上手：选一个服务商 → 粘贴 API Key → 保存，就能开始写稿和改稿。不填 Key 也能先体验排版与一键复制。</p>
              ) : null}
              {providers.length ? <div className="ws-am-label">已添加</div> : null}
              {providers.length ? (
                <div className="ws-am-presets">
                  {providers.map(p => (
                    <button key={p.id} type="button" aria-pressed={form.id === p.id} disabled={Boolean(busy)} className={`ws-am-preset${form.id === p.id ? ' is-on' : ''}`} onClick={() => edit(p)}>
                      <span className="ws-am-preset-name">
                        <span>{p.name}</span>
                        <small>{p.hasApiKey ? p.apiKeyMask : '未填 Key'}</small>
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="ws-am-label">添加服务商</div>
              <div className="ws-am-presets">
                {presets.map(p => {
                  const on = !form.id && form.preset === p.preset && form.baseUrl === p.baseUrl
                  return (
                    <button key={p.preset} type="button" aria-pressed={on} disabled={Boolean(busy)} className={`ws-am-preset${on ? ' is-on' : ''}`} onClick={() => addPreset(p)}>
                      <span className="ws-am-preset-name">
                        <span>{p.preset === 'custom' ? '自定义' : p.name}</span>
                        <small>{hostOf(p.baseUrl) || 'OpenAI 兼容'}</small>
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="ws-am-label">{form.id ? `编辑「${saved?.name ?? form.name}」` : '新服务商'}</div>
              <div className="ws-am-fields">
                <label className="ws-am-field">
                  <span>名称</span>
                  <input type="text" value={form.name} readOnly={Boolean(busy)} placeholder="例如 我的中转站" onChange={e => setForm(prev => ({ ...prev, name: e.target.value }))} />
                </label>
                <label className="ws-am-field">
                  <span>接口地址</span>
                  <input type="text" value={form.baseUrl} readOnly={Boolean(busy)} spellCheck={false} autoComplete="off" placeholder="https://api.example.com/v1" onChange={e => setForm(prev => ({ ...prev, baseUrl: e.target.value }))} />
                </label>
                <label className="ws-am-field">
                  <span>API Key</span>
                  <input type="password" value={form.apiKey} readOnly={Boolean(busy)} autoComplete="off" placeholder={saved?.hasApiKey && !form.clearKey && !keyChanged ? '留空沿用已保存的 Key' : 'sk-...'} onChange={e => setForm(prev => ({ ...prev, apiKey: e.target.value }))} />
                  {saved?.hasApiKey ? (
                    <em className={`ws-am-key-chip${form.clearKey || keyChanged ? ' is-stale' : ''}`}>
                      <DialogIcon name="lock" size={10} />
                      {saved.apiKeyMask}
                    </em>
                  ) : null}
                </label>
              </div>
              {keyChanged ? (
                <p className="ws-am-hint"><DialogIcon name="alert" size={13} /><span>接口换到了另一个域名，请重新填写 API Key，旧 Key 不会发给新地址。</span></p>
              ) : null}

              <div className="ws-am-label">模型（{form.models.length}）</div>
              <div className="ws-chrome-md-models">
                {form.models.map(m => (
                  <div key={m.id} className="ws-chrome-md-model">
                    <code>{m.id}</code>
                    <label><input type="checkbox" checked={Boolean(m.supportsImages)} disabled={Boolean(busy)} onChange={e => setModel(m.id, { supportsImages: e.target.checked })} />识图</label>
                    <button type="button" className="ws-am-ghost is-danger" disabled={Boolean(busy)} aria-label={`移除 ${m.id}`} onClick={() => setModel(m.id, null)}>移除</button>
                  </div>
                ))}
                <div className="ws-chrome-md-model">
                  <input type="text" value={newModel} readOnly={Boolean(busy)} spellCheck={false} placeholder="手动添加模型 ID" onChange={e => setNewModel(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addModel() } }} />
                  <button type="button" className="ws-am-ghost" disabled={Boolean(busy) || !newModel.trim()} onClick={addModel}>添加</button>
                  <button type="button" className="ws-am-ghost" disabled={Boolean(busy) || !form.baseUrl.trim()} onClick={fetchModels}>{busy === 'fetch' ? '正在拉取…' : '拉取模型列表'}</button>
                </div>
              </div>

              {notice ? (
                <div className={`ws-md-alert${notice.bad ? '' : ' is-subtle'}`} role={notice.bad ? 'alert' : 'status'}>
                  <DialogIcon name={notice.bad ? 'alert' : 'check'} size={14} />
                  <span>{notice.text}</span>
                </div>
              ) : null}

              <div className="ws-am-actions">
                <span>
                  {saved ? <button type="button" className="ws-am-ghost is-danger" disabled={Boolean(busy)} onClick={() => void remove()}>删除服务商</button> : null}
                  {saved?.hasApiKey && !form.clearKey ? <button type="button" className="ws-am-ghost is-danger" disabled={Boolean(busy)} onClick={() => setForm(prev => ({ ...prev, apiKey: '', clearKey: true }))}>清除 Key</button> : null}
                </span>
                <span>
                  <button type="button" className="ws-am-ghost" disabled={Boolean(busy) || !form.baseUrl.trim() || !form.models.length} onClick={test}>{busy === 'test' ? '正在测试…' : '测试连通'}</button>
                  <button type="button" className="ws-am-primary" disabled={Boolean(busy) || !form.baseUrl.trim()} onClick={save}>
                    {busy === 'save' ? <><span className="ws-md-spinner" aria-hidden="true" /><span>正在保存…</span></> : '保存'}
                  </button>
                </span>
              </div>
            </div>
          )}
        </div>
        <footer className="ws-md-foot">
          <span className="ws-md-foot-meta">API Key 只保存在本机浏览器扩展存储里，不会写进工作区备份（除非你在备份时主动勾选）</span>
          <span className="ws-md-foot-keys" aria-hidden="true"><span><kbd>Esc</kbd> 关闭</span></span>
        </footer>
      </div>
    </div>
  )
}
