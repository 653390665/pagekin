import { describe, expect, it } from 'vitest'

import { injectWritingSkillIntoTask } from '../base-command'
import { createPromptBudgetReport, PromptBudgetExceededError } from '../../../generation/generation-harness'
import type { WorkflowContext } from '../../../../stores/workflow-store'

/**
 * character-architecture 的 manifest 请求自带 32 KiB 硬上限
 * （architecture.command.ts: MAX_CHARACTER_STRUCTURED_CONTEXT_UTF8_BYTES）。
 * injectWritingSkillIntoTask 保留调用方给的上限，只把 Skill 正文拼到 user message 前面。
 *
 * 所以把一份 29KB 的 Skill 绑在 `character-architecture-manifest` 这一格上时，
 * 总量会顶过 32 KiB。而那条路径不是降级：generation-harness 撞到它就抛
 * PromptBudgetExceededError。
 *
 * 一注入点一格之后，这张「绑在哪」的图才算清楚：规划阶段有 9 个创作注入点，
 * 大纲提示词只该落在 `generate-plot-architecture`，manifest 那一步根本查不到它。
 * `applies_to` 是第二层保险（同一格内再收窄）。
 */
const LIMIT = 32_768
const utf8 = (text: string) => new TextEncoder().encode(text).byteLength

function contextWith(skillBytes: number, purpose = 'character-architecture-manifest'): WorkflowContext {
  return {
    writingSkills: {
      [purpose]: {
        guidance: {
          skillId: 'user:probe',
          name: '长篇通用大纲-万字版',
          stage: 'planning',
          kind: 'guidance',
          source: 'user',
          writingLanguage: 'zh-CN',
          content: '纲'.repeat(Math.floor(skillBytes / 3)),
          utf8Bytes: skillBytes,
        },
      },
    },
    writingLanguage: 'zh-CN',
    uiLocale: 'zh-CN',
  } as unknown as WorkflowContext
}

/** 一份典型的 manifest 请求：作者设定 + 身份清单合同。 */
function manifestTask(authorBytes: number) {
  const system = '你是小说角色身份规划器。'.repeat(60)
  const user = [
    '【身份规划上下文】',
    JSON.stringify({ premise: 'P'.repeat(200), globalGuidance: 'G'.repeat(authorBytes) }),
    '【身份清单合同】',
    '只输出 {"slots":[...]}，角色数量不少于 3。',
  ].join('\n')
  return {
    purpose: 'character-architecture-manifest',
    output: 'structured-data' as const,
    messages: [
      { role: 'system' as const, content: system },
      { role: 'user' as const, content: user },
    ],
    promptBudget: {
      limitUtf8Bytes: LIMIT,
      sections: [{ sectionName: 'system-instructions', messageIndex: 0, finalText: system }],
    },
  }
}

function budgetOf(task: ReturnType<typeof injectWritingSkillIntoTask>['task']) {
  return createPromptBudgetReport({
    messages: task.messages,
    policy: task.promptBudget!,
    contextWindowTokens: 200_000,
    reservedOutputTokens: 8192,
    modelId: 'model-1',
  })
}

