import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'dist-obsidian')

test('build:obsidian 产出 main.js、manifest.json、styles.css，obsidian 保持外部依赖', () => {
  const result = spawnSync(process.execPath, ['scripts/build-obsidian.mjs'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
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
