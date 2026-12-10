// 质检轮次对照：上一轮到这一轮变好了多少。只比同一口径（PDF 或 API）的人工占比。

const RISE_MIN = 1
const LINE_ALL_PASS = '这一篇，读起来是你自己了。'
const LINE_RISING = '这一轮，读起来更像你了。'

const humanOf = overall => (Number.isFinite(overall?.human) ? overall.human : null)

/**
 * 还剩几段取检测那一刻的 zhuque.flagged：事后点保留或一键处理不算重测，不能因此说「全部通过」。
 * @param {object | undefined} zhuque - article.zhuque
 * @returns {null | { fromRound: number, toRound: number, human: { from: number, to: number } | null, rising: boolean, recovered: number, remaining: number, line: string }}
 */
export function qualityProgress(zhuque) {
  const previous = zhuque?.previous
  if (!(zhuque?.round >= 2) || !previous) return null
  const from = humanOf(previous.overall)
  const to = humanOf(zhuque.overall)
  const human = previous.source === zhuque.source && from !== null && to !== null ? { from, to } : null
  const recovered = zhuque.recovered ?? 0
  const remaining = zhuque.flagged ?? 0
  if (!human && !recovered) return null
  const rising = Boolean(human) && human.to - human.from >= RISE_MIN
  const line = remaining === 0 && (rising || recovered > 0) ? LINE_ALL_PASS : rising ? LINE_RISING : ''
  return { fromRound: previous.round, toRound: zhuque.round, human, rising, recovered, remaining, line }
}
