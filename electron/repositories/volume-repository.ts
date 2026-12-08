/**
 * VolumeRepository — 分卷规划持久化 (volumes 表)
 */
import type BetterSqlite3 from 'better-sqlite3'
import { getProjectDb } from '../database'
import { normalizeVolumeList, type VolumeData, type VolumeInput } from '../../src/shared/volume-plan'

export interface VolumeRow {
  id: string
  title: string
  summary: string
  goal: string
  start_chapter: number
  end_chapter: number
  sort_order: number
  created_at: string
  updated_at: string
}

function requireProjectDb(): BetterSqlite3.Database {
  const db = getProjectDb()
  if (!db) throw new Error('PROJECT_NOT_OPEN')
  return db
}

function hasVolumesTable(db: BetterSqlite3.Database): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'volumes'").get())
}

function hasBlueprintVolumeColumn(db: BetterSqlite3.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(blueprints)').all() as Array<{ name: string }>
  return columns.some(column => column.name === 'volume_id')
}

function rowToData(row: VolumeRow): VolumeData {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    goal: row.goal,
    startChapter: row.start_chapter,
    endChapter: row.end_chapter,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export class VolumeRepository {
  static list(db = requireProjectDb()): VolumeData[] {
    if (!hasVolumesTable(db)) return []
    const rows = db.prepare(`
      SELECT * FROM volumes
      ORDER BY sort_order ASC, start_chapter ASC, id ASC
    `).all() as VolumeRow[]
    return rows.map(rowToData)
  }

  static get(id: string, db = requireProjectDb()): VolumeData | null {
    if (!id.trim() || !hasVolumesTable(db)) return null
    const row = db.prepare('SELECT * FROM volumes WHERE id = ?').get(id.trim()) as VolumeRow | undefined
    return row ? rowToData(row) : null
  }

  static upsert(input: VolumeInput, db = requireProjectDb()): VolumeData {
    if (!hasVolumesTable(db)) throw new Error('VOLUMES_SCHEMA_UNAVAILABLE')
    const [volume] = normalizeVolumeList([input])
    if (!volume) throw new Error('VOLUME_INVALID')
    db.prepare(`
      INSERT INTO volumes (
        id, title, summary, goal, start_chapter, end_chapter, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        summary = excluded.summary,
        goal = excluded.goal,
        start_chapter = excluded.start_chapter,
        end_chapter = excluded.end_chapter,
        sort_order = excluded.sort_order,
        updated_at = datetime('now')
    `).run(
      volume.id,
      volume.title,
      volume.summary,
      volume.goal,
      volume.startChapter,
      volume.endChapter,
      volume.sortOrder,
    )
    return VolumeRepository.get(volume.id, db)!
  }

  /** 全量替换分卷，并按章节范围自动回填 blueprints.volume_id（无匹配置 NULL）。 */
  static replaceAll(inputs: readonly VolumeInput[], db = requireProjectDb()): VolumeData[] {
    if (!hasVolumesTable(db)) throw new Error('VOLUMES_SCHEMA_UNAVAILABLE')
    const normalized = normalizeVolumeList(inputs)
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM volumes').run()
      const insert = db.prepare(`
        INSERT INTO volumes (
          id, title, summary, goal, start_chapter, end_chapter, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      for (const volume of normalized) {
        insert.run(
          volume.id,
          volume.title,
          volume.summary,
          volume.goal,
          volume.startChapter,
          volume.endChapter,
          volume.sortOrder,
        )
      }
      if (hasBlueprintVolumeColumn(db)) {
        db.prepare('UPDATE blueprints SET volume_id = NULL WHERE volume_id IS NOT NULL').run()
        const assignRange = db.prepare(`
          UPDATE blueprints
          SET volume_id = ?, updated_at = datetime('now')
          WHERE chapter_number BETWEEN ? AND ?
        `)
        for (const volume of normalized) {
          assignRange.run(volume.id, volume.startChapter, volume.endChapter)
        }
      }
      return VolumeRepository.list(db)
    })
    return tx()
  }

  static delete(id: string, db = requireProjectDb()): void {
    const trimmed = id.trim()
    if (!trimmed || !hasVolumesTable(db)) return
    const tx = db.transaction(() => {
      if (hasBlueprintVolumeColumn(db)) {
        db.prepare('UPDATE blueprints SET volume_id = NULL, updated_at = datetime(\'now\') WHERE volume_id = ?').run(trimmed)
      }
      db.prepare('DELETE FROM volumes WHERE id = ?').run(trimmed)
    })
    tx()
  }

  static clearAllWithinTransaction(db: BetterSqlite3.Database): void {
    if (!hasVolumesTable(db)) return
    if (hasBlueprintVolumeColumn(db)) {
      db.prepare('UPDATE blueprints SET volume_id = NULL WHERE volume_id IS NOT NULL').run()
    }
    db.prepare('DELETE FROM volumes').run()
  }
}
