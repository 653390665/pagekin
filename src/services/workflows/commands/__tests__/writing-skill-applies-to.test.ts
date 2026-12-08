import { describe, expect, it } from 'vitest'

import { injectWritingSkillIntoTask, resolveWritingSkillSlot } from '../base-command'
import { writingSkillPurposeMatches } from '../../../../shared/writing-skills'
import type { WorkflowContext } from '../../../../stores/workflow-store'
import type { GenerationTask } from '../../../generation/generation-harness'

/**
 * `applies_to`：让一份 Skill 只在声明的注入点生效。
 *
 * 绑定本身是一注入点一格（16 个 purpose）。`applies_to` 是**第二层**收窄：
 * 同一份 Skill 可以绑在一格上，却只在自己声明的那几个操作里注入。
 *
 * 关键约束：**没有 applies_to 的旧 Skill 行为必须不变**。
 */
const frozen = (content: string, appliesTo?: readonly string[], kind: 'guidance' | 'style' = 'guidance') => ({
  skillId: 'user:probe', name: kind === 'style' ? '语体' : '大纲', stage: 'planning' as const, kind,
  source: 'user' as const, writingLanguage: 'zh-CN' as const, content,
  utf8Bytes: new TextEncoder().encode(content).byteLength,
  ...(appliesTo ? { appliesTo } : {}),
})

