import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 角色卡绑定在哪儿才能用上。
 *
 * 背景：角色卡产出十几栏完整档案。
 *   - `character-architecture-details` 只收 7 个短字段（每字段约 120 字）→ 装不下
 *   - `generate-field` 覆盖 9 个字段，整格绑会让 10.6KB 的卡注入到「书名」那种短字段
 *   - `generate-field-supporting-characters` 只覆盖「配角与人设补充」——
 *     唯一一个无长度上限的自由文本字段，正好放档案
 *
 * 所以角色卡声明的是第三格。
 */
const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '原任务正文' },
  ],
})

/** 从真实 SKILL.md 读一份角色卡，用它的真实 applies_to */
const realCastAppliesTo = (() => {
  const raw = readFileSync('data/prompt-skills/individual/asset-ms-setting-state/SKILL.md', 'utf8')
  const frontmatter = raw.split(/^---$/m)[1] ?? ''
  const line = (frontmatter.match(/^applies_to: \[(.*)\]$/m) ?? [])[1] ?? ''
  return line.split(',').map(entry => entry.trim()).filter(Boolean)
})()

const contextAt = (purpose: string): WorkflowContext => ({
  writingSkills: {
    [purpose]: {
      guidance: {
        skillId: 'user:cast-card',
        name: '配角信息卡',
        stage: 'planning',
        kind: 'guidance',
        source: 'user',
        writingLanguage: 'zh-CN',
        content: '角色卡内容。',
        utf8Bytes: 20,
        appliesTo: realCastAppliesTo,
      },
    },
  },
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN',
  interfaceLocale: 'zh-CN',
} as unknown as WorkflowContext)

const skippedNames = (result: ReturnType<typeof injectWritingSkillIntoTask>) =>
  result.skipped?.map(entry => entry.name) ?? []

describe('角色卡统一绑定在「角色详情（character-architecture-details）」那一格', () => {
  it('它的 applies_to 指向 character-architecture-details', () => {
    expect(realCastAppliesTo).toEqual(['character-architecture-details'])
  })

  it('绑在这一格，生成角色详情时直接注入', () => {
    const result = injectWritingSkillIntoTask(
      task('character-architecture-details'),
      contextAt('character-architecture-details'),
    )
    expect(result.skillName).toBe('配角信息卡')
    expect(skippedNames(result)).toEqual([])
  })

  it('重算无关字段时跳过，不浪费时间也不干扰任务', () => {
    for (const purpose of ['generate-field-book-title', 'generate-field-world-setting']) {
      const result = injectWritingSkillIntoTask(task(purpose), contextAt('character-architecture-details'))
      expect(result.skillName, `${purpose} 不该注入角色卡`).toBeUndefined()
    }
  })

  it('不再声明 generate-field-supporting-characters，所以设定页字段不再拿到它', () => {
    const result = injectWritingSkillIntoTask(
      task('generate-field-supporting-characters'),
      contextAt('generate-field-supporting-characters'),
    )
    expect(result.skillName).toBeUndefined()
  })
})
