import { describe, expect, it } from 'vitest'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 用户指出「设定里面没办法用 skill」。
 *
 * 验证：绑在 `generate-field` 这一格上的 Skill，能否注入到设定页的每个单字段生成。
 * 设定页的 purpose 是 `generate-field-<kebab-case>`（如 `generate-field-supporting-characters`），
 * 而绑定的键是 `generate-field`——靠前缀匹配命中。
 */
const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '原任务正文' },
  ],
})

const context: WorkflowContext = {
  writingSkills: {
    'generate-field': {
      guidance: {
        skillId: 'user:cast-card',
        name: '角色卡',
        stage: 'planning',
        kind: 'guidance',
        source: 'user',
        writingLanguage: 'zh-CN',
        content: '这是角色卡的内容。',
        utf8Bytes: 30,
      },
    },
  },
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN',
  interfaceLocale: 'zh-CN',
} as unknown as WorkflowContext

const userContent = (result: ReturnType<typeof injectWritingSkillIntoTask>) =>
  result.task.messages.find(message => message.role === 'user')?.content ?? ''

describe('设定页能用上绑在 generate-field 上的 Skill', () => {
  it('设定页的每个单字段生成都会注入', () => {
    // 设定页「AI 生成」实际发出去的 purpose 就是这些（见 generate-field.command.ts:174）
    const purposes = [
      'generate-field-core-outline',
      'generate-field-world-setting',
      'generate-field-golden-finger',
      'generate-field-protagonist-profile',
      'generate-field-supporting-characters',
      'generate-field-global-guidance',
      'generate-field-writing-style',
      'generate-field-book-title',
      'generate-field-book-synopsis',
    ]
    for (const purpose of purposes) {
      const injected = injectWritingSkillIntoTask(task(purpose), context)
      expect(injected.skillName, `${purpose} 应该注入角色卡`).toBe('角色卡')
      expect(userContent(injected)).toContain('这是角色卡的内容。')
    }
  })

  it('不绑定时不注入任何东西', () => {
    const injected = injectWritingSkillIntoTask(task('generate-field-world-setting'), {
      writingSkills: {},
      writingLanguage: 'zh-CN',
      uiLocale: 'zh-CN',
      interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext)
    expect(userContent(injected)).toBe('原任务正文')
  })
})
