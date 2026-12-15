import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]
const CHROME_BIN = CHROME_CANDIDATES.find(p => fs.existsSync(p)) || null

async function runInHeadlessChrome(entryCode, { routes = {} } = {}) {
  assert.ok(CHROME_BIN, '未找到本地 Chrome / Chromium 可执行文件，浏览器实测用例禁止假跳过')
  const built = await build({
    stdin: {
      contents: entryCode,
      resolveDir: ROOT,
      loader: 'js',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    write: false,
  })
  const bundleCode = built.outputFiles[0].text

  let resolveResult
  const resultPromise = new Promise(resolve => { resolveResult = resolve })

  const htmlDoc = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>xhs-template-browser-test</title></head>
<body>
  <div id="live-stage" style="width:378px;height:504px;position:relative;overflow:hidden;"></div>
  <script src="/bundle.js"></script>
</body>
</html>`

  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    if (pathname === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(bundleCode)
      return
    }
    if (pathname === '/result' && req.method === 'POST') {
      const chunks = []
      req.on('data', chunk => chunks.push(chunk))
      req.on('end', () => {
        res.writeHead(204)
        res.end()
        resolveResult(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      })
      return
    }
    if (Object.hasOwn(routes, pathname)) {
      routes[pathname](req, res)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(htmlDoc)
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const chrome = spawn(CHROME_BIN, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--window-size=1280,1024',
    `http://127.0.0.1:${port}/`,
  ], { stdio: 'ignore' })

  let timeoutId
  try {
    return await Promise.race([
      resultPromise,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('等待 Headless Chrome 执行超时')), 15_000)
      }),
    ])
  } finally {
    clearTimeout(timeoutId)
    chrome.kill('SIGKILL')
    await new Promise(resolve => server.close(resolve))
  }
}

