import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'

import { getDesktopMigrationRegistry } from '../../electron/migrations/desktop-registry'
import { SqliteSchemaAdapter } from '../../electron/migrations/sqlite-schema-adapter'

/**
 * 守：已有项目必须还能打开。
 *
 * ## 这是一次真实事故的回归测试
 *
 * 我给 `baseline-schema.ts` 的 `project_core` 建表语句加了注释，
 * 而 schema 指纹是对**整段 DDL 文本**做 sha256（包括注释）：
 *
 *   sqliteSchemaFingerprint = sha256(JSON.stringify(sqlite_master 全部行))
 *
 * 于是代码算出的「已知指纹」全变了，而旧库的 DDL 没变——
 * 两边对不上，应用直接拒绝打开项目：「无法识别项目格式」。
 *
 * 教训：**baseline DDL 是一个不能随便动的契约**。
 * 想写说明，写在 TypeScript 注释里，不要写进 SQL。
 */

const REAL_PROJECT = 'E:\\小说\\小七有话说\\.ai-novel\\project.db'

describe('schema 指纹', () => {
  it('给 baseline DDL 加 SQL 注释会改变指纹（说明为什么不能那么做）', () => {
    /*
     * 用最小复刻证明这个机制：同样的列，注释不同，指纹就不同。
     * 这解释了为什么「加一行说明」能让所有旧项目打不开。
     */
    const make = (comment: string) => {
      const db = new Database(':memory:')
      db.exec(`CREATE TABLE t (\n  ${comment}\n  id TEXT DEFAULT ''\n)`)
      const fp = new SqliteSchemaAdapter(db).readSchemaFingerprint()
      db.close()
      return fp
    }
    const without = make('')
    const withComment = make('-- 已废弃，不要再用')
    expect(withComment, '加注释居然没改变指纹？那这个机制就不是我想的那样').not.toBe(without)
  })

  it.runIf(existsSync(REAL_PROJECT))('真实项目仍能通过注册表的 schema 校验', () => {
    /*
     * 用真实库跑一遍注册表：如果 baseline DDL 被改过，
     * 它算出的指纹不在 `recognizedSchemas` 里，应用就会拒绝打开
     * （与用户看到的「打开作品失败」同源）。
     */
    const db = new Database(REAL_PROJECT)
    try {
      const adapter = new SqliteSchemaAdapter(db)
      const registry = getDesktopMigrationRegistry()
      const actual = adapter.readSchemaFingerprint()
      const recognized = new Set(registry.recognizedSchemas.map(schema => schema.fingerprint))
      expect(
        recognized.has(actual),
        `真实项目的指纹不在已识别的 ${recognized.size} 个里——这正是「无法识别项目格式」的原因`,
      ).toBe(true)
    } finally {
      db.close()
    }
  })
})
