import { describe, expect, it } from 'vitest'

import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { FrozenWritingSkill } from '../services/agent/writing-skill-bindings'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 守「退役 Skill 一律不注入」。
 *
 * ## 现场
 *
 * 界面 `FieldSkillPicker` 会把退役项从候选里滤掉，所以作者看不到、也选不到。
 * 但**绑定记录不动**——早前版本绑过的退役件还在 `writing-skills.json` 里。
 *
 * 而注入判定原来是：
 *
 *   if (!skill?.appliesTo) return true
 *
 * 退役件通常没有 `applies_to`（build 脚本对退役项不写这个字段），
 * 于是它在**每个注入点**都被注入。
 *
 * 作者以为停用了，实际还在被它影响——这比直接报错更糟。
 *
 * 现在 fail-closed：`retired` 一律不注入，并在日志里说明原因。
 */

const skill = (over: Partial<FrozenWritingSkill> = {}): FrozenWritingSkill => ({
  skillId: 'user:retired-one',
  name: '已退役的世界观 Skill',
  stage: 'planning',
  kind: 'guidance',
  source: 'user',
  writingLanguage: 'zh-CN',
  content: '过时的方法论',
  utf8Bytes: 20,
  ...over,
})

function context(writingSkills: WorkflowContext['writingSkills']): WorkflowContext {
  return {
    runId: 'retired-test',
    projectPath: 'C:/novels/retired',
    projectSession: { projectId: 'retired', leaseId: 'l1', projectPath: 'C:/novels/retired' },
    writingLanguage: 'zh-CN',
    uiLocale: 'zh-CN',
    writingSkills,
    data: {},
    cancelled: false,
  } as unknown as WorkflowContext
}

const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'user' },
  ],
}) as unknown as GenerationTask

describe('退役 Skill fail-closed', () => {
  it('退役且没有 applies_to（最常见形态）→ 任何注入点都不注入', () => {
    const purpose = 'generate-world-building'
    const result = injectWritingSkillIntoTask(
      task(purpose),
      context({ [purpose]: { guidance: skill({ retired: true }) } }),
    )

    expect(result.skillName, '退役件仍被注入了').toBeUndefined()
    // 必须留下可查的原因，否则作者只会看到「绑了但没效果」
    expect(result.skipped?.map(s => s.reason)).toContain('retired')
    // 提示词里不能出现它的内容
    expect(JSON.stringify(result.task)).not.toContain('过时的方法论')
  })

  it('退役但声明了 applies_to → 仍然不注入', () => {
    const purpose = 'generate-world-building'
    const result = injectWritingSkillIntoTask(
      task(purpose),
      context({ [purpose]: { guidance: skill({ retired: true, appliesTo: [purpose] }) } }),
    )
    expect(result.skillName).toBeUndefined()
    expect(result.skipped?.map(s => s.reason)).toContain('retired')
  })

  it('未退役、未声明（旧 Skill 的默认行为）→ 仍然注入（不能误杀）', () => {
    const purpose = 'generate-world-building'
    const result = injectWritingSkillIntoTask(
      task(purpose),
      context({ [purpose]: { guidance: skill({ skillId: 'user:normal', name: '正常 Skill' }) } }),
    )
    expect(result.skillName).toBe('正常 Skill')
    expect(JSON.stringify(result.task)).toContain('过时的方法论')
  })

  it('未退役、声明不含本步 → 跳过，原因是 not-declared（不是 retired）', () => {
    const purpose = 'generate-world-building'
    const result = injectWritingSkillIntoTask(
      task(purpose),
      context({ [purpose]: { guidance: skill({ appliesTo: ['chapter-draft'] }) } }),
    )
    expect(result.skillName).toBeUndefined()
    expect(result.skipped?.map(s => s.reason)).toContain('not-declared')
    expect(result.skipped?.map(s => s.reason)).not.toContain('retired')
  })

  it('退役的是风格档，也不注入', () => {
    const purpose = 'chapter-draft'
    const result = injectWritingSkillIntoTask(
      task(purpose),
      context({ [purpose]: { style: skill({ kind: 'style', retired: true }) } }),
    )
    expect(result.styleName).toBeUndefined()
  })
})
