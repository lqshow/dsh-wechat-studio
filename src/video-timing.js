// 纯 JS 视频时间轴计算与目标时长四档校准引擎（零 node: / DOM 依赖，供服务端、CLI、Chrome 与客户端共用）。

export const DEFAULT_TAIL_PAD_SEC = 0.35
export const DEFAULT_CHARS_PER_SEC = 4.4
export const ACCEPT_DEVIATION_RATIO = 0.05
export const TUNE_PAUSES_DEVIATION_RATIO = 0.15

const MIN_PAUSE_BEFORE_SEC = 0
const MAX_PAUSE_BEFORE_SEC = 0.8
const MIN_TAIL_PAD_SEC = 0.05
const MAX_TAIL_PAD_SEC = 1.2
const MIN_SILENT_VISUAL_SEC = 0.8
const EPSILON = 1e-9

function roundMs(value) {
  const n = Math.round(Number(value) * 1000) / 1000
  return Object.is(n, -0) ? 0 : n
}

function round4(value) {
  const n = Math.round(Number(value) * 10000) / 10000
  return Object.is(n, -0) ? 0 : n
}

function toNonNegativeNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(0, n)
}

function toPositiveNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return null
  return n
}

function spokenTextOfLine(line) {
  const tts = typeof line?.ttsText === 'string' ? line.ttsText.trim() : ''
  if (tts) return tts
  return typeof line?.text === 'string' ? line.text.trim() : ''
}

function isTimingOrAudioLocked(scene) {
  return Boolean(scene?.locks?.audio || scene?.locks?.timing)
}

function isScriptLocked(scene) {
  return Boolean(scene?.locks?.script || scene?.locks?.audio || scene?.locks?.timing)
}

function isSilentScene(scene) {
  return !Array.isArray(scene?.lines) || scene.lines.length === 0
}

function spokenAudioSpanSec(scene) {
  if (isSilentScene(scene)) return 0
  let total = 0
  for (const line of scene.lines) {
    total += toNonNegativeNumber(line?.durationSec) ?? 0
  }
  return roundMs(total)
}

function sceneSpeechCharCount(scene) {
  if (isSilentScene(scene)) return 0
  let total = 0
  for (const line of scene.lines) {
    total += spokenTextOfLine(line).length
  }
  return total
}

/**
 * 按设计方案 6.3 统一局部时长规则，重算单镜的每句局部起止时间与 localDuration：
 * - 有口播镜：localDuration = max(visualDurationSec ?? 0, sum(pauseBeforeSec + durationSec)) + tailPadSec
 * - 无口播纯视觉过场镜（lines: []）：localDuration = visualDurationSec（不叠加 tailPadSec）
 */
export function computeSceneTiming(scene) {
  const next = structuredClone(scene && typeof scene === 'object' ? scene : {})
  const lines = Array.isArray(next.lines) ? next.lines : []
  next.lines = lines

  if (lines.length === 0) {
    const visual = toNonNegativeNumber(next.visualDurationSec)
    const fallback = toNonNegativeNumber(next.localDuration) ?? 0
    next.localDuration = roundMs(visual !== null ? visual : fallback)
    return next
  }

  let cursor = 0
  for (const line of lines) {
    const pauseBeforeSec = roundMs(toNonNegativeNumber(line?.pauseBeforeSec) ?? 0)
    const durationSec = roundMs(toNonNegativeNumber(line?.durationSec) ?? 0)
    const startLocalSec = roundMs(cursor + pauseBeforeSec)
    const endLocalSec = roundMs(startLocalSec + durationSec)
    line.pauseBeforeSec = pauseBeforeSec
    line.durationSec = durationSec
    line.startLocalSec = startLocalSec
    line.endLocalSec = endLocalSec
    cursor = endLocalSec
  }

  const visualFloor = toNonNegativeNumber(next.visualDurationSec) ?? 0
  const tailPadSec = roundMs(toNonNegativeNumber(next.tailPadSec) ?? DEFAULT_TAIL_PAD_SEC)
  next.tailPadSec = tailPadSec
  next.localDuration = roundMs(Math.max(visualFloor, cursor) + tailPadSec)
  return next
}

/**
 * 基于每个镜头的局部时长重算整部作品的全局时间轴（computedStartSec / computedEndSec），
 * 返回全新的作品对象，不就地修改入参。
 */
