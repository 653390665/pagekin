import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import { injectWritingSkillIntoTask } from '../base-command'
import { createPromptBudgetReport } from '../../../generation/generation-harness'
import { inspectWritingSkillMarkdown } from '../../../../shared/writing-skills'
import type { WorkflowContext } from '../../../../stores/workflow-store'

/**
 * 用**磁盘上真实的那份 SKILL.md**（不是合成字符串）回答一个问题：
 * 把这份 planning Skill 绑上，`character-architecture-manifest` 那一步还能不能发出去。
 *
 * 那一步的上限是硬编码的 32 KiB（`architecture.command.ts:591` MAX_CHARACTER_STRUCTURED_CONTEXT_UTF8_BYTES），
 * 而 manifest 走的是 `callLLMWithBoundedCompletion('planning')`，不是 session 级注入，
 * 所以凡是 `applies_to` 里没把 `character-architecture-manifest` 排除掉的 planning Skill
 * 都会被整段拼进这条请求。撞上就是 `PromptBudgetExhaustedError`，不是降级。
 *
 * 参数对齐 `planning-skill-budget-collision.test.ts`：9.6 KB 作者设定是那条用例里的典型值。
 * 无 Skill、无作者的基线实测 2 502 字节；加上 9.6 KB 作者设定是 12 109 字节。
 */
const LIMIT = 32_768
const AUTHOR_SETTING_BYTES = 9_607
const ROOT = path.resolve('data/prompt-skills/individual')

function manifestTask() {
  const system = '你是小说角色身份规划器。'.repeat(60)
  const user = [
    '【身份规划上下文】',
    JSON.stringify({ premise: 'P'.repeat(200), globalGuidance: 'G'.repeat(AUTHOR_SETTING_BYTES) }),
    '【身份清单合同】',
    '只输出 {"slots":[...]}，角色数量不少于 3。',
  ].join('\n')
  return {
    purpose: 'character-architecture-manifest',
    output: 'structured-data' as const,
    messages: [
      { role: 'system' as const, content: system },
      { role: 'user' as const, content: user },
    ],
    promptBudget: { limitUtf8Bytes: LIMIT, sections: [] },
  }
}

function baselineBytes(): number {
  return createPromptBudgetReport({
    messages: manifestTask().messages,
    policy: manifestTask().promptBudget,
    contextWindowTokens: 200_000,
    reservedOutputTokens: 8192,
    modelId: 'probe',
  }).totalUtf8Bytes
}

function planningSkill(id: string) {
  const inspected = inspectWritingSkillMarkdown(fs.readFileSync(path.join(ROOT, id, 'SKILL.md'), 'utf8'))
  return {
    ...inspected,
    contentBytes: new TextEncoder().encode(inspected.content).byteLength,
  }
}

function manifestOutcome(id: string) {
  const skill = planningSkill(id)
  const context = {
    writingSkills: {
      planning: {
        guidance: {
          skillId: `user:${id}`,
          name: skill.metadata.displayName ?? id,
          stage: 'planning',
          kind: 'guidance',
          source: 'user',
          writingLanguage: 'zh-CN',
          content: skill.content,
          utf8Bytes: skill.contentBytes,
          ...(skill.metadata.appliesTo ? { appliesTo: skill.metadata.appliesTo } : {}),
        },
      },
    },
    writingLanguage: 'zh-CN',
    uiLocale: 'zh-CN',
  } as unknown as WorkflowContext
  const { task } = injectWritingSkillIntoTask(manifestTask(), context, 'planning')
  return createPromptBudgetReport({
    messages: task.messages,
    policy: task.promptBudget!,
    contextWindowTokens: 200_000,
    reservedOutputTokens: 8192,
    modelId: 'probe',
  })
}

/**
 * 存量缺陷清单：这些在修之前都是 planning、没写 applies_to、绑定后 manifest 那一步必然顶爆的。
 * 现在它们各自声明了 applies_to；本文件下半部分锁住「换成靠声明挡住之后仍然注得进自己那一步」。
 */
const USED_TO_BLOW_UP = [
  'asset-ms-beats-beats-e09b5d',            // 沐殇专用克苏鲁章纲 52.3KB
  'asset-ms-beats-beats-e09bd6',            // 沐殇专用克苏鲁细纲（父本）49.9KB
  'asset-ms-beats-beats-e09bd6-mode-main',  // 43.7KB
  'asset-ms-beats-beats-e09bd6-mode-minor', // 42.3KB
  'asset-ms-beats-beats',                   // 沐殇专用宝可梦细纲（父本）34.7KB
  'asset-ms-beats-beats-mode-main',         // 33.4KB
  'asset-ms-beats-beats-mode-minor',        // 30.3KB
  'asset-ms-outline-arch',                  // 沐殇专用克苏鲁大纲 32.1KB
  'asset-xfj-outline-arch-5741ea',          // 沐殇定制大纲 30.3KB
  'asset-ms-setting-world',                 // 沐殇专用克苏鲁世界观 27.9KB
  'asset-xfj-beats-beats-092626',           // fire定制细纲（父本）23.1KB
  'asset-ms-beats-beats-5bf860',            // 沐殇专用宝可梦章纲 20.9KB
] as const

