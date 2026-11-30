import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 全链路实跑：全部 SKILL.md 从磁盘到提示词，每一段都过一遍。
 * 份数由 index.json 推出（资产 + 拆分分支 + 自写风格档），不写死。
 *
 * 用的是运行时自己的函数，不是测试夹具：
 *   ② 注册  parseSkillMd        —— skill-registry 扫目录时用的同一个
 *   ⑤ 注入  injectWritingSkillIntoTask —— base-command 拼提示词时用的同一个
 *
 * 断言的是「没有浪费」的四个可检查面：
 *   1. 装进去的每一份都能注册上（不会被 name 白名单静默丢弃）
 *   2. 装进去的每一份都兼容（不与运行时要求冲突）
 *   3. 每条产品线的每个 Skill，都能被某个注入点真正注入（不是躺着）
 *   4. 没有绑定却永远注入不到的 Skill（那就是白装）
 */
const ROOT = path.resolve(__dirname, '../../data/prompt-skills')
const INDIVIDUAL = path.join(ROOT, 'individual')
const index = JSON.parse(readFileSync(path.join(ROOT, 'index.json'), 'utf8'))
/** 账本里的全部文件：资产 + 拆分分支 + 自写风格档。用推导，不写死数字。 */
const ALL_SKILL_IDS: string[] = [
  ...index.assets.map((a: { skillId?: string }) => a.skillId),
  ...index.variants.map((v: { id: string }) => v.id),
  ...((index.styleSkills ?? []) as { skillId: string }[]).map(s => s.skillId),
].filter(Boolean) as string[]

function readdirSyncSafe(): string[] {
  return readdirSync(INDIVIDUAL).filter(name => existsSync(path.join(INDIVIDUAL, name, 'SKILL.md')))
}

/** 直接读账本里的 SKILL.md，用注册函数读回来（不复制文件：注册只看内容与名字）。 */
function registerAll(skillIds: readonly string[]) {
  const skills = new Map<string, ReturnType<typeof parseSkillMd>>()
  for (const skillId of skillIds) {
    const dir = path.join(INDIVIDUAL, skillId)
    const file = path.join(dir, 'SKILL.md')
    const raw = readFileSync(file, 'utf8')
    const loaded = parseSkillMd(raw, skillId, 'user', dir, file)
    if (loaded) skills.set(skillId, loaded)
  }
  return skills
}

type Loaded = NonNullable<ReturnType<typeof parseSkillMd>>

function frozenOf(skillId: string, skill: Loaded, stage: string, kind: 'guidance' | 'style') {
  return Object.freeze({
    skillId,
    name: skill.writingSkill.metadata.displayName ?? skill.metadata.name,
    stage,
    kind,
    source: 'user' as const,
    writingLanguage: 'zh-CN' as const,
    content: skill.content,
    utf8Bytes: new TextEncoder().encode(skill.content).byteLength,
    ...(skill.writingSkill.metadata.appliesTo ? { appliesTo: skill.writingSkill.metadata.appliesTo } : {}),
  })
}

const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '原任务正文' },
  ],
})

const INJECTION_POINTS = Object.keys(index.injectionPoints) as string[]

