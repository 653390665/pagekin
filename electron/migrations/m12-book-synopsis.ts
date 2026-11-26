import type Database from 'better-sqlite3'
import type { MigrationImplementation, SchemaReader } from './registry'

/**
 * 作品简介：给读者看的营销文案，与 `synopsis`（情节总大纲）是两回事。
 *
 * 放在 project_core 而不是 NovelConfig：它是发布环节的产物，不参与写作提示词，
 * 和 project_name 一样属于「作品」本身。旧作品得到空串。
 */
export const M12_BOOK_SYNOPSIS_SQL = `ALTER TABLE project_core ADD COLUMN book_synopsis TEXT NOT NULL DEFAULT '';`
export const M12_PROJECT_CORE_COLUMNS = ['book_synopsis'] as const

export function applyM12BookSynopsis(db: Database.Database): void {
  if (!db.inTransaction) throw new Error('M12_MIGRATION_TRANSACTION_REQUIRED')
  db.exec(M12_BOOK_SYNOPSIS_SQL)
}

export function createM12Migration(deps: {
  database(reader: SchemaReader): Database.Database
  verifyKnownSchema(reader: SchemaReader): boolean
}): MigrationImplementation {
  return { id: 'M12', from: 12, to: 13, owner: 'book-synopsis',
    migrate: reader => applyM12BookSynopsis(deps.database(reader)), verify: reader => deps.verifyKnownSchema(reader) }
}
