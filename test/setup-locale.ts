import { beforeEach } from 'vitest'

import { clearCachedEditorSessionStates } from '../src/components/editor/editor-state-cache'
import { clearAllCrashRecoveryEntries } from '../src/stores/crash-recovery-cache'
import { useLocaleStore } from '../src/stores/locale-store'

/**
 * 阻止测试环境误将 AI_NOVEL_APP_DATA_HOME 指向宿主真实 AppData/Roaming/ai-novel-writer* 目录，
 * 避免污染用户真实 VELA_HOME。
 */
export function assertIsolatedVitestAppData(): void {
  if (typeof process === 'undefined' || !process.env?.VITEST) return
  const target = process.env.AI_NOVEL_APP_DATA_HOME?.trim()
  if (!target) return
  const normalized = target.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const appDataRoot = process.env.APPDATA?.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const pointsToRealWindowsUserData = /(?:^|\/)appdata\/roaming\/ai-novel-writer(?:-data)?(?:\/|$)/i.test(normalized)
    || Boolean(appDataRoot && (
      normalized === `${appDataRoot}/ai-novel-writer`
      || normalized.startsWith(`${appDataRoot}/ai-novel-writer/`)
      || normalized === `${appDataRoot}/ai-novel-writer-data`
      || normalized.startsWith(`${appDataRoot}/ai-novel-writer-data/`)
    ))
  if (pointsToRealWindowsUserData) {
    throw new Error(`VITEST_REAL_APP_DATA_FORBIDDEN: AI_NOVEL_APP_DATA_HOME cannot target real user directory (${target})`)
  }
}

assertIsolatedVitestAppData()

/**
 * Renderer tests assert the Chinese-first product copy by default. Keep that
 * test baseline independent from the runner's operating-system locale.
 */
export function resetTestLocale(): void {
  assertIsolatedVitestAppData()
  useLocaleStore.setState({ locale: 'zh-CN', initialized: false })
  clearCachedEditorSessionStates()
  clearAllCrashRecoveryEntries()
}

beforeEach(resetTestLocale)
