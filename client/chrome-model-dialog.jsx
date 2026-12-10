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
  const [showKey, setShowKey] = React.useState(false)
  const initializedRef = React.useRef(false)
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

  const edit = React.useCallback(p => {
    setForm({ ...emptyForm(), ...p, apiKey: '', clearKey: false, models: p.models ?? [] })
    setNotice(null)
    setNewModel('')
    setShowKey(false)
  }, [])

  const addPreset = React.useCallback(p => {
    setForm({
      ...emptyForm(),
      preset: p.preset,
      name: p.preset === 'custom' ? '' : p.name,
      baseUrl: p.baseUrl,
      models: p.models ?? [],
    })
    setNotice(null)
    setNewModel('')
    setShowKey(false)
  }, [])

  // 首次进入：有已配置服务商则选中第一个，否则自动展开首个预设方便 1 分钟上手
  React.useEffect(() => {
    if (!providers || initializedRef.current) return
    initializedRef.current = true
    if (providers.length) edit(providers[0])
    else if (bridge.presets?.[0]) addPreset(bridge.presets[0])
  }, [providers, bridge.presets, edit, addPreset])

  const saved = providers?.find(p => p.id === form.id) ?? null
  const patch = () => {
    const key = form.apiKey.trim()
    return {
      ...(form.id ? { id: form.id } : {}),
      preset: form.preset,
      name: form.name.trim() || hostOf(form.baseUrl) || '自定义服务商',
      baseUrl: form.baseUrl.trim(),
      models: form.models,
      enabled: true,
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
      else if (bridge.presets?.[0]) addPreset(bridge.presets[0])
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

  const setModel = (id, change) => setForm(prev => ({
    ...prev,
    models: change
      ? prev.models.map(m => (m.id === id ? { ...m, ...change } : m))
      : prev.models.filter(m => m.id !== id),
  }))

  const added = new Set((providers ?? []).map(p => p.preset))
  const presets = (bridge.presets ?? []).filter(p => p.preset === 'custom' || !added.has(p.preset))
  const noKeyYet = providers && !providers.some(p => p.hasApiKey)
  const keyChanged = Boolean(saved && hostOf(saved.baseUrl) !== hostOf(form.baseUrl) && !form.apiKey.trim())
  const activeHost = hostOf(form.baseUrl)
  const stageTitle = form.name.trim() || (form.preset === 'custom' ? '自定义服务商' : '新服务商')
  const stageStatus = saved
    ? (saved.hasApiKey && !form.clearKey && !keyChanged
      ? { kind: 'ready', label: '已就绪' }
      : { kind: 'warn', label: '待填密钥' })
    : { kind: 'draft', label: '新增配置' }

  return (
    <div className={`ws-scrim${closing ? ' is-closing' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget && !busy) close() }}>
      <div className="ws-dialog ws-md-dialog ws-chrome-md" role="dialog" aria-modal="true" aria-label="AI 模型">
        <header className="ws-md-head">
          <div className="ws-md-head-row">
            <div className="ws-md-heading"><h2 className="ws-md-title">AI 模型</h2></div>
            <div className="ws-md-head-acts">
              <button type="button" className="ws-icon-btn ws-md-close" aria-label="关闭" disabled={Boolean(busy)} onClick={close}>
                <DialogIcon name="close" size={15} />
              </button>
            </div>
          </div>
          {tabs}
        </header>

        {!providers ? (
          <div className="ws-cp-loading">
            <span className="ws-md-spinner" aria-hidden="true" />
            <span>正在读取服务商…</span>
          </div>
        ) : (
          <div className="ws-cp-split">
            <aside className="ws-cp-rail" aria-label="服务商列表">
              {providers.length ? (
                <section className="ws-cp-rail-sec">
                  <div className="ws-cp-rail-head">
                    <span>已配置</span>
                    <em className="ws-cp-count">{providers.length}</em>
                  </div>
                  <div className="ws-cp-list" role="list">
                    {providers.map(p => {
                      const active = form.id === p.id
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-current={active ? 'true' : undefined}
                          disabled={Boolean(busy)}
                          className={`ws-cp-item${active ? ' is-on' : ''}`}
                          onClick={() => edit(p)}
                        >
                          <span className={`ws-cp-dot${p.hasApiKey ? ' is-ready' : ''}`} aria-hidden="true" />
                          <span className="ws-cp-item-body">
                            <span className="ws-cp-item-name">{p.name}</span>
                            <span className="ws-cp-item-meta">
                              <span className="ws-cp-item-key">{p.hasApiKey ? p.apiKeyMask : '未填 Key'}</span>
                              <span className="ws-cp-item-models">{(p.models ?? []).length} 模型</span>
                            </span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>
              ) : null}

              <section className="ws-cp-rail-sec">
                <div className="ws-cp-rail-head">
                  <span>添加服务商</span>
                </div>
                <div className="ws-cp-list" role="list">
                  {presets.map(p => {
                    const active = !form.id && form.preset === p.preset && (p.preset === 'custom' || form.baseUrl === p.baseUrl)
                    const label = p.preset === 'custom' ? '自定义接口' : p.name
                    const host = hostOf(p.baseUrl) || 'OpenAI 兼容协议'
                    return (
                      <button
                        key={p.preset}
                        type="button"
                        aria-current={active ? 'true' : undefined}
                        disabled={Boolean(busy)}
                        className={`ws-cp-item is-preset${active ? ' is-on' : ''}`}
                        onClick={() => addPreset(p)}
                      >
                        <span className="ws-cp-plus" aria-hidden="true">+</span>
                        <span className="ws-cp-item-body">
                          <span className="ws-cp-item-name">{label}</span>
                          <span className="ws-cp-item-host">{host}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            </aside>

            <section className="ws-cp-stage" aria-label="服务商配置">
              <div className="ws-cp-stage-scroll">
                {noKeyYet ? (
                  <p className="ws-cp-onboard">
                    <DialogIcon name="spark" size={13} />
                    <span>选一个服务商，粘贴 API Key 并保存即可开始写稿与改稿；不填 Key 也可先体验排版与一键复制。</span>
                  </p>
                ) : null}

                <header className="ws-cp-masthead">
                  <div className="ws-cp-masthead-text">
                    <h3 className="ws-cp-title">{stageTitle}</h3>
                    <span className="ws-cp-host">{activeHost || '填写 OpenAI 兼容的接口地址'}</span>
                  </div>
                  <span className={`ws-cp-status is-${stageStatus.kind}`}>
                    <span className="ws-cp-status-dot" aria-hidden="true" />
                    {stageStatus.label}
                  </span>
                </header>

                <div className="ws-cp-ledger">
                  <label className="ws-cp-field">
                    <span className="ws-cp-field-label">名称</span>
                    <input
                      type="text"
                      className="ws-cp-input"
                      value={form.name}
                      readOnly={Boolean(busy)}
                      placeholder="例如 我的中转站"
                      onChange={e => setForm(prev => ({ ...prev, name: e.target.value }))}
                    />
                  </label>

                  <label className="ws-cp-field">
                    <span className="ws-cp-field-label">接口地址</span>
                    <input
                      type="text"
                      className="ws-cp-input is-mono"
                      value={form.baseUrl}
                      readOnly={Boolean(busy)}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="https://api.example.com/v1"
                      onChange={e => setForm(prev => ({ ...prev, baseUrl: e.target.value }))}
                    />
                  </label>

                  <div className="ws-cp-field">
                    <label className="ws-cp-field-label" htmlFor="ws-cp-apikey">API Key</label>
                    <div className="ws-cp-key-wrap">
                      <input
                        id="ws-cp-apikey"
                        type={showKey ? 'text' : 'password'}
                        className="ws-cp-input is-mono"
                        value={form.apiKey}
                        readOnly={Boolean(busy)}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={saved?.hasApiKey && !form.clearKey && !keyChanged ? '留空沿用已保存的密钥' : 'sk-...'}
                        onChange={e => setForm(prev => ({ ...prev, apiKey: e.target.value }))}
                      />
                      {form.apiKey ? (
                        <button
                          type="button"
                          className="ws-cp-eye"
                          aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                          onClick={() => setShowKey(v => !v)}
                        >
                          <DialogIcon name={showKey ? 'eyeOff' : 'eye'} size={14} />
                        </button>
                      ) : null}
                      {saved?.hasApiKey ? (
                        <span className={`ws-cp-key-seal${form.clearKey || keyChanged ? ' is-stale' : ''}`} title={form.clearKey ? '保存后将清除已存密钥' : '当前已保存的密钥'}>
                          <DialogIcon name="lock" size={10} />
                          <span>{saved.apiKeyMask}</span>
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                {keyChanged ? (
                  <p className="ws-cp-warn">
                    <DialogIcon name="alert" size={13} />
                    <span>接口已切换至新域名，请重新填写 API Key，旧密钥不会发往新地址。</span>
                  </p>
                ) : null}

                <section className="ws-cp-models-sec">
                  <div className="ws-cp-sec-head">
                    <div className="ws-cp-sec-title">
                      <h4>模型清单</h4>
                      <span className="ws-cp-count">{form.models.length}</span>
                    </div>
                    <button
                      type="button"
                      className={`ws-cp-fetch-btn${busy === 'fetch' ? ' is-spinning' : ''}`}
                      disabled={Boolean(busy) || !form.baseUrl.trim()}
                      onClick={fetchModels}
                    >
                      <DialogIcon name="refresh" size={12} />
                      <span>{busy === 'fetch' ? '正在拉取…' : '拉取模型列表'}</span>
                    </button>
                  </div>

                  {form.models.length ? (
                    <div className="ws-cp-models" role="list">
                      {form.models.map(m => (
                        <div key={m.id} className="ws-cp-model" role="listitem">
                          <code className="ws-cp-model-id" title={m.id}>{m.id}</code>
                          <label className="ws-cp-vision" title="允许此模型处理图片输入">
                            <input
                              type="checkbox"
                              checked={Boolean(m.supportsImages)}
                              disabled={Boolean(busy)}
                              onChange={e => setModel(m.id, { supportsImages: e.target.checked })}
                            />
                            <span className="ws-cp-switch" aria-hidden="true" />
                            <span>识图</span>
                          </label>
                          <button
                            type="button"
                            className="ws-cp-model-rm"
                            disabled={Boolean(busy)}
                            aria-label={`移除 ${m.id}`}
                            title="移除模型"
                            onClick={() => setModel(m.id, null)}
                          >
                            <DialogIcon name="close" size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="ws-cp-models-empty">暂无模型，可点右上角自动拉取，或在下方手动录入模型 ID。</p>
                  )}

                  <div className="ws-cp-add-model">
                    <input
                      type="text"
                      className="ws-cp-input is-mono"
                      value={newModel}
                      readOnly={Boolean(busy)}
                      spellCheck={false}
                      placeholder="输入模型 ID（如 deepseek-chat），回车加入"
                      onChange={e => setNewModel(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addModel() } }}
                    />
                    <button
                      type="button"
                      className="ws-cp-add-btn"
                      disabled={Boolean(busy) || !newModel.trim()}
                      onClick={addModel}
                    >
                      添加
                    </button>
                  </div>
                </section>
              </div>

              {notice ? (
                <div className={`ws-cp-notice${notice.bad ? ' is-bad' : ''}`} role={notice.bad ? 'alert' : 'status'}>
                  <DialogIcon name={notice.bad ? 'alert' : 'check'} size={13} />
                  <span>{notice.text}</span>
                </div>
              ) : null}

              <div className="ws-cp-bar">
                <div className="ws-cp-bar-left">
                  {saved ? (
                    <button type="button" className="ws-cp-link is-danger" disabled={Boolean(busy)} onClick={() => void remove()}>
                      删除服务商
                    </button>
                  ) : null}
                  {saved?.hasApiKey && !form.clearKey ? (
                    <button type="button" className="ws-cp-link is-danger" disabled={Boolean(busy)} onClick={() => setForm(prev => ({ ...prev, apiKey: '', clearKey: true }))}>
                      清除 Key
                    </button>
                  ) : null}
                </div>
                <div className="ws-cp-bar-right">
                  <button
                    type="button"
                    className="ws-cp-btn"
                    disabled={Boolean(busy) || !form.baseUrl.trim() || !form.models.length}
                    onClick={test}
                  >
                    {busy === 'test' ? <><span className="ws-md-spinner" aria-hidden="true" /><span>测试中…</span></> : '测试连通'}
                  </button>
                  <button
                    type="button"
                    className="ws-cp-btn is-primary"
                    disabled={Boolean(busy) || !form.baseUrl.trim()}
                    onClick={save}
                  >
                    {busy === 'save' ? <><span className="ws-md-spinner" aria-hidden="true" /><span>保存中…</span></> : '保存'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        <footer className="ws-md-foot">
          <span className="ws-md-foot-meta">API Key 只保存在本机浏览器扩展存储里，不会写进工作区备份（除非你在备份时主动勾选）</span>
          <span className="ws-md-foot-keys" aria-hidden="true"><span><kbd>Esc</kbd> 关闭</span></span>
        </footer>
      </div>
    </div>
  )
}
