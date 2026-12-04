import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 「世界观要能制造冲突」的端到端验证。
 *
 * 这份 Skill 有一个别的没有的风险：**它可能把设定字段写成小说**。
 * 第一版就翻过车——示例用了叙事句，输出直接变成了场景描写。
 *
 * 所以除了常规断言，还要锁一条：
 * Skill 自己的正文里，不能出现会诱导模型写场景的叙事范例。
 */

const ID = 'world-setting-conflict-generator'
const DIR = path.resolve(__dirname, '../../data/prompt-skills/individual', ID)

function load() {
  const f = path.join(DIR, 'SKILL.md')
  expect(existsSync(f), `${ID} 没生成`).toBe(true)
  return parseSkillMd(readFileSync(f, 'utf8'), ID, 'user', DIR, f)!
}

const task = (): GenerationTask => ({
  purpose: 'generate-field-world-setting',
  output: 'visible-text',
  messages: [
    { role: 'system', content: '只输出字段正文。' },
    { role: 'user', content: '生成世界观设定。' },
  ],
})

function ctx(skill = load()): WorkflowContext {
  const m = skill.writingSkill.metadata
  return {
    writingSkills: {
      'generate-field-world-setting': {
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

describe('自写方法档：世界观要能制造冲突', () => {
  it('只声明 generate-field-world-setting（不是架构级的 generate-world-building）', () => {
    // 两个注入点同名不同职能：字段级是"重算这一个字段"，
    // 架构级是"生成完整的一节"。这份只服务前者。
    expect(load().writingSkill.metadata.appliesTo).toEqual(['generate-field-world-setting'])
  })

  it('绑在字段级世界观会注入，绑在架构级不会', () => {
    const skill = load()
    const c = ctx(skill)
    expect(injectWritingSkillIntoTask(task(), c).skillName).toBeTruthy()

    const arch = { ...task(), purpose: 'generate-world-building' }
    expect(injectWritingSkillIntoTask(arch, c).skillName).toBeUndefined()
  })

  it('正文里带上三条核心方法', () => {
    const injected = injectWritingSkillIntoTask(task(), ctx())
    const text = injected.task.messages.find(m => m.role === 'user')?.content ?? ''
    expect(text).toContain('分出两边')
    expect(text).toContain('逼出一个选择')
    expect(text).toContain('规则要留一条缝')
  })

  it('明确禁止写成剧情梗概（这条最容易丢）', () => {
    const body = load().content
    expect(body).toContain('不是场景')
    expect(body).toContain('不要写成剧情梗概')
  })

  it('Skill 正文不含叙事范例（防止把设定字段写成小说）', () => {
    // 第一版的教训：示例里写了「他转身下楼」「殡仪馆的车」，
    // 模型照着范例产出了场景，而不是设定条目。
    //
    // 注意判据要准：中文引号在这里用来标注**设定示例**（「寿命是有限」），
    // 不是人物对话。真正的叙事信号是「有人在做事 / 有人在说话」，
    // 所以不能靠「有引号」判断，要看引号前面是不是说话动词。
    const body = load().content
    const narrative = [
      [/他(转身|推开|走下楼|掏出|爬上|看见.{0,6}后)/, '主角动作描写'],
      [/(说|问|喊道|答道)[：:]\s*[「"]/, '人物对话'],
      [/\d{2}:\d{2}:\d{2}/, '精确倒计时场景'],
      [/(深夜|凌晨|第二天|那天傍晚)[，,]/, '时间推进'],
    ] as const
    for (const [pattern, label] of narrative) {
      expect(pattern.test(body), `正文出现${label}，会诱导模型写场景`).toBe(false)
    }
  })
})
