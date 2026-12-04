import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import { injectWritingSkillIntoTask } from '../base-command'
import { createPromptBudgetReport } from '../../../generation/generation-harness'
import { inspectWritingSkillMarkdown } from '../../../../shared/writing-skills'
import type { WorkflowContext } from '../../../../stores/workflow-store'

/**
 * 用**磁盘上真实的那份 SKILL.md**（不是合成字符串）回答一个问题：
 * 把这份 Skill 绑在 `character-architecture-manifest` 那一格上，那一步还能不能发出去。
 *
 * 那一步的上限是硬编码的 32 KiB（`architecture.command.ts:591` MAX_CHARACTER_STRUCTURED_CONTEXT_UTF8_BYTES），
 * 而 manifest 走的是 `callLLMWithBoundedCompletion(...)`，不是 session 级注入。
 *
 * 现在有两层保护，这里两层都测：
 *   1. 绑定是一注入点一格——不绑在 manifest 那一格，它根本查不到这份 Skill；
 *   2. 绑错了格时，`applies_to` 仍按声明挡住它。
 * 撞上就是 `PromptBudgetExhaustedError`，不是降级。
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

/** 作者把这份 Skill **绑在 manifest 那一格**（最坏情况：绑定本身没挡住）。 */
const contextBoundToManifest = (id: string) => contextBoundTo('character-architecture-manifest', id)

/** 作者把这份 Skill 绑在**它自己声明的那一格**（设置页推荐的绑法）。 */
function contextBoundToOwnPoint(id: string): WorkflowContext {
  return contextBoundTo(planningSkill(id).metadata.appliesTo?.[0] ?? 'character-architecture-manifest', id)
}

