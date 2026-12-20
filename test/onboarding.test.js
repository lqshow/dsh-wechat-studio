import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { isHostLocal } from '../src/backup.js'
import { createHandler } from '../src/host.js'
import { renderLayout, renderWechatHtml } from '../src/layout.js'
import { NewspicStore } from '../src/newspic-store.js'
import { ONBOARDED_MARKER_FILE } from '../src/onboarding.js'
import { PREP_EMPTY } from '../src/prep.js'
import { runPreflight } from '../src/preflight.js'
import { SAMPLE_ARTICLE, SAMPLE_ARTICLE_MARKDOWN, SAMPLE_ARTICLE_TITLE } from '../src/sample-article.js'
import { JsonStore, Store } from '../src/store.js'
import { parseSvgCardBlock } from '../src/svg-cards.js'
import { renderSvgCard } from '../src/layout.js'

function mockCtx() {
  return {
    get(name) {
      if (name === 'connection') return { requestRejection: () => undefined }
      return undefined
    },
  }
}

async function callHandler(handler, method, path, body) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
  const req = Object.assign(Readable.from(payload ? [payload] : []), {
    method,
    url: `/wechat-studio/${path}`,
    headers: payload
      ? { 'content-type': 'application/json', 'content-length': String(payload.length) }
      : {},
  })
  let status = 200
  const chunks = []
  const res = {
    headersSent: false,
    writableEnded: false,
    setHeader() {},
    getHeader() { return undefined },
    writeHead(code) { status = code; this.headersSent = true; return this },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      this.headersSent = true
      this.writableEnded = true
      return this
    },
  }
  await handler(req, res)
  const text = Buffer.concat(chunks).toString('utf8')
  return { status, body: text ? JSON.parse(text) : null }
}

test('SAMPLE_ARTICLE: svg-phone card, table card, video minimal card, and interactive preflight hooks render cleanly', async () => {
  assert.equal(SAMPLE_ARTICLE.title, SAMPLE_ARTICLE_TITLE)
  assert.equal(SAMPLE_ARTICLE.titles, false)
  assert.ok(SAMPLE_ARTICLE.title.length <= 32, 'title stays within WeChat draft push 32-char limit')

  // 1. Verify svg-phone block parses and renders valid SMIL SVG
  const phoneMatch = /```svg-phone[\s\S]*?```/.exec(SAMPLE_ARTICLE_MARKDOWN)
  assert.ok(phoneMatch, 'contains svg-phone block')
  const parsedCard = parseSvgCardBlock(phoneMatch[0])
  assert.equal(parsedCard.kind, 'svg-phone')
  const renderedSvg = await renderSvgCard(parsedCard, { style: 'swiss', theme: 'orange' })
  assert.match(renderedSvg.html, /<svg\b/)
  assert.match(renderedSvg.html, /<animate/)

  // 2. Verify full article layout & WeChat fragment rendering
  const layout = await renderLayout(SAMPLE_ARTICLE_MARKDOWN, { style: 'swiss', theme: 'forest' })
  assert.match(layout.html, /DEMO 01/)
  assert.match(layout.html, /《60 秒排版直出实录》/)
  const fragment = await renderWechatHtml(SAMPLE_ARTICLE_MARKDOWN, { style: 'swiss', theme: 'forest' })
  assert.match(fragment.html, /<table\b/)

  // 3. Verify preflight catches 1 blocking placeholder + 2 warnings (long-paragraph + compliance-word)
  const preflightBefore = runPreflight({ markdown: SAMPLE_ARTICLE_MARKDOWN })
  assert.equal(preflightBefore.ok, false)
  assert.equal(preflightBefore.counts.blocking, 1)
  assert.deepEqual(
    preflightBefore.items.map(item => item.id).sort(),
    ['compliance-word', 'long-paragraph', 'placeholder'],
  )

  // 4. Verify following the sample instructions (removing placeholder, splitting at period with blank line, removing extreme word) clears all issues
  const cleaned = SAMPLE_ARTICLE_MARKDOWN
    .replace('[可补：改成你的笔名，或删掉这句]', '林月半子')
    .replace('就晚了。现在点开这一段', '就晚了。\n\n现在点开这一段')
    .replace('全网第一', '夸张宣传')
  const preflightAfter = runPreflight({ markdown: cleaned })
  assert.equal(preflightAfter.ok, true)
  assert.equal(preflightAfter.counts.blocking, 0)
  assert.equal(preflightAfter.counts.warn, 0)
})

