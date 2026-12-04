import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 「主角的软肋要正好是能力的代价」的端到端验证。
 *
 * 这份 Skill 的核心是一句可判定的检验：
 * **把金手指抽掉，他的弱点还成立吗？**
 * 还成立，说明弱点是贴上去的，不是长出来的。
 *
 * 所以除了常规断言，还要锁住 Skill 自己写着这句检验——
 * 那是它区别于「写得更细」的唯一理由。
 */

const ID = 'protagonist-weakness-is-the-cost'
const DIR = path.resolve(__dirname, '../../data/prompt-skills/individual', ID)

function load() {
  const f = path.join(DIR, 'SKILL.md')
  expect(existsSync(f), `${ID} 没生成`).toBe(true)
  return parseSkillMd(readFileSync(f, 'utf8'), ID, 'user', DIR, f)!
}

const task = (): GenerationTask => ({
  purpose: 'generate-field-protagonist-profile',
  output: 'visible-text',
  messages: [
    { role: 'system', content: '只输出字段正文。' },
    { role: 'user', content: '生成主角人设。' },
  ],
})

function ctx(skill = load()): WorkflowContext {
  const m = skill.writingSkill.metadata
  return {
    writingSkills: {
      'generate-field-protagonist-profile': {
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

describe('自写方法档：主角的软肋要正好是能力的代价', () => {
  it('只声明 generate-field-protagonist-profile', () => {
    expect(load().writingSkill.metadata.appliesTo).toEqual(['generate-field-protagonist-profile'])
  })

  it('注入时带上四件事：目标可拒绝、渴望撞车、弱点同源、成长只写认知', () => {
    const injected = injectWritingSkillIntoTask(task(), ctx())
    expect(injected.skillName).toBe('主角的软肋要正好是能力的代价')
    const text = injected.task.messages.find(m => m.role === 'user')?.content ?? ''
    expect(text).toContain('能被拒绝')
    expect(text).toContain('正面撞车')
    expect(text).toContain('同一个东西')
    expect(text).toContain('认知怎么变')
  })

  it('写着那句可判定的检验（抽掉金手指，弱点还成立吗）', () => {
    const body = load().content
    expect(body).toContain('把金手指抽掉')
    expect(body).toContain('还成立')
  })

  it('不溢出到别的字段', () => {
    for (const other of [
      'generate-field-world-setting', 'generate-field-golden-finger',
      'generate-field-writing-style', 'generate-field-global-guidance',
    ]) {
      const t = { ...task(), purpose: other }
      expect(injectWritingSkillIntoTask(t, ctx()).skillName, `${other} 不该注入`).toBeUndefined()
    }
  })
})
