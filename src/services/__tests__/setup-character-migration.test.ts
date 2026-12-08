import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHARACTER_ROSTER_SCHEMA_VERSION, type CharacterRosterSnapshot } from '../../shared/character-roster'
import { buildSetupCharacterMigrationEntries, migrateSetupCharactersToCast } from '../setup-character-migration'

const session = { projectId: 'proj-1', leaseId: 'lease-1', projectPath: 'C:\\novels\\migration-test' }

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('setup-character-migration', () => {
  it('merges legacy protagonistProfile into existing protagonist dossierMarkdown and adds supporting dossier entry', () => {
    const existingSnapshot: CharacterRosterSnapshot = {
      schemaVersion: CHARACTER_ROSTER_SCHEMA_VERSION,
      revision: 3,
      identityRevision: 4,
      migrationState: 'ready',
      status: 'ready',
      renderedMarkdown: '',
      projectionHash: '',
      factHash: '',
      nameOnlyFactHash: '',
      entries: [
        {
          characterId: 'char-1',
          name: '林澈',
          role: 'protagonist',
          gender: '男',
          age: '19',
          appearance: '黑衣',
          personality: '沉稳',
          background: '学徒',
          abilities: '观潮',
          motivation: '寻兄',
          relationships: [],
          arc: '成长',
          notes: '',
        },
      ],
    }

    const { entries, migratedCount } = buildSetupCharacterMigrationEntries(existingSnapshot.entries, {
      protagonistProfile: '### 主角详档\n\n害怕水鬼但擅长听潮辩位。',
      supportingCharacters: '### 配角：苏绾\n\n药堂掌柜，暗中调查沉船案。',
    })

    expect(migratedCount).toBe(2)
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      characterId: 'char-1',
      dossierMarkdown: '### 主角详档\n\n害怕水鬼但擅长听潮辩位。',
      importance: 'protagonist',
    })
    expect(entries[1]).toMatchObject({
      name: '配角设定集（设定迁入）',
      role: 'supporting',
      importance: 'supporting',
      dossierMarkdown: '### 配角：苏绾\n\n药堂掌柜，暗中调查沉船案。',
    })
  })

  it('commits migrated entries via db:character-roster-commit with manual_edit', async () => {
    const emptySnapshot: CharacterRosterSnapshot = {
      schemaVersion: CHARACTER_ROSTER_SCHEMA_VERSION,
      revision: 0,
      identityRevision: 0,
      migrationState: 'empty',
      status: 'empty',
      renderedMarkdown: '',
      projectionHash: '',
      factHash: '',
      nameOnlyFactHash: '',
      entries: [],
    }
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'db:character-roster-read') return emptySnapshot
      if (channel === 'db:character-roster-commit') {
        return { success: true, receipt: { snapshot: { ...emptySnapshot, revision: 1 } } }
      }
      throw new Error(`Unexpected channel: ${channel}`)
    })
    vi.stubGlobal('window', { aiNovelAPI: { invoke } })

    const result = await migrateSetupCharactersToCast(session.projectPath, session, {
      protagonistProfile: '沈默：前巡捕，右手有旧伤。',
      supportingCharacters: '',
    })

    expect(result.migratedCount).toBe(1)
    expect(invoke).toHaveBeenCalledWith(
      'db:character-roster-commit',
      expect.objectContaining({
        intent: 'manual_edit',
        entries: [
          expect.objectContaining({
            role: 'protagonist',
            dossierMarkdown: '沈默：前巡捕，右手有旧伤。',
          }),
        ],
      }),
      session.projectPath,
      session,
    )
  })
})