test('isHostLocal isolates .onboarded.json from backups and cloud sync', () => {
  assert.equal(isHostLocal(ONBOARDED_MARKER_FILE), true)
  assert.equal(isHostLocal('.onboarded'), true)
  assert.equal(isHostLocal('onboarded.json'), false)
})

test('onboarding/seed: DSH & Antigravity share one-time empty workspace seeding, skip newspic, and never resurrect after delete', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ws-onboarding-'))
  try {
    const dshHandler = createHandler(mockCtx(), {
      store: new Store(root),
      prepStore: new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY }),
      newspicStore: new NewspicStore(root),
      hostLabel: 'dsh',
    })
    const agyHandler = createHandler(mockCtx(), {
      store: new Store(root),
      prepStore: new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY }),
      newspicStore: new NewspicStore(root),
      isolateSelection: true,
      selectionFile: join(root, '.antigravity-selection.json'),
      isolateModel: true,
      hostLabel: 'antigravity',
    })

    // Launching straight into newspic skips seeding without burning the onboarding marker
    const skipped = await callHandler(agyHandler, 'POST', 'onboarding/seed', { skipIfTargetModule: 'newspic' })
    assert.equal(skipped.status, 200)
    assert.equal(skipped.body.seeded, false)
    assert.equal(skipped.body.articles.length, 0)

    // Concurrent DSH + Antigravity startup seeds exactly one shared sample article
    const [r1, r2] = await Promise.all([
      callHandler(dshHandler, 'POST', 'onboarding/seed', {}),
      callHandler(agyHandler, 'POST', 'onboarding/seed', {}),
    ])
    assert.equal([r1.body.seeded, r2.body.seeded].filter(Boolean).length, 1)

    const dshState = await callHandler(dshHandler, 'GET', 'state')
    const agyState = await callHandler(agyHandler, 'GET', 'state')
    assert.equal(dshState.body.articles.length, 1)
    assert.equal(agyState.body.articles.length, 1)
    assert.equal(dshState.body.current.title, SAMPLE_ARTICLE_TITLE)
    assert.equal(agyState.body.current.title, SAMPLE_ARTICLE_TITLE)

    // Archive and permanently delete the sample article -> never resurrects
    const sampleId = dshState.body.current.id
    assert.equal((await callHandler(dshHandler, 'POST', 'articles/archive', { id: sampleId })).status, 200)
    assert.equal((await callHandler(dshHandler, 'POST', 'articles/delete', { id: sampleId })).status, 200)

    const afterDeleteDsh = await callHandler(dshHandler, 'POST', 'onboarding/seed', {})
    const afterDeleteAgy = await callHandler(agyHandler, 'POST', 'onboarding/seed', {})
    assert.equal(afterDeleteDsh.body.seeded, false)
    assert.equal(afterDeleteAgy.body.seeded, false)
    assert.equal(afterDeleteDsh.body.articles.length, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('onboarding/seed: existing workspace with prep notes or sync config is never polluted with sample article', async () => {
  const prepDir = await mkdtemp(join(tmpdir(), 'ws-onboarding-prep-'))
  const syncDir = await mkdtemp(join(tmpdir(), 'ws-onboarding-sync-'))
  try {
    const prepStore = new JsonStore(prepDir, { file: 'prep.json', empty: PREP_EMPTY })
    await prepStore.update(state => {
      state.notes.push({ id: 'n1', text: '已有备稿纸条', createdAt: new Date().toISOString() })
    })
    const prepHandler = createHandler(mockCtx(), {
      store: new Store(prepDir),
      prepStore,
      hostLabel: 'dsh',
    })
    const res1 = await callHandler(prepHandler, 'POST', 'onboarding/seed', {})
    assert.equal(res1.body.seeded, false)
    assert.equal(res1.body.articles.length, 0)

    await writeFile(join(syncDir, '.sync-config.json'), JSON.stringify({ backendKind: 'r2' }))
    const syncHandler = createHandler(mockCtx(), {
      store: new Store(syncDir),
      prepStore: new JsonStore(syncDir, { file: 'prep.json', empty: PREP_EMPTY }),
      hostLabel: 'antigravity',
    })
    const res2 = await callHandler(syncHandler, 'POST', 'onboarding/seed', {})
    assert.equal(res2.body.seeded, false)
    assert.equal(res2.body.articles.length, 0)
  } finally {
    await rm(prepDir, { recursive: true, force: true })
    await rm(syncDir, { recursive: true, force: true })
  }
})

test('README.md guard: local links, raw GitHub asset paths, internal anchors, and zero-key CLI examples stay valid', async () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const readme = await readFile(join(repoRoot, 'README.md'), 'utf8')

  // 1. All raw.githubusercontent.com/.../main/<path> assets exist in repo
  for (const match of readme.matchAll(/https:\/\/raw\.githubusercontent\.com\/lqshow\/dsh-wechat-studio\/main\/([^")\s]+)/g)) {
    assert.equal(existsSync(join(repoRoot, match[1])), true, `missing raw asset in repo: ${match[1]}`)
  }

  // 2. All relative Markdown & HTML href targets exist in repo
  for (const match of readme.matchAll(/(?:\]\(|href=")([^"#)\s]+)(?:#[^")\s]*)?[)"]/g)) {
    const target = match[1]
    if (/^(?:https?:|mailto:)/i.test(target)) continue
    assert.equal(existsSync(join(repoRoot, target)), true, `missing relative doc/asset link: ${target}`)
  }

  // 3. All internal #anchor links resolve to either an explicit <a id="..."> or a GFM heading slug
  const validAnchors = new Set()
  for (const m of readme.matchAll(/<a\s+id="([^"]+)"/g)) validAnchors.add(m[1])
  for (const m of readme.matchAll(/^#{1,6}\s+(.+)$/gm)) {
    const slug = m[1]
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/\s/g, '-')
    validAnchors.add(slug)
  }
  for (const match of readme.matchAll(/(?:\]\(|href=")#([^")\s]+)[)"]/g)) {
    assert.equal(validAnchors.has(match[1]), true, `broken internal anchor in README.md: #${match[1]}`)
  }

  // 4. No unescaped <placeholder> redirection traps in CLI quick-reference examples
  for (const match of readme.matchAll(/`wechat-studio [^`]+`/g)) {
    assert.doesNotMatch(match[0], /<[a-zA-Z]+>/, `CLI example contains shell redirection placeholder: ${match[0]}`)
  }

  // 5. Smoke-execute the README's zero-key CLI examples in an isolated temp workspace
  const execFileAsync = promisify(execFile)
  const cliBin = join(repoRoot, 'bin/wechat-studio.js')
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-readme-cli-'))
  try {
    const mdPath = join(tmpDir, 'article.md')
    const outHtml = join(tmpDir, 'preview.html')
    const dataDir = join(tmpDir, 'data')
    await writeFile(mdPath, SAMPLE_ARTICLE.markdown, 'utf8')

    const runCli = async args => {
      const { stdout } = await execFileAsync(process.execPath, [cliBin, ...args, '--data-dir', dataDir, '--json'], {
        cwd: tmpDir,
        timeout: 15000,
      })
      return JSON.parse(stdout)
    }

    const checkRes = await runCli(['check', mdPath])
    assert.equal(checkRes.ok, true)
    assert.equal(checkRes.passed, false)
    assert.equal(checkRes.counts.blocking, 1)
    assert.equal(checkRes.counts.warn, 2)

    const layoutRes = await runCli(['layout', mdPath, '--style', 'swiss', '--theme', 'forest', '--out', outHtml])
    assert.equal(layoutRes.ok, true)
    assert.equal(existsSync(outHtml), true)

    const deriveRes = await runCli(['derive', 'xhs', mdPath, '--prompt-only'])
    assert.equal(deriveRes.ok, true)
    assert.equal(deriveRes.promptOnly, true)
    assert.ok(typeof deriveRes.system === 'string' && deriveRes.system.length > 50)
    assert.ok(typeof deriveRes.user === 'string' && deriveRes.user.length > 50)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

