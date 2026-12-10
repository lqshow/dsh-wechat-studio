// Node ESM hooks mirroring the Chrome build: imports made by src/ modules follow CHROME_ALIASES and
// src/ sources get CHROME_DEFINE. Everything else (node:test, tests, node_modules, chrome/) resolves normally.
// The hooks work both synchronously (module.registerHooks) and asynchronously (module.register on Node 20).
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CHROME_ALIASES, CHROME_DEFINE, REPO_ROOT } from '../../scripts/chrome-aliases.mjs'

const SRC = pathToFileURL(join(REPO_ROOT, 'src/')).href
const fromSrc = url => typeof url === 'string' && url.startsWith(SRC)
const then = (value, fn) => (typeof value?.then === 'function' ? value.then(fn) : fn(value))

export function resolve(specifier, context, nextResolve) {
  if (!fromSrc(context.parentURL)) return nextResolve(specifier, context)
  const key = specifier.startsWith('.') ? fileURLToPath(new URL(specifier, context.parentURL)) : specifier
  const target = CHROME_ALIASES[key]
  if (!target) return nextResolve(specifier, context)
  if (!target.startsWith(REPO_ROOT)) return nextResolve(target, context)
  return { url: pathToFileURL(target).href, shortCircuit: true }
}

/** Source of a src/ module with CHROME_DEFINE applied. */
export function applyDefine(source) {
  let out = String(source)
  for (const [from, to] of Object.entries(CHROME_DEFINE)) out = out.replaceAll(from, to)
  return out
}

export function load(url, context, nextLoad) {
  return then(nextLoad(url, context), result => (
    fromSrc(url) && result.format === 'module' ? { ...result, source: applyDefine(result.source) } : result
  ))
}

/** Install the hooks in this process (synchronous hooks when available, else the async loader thread). */
export async function installChromeNodeLoader() {
  const mod = await import('node:module')
  if (typeof mod.registerHooks === 'function') mod.registerHooks({ resolve, load })
  else mod.register(import.meta.url)
}