test('屏外隔离 ShadowRoot 测量与主画布缩放挂载产生完全一致的几何与字样，并彻底清理宿主节点', async () => {
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAYAAAD+Bd/7AAAAFElEQVR4nGP8z8Dwn4EIwDiqEFAAANf4AwV3k9tEAAAAAElFTkSuQmCC',
    'base64',
  )
  const result = await runInHeadlessChrome(`
    import { balanceXhsArtboard } from './client/xhs-card-balance.js'
    import {
      buildCardStyleText,
      resolveArtboardClassName,
      resolveXhsThemeVars,
      themeVarsToCssText,
    } from './client/xhs-card-html.js'
    import { measureOffscreenXhsCard } from './client/xhs-card-render.js'
    import { readXhsProofPage } from './client/xhs-free-layout.js'
    import { freezeXhsTemplateCapture, measureFrozenXhsDeck } from './client/xhs-template-capture.js'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    ;(async () => {
      try {
        const card = {
          kind: 'steps',
          badge: '青绿长卷',
          heading: '三处渡口整理读书笔记',
          lines: [
            '摘录：记下触动原话',
            '归类：按当前问题串联',
            '复读：周末挑一条重看',
          ],
          visualMatch: {
            titleFont: 'Songti SC, Georgia, serif',
            titleSize: 62,
            titleWeight: 700,
            bodySize: 30,
            bodyWeight: 400,
          },
          html: \`
            <header class="cd-header" style="display:flex;flex-direction:row;justify-content:space-between;align-items:center">
              <span>青绿长卷</span><span>02 / 05</span>
            </header>
            <main class="cd-main" style="display:flex;flex-direction:column;gap:24px;flex:1">
              <h1 style="font-family:'Songti SC',Georgia,serif;font-size:58px;font-weight:700;color:var(--xhs-ink)">三处渡口整理读书笔记</h1>
              <p style="font-size:26px;color:var(--xhs-ink)">第一处渡口先做摘录，记下真正触动自己的那句原话与页码。</p>
              <p style="font-size:26px;color:var(--xhs-ink)">第二处渡口按当前手头正在解决的问题做归类，保持脉络清晰。</p>
              <img src="/valid.png" alt="笔记示意" style="width:640px;height:240px;object-fit:contain" />
              <svg viewBox="0 0 944 200" style="width:944px;height:200px">
                <path d="M0 160 Q240 90 480 140 T944 120 L944 200 L0 200 Z" fill="var(--xhs-accent)" fill-opacity="0.24" />
                <circle cx="820" cy="48" r="20" fill="var(--xhs-accent-2)" />
              </svg>
            </main>
            <footer class="cd-footer" style="display:flex;justify-content:space-between;margin-top:auto">
              <span>@林月半子</span><span>02 / 05</span>
            </footer>
          \`,
          pageCss: '.xhs-artboard .cd-header { border-bottom: 1px solid var(--xhs-accent-line); padding-bottom: 12px; }',
        }

        const deckOpts = {
          mode: 'auto',
          deckStyle: 'editorial',
          tweaks: {
            preset: 'emerald',
            surface: '#F6FAF8',
            ink: '#10231F',
            accent: '#127C64',
            accent2: '#C84B36',
            font: 'serif',
          },
          customCss: '.xhs-artboard main p { line-height: 1.5; }',
        }

        // 1. Mount live zoomed card (0.35x) inside #live-stage just like XhsArtboardShadow
        const liveHost = document.createElement('div')
        liveHost.style.cssText = 'width:1080px;height:1440px;transform:scale(0.35);transform-origin:0 0;'
        const liveShadow = liveHost.attachShadow({ mode: 'open' })
        const styleEl = document.createElement('style')
        styleEl.textContent = buildCardStyleText({ customCss: deckOpts.customCss, pageCss: card.pageCss })
        const liveArtboard = document.createElement('div')
        liveArtboard.className = resolveArtboardClassName(card, deckOpts)
        liveArtboard.style.cssText = themeVarsToCssText(resolveXhsThemeVars(deckOpts))
        liveArtboard.innerHTML = card.html
        const balanceSheet = document.createElement('style')
        liveShadow.append(styleEl, liveArtboard, balanceSheet)
        document.getElementById('live-stage').appendChild(liveHost)

        await document.fonts.ready
        await Promise.allSettled([...liveArtboard.querySelectorAll('img')].map(img => img.decode()))
        balanceXhsArtboard(liveArtboard, balanceSheet, card.visualMatch)
        const live = readXhsProofPage(liveArtboard)

        // 2. Measure same card offscreen
        const off = await measureOffscreenXhsCard(card, { ...deckOpts, index: 1, total: 5 })

        // 3. Frozen deck measurement: reuse live DOM when identity+revision match, isolate offscreen when revision differs
        const runRecord = {
          id: 'r6',
          createdAt: '2026-12-14T10:00:00.000Z',
          payload: { ...deckOpts, cards: [card] },
        }
        const frozen = freezeXhsTemplateCapture({
          articleId: 'a1',
          runId: 'r6',
          xhsRuns: [runRecord],
        })
        const reused = await measureFrozenXhsDeck(frozen, {
          liveMount: {
            articleId: 'a1',
            runId: 'r6',
            revisionToken: frozen.revisionToken,
            themeKey: frozen.themeKey,
            roots: [liveArtboard],
          },
        })

        // 4. Broken image card & throwing inspect callback must still leave 0 offscreen hosts
        const brokenCard = {
          ...card,
          html: card.html.replace('/valid.png', '/missing-404.png'),
        }
        const brokenMeasured = await measureOffscreenXhsCard(brokenCard, { ...deckOpts, imageTimeoutMs: 800 })
        let threwCleanly = false
        try {
          await measureOffscreenXhsCard(card, {
            ...deckOpts,
            onInspect() { throw new Error('boom_in_inspect') },
          })
        } catch {
          threwCleanly = true
        }

        const remainingHosts = document.querySelectorAll('[data-xhs-measure-host]').length
        await report({
          live,
          offscreen: off.page,
          reusedLive: reused.usedLive,
          reusedVisual: reused.pages[0]?.visual,
          brokenFlag: brokenMeasured.page?.broken,
          threwCleanly,
          remainingHosts,
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `, {
    routes: {
      '/valid.png': (_req, res) => {
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
        res.end(onePixelPng)
      },
      '/missing-404.png': (_req, res) => {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('not found')
      },
    },
  })

  assert.equal(result.error, undefined, result.error)
  assert.ok(result.offscreen.text.length > 0)
  assert.deepEqual(result.offscreen.visual, result.live.visual)
  assert.equal(result.reusedLive, true)
  assert.deepEqual(result.reusedVisual, result.live.visual)
  assert.equal(result.brokenFlag, true)
  assert.equal(result.threwCleanly, true)
  assert.equal(result.remainingHosts, 0)
})

