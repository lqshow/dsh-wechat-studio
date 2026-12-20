// 桌面端（DSH / Antigravity）首次打开全新空工作区时一次性种入示例稿。
// 本机标记 .onboarded.json 受 isHostLocal 保护：不上云、不进备份包、恢复备份不被抹除，删稿后永不复活。
import { access, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanImportedMarkdown, createArticle } from './article.js'
import { writeFileAtomicReplace } from './fs-json.js'
import { normalizeEndMark, normalizeImageFrame } from './layout.js'
import { SAMPLE_ARTICLE } from './sample-article.js'
import { withFileLock } from './store.js'

export const ONBOARDED_MARKER_FILE = '.onboarded.json'

const exists = path => access(path).then(() => true, () => false)

async function hasExistingWorkspaceFootprint(store, prepStore) {
  if (await exists(store.indexFile) || await exists(store.legacyFile)) return true
  if (await exists(join(store.root, '.sync-config.json'))) return true
  if (await exists(join(store.root, 'insights.json'))) return true
  const state = await store.read()
  if (Array.isArray(state?.articles) && state.articles.length > 0) return true
  if (prepStore) {
    const prep = await prepStore.read()
    if ((prep?.notes?.length ?? 0) > 0 || (prep?.bags?.length ?? 0) > 0) return true
  }
  const works = await readdir(join(store.root, 'newspic', 'works')).catch(() => [])
  if (works.some(name => !name.startsWith('.'))) return true
  return false
}

async function writeOnboardedMarker(markerFile, payload) {
  await writeFileAtomicReplace(markerFile, `${JSON.stringify({ v: 1, ...payload, at: new Date().toISOString() }, null, 2)}\n`)
}

export async function seedWorkspaceOnboardingOnce({ store, prepStore = null, selection = null, skipIfTargetModule = '' }) {
  if (skipIfTargetModule === 'newspic') {
    return { seeded: false, articleId: null }
  }
  const markerFile = join(store.root, ONBOARDED_MARKER_FILE)
  if (await exists(markerFile)) {
    return { seeded: false, articleId: null }
  }

  return withFileLock(join(store.root, '.onboarded.lock'), async () => {
    if (await exists(markerFile)) {
      return { seeded: false, articleId: null }
    }
    if (await hasExistingWorkspaceFootprint(store, prepStore)) {
      await writeOnboardedMarker(markerFile, { seeded: false, reason: 'existing-workspace' })
      return { seeded: false, articleId: null }
    }

    const articleId = await store.update(state => {
      if (Array.isArray(state.articles) && state.articles.length > 0) return null
      const article = createArticle({
        title: SAMPLE_ARTICLE.title,
        markdown: cleanImportedMarkdown(SAMPLE_ARTICLE.markdown),
      })
      if (state.lastLayoutPreferences) article.layoutPreferences = { ...state.lastLayoutPreferences }
      if (state.lastEndMark) article.endMark = normalizeEndMark(state.lastEndMark, 'horizon')
      if (state.lastImageFrame) article.imageFrame = normalizeImageFrame(state.lastImageFrame, 'window')
      state.articles.push(article)
      if (selection) {
        selection.set(article.id)
        if (!state.currentId) state.currentId = article.id
      } else {
        state.currentId = article.id
      }
      return article.id
    })

    await writeOnboardedMarker(markerFile, {
      seeded: Boolean(articleId),
      ...(articleId ? { articleId } : {}),
    })
    return { seeded: Boolean(articleId), articleId: articleId ?? null }
  })
}
