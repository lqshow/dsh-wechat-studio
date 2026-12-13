import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STYLES, THEMES } from '../src/layout.js'
import { createToolbarPickers } from '../obsidian/toolbar-pickers.js'

function createFakeDom() {
  class FakeClassList {
    constructor(el) { this.el = el }
    _set() { return new Set(this.el.className.split(/\s+/).filter(Boolean)) }
    toggle(cls, force) {
      const s = this._set()
      const add = force === undefined ? !s.has(cls) : Boolean(force)
      if (add) s.add(cls)
      else s.delete(cls)
      this.el.className = [...s].join(' ')
    }
    remove(cls) { this.toggle(cls, false) }
    contains(cls) { return this._set().has(cls) }
  }

  class FakeStyle {
    constructor() { this.vars = new Map() }
    setProperty(k, v) { this.vars.set(k, String(v)) }
    getPropertyValue(k) { return this.vars.get(k) ?? '' }
  }

  class FakeElement {
    constructor(tag, doc) {
      this.tagName = tag.toUpperCase()
      this.ownerDocument = doc
      this.children = []
      this.attrs = new Map()
      this.dataset = {}
      this.style = new FakeStyle()
      this.className = ''
      this.classList = new FakeClassList(this)
      this.listeners = new Map()
      this.hidden = false
      this.disabled = false
      this.value = ''
      this._text = ''
      this._innerHTML = ''
    }
    get textContent() {
      if (this.children.length) return this.children.map(c => c.textContent).join('')
      return this._text
    }
    set textContent(v) {
      this.children = []
      this._innerHTML = ''
      this._text = String(v ?? '')
    }
    get innerHTML() { return this._innerHTML }
    set innerHTML(v) {
      this.children = []
      this._text = ''
      this._innerHTML = String(v ?? '')
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v))
      if (k === 'class') this.className = String(v)
    }
    getAttribute(k) { return this.attrs.get(k) ?? null }
    appendChild(child) {
      this.children.push(child)
      return child
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n)
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, [])
      this.listeners.get(type).push(fn)
    }
    dispatch(type, event = {}) {
      for (const fn of this.listeners.get(type) ?? []) {
        fn({ preventDefault() {}, target: this, ...event })
      }
    }
    click() { this.dispatch('click') }
    focus() { this.ownerDocument.activeElement = this }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this)
      for (const c of this.children) c.findAll(pred, out)
      return out
    }
    findByClass(cls) {
      return this.findAll(el => el.classList.contains(cls))
    }
  }

  const docListeners = new Map()
  const doc = {
    activeElement: null,
    createElement: tag => new FakeElement(tag, doc),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, [])
      docListeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type) ?? []
      docListeners.set(type, list.filter(f => f !== fn))
    },
    dispatch(type, event = {}) {
      for (const fn of docListeners.get(type) ?? []) {
        fn({ preventDefault() {}, ...event })
      }
    },
  }
  const rootEl = doc.createElement('div')
  const controlsEl = doc.createElement('div')
  rootEl.appendChild(controlsEl)
  return { doc, rootEl, controlsEl }
}

test('createToolbarPickers：渲染 15 套版式样张与 15 色墨池，点击切换并更新状态', () => {
  const { doc, rootEl, controlsEl } = createFakeDom()
  const changes = []
  let resetCount = 0

  const pickers = createToolbarPickers({
    rootEl,
    controlsEl,
    onChange: prefs => changes.push(prefs),
    onReset: () => { resetCount += 1 },
  })

  pickers.setPrefs({ style: 'min', theme: 'blue', color: null })
  pickers.setAvailability({ editable: true, hasOverride: true, busy: false })

  const styleCards = rootEl.findByClass('ws-pv-style-card')
  const themeCards = rootEl.findByClass('ws-pv-theme-card')
  assert.equal(styleCards.length, STYLES.length)
  assert.equal(themeCards.length, THEMES.length)

  const styleBtn = rootEl.findByClass('ws-pv-seg-style')[0]
  const themeBtn = rootEl.findByClass('ws-pv-seg-theme')[0]
  const stylePop = rootEl.findByClass('ws-pv-pop-style')[0]
  const themePop = rootEl.findByClass('ws-pv-pop-theme')[0]
  const backdrop = rootEl.findByClass('ws-pv-backdrop')[0]

  // 打开版式浮层，选中「宋韵」
  styleBtn.click()
  assert.equal(pickers.isOpen(), 'style')
  assert.equal(stylePop.hidden, false)
  assert.equal(themePop.hidden, true)
  assert.equal(backdrop.hidden, false)

  const songCard = styleCards.find(c => c.dataset.style === 'song')
  songCard.click()
  assert.equal(pickers.isOpen(), null)
  assert.equal(stylePop.hidden, true)
  assert.deepEqual(changes.at(-1), { style: 'song', theme: 'blue', color: null })
  assert.equal(styleBtn.findByClass('ws-pv-seg-val')[0].textContent, '宋韵')

  // 打开墨色浮层，点选「藏青金」
  themeBtn.click()
  assert.equal(pickers.isOpen(), 'theme')
  assert.equal(themePop.hidden, false)
  const navyCard = themeCards.find(c => c.dataset.theme === 'navy')
  navyCard.click()
  assert.deepEqual(changes.at(-1), { style: 'song', theme: 'navy', color: null })
  assert.equal(themeBtn.findByClass('ws-pv-seg-val')[0].textContent, '藏青金')

  // 自定义 HEX 输入并按 Enter 提交
  themeBtn.click()
  const hexInput = rootEl.findByClass('ws-pv-hex-input')[0]
  hexInput.value = '#3b82f6'
  hexInput.dispatch('keydown', { key: 'Enter' })
  assert.deepEqual(changes.at(-1), { style: 'song', theme: 'custom', color: '#3B82F6' })
  assert.equal(themeBtn.findByClass('ws-pv-seg-val')[0].textContent, '#3B82F6')
  assert.equal(rootEl.style.getPropertyValue('--ws-pv-main'), '#3B82F6')

  // Escape 收起浮层
  styleBtn.click()
  assert.equal(pickers.isOpen(), 'style')
  doc.dispatch('keydown', { key: 'Escape' })
  assert.equal(pickers.isOpen(), null)

  // 点击遮罩层收起浮层
  themeBtn.click()
  assert.equal(pickers.isOpen(), 'theme')
  backdrop.click()
  assert.equal(pickers.isOpen(), null)

  // 点击恢复默认
  const resetBtn = rootEl.findByClass('ws-pv-reset')[0]
  assert.equal(resetBtn.hidden, false)
  resetBtn.click()
  assert.equal(resetCount, 1)

  // 不可编辑时禁用并自动收起浮层
  styleBtn.click()
  pickers.setAvailability({ editable: false, hasOverride: true, busy: false })
  assert.equal(pickers.isOpen(), null)
  assert.equal(styleBtn.disabled, true)
  assert.equal(resetBtn.hidden, true)

  pickers.destroy()
})
