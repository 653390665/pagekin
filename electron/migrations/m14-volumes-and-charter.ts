import type Database from 'better-sqlite3'
import type { MigrationImplementation, SchemaReader } from './registry'

/**
 * 分卷规划（volumes 表）与章节归属（blueprints.volume_id / sort_order）。
 * M14 把情节大纲（synopsis）从"盲目循环全书逐章"收敛为"宏观分卷 / 幕次弧线"，
 * 并将细化逐章蓝图严格收口到章节蓝图（Directory）阶段。
 */
export const M14_BLUEPRINT_COLUMNS = ['volume_id', 'sort_order'] as const

export const M14_VOLUMES_SQL = `
  CREATE TABLE IF NOT EXISTS volumes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    goal TEXT NOT NULL DEFAULT '',
    start_chapter INTEGER NOT NULL DEFAULT 1,
    end_chapter INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_volumes_sort_order ON volumes(sort_order, start_chapter);
  ALTER TABLE blueprints ADD COLUMN volume_id TEXT DEFAULT NULL;
  ALTER TABLE blueprints ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
  UPDATE blueprints SET sort_order = chapter_number WHERE sort_order = 0;
  CREATE INDEX IF NOT EXISTS idx_blueprints_volume ON blueprints(volume_id, sort_order);
`

export function applyM14Volumes(db: Database.Database): void {
  if (!db.inTransaction) throw new Error('M14_MIGRATION_TRANSACTION_REQUIRED')
  db.exec(M14_VOLUMES_SQL)
}

export function createM14Migration(deps: {
  database(reader: SchemaReader): Database.Database
  verifyKnownSchema(reader: SchemaReader): boolean
}): MigrationImplementation {
  return {
    id: 'M14',
    from: 14,
    to: 15,
    owner: 'volumes-and-charter',
    migrate: reader => applyM14Volumes(deps.database(reader)),
    verify: reader => deps.verifyKnownSchema(reader),
  }
}
