import { describe, expect, it } from 'vitest'

import { STAGE_INJECTION_POINT, RIVAL_INJECTION_POINTS } from '../stage-injection-points'
import { resolveWritingSkillSlot } from '../../../../services/workflows/commands/base-command'
import { plotOutlinePurpose } from '../../../../shared/plot-outline-contract'
import type { FrozenWritingSkill } from '../../../../services/agent/writing-skill-bindings'

/**
 * 守：架构页「情节大纲」那一格，绑的必须是**生产实际走的注入点**。
 *
 * ## 现场
 *
 * 架构页那格原来映射 `generate-plot-architecture`，
 * 但 `executeWithinGeneration` 一进来发现是 mainOwned + 有 plotOutline，
 * 就直接转 `executeChapterOutline`（architecture.command.ts:1695-1697），
 * 那条路径发的是 `plotOutlinePurpose(n, mode)` = `plot-outline:chapter:1:normal`。
 *
 * 于是作者在架构页绑了 Skill、界面显示「用「X」」，逐章生成时却：
 *   resolveWritingSkillSlot('plot-outline:chapter:1:normal')
 *   → 找不到 generate-plot-architecture 这一格 → 绑了等于没绑，且无提示。
 *
 * 这是「界面说绑了、实际没注入」的静默失效，和续接桥那个 bug 是同一个坑。
 */

const skill = (name: string): FrozenWritingSkill => ({
  skillId: `user:${name}`,
  name,
  stage: 'planning',
  kind: 'guidance',
  source: 'user',
  writingLanguage: 'zh-CN',
  content: 'x',
  utf8Bytes: 1,
})

describe('架构页「情节大纲」绑的注入点能命中生产路径', () => {
  it('映射到 plot-outline:chapter，而不是 generate-plot-architecture', () => {
    expect(STAGE_INJECTION_POINT['arch:synopsis']).toBe('plot-outline:chapter')
  })

  it('按这个键绑定的 Skill，在逐章请求上真的会被解析到', () => {
    const purposeKey = STAGE_INJECTION_POINT['arch:synopsis']
    // 模拟「作者在架构页绑了 X」
    const writingSkills = { [purposeKey]: { guidance: skill('万字长篇大纲') } }

    // 生产主路径的三种真实 purpose
    for (const [n, mode] of [[1, 'normal'], [2, 'compact'], [40, 'normal']] as const) {
      const realPurpose = plotOutlinePurpose(n, mode)
      const resolved = resolveWritingSkillSlot(writingSkills, realPurpose)
      expect(resolved, `第 ${n} 章 ${mode} 没解析到绑定的 Skill`).toBeTruthy()
      expect(resolved!.slot.guidance?.name).toBe('万字长篇大纲')
    }
  })

  it('反向：绑在 generate-plot-architecture 上不再能命中逐章请求', () => {
    // 这正是修复前的错误绑定方式。留这条是为了让「改回去」立刻变红。
    const writingSkills = { 'generate-plot-architecture': { guidance: skill('旧绑定') } }
    expect(resolveWritingSkillSlot(writingSkills, plotOutlinePurpose(1, 'normal'))).toBeUndefined()
  })

  it('首轮整批（非 mainOwned 路径）仍能拿到绑定', () => {
    // 首轮那条路发的是 plot-outline:chapter:<n>:normal 之外的形态吗？
    // 不是：非 mainOwned 走 executeWithinGeneration 的批处理分支，
    // purpose 是 generate-plot-architecture(-batch|-resume)。
    // 那几格不在架构页这一格的管理范围内，设置页有单独两格。
    // 这里只确认：架构页这一格不会误伤它们（不会把它当自己的绑定）。
    const writingSkills = { 'plot-outline:chapter': { guidance: skill('X') } }
    const resolved = resolveWritingSkillSlot(writingSkills, 'generate-plot-architecture-batch')
    // 键是 plot-outline:chapter，purpose 是 generate-plot-architecture-batch，
    // 两者没有前缀关系，所以不该命中——各自管各自的。
    expect(resolved).toBeUndefined()
  })
})

describe('世界观与大纲的互斥提示仍然有效（键变了，关系没变）', () => {
  it('plot-outline:chapter 与 generate-world-building 互斥', () => {
    expect(RIVAL_INJECTION_POINTS['plot-outline:chapter']).toContain('generate-world-building')
    expect(RIVAL_INJECTION_POINTS['generate-world-building']).toContain('plot-outline:chapter')
  })
})
