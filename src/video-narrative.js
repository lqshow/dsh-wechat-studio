// Phase 1A 视频叙事结构模板与时长/字数预算分配（零 node: / DOM 依赖，供服务端、CLI、Chrome 与前端共用）。

export const PHASE1A_BLOCK_TEMPLATES = Object.freeze([
  'hook-hero',
  'broll-sizzle',
  'media-focus',
  'code2video-3d',
  'terminal-broll',
  'compare-split',
  'divider-beat',
  'quote-outro',
])

export const DEFAULT_NARRATIVE_TEMPLATE_ID = 'experiment-review'

export const NARRATIVE_TEMPLATES = Object.freeze({
  'experiment-review': Object.freeze({
    id: 'experiment-review',
    name: '实测评测型',
    description: '先给结果 → 说明环境 → 实测过程 → 数据对比 → 个人结论',
    beats: Object.freeze([
      Object.freeze({ role: 'hook', label: '先给结果', durationRatio: 0.08, suggestedTemplates: Object.freeze(['hook-hero', 'broll-sizzle']) }),
      Object.freeze({ role: 'context', label: '说明环境', durationRatio: 0.12, suggestedTemplates: Object.freeze(['media-focus', 'code2video-3d', 'divider-beat']) }),
      Object.freeze({ role: 'evidence', label: '实测过程', durationRatio: 0.45, suggestedTemplates: Object.freeze(['media-focus', 'code2video-3d', 'terminal-broll', 'compare-split']) }),
      Object.freeze({ role: 'comparison', label: '数据对比', durationRatio: 0.20, suggestedTemplates: Object.freeze(['compare-split', 'code2video-3d']) }),
      Object.freeze({ role: 'conclusion', label: '个人结论', durationRatio: 0.15, suggestedTemplates: Object.freeze(['quote-outro']) }),
    ]),
  }),
  'opinion-punch': Object.freeze({
    id: 'opinion-punch',
    name: '观点表达型',
    description: '反常识观点 → 常见误区 → 核心论据 → 作者判断',
    beats: Object.freeze([
      Object.freeze({ role: 'hook', label: '反常识观点', durationRatio: 0.12, suggestedTemplates: Object.freeze(['hook-hero', 'broll-sizzle']) }),
      Object.freeze({ role: 'myth', label: '常见误区', durationRatio: 0.20, suggestedTemplates: Object.freeze(['compare-split', 'divider-beat']) }),
      Object.freeze({ role: 'argument', label: '核心论据', durationRatio: 0.48, suggestedTemplates: Object.freeze(['media-focus', 'code2video-3d', 'terminal-broll', 'compare-split']) }),
      Object.freeze({ role: 'verdict', label: '作者判断', durationRatio: 0.20, suggestedTemplates: Object.freeze(['quote-outro']) }),
    ]),
  }),
  'tutorial-walkthrough': Object.freeze({
    id: 'tutorial-walkthrough',
    name: '教程教学型',
    description: '展示成果 → 准备条件 → 操作步骤 → 注意事项 → 总结',
    beats: Object.freeze([
      Object.freeze({ role: 'hook', label: '展示成果', durationRatio: 0.10, suggestedTemplates: Object.freeze(['hook-hero', 'broll-sizzle']) }),
      Object.freeze({ role: 'setup', label: '准备条件', durationRatio: 0.15, suggestedTemplates: Object.freeze(['media-focus', 'terminal-broll', 'code2video-3d']) }),
      Object.freeze({ role: 'steps', label: '操作步骤', durationRatio: 0.45, suggestedTemplates: Object.freeze(['terminal-broll', 'media-focus', 'code2video-3d', 'compare-split']) }),
      Object.freeze({ role: 'caveats', label: '注意事项', durationRatio: 0.15, suggestedTemplates: Object.freeze(['compare-split', 'divider-beat', 'media-focus']) }),
      Object.freeze({ role: 'summary', label: '总结', durationRatio: 0.15, suggestedTemplates: Object.freeze(['quote-outro']) }),
    ]),
  }),
})

export const NARRATIVE_TEMPLATE_IDS = Object.freeze(Object.keys(NARRATIVE_TEMPLATES))

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

function round1(value) {
  return Math.round(value * 10) / 10
}

/**
 * 获取指定的叙事结构模板定义；未匹配时抛出 400 错误。
 * @param {string} templateId
 */
export function getNarrativeTemplate(templateId) {
  const cleanId = typeof templateId === 'string' ? templateId.trim() : ''
  if (!cleanId || !Object.hasOwn(NARRATIVE_TEMPLATES, cleanId)) {
    throw bad(`不支持的叙事模板：${templateId}（可选：${NARRATIVE_TEMPLATE_IDS.join('、')}）`, 400)
  }
  return NARRATIVE_TEMPLATES[cleanId]
}

/**
 * 按叙事模板的节拍比例，将目标总时长拆分为各镜时长与中文口播字数预算。
 * @param {string} templateId
 * @param {number} targetDurationSec
 * @param {{ charsPerSec?: number, tailPadSec?: number }} [options]
 */
export function allocateDurationBudget(
  templateId,
  targetDurationSec,
  { charsPerSec = 4.4, tailPadSec = 0.35 } = {},
) {
  const template = getNarrativeTemplate(templateId)
  const totalSec = Number(targetDurationSec)
  if (!Number.isFinite(totalSec) || totalSec <= 0) {
    throw bad(`目标视频时长必须为正数：${targetDurationSec}`, 400)
  }
  const speed = Number(charsPerSec)
  if (!Number.isFinite(speed) || speed <= 0) {
    throw bad(`语速参数 charsPerSec 必须为正数：${charsPerSec}`, 400)
  }
  const padSec = Number.isFinite(Number(tailPadSec)) && Number(tailPadSec) >= 0 ? Number(tailPadSec) : 0.35

  const ratioSum = template.beats.reduce((sum, beat) => sum + beat.durationRatio, 0)
  const rawDurations = template.beats.map(beat => round1((totalSec * beat.durationRatio) / ratioSum))

  // 将四舍五入误差收敛到占比最大的节拍，保证总时长精确对齐 targetDurationSec
  const roundedSum = round1(rawDurations.reduce((sum, sec) => sum + sec, 0))
  const drift = round1(totalSec - roundedSum)
  if (drift !== 0 && rawDurations.length > 0) {
    let largestIdx = 0
    for (let i = 1; i < rawDurations.length; i += 1) {
      if (rawDurations[i] > rawDurations[largestIdx]) largestIdx = i
    }
    rawDurations[largestIdx] = round1(Math.max(0.5, rawDurations[largestIdx] + drift))
  }

  const beats = template.beats.map((beat, index) => {
    const durationSec = rawDurations[index]
    const effectivePad = Math.min(padSec, durationSec * 0.25)
    const spokenSec = round1(Math.max(0.5, durationSec - effectivePad))
    const charBudget = Math.max(4, Math.round(spokenSec * speed))
    return {
      role: beat.role,
      label: beat.label,
      durationRatio: beat.durationRatio,
      suggestedTemplates: [...beat.suggestedTemplates],
      durationSec,
      spokenSec,
      charBudget,
    }
  })

  const totalDurationSec = round1(beats.reduce((sum, beat) => sum + beat.durationSec, 0))
  const totalChars = beats.reduce((sum, beat) => sum + beat.charBudget, 0)

  return {
    templateId: template.id,
    templateName: template.name,
    targetDurationSec: totalSec,
    charsPerSec: speed,
    totalDurationSec,
    totalChars,
    beats,
  }
}
