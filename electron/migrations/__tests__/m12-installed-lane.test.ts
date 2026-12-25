import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

import { initializeLegacyBaselineSchema } from '../baseline-schema'
import { CURRENT_DESKTOP_SCHEMA_VERSION, getDesktopMigrationRegistry } from '../desktop-registry'
import { M12_PROJECT_CORE_COLUMNS } from '../m12-book-synopsis'
import { migrateSchema, verifySchema } from '../runner'
import { SqliteSchemaAdapter, sqliteSchemaFingerprint } from '../sqlite-schema-adapter'

const Database = createRequire(import.meta.url)('better-sqlite3') as typeof import('better-sqlite3')

function v12Project() {
  const db = new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.transaction(() => initializeLegacyBaselineSchema(db))()
  migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 12)
  db.prepare("INSERT INTO project_core(id,project_name,synopsis,ai_sources) VALUES('main','旧书','情节总大纲','{}')").run()
  db.prepare('INSERT INTO contents(body) VALUES(?)').run('作者正文')
  return db
}

describe('installed M12 lane', () => {
  it('adds the blurb column as empty text without touching the synopsis or author content', () => {
    const db = v12Project()
    try {
      const before = {
        core: db.prepare('SELECT * FROM project_core').get() as Record<string, unknown>,
        contents: db.prepare('SELECT * FROM contents ORDER BY id').all(),
      }
      const result = migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)

      expect(CURRENT_DESKTOP_SCHEMA_VERSION).toBe(17)
      expect(result.completedSteps).toEqual(['M12', 'M13', 'M14', 'M15', 'M16'])
      // 简介是营销文案，跟情节总大纲是两列：迁移只管加一列，不搬不改。
      expect(db.prepare('SELECT book_synopsis,synopsis FROM project_core').get())
        .toEqual({ book_synopsis: '', synopsis: '情节总大纲' })
      expect(db.prepare('SELECT * FROM contents ORDER BY id').all()).toEqual(before.contents)
      expect(db.prepare('SELECT project_name FROM project_core').pluck().get()).toBe(before.core.project_name)
      expect(verifySchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 17).version).toBe(17)
      // 已升到 15 的书再跑一次不会再执行 M12/M13/M14。
      expect(migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION).completedSteps).toEqual([])
    } finally { db.close() }
  })

  it('gives a new project the same v14 schema as an upgraded v12 project', () => {
    const upgraded = v12Project(), created = new Database(':memory:')
    try {
      migrateSchema(new SqliteSchemaAdapter(upgraded), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      created.pragma('foreign_keys=ON')
      created.transaction(() => initializeLegacyBaselineSchema(created))()
      migrateSchema(new SqliteSchemaAdapter(created), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      expect(sqliteSchemaFingerprint(created)).toBe(sqliteSchemaFingerprint(upgraded))
      for (const column of M12_PROJECT_CORE_COLUMNS) {
        expect(created.prepare('PRAGMA table_info(project_core)').all()).toEqual(
          expect.arrayContaining([expect.objectContaining({ name: column, type: 'TEXT', notnull: 1, dflt_value: "''" })]),
        )
      }
    } finally { upgraded.close(); created.close() }
  })
})
