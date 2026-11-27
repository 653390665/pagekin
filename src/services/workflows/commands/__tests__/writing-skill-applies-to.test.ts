import { describe, expect, it } from 'vitest'

import { injectWritingSkillIntoTask } from '../base-command'
import type { WorkflowContext } from '../../../../stores/workflow-store'
import type { GenerationTask } from '../../../generation/generation-harness'

/**
 * `applies_to`：让一份 Skill 只在声明的注入点生效。
 *
 * 目的：Pagekin 的 planning 一格背后有 9 个注入点，共用同一份 Skill。
 * 绑一份「长篇大纲」提示词，核心创意那一步也会被要求写万字大纲；
 * 而角色架构那两步自带 32 KiB 硬上限，大 Skill 会把它们顶到抛错。
 *
 * 关键约束：**没有 applies_to 的旧 Skill 行为必须完全不变**。
 */
const frozen = (content: string, appliesTo?: readonly string[], kind: 'guidance' | 'style' = 'guidance') => ({
  skillId: 'user:probe', name: kind === 'style' ? '语体' : '大纲', stage: 'planning' as const, kind,
  source: 'user' as const, writingLanguage: 'zh-CN' as const, content,
  utf8Bytes: new TextEncoder().encode(content).byteLength,
  ...(appliesTo ? { appliesTo } : {}),
})

const context = (guidance: ReturnType<typeof frozen>, style?: ReturnType<typeof frozen>): WorkflowContext => ({
  writingSkills: { planning: { guidance, ...(style ? { style } : {}) } },
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN',
  interfaceLocale: 'zh-CN',
} as unknown as WorkflowContext)

const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '原任务正文' },
  ],
})

const userText = (injected: ReturnType<typeof injectWritingSkillIntoTask>) =>
  injected.task.messages.find(message => message.role === 'user')!.content

describe('applies_to：按注入点收窄', () => {
  it('没有 applies_to 时，该阶段每个注入点都注入（旧 Skill 行为不变）', () => {
    const ctx = context(frozen('大纲方法。'))
    for (const purpose of ['generate-core-seed', 'character-architecture-manifest', 'chapter-blueprint-directory']) {
      const injected = injectWritingSkillIntoTask(task(purpose), ctx, 'planning')
      expect(injected.skillName, purpose).toBe('大纲')
      expect(userText(injected)).toContain('大纲方法。')
      expect(injected.skipped).toBeUndefined()
    }
  })

  it('声明了单个注入点：只在那里注入，别处跳过并说明原因', () => {
    const ctx = context(frozen('大纲方法。', ['chapter-blueprint-directory']))

    const hit = injectWritingSkillIntoTask(task('chapter-blueprint-directory'), ctx, 'planning')
    expect(hit.skillName).toBe('大纲')
    expect(userText(hit)).toContain('大纲方法。')

    const miss = injectWritingSkillIntoTask(task('generate-core-seed'), ctx, 'planning')
    expect(miss.skillName).toBeUndefined()
    expect(userText(miss)).toBe('原任务正文')
    expect(miss.skipped).toEqual([{ name: '大纲', purpose: 'generate-core-seed' }])
  })

  it('带后缀的 purpose 按前缀命中：generate-plot-architecture-batch / -resume', () => {
    const ctx = context(frozen('大纲方法。', ['generate-plot-architecture']))
    for (const purpose of ['generate-plot-architecture', 'generate-plot-architecture-batch', 'generate-plot-architecture-resume']) {
      expect(injectWritingSkillIntoTask(task(purpose), ctx, 'planning').skillName, purpose).toBe('大纲')
    }
    expect(injectWritingSkillIntoTask(task('generate-core-seed'), ctx, 'planning').skillName).toBeUndefined()
  })

  it('冒号后缀也命中：chapter-blueprint-directory:compact-single:chapter-3', () => {
    const ctx = context(frozen('大纲方法。', ['chapter-blueprint-directory']))
    expect(injectWritingSkillIntoTask(
      task('chapter-blueprint-directory:compact-single:chapter-3'), ctx, 'planning',
    ).skillName).toBe('大纲')
  })

  it('不允许反向命中：声明比 purpose 更细时不会误配', () => {
    const ctx = context(frozen('大纲方法。', ['chapter-blueprint-directory:compact-single:chapter-3']))
    expect(injectWritingSkillIntoTask(task('chapter-blueprint-directory'), ctx, 'planning').skillName).toBeUndefined()
  })

  it('方法与语体可以各有各的 applies_to', () => {
    const ctx = context(
      frozen('大纲方法。', ['chapter-blueprint-directory']),
      frozen('短句成段。', ['chapter-draft'], 'style'),
    )
    const blueprint = injectWritingSkillIntoTask(task('chapter-blueprint-directory'), ctx, 'planning')
    expect(blueprint.skillName).toBe('大纲')
    expect(blueprint.styleName).toBeUndefined()

    const draft = injectWritingSkillIntoTask(task('chapter-draft'), ctx, 'planning')
    expect(draft.skillName).toBeUndefined()
    expect(draft.styleName).toBe('语体')
  })

  it('两个都不匹配时不改原任务，也不动它的预算', () => {
    const ctx = context(frozen('大纲方法。', ['nowhere']))
    const original = task('generate-core-seed')
    const injected = injectWritingSkillIntoTask(original, ctx, 'planning')
    expect(injected.task).toBe(original)
    expect(injected.task.promptBudget).toBeUndefined()
    expect(injected.skipped).toHaveLength(1)
  })

  it('阶段本身没绑 Skill 时不产生 skipped（那不是跳过，是没绑）', () => {
    const ctx = { writingSkills: {}, writingLanguage: 'zh-CN', uiLocale: 'zh-CN' } as unknown as WorkflowContext
    const injected = injectWritingSkillIntoTask(task('generate-core-seed'), ctx, 'planning')
    expect(injected.skillName).toBeUndefined()
    expect(injected.skipped).toBeUndefined()
  })
})
