// Obsidian 写法 → 排版引擎认识的标准 Markdown（spec 5.3）。纯函数，不碰 Obsidian API。
// 本机图换成占位地址 https://ws-local.invalid/<n>.img：不含空格、互不为前缀（src/wechat.js 按前缀替换），引擎图片正则吃得下；
// 推草稿时 request-adapter 的 createVaultFetch 认这个主机名，从 vault 读字节。

import { feishuImageUrls } from '../src/markdown-images.js'

export const LOCAL_HOST = 'ws-local.invalid'
const isFeishuUrl = url => feishuImageUrls([{ text: `![](${url})` }]).length > 0

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i
const CALLOUT_KIND = {
  info: 'NOTE', note: 'NOTE',
  hint: 'TIP', success: 'TIP', check: 'TIP', done: 'TIP', tip: 'TIP',
  warning: 'WARN', caution: 'WARN', attention: 'WARN', danger: 'WARN', error: 'WARN', bug: 'WARN', failure: 'WARN', warn: 'WARN',
  abstract: 'TLDR', summary: 'TLDR', tldr: 'TLDR',
  quote: 'QUOTE', cite: 'QUOTE',
}
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/
const FENCE = /^\s*(`{3,}|~{3,})/
// ![说明](<带空格的路径>) 或 ![说明](路径)，路径允许一层括号：图(1).png
const MD_IMAGE = /!\[([^\]]*)\]\((?:<([^>]+)>|((?:[^()\s]|\([^()\s]*\))+))(?:\s+"[^"]*")?\)/g

const safeDecode = s => { try { return decodeURIComponent(s) } catch { return s } }

/**
 * @param {string} source 笔记原文
 * @param {(linkpath: string) => {path: string} | null} resolve 解析 vault 内文件
 * @returns {{markdown: string, images: Array<{url: string, kind: 'remote'|'feishu'|'local'|'missing', path?: string, link: string}>, notices: string[]}}
 */
export function convertNote(source, resolve) {
  const images = []
  const notices = []
  const byKey = new Map()

  const localUrl = (key, entry) => {
    if (!byKey.has(key)) {
      const url = `https://${LOCAL_HOST}/${byKey.size}.img`
      byKey.set(key, url)
      images.push({ ...entry, url })
    }
    return byKey.get(key)
  }
  const imageFor = link => {
    const hit = resolve(link)
    return hit
      ? localUrl(`local:${hit.path}`, { kind: 'local', path: hit.path, link })
      : localUrl(`missing:${link}`, { kind: 'missing', link })
  }

  const convertText = text => {
    const codes = []
    let s = text.replace(/(`+)[^\n]*?\1/g, m => `\u0000${codes.push(m) - 1}\u0000`)
    s = s.replace(/!\[\[([^\]]+?)\]\]/g, (_, inner) => {
      const link = inner.split('|')[0].split('#')[0].trim()
      if (IMAGE_EXT.test(link)) return `![](${imageFor(link)})`
      notices.push(`嵌入笔记暂不支持：${link}`)
      return ''
    })
    s = s.replace(MD_IMAGE, (match, alt, angled, bare) => {
      const raw = (angled ?? bare).trim()
      if (raw.startsWith(`https://${LOCAL_HOST}/`)) return match
      if (/^https?:\/\//i.test(raw)) {
        const kind = isFeishuUrl(raw) ? 'feishu' : 'remote'
        if (!images.some(i => i.kind === kind && i.url === raw)) images.push({ kind, url: raw, link: raw })
        return match
      }
      if (/^data:/i.test(raw)) return match
      return `![${alt}](${imageFor(safeDecode(raw))})`
    })
    s = s.replace(/\[\[([^\]]+?)\]\]/g, (_, inner) => {
      const [target, alias] = inner.split('|')
      return (alias ?? target.split('#')[0]).trim()
    })
    s = s.replace(/^(\s*>\s*)\[!(\w+)\][+-]?/gm, (_, lead, kind) => `${lead}[!${CALLOUT_KIND[kind.toLowerCase()] ?? kind}]`)
    return s.replace(/\u0000(\d+)\u0000/g, (_, n) => codes[Number(n)])
  }

  const lines = String(source).replace(FRONTMATTER, '').split('\n')
  const out = []
  let text = []
  let fence = null
  let comment = false
  const flush = () => { if (text.length) out.push(convertText(text.join('\n'))); text = [] }
  // %%注释%% 去掉：注释里的一切（包括代码块标记）都丢弃；行内代码里的 %% 不算
  const stripComments = line => {
    let rest = line
    let kept = ''
    let touched = comment
    while (rest) {
      const masked = rest.replace(/(`+)[^\n]*?\1/g, m => '\u0001'.repeat(m.length))
      if (comment) {
        const end = masked.indexOf('%%')
        if (end < 0) break
        comment = false
        rest = rest.slice(end + 2)
        continue
      }
      const start = masked.indexOf('%%')
      if (start < 0) { kept += rest; break }
      touched = true
      kept += rest.slice(0, start)
      const end = masked.indexOf('%%', start + 2)
      if (end < 0) { comment = true; break }
      rest = rest.slice(end + 2)
    }
    return touched && !kept.trim() ? null : kept
  }
  for (const line of lines) {
    const mark = line.match(FENCE)?.[1]
    if (fence) {
      out.push(line)
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null
    } else if (mark && !comment) {
      flush()
      out.push(line)
      fence = mark
    } else {
      const kept = stripComments(line)
      if (kept !== null) text.push(kept)
    }
  }
  flush()
  return { markdown: out.join('\n'), images, notices }
}