describe('全链路：122 份 SKILL.md 从磁盘到提示词', () => {
  it('① 磁盘上每个账本条目都有一份 SKILL.md，没有孤儿目录', () => {
    const onDisk = readdirSyncSafe()
    expect(new Set(onDisk)).toEqual(new Set(ALL_SKILL_IDS))
    // 数字由账本推出来：加一条线、多一份自写风格档，这里不会假红。
    expect(onDisk).toHaveLength(ALL_SKILL_IDS.length)
    expect(onDisk).toHaveLength(index.totals.files)
  })

  it('② 全部能过注册：没有一份被 name 白名单静默丢弃', () => {
    const registered = registerAll(ALL_SKILL_IDS)
    // parseSkillMd 在 name 不合法时 return null —— 静默丢弃，界面上看不见。
    expect(registered.size, `丢了 ${ALL_SKILL_IDS.length - registered.size} 份`).toBe(ALL_SKILL_IDS.length)
  })

  it('③ 全部兼容，且 stage/kind 与账本一致', () => {
    const registered = registerAll(ALL_SKILL_IDS)
    const incompatible = [...registered.entries()]
      .filter(([, skill]) => !skill!.writingSkill.compatible)
      .map(([id, skill]) => `${id}: ${skill!.writingSkill.reasons.join(',')}`)
    expect(incompatible).toEqual([])

    const mismatched = [...registered.entries()].flatMap(([id, skill]) => {
      const ledger = index.assets.find((a: { skillId?: string }) => a.skillId === id)
        ?? index.variants.find((v: { id: string }) => v.id === id)
        ?? (index.styleSkills ?? []).find((s: { skillId: string }) => s.skillId === id)
      if (!ledger) return [`${id} 不在账本里`]
      const declaredStage = skill!.writingSkill.metadata.stage
      const declaredKind = skill!.writingSkill.metadata.kind ?? 'guidance'
      return declaredStage === ledger.stage && declaredKind === ledger.kind
        ? []
        : [`${id} 账本 ${ledger.stage}/${ledger.kind}，文件里是 ${declaredStage}/${declaredKind}`]
    })
    expect(mismatched).toEqual([])
  })

  it('④ 分类表（产品线内 / 父本 / 散件）恰好覆盖全部文件，且父本都标了 superseded_by', () => {
    const inLines = new Set(index.lines.flatMap((line: { skillIds: string[] }) => line.skillIds))
    const parents = index.parents as { skillId: string; variants: string[] }[]
    const loose = index.loose as { skillId: string }[]

    // 三个分类之和必须等于磁盘上的全部文件——任何一个不进这三类，
    // 就是「装了但 --line 装不到、界面上也不知该怎么用」。
    expect(new Set([...inLines, ...parents.map(p => p.skillId), ...loose.map(l => l.skillId)]).size)
      .toBe(ALL_SKILL_IDS.length)
    expect(inLines.size + parents.length + loose.length).toBe(ALL_SKILL_IDS.length)
    expect(ALL_SKILL_IDS.length).toBe((index.totals?.files as number))

    // 父本必须能注册到、并且 frontmatter 指向它自己的分支。
    const registered = registerAll(parents.map(p => p.skillId))
    for (const parent of parents) {
      const skill = registered.get(parent.skillId)
      expect(skill, `${parent.skillId} 注册不上`).toBeTruthy()
      expect(skill!.writingSkill.metadata.supersededBy, `${parent.skillId} 没标 superseded_by`).toEqual(parent.variants)
      // 分支必须真的存在，否则「已拆分」是假的。
      for (const variant of parent.variants) {
        expect(readdirSyncSafe(), `${variant} 不在磁盘上`).toContain(variant)
      }
    }
  })

  it('④b 拆分父本已从产品线里移出（--line 装的是分支，不是父本）', () => {
    const inLines = new Set(index.lines.flatMap((line: { skillIds: string[] }) => line.skillIds))
    for (const parent of index.parents as { skillId: string }[]) {
      expect(inLines.has(parent.skillId), `${parent.skillId} 还在产品线里，--line 会把父本也装上`).toBe(false)
    }
  })

  it('⑤ 每个注入点都够得着：把一格里所有候选逐个绑上，每个都能被注入', () => {
    // 对每格里的每一份候选单独绑一次，确认它至少能在本阶段的一个注入点上注入。
    // 若某份声明了 applies_to 却写了个不存在的 purpose，它就会一次都注不进去——这里能抓到。
    const all = [...index.assets.map((a: { skillId?: string }) => a.skillId),
      ...index.variants.map((v: { id: string }) => v.id)].filter(Boolean) as string[]
    const registered = registerAll(all)
    const unreachable: string[] = []

    for (const [skillId, skill] of registered) {
      const stage = skill!.writingSkill.metadata.stage!
      const kind = (skill!.writingSkill.metadata.kind ?? 'guidance') as 'guidance' | 'style'
      const context = {
        writingSkills: { [stage]: { [kind]: frozenOf(skillId, skill!, stage, kind) } },
        writingLanguage: 'zh-CN',
        uiLocale: 'zh-CN',
        interfaceLocale: 'zh-CN',
      } as unknown as WorkflowContext
      const hit = INJECTION_POINTS.some(purpose => {
        const injected = injectWritingSkillIntoTask(task(purpose), context, stage)
        return Boolean(injected.skillName || injected.styleName)
      })
      if (!hit) unreachable.push(`${skillId}（${stage}/${kind}${skill!.writingSkill.metadata.appliesTo ? `，applies_to=${skill!.writingSkill.metadata.appliesTo.join(',')}` : ''}）`)
    }

    expect(unreachable, '这些 Skill 绑上也注不进去，等于白装').toEqual([])
  })

  it('⑤ 声明了 applies_to 的资产：只在自己那几个注入点注入，其余跳过并给原因', () => {
    const all = [...index.assets.map((a: { skillId?: string }) => a.skillId),
      ...index.variants.map((v: { id: string }) => v.id)].filter(Boolean) as string[]
    const registered = registerAll(all)
    const declared = [...registered.entries()]
      .filter(([, skill]) => skill!.writingSkill.metadata.appliesTo?.length)

    // 份数不写死：改一条线的注入点就会变。断言的是「账本与文件一一对上」，
    // 这比记住一个数字更能挡住「改了脚本忘了重建」。
    const declaredIds = new Set(declared.map(([id]) => id))
    const ledgerIds = new Set(Object.values(index.appliesTo as Record<string, { skillIds: string[] }>)
      .flatMap(value => value.skillIds))
    expect(declaredIds).toEqual(ledgerIds)

    // 每一份声明了 applies_to 的 Skill，都要能在自己声明的那几个点上注入。
    for (const [asset, value] of Object.entries(index.appliesTo as Record<string, { skillIds: string[] }>)) {
      expect(value.skillIds.length, `${asset} 应该至少对应一份 Skill`).toBeGreaterThan(0)
      for (const skillId of value.skillIds) {
        expect(declaredIds.has(skillId), `${skillId} 没读到 applies_to`).toBe(true)
      }
    }

    const wrong: string[] = []
    for (const [skillId, skill] of declared) {
      const stage = skill!.writingSkill.metadata.stage!
      const appliesTo = skill!.writingSkill.metadata.appliesTo!
      const context = {
        writingSkills: { [stage]: { guidance: frozenOf(skillId, skill!, stage, 'guidance') } },
        writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
      } as unknown as WorkflowContext

      for (const purpose of INJECTION_POINTS) {
        const injected = injectWritingSkillIntoTask(task(purpose), context, stage)
        const shouldInject = appliesTo.some((entry: string) =>
          purpose === entry || purpose.startsWith(`${entry}-`) || purpose.startsWith(`${entry}:`))
        const didInject = Boolean(injected.skillName)
        if (shouldInject !== didInject) {
          wrong.push(`${skillId} @ ${purpose}：应注入=${shouldInject} 实际=${didInject}`)
        }
        // 跳过时必须说清原因，否则「没生效」无从排查。
        if (!didInject && !injected.skipped?.length) {
          wrong.push(`${skillId} @ ${purpose}：跳过了但没给原因`)
        }
      }
    }
    expect(wrong).toEqual([])
  })

  it('⑥ 一条线装齐后，每一格绑一条：规划只在自己那一步注入，起草/润色在全阶段注入', () => {
    const line = index.lines.find((l: { id: string }) => l.id === 'xfj-long')
    const registered = registerAll(line.skillIds)

    // 每格挑第一条能注册的（与设置页里「选一个」等价）
    const bindings: Record<string, { skillId: string; skill: Loaded }> = {}
    for (const [slot, names] of Object.entries(line.slots as Record<string, string[]>)) {
      const [stage] = slot.split('/') as [string, 'guidance' | 'style']
      if (bindings[stage]) continue
      for (const name of names) {
        const found = [...registered.entries()].find(([, skill]) =>
          (skill!.writingSkill.metadata.displayName ?? skill!.metadata.name) === name)
        if (found) { bindings[stage] = { skillId: found[0], skill: found[1]! }; break }
      }
    }

    const context = {
      writingSkills: Object.fromEntries(Object.entries(bindings).map(([stage, { skillId, skill }]) => [
        stage, { guidance: frozenOf(skillId, skill, stage, 'guidance') },
      ])),
      writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext
    // 真实链路里 stage 由调用点决定，purpose 也在那一刻确定；所以每个 purpose 只查它自己那个阶段。
    // 这张表只列**真的会作为 task.purpose 出现**的值：批量起草走的是 chapter-draft，
    // 编辑器内联改写那条链路根本不注入写作 Skill（editor-inline-generation.ts 里没有 injection 调用），
    // 所以它们不该算注入点。
    const stageOf: Record<string, string> = {
      'generate-core-seed': 'planning', 'generate-world-building': 'planning',
      'character-architecture-manifest': 'planning', 'character-architecture-details': 'planning',
      'generate-plot-architecture': 'planning', 'chapter-blueprint-directory': 'planning',
      'generate-global-config': 'planning', 'generate-global-config-replacement': 'planning',
      'generate-global-guidance-replacement': 'planning', 'import-inference': 'planning',
      'import-chapter-blueprints': 'planning', 'planning-material-character-extraction': 'planning',
      'chapter-draft': 'drafting',
      'review-chapter': 'review',
      'refine-draft': 'refinement', 'refine-from-review': 'refinement',
    }

    const hit = INJECTION_POINTS.filter(purpose => {
      const stage = stageOf[purpose]
      if (!stage) throw new Error(`注入点 ${purpose} 没登记所属阶段`)
      return Boolean(injectWritingSkillIntoTask(task(purpose), context, stage as never).skillName)
    })

    // planning 只有一条命中了它声明的那个注入点；drafting 与 refinement 没有 applies_to，全阶段注入。
    const planningHit = hit.filter(purpose => stageOf[purpose] === 'planning')
    expect(planningHit).toHaveLength(1)
    expect(hit.filter(purpose => stageOf[purpose] === 'drafting')).toHaveLength(1)
    expect(hit.filter(purpose => stageOf[purpose] === 'refinement')).toHaveLength(2)
    expect(hit.filter(purpose => stageOf[purpose] === 'review')).toHaveLength(0)

    // chapter-draft 的前缀也要覆盖续写/压缩/短纲三种 purpose，否则「全阶段注入」只对第一轮成立。
    for (const suffix of ['chapter-draft-continuation', 'chapter-draft-condense', 'chapter-draft-short-outline']) {
      expect(injectWritingSkillIntoTask(task(suffix), context, 'drafting').skillName, suffix).toBeTruthy()
    }

    console.log(`  xfj-long 绑 ${Object.keys(bindings).length} 格 → ${hit.length}/${INJECTION_POINTS.length} 个注入点有内容`)
    console.log(`    planning 只命中 ${planningHit[0]}（声明式收窄生效）`)
    console.log(`    drafting 与 refinement 全阶段注入（未声明 applies_to，行为不变）`)
  })
})
