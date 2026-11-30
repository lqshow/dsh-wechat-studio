// Antigravity 零额外 Key 对话协作层：
// 提供统一的 studio_get_prompt（读取母稿、技能与输出契约）与 studio_apply_result（校验并写回共享工作区），
// 让 Antigravity 对话中的账户模型（Gemini / Claude 等）可以直接完成写稿、改段、标题、横幅、副标题、去 AI 味、串推与小红书自由设计画布。
import { join } from 'node:path'
import { cleanMarkdown, extractJson, loadSkill } from '../src/ai.js'
import { applyOps, fixPlan, HOOK_IDS, numbered, snapshot, toMarkdown, touch } from '../src/article.js'
import { BANNER_STYLES, bannerGuide, bannerRules, DEFAULT_BANNER, normalizeSpec } from '../src/banner.js'
import { portableBlocks } from '../src/derive-markdown.js'
import {
  cardContentVersion,
  DERIVE_LIMITS,
  normalizeThread,
  normalizeXhs,
  parseSingleXhsCardMarkup,
  parseXhsDeckMarkup,
  THREAD_VARIANTS,
} from '../src/derive-shared.js'
import {
  applyXhsDerivative,
  articleSourceHash,
  extractArticleImages,
  prepareDerivePrompt,
  syncActiveXhsRun,
} from '../src/derive.js'
import { checkBanner } from '../src/layout.js'
import {
  applyH2Subtitles,
  buildSectionSubtitlePrompt,
  extractH2Sections,
  extractSubtitleMap,
  SECTION_SUBTITLE_RULES,
} from '../src/section-subtitles.js'
import { readSettings } from '../src/settings.js'

export const COLLAB_TASKS = [
  'draft',
  'chat',
  'titles',
  'banner',
  'subtitles',
  'fix_block',
  'fix_all',
  'thread',
  'xhs',
  'xhs_redesign_card',
]

const DRAFT_RULES = `# 本次输出要求
- 只输出文章本身的 Markdown，不要任何解释、前言或结语说明。
- 第一行是 \`# 标题\`，小节用 \`## 小标题 | 英文关键词\`：竖线后按该节实际内容提炼 1～2 个简短全大写英文词组（用 \` · \` 连接），贴合具体内容且各节不重复。
- 只用素材里出现过的事实、数字和经历。缺真实细节的地方写 \`[可补：需要什么]\` 占位，不要编造。
- 需要截图的地方写 \`[截图：内容]\` 占位。`

const TITLE_RULES = `# 本次输出要求
为文章写 5 个候选标题和一条摘要。选出最准确、具体且有吸引力的一条放在第一位，给出一句具体的主推理由（40 字以内）。
每个标题标注它用的钩子：A 自我打脸、B 反转、C 被求助、D 技术发现；都不像就填 other。只输出 JSON：
{"titles":[{"text":"标题一","hook":"C"},{"text":"标题二","hook":"A"},{"text":"标题三","hook":"B"},{"text":"标题四","hook":"D"},{"text":"标题五","hook":"other"}],"summary":"摘要","recommendationReason":"主推第一条的理由"}`

const CHAT_RULES = `# 你现在的工作：按作者的一句话改稿
作者会给你一篇分好段、带段号的文章，和一句修改意见。请输出 JSON：
{"reply":"一句话说明改了什么","ops":[操作, ...]}

可用的操作：
- {"op":"rewrite","block":段号,"text":"改写后的整段 Markdown"}
- {"op":"insert_after","block":段号,"text":"新段落"}（block 填 0 表示插在最前面）
- {"op":"delete","block":段号}
- {"op":"title","text":"新标题","hook":"C"}
- {"op":"titles","list":[{"text":"候选一","hook":"C"},{"text":"候选二","hook":"A"}]}

规则：
- 只动作者点名的段落。其余段落一个字都不要动。
- 段号用文章里【】中的数字，指的是修改前的位置。
- 改写时保留这一段原有的 Markdown 记号（加粗、引用、列表、代码块、二级标题的 \`| 英文关键词\` 副标题）。
- 不编造作者没提供的经历、数字和原话。缺细节就写 [可补：需要什么]。`