export function recomputeWorkTimeline(work) {
  if (!work || typeof work !== 'object') {
    throw new TypeError('work must be an object')
  }
  const next = structuredClone(work)
  const scenes = Array.isArray(next.scenes) ? next.scenes : []
  let globalCursor = 0

  next.scenes = scenes.map(scene => {
    const timedScene = computeSceneTiming(scene)
    const startSec = roundMs(globalCursor)
    const endSec = roundMs(startSec + timedScene.localDuration)
    timedScene.computedStartSec = startSec
    timedScene.computedEndSec = endSec
    globalCursor = endSec
    return timedScene
  })

  return next
}

export function getWorkTotalDurationSec(work) {
  const scenes = Array.isArray(work?.scenes) ? work.scenes : []
  let total = 0
  for (const scene of scenes) {
    total += toNonNegativeNumber(scene?.localDuration) ?? 0
  }
  return roundMs(total)
}

function collectAdjustableSlots(scenes, shorten) {
  const slots = []

  for (const scene of scenes) {
    if (isTimingOrAudioLocked(scene)) continue

    if (isSilentScene(scene)) {
      if (scene?.locks?.visual) continue
      const current = toNonNegativeNumber(scene.visualDurationSec) ?? toNonNegativeNumber(scene.localDuration) ?? 0
      if (current <= 0) continue
      const minVal = Math.min(current, Math.max(MIN_SILENT_VISUAL_SEC, roundMs(current * 0.6)))
      const maxVal = Math.max(current, roundMs(current * 1.4))
      const capacity = roundMs(shorten ? current - minVal : maxVal - current)
      if (capacity > 0) {
        slots.push({
          capacity,
          minVal,
          maxVal,
          get: () => toNonNegativeNumber(scene.visualDurationSec) ?? current,
          set: val => { scene.visualDurationSec = roundMs(val) },
        })
      }
      continue
    }

    const tailCurrent = toNonNegativeNumber(scene.tailPadSec) ?? DEFAULT_TAIL_PAD_SEC
    const tailMin = Math.min(tailCurrent, MIN_TAIL_PAD_SEC)
    const tailMax = Math.max(tailCurrent, MAX_TAIL_PAD_SEC)
    const tailCapacity = roundMs(shorten ? tailCurrent - tailMin : tailMax - tailCurrent)
    if (tailCapacity > 0) {
      slots.push({
        capacity: tailCapacity,
        minVal: tailMin,
        maxVal: tailMax,
        get: () => toNonNegativeNumber(scene.tailPadSec) ?? tailCurrent,
        set: val => { scene.tailPadSec = roundMs(val) },
      })
    }

    // 若口播镜设置了大于口播总长的 visualDurationSec，调整停顿不会直接改变 localDuration，需同步作用于 visualDurationSec
    const spokenSpan = scene.lines.length > 0 ? (toNonNegativeNumber(scene.lines.at(-1)?.endLocalSec) ?? 0) : 0
    const visualFloor = toNonNegativeNumber(scene.visualDurationSec)
    const visualDominatesScene = visualFloor !== null && visualFloor > spokenSpan + EPSILON
    if (visualDominatesScene && !scene?.locks?.visual) {
      const visMin = spokenSpan
      const visMax = Math.max(visualFloor, roundMs(visualFloor * 1.4))
      const visCap = roundMs(shorten ? visualFloor - visMin : visMax - visualFloor)
      if (visCap > 0) {
        slots.push({
          capacity: visCap,
          minVal: visMin,
          maxVal: visMax,
          get: () => toNonNegativeNumber(scene.visualDurationSec) ?? visualFloor,
          set: val => { scene.visualDurationSec = roundMs(val) },
        })
      }
    }

    if (!visualDominatesScene) {
      for (const line of scene.lines) {
        const cur = toNonNegativeNumber(line.pauseBeforeSec) ?? 0
        const minVal = Math.min(cur, MIN_PAUSE_BEFORE_SEC)
        const maxVal = Math.max(cur, MAX_PAUSE_BEFORE_SEC)
        const capacity = roundMs(shorten ? cur - minVal : maxVal - cur)
        if (capacity > 0) {
          slots.push({
            capacity,
            minVal,
            maxVal,
            get: () => toNonNegativeNumber(line.pauseBeforeSec) ?? 0,
            set: val => { line.pauseBeforeSec = roundMs(val) },
          })
        }
      }
    }
  }

  return slots
}

