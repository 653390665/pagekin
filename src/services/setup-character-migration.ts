import type { ProjectSessionContext } from '../shared/ipc-channels'
import type { CharacterRosterEntry, CharacterRosterSnapshot } from '../shared/character-roster'
import { ipc } from './ipc-client'
import { randomUUID } from '../utils/id'

export interface SetupCharacterLegacyInput {
  protagonistProfile: string
  supportingCharacters: string
}

export interface SetupCharacterMigrationResult {
  migratedCount: number
  snapshot: CharacterRosterSnapshot
}

function summarizeTitle(raw: string, fallbackName: string): string {
  const firstLine = raw.split(/\r?\n/u).map(line => line.trim()).find(Boolean) ?? ''
  const cleaned = firstLine.replace(/^#+\s*/u, '').replace(/^姓名\s*[:：]\s*/u, '').trim()
  const match = /^([^\s，。,.:：;；()（）]{1,16})/u.exec(cleaned)
  if (!match?.[1] || match[1].length < 2) return fallbackName
  if (/^(主角|核心|人物|配角|反派|系统|设定|姓名|角色)/.test(match[1])) return fallbackName
  return match[1]
}

export function buildSetupCharacterMigrationEntries(
  existing: readonly CharacterRosterEntry[],
  legacy: SetupCharacterLegacyInput,
): { entries: CharacterRosterEntry[]; migratedCount: number } {
  const next = existing.map(entry => ({ ...entry, relationships: [...entry.relationships] }))
  let migratedCount = 0

  const protagonistText = legacy.protagonistProfile.trim()
  if (protagonistText) {
    const existingProtagonist = next.find(entry => entry.role === 'protagonist')
    if (existingProtagonist) {
      const prevDossier = existingProtagonist.dossierMarkdown?.trim() ?? ''
      if (!prevDossier.includes(protagonistText)) {
        existingProtagonist.dossierMarkdown = prevDossier
          ? `${prevDossier}\n\n---\n\n${protagonistText}`
          : protagonistText
        existingProtagonist.importance = 'protagonist'
        migratedCount += 1
      }
    } else {
      next.unshift({
        characterId: `draft:${randomUUID()}`,
        name: summarizeTitle(protagonistText, '主角（设定迁入）'),
        role: 'protagonist',
        importance: 'protagonist',
        gender: '',
        age: '',
        appearance: '',
        personality: '',
        background: '',
        abilities: '',
        motivation: '',
        relationships: [],
        arc: '',
        notes: '从设定页旧版「主角人设」迁入',
        dossierMarkdown: protagonistText,
      })
      migratedCount += 1
    }
  }

  const supportingText = legacy.supportingCharacters.trim()
  if (supportingText) {
    const existingSupporting = next.find(entry =>
      entry.name === '配角设定集（设定迁入）'
      || (entry.dossierMarkdown?.includes(supportingText) ?? false),
    )
    if (!existingSupporting) {
      next.push({
        characterId: `draft:${randomUUID()}`,
        name: '配角设定集（设定迁入）',
        role: 'supporting',
        importance: 'supporting',
        gender: '',
        age: '',
        appearance: '',
        personality: '',
        background: '',
        abilities: '',
        motivation: '',
        relationships: [],
        arc: '',
        notes: '从设定页旧版「配角与人设补充」迁入，可按角色拆分为独立卡片',
        dossierMarkdown: supportingText,
      })
      migratedCount += 1
    }
  }

  return { entries: next, migratedCount }
}

/** 将 Setup 遗留的主角/配角长文本一键迁移至 SQLite characters 表（dossier_markdown + importance）。 */
export async function migrateSetupCharactersToCast(
  projectPath: string,
  projectSession: ProjectSessionContext,
  legacy: SetupCharacterLegacyInput,
): Promise<SetupCharacterMigrationResult> {
  const current = await ipc.invokeWithProjectSession(projectSession, 'db:character-roster-read', projectPath)
  const { entries, migratedCount } = buildSetupCharacterMigrationEntries(current.entries, legacy)
  if (migratedCount === 0) {
    return { migratedCount: 0, snapshot: current }
  }
  const result = await ipc.invokeWithProjectSession(
    projectSession,
    'db:character-roster-commit',
    {
      schemaVersion: current.schemaVersion,
      intent: 'manual_edit',
      expectedRevision: current.revision,
      expectedIdentityRevision: current.identityRevision ?? 0,
      operationId: `setup-char-migrate-${randomUUID()}`,
      entries,
    },
    projectPath,
  )
  const committedSnapshot = result.receipt?.snapshot
  if (!result.success || !committedSnapshot) {
    throw new Error(result.error || 'SETUP_CHARACTER_MIGRATION_FAILED')
  }
  return { migratedCount, snapshot: committedSnapshot }
}
