import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

import { initializeLegacyBaselineSchema } from '../baseline-schema'
import { CURRENT_DESKTOP_SCHEMA_VERSION, getDesktopMigrationRegistry } from '../desktop-registry'
import { M15_CHARACTER_COLUMNS } from '../m15-character-dossier'
import { migrateSchema, verifySchema } from '../runner'
import { SqliteSchemaAdapter, sqliteSchemaFingerprint } from '../sqlite-schema-adapter'
import { CharacterRepository } from '../../repositories/character-repository'
import { CharacterRosterRepository } from '../../repositories/character-roster-repository'

const Database = createRequire(import.meta.url)('better-sqlite3') as typeof import('better-sqlite3')

function v15Project() {
  const db = new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.transaction(() => initializeLegacyBaselineSchema(db))()
  migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 15)
  db.prepare("INSERT INTO project_core(id,project_name,synopsis,book_synopsis,ai_sources,supporting_characters) VALUES('main','旧书','情节总大纲','简介','{}','配角说明')").run()
  db.prepare(`
    INSERT INTO characters(character_id, static_provenance, identity_revision, retired, name, role, gender, age, appearance, personality, background, abilities, motivation, relationships, arc, notes)
    VALUES('char-lin', '{}', 0, 0, '林澈', 'protagonist', '男', '19', '黑发', '沉稳', '测绘学徒', '观潮', '寻找兄长', '[]', '成长', '')
  `).run()
  return db
}

describe('installed M15 lane', () => {
  it('adds characters.dossier_markdown and characters.importance and backfills importance by role', () => {
    const db = v15Project()
    try {
      const result = migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)

      expect(CURRENT_DESKTOP_SCHEMA_VERSION).toBe(16)
      expect(result.completedSteps).toEqual(['M15'])
      expect(verifySchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), 16).version).toBe(16)

      const row = db.prepare('SELECT character_id, dossier_markdown, importance FROM characters WHERE character_id = ?').get('char-lin')
      expect(row).toEqual({ character_id: 'char-lin', dossier_markdown: '', importance: 'protagonist' })

      const cards = CharacterRepository.getAll(db)
      expect(cards).toHaveLength(1)
      expect(cards[0]?.dossierMarkdown).toBeUndefined()

      db.prepare('UPDATE characters SET dossier_markdown = ?, importance = ? WHERE character_id = ?').run(
        '# 林澈完整档案\n\n## 心理弱点\n害怕再度遗弃同伴',
        'major',
        'char-lin',
      )
      const updated = CharacterRepository.getById('char-lin')
      // Direct DB check without global singleton
      const updatedList = CharacterRepository.getAll(db)
      expect(updatedList[0]?.dossierMarkdown).toContain('# 林澈完整档案')
      expect(updatedList[0]?.importance).toBe('major')
      expect(updated).toBeNull()

      const roster = CharacterRosterRepository.read(db)
      expect(roster.entries[0]?.dossierMarkdown).toContain('# 林澈完整档案')

      expect(migrateSchema(new SqliteSchemaAdapter(db), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION).completedSteps).toEqual([])
    } finally {
      db.close()
    }
  })

  it('gives a new project the same v16 schema as an upgraded v15 project', () => {
    const upgraded = v15Project()
    const created = new Database(':memory:')
    try {
      migrateSchema(new SqliteSchemaAdapter(upgraded), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      created.pragma('foreign_keys=ON')
      created.transaction(() => initializeLegacyBaselineSchema(created))()
      migrateSchema(new SqliteSchemaAdapter(created), getDesktopMigrationRegistry(), CURRENT_DESKTOP_SCHEMA_VERSION)
      expect(sqliteSchemaFingerprint(created)).toBe(sqliteSchemaFingerprint(upgraded))
      for (const column of M15_CHARACTER_COLUMNS) {
        expect(created.prepare('PRAGMA table_info(characters)').all()).toEqual(
          expect.arrayContaining([expect.objectContaining({ name: column })]),
        )
      }
    } finally {
      upgraded.close()
      created.close()
    }
  })
})
