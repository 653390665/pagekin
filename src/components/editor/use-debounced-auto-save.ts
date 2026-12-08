import { useEffect, useRef } from 'react'
import { useAutoSaveIntervalSeconds } from '../../stores/auto-save-config'
import {
  clearCrashRecoveryEntry,
  writeCrashRecoveryEntry,
} from '../../stores/crash-recovery-cache'

export interface UseDebouncedAutoSaveOptions {
  enabled: boolean
  dirty: boolean
  busy: boolean
  revisionKey: string | number
  onAutoSave: () => Promise<unknown> | void
  crashRecovery?: {
    projectKey: string
    entryKey: string
    baseSavedContent: string
    content: string
  } | null
}

const CRASH_RECOVERY_DEBOUNCE_MS = 800

/**
 * 编辑器防抖自动保存 + 本地崩溃恢复快照。
 *
 * - 真正落盘遵循 `GlobalConfig.autoSaveInterval`（秒；0 表示关闭）。
 * - 未保存时在停顿 800ms 后写入本地崩溃恢复快照；落盘或放弃修改时由调用方清除。
 */
export function useDebouncedAutoSave({
  enabled,
  dirty,
  busy,
  revisionKey,
  onAutoSave,
  crashRecovery,
}: UseDebouncedAutoSaveOptions): void {
  const intervalSeconds = useAutoSaveIntervalSeconds()
  const autoSaveRef = useRef(onAutoSave)
  useEffect(() => {
    autoSaveRef.current = onAutoSave
  }, [onAutoSave])

  const crashProjectKey = crashRecovery?.projectKey ?? ''
  const crashEntryKey = crashRecovery?.entryKey ?? ''
  const crashBaseSaved = crashRecovery?.baseSavedContent ?? ''
  const crashContent = crashRecovery?.content ?? ''
  const hasCrashRecovery = Boolean(crashRecovery)

  useEffect(() => {
    if (!hasCrashRecovery || !dirty) return
    const timer = window.setTimeout(() => {
      writeCrashRecoveryEntry({
        projectKey: crashProjectKey,
        entryKey: crashEntryKey,
        baseSavedContent: crashBaseSaved,
        content: crashContent,
      })
    }, CRASH_RECOVERY_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [hasCrashRecovery, dirty, crashProjectKey, crashEntryKey, crashBaseSaved, crashContent])

  useEffect(() => {
    if (!enabled || !dirty || busy || intervalSeconds <= 0) return
    const timer = window.setTimeout(() => {
      void Promise.resolve(autoSaveRef.current()).catch(() => undefined)
    }, intervalSeconds * 1000)
    return () => window.clearTimeout(timer)
  }, [enabled, dirty, busy, intervalSeconds, revisionKey])
}

export { clearCrashRecoveryEntry }
