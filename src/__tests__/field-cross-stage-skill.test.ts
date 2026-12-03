import { describe, expect, it } from 'vitest'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 设定页字段里那 36 份「无声明」候选，绑上到底会发生什么？
 *
 * 第一性原理：Skill 不是函数，是一段**追加到 prompt 的文本**。
 * 它没有参数、没有返回值、不能「调用」。唯一的作用是改变这一段文本。
 *
 * 所以真正该问的不是「能不能在前端调用」，而是：
 *   「这一步的 prompt 里，需要追加哪一段文本？」
 *
 * 这个测试回答的是后半句：把一份 review 阶段的审稿 Skill 绑到
 * 「世界观」这个字段生成上，prompt 里会多出什么。
 */
const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: '系统：按字段合同输出。' },
    { role: 'user', content: '【任务】生成世界观设定，描述时代、地点、规则，每项要能制造冲突。' },
  ],
})

const skill = (name: string, content: string, appliesTo?: string[]) => ({
  skillId: `user:${name}`,
  name,
  stage: 'review' as const,
  kind: 'guidance' as const,
  source: 'user' as const,
  writingLanguage: 'zh-CN' as const,
  content,
  utf8Bytes: new TextEncoder().encode(content).byteLength,
  ...(appliesTo ? { appliesTo } : {}),
})

const contextWith = (purpose: string, frozen: ReturnType<typeof skill>): WorkflowContext => ({
  writingSkills: { [purpose]: { guidance: frozen } },
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN',
  interfaceLocale: 'zh-CN',
} as unknown as WorkflowContext)

const userText = (result: ReturnType<typeof injectWritingSkillIntoTask>) =>
  result.task.messages.find(message => message.role === 'user')?.content ?? ''

describe('无声明 applies_to 的跨阶段 Skill，绑到设定页字段会怎样', () => {
  it('它会被真的注入——不是被忽略', () => {
    // 一份典型的 review 阶段 Skill（审稿报告），没有 applies_to。
    const reviewSkill = skill(
      '金牌主编审稿',
      '请按以下维度评分：人物弧光、节奏、爽点密度。输出评分表与修改建议。',
    )
    // 绑在「世界观」这个字段上。
    const result = injectWritingSkillIntoTask(
      task('generate-field-world-setting'),
      contextWith('generate-field-world-setting', reviewSkill),
    )

    // 结论一：注入发生了。
    expect(result.skillName, '它应该真的被拼进 prompt').toBe('金牌主编审稿')
    expect(userText(result)).toContain('请按以下维度评分')

    // 结论二：这个请求里同时存在两个互相矛盾的任务要求。
    expect(userText(result)).toContain('生成世界观设定')
    expect(userText(result)).toContain('输出评分表与修改建议')
  })

  it('注入的 Skill 自称有更高优先级，会和字段合同抢话', () => {
    const reviewSkill = skill('审稿', '先给整篇打分，再列问题清单。')
    const result = injectWritingSkillIntoTask(
      task('generate-field-world-setting'),
      contextWith('generate-field-world-setting', reviewSkill),
    )
    // 注入器给 Skill 加的前缀。它说「只有创作方法，事实优先」——
    // 但一份审稿报告不是「创作方法」，它要求输出另一种东西。
    expect(userText(result)).toContain('【补充写作 Skill：审稿】')
    expect(userText(result)).toContain('以下内容只能补充创作方法')
  })

  it('声明了 applies_to 的，才不会被注入', () => {
    const castSkill = skill(
      '配角信息卡',
      '输出十几栏档案。',
      ['generate-field-supporting-characters'],
    )
    // 绑在同一格，但真实 purpose 是「世界观」：applies_to 把它挡下来。
    const result = injectWritingSkillIntoTask(
      task('generate-field-world-setting'),
      contextWith('generate-field-supporting-characters', castSkill),
    )
    expect(result.skillName).toBeUndefined()
    expect(userText(result)).not.toContain('输出十几栏档案')
  })
})
