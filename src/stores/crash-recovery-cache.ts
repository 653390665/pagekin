const STORAGE_KEY = 'pagekin-crash-recovery:v1'
const MAX_ENTRIES = 24
const MAX_ENTRY_CHARS = 300_000

export interface CrashRecoveryEntry {
  projectKey: string
  entryKey: string
  baseSavedContent: string
  content: string
  updatedAt: number
}

function makeCompositeKey(projectKey: string, entryKey: string): string {
  return `${projectKey}\n${entryKey}`
}

function readAllEntries(): Record<string, CrashRecoveryEntry> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, CrashRecoveryEntry>
  } catch {
    return {}
  }
}

function writeAllEntries(entries: Record<string, CrashRecoveryEntry>): void {
  if (typeof localStorage === 'undefined') return
  try {
    const keys = Object.keys(entries)
    if (keys.length === 0) {
      localStorage.removeItem(STORAGE_KEY)
      return
    }
    const sorted = keys
      .sort((a, b) => (entries[b]?.updatedAt ?? 0) - (entries[a]?.updatedAt ?? 0))
      .slice(0, MAX_ENTRIES)
    const trimmed = Object.fromEntries(sorted.map(key => [key, entries[key]]))
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed))
  } catch {
    // 存储配额受限或无持久化上下文时安全降级，不影响正常编辑保存
  }
}

export function readCrashRecoveryEntry(projectKey: string, entryKey: string): CrashRecoveryEntry | null {
  if (!projectKey || !entryKey) return null
  const entries = readAllEntries()
  return entries[makeCompositeKey(projectKey, entryKey)] ?? null
}

export function writeCrashRecoveryEntry(entry: Omit<CrashRecoveryEntry, 'updatedAt'>): void {
  if (!entry.projectKey || !entry.entryKey) return
  if (entry.content === entry.baseSavedContent) {
    clearCrashRecoveryEntry(entry.projectKey, entry.entryKey)
    return
  }
  if (entry.content.length > MAX_ENTRY_CHARS) return
  const entries = readAllEntries()
  entries[makeCompositeKey(entry.projectKey, entry.entryKey)] = {
    ...entry,
    updatedAt: Date.now(),
  }
  writeAllEntries(entries)
}

export function clearCrashRecoveryEntry(projectKey: string, entryKey: string): void {
  if (!projectKey || !entryKey) return
  const entries = readAllEntries()
  const key = makeCompositeKey(projectKey, entryKey)
  if (!(key in entries)) return
  delete entries[key]
  writeAllEntries(entries)
}

export function clearAllCrashRecoveryEntries(): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 测试清理或受限存储环境下安全忽略
  }
}