function applySlotTuning(scenes, deltaSec) {
  const shorten = deltaSec > 0
  const needed = roundMs(Math.abs(deltaSec))
  const slots = collectAdjustableSlots(scenes, shorten)
  const totalCapacity = roundMs(slots.reduce((sum, slot) => sum + slot.capacity, 0))
  if (totalCapacity <= 0 || needed <= 0) {
    return { appliedSec: 0, totalCapacity }
  }

  const scale = Math.min(1, needed / totalCapacity)
  let applied = 0
  const appliedPerSlot = []

  for (const slot of slots) {
    const rawStep = roundMs(slot.capacity * scale)
    const step = Math.min(slot.capacity, rawStep)
    const nextVal = shorten
      ? Math.max(slot.minVal, roundMs(slot.get() - step))
      : Math.min(slot.maxVal, roundMs(slot.get() + step))
    const actualStep = roundMs(Math.abs(nextVal - slot.get()))
    slot.set(nextVal)
    applied = roundMs(applied + actualStep)
    appliedPerSlot.push({ slot, remaining: roundMs(slot.capacity - actualStep) })
  }

  // 收敛毫秒级舍入误差，使可用余量充足时精确命中目标时长
  const targetApplied = Math.min(needed, totalCapacity)
  let residual = roundMs(targetApplied - applied)
  if (Math.abs(residual) > 0) {
    for (const entry of appliedPerSlot) {
      if (Math.abs(residual) <= 0) break
      if (residual > 0 && entry.remaining > 0) {
        const extra = Math.min(residual, entry.remaining)
        const cur = entry.slot.get()
        entry.slot.set(shorten ? cur - extra : cur + extra)
        applied = roundMs(applied + extra)
        residual = roundMs(residual - extra)
      } else if (residual < 0) {
        const undo = Math.abs(residual)
        const cur = entry.slot.get()
        const maxUndo = shorten ? roundMs(entry.slot.maxVal - cur) : roundMs(cur - entry.slot.minVal)
        const step = Math.min(undo, maxUndo)
        if (step > 0) {
          entry.slot.set(shorten ? cur + step : cur - step)
          applied = roundMs(applied - step)
          residual = roundMs(residual + step)
        }
      }
    }
  }

  return { appliedSec: applied, totalCapacity }
}

function isTimingLockedForCalibration(scene) {
  return isTimingOrAudioLocked(scene) || (isSilentScene(scene) && Boolean(scene?.locks?.visual))
}

function buildLockConflictSuggestions(scenes, targetSec, actualSec) {
  const locked = scenes.filter(
    scene => isTimingLockedForCalibration(scene)
      || Boolean(scene?.locks?.script)
      || (Boolean(scene?.locks?.visual) && (toNonNegativeNumber(scene?.visualDurationSec) ?? 0) > 0),
  )
  const list = locked.length > 0 ? locked : scenes
  return list.map(scene => ({
    sceneId: scene.id,
    action: 'unlock-or-relax-target',
    estimatedChars: 0,
    reason: `已锁定镜头导致实测总时长 ${actualSec}s 无法满足目标 ${targetSec}s，请放宽目标时长或解除指定镜头锁定`,
  }))
}

function buildTrimOrExpandSuggestions(scenes, deltaSec, charsPerSec) {
  const shorten = deltaSec > 0
  const needed = roundMs(Math.abs(deltaSec))
  const candidates = scenes.filter(scene => !isScriptLocked(scene) && !isSilentScene(scene))
  if (candidates.length === 0) return []

  const weights = candidates.map(scene => {
    const spoken = spokenAudioSpanSec(scene)
    return spoken > 0 ? spoken : Math.max(1, toNonNegativeNumber(scene.localDuration) ?? 1)
  })
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)

  return candidates.map((scene, idx) => {
    const shareSec = roundMs(needed * (weights[idx] / totalWeight))
    const sceneSpokenSec = Math.max(0.1, weights[idx])
    const speechChars = sceneSpeechCharCount(scene)
    const deltaChars = Math.max(1, Math.round(shareSec * charsPerSec))

    if (shorten) {
      const keepRatio = Math.max(0.25, (sceneSpokenSec - shareSec) / sceneSpokenSec)
      const estimatedChars = speechChars > 0
        ? Math.max(1, Math.round(speechChars * keepRatio))
        : deltaChars
      return {
        sceneId: scene.id,
        action: 'trim',
        deltaSec: -shareSec,
        estimatedChars,
        reason: `建议精简约 ${shareSec}s 口播，预计二次配音约 ${estimatedChars} 字`,
      }
    }

    const estimatedChars = speechChars + deltaChars
    return {
      sceneId: scene.id,
      action: 'expand',
      deltaSec: shareSec,
      estimatedChars,
      reason: `建议补充约 ${shareSec}s 口播，预计二次配音约 ${estimatedChars} 字`,
    }
  })
}