describe('规划 Skill 与 character-architecture 的 32 KiB 上限', () => {
  it('小 Skill（6KB）绑在 manifest 这一格、配 9.6KB 作者设定：装得下', () => {
    const { task } = injectWritingSkillIntoTask(manifestTask(9_607), contextWith(6_000))
    expect(budgetOf(task).errorCode).toBe('OK')
  })

  it('29KB 的 Skill 绑在 manifest 这一格、配 9.6KB 作者设定：顶过上限，且是抛错不是降级', () => {
    const { task } = injectWritingSkillIntoTask(manifestTask(9_607), contextWith(29_300))
    const budget = budgetOf(task)
    expect(budget.errorCode).toBe('PROMPT_BUDGET_EXHAUSTED')
    expect(budget.totalUtf8Bytes).toBeGreaterThan(LIMIT)
    expect(() => { throw new PromptBudgetExceededError(budget) }).toThrow(PromptBudgetExceededError)
  })

  it('绑在别的大纲注入点上的大 Skill，manifest 那一步查不到它，因此不可能顶爆上限', () => {
    // 一注入点一格的直接收益：29KB 的大纲只该绑在 generate-plot-architecture，
    // manifest 那一步解析到的是另一格（这里是空），压根不会拼进去。
    const ctx = contextWith(29_300, 'generate-plot-architecture')
    expect(ctx.writingSkills?.['character-architecture-manifest']).toBeUndefined()

    const skipped = injectWritingSkillIntoTask(manifestTask(9_607), ctx)
    // 没注入 → 请求保持原始大小 → 顶不到 32 KiB。
    expect(skipped.skillName).toBeUndefined()
    // 不是「按声明跳过」，而是这个注入点根本没绑：不产生 skipped。
    expect(skipped.skipped).toBeUndefined()
    expect(budgetOf(skipped.task).errorCode).toBe('OK')

    // 而在自己那一格仍然正常注入。
    const applied = injectWritingSkillIntoTask({
      purpose: 'generate-plot-architecture',
      output: 'visible-text',
      messages: [{ role: 'user', content: '写大纲。' }],
    }, ctx)
    expect(applied.skillName).toBe('长篇通用大纲-万字版')
  })

  it('绑在 manifest 这一格但 applies_to 排除了它：按声明跳过，并给出原因', () => {
    // 第二层保险：作者把大 Skill 直接绑到了 manifest 这一格，但声明只用于大纲。
    const base = contextWith(29_300)
    const ctx = {
      ...base,
      writingSkills: {
        'character-architecture-manifest': {
          guidance: {
            ...base.writingSkills!['character-architecture-manifest']!.guidance!,
            appliesTo: ['generate-plot-architecture'],
          },
        },
      },
    } as unknown as WorkflowContext

    const skipped = injectWritingSkillIntoTask(manifestTask(9_607), ctx)
    expect(skipped.skillName).toBeUndefined()
    expect(skipped.skipped).toEqual([{ name: '长篇通用大纲-万字版', purpose: 'character-architecture-manifest', reason: 'not-declared' }])
    expect(budgetOf(skipped.task).errorCode).toBe('OK')
  })

  it('同一份 Skill 在没设上限的注入点（起草）不报错', () => {
    const task = {
      purpose: 'chapter-draft',
      output: 'visible-text' as const,
      messages: [
        { role: 'system' as const, content: '你是一位小说家。' },
        { role: 'user' as const, content: '【本章章纲】写第 3 章。' },
      ],
    }
    const { task: injected } = injectWritingSkillIntoTask(task, contextWith(29_300, 'chapter-draft'))
    // 没有 promptBudget 时，注入函数用「注入后的总字节」当上限，等于不设限。
    const budget = createPromptBudgetReport({
      messages: injected.messages,
      policy: injected.promptBudget!,
      contextWindowTokens: 200_000,
      reservedOutputTokens: 8192,
      modelId: 'model-1',
    })
    expect(budget.errorCode).toBe('OK')
    expect(utf8(injected.messages[1]!.content)).toBeGreaterThan(29_000)
  })

  it('绑在别的注入点上的 Skill 不会被起草那一步拿到', () => {
    const task = {
      purpose: 'chapter-draft',
      output: 'visible-text' as const,
      messages: [{ role: 'user' as const, content: '【本章章纲】写第 3 章。' }],
    }
    // 绑在 chapter-draft-short-outline 的短纲 Skill 不该出现在正文请求里。
    const { task: injected } = injectWritingSkillIntoTask(task, contextWith(6_000, 'chapter-draft-short-outline'))
    expect(injected).toBe(task)
    expect(utf8(injected.messages[0]!.content)).toBeLessThan(1_000)
  })
})
