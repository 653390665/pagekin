import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * 装盘脚本：挑 generation、跳过父本、核对装盘内容。
 *
 * 这一组锁的是「装错了但不报错」那一类，验证方式是真跑脚本（子进程），
 * 不是模拟参数。三个入口都在这里：
 *   - 目标 generation：receipt 权威，多目录不猜
 *   - --all / --line：父本默认不装
 *   - --verify：装盘与构建产物逐字节对得上
 *
 * 两个实现细节：
 * 1. 沙箱自带 cwd。脚本的 `SKILLS` 是相对 cwd 的 `data/prompt-skills`，
 *    不隔离就会把 `installed.json` 写进仓库、覆盖作者真实的装盘记录。
 * 2. 复制不用 `fs.cpSync(recursive)`：本机 node v22.22.2 从 G: 往 C: 递归复制
 *    会直接崩（0xC0000409），崩在子进程里只报「Worker exited unexpectedly」。
 */
const SCRIPT = path.resolve('scripts/prompt-assets/install-prompt-skills.mjs')
const SOURCE_DATA = path.resolve('data/prompt-skills')
const INDEX = JSON.parse(fs.readFileSync(path.join(SOURCE_DATA, 'index.json'), 'utf8'))
const GEN = '22222222-2222-2222-2222-222222222222'
const OLD = '11111111-1111-1111-1111-111111111111'
const sandboxes: string[] = []
const TOTAL_FILES = INDEX.totals.files as number

afterEach(() => {
  for (const dir of sandboxes.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function copyTree(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isDirectory()) copyTree(source, target)
    else if (entry.isFile()) fs.copyFileSync(source, target)
  }
}

function fixture({ generations = [GEN], receipt }: { generations?: string[]; receipt?: { generation: string; completed?: boolean } | null } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'install-target-'))
  sandboxes.push(base)
  copyTree(SOURCE_DATA, path.join(base, 'data', 'prompt-skills'))

  const app = path.join(base, 'app-data')
  for (const generation of generations) fs.mkdirSync(path.join(app, 'generations', generation), { recursive: true })
  if (receipt !== null) {
    const value = receipt ?? { generation: GEN }
    fs.mkdirSync(path.join(app, '.migration'), { recursive: true })
    fs.writeFileSync(path.join(app, '.migration', 'receipt.json'), JSON.stringify({
      version: 1,
      generation: value.generation,
      completed: value.completed ?? true,
      preservedUnknownCount: 0,
      requiredObjects: [],
    }), 'utf8')
  }

  const active = receipt === null ? generations[0]! : (receipt?.generation ?? generations[0]!)
  return { cwd: base, app, skills: path.join(app, 'generations', active, 'skills') }
}

type Fixture = ReturnType<typeof fixture>