/** 绑在 generate-plot-architecture 这一格上（planning 阶段的一个注入点）。 */
const context = (guidance: ReturnType<typeof frozen>, style?: ReturnType<typeof frozen>): WorkflowContext => ({
  writingSkills: { 'generate-plot-architecture': { guidance, ...(style ? { style } : {}) } },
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
  it('没有 applies_to 时，这一格的前缀后缀都注入（旧 Skill 行为不变）', () => {
    const ctx = context(frozen('大纲方法。'))
    for (const purpose of ['generate-plot-architecture', 'generate-plot-architecture-batch', 'generate-plot-architecture-resume']) {
      const injected = injectWritingSkillIntoTask(task(purpose), ctx)
      expect(injected.skillName, purpose).toBe('大纲')
      expect(userText(injected)).toContain('大纲方法。')
      expect(injected.skipped).toBeUndefined()
    }
  })

  it('声明了单个注入点：只在自己的格上注入，同阶段别的格根本查不到它', () => {
    const ctx = context(frozen('大纲方法。', ['generate-plot-architecture']))

    const hit = injectWritingSkillIntoTask(task('generate-plot-architecture'), ctx)
    expect(hit.skillName).toBe('大纲')
    expect(userText(hit)).toContain('大纲方法。')

    // 同一阶段里另一个注入点：绑定格不同，压根不查这一格。
    const otherPoint = injectWritingSkillIntoTask(task('generate-core-seed'), ctx)
    expect(otherPoint.skillName).toBeUndefined()
    expect(userText(otherPoint)).toBe('原任务正文')
  })

  it('带后缀的 purpose 按前缀命中：generate-plot-architecture-batch / -resume', () => {
    const ctx = context(frozen('大纲方法。', ['generate-plot-architecture']))
    for (const purpose of ['generate-plot-architecture', 'generate-plot-architecture-batch', 'generate-plot-architecture-resume']) {
      expect(injectWritingSkillIntoTask(task(purpose), ctx).skillName, purpose).toBe('大纲')
    }
  })

  it('冒号后缀也命中：chapter-blueprint-directory:compact-single:chapter-3', () => {
    const ctx: WorkflowContext = {
      writingSkills: { 'chapter-blueprint-directory': { guidance: frozen('大纲方法。', ['chapter-blueprint-directory']) } },
      writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext
    expect(injectWritingSkillIntoTask(
      task('chapter-blueprint-directory:compact-single:chapter-3'), ctx,
    ).skillName).toBe('大纲')
  })

  it('不允许反向命中：声明比 purpose 更细时不会误配', () => {
    // 直接测共享判断函数：设置页与注入函数用的是同一套。
    expect(writingSkillPurposeMatches('chapter-blueprint-directory:compact-single:chapter-3', 'chapter-blueprint-directory'))
      .toBe(false)
    expect(writingSkillPurposeMatches('chapter-blueprint-directory', 'chapter-blueprint-directory:compact-single:chapter-3'))
      .toBe(true)
    expect(writingSkillPurposeMatches('generate-plot-architecture', 'generate-plot-architecture-batch')).toBe(true)
    expect(writingSkillPurposeMatches('generate-plot-architecture-batch', 'generate-plot-architecture')).toBe(false)
    // 前缀必须以分隔符结尾：`chapter-draft` 不该命中 `chapter-drafting`。
    expect(writingSkillPurposeMatches('chapter-draft', 'chapter-drafting')).toBe(false)
  })

  it('注入函数里同样不反向命中', () => {
    const ctx: WorkflowContext = {
      writingSkills: {
        'chapter-blueprint-directory': {
          guidance: frozen('大纲方法。', ['chapter-blueprint-directory:compact-single:chapter-3']),
        },
      },
      writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext
    const injected = injectWritingSkillIntoTask(task('chapter-blueprint-directory'), ctx)
    expect(injected.skillName).toBeUndefined()
    expect(injected.skipped).toEqual([{ name: '大纲', purpose: 'chapter-blueprint-directory', reason: 'not-declared' }])
  })

  it('声明了但不在本操作 → 不注入并给出原因（绑定格仍在，只是按声明跳过）', () => {
    // 绑在 generate-plot-architecture 这一格，但 applies_to 只写了别处：
    // 绑定命中、声明不命中，必须报 skipped，而不是安静地什么都不做。
    const ctx = context(frozen('大纲方法。', ['chapter-blueprint-directory']))
    const skipped = injectWritingSkillIntoTask(task('generate-plot-architecture'), ctx)
    expect(skipped.skillName).toBeUndefined()
    expect(skipped.skipped).toEqual([{ name: '大纲', purpose: 'generate-plot-architecture', reason: 'not-declared' }])
    expect(skipped.task.promptBudget).toBeUndefined()
  })

  it('方法注入而语体不注入时，只拼方法（两槽各自按自己的 applies_to 判定）', () => {
    // 两槽都绑在同一格（generate-plot-architecture），但语体只在续写那个后缀上生效。
    const ctx = context(
      frozen('大纲方法。', ['generate-plot-architecture']),
      frozen('短句成段。', ['generate-plot-architecture-resume'], 'style'),
    )

    const initial = injectWritingSkillIntoTask(task('generate-plot-architecture'), ctx)
    expect(initial.skillName).toBe('大纲')
    expect(initial.styleName).toBeUndefined()
    expect(userText(initial)).toContain('大纲方法。')
    expect(userText(initial)).not.toContain('短句成段。')

    const resume = injectWritingSkillIntoTask(task('generate-plot-architecture-resume'), ctx)
    expect(resume.skillName).toBe('大纲')
    expect(resume.styleName).toBe('语体')
    expect(userText(resume)).toContain('短句成段。')
    // 语体在提示词里要排到方法之后。
    expect(userText(resume).indexOf('大纲方法。')).toBeLessThan(userText(resume).indexOf('短句成段。'))
  })

  it('两个都不匹配时不改原任务，也不动它的预算', () => {
    const ctx = context(frozen('大纲方法。', ['nowhere']))
    const original = task('generate-plot-architecture')
    const injected = injectWritingSkillIntoTask(original, ctx)
    expect(injected.task).toBe(original)
    expect(injected.task.promptBudget).toBeUndefined()
    expect(injected.skipped).toHaveLength(1)
  })

  it('该注入点没绑 Skill 时不产生 skipped（那不是跳过，是没绑）', () => {
    const ctx = { writingSkills: {}, writingLanguage: 'zh-CN', uiLocale: 'zh-CN' } as unknown as WorkflowContext
    const injected = injectWritingSkillIntoTask(task('generate-plot-architecture'), ctx)
    expect(injected.skillName).toBeUndefined()
    expect(injected.skipped).toBeUndefined()
  })
})

describe('绑定按 purpose 查表', () => {
  it('键不同就不注入：chapter-draft 的 task 拿不到 planning 格的绑定', () => {
    const ctx = context(frozen('大纲方法。'))
    const injected = injectWritingSkillIntoTask(task('chapter-draft'), ctx)
    expect(injected.skillName).toBeUndefined()
    expect(injected.skipped).toBeUndefined()
    expect(userText(injected)).toBe('原任务正文')
  })

  it('带后缀的 purpose 回退到它所属的注入点格', () => {
    const ctx = context(frozen('大纲方法。'))
    expect(injectWritingSkillIntoTask(task('generate-plot-architecture-batch'), ctx).skillName).toBe('大纲')
  })

  it('最长前缀优先：更具体的格不会被更短的键抢走', () => {
    const ctx = {
      writingSkills: {
        'chapter-draft': { guidance: frozen('通用正文。') },
        'chapter-draft-short-outline': { guidance: frozen('短细纲。') },
      },
      writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext
    expect(injectWritingSkillIntoTask(task('chapter-draft-short-outline'), ctx).skillName).toBe('大纲')
    expect(userText(injectWritingSkillIntoTask(task('chapter-draft-short-outline'), ctx))).toContain('短细纲。')
    expect(userText(injectWritingSkillIntoTask(task('chapter-draft'), ctx))).toContain('通用正文。')
  })

  it('resolveWritingSkillSlot 报出实际命中的那一格', () => {
    const ctx = context(frozen('大纲方法。'))
    expect(resolveWritingSkillSlot(ctx.writingSkills, 'generate-plot-architecture')?.purpose)
      .toBe('generate-plot-architecture')
    expect(resolveWritingSkillSlot(ctx.writingSkills, 'generate-plot-architecture-resume')?.purpose)
      .toBe('generate-plot-architecture')
    expect(resolveWritingSkillSlot(ctx.writingSkills, 'chapter-draft')).toBeUndefined()
    expect(resolveWritingSkillSlot(undefined, 'chapter-draft')).toBeUndefined()
  })

  it('routes unified plot-outline slot (generate-plot-architecture -> plot-outline:chapter) while strictly enforcing applies_to', () => {
    const ctx = {
      writingSkills: {
        'plot-outline:chapter': { guidance: frozen('分章总纲法则。', ['generate-plot-architecture', 'plot-outline:chapter']) },
      },
      writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext

    const batchOutline = injectWritingSkillIntoTask(task('generate-plot-architecture-batch'), ctx)
    expect(batchOutline.skillName).toBe('大纲')
    expect(userText(batchOutline)).toContain('分章总纲法则。')

    const unmatched = injectWritingSkillIntoTask(task('refine-from-review'), ctx)
    expect(unmatched.skillName).toBeUndefined()
  })

  it('uses writingSkillPurpose override for mode routing while stripping it before transport', () => {
    const ctx = {
      writingSkills: {
        'chapter-blueprint-directory:mode-main': { guidance: frozen('开书前十章细纲规则。', ['chapter-blueprint-directory']) },
        'chapter-blueprint-directory:mode-minor': { guidance: frozen('十章后长线细纲规则。', ['chapter-blueprint-directory']) },
      },
      writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext

    const ch3 = injectWritingSkillIntoTask({ ...task('chapter-blueprint-directory'), writingSkillPurpose: 'chapter-blueprint-directory:mode-main' }, ctx)
    expect(userText(ch3)).toContain('开书前十章细纲规则。')
    expect('writingSkillPurpose' in ch3.task).toBe(false)

    const ch12 = injectWritingSkillIntoTask({ ...task('chapter-blueprint-directory'), writingSkillPurpose: 'chapter-blueprint-directory:mode-minor' }, ctx)
    expect(userText(ch12)).toContain('十章后长线细纲规则。')
    expect('writingSkillPurpose' in ch12.task).toBe(false)
  })
})
