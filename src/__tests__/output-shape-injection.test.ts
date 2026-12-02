import { describe, expect, it } from 'vitest'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 桥接必须真的拼进 user message，而不是只存在于 module 里。
 *
 * 这条测的是接线：Skill 内容 + 输出形状说明都要出现在同一个 user message 里，
 * 且顺序是「Skill 正文 → 输出形状」。
 */
const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'structured-data',
  messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '原任务正文' },
  ],
})

function contextWith(purpose: string, content: string): WorkflowContext {
  return {
    writingSkills: {
      [purpose]: {
        guidance: {
          skillId: 'user:beats-skill',
          name: '章纲 Skill',
          stage: 'planning',
          kind: 'guidance',
          source: 'user',
          writingLanguage: 'zh-CN',
          content,
          utf8Bytes: new TextEncoder().encode(content).byteLength,
        },
      },
    },
    writingLanguage: 'zh-CN',
    uiLocale: 'zh-CN',
    interfaceLocale: 'zh-CN',
  } as unknown as WorkflowContext
}

const userContent = (result: ReturnType<typeof injectWritingSkillIntoTask>) =>
  result.task.messages.find(message => message.role === 'user')?.content ?? ''

describe('注入层：输出形状桥接', () => {
  it('章纲那一步：Skill 正文之后追加 JSON 输出说明', () => {
    const skillBody = '【标准输出结构】\n一、场景清单\n二、剧情点拆解\n六、结尾钩子设计'
    const injected = injectWritingSkillIntoTask(
      task('chapter-blueprint-directory'),
      contextWith('chapter-blueprint-directory', skillBody),
    )
    const content = userContent(injected)

    // Skill 的方法论原样保留。
    expect(content).toContain('一、场景清单')
    // 输出说明也在，并且在后面（后读到的指令更容易被遵守）。
    const skillAt = content.indexOf('一、场景清单')
    const bridgeAt = content.indexOf('优先级高于上面任何模板')
    expect(bridgeAt).toBeGreaterThan(skillAt)
    // 必需字段名都在。
    for (const field of ['keyEvents', 'purpose', 'suspenseHook', 'characters', 'title', 'role', 'relationships']) {
      expect(content, `缺字段 ${field}`).toContain(field)
    }
  })

  it('正文那一步：不加输出说明', () => {
    const injected = injectWritingSkillIntoTask(
      task('chapter-draft'),
      contextWith('chapter-draft', '写正文的方法。'),
    )
    const content = userContent(injected)
    expect(content).toContain('写正文的方法。')
    expect(content).not.toContain('优先级高于上面任何模板')
  })

  it('没绑 Skill 时不产生任何内容', () => {
    const injected = injectWritingSkillIntoTask(task('chapter-blueprint-directory'), {
      writingSkills: {},
      writingLanguage: 'zh-CN',
      uiLocale: 'zh-CN',
      interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext)
    expect(userContent(injected)).toBe('原任务正文')
  })
})
