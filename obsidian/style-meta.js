// 15 套版式的统一视觉元信息：供预览面板悬浮样张盒与设置页共用。
export const STYLE_DESC = Object.freeze({
  min: '黑白为主、无底色、不加编号、左对齐紧凑底线',
  std: 'PART 大标题、荧光笔高亮与圆角正文卡片',
  mag: '宋体标题居中、细线分割、留白舒展',
  geek: '等宽字标签、虚线框与克制终端感',
  bold: '大色块标题、粗圆角与强视觉对比',
  neo: '巨型数字底纹、细线描边与柔和阴影金句卡',
  note: '便签编号、荧光笔高亮与和纸手账气息',
  zen: '朱印编号、宋体居中与双线古典金句',
  bento: '大圆角色块、胶囊编号与轻盈扁平层次',
  dark: '深色画布、亮色强调与沉静科技质感',
  muse: '美术馆画册风、罗马编号与十字准星留白',
  swiss: '国际主义网格、零圆角与高对比结构线',
  press: '独立刊物新闻纸底、粗细双栏刊头',
  song: '宣纸宋版书韵、卷次牌记与古典留白',
  noir: '暖黑曜石画册、象牙白标题与香槟金细线',
})

// 微型样张卡内每套版式的特征印记（用于 15 套缩略样张的一眼区分）
export const STYLE_BADGE = Object.freeze({
  min: '',
  std: 'PART',
  mag: '',
  geek: '//',
  bold: '',
  neo: '01',
  note: '01',
  zen: '壹',
  bento: '01',
  dark: '',
  muse: 'I.',
  swiss: '01',
  press: '',
  song: '卷一',
  noir: '',
})

export const DARK_STYLES = new Set(['dark', 'noir'])
export const SERIF_STYLES = new Set(['mag', 'zen', 'muse', 'press', 'song', 'noir'])
