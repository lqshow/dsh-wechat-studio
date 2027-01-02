#!/usr/bin/env node
// 生成可独立构建、可直接推送到 lqshow/wechat-studio-obsidian 的精简发布仓库快照。
// 通过 esbuild metafile 自动追踪 obsidian/main.js 的全部传递依赖，无需手工维护文件白名单。
import { builtinModules } from 'node:module'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIST_IMAGE_OPS = join(ROOT, 'dist/image-ops.mjs')
const DIST_WEBP_OPS = join(ROOT, 'dist/webp-ops.mjs')

const STANDALONE_BUILD_SCRIPT = `#!/usr/bin/env node
import { builtinModules } from 'node:module'
import { copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIST_IMAGE_OPS = join(ROOT, 'dist/image-ops.mjs')
const DIST_WEBP_OPS = join(ROOT, 'dist/webp-ops.mjs')

const imageOpsSourcePlugin = {
  name: 'obsidian-image-ops-source',
  setup(b) {
    b.onResolve({ filter: /(?:image|webp)-ops\\.mjs$/ }, args => {
      if (!args.resolveDir) return undefined
      const target = resolve(args.resolveDir, args.path)
      if (target === DIST_IMAGE_OPS) return { path: join(ROOT, 'src/image-ops.js') }
      if (target === DIST_WEBP_OPS) return { path: join(ROOT, 'src/webp-ops.js'), namespace: 'file' }
      return undefined
    })
  },
}

await build({
  entryPoints: [join(ROOT, 'obsidian/main.js')],
  outfile: join(ROOT, 'main.js'),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'chrome120',
  external: ['obsidian', 'electron', ...builtinModules, ...builtinModules.map(m => \`node:\${m}\`)],
  plugins: [imageOpsSourcePlugin],
  loader: { '.wasm': 'binary' },
  preserveSymlinks: true,
  absWorkingDir: ROOT,
  logLevel: 'warning',
})
copyFileSync(join(ROOT, 'obsidian/styles.css'), join(ROOT, 'styles.css'))
`

function packageNameFromNodeModulesPath(relPath) {
  const normalized = relPath.replace(/\\/g, '/')
  const idx = normalized.indexOf('node_modules/')
  if (idx < 0) return null
  const tail = normalized.slice(idx + 'node_modules/'.length)
  const parts = tail.split('/')
  if (!parts[0]) return null
  return parts[0].startsWith('@') && parts[1] ? `${parts[0]}/${parts[1]}` : parts[0]
}

function resolveInstalledVersion(rootDir, pkgName, rootLock, fallback = null) {
  try {
    const pkgPath = join(rootDir, 'node_modules', ...pkgName.split('/'), 'package.json')
    const ver = JSON.parse(readFileSync(pkgPath, 'utf8'))?.version
    if (typeof ver === 'string' && ver.trim()) return ver.trim()
  } catch {}
  const locked = rootLock?.packages?.[`node_modules/${pkgName}`]?.version
  if (typeof locked === 'string' && locked.trim()) return locked.trim()
  return fallback
}

function createImageOpsPlugin(rootDir) {
  const target = join(rootDir, 'dist/image-ops.mjs')
  const webpTarget = join(rootDir, 'dist/webp-ops.mjs')
  return {
    name: 'obsidian-image-ops-source',
    setup(b) {
      b.onResolve({ filter: /(?:image|webp)-ops\.mjs$/ }, args => {
        if (!args.resolveDir) return undefined
        const resolved = resolve(args.resolveDir, args.path)
        if (resolved === target) return { path: join(rootDir, 'src/image-ops.js') }
        if (resolved === webpTarget) return { path: join(rootDir, 'src/webp-ops.js'), namespace: 'file' }
        return undefined
      })
    },
  }
}

