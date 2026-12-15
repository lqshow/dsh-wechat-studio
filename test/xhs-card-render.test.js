import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { test } from 'node:test'
import { build } from 'esbuild'
import { drawCardFallbackToCanvas, freezeOrthogonalWritingModes } from '../client/xhs-card-render.js'

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]
const CHROME_BIN = CHROME_CANDIDATES.find(p => fs.existsSync(p)) || null

test('Canvas 2D 连续回退帧独立缩放并在绘制前清除上一帧', async () => {
  for (const [width, height, scale] of [[2160, 2880, 2], [540, 720, 0.5]]) {
    let transform = [1, 1]
    const drawnText = new Map()
    const clears = []
    const ctx = {
      setTransform(x, _b, _c, y) { transform = [x, y] },
      scale(x, y) { transform = [transform[0] * x, transform[1] * y] },
      clearRect(...rect) {
        clears.push({ rect, transform })
        drawnText.clear()
      },
      measureText(text) { return { width: text.length * 24 } },
      fillText(text) { drawnText.set(text, transform) },
      save() {},
      restore() {},
      beginPath() {},
      roundRect() {},
      fill() {},
      stroke() {},
      moveTo() {},
      lineTo() {},
    }
    const canvas = { width, height, getContext: () => ctx }

    await drawCardFallbackToCanvas(canvas, { kind: 'list', heading: '第一帧', lines: ['原先的条目'] }, {})
    assert.deepEqual(drawnText.get('第一帧'), [scale, scale])
    await drawCardFallbackToCanvas(canvas, { kind: 'list', heading: '第二帧', lines: ['替换的条目'] }, {})
    assert.deepEqual(drawnText.get('第二帧'), [scale, scale])
    assert.equal(drawnText.has('第一帧'), false)
    assert.deepEqual(clears, Array.from({ length: 2 }, () => ({
      rect: [0, 0, width, height], transform: [1, 1],
    })))
  }
})

test('freezeOrthogonalWritingModes 仅冻结水平父容器下的竖排根节点，不触碰嵌套子节点与 SVG', () => {
  const prevGetComputedStyle = globalThis.getComputedStyle
  const makeEl = ({ writingMode = 'horizontal-tb', display = 'block', width = '40px', height = '800px', inSvg = false, parent = null } = {}) => {
    const props = new Map()
    const el = {
      parentElement: parent,
      closest: sel => (sel === 'svg' && inSvg ? {} : null),
      style: {
        setProperty(name, value, priority) {
          props.set(name, { value, priority })
        },
      },
      _props: props,
      _cs: { writingMode, display, width, height },
    }
    return el
  }
  const parentHoriz = makeEl({ writingMode: 'horizontal-tb' })
  const railRoot = makeEl({ writingMode: 'vertical-rl', display: 'block', width: '41.25px', height: '820.5px', parent: parentHoriz })
  const nestedSpan = makeEl({ writingMode: 'vertical-rl', display: 'block', width: '20px', height: '100px', parent: railRoot })
  const inlineVert = makeEl({ writingMode: 'vertical-rl', display: 'inline', width: 'auto', height: 'auto', parent: parentHoriz })
  const svgVert = makeEl({ writingMode: 'vertical-rl', display: 'block', width: '20px', height: '100px', inSvg: true, parent: parentHoriz })
  const normalBlock = makeEl({ writingMode: 'horizontal-tb', display: 'flex', width: '743px', height: '821px', parent: parentHoriz })
  const artboard = { querySelectorAll: () => [parentHoriz, railRoot, nestedSpan, inlineVert, svgVert, normalBlock] }

  globalThis.getComputedStyle = el => el._cs
  try {
    const count = freezeOrthogonalWritingModes(artboard)
    assert.equal(count, 1)
    assert.deepEqual(railRoot._props.get('width'), { value: '41.25px', priority: 'important' })
    assert.deepEqual(railRoot._props.get('height'), { value: '820.5px', priority: 'important' })
    assert.deepEqual(railRoot._props.get('flex-shrink'), { value: '0', priority: 'important' })
    assert.equal(nestedSpan._props.size, 0)
    assert.equal(inlineVert._props.size, 0)
    assert.equal(svgVert._props.size, 0)
    assert.equal(normalBlock._props.size, 0)
  } finally {
    globalThis.getComputedStyle = prevGetComputedStyle
  }
})

