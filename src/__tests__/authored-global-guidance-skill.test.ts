import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import {
  GENERATED_GLOBAL_GUIDANCE_MAX_CHARS,
  isGeneratedGlobalGuidanceValid,
} from '../services/workflows/novel-config-expansion'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 「写作要求只写这本书的规矩」的端到端验证。
 *
 * 除了「注入生效」之外，还要守一件容易忽略的事：
 * **Skill 注入后，输出仍必须过得了 4–8 条 / ≤600 字 的硬校验。**
 *
 * 那条校验会拒绝不合规的输出并触发一次重写——
 * 如果 Skill 让模型倾向于写长，就会反复触发替代请求，白烧 token。
 */

const ID = 'global-guidance-this-book-only'
const DIR = path.resolve(__dirname, '../../data/prompt-skills/individual', ID)

function load() {
  const f = path.join(DIR, 'SKILL.md')
  expect(existsSync(f), `${ID} 没生成`).toBe(true)
  return parseSkillMd(readFileSync(f, 'utf8'), ID, 'user', DIR, f)!
}

const task = (): GenerationTask => ({
  purpose: 'generate-field-global-guidance',
  output: 'visible-text',
  messages: [
    { role: 'system', content: '只输出规则正文。' },
    { role: 'user', content: '写 4–8 条全局写作要求，不超 600 字。' },
  ],
})

function ctx(skill = load()): WorkflowContext {
  const m = skill.writingSkill.metadata
  return {
    writingSkills: {
      'generate-field-global-guidance': {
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

describe('自写方法档：写作要求只写这本书的规矩', () => {
  it('只声明 generate-field-global-guidance', () => {
    expect(load().writingSkill.metadata.appliesTo).toEqual(['generate-field-global-guidance'])
  })

  it('绑在这一格会注入，带上「换成本书特例」的方法', () => {
    const injected = injectWritingSkillIntoTask(task(), ctx())
    expect(injected.skillName).toBe('写作要求只写这本书的规矩')
    const text = injected.task.messages.find(m => m.role === 'user')?.content ?? ''
    expect(text).toContain('通用版')
    expect(text).toContain('违反长什么样')
    expect(text).toContain('第 200 章')
  })

  it('不溢出到别的字段', () => {
    for (const other of [
      'generate-field-writing-style', 'generate-field-world-setting',
      'generate-field-protagonist-profile', 'generate-field-golden-finger',
    ]) {
      const t = { ...task(), purpose: other }
      expect(injectWritingSkillIntoTask(t, ctx()).skillName, `${other} 不该注入`).toBeUndefined()
    }
  })

  it('注入后，模型按合同写出的样子仍然过得了硬校验', () => {
    // 这不是在测模型，是在测「这份 Skill 引导的写法是否落在合同内」。
    // 取 Skill 正文里示范的那种形态：4–8 条、每条带违规判据、总长 ≤600。
    const sample = [
      '每次救人前必须出现一次可读的代价算式：剩余寿命减去扣减天数，对比妹妹化疗缺口。直接冲上去救算违规。',
      '倒计时数字不许当装饰，每次出现都要让读者能反推出折损，且后文必须兑现。只写数字在跳动算违规。',
      '每起死亡阴谋都挂在具体排期物上（保险生效日、火化号、配送时间戳）。只写背后有组织算违规。',
      '能力永不升级，只允许理解加深；出现新招式算违规。',
      '妹妹的化疗日程每卷至少与一次救人窗口撞车，逼出二选一；让她长期占病房不占戏份算违规。',
    ].join('\n')

    expect(isGeneratedGlobalGuidanceValid(sample), '这份 Skill 引导出的形态过不了 4–8 条/≤600 字校验').toBe(true)
    expect(Array.from(sample).length).toBeLessThanOrEqual(GENERATED_GLOBAL_GUIDANCE_MAX_CHARS)
  })

  it('校验确实会拒绝凑数写法（守 4 条下限）', () => {
    const tooFew = '注意节奏。\n把握人物。\n要有爽点。'
    expect(isGeneratedGlobalGuidanceValid(tooFew)).toBe(false)
  })
})
