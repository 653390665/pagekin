import { describe, expect, it } from 'vitest'

import { injectWritingSkillIntoTask } from '../base-command'
import { createPromptBudgetReport, PromptBudgetExceededError } from '../../../generation/generation-harness'
import type { WorkflowContext } from '../../../../stores/workflow-store'

/**
 * character-architecture 的 manifest 请求自带 32 KiB 硬上限
 * （architecture.command.ts: MAX_CHARACTER_STRUCTURED_CONTEXT_UTF8_BYTES）。
 * injectWritingSkillIntoTask 保留调用方给的上限，只把 Skill 正文拼到 user message 前面。
 *
 * 所以绑一份 29KB 的 planning Skill 时，总量会顶过 32 KiB。而那条路径不是降级：
 * generation-harness 撞到它就抛 PromptBudgetExceededError。
 */
const LIMIT = 32_768
const utf8 = (text: string) => new TextEncoder().encode(text).byteLength

function contextWith(skillBytes: number): WorkflowContext {
  return {
    writingSkills: {
      planning: {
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

describe('planning Skill 与 character-architecture 的 32 KiB 上限', () => {
  it('小 Skill（6KB）配 9.6KB 作者设定：装得下', () => {
    const { task } = injectWritingSkillIntoTask(manifestTask(9_607), contextWith(6_000), 'planning')
    expect(budgetOf(task).errorCode).toBe('OK')
  })

  it('29KB 的 planning Skill 配 9.6KB 作者设定：顶过上限，且是抛错不是降级', () => {
    const { task } = injectWritingSkillIntoTask(manifestTask(9_607), contextWith(29_300), 'planning')
    const budget = budgetOf(task)
    expect(budget.errorCode).toBe('PROMPT_BUDGET_EXHAUSTED')
    expect(budget.totalUtf8Bytes).toBeGreaterThan(LIMIT)
    expect(() => { throw new PromptBudgetExceededError(budget) }).toThrow(PromptBudgetExceededError)
  })

  it('声明了 applies_to 的大 Skill 不会被注入到角色架构，因此不可能顶爆这个上限', () => {
    // 这正是 `applies_to` 要解决的问题：29KB 的大纲提示词只该用在
    // generate-plot-architecture，不该出现在角色架构这两步。
    const ctx = {
      ...contextWith(29_300),
      writingSkills: {
        planning: {
          guidance: {
            ...contextWith(29_300).writingSkills!.planning!.guidance!,
            appliesTo: ['generate-plot-architecture'],
          },
        },
      },
    } as unknown as WorkflowContext

    const skipped = injectWritingSkillIntoTask(manifestTask(9_607), ctx, 'planning')
    // 没注入 → 请求保持原始大小 → 顶不到 32 KiB。
    expect(skipped.skillName).toBeUndefined()
    expect(skipped.skipped).toEqual([{ name: '长篇通用大纲-万字版', purpose: 'character-architecture-manifest' }])
    expect(budgetOf(skipped.task).errorCode).toBe('OK')

    // 而在自己声明的那一步仍然正常注入。
    const applied = injectWritingSkillIntoTask({
      purpose: 'generate-plot-architecture',
      output: 'visible-text',
      messages: [{ role: 'user', content: '写大纲。' }],
    }, ctx, 'planning')
    expect(applied.skillName).toBe('长篇通用大纲-万字版')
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
    const { task: injected } = injectWritingSkillIntoTask(task, contextWith(29_300), 'planning')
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
})