export async function stageObsidianRelease({
  rootDir = ROOT,
  outDir,
  assetsDir = null,
  version = null,
  existingVersionsPath = null,
  releaseRepo = 'lqshow/wechat-studio-obsidian',
} = {}) {
  if (!outDir) throw new Error('stageObsidianRelease requires outDir')
  const absRoot = resolve(rootDir)
  const absOut = resolve(outDir)
  const rootPkg = JSON.parse(readFileSync(join(absRoot, 'package.json'), 'utf8'))
  const rawVersion = String(version ?? rootPkg.version).replace(/^v/i, '').trim()
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(rawVersion)) {
    throw new Error(`Invalid Obsidian release version: ${rawVersion}`)
  }

  const baseManifest = JSON.parse(readFileSync(join(absRoot, 'obsidian/manifest.json'), 'utf8'))
  const manifest = {
    ...baseManifest,
    version: rawVersion,
  }

  let existingVersions = {}
  if (existingVersionsPath && existsSync(existingVersionsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(existingVersionsPath, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existingVersions = parsed
    } catch {
      existingVersions = {}
    }
  }
  const versions = {
    ...existingVersions,
    [rawVersion]: manifest.minAppVersion,
  }

  // 用 esbuild 一次完成编译 + 全量传递依赖图收集
  const built = await build({
    entryPoints: [join(absRoot, 'obsidian/main.js')],
    bundle: true,
    write: false,
    metafile: true,
    format: 'cjs',
    platform: 'node',
    target: 'chrome120',
    external: ['obsidian', 'electron', ...builtinModules, ...builtinModules.map(m => `node:${m}`)],
    plugins: [createImageOpsPlugin(absRoot)],
    loader: { '.wasm': 'binary' },
    logLevel: 'warning',
    absWorkingDir: absRoot,
  })
  const mainJs = built.outputFiles[0].contents

  const sourceFiles = new Set(['obsidian/styles.css', 'obsidian/manifest.json'])
  const depPackages = new Set(['esbuild', 'obsidian'])
  const transitivePackages = new Set()

  for (const inputPath of Object.keys(built.metafile.inputs)) {
    const absInput = resolve(absRoot, inputPath)
    const rel = relative(absRoot, absInput).replace(/\\/g, '/')
    if (rel.startsWith('..')) continue
    if (rel.startsWith('node_modules/')) {
      const pkgName = packageNameFromNodeModulesPath(rel)
      if (!pkgName) continue
      if (rootPkg.devDependencies?.[pkgName]) depPackages.add(pkgName)
      else transitivePackages.add(pkgName)
      continue
    }
    sourceFiles.add(rel)
  }

  // 清空并写入独立发布仓库骨架
  rmSync(absOut, { recursive: true, force: true })
  mkdirSync(absOut, { recursive: true })

  for (const rel of [...sourceFiles].sort()) {
    const dest = join(absOut, rel)
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(join(absRoot, rel), dest)
  }

  const manifestJson = JSON.stringify(manifest, null, 2) + '\n'
  const versionsJson = JSON.stringify(versions, null, 2) + '\n'
  const stylesCss = readFileSync(join(absRoot, 'obsidian/styles.css'))

  writeFileSync(join(absOut, 'manifest.json'), manifestJson)
  writeFileSync(join(absOut, 'versions.json'), versionsJson)
  writeFileSync(join(absOut, 'styles.css'), stylesCss)
  copyFileSync(join(absRoot, 'obsidian/README.md'), join(absOut, 'README.md'))
  if (existsSync(join(absRoot, 'obsidian/README.zh-CN.md'))) {
    copyFileSync(join(absRoot, 'obsidian/README.zh-CN.md'), join(absOut, 'README.zh-CN.md'))
  }
  if (existsSync(join(absRoot, 'icon.svg'))) {
    copyFileSync(join(absRoot, 'icon.svg'), join(absOut, 'icon.svg'))
  }
  if (existsSync(join(absRoot, 'LICENSE'))) {
    copyFileSync(join(absRoot, 'LICENSE'), join(absOut, 'LICENSE'))
  }
  writeFileSync(join(absOut, '.gitignore'), 'node_modules/\nmain.js\ndata.json\n.DS_Store\n')

  let rootLock = null
  try {
    rootLock = JSON.parse(readFileSync(join(absRoot, 'package-lock.json'), 'utf8'))
  } catch {}

  // 锁定为当前实际安装的精确版本号（去掉 ^/~ 范围），防止独立仓库 npm install 拉到上游新版本导致可复现构建字节漂移。
  const devDependencies = Object.fromEntries(
    [...depPackages]
      .sort()
      .filter(name => rootPkg.devDependencies?.[name])
      .map(name => [name, resolveInstalledVersion(absRoot, name, rootLock, rootPkg.devDependencies[name])]),
  )
  const overrides = Object.fromEntries(
    [...transitivePackages]
      .sort()
      .map(name => [name, resolveInstalledVersion(absRoot, name, rootLock)])
      .filter(([, ver]) => Boolean(ver)),
  )
  const standalonePkg = {
    name: 'wechat-studio-obsidian',
    version: rawVersion,
    description: manifest.description,
    type: 'module',
    private: true,
    license: rootPkg.license || 'MIT',
    repository: {
      type: 'git',
      url: `git+https://github.com/${releaseRepo}.git`,
    },
    scripts: {
      build: 'node scripts/build.mjs',
    },
    devDependencies,
    ...(Object.keys(overrides).length ? { overrides } : {}),
  }
  writeFileSync(join(absOut, 'package.json'), JSON.stringify(standalonePkg, null, 2) + '\n')

  mkdirSync(join(absOut, 'scripts'), { recursive: true })
  writeFileSync(join(absOut, 'scripts/build.mjs'), STANDALONE_BUILD_SCRIPT)

  if (assetsDir) {
    const absAssets = resolve(assetsDir)
    mkdirSync(absAssets, { recursive: true })
    writeFileSync(join(absAssets, 'main.js'), mainJs)
    writeFileSync(join(absAssets, 'manifest.json'), manifestJson)
    writeFileSync(join(absAssets, 'styles.css'), stylesCss)
  }

  return {
    version: rawVersion,
    sourceFiles: [...sourceFiles].sort(),
    devDependencies,
    mainBytes: mainJs.length,
  }
}

function parseCliArgs(argv) {
  const opts = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out') opts.outDir = argv[++i]
    else if (arg === '--assets') opts.assetsDir = argv[++i]
    else if (arg === '--version') opts.version = argv[++i]
    else if (arg === '--existing-versions') opts.existingVersionsPath = argv[++i]
    else if (arg === '--repo') opts.releaseRepo = argv[++i]
  }
  return opts
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const opts = parseCliArgs(process.argv.slice(2))
  const res = await stageObsidianRelease(opts)
  console.log(`Staged Obsidian plugin v${res.version}: ${res.sourceFiles.length} source files, main.js ${res.mainBytes} bytes`)
}
