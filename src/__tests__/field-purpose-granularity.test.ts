import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import { WRITING_SKILL_PURPOSES, writingSkillPurposeMatches } from '../shared/writing-skills'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 守「字段级注入点细分」这件事，以及它和粗粒度绑定的兼容。
 *
 * 背景：`generate-field` 原来一格覆盖 9 个字段，导致
 * 「文风」和「写作要求」只能共用一份方法档——而它们需要的东西完全不同。
 * 现在拆成 6 个细分注入点（+ supporting-characters）。
 *
 * 两条必须同时成立：
 *   1. 细分注入点存在，且是合法的 applies_to 取值
 *   2. 旧绑定（绑在粗粒度 `generate-field` 上）仍然生效——
 *      前缀规则保证 `generate-field` 命中 `generate-field-writing-style`
 */

const ID = 'writing-style-executable-rules'
const DIR = path.resolve(__dirname, '../../data/prompt-skills/individual', ID)

const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: '只输出字段正文。' },
    { role: 'user', content: '生成文风字段。' },
  ],
})

function ctxWith(bindingKey: string, content: string, appliesTo?: readonly string[]): WorkflowContext {
  return {
    writingSkills: {
      [bindingKey]: {
        guidance: {
          skillId: ID, name: '文风写成能照做的规矩', stage: 'planning', kind: 'guidance',
          source: 'user', writingLanguage: 'zh-CN', content, utf8Bytes: content.length,
          ...(appliesTo ? { appliesTo } : {}),
        },
      },
    },
    writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
  } as unknown as WorkflowContext
}

describe('字段级注入点', () => {
  it('五个字段各有独立注入点，且都是合法取值', () => {
    for (const purpose of [
      'generate-field-protagonist-profile', 'generate-field-world-setting',
      'generate-field-golden-finger', 'generate-field-writing-style',
      'generate-field-global-guidance',
    ]) {
      expect(WRITING_SKILL_PURPOSES, `${purpose} 不在清单里`).toContain(purpose as never)
      // 与真实调用形式一致（连字符），不是 FIELD_OPERATIONS 的冒号形式
      expect(writingSkillPurposeMatches(purpose, purpose)).toBe(true)
    }
  })

  it('绑在细分格上，只注入那一个字段', () => {
    const ctx = ctxWith('generate-field-writing-style', '规矩正文。')
    expect(injectWritingSkillIntoTask(task('generate-field-writing-style'), ctx).skillName).toBeTruthy()
    // 别的字段不该拿到它
    expect(injectWritingSkillIntoTask(task('generate-field-global-guidance'), ctx).skillName).toBeUndefined()
    expect(injectWritingSkillIntoTask(task('generate-field-world-setting'), ctx).skillName).toBeUndefined()
  })

  it('旧的粗粒度绑定仍然生效（前缀规则）', () => {
    // 老项目绑在 generate-field 上的 Skill，加细分后不该突然失效。
    const ctx = ctxWith('generate-field', '旧绑定正文。')
    for (const purpose of [
      'generate-field-writing-style', 'generate-field-world-setting',
      'generate-field-global-guidance',
    ]) {
      expect(injectWritingSkillIntoTask(task(purpose), ctx).skillName, `${purpose} 丢了旧绑定`).toBeTruthy()
    }
  })

  it('自写文风方法档只声明 generate-field-writing-style', () => {
    const file = path.join(DIR, 'SKILL.md')
    expect(existsSync(file), `${ID} 没生成`).toBe(true)
    const loaded = parseSkillMd(readFileSync(file, 'utf8'), ID, 'user', DIR, file)
    expect(loaded?.writingSkill.metadata.appliesTo).toEqual(['generate-field-writing-style'])
  })

  it('注入到文风字段时带上"可执行规矩"的方法', () => {
    const file = path.join(DIR, 'SKILL.md')
    const loaded = parseSkillMd(readFileSync(file, 'utf8'), ID, 'user', DIR, file)!
    const ctx = ctxWith('generate-field-writing-style', loaded.content, loaded.writingSkill.metadata.appliesTo)
    const injected = injectWritingSkillIntoTask(task('generate-field-writing-style'), ctx)
    const userText = injected.task.messages.find(m => m.role === 'user')?.content ?? ''
    expect(userText).toContain('能判定对错')
    expect(userText).toContain('给数量，不给程度')
    expect(userText).toContain('视为破设定')
  })
})
