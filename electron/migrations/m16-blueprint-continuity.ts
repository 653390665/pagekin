import type Database from 'better-sqlite3'
import type { MigrationImplementation, SchemaReader } from './registry'

/**
 * 章节蓝图前后衔接与视角（M16）。
 * 为 blueprints 表新增 4 个可选文本列：
 * - chapter_start（本章起点）
 * - chapter_end（本章终点）
 * - keep_out（本章不要写）
 * - pov（视角人物）
 * 旧作品升级时默认空字符串，不影响既有章节蓝图与正文。
 */
export const M16_BLUEPRINT_COLUMNS = [
  'chapter_start',
  'chapter_end',
  'keep_out',
  'pov',
] as const

export const M16_BLUEPRINT_CONTINUITY_SQL = `
  ALTER TABLE blueprints ADD COLUMN chapter_start TEXT NOT NULL DEFAULT '';
  ALTER TABLE blueprints ADD COLUMN chapter_end TEXT NOT NULL DEFAULT '';
  ALTER TABLE blueprints ADD COLUMN keep_out TEXT NOT NULL DEFAULT '';
  ALTER TABLE blueprints ADD COLUMN pov TEXT NOT NULL DEFAULT '';
`

export function applyM16BlueprintContinuity(db: Database.Database): void {
  if (!db.inTransaction) throw new Error('M16_MIGRATION_TRANSACTION_REQUIRED')
  db.exec(M16_BLUEPRINT_CONTINUITY_SQL)
}

export function createM16Migration(deps: {
  database(reader: SchemaReader): Database.Database
  verifyKnownSchema(reader: SchemaReader): boolean
}): MigrationImplementation {
  return {
    id: 'M16',
    from: 16,
    to: 17,
    owner: 'blueprint-continuity',
    migrate: reader => applyM16BlueprintContinuity(deps.database(reader)),
    verify: reader => deps.verifyKnownSchema(reader),
  }
}
