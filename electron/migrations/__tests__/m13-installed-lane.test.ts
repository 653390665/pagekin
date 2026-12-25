import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

import { initializeLegacyBaselineSchema } from '../baseline-schema'
import { CURRENT_DESKTOP_SCHEMA_VERSION, getDesktopMigrationRegistry } from '../desktop-registry'
import { M13_PROJECT_CORE_COLUMNS } from '../m13-supporting-characters'
import { migrateSchema, verifySchema } from '../runner'
import { SqliteSchemaAdapter, sqliteSchemaFingerprint } from '../sqlite-schema-adapter'

const Database = createRequire(import.meta.url)('better-sqlite3') as typeof import('better-sqlite3')

function v13Project() {
  const db = new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.transaction(() => initializeLegacyBaselineSchema(db))()
  migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 13)
  db.prepare("INSERT INTO project_core(id,project_name,synopsis,book_synopsis,ai_sources) VALUES('main','旧书','情节总大纲','简介','{}')").run()
  db.prepare('INSERT INTO contents(body) VALUES(?)').run('作者正文')
  return db
}

describe('installed M13 lane', () => {
  it('adds the supporting cast column empty without touching neighbouring author columns', () => {
    const db = v13Project()
    try {
      const before = {
        core: db.prepare('SELECT * FROM project_core').get() as Record<string, unknown>,
        contents: db.prepare('SELECT * FROM contents ORDER BY id').all(),
      }
      const result = migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)

      expect(CURRENT_DESKTOP_SCHEMA_VERSION).toBe(17)
      expect(result.completedSteps).toEqual(['M13', 'M14', 'M15', 'M16'])
      // 配角卡与主角档案各占一列：迁移只补一个空串，不搬 synopsis、不碰简介。
      expect(db.prepare('SELECT supporting_characters,synopsis,book_synopsis,protagonist_profile FROM project_core').get())
        .toEqual({ supporting_characters: '', synopsis: '情节总大纲', book_synopsis: '简介', protagonist_profile: '' })
      expect(db.prepare('SELECT * FROM contents ORDER BY id').all()).toEqual(before.contents)
      expect(db.prepare('SELECT project_name FROM project_core').pluck().get()).toBe(before.core.project_name)
      expect(verifySchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 17).version).toBe(17)
      // 已升到 15 的书再跑一次不会再执行 M13/M14。
      expect(migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION).completedSteps).toEqual([])
    } finally { db.close() }
  })

  it('gives a new project the same v14 schema as an upgraded v13 project', () => {
    const upgraded = v13Project(), created = new Database(':memory:')
    try {
      migrateSchema(new SqliteSchemaAdapter(upgraded), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      created.pragma('foreign_keys=ON')
      created.transaction(() => initializeLegacyBaselineSchema(created))()
      migrateSchema(new SqliteSchemaAdapter(created), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      expect(sqliteSchemaFingerprint(created)).toBe(sqliteSchemaFingerprint(upgraded))
      for (const column of M13_PROJECT_CORE_COLUMNS) {
        expect(created.prepare('PRAGMA table_info(project_core)').all()).toEqual(
          expect.arrayContaining([expect.objectContaining({ name: column, type: 'TEXT', notnull: 1, dflt_value: "''" })]),
        )
      }
    } finally { upgraded.close(); created.close() }
  })
})