function install(fix: Fixture, args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    cwd: fix.cwd,
    env: { ...process.env, AI_NOVEL_APP_DATA_HOME: fix.app },
  })
  return { code: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

const parents = INDEX.parents as { skillId: string; line: string | null }[]
const styleSkillIds = (INDEX.styleSkills as { skillId: string }[]).map(skill => skill.skillId)

describe('装盘：目标 generation 由 receipt 决定', () => {
  it('receipt 指向的不是字典序最大的那个也照样用', () => {
    const fix = fixture({ generations: [GEN, OLD], receipt: { generation: OLD } })
    const { code, out } = install(fix, ['--all', '--dry'])
    expect(code).toBe(0)
    expect(out).toContain(path.join('generations', OLD, 'skills'))
    expect(out).not.toContain(path.join('generations', GEN, 'skills'))
    expect(out).toContain('receipt')
  })

  it('没有 receipt 且有两个目录 → 退出码 1，不写任何文件', () => {
    const fix = fixture({ generations: [GEN, OLD], receipt: null })
    const { code, out } = install(fix, ['--all'])
    expect(code).toBe(1)
    expect(out).toContain('无法确定应用正在读哪一个')
    expect(fs.existsSync(path.join(fix.app, 'generations', GEN, 'skills'))).toBe(false)
    expect(fs.existsSync(path.join(fix.app, 'generations', OLD, 'skills'))).toBe(false)
  })

  it('receipt 未完成 → 退出码 1', () => {
    expect(install(fixture({ receipt: { generation: GEN, completed: false } }), ['--all', '--dry']).code).toBe(1)
  })

  it('receipt 指向不存在的目录 → 退出码 1，不自己新建', () => {
    const fix = fixture({ generations: [OLD], receipt: { generation: GEN } })
    const { code, out } = install(fix, ['--all', '--dry'])
    expect(code).toBe(1)
    expect(out).toContain('receipt 指向的 generation 不存在')
    expect(fs.existsSync(path.join(fix.app, 'generations', GEN))).toBe(false)
  })
})

describe('装盘：父本默认不装', () => {
  it('--all 装除父本外的全部（含 4 份自写风格档）', () => {
    const fix = fixture()
    const { code, out } = install(fix, ['--all', '--dry'])
    expect(code).toBe(0)
    expect(out).toContain(`选中 ${TOTAL_FILES - parents.length}`)
    expect(out).toContain(`跳过 ${parents.length} 份拆分前父本`)
  })

  it('--all --with-parents 装全部文件', () => {
    expect(install(fixture(), ['--all', '--with-parents', '--dry']).out).toContain(`选中 ${TOTAL_FILES}`)
  })

  it('--line 默认不装该线的父本，并提示怎么装', () => {
    const fix = fixture()
    const { out } = install(fix, ['--line', 'xfj-long', '--dry'])
    expect(out).toContain('没装（要装加 --with-parents）')
    for (const parent of parents.filter(p => p.line === 'xfj-long')) {
      expect(out).not.toContain(`${parent.skillId}/SKILL.md`)
    }
  })

  it('--line --with-parents 连父本一起装', () => {
    const fix = fixture()
    const { code, out } = install(fix, ['--line', 'xfj-long', '--with-parents'])
    expect(code).toBe(0)
    for (const parent of parents.filter(p => p.line === 'xfj-long')) {
      expect(out).toContain(`${parent.skillId}/SKILL.md`)
    }
  })

  it('--id 明确点名父本时不拦', () => {
    const parent = parents[0]!.skillId
    const { code, out } = install(fixture(), ['--id', parent, '--dry'])
    expect(code).toBe(0)
    expect(out).toContain(`${parent}/SKILL.md`)
  })
})

describe('装盘：自写风格档进了产物就能装', () => {
  it('4 份风格档都在 --all 的清单里', () => {
    const { out } = install(fixture(), ['--all', '--dry'])
    for (const id of styleSkillIds) expect(out).toContain(`${id}/SKILL.md`)
  })

  it('--search 番茄 能按语体标签命中', () => {
    const { out } = install(fixture(), ['--search', '番茄', '--dry'])
    expect(out).toMatch(/选中 \d+ 条/)
    expect(out).toContain('style-tomato-serial/SKILL.md')
  })
})

describe('装盘：--verify 逐字节核对', () => {
  it('装完立即核对 → 一致、退出码 0', () => {
    const fix = fixture()
    expect(install(fix, ['--line', 'xfj-long']).code).toBe(0)
    const { code, out } = install(fix, ['--verify'])
    expect(code).toBe(0)
    expect(out).toMatch(/一致 12/)
    expect(fs.readdirSync(fix.skills)).toHaveLength(12)
  })

  it('改一份装盘文件 → 报不同、退出码 1', () => {
    const fix = fixture()
    expect(install(fix, ['--line', 'xfj-long']).code).toBe(0)
    const victim = path.join(fix.skills, 'asset-xfj-polish-revise', 'SKILL.md')
    fs.writeFileSync(victim, `${fs.readFileSync(victim, 'utf8')}篡改\n`, 'utf8')
    const { code, out } = install(fix, ['--verify'])
    expect(code).toBe(1)
    expect(out).toMatch(/不同 1/)
  })

  it('删一份装盘文件 → 报缺失、退出码 1（删掉的不能从「已装」里消失）', () => {
    const fix = fixture()
    expect(install(fix, ['--line', 'xfj-long']).code).toBe(0)
    fs.rmSync(path.join(fix.skills, 'asset-xfj-setting-world'), { recursive: true, force: true })
    const { code, out } = install(fix, ['--verify'])
    expect(code).toBe(1)
    expect(out).toMatch(/缺失 1/)
  })

  it('装盘目录里有构建产物之外的份 → 列出来但不判失败', () => {
    const fix = fixture()
    expect(install(fix, ['--line', 'xfj-long']).code).toBe(0)
    fs.mkdirSync(path.join(fix.skills, 'stale-skill'), { recursive: true })
    fs.writeFileSync(path.join(fix.skills, 'stale-skill', 'SKILL.md'), '---\nname: stale-skill\n---\nold', 'utf8')
    const { code, out } = install(fix, ['--verify'])
    expect(out).toContain('stale-skill')
    // 范围外的是信息，不是失败：它可能是用户自己放的，也可能只是没重装。
    expect(code).toBe(0)
  })
})
