import { describe, expect, it } from 'vitest'

import { freezeSkill } from '../services/agent/writing-skill-bindings'

/**
 * 冻结转换必须把 `appliesTo` / `retired` 从 **writingSkill.metadata**
 * 带到 FrozenWritingSkill 上。
 *
 * ## 现场（真 bug，已修）
 *
 * `freezeSkill` 原来读 `skill.metadata.appliesTo`，而
 * `LoadedSkill.metadata` 是 `SkillMetadata`（name/displayName/description/
 * whenToUse/version/allowedTools/userInvocable）——**没有**这两个字段。
 * 真正带它们的是 `skill.writingSkill.metadata`。
 *
 * 后果：
 *   - `applies_to` 从加进类型那天起就没生效：快照里没有它，注入侧按
 *     「没有声明 = 全注入」处理，绑在某一格的 Skill 会流到该阶段所有 purpose。
 *     而界面按 `writingSkill.metadata` 正确过滤候选——
 *     「界面说只适用这一步、实际哪步都在用」。
 *   - `retired` 同理：退役件仍注入，界面却说「现在不会注入」。
 *
 * TypeScript 不报错，因为 freezeSkill 是结构化类型、两字段都可选。
 *
 * ## 为什么不用装盘的 Skill
 *
 * 试过 `skillRegistry.loadAll()`，但 node 环境下注册表读不到用户目录，
 * 测试会「因为没有样本而静默跳过」——变异测试证明过它抓不到 bug。
 * 所以这里构造一个**与 LoadedSkill 同形**的对象，专测转换这一步：
 * 输入是 LoadedSkill（字段在 writingSkill.metadata），
 * 输出必须是 FrozenWritingSkill（字段在顶层）。
 *
 * 这仍然不是「手工拼 FrozenWritingSkill」——那种测试测的是注入侧读取，
 * 永远绿。这份测的是写入侧，改动 `freezeSkill` 才会影响它。
 */

const loadedSkill = (over: {
  metadataName?: string
  appliesTo?: readonly string[]
  retired?: boolean
  kind?: 'guidance' | 'style'
}) => ({
  metadata: {
    name: over.metadataName ?? 'probe-skill',
    displayName: '探针 Skill',
    description: 'probe',
  },
  writingSkill: {
    metadata: {
      ...(over.kind ? { kind: over.kind } : {}),
      ...(over.appliesTo ? { appliesTo: over.appliesTo } : {}),
      ...(over.retired ? { retired: true } : {}),
    },
  },
  source: 'user' as const,
  content: '正文',
  skillId: 'user:probe',
})

describe('冻结转换：appliesTo / retired 必须搬到顶层', () => {
  it('声明了 applies_to → 快照里有 appliesTo', () => {
    const frozen = freezeSkill(
      loadedSkill({ appliesTo: ['generate-world-building'] }) as never,
      'user:probe',
      'planning',
      'guidance',
      'zh-CN',
    )
    expect(frozen.appliesTo, 'applies_to 在冻结点丢了——注入侧会以为「全注入」')
      .toEqual(['generate-world-building'])
  })

  it('退役 → 快照里有 retired', () => {
    const frozen = freezeSkill(
      loadedSkill({ retired: true }) as never,
      'user:probe',
      'planning',
      'guidance',
      'zh-CN',
    )
    expect(frozen.retired, 'retired 在冻结点丢了——界面会说「不会注入」但实际还在注入').toBe(true)
  })

  it('没声明 → 不凭空造字段', () => {
    const frozen = freezeSkill(
      loadedSkill({}) as never,
      'user:probe',
      'planning',
      'guidance',
      'zh-CN',
    )
    expect(frozen.appliesTo).toBeUndefined()
    expect(frozen.retired).toBeUndefined()
  })

  it('两字段都在时互不干扰', () => {
    const frozen = freezeSkill(
      loadedSkill({ appliesTo: ['chapter-draft'], retired: true }) as never,
      'user:probe',
      'planning',
      'guidance',
      'zh-CN',
    )
    expect(frozen.appliesTo).toEqual(['chapter-draft'])
    expect(frozen.retired).toBe(true)
  })
})
