import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

import { initializeLegacyBaselineSchema } from '../baseline-schema'
import { CURRENT_DESKTOP_SCHEMA_VERSION, getDesktopMigrationRegistry } from '../desktop-registry'
import { M16_BLUEPRINT_COLUMNS } from '../m16-blueprint-continuity'
import { migrateSchema, verifySchema } from '../runner'
import { SqliteSchemaAdapter, sqliteSchemaFingerprint } from '../sqlite-schema-adapter'
import { BlueprintRepository } from '../../repositories/blueprint-repository'

const Database = createRequire(import.meta.url)('better-sqlite3') as typeof import('better-sqlite3')

function v16Project() {
  const db = new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.transaction(() => initializeLegacyBaselineSchema(db))()
  migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 16)
  db.prepare(`
    INSERT INTO blueprints(chapter_number, title, role, purpose, key_events, characters, suspense_hook, user_guidance, notes, notes_updated_at)
    VALUES(1, '黑匣拍卖', '起', '阻止拍卖', '拍卖师喊到第二次', '["玛拉"]', '盒子比记忆轻一半', '', '', '')
  `).run()
  return db
}

describe('installed M16 lane', () => {
  it('adds blueprint continuity and POV columns, preserves existing blueprints, and protects author-filled fields on commitRange', () => {
    const db = v16Project()
    try {
      const result = migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)

      expect(CURRENT_DESKTOP_SCHEMA_VERSION).toBe(17)
      expect(result.completedSteps).toEqual(['M16'])
      expect(verifySchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 17).version).toBe(17)

      const initial = BlueprintRepository.getAll(db)
      expect(initial).toHaveLength(1)
      expect(initial[0]).toMatchObject({ chapterNumber: 1, title: '黑匣拍卖' })
      expect(initial[0]?.chapterStart).toBeUndefined()
      expect(initial[0]?.keepOut).toBeUndefined()

      BlueprintRepository.upsert({
        ...initial[0]!,
        chapterStart: '拍卖师第二次喊价',
        chapterEnd: '玛拉接过封死的盒子',
        keepOut: '不要写盒子里有什么',
        pov: '玛拉',
      }, db)

      const saved = BlueprintRepository.getAll(db)[0]!
      expect(saved.chapterStart).toBe('拍卖师第二次喊价')
      expect(saved.chapterEnd).toBe('玛拉接过封死的盒子')
      expect(saved.keepOut).toBe('不要写盒子里有什么')
      expect(saved.pov).toBe('玛拉')

      // AI 重新生成蓝图时，作者已经填好的衔接/不要写/视角字段保留不变。
      const receipt = BlueprintRepository.commitRange({
        mode: 'replace-range',
        operationId: 'op-m16-regen',
        startChapter: 1,
        endChapter: 1,
        blueprints: [{
          chapterNumber: 1,
          title: '黑匣拍卖（新）',
          role: '转折',
          purpose: '新目标',
          keyEvents: '新冲突',
          characters: ['玛拉'],
          suspenseHook: '新钩子',
          userGuidance: '',
          notes: '',
          notesUpdatedAt: '',
          chapterStart: 'AI 乱编的新起点',
          chapterEnd: '',
          keepOut: '',
          pov: '',
        }],
      }, undefined, db)

      expect(receipt.snapshot[0]).toMatchObject({
        title: '黑匣拍卖（新）',
        chapterStart: '拍卖师第二次喊价',
        chapterEnd: '玛拉接过封死的盒子',
        keepOut: '不要写盒子里有什么',
        pov: '玛拉',
      })

      expect(migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION).completedSteps).toEqual([])
    } finally {
      db.close()
    }
  })

  it('gives a new project the same v17 schema as an upgraded v16 project', () => {
    const upgraded = v16Project()
    const created = new Database(':memory:')
    try {
      migrateSchema(new SqliteSchemaAdapter(upgraded), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      created.pragma('foreign_keys=ON')
      created.transaction(() => initializeLegacyBaselineSchema(created))()
      migrateSchema(new SqliteSchemaAdapter(created), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      expect(sqliteSchemaFingerprint(created)).toBe(sqliteSchemaFingerprint(upgraded))
      for (const column of M16_BLUEPRINT_COLUMNS) {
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
