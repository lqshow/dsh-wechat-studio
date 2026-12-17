// 贴图创作台：编辑区换成行内胶囊编辑器，素材托盘不重复显示正文里已有胶囊的引用
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

async function loadComposer() {
  const built = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        import { NewspicComposer } from './client/newspic-composer.jsx'
        export const render = props => renderToStaticMarkup(React.createElement(NewspicComposer, props))
      `,
      resolveDir: process.cwd(),
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    loader: { '.css': 'text' },
  })
  const file = join(mkdtempSync(join(tmpdir(), 'ws-np-composer-')), 'composer.cjs')
  writeFileSync(file, built.outputFiles[0].text)
  return (await import(pathToFileURL(file).href)).default
}

test('创作台用胶囊编辑器；托盘不重复正文里的稿面，图片与上传文件仍在托盘', async () => {
  const { render } = await loadComposer()
  const html = render({
    prompt: '@番茄工作法 讲',
    onPromptChange() {},
    onRemoveRef() {},
    onPageCountChange() {},
    pageCount: 'auto',
    refs: [
      { id: 'a1', kind: 'article', originalName: '番茄工作法', mentionLabel: '番茄工作法', roles: ['content'] },
      { id: 'img', kind: 'asset', hash: 'abc123', mimeType: 'image/png', originalName: 'x.png', roles: ['original'] },
      { id: 'doc', kind: 'asset', hash: 'def456', mimeType: 'text/markdown', originalName: 'doc.md', roles: ['content'] },
    ],
  })
  assert.doesNotMatch(html, /<textarea/)
  assert.match(html, /ws-newspic-editor/)
  assert.doesNotMatch(html, /移除 番茄工作法/) // 编辑区静态渲染为空，出现即来自托盘：稿面不应重复
  assert.match(html, /移除 x\.png/) // 图片仍在托盘
  assert.match(html, /移除 doc\.md/) // 上传文件仍在托盘
})
