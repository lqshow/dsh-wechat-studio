// 安全 SVG DOM 构造器：使用 createElementNS 构建图标节点，避免任何 innerHTML 拼接（满足 Obsidian 官方社区插件审核规范）。
const SVG_NS = 'http://www.w3.org/2000/svg'

export function createSvg(doc, attrs = {}, children = []) {
  const make = tag => (typeof doc.createElementNS === 'function'
    ? doc.createElementNS(SVG_NS, tag)
    : doc.createElement(tag))

  const build = (tag, nodeAttrs, nodeChildren) => {
    const node = make(tag)
    if (nodeAttrs) {
      for (const [k, v] of Object.entries(nodeAttrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v))
      }
    }
    if (nodeChildren) {
      for (const child of nodeChildren) {
        node.appendChild(build(child[0], child[1], child[2]))
      }
    }
    return node
  }

  return build('svg', attrs, children)
}

export function setChildren(parent, ...nodes) {
  parent.textContent = ''
  for (const node of nodes) {
    if (node != null) parent.appendChild(node)
  }
}
