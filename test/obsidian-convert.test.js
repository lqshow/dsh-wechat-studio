import assert from 'node:assert/strict'
import { test } from 'node:test'
import { convertNote, LOCAL_HOST } from '../obsidian/convert.js'

const FILES = {
  'a.png': { path: 'img/a.png' },
  'b.jpg': { path: 'b.jpg' },
  '我的 图(1).png': { path: '我的 图(1).png' },
  某笔记: { path: '笔记/某笔记.md' },
}
const resolve = link => FILES[link] ?? null
const convert = source => convertNote(source, resolve)
const LOCAL = /^https:\/\/ws-local\.invalid\/\d+\.img$/

test('LOCAL_HOST 是占位主机名', () => {
  assert.equal(LOCAL_HOST, 'ws-local.invalid')
})

test('convert frontmatter：去掉', () => {
  assert.equal(convert('---\ntitle: x\n---\n正文').markdown, '正文')
})

test('convert wikilink image：含宽度参数也换成占位地址', () => {
  for (const src of ['![[a.png]]', '![[a.png|300]]']) {
    const { markdown, images } = convert(src)
    assert.equal(markdown, '![](https://ws-local.invalid/0.img)')
    assert.deepEqual(images, [{ kind: 'local', path: 'img/a.png', url: 'https://ws-local.invalid/0.img', link: 'a.png' }])
  }
})

test('convert relative markdown image：保留说明文字', () => {
  const { markdown, images } = convert('![说明](a.png)')
  assert.equal(markdown, '![说明](https://ws-local.invalid/0.img)')
  assert.equal(images[0].kind, 'local')
})

test('convert relative markdown image：URL 编码的路径先解码再解析', () => {
  const { images } = convert('![](%E6%88%91%E7%9A%84%20%E5%9B%BE(1).png)')
  assert.equal(images[0]?.path, '我的 图(1).png')
})

test('convert remote image untouched', () => {
  const { markdown, images } = convert('![](https://x.com/a.png)')
  assert.equal(markdown, '![](https://x.com/a.png)')
  assert.deepEqual(images, [{ kind: 'remote', url: 'https://x.com/a.png', link: 'https://x.com/a.png' }])
})

test('convert missing image：照样生成占位地址', () => {
  const { markdown, images } = convert('![[nope.png]]')
  assert.equal(markdown, '![](https://ws-local.invalid/0.img)')
  assert.deepEqual(images, [{ kind: 'missing', url: 'https://ws-local.invalid/0.img', link: 'nope.png' }])
})

test('convert same image twice reuses index', () => {
  const { markdown, images } = convert('![[a.png]]\n\n![](a.png)\n\n![[b.jpg]]')
  assert.equal(markdown, '![](https://ws-local.invalid/0.img)\n\n![](https://ws-local.invalid/0.img)\n\n![](https://ws-local.invalid/1.img)')
  assert.equal(images.length, 2)
})

test('convert spaces and parens：占位地址不含空格', () => {
  const { markdown, images } = convert('![[我的 图(1).png]]')
  assert.match(markdown.match(/\]\((.+)\)$/)[1], LOCAL)
  assert.equal(images[0].path, '我的 图(1).png')
})

test('convert wikilinks to text', () => {
  assert.equal(convert('看[[笔记]]和[[笔记|别名]]、[[笔记#小节]]').markdown, '看笔记和别名、笔记')
})

test('convert embedded note dropped with notice', () => {
  const { markdown, notices, images } = convert('前\n\n![[某笔记]]\n\n后')
  assert.equal(markdown, '前\n\n\n\n后')
  assert.deepEqual(notices, ['嵌入笔记暂不支持：某笔记'])
  assert.equal(images.length, 0)
})

test('convert callout mapping：类型映射并去掉折叠标记', () => {
  const cases = [
    ['warning', 'WARN'], ['caution', 'WARN'], ['danger', 'WARN'], ['bug', 'WARN'], ['failure', 'WARN'], ['error', 'WARN'], ['attention', 'WARN'],
    ['info', 'NOTE'], ['note', 'NOTE'],
    ['hint', 'TIP'], ['success', 'TIP'], ['check', 'TIP'], ['done', 'TIP'], ['tip', 'TIP'],
    ['abstract', 'TLDR'], ['summary', 'TLDR'], ['tldr', 'TLDR'],
    ['quote', 'QUOTE'], ['cite', 'QUOTE'],
  ]
  for (const [from, to] of cases) {
    assert.equal(convert(`> [!${from}]- 小心\n> 内容`).markdown, `> [!${to}] 小心\n> 内容`, from)
  }
  assert.equal(convert('> [!Warning]+\n> 内容').markdown, '> [!WARN]\n> 内容')
  assert.equal(convert('> [!example] 例子\n> 内容').markdown, '> [!example] 例子\n> 内容')
})

test('convert comments：行内与跨行注释都去掉', () => {
  assert.equal(convert('a%%隐藏%%b').markdown, 'ab')
  assert.equal(convert('前\n%%\n多行\n注释\n%%\n后').markdown, '前\n后')
})

test('convert highlight kept：引擎原生支持 ==高亮==', () => {
  assert.equal(convert('正文 ==重点== 结束').markdown, '正文 ==重点== 结束')
})

test('convert tags and H1 kept', () => {
  assert.equal(convert('# 标题\n正文 #标签').markdown, '# 标题\n正文 #标签')
})

test('convert ignores code：围栏和行内代码原样保留', () => {
  const fenced = '```md\n![[a.png]] [[x]] %%c%% ==h==\n```'
  const tilde = '~~~\n![[a.png]]\n~~~'
  const inlineCode = '用 `![[a.png]]` 和 `[[x]]` 与 `%%c%%`'
  for (const src of [fenced, tilde, inlineCode]) {
    const { markdown, images } = convert(src)
    assert.equal(markdown, src)
    assert.equal(images.length, 0)
  }
})

test('convert comment wrapping a code fence：整段注释连同代码块一起去掉', () => {
  assert.equal(convert('前\n%%\n```\n私密草稿\n```\n%%\n后').markdown, '前\n后')
  assert.equal(convert('a %%开始\n~~~\n私密\n~~~\n结束%% b').markdown, 'a \n b')
  assert.equal(convert('```\n%%\n```\n正文').markdown, '```\n%%\n```\n正文')
  assert.equal(convert('用 `%%` 表示注释\n正文').markdown, '用 `%%` 表示注释\n正文')
})

test('convert feishu image：识别飞书临时链接并区分普通网络图', () => {
  const feishu = 'https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/authcode/?code=ABC123'
  const normal = 'https://example.com/a.png'
  const { images } = convert(`![](${feishu})\n\n![](${feishu})\n\n![](${normal})`)
  assert.deepEqual(images, [
    { kind: 'feishu', url: feishu, link: feishu },
    { kind: 'remote', url: normal, link: normal },
  ])
})