test('Task 8: 脱敏 SVG 样张在真实浏览器以独立 <img> 加载，比例为 3:4、主插画可见且零原始资源请求', async () => {
  const forbiddenHits = []
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAYAAAD+Bd/7AAAAFElEQVR4nGP8z8Dwn4EIwDiqEFAAANf4AwV3k9tEAAAAAElFTkSuQmCC',
    'base64',
  )
  const result = await runInHeadlessChrome(`
    import { freezeXhsTemplateCapture, measureFrozenXhsDeck, buildCapturedTemplatePreviews } from './client/xhs-template-capture.js'

    const report = payload => fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    ;(async () => {
      try {
        const card = {
          kind: 'steps',
          badge: 'ONLY_719 栏目',
          heading: 'ONLY_719 标题',
          lines: ['ONLY_719 第一条', 'ONLY_719 第二条'],
          html: \`
            <header class="cd-header" style="display:flex;justify-content:space-between">
              <span>ONLY_719 栏目</span><span>02 / 05</span>
            </header>
            <main class="cd-main" style="display:flex;flex-direction:column;gap:24px;flex:1">
              <h1 style="font-size:60px;color:var(--xhs-ink)">ONLY_719 标题</h1>
              <p style="font-size:28px;color:var(--xhs-ink)">ONLY_719 第一条：验证预览不携带任何原稿文案。</p>
              <p style="font-size:28px;color:var(--xhs-ink)">ONLY_719 第二条：保留构图层次与装饰路径。</p>
              <img src="\${location.origin}/source-origin-photo.png" alt="ONLY_719 原图" style="width:640px;height:220px" />
              <svg viewBox="0 0 944 240" style="width:944px;height:240px">
                <path d="M0 190 Q240 95 480 155 T944 125 L944 240 L0 240 Z" fill="var(--xhs-accent)" fill-opacity="0.28" />
                <circle cx="810" cy="54" r="22" fill="var(--xhs-accent-2)" />
              </svg>
            </main>
          \`,
        }
        const deckOpts = {
          mode: 'auto',
          deckStyle: 'editorial',
          tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', font: 'serif' },
        }
        const frozen = freezeXhsTemplateCapture({
          articleId: 'a1',
          runId: 'r6',
          xhsRuns: [{ id: 'r6', payload: { ...deckOpts, cards: [card] } }],
        })
        const measured = await measureFrozenXhsDeck(frozen)
        const { spec, previews } = buildCapturedTemplatePreviews(frozen, measured)
        const svg = previews.interior || ''

        // 用独立 blob URL 加载进 <img> 并绘制到 270×360 canvas，检查比例与主插画/强调色像素可见
        const blob = new Blob([svg], { type: 'image/svg+xml' })
        const url = URL.createObjectURL(blob)
        const img = new Image()
        await new Promise((resolve, reject) => {
          img.onload = resolve
          img.onerror = () => reject(new Error('svg_preview_load_failed:' + JSON.stringify({
            keys: Object.keys(previews),
            excluded: measured.layoutSelection?.styleResult?.excludedPages,
            svgLen: svg.length,
            svgHead: svg.slice(0, 200),
          })))
          img.src = url
        })
        const canvas = document.createElement('canvas')
        canvas.width = 270
        canvas.height = 360
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, 270, 360)
        const data = ctx.getImageData(0, 0, 270, 360).data
        let nonPaperPixels = 0
        let accentPixels = 0
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2]
          if (Math.abs(r - 246) + Math.abs(g - 250) + Math.abs(b - 248) > 18) nonPaperPixels += 1
          // 检测青绿或朱红主插画像素
          if ((g > r + 15 && g > b + 5) || (r > g + 45 && r > b + 45)) accentPixels += 1
        }
        URL.revokeObjectURL(url)
        await report({
          previewRoles: Object.keys(previews),
          svg,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          nonPaperPixels,
          accentPixels,
          layoutCount: spec.layouts.length,
        })
      } catch (err) {
        await report({ error: String(err && err.stack || err) })
      }
    })()
  `, {
    routes: {
      '/source-origin-photo.png': (_req, res) => {
        forbiddenHits.push('source-origin-photo')
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
        res.end(onePixelPng)
      },
    },
  })

  assert.equal(result.error, undefined, result.error)
  assert.deepEqual(result.previewRoles, ['interior'])
  assert.match(result.svg, /viewBox="0 0 1080 1440"/)
  assert.doesNotMatch(result.svg, /ONLY_719|source-origin-photo|<image|<foreignObject|<text\b|href=/i)
  assert.equal(result.naturalWidth, 1080)
  assert.equal(result.naturalHeight, 1440)
  assert.ok(result.nonPaperPixels > 500, '样张应绘制可见版式元素')
  assert.ok(result.accentPixels > 50, '样张应绘制可见主插画/强调色像素')
  // 注意：采集阶段测量原页时浏览器会加载 1 次原图，样张加载进 <img> 时不应产生第二次请求
  assert.equal(forbiddenHits.length, 1, '预览 SVG 加载过程不应请求来源图片资源')
})