test('SVG foreignObject 导出含竖排侧栏（writing-mode: vertical-rl）的 flex 布局时不发生正文下移错位', { skip: !CHROME_BIN }, async () => {
  const bundled = await build({
    entryPoints: ['client/xhs-card-render.js'],
    bundle: true,
    format: 'iife',
    globalName: 'XhsCardRender',
    platform: 'browser',
    write: false,
  })
  const bundleCode = bundled.outputFiles[0].text
  const card = {
    kind: 'compare',
    heading: '三项表单直出与同台精修',
    pageCss: `
      .xhs-artboard .p2-sheet { display:flex; flex-direction:column; height:100%; padding:52px 64px 56px; justify-content:space-between; }
      .xhs-artboard .p2-top { display:flex; justify-content:space-between; border-bottom:1px solid var(--xhs-line); padding-bottom:14px; font-size:19px; }
      .xhs-artboard .p2-hero { display:flex; justify-content:space-between; gap:32px; margin-top:24px; }
      .xhs-artboard .p2-title { font-size:58px; line-height:1.15; font-weight:700; margin:0 0 12px; }
      .xhs-artboard .p2-stage { display:flex; gap:32px; flex:1; margin:24px 0; align-items:stretch; }
      .xhs-artboard .p2-content { flex:1; display:flex; flex-direction:column; justify-content:space-between; }
      .xhs-artboard .p2-shot { border-top:1px solid var(--xhs-line); border-bottom:1px solid var(--xhs-line); padding:16px 0; }
      .xhs-artboard .p2-box { width:100%; height:290px; background:#EAE4DC; }
      .xhs-artboard .p2-split { display:grid; grid-template-columns:0.35fr 0.65fr; gap:36px; border-bottom:1px solid var(--xhs-line); padding:18px 0; }
      .xhs-artboard .p2-foot { border-top:1px solid var(--xhs-ink); padding-top:16px; display:flex; justify-content:space-between; font-size:20px; }
    `,
    html: `
      <div class="p2-sheet">
        <header class="p2-top"><span>MONOCLE SPECIAL</span><span>PAGE 02 — 07</span></header>
        <section class="p2-hero"><div><h1 class="p2-title">三项表单直出与同台精修</h1></div></section>
        <main class="p2-stage">
          <aside class="mono-rail">生成与剪辑同工作台 · 真人感种草实录</aside>
          <div class="p2-content">
            <figure class="p2-shot"><div class="p2-box"></div><figcaption style="margin-top:10px;font-size:18px">FIG 1.1</figcaption></figure>
            <div class="p2-articles">
              <article class="p2-split"><div>01 / INPUT FORM</div><p>不用内置模特，上传自己的灰底全身照与商品图，补一句自然口播说明即可生成完整竖屏成片。</p></article>
              <article class="p2-split"><div>02 / AUTO SCENE</div><p>眼镜、条纹外套与杯身标识全程不走样，自动配齐傍晚街边咖啡店门头、侧光与轻微晃动。</p></article>
              <article class="p2-split"><div>03 / IN-PLACE EDIT</div><p>补一句话加好逐词动态字幕、定格与压低配乐，并自动截帧检查错字与跳帧问题。</p></article>
            </div>
          </div>
        </main>
        <footer class="p2-foot"><span>不用下载换软件</span><span>38s QUICK RE-EDIT →</span></footer>
      </div>
    `,
  }
  const opts = {
    index: 1,
    total: 7,
    deckStyle: 'editorial',
    tweaks: { preset: 'editorial', scale: 1, density: 1, radius: 4, font: 'serif', decor: 'none' },
    customCss: '.xhs-artboard .mono-rail { writing-mode:vertical-rl; letter-spacing:0.22em; font-size:18px; color:var(--xhs-ink3); border-right:1px solid var(--xhs-line); padding-right:14px; }',
  }
  const htmlDoc = `<!doctype html><html><head><meta charset="utf-8" /></head><body style="margin:0">
<script src="/bundle.js" charset="utf-8"></script>
<script>
(async () => {
  const report = payload => fetch('/result', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  try {
    const { blob } = await window.XhsCardRender.renderCardToBlob(${JSON.stringify(card)}, ${JSON.stringify(opts)});
    const imgUrl = URL.createObjectURL(blob);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('PNG decode failed'));
      el.src = imgUrl;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    // 扫描 FIG 1.1 下方正文区（1x y=750..1350 -> 2x y=1500..2700）的深色文字像素
    const data = ctx.getImageData(600, 1500, 1200, 1200).data;
    let firstDarkY = -1;
    let lastDarkY = -1;
    for (let y = 0; y < 1200; y++) {
      let darkCount = 0;
      for (let x = 0; x < 1200; x += 4) {
        const i = (y * 1200 + x) * 4;
        if (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11 < 120) darkCount++;
      }
      if (darkCount > 8) {
        if (firstDarkY === -1) firstDarkY = (1500 + y) / 2;
        lastDarkY = (1500 + y) / 2;
      }
    }
    // 确认页脚左侧也有内容且没有走 Canvas 2D 回退（背景保持暖纸色 #FAF7F2，而非纯白回退）
    const bg = ctx.getImageData(20, 20, 1, 1).data;
    await report({ w: img.naturalWidth, h: img.naturalHeight, firstDarkY, lastDarkY, bg: [bg[0], bg[1], bg[2]] });
  } catch (err) {
    await report({ error: String(err && err.stack || err) });
  }
})();
</script></body></html>`

  let resolveResult
  const resultPromise = new Promise(resolve => { resolveResult = resolve })
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(bundleCode)
      return
    }
    if (req.url === '/result' && req.method === 'POST') {
      const chunks = []
      req.on('data', c => chunks.push(c))
      req.on('end', () => {
        res.writeHead(204)
        res.end()
        resolveResult(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      })
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(htmlDoc)
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const chrome = spawn(CHROME_BIN, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--window-size=1200,1200',
    `http://127.0.0.1:${port}/`,
  ], { stdio: 'ignore' })

  let timeoutId
  try {
    const result = await Promise.race([
      resultPromise,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('等待 Chrome 渲染超时')), 15_000)
      }),
    ])
    assert.equal(result.error, undefined, `导出异常: ${result.error}`)
    assert.equal(result.w, 2160)
    assert.equal(result.h, 2880)
    // 确认走的是 HTML/SVG foreignObject 渲染路径（editorial 暖纸底 #FAF7F2 = [250, 247, 242]）
    assert.deepEqual(result.bg, [250, 247, 242])
    // 正常排版下，01 条目紧接 FIG 1.1 下方（y < 920），而不是被撑出 400px 空白推到 y > 1100
    assert.ok(
      result.firstDarkY > 750 && result.firstDarkY < 920,
      `期望正文 01 紧接配图下方（y < 920），实际 firstDarkY=${result.firstDarkY}（疑似 SVGImage 竖排写作模式撑高错位）`,
    )
    // 页脚应完整保留在画布底部内（lastDarkY >= 1220）
    assert.ok(
      result.lastDarkY >= 1220 && result.lastDarkY <= 1390,
      `期望页脚完整显示在画布底部内，实际 lastDarkY=${result.lastDarkY}`,
    )
  } finally {
    clearTimeout(timeoutId)
    chrome.kill('SIGKILL')
    server.closeAllConnections?.()
    server.close()
  }
})

