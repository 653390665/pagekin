import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 「金手指不许变强，卖点不许独立」的端到端验证。
 *
 * 这份 Skill 有个特殊之处：它管的是**格式**。
 * generate-field 只剥 thinking 标签，不清洗 Markdown——
 * 所以如果 Skill 不明确要求"只输出正文"，输出会带 `## 金手指` 标题，
 * 被原样存进设定字段。
 *
 * 所以测试除了常规断言，还要锁定"Skill 自己要求了纯正文"这件事。
 */

const ID = 'golden-finger-no-upgrade'
const DIR = path.resolve(__dirname, '../../data/prompt-skills/individual', ID)

function load() {
  const f = path.join(DIR, 'SKILL.md')
  expect(existsSync(f), `${ID} 没生成`).toBe(true)
  return parseSkillMd(readFileSync(f, 'utf8'), ID, 'user', DIR, f)!
}

const task = (): GenerationTask => ({
  purpose: 'generate-field-golden-finger',
  output: 'visible-text',
  messages: [
    { role: 'system', content: '只输出字段正文。' },
    { role: 'user', content: '生成金手指字段。' },
  ],
})

function ctx(skill = load()): WorkflowContext {
  const m = skill.writingSkill.metadata
  return {
    writingSkills: {
      'generate-field-golden-finger': {
        guidance: {
          skillId: ID, name: m.displayName ?? ID, stage: 'planning', kind: 'guidance',
          source: 'user', writingLanguage: 'zh-CN', content: skill.content,
          utf8Bytes: new TextEncoder().encode(skill.content).byteLength,
          appliesTo: m.appliesTo,
        },
      },
    },
    writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
  } as unknown as WorkflowContext
}

describe('自写方法档：金手指不许变强，卖点不许独立', () => {
  it('只声明 generate-field-golden-finger', () => {
    expect(load().writingSkill.metadata.appliesTo).toEqual(['generate-field-golden-finger'])
  })

  it('注入到金手指字段，带上两条治法', () => {
    const injected = injectWritingSkillIntoTask(task(), ctx())
    expect(injected.skillName).toBe('金手指不许变强，卖点不许独立')
    const text = injected.task.messages.find(m => m.role === 'user')?.content ?? ''
    expect(text).toContain('理解加深')
    expect(text).toContain('从能力直接推出来')
  })

  it('明确要求只输出正文（generate-field 不会替你清洗 Markdown）', () => {
    const body = load().content
    expect(body).toContain('只输出正文')
    // 并且点了名：不要 Markdown 标题
    expect(/不要写.*标题|不要 Markdown/.test(body.replace(/\s/g, ''))).toBe(true)
  })

  it('不溢出到别的字段', () => {
    for (const other of [
      'generate-field-world-setting', 'generate-field-writing-style',
      'generate-field-protagonist-profile', 'generate-field-global-guidance',
    ]) {
      const t = { ...task(), purpose: other }
      expect(injectWritingSkillIntoTask(t, ctx()).skillName, `${other} 不该注入`).toBeUndefined()
    }
  })

  it('产出形态过得了「不加功能」的检查', async () => {
    // 测的是 Skill 引导出的形态，不是模型本身：
    // 它必须明确要求三个阶段的能力描述一致。
    const body = load().content
    expect(body).toMatch(/三个阶段并排看|能力描述应该/)
  })
})
