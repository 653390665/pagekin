import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { parseSkillMd } from '../services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import { purposeAcceptsSkillAppliesTo, writingSkillPurposeMatches } from '../shared/writing-skills'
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
      const supersededBy = skill!.writingSkill.metadata.supersededBy
      // 两种「别用这份」：
      //   缺省     → 指向自己拆出来的两条分支（父本）
      //   新版取代 → 指向取代它的新版（`沐殇定制细纲` 两者都命中，以新版为准）
      if (skill!.writingSkill.metadata.supersededKind === 'newer-version') {
        expect(supersededBy?.length, `${parent.skillId} 标了旧版却没指向新版`).toBe(1)
      } else {
        expect(supersededBy, `${parent.skillId} 没标 superseded_by`).toEqual(parent.variants)
      }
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

  it('⑤ 每个注入点都够得着：把全部注入点都绑上，每份 Skill 至少能被一处注入', () => {
    // 对每份候选单独绑一次（每个注入点都绑它），确认它至少能在一个注入点上注入。
    // 若某份声明了 applies_to 却写了个不存在的 purpose，它就会一次都注不进去——这里能抓到。
    const all = [...index.assets.map((a: { skillId?: string }) => a.skillId),
      ...index.variants.map((v: { id: string }) => v.id)].filter(Boolean) as string[]
    const registered = registerAll(all)
    const unreachable: string[] = []

    for (const [skillId, skill] of registered) {
      const stage = skill!.writingSkill.metadata.stage!
      const kind = (skill!.writingSkill.metadata.kind ?? 'guidance') as 'guidance' | 'style'
      // 一注入点一格：把这一份绑到每一个注入点上，等价于「作者在任意一格选了它」。
      const context = {
        writingSkills: Object.fromEntries(INJECTION_POINTS.map(purpose => [
          purpose, { [kind]: frozenOf(skillId, skill!, stage, kind) },
        ])),
        writingLanguage: 'zh-CN',
        uiLocale: 'zh-CN',
        interfaceLocale: 'zh-CN',
      } as unknown as WorkflowContext
      const hit = INJECTION_POINTS.some(purpose => {
        const injected = injectWritingSkillIntoTask(task(purpose), context)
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
        writingSkills: Object.fromEntries(INJECTION_POINTS.map(purpose => [
          purpose, { guidance: frozenOf(skillId, skill!, stage, 'guidance') },
        ])),
        writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
      } as unknown as WorkflowContext

      for (const purpose of INJECTION_POINTS) {
        const injected = injectWritingSkillIntoTask(task(purpose), context)
        // 与注入函数用同一个共享判断，不在这里各写一份前缀规则。
        const shouldInject = purposeAcceptsSkillAppliesTo(appliesTo, purpose)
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

  it('⑥ 一条线装齐后，每一格只绑一条：只在自己那一格注入，不越界到同阶段别的注入点', () => {
    const line = index.lines.find((l: { id: string }) => l.id === 'xfj-long')
    const registered = registerAll(line.skillIds)

    // 每份 Skill 绑在它自己声明的第一个注入点上；没声明 applies_to 的，
    // 绑到该阶段最具代表性的注入点（起草=chapter-draft，修稿=refine-draft…）。
    const ANCHOR: Record<string, string> = {
      'generate-core-seed': 'generate-core-seed',
      'chapter-draft': 'chapter-draft', 'refine-draft': 'refine-draft',
    }
    const anchorsFor = (skill: Loaded): string => {
      const declared = skill.writingSkill.metadata.appliesTo?.[0]
      if (declared) return declared
      const stage = skill.writingSkill.metadata.stage!
      if (stage === 'drafting') return ANCHOR['chapter-draft']!
      if (stage === 'refinement') return ANCHOR['refine-draft']!
      if (stage === 'review') return 'review-chapter'
      return ANCHOR['generate-core-seed']!
    }

    const bound: { skillId: string; skill: Loaded; anchor: string; stage: string; kind: 'guidance' | 'style' }[] = []
    for (const [skillId, skill] of registered) {
      const stage = skill!.writingSkill.metadata.stage!
      const kind = (skill!.writingSkill.metadata.kind ?? 'guidance') as 'guidance' | 'style'
      bound.push({ skillId, skill: skill!, anchor: anchorsFor(skill!), stage, kind })
    }

    const context = {
      writingSkills: Object.fromEntries(bound.map(({ skillId, skill, anchor, stage, kind }) => [
        anchor, { [kind]: frozenOf(skillId, skill, stage, kind) },
      ])),
      writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext

    // 每个注入点只会拿到「锚在它自己身上」的那一份，不会串到同阶段的邻格。
    const wrong: string[] = []
    for (const purpose of INJECTION_POINTS) {
      const injected = injectWritingSkillIntoTask(task(purpose), context)
      const expected = bound.filter(entry => {
        const fallbackAnchor = purpose === 'generate-field-core-outline' ? 'generate-core-seed' : purpose
        const onAnchor = writingSkillPurposeMatches(entry.anchor, purpose) || writingSkillPurposeMatches(entry.anchor, fallbackAnchor)
        const declared = entry.skill.writingSkill.metadata.appliesTo
        return onAnchor && (!declared || purposeAcceptsSkillAppliesTo(declared, purpose))
      })
      if (injected.skillName || injected.styleName) {
        if (!expected.length) wrong.push(`${purpose}：注入了 ${injected.skillName ?? injected.styleName}，但没有任何一格锚在这里`)
      } else if (expected.length) {
        wrong.push(`${purpose}：应注入 ${expected.map(e => e.skillId).join('+')}，实际没注入`)
      }
    }
    expect(wrong).toEqual([])

    // 同一格的后缀（续写/压缩/短纲）仍然全都能拿到这一格的绑定。
    for (const suffix of ['chapter-draft-continuation', 'chapter-draft-condense', 'chapter-draft-short-outline']) {
      expect(injectWritingSkillIntoTask(task(suffix), context).skillName, suffix).toBeTruthy()
    }
    // 而另一格（review-chapter）没有任何绑定，不该被 drafting 的锚串到。
    expect(injectWritingSkillIntoTask(task('review-chapter'), context).skillName).toBeUndefined()

    console.log(`  xfj-long 绑 ${Object.keys(context.writingSkills ?? {}).length} 格（一注入点一格），每格只影响自己`)
  })
})