test('Task 17: renderCardToBlob 在个人模板模式下保持 is-free 并应用快照双强调色，即使 designPrompt 含内置风格词也不退回 kit', { skip: !CHROME_BIN }, async () => {
  const bundled = await build({
    entryPoints: ['client/xhs-card-render.js'],
    bundle: true,
    format: 'iife',
    globalName: 'XhsCardRender',
    platform: 'browser',
    write: false,
  })
  const bundleCode = bundled.outputFiles[0].text
  const card = {
    kind: 'list',
    heading: '个人模板导出验证',
    lines: ['正文 30px 与双强调色渲染'],
    html: '<div style="width:100%;height:100%;display:flex;flex-direction:column;gap:24px;background:var(--xhs-bg);padding:48px"><h1 style="font-size:64px;color:var(--xhs-accent)">个人模板标题</h1><div style="width:240px;height:120px;background:var(--xhs-accent-2)"></div><p style="font-size:30px;color:var(--xhs-ink)">正文 30px 与双强调色渲染</p></div>',
  }
  const opts = {
    index: 1,
    total: 5,
    mode: 'personal',
    designPrompt: '瑞士山岳海报的呼吸感',
    templateSnapshot: {
      id: 'xpt_8f43ab12',
      name: '青绿山水',
      revision: 1,
      spec: {
        deckStyle: 'editorial',
        tweaks: { preset: 'emerald', surface: '#F6FAF8', ink: '#10231F', accent: '#127C64', accent2: '#C84B36', decor: 'none' },
        palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64', accent: '#C84B36' },
        type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } },
      },
    },
    // 故意留空 tweaks，验证渲染前从有效快照解析主题变量
    tweaks: {},
  }

  const htmlDoc = `<!doctype html><html><head><meta charset="utf-8" /></head><body style="margin:0">
<script src="/bundle.js" charset="utf-8"></script>
<script>
(async () => {
  const report = payload => fetch('/result', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  try {
    const { blob } = await window.XhsCardRender.renderCardToBlob(${JSON.stringify(card)}, ${JSON.stringify(opts)});
    const imgUrl = URL.createObjectURL(blob);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('PNG decode failed'));
      el.src = imgUrl;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const bg = ctx.getImageData(20, 20, 1, 1).data;
    // 扫描整张图寻找 #C84B36 (200, 75, 54) 第二强调色块像素
    const all = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
    let accent2Hits = 0;
    for (let i = 0; i < all.length; i += 40) {
      if (Math.abs(all[i] - 200) <= 12 && Math.abs(all[i + 1] - 75) <= 12 && Math.abs(all[i + 2] - 54) <= 12) accent2Hits++;
    }
    await report({ w: img.naturalWidth, h: img.naturalHeight, bg: [bg[0], bg[1], bg[2]], accent2Hits });
  } catch (err) {
    await report({ error: String(err && err.stack || err) });
  }
})();
</script></body></html>`

  let resolveResult
  const resultPromise = new Promise(resolve => { resolveResult = resolve })
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(bundleCode)
      return
    }
    if (req.url === '/result' && req.method === 'POST') {
      const chunks = []
      req.on('data', c => chunks.push(c))
      req.on('end', () => {
        res.writeHead(204)
        res.end()
        resolveResult(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      })
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(htmlDoc)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const chrome = spawn(CHROME_BIN, ['--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1200,1200', `http://127.0.0.1:${port}/`], { stdio: 'ignore' })
  let timeoutId
  try {
    const result = await Promise.race([
      resultPromise,
      new Promise((_, reject) => { timeoutId = setTimeout(() => reject(new Error('等待 Chrome 渲染超时')), 15_000) }),
    ])
    assert.equal(result.error, undefined, result.error)
    assert.equal(result.w, 2160)
    assert.equal(result.h, 2880)
    // #F6FAF8 = [246, 250, 248]
    assert.deepEqual(result.bg, [246, 250, 248])
    assert.ok(result.accent2Hits > 100, `期望渲染出第二强调色 #C84B36 像素，实际 ${result.accent2Hits}`)
  } finally {
    clearTimeout(timeoutId)
    chrome.kill('SIGKILL')
    server.closeAllConnections?.()
    server.close()
  }
})