describe('真实文件：超大 planning Skill 绑上之后 character-architecture 还能不能发', () => {
  it('先记住基线：无 Skill 时这条请求已经占了 12.1 KB，只剩约 20.2 KB 给 Skill', () => {
    const baseline = baselineBytes()
    expect(baseline).toBeGreaterThan(11_000)
    expect(baseline).toBeLessThan(13_000)
    expect(LIMIT - baseline).toBeLessThan(21_000)
  })

  it('这 12 份超大 planning Skill 全部声明了 applies_to，绑上也不顶爆 manifest', () => {
    for (const id of USED_TO_BLOW_UP) {
      const skill = planningSkill(id)
      expect(skill.metadata.appliesTo, `${id} 必须声明 applies_to`).toBeDefined()
      expect(skill.contentBytes, `${id} 仍大于 20 KB，靠声明而不是靠缩小过关`).toBeGreaterThan(20_000)
      expect(manifestOutcome(id).errorCode, `${id} 不该再顶爆 manifest`).toBe('OK')
    }
  })

  it('剩余 30 份没声明 applies_to 的 planning Skill 都在余量内，才允许「全注入」', () => {
    const index = JSON.parse(fs.readFileSync(path.resolve('data/prompt-skills/index.json'), 'utf8')) as {
      assets: { skillId?: string; variants?: string[]; name: string }[]
    }
    const roomBytes = LIMIT - baselineBytes()
    const unguarded = index.assets
      .flatMap(asset => [...(asset.skillId ? [asset.skillId] : []), ...(asset.variants ?? [])])
      .filter(id => !USED_TO_BLOW_UP.includes(id as typeof USED_TO_BLOW_UP[number]))
      .map(id => ({ id, skill: planningSkill(id) }))
      .filter(({ skill }) => skill.metadata.stage === 'planning' && !skill.metadata.appliesTo)

    expect(unguarded.length).toBeGreaterThan(20)
    for (const { id, skill } of unguarded) {
      // 不写 applies_to 就等于「每个 planning 注入点都拼进去」，所以体积必须能在 manifest 里装下。
      expect(skill.contentBytes, `${id} 没写 applies_to，${(skill.contentBytes / 1024).toFixed(1)}KB 会顶爆 manifest`)
        .toBeLessThanOrEqual(roomBytes)
      expect(manifestOutcome(id).errorCode, id).toBe('OK')
    }
  })

  it('把这些大 Skill 注到它们自己那一步，本来就装得下（那几步不设 32 KiB 固定上限）', () => {
    for (const id of ['asset-ms-beats-beats-e09b5d', 'asset-xfj-outline-arch-5741ea']) {
      const skill = planningSkill(id)
      const context = {
        writingSkills: {
          planning: {
            guidance: {
              skillId: `user:${id}`, name: id, stage: 'planning', kind: 'guidance', source: 'user',
              writingLanguage: 'zh-CN', content: skill.content, utf8Bytes: skill.contentBytes,
              appliesTo: skill.metadata.appliesTo!,
            },
          },
        },
        writingLanguage: 'zh-CN', uiLocale: 'zh-CN',
      } as unknown as WorkflowContext
      const target = skill.metadata.appliesTo![0]!
      const { task } = injectWritingSkillIntoTask({
        purpose: target,
        output: 'structured-data',
        messages: [{ role: 'user', content: '原任务正文' }],
      }, context, 'planning')
      // 注进去了才算数：不是「因为被挡住所以没事」。
      expect(new TextEncoder().encode(task.messages[0]!.content).byteLength).toBeGreaterThan(skill.contentBytes)
    }
  })

  it('有 applies_to 的大 Skill 不会被拼进 manifest，所以再大也不炸', () => {
    // 43 KB 的世界观只声明在 generate-world-building 注入。
    const world = planningSkill('asset-xfj-setting-world')
    expect(world.contentBytes).toBeGreaterThan(LIMIT)
    expect(world.metadata.appliesTo).toEqual(['generate-world-building'])
    expect(manifestOutcome('asset-xfj-setting-world').errorCode).toBe('OK')

    // 29.7 KB 的大纲只声明在 generate-plot-architecture 注入。
    const outline = planningSkill('asset-xfj-outline-arch-9bb4e5')
    expect(outline.contentBytes).toBeGreaterThan(28_000)
    expect(outline.metadata.appliesTo).toEqual(['generate-plot-architecture'])
    expect(manifestOutcome('asset-xfj-outline-arch-9bb4e5').errorCode).toBe('OK')
  })

  it('xfj-long 这一条线的 planning 份全都装得下（已实装到本机的那 12 份）', () => {
    const line = JSON.parse(fs.readFileSync(path.resolve('data/prompt-skills/index.json'), 'utf8'))
      .lines.find((entry: { id: string }) => entry.id === 'xfj-long') as { skillIds: string[] }
    const planningIds = line.skillIds.filter(id => planningSkill(id).metadata.stage === 'planning')
    expect(planningIds.length).toBeGreaterThan(5)
    for (const id of planningIds) {
      expect(manifestOutcome(id).errorCode, `${id} 不该顶爆 manifest`).toBe('OK')
    }
  })

  it('前端把「兼容」判成 true 的这一批，正是主进程会拒的那一批——两边的判据不是同一个', () => {
    // 兼容性只看 concealed-instruction / 脚本 / hook / 64 KiB，不看这条链路自己的 32 KiB。
    // 所以 52 KB 的那份在设置页里是可选的，绑上之后在角色架构那一步才炸。
    for (const id of ['asset-ms-beats-beats-e09b5d', 'asset-ms-beats-beats-e09bd6']) {
      const skill = planningSkill(id)
      expect(skill.compatible).toBe(true)
      expect(skill.contentBytes).toBeGreaterThan(LIMIT)
    }
  })
})
