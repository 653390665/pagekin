import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 设定页的 Skill 绑定必须真的进到生成请求里。
 *
 * 这里守的是一个**静默无效**的形态：`callLLM(..., { writingSkill: true })` 读的是
 * `context.writingSkills`，但设定页的 `generateField` 是直接 `cmd.execute(...)`，
 * 不经过 `runWorkflow` 里那次 `freezeWritingSkillsSnapshot`。
 *
 * 少了这个字段，界面上绑得好好的 Skill 在生成时会被安静地忽略——
 * 作者看到的只是「AI 生成的结果还是老样子」，没有任何报错。
 * 这与「权限提示词包装了却没生效」是同一类问题，靠人工点一遍发现不了。
 */
const source = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')

describe('设定单字段生成会带上 Skill 绑定', () => {
  it('generateField 在构造 context 前冻结 Skill 快照', () => {
    const form = source('src/components/editor/use-novel-config-form.ts')

    // 必须冻结，否则 context.writingSkills 永远是空的。
    expect(form).toContain('freezeWritingSkillsSnapshot(')
    // 冻结结果必须真的传给命令，而不只是算出来。
    expect(form).toMatch(/writingSkills,\s*\n\s*data:/)
    // 仍须守住「冻结后项目没被切走」——切换后继续跑会写到别的作品。
    const frozen = form.indexOf('const writingSkills = await freezeWritingSkillsSnapshot(')
    const gated = form.indexOf('isProjectSessionCurrent(projectSession)', frozen)
    const execute = form.indexOf('await cmd.execute({', frozen)
    expect(frozen, '缺少冻结调用').toBeGreaterThan(0)
    expect(gated, '冻结之后没有重新校验会话').toBeGreaterThan(frozen)
    expect(execute, '冻结之后没有执行命令').toBeGreaterThan(gated)
  })

  it('命令真的会读 context.writingSkills（不是只读一个空对象）', () => {
    const command = source('src/services/workflows/commands/generate-field.command.ts')
    // 单字段生成开的是 writingSkill: true，注入函数据此决定要不要读绑定。
    expect(command).toContain('writingSkill: true')
    expect(command).toContain('generate-field-')
  })

  it('注入函数的读取源就是 context.writingSkills', () => {
    const base = source('src/services/workflows/commands/base-command.ts')
    expect(base).toContain('resolveWritingSkillSlot(context.writingSkills')
  })
})
