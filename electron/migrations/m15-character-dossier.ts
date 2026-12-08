import type Database from 'better-sqlite3'
import type { MigrationImplementation, SchemaReader } from './registry'

/**
 * 角色深度档案与重要度层级（M15）。
 * 收口 Setup 的 protagonist_profile / supporting_characters 与角色卡，
 * 让长篇 11 栏详细设定（dossier_markdown）与重要度层级（importance）直接落在 characters 表。
 */
export const M15_CHARACTER_COLUMNS = ['dossier_markdown', 'importance'] as const

export const M15_CHARACTER_DOSSIER_SQL = `
  ALTER TABLE characters ADD COLUMN dossier_markdown TEXT NOT NULL DEFAULT '';
  ALTER TABLE characters ADD COLUMN importance TEXT NOT NULL DEFAULT 'supporting';
  UPDATE characters SET importance = CASE
    WHEN role = 'protagonist' THEN 'protagonist'
    WHEN role = 'antagonist' THEN 'major'
    WHEN role = 'minor' THEN 'minor'
    ELSE 'supporting'
  END WHERE importance = 'supporting';
`

export function applyM15CharacterDossier(db: Database.Database): void {
  if (!db.inTransaction) throw new Error('M15_MIGRATION_TRANSACTION_REQUIRED')
  db.exec(M15_CHARACTER_DOSSIER_SQL)
}

export function createM15Migration(deps: {
  database(reader: SchemaReader): Database.Database
  verifyKnownSchema(reader: SchemaReader): boolean
}): MigrationImplementation {
  return {
    id: 'M15',
    from: 15,
    to: 16,
    owner: 'character-dossier',
    migrate: reader => applyM15CharacterDossier(deps.database(reader)),
    verify: reader => deps.verifyKnownSchema(reader),
  }
}
