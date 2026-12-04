import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 自写方法档「全局设定按因果链推导」的端到端验证。
 *
 * 它要证明两件事：
 *   1. 只注入 generate-global-config 及其 -replacement，不溢出到别的注入点
 *   2. 注入后正文完整、且带上了「按因果链推导」这段方法
 *   3. 设置页能选到它（有 applies_to 且未退役）
 */

const ID = 'global-config-causal-chain'
const DIR = path.resolve(__dirname, '../../data/prompt-skills/individual', ID)

function load() {
  const file = path.join(DIR, 'SKILL.md')
  expect(existsSync(file), `${ID} 没生成`).toBe(true)
  const loaded = parseSkillMd(readFileSync(file, 'utf8'), ID, 'user', DIR, file)
  expect(loaded, `${ID} 注册失败`).not.toBeNull()
  return loaded!
}

const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'structured-data',
  messages: [
    { role: 'system', content: '输出 JSON。' },
    { role: 'user', content: '基于一句话脑洞扩展全局设定。' },
  ],
})

function contextFor(skill: ReturnType<typeof load>, purpose: string): WorkflowContext {
  const m = skill.writingSkill.metadata
  return {
    writingSkills: {
      [purpose]: {
        guidance: {
          skillId: ID,
          name: m.displayName ?? ID,
          stage: 'planning',
          kind: 'guidance',
          source: 'user',
          writingLanguage: 'zh-CN',
          content: skill.content,
          utf8Bytes: new TextEncoder().encode(skill.content).byteLength,
          appliesTo: m.appliesTo,
        },
      },
    },
    writingLanguage: 'zh-CN',
    uiLocale: 'zh-CN',
    interfaceLocale: 'zh-CN',
  } as unknown as WorkflowContext
}

describe('自写方法档：全局设定按因果链推导', () => {
  it('声明只覆盖 global-config 两格', () => {
    const skill = load()
    expect(skill.writingSkill.metadata.appliesTo).toEqual([
      'generate-global-config',
      'generate-global-config-replacement',
    ])
  })

  it('绑在 global-config 上会注入，且带上推导链', () => {
    const skill = load()
    const injected = injectWritingSkillIntoTask(
      task('generate-global-config'),
      contextFor(skill, 'generate-global-config'),
    )
    expect(injected.skillName).toBe('全局设定按因果链推导')
    const userText = injected.task.messages.find(m => m.role === 'user')?.content ?? ''
    expect(userText).toContain('第一层')
    expect(userText).toContain('金手指必须是这个矛盾的')
    // 全文完整，没被截断
    expect(userText.length).toBeGreaterThan(skill.content.length)
  })

  it('不溢出到其它注入点', () => {
    const skill = load()
    const ctx = contextFor(skill, 'generate-global-config')
    for (const other of ['generate-world-building', 'character-architecture-manifest', 'chapter-draft']) {
      const r = injectWritingSkillIntoTask(task(other), ctx)
      expect(r.skillName, `${other} 不该注入`).toBeUndefined()
    }
  })

  it('设置页能选到它（未退役、声明了注入点、中文可用）', () => {
    const m = load().writingSkill.metadata
    expect(m.retired).not.toBe(true)
    expect(m.supersededBy).toBeUndefined()
    expect(m.language).toBe('zh-CN')
    expect(m.appliesTo?.length).toBeGreaterThan(0)
    expect(m.kind).toBe('guidance')
  })
})
