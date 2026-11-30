import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * 装盘脚本挑 generation 的规则。
 *
 * 应用读的是 `.migration/receipt.json` 里的 generation（`VELA_HOME` 固定成
 * `<数据根>/generations/<receipt.generation>`），脚本以前按目录名字典序取最大。
 * 迁移产生第二个目录后，两者可能不是同一个——脚本会写进应用永远不读的位置，
 * 而且不报错。这组用例用临时目录锁住三条：
 *
 *   1. 有 receipt → 按 receipt 写（哪怕它不是字典序最大的）
 *   2. 没有 receipt 且有多个目录 → 报错退出，不猜
 *   3. 没有 receipt 但只有一个目录 → 退回 single-directory
 */
const SCRIPT = path.resolve('scripts/prompt-assets/install-prompt-skills.mjs')
const A = '11111111-1111-1111-1111-111111111111'
const Z = '99999999-9999-9999-9999-999999999999'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture(generations: string[], receipt?: { generation: string; completed?: boolean }) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'install-generation-'))
  roots.push(base)
  const app = path.join(base, 'ai-novel-writer-data')
  for (const generation of generations) mkdirSync(path.join(app, 'generations', generation), { recursive: true })
  if (receipt) {
    mkdirSync(path.join(app, '.migration'), { recursive: true })
    writeFileSync(
      path.join(app, '.migration', 'receipt.json'),
      JSON.stringify({
        version: 1,
        generation: receipt.generation,
        completed: receipt.completed ?? true,
        preservedUnknownCount: 0,
        requiredObjects: [],
      }),
      'utf8',
    )
  }
  return app
}

function run(app: string, args = ['--all', '--dry']) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, AI_NOVEL_APP_DATA_HOME: app },
  })
  return { code: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

describe('装盘目标 generation', () => {
  it('有 receipt 时按 receipt 写，哪怕它不是字典序最大的目录', () => {
    const app = fixture([A, Z], { generation: A })
    const { code, out } = run(app)
    expect(code).toBe(0)
    expect(out).toContain(path.join('generations', A, 'skills'))
    expect(out).not.toContain(path.join('generations', Z, 'skills'))
    // 输出里要说明依据是 receipt，否则作者不知道它凭什么是这个目录。
    expect(out).toContain('receipt')
  })

  it('没有 receipt 且有多个目录时报错退出，不猜', () => {
    const app = fixture([A, Z])
    const { code, out } = run(app)
    expect(code).toBe(1)
    expect(out).toContain('无法确定应用正在读哪一个')
    expect(out).not.toContain('[dry]')
  })

  it('没有 receipt 但只有一个目录时退回 single-directory', () => {
    const app = fixture([A])
    const { code, out } = run(app)
    expect(code).toBe(0)
    expect(out).toContain(path.join('generations', A, 'skills'))
  })

  it('receipt 指向的目录不存在时报错，不会自己新建一个', () => {
    const app = fixture([Z], { generation: A })
    const { code, out } = run(app)
    expect(code).toBe(1)
    expect(out).toContain('receipt 指向的 generation 不存在')
  })

  it('receipt 没完成时报错，不按半迁移的数据装', () => {
    const app = fixture([A], { generation: A, completed: false })
    const { code, out } = run(app)
    expect(code).toBe(1)
    expect(out).toContain('receipt')
  })
})

describe('--all 跳过拆分前父本', () => {
  const app = () => fixture([A], { generation: A })

  it('默认装 111 份，7 份父本被跳过并说明原因', () => {
    const { code, out } = run(app())
    expect(code).toBe(0)
    expect(out).toContain('选中 111 条')
    expect(out).toContain('跳过 7 份拆分前父本')
    expect(out).not.toContain('asset-ms-beats-beats-e09bd6/SKILL.md')
  })

  it('加 --with-parents 才装 118 份', () => {
    const { code, out } = run(app(), ['--all', '--with-parents', '--dry'])
    expect(code).toBe(0)
    expect(out).toContain('选中 118 条')
  })

  it('明确点名父本仍然能单独装（--id 时不拦）', () => {
    const { code, out } = run(app(), ['--id', 'asset-ms-beats-beats-e09bd6', '--dry'])
    expect(code).toBe(0)
    expect(out).toContain('asset-ms-beats-beats-e09bd6/SKILL.md')
  })
})
