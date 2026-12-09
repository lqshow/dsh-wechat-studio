// Node ESM hooks mirroring the Chrome build: imports made by src/ modules follow CHROME_ALIASES and
// src/ sources get CHROME_DEFINE. Everything else (node:test, tests, node_modules, chrome/) resolves normally.
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CHROME_ALIASES, CHROME_DEFINE, REPO_ROOT } from '../../scripts/chrome-aliases.mjs'

const SRC = pathToFileURL(join(REPO_ROOT, 'src/')).href
const fromSrc = url => typeof url === 'string' && url.startsWith(SRC)

export async function resolve(specifier, context, nextResolve) {
  if (!fromSrc(context.parentURL)) return nextResolve(specifier, context)
  const key = specifier.startsWith('.') ? fileURLToPath(new URL(specifier, context.parentURL)) : specifier
  const target = CHROME_ALIASES[key]
  if (!target) return nextResolve(specifier, context)
  if (!target.startsWith(REPO_ROOT)) return nextResolve(target, context)
  return { url: pathToFileURL(target).href, shortCircuit: true }
}

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context)
  if (!fromSrc(url) || result.format !== 'module') return result
  let source = String(result.source)
  for (const [from, to] of Object.entries(CHROME_DEFINE)) source = source.replaceAll(from, to)
  return { ...result, source }
}
