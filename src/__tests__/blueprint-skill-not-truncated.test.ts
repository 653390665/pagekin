import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 守住「大 Skill 不被体积淘汰」这条已经实测确认的事实。
 *
 * 曾经有一版分析（以及我写给审查模型的提示词）断言：
 * 「53KB 的克苏鲁章纲超过 chapter-blueprint-directory 的预算，不可用」。
 *
 * 查代码：该注入点没有任何 promptBudget 上限。
 * 实测：51.3KB 注入后 prompt 约 12.9k tokens，25 秒返回，8 字段齐全，
 *       质量明显高于不注入的基线（10 个具体事件 + 线索 + 代价显形）。
 *
 * 所以这条测试守的是：**注入函数不会因为体积拒绝它**，
 * 也不会在拼装时把它截断。
 */

const IND = 'data/prompt-skills/individual'

function loadBigBlueprintSkill() {
  // 找一份最大的、声明了 chapter-blueprint-directory 的
  let best: { id: string; bytes: number; skill: NonNullable<ReturnType<typeof parseSkillMd>> } | null = null
  for (const e of readdirSync(IND)) {
    const dir = path.join(IND, e)
    const file = path.join(dir, 'SKILL.md')
    if (!existsSync(file)) continue
    const loaded = parseSkillMd(readFileSync(file, 'utf8'), e, 'user', dir, file)
    if (!loaded) continue
    if (!loaded.writingSkill.metadata.appliesTo?.includes('chapter-blueprint-directory')) continue
    const bytes = new TextEncoder().encode(loaded.content).byteLength
    if (!best || bytes > best.bytes) best = { id: e, bytes, skill: loaded }
  }
  return best
}

describe('大体积 Skill 不被体积淘汰', () => {
  it('存在一份 ≥30KB 且声明了章纲注入点的 Skill', () => {
    const big = loadBigBlueprintSkill()
    expect(big, '找不到大体积章纲 Skill').not.toBeNull()
    expect(big!.bytes, `${big!.id} 应该 ≥30KB`).toBeGreaterThan(30_000)
  })

  it('注入后正文完整保留，没有被截断', () => {
    const big = loadBigBlueprintSkill()!
    const skill = big.skill
    const kb = (big.bytes / 1024).toFixed(1)

    const context = {
      writingSkills: {
        'chapter-blueprint-directory': {
          guidance: {
            skillId: big.id,
            name: skill.writingSkill.metadata.displayName ?? skill.metadata.name,
            stage: 'planning',
            kind: 'guidance',
            source: 'user',
            writingLanguage: 'zh-CN',
            content: skill.content,
            utf8Bytes: big.bytes,
            appliesTo: skill.writingSkill.metadata.appliesTo,
          },
        },
      },
      writingLanguage: 'zh-CN',
      uiLocale: 'zh-CN',
      interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext

    const task: GenerationTask = {
      purpose: 'chapter-blueprint-directory',
      output: 'structured-data',
      messages: [
        { role: 'system', content: '输出 JSON。' },
        { role: 'user', content: '为第 1 章生成逐章蓝图。' },
      ],
    }

    const injected = injectWritingSkillIntoTask(task, context)
    const userText = injected.task.messages.find(m => m.role === 'user')?.content ?? ''

    // 关键断言：整份正文都在里面，不是被切了一半。
    expect(injected.skillName).toBeTruthy()
    expect(userText.length, `${kb} 的 Skill 注入后 user message 明显过短，可能被截断`)
      .toBeGreaterThan(skill.content.length)

    // 尾部也要在：如果按字符数硬切，尾部会丢。
    const tail = skill.content.trim().slice(-80)
    expect(userText.includes(tail), 'Skill 尾部丢失，说明注入时被截断了').toBe(true)
  })

  it('章纲注入点确实没有固定体积上限（不靠「刚好装得下」）', () => {
    const dir = readFileSync('src/services/workflows/commands/directory.command.ts', 'utf8')
    // 这一步不设 promptBudget.limitUtf8Bytes，只受模型上下文约束。
    expect(dir).not.toMatch(/limitUtf8Bytes/)
  })
})
