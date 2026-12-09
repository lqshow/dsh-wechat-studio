// Browser stand-in for src/version.js: the Web Store updates the extension, so never query npm.
export const isNewerRelease = () => false

export function createVersionChecker({ currentVersion }) {
  const result = { ready: true, failed: false, current: currentVersion, latest: currentVersion, updateAvailable: false }
  return { check: async () => ({ ...result, checkedAt: Date.now() }) }
}
