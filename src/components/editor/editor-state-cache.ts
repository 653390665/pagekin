import type { EditorState } from '@codemirror/state'

export interface CachedEditorSessionState {
  state: EditorState
  scrollDomTop: number
  scrollContainerTop: number | null
  contentSyncKey?: number
}

const cachedEditorStates = new Map<string, CachedEditorSessionState>()

export function getCachedEditorSessionState(key: string): CachedEditorSessionState | undefined {
  return cachedEditorStates.get(key)
}

export function setCachedEditorSessionState(key: string, entry: CachedEditorSessionState): void {
  cachedEditorStates.set(key, entry)
}

export function deleteCachedEditorSessionState(key: string): void {
  cachedEditorStates.delete(key)
}

export function clearCachedEditorSessionStates(keys?: Iterable<string>): void {
  if (!keys) {
    cachedEditorStates.clear()
    return
  }
  for (const key of keys) cachedEditorStates.delete(key)
}
