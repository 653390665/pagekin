import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { normalizeAutoSaveIntervalSeconds } from '../auto-save-config'
import {
  clearCrashRecoveryEntry,
  readCrashRecoveryEntry,
  writeCrashRecoveryEntry,
} from '../crash-recovery-cache'
import { CONFIG_DRAFT_TAB } from '../project-editor-draft-ledger'
import { useEditorStore } from '../editor-store'
import { useProjectStore } from '../project-store'
import { setActiveProjectSessionContext } from '../../shared/project-session-context'
import { ipc } from '../../services/ipc-client'

vi.mock('../../services/ipc-client', () => ({
  ipc: {
    invoke: vi.fn(async () => ({ success: true })),
    invokeWithProjectSession: vi.fn(async () => ({ success: true })),
    isElectron: false,
  },
}))

const SESSION = { projectId: 'book-g2', leaseId: 'lease-g2', projectPath: 'C:/novels/book-g2' }

function createProject(name = '原始书名') {
  return {
    id: SESSION.projectId,
    sessionLease: SESSION.leaseId,
    path: SESSION.projectPath,
    name,
    novelConfig: {
      genre: '奇幻',
      subGenre: '',
      targetAudience: '',
      totalChapters: 20,
      wordsPerChapter: 3000,
      plotStructure: 'three_act' as const,
      narrativePOV: 'third_limited' as const,
      coreOutline: '',
      worldSetting: '',
      goldenFinger: '',
      protagonistProfile: '',
      supportingCharacters: '',
      globalGuidance: '',
    },
    characterStates: '',
    createdAt: '',
    updatedAt: '',
  }
}

describe('Phase 0 store safety fixes (G2 & F1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useEditorStore.setState({
      tabs: [{ id: CONFIG_DRAFT_TAB.id, name: '小说配置', type: 'config', projectKey: SESSION.projectPath, pinned: true, dirty: false }],
      activeTabId: CONFIG_DRAFT_TAB.id,
      draftLedgers: {},
    })
    useProjectStore.setState({ currentProject: createProject() })
    setActiveProjectSessionContext(SESSION)
  })

  afterEach(() => {
    setActiveProjectSessionContext(null)
  })

  it('tracks raw book title edits in dirty ledger, trims on save, blocks empty saves, and restores on discard', async () => {
    useProjectStore.getState().updateProjectName('  My New Book  ', SESSION)
    expect(useProjectStore.getState().currentProject?.name).toBe('  My New Book  ')
    expect(useEditorStore.getState().tabs[0]?.dirty).toBe(true)

    useProjectStore.getState().updateProjectName('', SESSION)
    expect(useProjectStore.getState().currentProject?.name).toBe('')
    expect(useEditorStore.getState().tabs[0]?.dirty).toBe(true)
    await expect(useProjectStore.getState().saveProject(SESSION)).resolves.toBe(false)
    expect(ipc.invokeWithProjectSession).not.toHaveBeenCalled()

    useProjectStore.getState().discardNovelConfigDraft(SESSION.projectPath, SESSION)
    expect(useProjectStore.getState().currentProject?.name).toBe('原始书名')
    expect(useEditorStore.getState().tabs[0]?.dirty).toBe(false)

    useProjectStore.getState().updateProjectName('  Final Title ', SESSION)
    await expect(useProjectStore.getState().saveProject(SESSION)).resolves.toBe(true)
    expect(useProjectStore.getState().currentProject?.name).toBe('Final Title')
    expect(useEditorStore.getState().tabs[0]?.dirty).toBe(false)
    expect(ipc.invokeWithProjectSession).toHaveBeenCalledWith(
      SESSION,
      'project:save',
      SESSION.projectId,
      expect.objectContaining({ name: 'Final Title' }),
      SESSION.projectPath,
      expect.any(Array),
    )
  })

  it('normalizes autoSaveInterval and manages crash recovery storage entries safely', () => {
    expect(normalizeAutoSaveIntervalSeconds(undefined)).toBe(30)
    expect(normalizeAutoSaveIntervalSeconds(0)).toBe(0)
    expect(normalizeAutoSaveIntervalSeconds(1)).toBe(3)
    expect(normalizeAutoSaveIntervalSeconds(60)).toBe(60)

    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, val: string) => { storage.set(key, val) },
      removeItem: (key: string) => { storage.delete(key) },
    })

    writeCrashRecoveryEntry({
      projectKey: 'p1',
      entryKey: 'ai-novel://draft/1',
      baseSavedContent: 'saved',
      content: 'saved edited',
    })
    expect(readCrashRecoveryEntry('p1', 'ai-novel://draft/1')?.content).toBe('saved edited')

    clearCrashRecoveryEntry('p1', 'ai-novel://draft/1')
    expect(readCrashRecoveryEntry('p1', 'ai-novel://draft/1')).toBeNull()
    vi.unstubAllGlobals()
  })
})