/**
 * 按设计方案 v2.1 Section 5.3 执行目标时长 4 档校准：
 * - `<= 5%`: `accept`（直接接受）
 * - `5% – 15%`: `tune-pauses`（仅微调未锁定镜头的停顿/尾停/纯视觉过场，零额外 TTS 费用）
 * - `> 15%`: `suggest-trim`（生成局部精简/扩充建议及预计二次 TTS 字符消耗，不自动修改任何锁定镜头）
 * - 锁定音频/时长冲突：`lock-conflict`（不静默解绑锁定，明确提示解除锁定或放宽目标）
 */
export function evaluateDurationCalibration(work, { targetDurationSec, charsPerSec = DEFAULT_CHARS_PER_SEC } = {}) {
  const timedWork = recomputeWorkTimeline(work)
  const actualSec = getWorkTotalDurationSec(timedWork)
  const targetSec = toPositiveNumber(targetDurationSec ?? timedWork?.brief?.targetDurationSec)
  const speed = toPositiveNumber(charsPerSec) ?? DEFAULT_CHARS_PER_SEC

  if (targetSec === null) {
    return {
      targetSec: null,
      actualSec,
      deviationRatio: 0,
      band: 'accept',
      suggestions: [],
    }
  }

  const deltaSec = roundMs(actualSec - targetSec)
  const deviationRatio = round4(deltaSec / targetSec)
  const absRatio = Math.abs(deltaSec) / targetSec

  if (absRatio <= ACCEPT_DEVIATION_RATIO + EPSILON) {
    return {
      targetSec,
      actualSec,
      deviationRatio,
      band: 'accept',
      suggestions: [],
    }
  }

  // 计算被锁定的不可压缩时长下限（locks.audio / locks.timing、纯视觉镜 locks.visual 整体锁定；
  // 口播镜 locks.script 锁定人声下限，locks.visual 锁定 visualDurationSec 下限）
  let lockedFloorSec = 0
  let hasUnlockedTimingScene = false
  let hasUnlockedScriptScene = false
  for (const scene of timedWork.scenes) {
    if (isTimingLockedForCalibration(scene)) {
      lockedFloorSec = roundMs(lockedFloorSec + scene.localDuration)
    } else if (isSilentScene(scene)) {
      // 纯视觉镜没有 tailPadSec 与口播词，仅受 visualDurationSec 可调范围约束
      hasUnlockedTimingScene = true
    } else {
      hasUnlockedTimingScene = true
      const tailMin = Math.min(toNonNegativeNumber(scene.tailPadSec) ?? DEFAULT_TAIL_PAD_SEC, MIN_TAIL_PAD_SEC)
      const spokenFloor = scene?.locks?.script ? spokenAudioSpanSec(scene) : 0
      const visualFloor = scene?.locks?.visual ? (toNonNegativeNumber(scene.visualDurationSec) ?? 0) : 0
      if (spokenFloor > 0 || visualFloor > 0) {
        lockedFloorSec = roundMs(lockedFloorSec + Math.max(spokenFloor, visualFloor) + tailMin)
      }
      if (!scene?.locks?.script) {
        hasUnlockedScriptScene = true
      }
    }
  }

  const overTarget = deltaSec > 0
  if (
    (overTarget && lockedFloorSec > targetSec + EPSILON)
    || (!hasUnlockedTimingScene && !hasUnlockedScriptScene)
  ) {
    return {
      targetSec,
      actualSec,
      deviationRatio,
      band: 'lock-conflict',
      suggestions: buildLockConflictSuggestions(timedWork.scenes, targetSec, actualSec),
    }
  }

  if (absRatio <= TUNE_PAUSES_DEVIATION_RATIO + EPSILON) {
    if (!hasUnlockedTimingScene) {
      return {
        targetSec,
        actualSec,
        deviationRatio,
        band: 'lock-conflict',
        suggestions: buildLockConflictSuggestions(timedWork.scenes, targetSec, actualSec),
      }
    }
    const adjusted = structuredClone(timedWork)
    applySlotTuning(adjusted.scenes, deltaSec)
    const adjustedWork = recomputeWorkTimeline(adjusted)
    return {
      targetSec,
      actualSec,
      deviationRatio,
      band: 'tune-pauses',
      adjustedWork,
      suggestions: [],
    }
  }

  const suggestions = buildTrimOrExpandSuggestions(timedWork.scenes, deltaSec, speed)
  if (suggestions.length === 0) {
    return {
      targetSec,
      actualSec,
      deviationRatio,
      band: 'lock-conflict',
      suggestions: buildLockConflictSuggestions(timedWork.scenes, targetSec, actualSec),
    }
  }

  return {
    targetSec,
    actualSec,
    deviationRatio,
    band: 'suggest-trim',
    suggestions,
  }
}
