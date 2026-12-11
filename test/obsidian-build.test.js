import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import Module from 'node:module'
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'dist-obsidian')

test('build:obsidian 产出 main.js、manifest.json、styles.css，obsidian 保持外部依赖', () => {
  const result = spawnSync(process.execPath, ['scripts/build-obsidian.mjs'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr.trim(), '', result.stderr)
  for (const name of ['main.js', 'manifest.json', 'styles.css']) assert.ok(existsSync(join(OUT, name)), name)

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const manifest = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'))
  assert.equal(manifest.id, 'wechat-studio')
  assert.ok(!/obsidian/i.test(manifest.id))
  assert.equal(manifest.isDesktopOnly, true)
  assert.equal(manifest.version, pkg.version)

  const main = readFileSync(join(OUT, 'main.js'), 'utf8')
  assert.match(main, /require\("obsidian"\)/)
  assert.ok(statSync(join(OUT, 'main.js')).size < 2 * 1024 * 1024)
  assert.ok(!pkg.files.some(f => f.includes('dist-obsidian')))
})

test('build:obsidian 不删除 dist-obsidian/data.json（兼容软链接调试）', () => {
  mkdirSync(OUT, { recursive: true })
  const dataPath = join(OUT, 'data.json')
  const existed = existsSync(dataPath)
  const before = existed ? readFileSync(dataPath, 'utf8') : '{"cloudinary":{"cloudName":"keep-me"}}'
  if (!existed) writeFileSync(dataPath, before)
  try {
    const result = spawnSync(process.execPath, ['scripts/build-obsidian.mjs'], { cwd: ROOT, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(readFileSync(dataPath, 'utf8'), before)
  } finally {
    if (!existed && existsSync(dataPath)) unlinkSync(dataPath)
  }
})

// 最小的 obsidian 替身：只够打包产物完成加载与 onload 接线。
function fakeObsidian() {
  class Base {}
  class Plugin {
    constructor(app, manifest) { Object.assign(this, { app, manifest, views: {}, commands: [], tabs: [], ribbons: [], data: null }) }
    async loadData() { return this.data }
    async saveData(d) { this.data = d }
    registerView(type, factory) { this.views[type] = factory }
    addRibbonIcon(icon, title, cb) { this.ribbons.push({ icon, title, cb }) }
    addCommand(c) { this.commands.push(c) }
    addSettingTab(t) { this.tabs.push(t) }
  }
  return {
    Plugin, ItemView: Base, FileView: Base, MarkdownView: Base, TFile: Base, Modal: Base, PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin } },
    Setting: Base, Notice: class {}, debounce: fn => fn, requestUrl: async () => ({ status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0) }),
  }
}

test('（接上一条构建产物）打包后的 main.js 能加载并完成 onload 接线', async () => {
  const original = Module._load
  const stub = fakeObsidian()
  Module._load = function (request, ...rest) { return request === 'obsidian' ? stub : original.call(this, request, ...rest) }
  try {
    // 仓库根目录是 "type": "module"，CJS 产物要手动编译加载（Obsidian 有自己的加载器）
    const file = join(ROOT, 'dist-obsidian/main.js')
    const mod = new Module(file)
    mod.filename = file
    mod.paths = Module._nodeModulePaths(join(ROOT, 'dist-obsidian'))
    mod._compile(readFileSync(file, 'utf8'), file)
    const PluginClass = mod.exports.default
    const secrets = new Map()
    const app = {
      secretStorage: { getSecret: id => secrets.get(id) ?? null, setSecret: (id, v) => secrets.set(id, v) },
      workspace: { getActiveViewOfType: () => null },
    }
    const plugin = new PluginClass(app, { id: 'wechat-studio' })
    plugin.data = { style: 'neo', mp: { appId: 'wx', appSecret: 'should-not-load-from-data' } }
    secrets.set('wechat-studio-mp-secret', 'from-keychain')
    await plugin.onload()

    assert.deepEqual(plugin.commands.map(c => c.id), ['open-preview', 'copy', 'push-draft', 'transfer-feishu'])
    assert.ok(plugin.views['wechat-studio-preview'])
    assert.equal(plugin.ribbons[0].icon, 'newspaper')
    assert.equal(plugin.tabs.length, 1)
    assert.equal(plugin.settings.style, 'neo')
    assert.equal(plugin.settings.mp.appSecret, 'from-keychain')
    // 没有打开的 Markdown 笔记时，复制、推送和转存命令不可用
    assert.equal(plugin.commands[1].checkCallback(true), false)
    assert.equal(plugin.commands[2].checkCallback(true), false)
    assert.equal(plugin.commands[3].checkCallback(true), false)
    await plugin.saveSettings()
    assert.ok(!JSON.stringify(plugin.data).includes('from-keychain'))
  } finally {
    Module._load = original
  }
})
