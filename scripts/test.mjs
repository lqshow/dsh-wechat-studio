// Expand test files ourselves: Windows cmd does not expand globs, and Node's
// directory discovery differs between supported Node releases.
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const files = readdirSync(new URL('../test/', import.meta.url))
  .filter(name => name.endsWith('.test.js'))
  .sort()
  .map(name => new URL(`../test/${name}`, import.meta.url))
const { fileURLToPath } = await import('node:url')
// Run the Chrome extension build test last and alone: it bundles the whole
// extension, and running it alongside the headless-Chrome UI tests starves
// them of CPU on small CI runners.
const SERIAL_LAST = new Set(['chrome-build.test.js'])
const isLast = url => SERIAL_LAST.has(url.pathname.split('/').pop())
let status = 0
for (const batch of [files.filter(f => !isLast(f)), files.filter(isLast)]) {
  if (!batch.length) continue
  const result = spawnSync(process.execPath, ['--test', ...batch.map(fileURLToPath), ...process.argv.slice(2)], { stdio: 'inherit' })
  if (result.error) throw result.error
  status ||= result.status ?? 1
}
process.exitCode = status
