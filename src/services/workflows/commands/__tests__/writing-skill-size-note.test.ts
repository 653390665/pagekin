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
 *
 * 体积说明按**注入点**查：同一个 planning 阶段里，绑在 generate-core-seed 的 Skill
 * 不该出现在 character-architecture-manifest 的体积里。
 */
/** 绑在 character-architecture-manifest 这一格上。 */
const context = (skillBytes: number, styleBytes = 0): WorkflowContext => ({
  writingSkills: {
    'character-architecture-manifest': {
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
    const note = writingSkillSizeNote(context(29_000), 'character-architecture-manifest', task(30_000, 32_768))
    expect(note).toContain('Skill 28.3KB')
    expect(note).toContain('32.0KB')
    expect(note).toMatch(/上限 32\.0KB/)
  })

  it('没有固定上限时说清楚，而不是编一个余量', () => {
    const note = writingSkillSizeNote(context(15_000), 'character-architecture-manifest', task(20_000))
    expect(note).toContain('不设固定上限')
  })

  it('手上没有具体 task 时按传入的注入点算，仍然只报 Skill 体积', () => {
    // session 级日志拿不到 task，但必须传 purpose：不然算出来的体积和真正注入的不是同一份。
    const note = writingSkillSizeNote(context(12_000), 'character-architecture-manifest')
    expect(note).toContain('Skill 11.7KB')
    expect(note).not.toContain('上限')
  })

  it('传入的 purpose 不是这一格时算 0：体积说明必须对应真正会注入的那份', () => {
    // 绑在 character-architecture-manifest，却报 generate-core-seed 的体积——那是另一格。
    const note = writingSkillSizeNote(context(12_000), 'generate-core-seed')
    expect(note).toContain('Skill 0.0KB')
  })

  it('方法与语体同时绑时体积是两份之和', () => {
    const note = writingSkillSizeNote(context(9_000, 3_000), 'character-architecture-manifest')
    // 9000 + 3000 字节 ≈ 11.7KB
    expect(note).toContain('Skill 11.7KB')
  })

  it('该注入点没绑任何 Skill 时报 0，不会抛出', () => {
    const empty = { writingSkills: {}, writingLanguage: 'zh-CN', uiLocale: 'zh-CN' } as unknown as WorkflowContext
    expect(writingSkillSizeNote(empty, 'character-architecture-manifest')).toContain('Skill 0.0KB')
  })

  it('带后缀的 purpose 走前缀回退，体积按它实际落到的那一格算', () => {
    const note = writingSkillSizeNote(context(12_000), 'character-architecture-manifest:batch')
    expect(note).toContain('Skill 11.7KB')
  })

  it('带 applies_to 且本操作不在列的 Skill 不计入体积（它不会注入）', () => {
    const scoped = context(12_000)
    const slot = scoped.writingSkills!['character-architecture-manifest']!
    const note = writingSkillSizeNote({
      ...scoped,
      writingSkills: {
        'character-architecture-manifest': {
          guidance: { ...slot.guidance!, appliesTo: ['generate-plot-architecture'] },
        },
      },
    }, 'character-architecture-manifest')
    expect(note).toContain('Skill 0.0KB')
  })
})
