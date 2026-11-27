import { describe, expect, it } from 'vitest'

import { writingSkillSizeNote } from '../base-command'
import type { WorkflowContext } from '../../../../stores/workflow-store'
import type { GenerationTask } from '../../../generation/generation-harness'

/**
 * 注入日志必须报出 Skill 的体积与本请求的预算占用。
 *
 * 原因：Skill 整段拼进 user message，而 character-architecture 的两次请求固定 32 KiB。
 * 绑一份 29KB 的规划提示词就会让那两步抛 PromptBudgetExhaustedError。
 * 日志里没有这两个数时，作者只看到「跑了几步突然失败」，无从判断是不是 Skill 太大。
 */
const context = (skillBytes: number, styleBytes = 0): WorkflowContext => ({
  writingSkills: {
    planning: {
      guidance: {
        skillId: 'user:probe', name: '大纲', stage: 'planning', kind: 'guidance', source: 'user',
        writingLanguage: 'zh-CN', content: '纲'.repeat(Math.floor(skillBytes / 3)), utf8Bytes: skillBytes,
      },
      ...(styleBytes ? {
        style: {
          skillId: 'user:voice', name: '语体', stage: 'planning', kind: 'style' as const, source: 'user' as const,
          writingLanguage: 'zh-CN' as const, content: '句'.repeat(Math.floor(styleBytes / 3)), utf8Bytes: styleBytes,
        },
      } : {}),
    },
  },
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN',
} as unknown as WorkflowContext)

const task = (userBytes: number, limit?: number): GenerationTask => ({
  purpose: 'character-architecture-manifest',
  output: 'structured-data',
  messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '用'.repeat(Math.floor(userBytes / 3)) },
  ],
  ...(limit === undefined ? {} : {
    promptBudget: { limitUtf8Bytes: limit, sections: [] },
  }),
})

describe('注入日志的体积说明', () => {
  it('带硬上限时同时报 Skill 体积与本请求占用', () => {
    const note = writingSkillSizeNote(context(29_000), 'planning', task(30_000, 32_768))
    expect(note).toContain('Skill 28.3KB')
    expect(note).toContain('32.0KB')
    expect(note).toMatch(/上限 32\.0KB/)
  })

  it('没有固定上限时说清楚，而不是编一个余量', () => {
    const note = writingSkillSizeNote(context(15_000), 'planning', task(20_000))
    expect(note).toContain('不设固定上限')
  })

  it('只做 session 级注入（手上没有具体 task）时只报 Skill 体积', () => {
    const note = writingSkillSizeNote(context(12_000), 'planning')
    expect(note).toContain('Skill 11.7KB')
    expect(note).not.toContain('上限')
  })

  it('方法与语体同时绑时体积是两份之和', () => {
    const note = writingSkillSizeNote(context(9_000, 3_000), 'planning')
    // 9000 + 3000 字节 ≈ 11.7KB
    expect(note).toContain('Skill 11.7KB')
  })

  it('该阶段没绑任何 Skill 时报 0，不会抛出', () => {
    const empty = { writingSkills: {}, writingLanguage: 'zh-CN', uiLocale: 'zh-CN' } as unknown as WorkflowContext
    expect(writingSkillSizeNote(empty, 'planning')).toContain('Skill 0.0KB')
  })
})
