import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectionText } from '../src/layout.js'
import { blockKind, isCheckable, plainOf } from '../src/article.js'

test('detectionText strips HTML comments, Feishu escaped media, placeholders and rules outside code fences', async () => {
  const md = [
    '# 剪辑提示词我一直写不好',
    '',
    '<!--',
    '备选标题：',
    '1. AI 写稿时代',
    '-->',
    '',
    '前两天 ChatCut 发了 2\\.0，聊天里还有 chatcut\\_desktop 和 1 \\+ 1。',
    '',
    '\\[Seedance video\\.mp4\\]',
    '',
    '[图：导入 Markdown 的入口截图]',
    '',
    '【待补：一个具体的场景，比如上周四晚上十一点。】',
    '',
    '---',
    '',
    '如果你觉得今天这篇有收获，欢迎点赞。',
  ].join('\n')

  const plain = await detectionText(md, ['如果你觉得今天这篇有收获'])
  assert.doesNotMatch(plain, /备选标题|<!--/)
  assert.doesNotMatch(plain, /Seedance video\.mp4/)
  assert.doesNotMatch(plain, /导入 Markdown 的入口截图/)
  assert.doesNotMatch(plain, /待补/)
  assert.doesNotMatch(plain, /^---$/m)
  assert.doesNotMatch(plain, /欢迎点赞/)
  assert.match(plain, /ChatCut 发了 2\.0，聊天里还有 chatcut_desktop 和 1 \+ 1。/)
})

test('detectionText preserves Plain Text and Chinese-prompt Bash blocks verbatim, while dropping shell scripts and trees', async () => {
  const md = [
    '# 实测文章',
    '',
    '我发了一句原话：',
    '',
    '```Plain Text',
    '把目录里 \\[2026\\.md\\] 里的要点整理成表格，保留原数字。',
    '```',
    '',
    '接着又补了一句：',
    '',
    '```Bash',
    '给这条视频加逐词动态字幕，字幕风格清爽一点；结尾加一个 2 秒的产品定格画面。',
    '```',
    '',
    '带长网址和英文模型名的中文提示词也要保留：',
    '',
    '```Bash',
    '帮我用 Claude Opus 5.5 测一下 https://example.com/very-long-benchmark-path/v2 里的界面交互',
    '```',
    '',
    '安装命令如下：',
    '',
    '```bash',
    '# 安装依赖并构建',
    'npm ci',
    'npm run build',
    '```',
    '',
    '真实推理脚本如下：',
    '',
    '```Bash',
    'cd inference',
    'sh start_memt_nano.sh /models/MemT-1.0-Nano',
    '```',
    '',
    '目录树如下：',
    '',
    '```Bash',
    '.',
    '├── package.json',
    '└── server',
    '```',
  ].join('\n')

  const plain = await detectionText(md, [])
  assert.match(plain, /把目录里 \\\[2026\\\.md\\\] 里的要点整理成表格，保留原数字。/)
  assert.match(plain, /给这条视频加逐词动态字幕，字幕风格清爽一点/)
  assert.match(plain, /帮我用 Claude Opus 5\.5 测一下/)
  assert.doesNotMatch(plain, /npm ci|安装依赖并构建/)
  assert.doesNotMatch(plain, /start_memt_nano\.sh/)
  assert.doesNotMatch(plain, /package\.json/)
})

test('article.js unescapes plainOf and excludes comments, placeholders, escaped media and code blocks from isCheckable', () => {
  assert.equal(plainOf('前两天 ChatCut 发了 2\\.0，实扣 37\\.67 积分。'), '前两天 ChatCut 发了 2.0，实扣 37.67 积分。')
  assert.equal(isCheckable('<!-- 备选标题：这是一段超过二十个字的注释内容，不应该进入检测队列 -->'), false)
  assert.equal(isCheckable('\\[Relaxed Coffee Meadowlark 4K\\.mp4\\]'), false)
  assert.equal(isCheckable('[图：这是一个超过二十个字的截图占位描述说明文字]'), false)
  assert.equal(isCheckable('【待补：一个具体的场景，比如上周四晚上十一点稿子写完了】'), false)
  assert.equal(blockKind('```Plain Text\n这是一段超过二十个字的作者原始提示词内容，绝不改写。\n```'), 'code')
  assert.equal(isCheckable('```Plain Text\n这是一段超过二十个字的作者原始提示词内容，绝不改写。\n```'), false)
})
