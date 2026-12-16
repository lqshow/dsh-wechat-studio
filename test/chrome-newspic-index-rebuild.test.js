import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installChromeNodeLoader } from './helpers/chrome-node-loader.mjs'

// 与 chrome-providers-engine.test.js 相同：src/ 的 Node 内置模块要走 chrome/shims
await installChromeNodeLoader()
const pageEvents = new EventTarget()
globalThis.addEventListener = pageEvents.addEventListener.bind(pageEvents)
const { createMemoryIdbBackend, createVfs, setDefaultVfs } = await import('../chrome/vfs.js')
setDefaultVfs(createVfs({
  backend: createMemoryIdbBackend(),
  bundledFiles: { '/bundled/package.json': readFileSync(new URL('../package.json', import.meta.url), 'utf8') },
}))
const { createChromeEngine } = await import('../chrome/engine.js')
delete globalThis.addEventListener

const post = (engine, path, body) => engine.transport(path, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

test('Chrome: after a sync/restore the work list is rebuilt from the work files', async () => {
  const vfs = createVfs({ backend: createMemoryIdbBackend() })
  await vfs.init()
  setDefaultVfs(vfs)
  const engine = createChromeEngine({ vfs, providerStore: { listPublic: async () => [] } })
  const a = (await post(engine, 'newspic/create', { title: '甲' })).work
  const b = (await post(engine, 'newspic/create', { title: '乙' })).work
  // 云同步三方合并：一端改、一端删时作品文件留下，但合并出的 index.json 里没有它
  await engine.newspicStore.indexStore.update(idx => { delete idx.items[b.id] })
  engine.newspicStore.reset()
  assert.deepEqual((await engine.transport('newspic/list')).items.map(w => w.id), [a.id], 'precondition: the merged index hides 乙')

  await engine.invalidateCaches({ restored: true })
  const ids = (await engine.transport('newspic/list')).items.map(w => w.id).sort()
  assert.deepEqual(ids, [a.id, b.id].sort())
})
