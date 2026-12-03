import type Database from 'better-sqlite3'
import type { MigrationImplementation, SchemaReader } from './registry'

/**
 * 配角与人设补充：角色卡 Skill 要求配角/系统卡写 11 栏详细档案，
 * 而 characters 只有 7 个固定短字段（每字段约 120 字）装不下这些卡；
 * 主角卡能放进 protagonist_profile，配角卡此前无处安放。
 *
 * 它是作者手填的自由文本，写稿时作为「作者事实」注入，所以与 protagonist_profile
 * 同级放在 project_core。旧作品得到空串，不猜测、不从 characters_arch 回填。
 */
export const M13_SUPPORTING_CHARACTERS_SQL =
  `ALTER TABLE project_core ADD COLUMN supporting_characters TEXT NOT NULL DEFAULT '';`
export const M13_PROJECT_CORE_COLUMNS = ['supporting_characters'] as const

export function applyM13SupportingCharacters(db: Database.Database): void {
  if (!db.inTransaction) throw new Error('M13_MIGRATION_TRANSACTION_REQUIRED')
  db.exec(M13_SUPPORTING_CHARACTERS_SQL)
}

export function createM13Migration(deps: {
  database(reader: SchemaReader): Database.Database
  verifyKnownSchema(reader: SchemaReader): boolean
}): MigrationImplementation {
  return { id: 'M13', from: 13, to: 14, owner: 'supporting-characters',
    migrate: reader => applyM13SupportingCharacters(deps.database(reader)), verify: reader => deps.verifyKnownSchema(reader) }
}