const FIX_RULES = `# 本次输出要求
朱雀把下面文章里的某一段标成了 AI 味偏重。按上面两份规则只改写这一段：
- 先找结构问题（整齐的并列、对仗金句、段尾总结、套路过渡），再看用词。
- 不硬加口语，不用排比制造说话感，不编造经历。缺真实细节的地方写 [可补：需要什么]。
- 保留这一段原有的 Markdown 记号，长度和原段大致相当。
- 只输出改写后的这一段正文（不要带段号）。`

const BATCH_RULES = `# 本次输出要求
朱雀把下面文章里多段标成了 AI 味偏重。按上面两份规则把点名的段改写：
- 先找跨段的结构问题：整齐的并列、对仗金句、每段一句总结、套路过渡。几段之间要详略不齐，不要每段长得一样。
- 再看用词。不硬加口语，不用排比制造说话感，不编造经历。缺真实细节的地方写 [可补：需要什么]。
- 段数不变，每段保留原有的 Markdown 记号，总长度和原来大致相当。没有问题的段可以原样交回。
- 输出 JSON：{"paragraphs":[{"block":段号,"text":"改写后的整段"}]}，段号用下面给出的编号。`

const XHS_COLLAB_ADDENDUM = `# Antigravity 协作写回格式补充
生成完成后请调用 \`studio_apply_result\`（\`task: "xhs"\`），将完整 JSON 对象直接作为 \`result\` 参数写回画布：
- 必须包含：\`title\`（≤20 字小红书封面/笔记标题）、\`body\`（发布正文文案）、\`tags\`（3～6 个不带 # 的话题标签数组）、\`deckStyle\`（\`"tech"\` | \`"editorial"\` | \`"bold"\`）、\`cards\`（5～8 张卡片数组，第一张 \`kind: "cover"\`，最后一张 \`kind: "end"\`）。
- 强烈建议提供 \`artDirection\`（含 \`palette\`、\`typography\`、\`motif\`、\`summary\`）、\`customCss\`（作用于 \`.xhs-artboard\` 的公共样式）以及每张卡片的精绘 \`html\`（根容器为 1080×1440 视觉构图，不要用 \`<script>\` 或外链脚本），也可附带 \`kicker\`、\`heading\`、\`points\`、\`layoutArchetype\`、\`pageCss\`。
- 写回后画布会自动渲染预览并支持拖拽与 PNG 导出。`

function fail(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function findArticle(state, articleId) {
  const id = typeof articleId === 'string' && articleId.trim() ? articleId.trim() : state.currentId
  const article = state.articles.find(a => a.id === id)
  if (!article) throw fail('找不到目标稿件，请先在工作台确认稿件 ID。', 404)
  if (article.archivedAt) throw fail('归档稿件不支持此操作，请先恢复稿件。', 409)
  return article
}

function parseJsonPayload(input) {
  if (input && typeof input === 'object' && !Array.isArray(input)) return input
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) return null
    try {
      const direct = JSON.parse(trimmed)
      if (direct && typeof direct === 'object') return direct
    } catch {}
    return extractJson(trimmed)
  }
  return null
}

function splitPayloadAndWarnings(normalized) {
  const { warnings, ...payload } = normalized
  return { payload, warnings }
}

/**
 * 为 Antigravity 对话中的模型生成完整任务提示词与写回契约。
 */
