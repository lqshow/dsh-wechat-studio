import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { stageObsidianRelease } from '../scripts/stage-obsidian-release.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

test('stageObsidianRelease 产出精简自包含仓库，可独立构建出逐字节一致的 main.js', async () => {
  const work = mkdtempSync(join(tmpdir(), 'ws-obs-stage-'))
  try {
    const stagedDir = join(work, 'repo')
    const assetsDir = join(work, 'assets')
    const prevVersionsPath = join(work, 'prev-versions.json')
    writeFileSync(prevVersionsPath, JSON.stringify({ '0.4.13': '1.11.4' }, null, 2))

    const res = await stageObsidianRelease({
      rootDir: ROOT,
      outDir: stagedDir,
      assetsDir,
      version: 'v0.4.15',
      existingVersionsPath: prevVersionsPath,
    })

    assert.equal(res.version, '0.4.15')
    assert.ok(res.sourceFiles.includes('src/webp-ops.js'), 'staged release must include WebP ops source')
    assert.equal(res.sourceFiles.includes('dist/webp-ops.mjs'), false, 'staged release must not depend on prebuilt WebP ops')
    for (const file of ['manifest.json', 'versions.json', 'styles.css', 'README.md', 'README.zh-CN.md', 'icon.svg', 'LICENSE', 'package.json', '.gitignore', 'scripts/build.mjs']) {
      assert.ok(existsSync(join(stagedDir, file)), `missing staged file: ${file}`)
    }
    for (const asset of ['main.js', 'manifest.json', 'styles.css']) {
      assert.ok(existsSync(join(assetsDir, asset)), `missing release asset: ${asset}`)
    }

    // manifest.json 与 versions.json 严格符合 Obsidian 审核要求（无 v 前缀、合并历史版本、英文句号结尾）
    const manifest = JSON.parse(readFileSync(join(stagedDir, 'manifest.json'), 'utf8'))
    const versions = JSON.parse(readFileSync(join(stagedDir, 'versions.json'), 'utf8'))
    assert.equal(manifest.version, '0.4.15')
    assert.equal(manifest.id, 'wechat-studio')
    assert.equal(manifest.isDesktopOnly, true)
    assert.match(manifest.name, /^[A-Za-z0-9 ()+-]+$/, 'name must use Basic Latin characters only')
    assert.doesNotMatch(manifest.name, /\b(obsidian|plugin)\b/i)
    assert.ok(manifest.description.endsWith('.'), 'description must end with an ASCII period')
    assert.ok(manifest.description.length <= 250, 'description must be <= 250 chars')
    assert.doesNotMatch(manifest.description, /^This is a plugin/i)
    assert.deepEqual(versions, { '0.4.13': '1.11.4', '0.4.15': manifest.minAppVersion })

    // 精简仓库 package.json 必须锁定精确安装版本（不能残留 ^/~ 范围），防止独立 npm install 时上游发新小版本导致字节漂移
    const stagedPkg = JSON.parse(readFileSync(join(stagedDir, 'package.json'), 'utf8'))
    for (const [name, spec] of Object.entries(stagedPkg.devDependencies ?? {})) {
      assert.doesNotMatch(spec, /^[\^~><=*]/, `devDependency ${name} must be pinned to an exact version, got ${spec}`)
      const installed = JSON.parse(readFileSync(join(ROOT, 'node_modules', ...name.split('/'), 'package.json'), 'utf8')).version
      assert.equal(spec, installed, `devDependency ${name} should match installed version`)
    }

    // 同步工作流必须使用 rsync -ac（按内容校验），防止同秒且等长版本变更被跳过
    const workflow = readFileSync(join(ROOT, '.github/workflows/release-obsidian.yml'), 'utf8')
    assert.match(workflow, /rsync\s+-ac\b/)

    // 精简快照不包含无关的 monorepo 目录
    for (const excluded of ['chrome', 'antigravity', 'bin', 'docs']) {
      assert.equal(existsSync(join(stagedDir, excluded)), false, `should not copy ${excluded}/`)
    }

    // 源码安全红线：obsidian/*.js 不含任何 innerHTML 赋值
    for (const rel of res.sourceFiles.filter(f => f.startsWith('obsidian/') && f.endsWith('.js'))) {
      const code = readFileSync(join(stagedDir, rel), 'utf8')
      assert.doesNotMatch(code, /\.\s*innerHTML\s*=/, `innerHTML assignment found in ${rel}`)
    }

    // 独立复现构建：挂载 node_modules 后直接跑 staged 仓库自带的 scripts/build.mjs
    symlinkSync(join(ROOT, 'node_modules'), join(stagedDir, 'node_modules'))
    const buildRes = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: stagedDir, encoding: 'utf8' })
    assert.equal(buildRes.status, 0, buildRes.stderr)
    assert.equal(buildRes.stderr.trim(), '', buildRes.stderr)

    const reproducedMain = readFileSync(join(stagedDir, 'main.js'))
    const assetMain = readFileSync(join(assetsDir, 'main.js'))
    assert.equal(Buffer.compare(reproducedMain, assetMain), 0, 'reproduced main.js must match release asset byte-for-byte')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