/** 绑在指定的那一格上。 */
function contextBoundTo(purpose: string, id: string): WorkflowContext {
  const skill = planningSkill(id)
  return {
    writingSkills: {
      [purpose]: {
        guidance: {
          skillId: `user:${id}`,
          name: skill.metadata.displayName ?? id,
          stage: skill.metadata.stage ?? 'planning',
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
}

function outcomeOf(context: WorkflowContext) {
  const { task } = injectWritingSkillIntoTask(manifestTask(), context)
  return createPromptBudgetReport({
    messages: task.messages,
    policy: task.promptBudget!,
    contextWindowTokens: 200_000,
    reservedOutputTokens: 8192,
    modelId: 'probe',
  })
}

/** 绑在 manifest 那一格时的最坏体积。 */
const manifestOutcome = (id: string) => outcomeOf(contextBoundToManifest(id))
/** 绑在它自己那一格时，manifest 这一步收到的请求（应该什么都没拼）。 */
const manifestOutcomeFromOwnPoint = (id: string) => outcomeOf(contextBoundToOwnPoint(id))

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

describe('真实文件：超大规划 Skill 绑上之后 character-architecture 还能不能发', () => {
  it('先记住基线：无 Skill 时这条请求已经占了 12.1 KB，只剩约 20.2 KB 给 Skill', () => {
    const baseline = baselineBytes()
    expect(baseline).toBeGreaterThan(11_000)
    expect(baseline).toBeLessThan(13_000)
    expect(LIMIT - baseline).toBeLessThan(21_000)
  })

  it('这 12 份超大规划 Skill 全部声明了 applies_to，即使被绑到 manifest 那格也不顶爆', () => {
    for (const id of USED_TO_BLOW_UP) {
      const skill = planningSkill(id)
      expect(skill.metadata.appliesTo, `${id} 必须声明 applies_to`).toBeDefined()
      expect(skill.contentBytes, `${id} 仍大于 20 KB，靠声明而不是靠缩小过关`).toBeGreaterThan(20_000)
      expect(manifestOutcome(id).errorCode, `${id} 不该再顶爆 manifest`).toBe('OK')
      // 绑在它自己那一格时，manifest 这一步压根收不到它。
      expect(manifestOutcomeFromOwnPoint(id).errorCode, `${id} 绑对了格也不该顶爆 manifest`).toBe('OK')
    }
  })

  it('planning 阶段不存在「可用却没声明 applies_to」的 Skill：全注入的规划 Skill 已经清零', () => {
    const index = JSON.parse(fs.readFileSync(path.resolve('data/prompt-skills/index.json'), 'utf8')) as {
      assets: { skillId?: string; variants?: string[]; name: string }[]
      variants: { id: string }[]
    }
    const unguarded = [
      ...index.assets.flatMap(asset => [...(asset.skillId ? [asset.skillId] : []), ...(asset.variants ?? [])]),
      ...index.variants.map(variant => variant.id),
    ]
      .map(id => ({ id, skill: planningSkill(id) }))
      // 退役的不在讨论范围：它们不写 applies_to 是**结论**（没有正确的注入点），
      // 不是漏网。这里要抓的是「本该能用、却靠兜底全注入」的那种。
      //
      // 被拆分取代的父本同理：它们已被 `superseded_by` 指向具体分支，
      // 界面不列、也绑不上，不写声明是**结论**而不是漏网。
      .filter(({ skill }) => skill.metadata.stage === 'planning'
        && !skill.metadata.appliesTo
        && !skill.metadata.retired
        && !skill.metadata.supersededBy)

    // 这条从「体积刚好装得下」升级成「不该再有全注入的规划 Skill」：
    // 体积余量是巧合，声明才是约束。原先漏网的「短篇拆文仿写」已改归 drafting。
    // 形状对不上的一律标 retired，其余都声明了 applies_to；两个数量都会随资产增减，
    // 所以这里不写死数字——写死了每加一份 Skill 就要回来改一次注释。
    expect(unguarded.map(entry => entry.id)).toEqual([])
  })

  it('把这些大 Skill 注到它们自己那一步，本来就装得下（那几步不设 32 KiB 固定上限）', () => {
    for (const id of ['asset-ms-beats-beats-e09b5d', 'asset-xfj-outline-arch-5741ea']) {
      const skill = planningSkill(id)
      const context = contextBoundToOwnPoint(id)
      const target = skill.metadata.appliesTo![0]!
      const { task } = injectWritingSkillIntoTask({
        purpose: target,
        output: 'structured-data',
        messages: [{ role: 'user', content: '原任务正文' }],
      }, context)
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

    // 29.7 KB 的大纲只声明在情节大纲（含续写）注入。
    const outline = planningSkill('asset-xfj-outline-arch-9bb4e5')
    expect(outline.contentBytes).toBeGreaterThan(28_000)
    expect(outline.metadata.appliesTo).toEqual(['generate-plot-architecture', 'plot-outline:chapter'])
    expect(manifestOutcome('asset-xfj-outline-arch-9bb4e5').errorCode).toBe('OK')
  })

  it('大纲 Skill 也声明了 plot-outline:chapter：续写那一步同样装得下', () => {
    // 17 个注入点里的 plot-outline:chapter 是续写专用：`plot-outline:chapter:<n>:normal|compact`。
    // 绑在续写这一格上，带冒号后缀的 purpose 必须命中。
    const outline = planningSkill('asset-xfj-outline-arch-9bb4e5')
    expect(outline.metadata.appliesTo).toContain('plot-outline:chapter')
    for (const purpose of ['plot-outline:chapter:1:normal', 'plot-outline:chapter:2:compact']) {
      const { task } = injectWritingSkillIntoTask({
        purpose,
        output: 'visible-text',
        messages: [{ role: 'user', content: '写大纲。' }],
      }, contextBoundTo('plot-outline:chapter', 'asset-xfj-outline-arch-9bb4e5'))
      expect(task.messages[0]!.content, purpose).toContain(outline.content.slice(0, 40))
    }
    // 情节大纲那一格仍然注得进去。
    const { task: main } = injectWritingSkillIntoTask({
      purpose: 'generate-plot-architecture',
      output: 'visible-text',
      messages: [{ role: 'user', content: '写大纲。' }],
    }, contextBoundTo('generate-plot-architecture', 'asset-xfj-outline-arch-9bb4e5'))
    expect(main.messages[0]!.content).toContain(outline.content.slice(0, 40))
  })

  it('xfj-long 这一条线的规划份全都装得下（已实装到本机的那批）', () => {
    const line = JSON.parse(fs.readFileSync(path.resolve('data/prompt-skills/index.json'), 'utf8'))
      .lines.find((entry: { id: string }) => entry.id === 'xfj-long') as { skillIds: string[] }
    const planningIds = line.skillIds.filter(id => planningSkill(id).metadata.stage === 'planning')
    expect(planningIds.length).toBeGreaterThan(5)
    for (const id of planningIds) {
      expect(manifestOutcome(id).errorCode, `${id} 不该顶爆 manifest`).toBe('OK')
      expect(manifestOutcomeFromOwnPoint(id).errorCode, `${id} 绑对了格也不该顶爆 manifest`).toBe('OK')
    }
  })

  it('前端把「兼容」判成 true 的这一批，正是主进程会拒的那一批——两边的判据不是同一个', () => {
    // 兼容性只看 concealed-instruction / 脚本 / hook / 64 KiB，不看这条链路自己的 32 KiB。
    // 所以 52 KB 的那份在设置页里是可选的；绑错了格才会在角色架构那一步炸。
    for (const id of ['asset-ms-beats-beats-e09b5d', 'asset-ms-beats-beats-e09bd6']) {
      const skill = planningSkill(id)
      expect(skill.compatible).toBe(true)
      expect(skill.contentBytes).toBeGreaterThan(LIMIT)
    }
  })
})