export async function getCollabPrompt({ store, root, skillsDir, task, articleId, params = {} }) {
  if (!COLLAB_TASKS.includes(task)) {
    throw fail(`不支持的协作任务：${task}（可选：${COLLAB_TASKS.join('、')}）。`, 400)
  }
  const resolvedRoot = root || store.root
  const resolvedSkillsDir = skillsDir || join(resolvedRoot, 'skills')

  if (task === 'draft') {
    const brief = String(params.brief ?? params.material ?? '').trim()
    const titleHint = String(params.title ?? '').trim()
    const system = `${await loadSkill('writer', resolvedSkillsDir)}\n\n${DRAFT_RULES}`
    const user = [
      titleHint ? `# 参考标题 / 主题\n${titleHint}` : '',
      brief ? `# 素材与写作要求\n${brief}` : '# 写作要求\n请先结合当前对话中的上下文素材撰写公众号文章。',
    ].filter(Boolean).join('\n\n')
    return {
      task,
      system,
      user,
      applyHint: '生成完整 Markdown 后，调用 studio_apply_result({ task: "draft", result: { markdown } }) 创建新稿件。',
    }
  }

  const state = await store.read()
  const article = findArticle(state, articleId)

  if (task === 'chat') {
    const message = String(params.message ?? '').trim()
    if (!message) throw fail('task="chat" 需要提供 params.message（修改意见）。', 400)
    const history = (article.chat || []).slice(-6).map(turn => `${turn.role === 'user' ? '作者' : '你'}：${turn.text}`).join('\n')
    const system = `${await loadSkill('writer', resolvedSkillsDir)}\n\n${CHAT_RULES}`
    const user = `# 当前标题\n${article.title || '（还没有）'}\n\n# 标题候选\n${(article.titles || []).map(t => `- ${t.text}`).join('\n') || '（还没有）'}\n\n# 正文\n${numbered(article)}\n\n# 之前的对话\n${history || '（无）'}\n\n# 作者这次说\n${message}`
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      system,
      user,
      applyHint: `生成 JSON（{ reply, ops }）后，调用 studio_apply_result({ task: "chat", articleId: ${JSON.stringify(article.id)}, params: { message: ${JSON.stringify(message)} }, result }) 写回工作区。`,
    }
  }

  if (task === 'titles') {
    const system = `${await loadSkill('headline', resolvedSkillsDir)}\n\n${TITLE_RULES}`
    const user = toMarkdown(article)
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      system,
      user,
      applyHint: `生成 JSON（{ titles, summary, recommendationReason }）后，调用 studio_apply_result({ task: "titles", articleId: ${JSON.stringify(article.id)}, result }) 写回工作区。`,
    }
  }

  if (task === 'banner') {
    const style = typeof params.style === 'string' && BANNER_STYLES[params.style]
      ? params.style
      : (article.bannerStyle && BANNER_STYLES[article.bannerStyle] ? article.bannerStyle : DEFAULT_BANNER)
    const system = `${bannerGuide(await loadSkill('banner', resolvedSkillsDir), style)}\n\n${bannerRules(style)}`
    const user = toMarkdown(article).slice(0, 30000)
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      style,
      system,
      user,
      applyHint: `生成横幅规格 JSON 后，调用 studio_apply_result({ task: "banner", articleId: ${JSON.stringify(article.id)}, params: { style: ${JSON.stringify(style)} }, result }) 写回工作区。`,
    }
  }

  if (task === 'subtitles') {
    const sections = extractH2Sections(article)
    if (!sections.length) throw fail('正文里还没有二级标题（##），先分好小节再生成。', 400)
    const user = buildSectionSubtitlePrompt(article, sections)
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      sectionCount: sections.length,
      system: SECTION_SUBTITLE_RULES,
      user,
      applyHint: `生成 JSON 后，调用 studio_apply_result({ task: "subtitles", articleId: ${JSON.stringify(article.id)}, result }) 写回工作区。`,
    }
  }

  if (task === 'fix_block') {
    const blockId = String(params.blockId ?? '').trim()
    const index = article.blocks.findIndex(b => b.id === blockId)
    if (index === -1) throw fail('找不到指定的段落 ID。', 404)
    const block = article.blocks[index]
    const system = `${await loadSkill('humanizer', resolvedSkillsDir)}\n\n---\n\n${await loadSkill('zhuque', resolvedSkillsDir)}\n\n${FIX_RULES}`
    const score = typeof block.check?.score === 'number' ? `朱雀给它的 AIGC 值是 ${block.check.score}。` : ''
    const user = `# 全文（供你了解上下文，不要改别的段）\n${numbered(article)}\n\n# 要改写的是第 ${index + 1} 段\n${score}\n${block.text}`
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      blockId: block.id,
      blockNumber: index + 1,
      expectedText: block.text,
      system,
      user,
      applyHint: `生成改写后的段落正文后，调用 studio_apply_result({ task: "fix_block", articleId: ${JSON.stringify(article.id)}, params: { blockId: ${JSON.stringify(block.id)}, expectedText: <原文> }, result: { text: <改写后正文> } }) 写回工作区。`,
    }
  }

  if (task === 'fix_all') {
    const { picked, skipped } = fixPlan(article)
    if (!picked.length) throw fail('当前没有需要处理的标红段。', 400)
    const system = `${await loadSkill('humanizer', resolvedSkillsDir)}\n\n---\n\n${await loadSkill('zhuque', resolvedSkillsDir)}\n\n${BATCH_RULES}`
    const parts = picked.map(idx => {
      const check = article.blocks[idx].check
      const note = check?.source === 'api' ? `朱雀判为${check.level === 'ai' ? 'AI 特征' : '疑似 AI'}` : `AIGC 值 ${check?.score}`
      return `【${idx + 1}】（${note}）\n${article.blocks[idx].text}`
    }).join('\n\n')
    const user = `# 全文（供你了解上下文，只改下面点名的段）\n${numbered(article)}\n\n# 要一起改写的段（共 ${picked.length} 段）\n${parts}`
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      pickedCount: picked.length,
      skipped,
      system,
      user,
      applyHint: `生成 JSON（{ paragraphs: [{ block, text }] }）后，调用 studio_apply_result({ task: "fix_all", articleId: ${JSON.stringify(article.id)}, result }) 写回工作区。`,
    }
  }

  if (task === 'thread') {
    const variant = THREAD_VARIANTS.includes(params.variant) ? params.variant : 'jike'
    const prepared = await prepareDerivePrompt(article, { platform: 'thread', variant, root: resolvedRoot })
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      variant,
      system: prepared.system,
      user: prepared.user,
      applyHint: `生成串推 JSON（{ posts: [{ text, sourceBlockIds? }] }）后，调用 studio_apply_result({ task: "thread", articleId: ${JSON.stringify(article.id)}, params: { variant: ${JSON.stringify(variant)} }, result }) 写回工作区。`,
    }
  }

  if (task === 'xhs') {
    const designPrompt = String(params.designPrompt ?? '').trim().slice(0, DERIVE_LIMITS.xhs.designPrompt)
    const prepared = await prepareDerivePrompt(article, { platform: 'xhs', designPrompt, root: resolvedRoot })
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      designPrompt,
      system: `${prepared.system}\n\n${XHS_COLLAB_ADDENDUM}`,
      user: prepared.user,
      applyHint: `生成完整小红书卡片 JSON（含 title/body/tags/deckStyle/artDirection/customCss/cards）后，调用 studio_apply_result({ task: "xhs", articleId: ${JSON.stringify(article.id)}, params: { designPrompt: ${JSON.stringify(designPrompt)} }, result }) 直接写回小红书自由设计画布。`,
    }
  }

  if (task === 'xhs_redesign_card') {
    const existing = article.derivatives?.xhs
    if (!existing?.payload?.cards?.length) {
      throw fail('尚未生成小红书卡片，请先生成整套卡片。', 404)
    }
    const cardIndex = Number(params.cardIndex)
    if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= existing.payload.cards.length) {
      throw fail(`无效的卡片页码：${params.cardIndex}。`, 400)
    }
    const targetCard = existing.payload.cards[cardIndex]
    const cardPrompt = String(params.cardPrompt ?? '').trim().slice(0, DERIVE_LIMITS.xhs.designPrompt)
    const skill = await loadSkill('repurpose-xhs', resolvedSkillsDir)
    const settings = await readSettings(resolvedRoot)
    const { blocks } = portableBlocks(article, { target: 'blog', fixedLines: settings.fixedLines })
    const images = extractArticleImages(article)
    const system = `${skill}\n\n# 本次任务：小红书单页卡片重设计（第 ${cardIndex + 1}/${existing.payload.cards.length} 页）
请只重设计指定这一页卡片的视觉版式与 HTML/CSS，保持与整套卡片（artDirection/customCss）统一的视觉系统，但让本页信息层级更清晰、构图更有张力。
只输出 JSON：{"html":"<div class=\\"xhs-artboard\\">...</div>","pageCss":"可选本页补充样式","heading":"可选优化后的标题","layoutArchetype":"可选版式名"}。不要使用 <script> 或外链脚本。`
    const user = JSON.stringify({
      articleTitle: article.title || '未命名',
      designPrompt: existing.payload.designPrompt || '',
      artDirection: existing.payload.artDirection || null,
      customCss: existing.payload.customCss || '',
      cardIndex,
      totalCards: existing.payload.cards.length,
      currentCard: targetCard,
      userInstruction: cardPrompt || '优化这一页的排版构图、留白节奏与重点突出。',
      otherCardHeadings: existing.payload.cards.map((c, i) => ({ page: i + 1, kind: c.kind, heading: c.heading })),
      blocks: blocks.slice(0, 40),
      ...(images.length ? { images } : {}),
    })
    return {
      task,
      articleId: article.id,
      articleTitle: article.title || '未命名',
      cardIndex,
      baseCardHash: cardContentVersion(targetCard),
      system,
      user,
      applyHint: `生成单页 JSON（{ html, pageCss?, heading?, layoutArchetype? }）后，调用 studio_apply_result({ task: "xhs_redesign_card", articleId: ${JSON.stringify(article.id)}, params: { cardIndex: ${cardIndex}, baseCardHash: ${JSON.stringify(cardContentVersion(targetCard))}, cardPrompt: ${JSON.stringify(cardPrompt)} }, result }) 写回画布。`,
    }
  }

  throw fail(`未实现的协作任务：${task}`, 400)
}

