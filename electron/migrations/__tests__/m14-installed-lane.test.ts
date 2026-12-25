import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

import { initializeLegacyBaselineSchema } from '../baseline-schema'
import { CURRENT_DESKTOP_SCHEMA_VERSION, getDesktopMigrationRegistry } from '../desktop-registry'
import { M14_BLUEPRINT_COLUMNS } from '../m14-volumes-and-charter'
import { migrateSchema, verifySchema } from '../runner'
import { SqliteSchemaAdapter, sqliteSchemaFingerprint } from '../sqlite-schema-adapter'
import { VolumeRepository } from '../../repositories/volume-repository'
import { BlueprintRepository } from '../../repositories/blueprint-repository'

const Database = createRequire(import.meta.url)('better-sqlite3') as typeof import('better-sqlite3')

function v14Project() {
  const db = new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.transaction(() => initializeLegacyBaselineSchema(db))()
  migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 14)
  db.prepare("INSERT INTO project_core(id,project_name,synopsis,book_synopsis,ai_sources,supporting_characters) VALUES('main','旧书','情节总大纲','简介','{}','配角说明')").run()
  db.prepare(`
    INSERT INTO blueprints(chapter_number, title, role, purpose, key_events, characters, suspense_hook, user_guidance, notes, notes_updated_at)
    VALUES(1, '第一章', '开局', '立靶', '进城', '["林澈"]', '悬念', '', '', '')
  `).run()
  return db
}

describe('installed M14 lane', () => {
  it('adds volumes table and backfills blueprints.sort_order from chapter_number without altering author data', () => {
    const db = v14Project()
    try {
      const result = migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)

      expect(CURRENT_DESKTOP_SCHEMA_VERSION).toBe(17)
      expect(result.completedSteps).toEqual(['M14', 'M15', 'M16'])
      expect(verifySchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 17).version).toBe(17)

      const row = db.prepare('SELECT chapter_number, volume_id, sort_order FROM blueprints WHERE chapter_number = 1').get()
      expect(row).toEqual({ chapter_number: 1, volume_id: null, sort_order: 1 })

      const savedVolumes = VolumeRepository.replaceAll([
        { id: 'vol-1', title: '第一卷 初入江湖', summary: '主角拜师试炼', goal: '立足宗门', startChapter: 1, endChapter: 10 },
      ], db)
      expect(savedVolumes).toHaveLength(1)
      expect(BlueprintRepository.getAll(db)[0]?.volumeId).toBe('vol-1')

      // 已升到 15 的库再跑一次幂等无副作用
      expect(migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION).completedSteps).toEqual([])
    } finally {
      db.close()
    }
  })

  it('gives a new project the same v15 schema as an upgraded v14 project', () => {
    const upgraded = v14Project()
    const created = new Database(':memory:')
    try {
      migrateSchema(new SqliteSchemaAdapter(upgraded), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      created.pragma('foreign_keys=ON')
      created.transaction(() => initializeLegacyBaselineSchema(created))()
      migrateSchema(new SqliteSchemaAdapter(created), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      expect(sqliteSchemaFingerprint(created)).toBe(sqliteSchemaFingerprint(upgraded))
      for (const column of M14_BLUEPRINT_COLUMNS) {
        expect(created.prepare('PRAGMA table_info(blueprints)').all()).toEqual(
          expect.arrayContaining([expect.objectContaining({ name: column })]),
        )
      }
    } finally {
      upgraded.close()
      created.close()
    }
  })
})
