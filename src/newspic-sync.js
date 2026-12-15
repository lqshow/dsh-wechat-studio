// 独立贴图作品备份与云端同步辅助（严格零 node: 导入，供 Chrome、DSH、Antigravity 共用）。
import { copyWork } from './newspic-model.js'

export const WORK_FILE_RE = /^newspic\/works\/([A-Za-z0-9_-]{1,64})\/work\.json$/
export const WORK_RUN_FILE_RE = /^newspic\/works\/([A-Za-z0-9_-]{1,64})\/runs\/([A-Za-z0-9_-]{1,80})\.json$/
export const NEWSPIC_ASSET_FILE_RE = /^newspic\/assets\/([a-f0-9]{64})$/
export const NEWSPIC_BRAND_FILE_RE = /^newspic\/brands\.json$/
export const NEWSPIC_CACHE_RE = /^\.newspic-cache(?:\/|$)/

export const isWorkFile = path => typeof path === 'string' && WORK_FILE_RE.test(path)
export const isWorkRunFile = path => typeof path === 'string' && WORK_RUN_FILE_RE.test(path)
export const isNewspicAssetFile = path => typeof path === 'string' && NEWSPIC_ASSET_FILE_RE.test(path)
export const isNewspicBrandFile = path => typeof path === 'string' && NEWSPIC_BRAND_FILE_RE.test(path)
export const isNewspicCachePath = path => typeof path === 'string' && NEWSPIC_CACHE_RE.test(path)

export function extractWorkIdFromPath(path) {
  if (typeof path !== 'string') return null
  const workMatch = WORK_FILE_RE.exec(path)
  if (workMatch) return workMatch[1]
  const runMatch = WORK_RUN_FILE_RE.exec(path)
  if (runMatch) return runMatch[1]
  return null
}

/** 为双端冲突的本机独立作品构建全新副本（新 workId/runId，清空远端推送回执、排期与已发布状态）。 */
export function buildConflictWorkCopy({
  localWork,
  localRuns = [],
  newWorkId,
  newRunId,
  titleSuffix = '（冲突副本）',
  now = new Date().toISOString(),
} = {}) {
  const baseTitle = String(localWork?.title ?? '').trim() || '未命名贴图'
  const title = baseTitle.endsWith(titleSuffix) ? baseTitle : `${baseTitle}${titleSuffix}`
  const { work, runs } = copyWork(localWork, {
    runs: localRuns,
    newWorkId,
    newRunId,
    now,
    title,
  })
  const files = [
    { relPath: `newspic/works/${work.id}/work.json`, value: work },
    ...runs.map(run => ({ relPath: `newspic/works/${work.id}/runs/${run.id}.json`, value: run })),
  ]
  return { work, runs, files }
}