/**
 * 将 Antigravity 对话模型生成的结果校验并安全写回共享工作区。
 */
export async function applyCollabResult({ store, root, invokeHandler, getHandler, task, articleId, result, params = {} }) {
  if (!COLLAB_TASKS.includes(task)) {
    throw fail(`不支持的协作任务：${task}（可选：${COLLAB_TASKS.join('、')}）。`, 400)
  }
  const resolvedRoot = root || store.root

  if (task === 'draft') {
    const markdown = typeof result === 'string'
      ? cleanMarkdown(result).trim()
      : cleanMarkdown(String(result?.markdown ?? '')).trim()
    if (!markdown) throw fail('task="draft" 需要提供非空 Markdown 内容。', 400)
    const res = await invokeHandler(getHandler(), {
      method: 'POST',
      path: 'articles/new',
      body: { markdown, titles: false },
    })
    if (!res.ok) throw fail(res.body?.error || `创建稿件失败（${res.status}）`, res.status)
    const cur = res.body?.current
    return {
      ok: true,
      task,
      articleId: cur?.id || '',
      title: cur?.title || '未命名',
      summary: `已创建新稿件《${cur?.title || '未命名'}》（ID：${cur?.id || ''}），工作台已可查看。`,
    }
  }

  if (task === 'chat') {
    const parsed = parseJsonPayload(result)
    if (!parsed) throw fail('task="chat" 需要合法 JSON（{ reply, ops }）。', 400)
    const message = String(params.message ?? '').trim()
    const out = await store.update(state => {
      const target = findArticle(state, articleId)
      const reply = typeof parsed.reply === 'string' ? parsed.reply.trim().slice(0, 600) : ''
      if (message) target.chat.push({ role: 'user', text: message })
      snapshot(target, (message || '对话改稿').slice(0, 30))
      const { receipts } = applyOps(target, parsed.ops)
      if (!receipts.length) target.history.pop()
      target.chat.push({
        role: 'assistant',
        text: reply || (receipts.length ? '已按你的要求改好。' : '这次没有改动正文。'),
        receipts,
        undoable: receipts.length > 0,
      })
      if (target.chat.length > 60) target.chat.splice(0, target.chat.length - 60)
      touch(target)
      return { articleId: target.id, title: target.title || '未命名', receipts }
    })
    return {
      ok: true,
      task,
      ...out,
      summary: `已完成稿件《${out.title}》的对话改稿（共 ${out.receipts.length} 项改动，支持一键撤销）。`,
    }
  }

  if (task === 'titles') {
    const parsed = parseJsonPayload(result)
    const seen = new Set()
    const list = (Array.isArray(parsed?.titles) ? parsed.titles : [])
      .map(row => ({
        text: String(typeof row === 'string' ? row : row?.text ?? '').trim().slice(0, 80),
        hook: HOOK_IDS.includes(row?.hook) ? row.hook : null,
      }))
      .filter(v => v.text && !seen.has(v.text) && seen.add(v.text))
      .slice(0, 8)
    if (!list.length) throw fail('没有可用的候选标题（需要 result.titles 非空数组）。', 400)
    const reason = typeof parsed?.recommendationReason === 'string' ? parsed.recommendationReason.trim().slice(0, 80) : ''
    const out = await store.update(state => {
      const target = findArticle(state, articleId)
      snapshot(target, '出标题')
      target.titles = list.map((v, index) => ({
        text: v.text,
        hook: v.hook,
        ...(index === 0 && reason ? { recommended: true, reason } : {}),
      }))
      if (typeof parsed?.summary === 'string') target.summary = parsed.summary.trim().slice(0, 300)
      if (!target.title) {
        target.title = list[0].text
        target.hook = list[0].hook
      }
      touch(target)
      return { articleId: target.id, title: target.title || list[0].text, count: target.titles.length }
    })
    return {
      ok: true,
      task,
      ...out,
      summary: `已为稿件《${out.title}》写入 ${out.count} 个候选标题，工作台刷新即可选用。`,
    }
  }

  if (task === 'banner') {
    const parsed = parseJsonPayload(result)
    if (!parsed) throw fail('task="banner" 需要合法的横幅规格 JSON。', 400)
    const initial = await store.read()
    const targetArticle = findArticle(initial, articleId)
    const style = typeof params.style === 'string' && BANNER_STYLES[params.style]
      ? params.style
      : (targetArticle.bannerStyle && BANNER_STYLES[targetArticle.bannerStyle] ? targetArticle.bannerStyle : DEFAULT_BANNER)
    const spec = normalizeSpec(parsed, style)
    if (!spec) throw fail('横幅规格格式不符合要求，请按 studio_get_prompt 指定的字段重新生成。', 400)
    const warnings = await checkBanner(spec)
    const out = await store.update(state => {
      const target = findArticle(state, targetArticle.id)
      target.banners = { ...(target.banners ?? {}), [style]: { spec, warnings, at: new Date().toISOString() } }
      touch(target)
      return { articleId: target.id, title: target.title || '未命名', style, warnings }
    })
    return {
      ok: true,
      task,
      ...out,
      summary: `已为稿件《${out.title}》写入 ${style} 风格开头横幅${warnings.length ? `（含 ${warnings.length} 条提醒）` : ''}。`,
    }
  }

  if (task === 'subtitles') {
    const parsed = parseJsonPayload(result)
    if (!parsed) throw fail('task="subtitles" 需要合法 JSON。', 400)
    const out = await store.update(state => {
      const target = findArticle(state, articleId)
      const sections = extractH2Sections(target)
      if (!sections.length) throw fail('正文里没有二级标题（##）。', 400)
      const subtitleMap = extractSubtitleMap(parsed, sections)
      if (!subtitleMap.size) throw fail('未解析出可用的小节英文副标题。', 400)
      snapshot(target, '生成小节英文副标题')
      const { total, updated } = applyH2Subtitles(target, subtitleMap, sections)
      if (!updated) {
        target.history.pop()
        target.notice = { text: '小节英文副标题已是最新，没有需要更新的标题。', at: new Date().toISOString() }
      } else {
        target.notice = { text: `已为 ${updated}/${total} 个小节生成英文副标题，可撤销。`, at: new Date().toISOString() }
        touch(target)
      }
      return { articleId: target.id, title: target.title || '未命名', updated, total }
    })
    return {
      ok: true,
      task,
      ...out,
      summary: `已为稿件《${out.title}》更新 ${out.updated}/${out.total} 个小节英文副标题。`,
    }
  }

  if (task === 'fix_block') {
    const blockId = String(params.blockId ?? '').trim()
    if (!blockId) throw fail('task="fix_block" 需要提供 params.blockId。', 400)
    const rawText = typeof result === 'string' ? result : String(result?.text ?? '')
    const text = cleanMarkdown(rawText).replace(/^【\d+】/, '').trim()
    if (!text) throw fail('改写后的段落正文不能为空。', 400)
    const expectedText = typeof params.expectedText === 'string' ? params.expectedText : null
    const out = await store.update(state => {
      const target = findArticle(state, articleId)
      const index = target.blocks.findIndex(b => b.id === blockId)
      if (index === -1) throw fail('找不到目标段落。', 404)
      const current = target.blocks[index]
      if (expectedText !== null && current.text !== expectedText) {
        throw fail('该段落已被其他操作修改，请先重新读取最新正文再写回。', 409, { code: 'BLOCK_CONFLICT' })
      }
      snapshot(target, `改写第 ${index + 1} 段`)
      current.prev = current.text
      current.text = text
      current.check = {
        status: 'fixed',
        score: current.check?.score ?? null,
        level: current.check?.level,
        source: current.check?.source,
        round: current.check?.round ?? target.zhuque?.round ?? 0,
        fixes: (current.check?.fixes ?? 0) + 1,
      }
      touch(target)
      return { articleId: target.id, title: target.title || '未命名', blockNumber: index + 1 }
    })
    return {
      ok: true,
      task,
      ...out,
      summary: `已写回稿件《${out.title}》第 ${out.blockNumber} 段的去 AI 味改写（支持撤销/退回上一版）。`,
    }
  }

  if (task === 'fix_all') {
    const parsed = parseJsonPayload(result)
    const rows = Array.isArray(parsed?.paragraphs) ? parsed.paragraphs : []
    const byNumber = new Map(
      rows
        .filter(r => Number.isInteger(r?.block) && typeof r.text === 'string')
        .map(r => [r.block, cleanMarkdown(r.text).replace(/^【\d+】/, '').trim()]),
    )
    if (!byNumber.size) throw fail('task="fix_all" 需要提供 result.paragraphs 非空数组（[{ block, text }]）。', 400)
    const out = await store.update(state => {
      const target = findArticle(state, articleId)
      snapshot(target, `一键处理 ${byNumber.size} 段`)
      let changed = 0
      for (const [n, text] of byNumber.entries()) {
        const block = target.blocks[n - 1]
        if (!block || !text || text.length > 20000) continue
        const rewritten = text !== block.text
        if (rewritten) {
          block.prev = block.text
          block.text = text
          changed += 1
        }
        block.check = {
          status: 'fixed',
          score: block.check?.score ?? null,
          level: block.check?.level,
          source: block.check?.source,
          round: block.check?.round ?? target.zhuque?.round ?? 0,
          fixes: (block.check?.fixes ?? 0) + (rewritten ? 1 : 0),
        }
      }
      if (!changed) target.history.pop()
      target.notice = {
        text: `Antigravity 一键处理完成：共改写 ${changed} 段，可撤销或重新检测查看效果。`,
        at: new Date().toISOString(),
      }
      touch(target)
      return { articleId: target.id, title: target.title || '未命名', changed }
    })
    return {
      ok: true,
      task,
      ...out,
      summary: `已为稿件《${out.title}》批量写回 ${out.changed} 段改写内容。`,
    }
  }

  if (task === 'thread') {
    const parsed = parseJsonPayload(result)
    if (!parsed) throw fail('task="thread" 需要合法的串推 JSON（{ posts: [...] }）。', 400)
    const variant = THREAD_VARIANTS.includes(params.variant) ? params.variant : 'jike'
    const settings = await readSettings(resolvedRoot)
    const out = await store.update(state => {
      const target = findArticle(state, articleId)
      const { blocks } = portableBlocks(target, { target: 'blog', fixedLines: settings.fixedLines })
      const blockIds = blocks.map(b => b.id)
      const sourceText = blocks.map(b => b.text).join('\n')
      const normalized = normalizeThread(parsed, { variant, blockIds, sourceText, status: 400 })
      const { payload, warnings } = splitPayloadAndWarnings(normalized)
      const record = {
        platform: 'thread',
        variant,
        sourceHash: articleSourceHash(target),
        createdAt: new Date().toISOString(),
        editedAt: null,
        payload,
        warnings,
      }
      ;(target.derivatives ??= {}).thread = record
      touch(target)
      return { articleId: target.id, title: target.title || '未命名', count: payload.posts.length, warnings }
    })
    return {
      ok: true,
      task,
      ...out,
      summary: `已为稿件《${out.title}》写入 ${out.count} 条${variant === 'x' ? ' X ' : '即刻'}串推，面板刷新即可查看编辑。`,
    }
  }

  if (task === 'xhs') {
    let parsed = null
    if (typeof result === 'string') {
      parsed = parseXhsDeckMarkup(result) || parseJsonPayload(result)
    } else {
      parsed = parseJsonPayload(result)
    }
    if (!parsed) throw fail('task="xhs" 需要合法的小红书卡片 JSON 或 <xhs-meta> 标记。', 400)
    const designPrompt = String(params.designPrompt ?? parsed.designPrompt ?? '').trim()
    const record = await applyXhsDerivative(store, {
      id: articleId,
      payload: parsed,
      designPrompt,
      root: resolvedRoot,
    })
    const cardCount = record?.payload?.cards?.length || 0
    return {
      ok: true,
      task,
      articleId: articleId || '',
      runId: record?.id || '',
      cardCount,
      warnings: record?.warnings || [],
      summary: `已将 ${cardCount} 页小红书卡片及发布文案写回自由设计画布，面板会自动同步展示。`,
    }
  }

  if (task === 'xhs_redesign_card') {
    const cardIndex = Number(params.cardIndex)
    if (!Number.isInteger(cardIndex) || cardIndex < 0) {
      throw fail('task="xhs_redesign_card" 需要有效的 params.cardIndex（从 0 开始）。', 400)
    }
    let parsed = null
    if (typeof result === 'string') {
      parsed = parseSingleXhsCardMarkup(result) || parseJsonPayload(result)
    } else {
      parsed = parseJsonPayload(result)
    }
    if (!parsed?.html && !parsed?.points) {
      throw fail('单页重设计结果需要包含有效的 html（或卡片内容字段）。', 400)
    }
    const expectedHash = String(params.baseCardHash ?? '').trim()
    const cleanCardPrompt = String(params.cardPrompt ?? '').trim()
    const settings = await readSettings(resolvedRoot)
    const out = await store.update(state => {
      const target = findArticle(state, articleId)
      const latest = target.derivatives?.xhs
      if (!latest?.payload?.cards?.length || cardIndex >= latest.payload.cards.length) {
        throw fail('小红书卡片集合已变更，请刷新后重试。', 409, { code: 'card_conflict' })
      }
      const latestTarget = latest.payload.cards[cardIndex]
      if (expectedHash && cardContentVersion(latestTarget) !== expectedHash) {
        throw fail('这一页卡片在你重设计期间已被修改，请刷新后再试。', 409, { code: 'card_conflict' })
      }
      const { blocks } = portableBlocks(target, { target: 'blog', fixedLines: settings.fixedLines })
      const blockIds = blocks.map(b => b.id)
      const sourceText = blocks.map(b => b.text).join('\n')
      const mergedCard = {
        ...latestTarget,
        ...(parsed.html ? { html: parsed.html } : {}),
        ...(parsed.pageCss !== undefined ? { pageCss: parsed.pageCss } : {}),
        ...(parsed.layoutArchetype ? { layoutArchetype: parsed.layoutArchetype } : {}),
        ...(parsed.heading && parsed.heading !== latestTarget.heading && cleanCardPrompt ? { heading: parsed.heading } : {}),
      }
      const nextCards = latest.payload.cards.map((card, idx) => (idx === cardIndex ? mergedCard : card))
      const normalized = normalizeXhs(
        { ...latest.payload, cards: nextCards },
        { blockIds, sourceText, status: 400, strictCardLength: false },
      )
      const { payload: cleanPayload, warnings } = splitPayloadAndWarnings(normalized)
      latest.payload = cleanPayload
      latest.warnings = warnings
      latest.editedAt = new Date().toISOString()
      syncActiveXhsRun(target)
      touch(target)
      return { articleId: target.id, title: target.title || '未命名', cardIndex, warnings }
    })
    return {
      ok: true,
      task,
      ...out,
      summary: `已更新稿件《${out.title}》小红书第 ${cardIndex + 1} 页卡片设计，画布会自动刷新。`,
    }
  }

  throw fail(`未实现的协作任务：${task}`, 400)
}
