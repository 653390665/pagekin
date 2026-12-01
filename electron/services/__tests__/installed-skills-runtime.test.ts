import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { parseSkillMd } from '../../../src/services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../../../src/services/workflows/commands/base-command'
import { writingSkillPurposeMatches } from '../../../src/shared/writing-skills'
import type { WorkflowContext } from '../../../src/stores/workflow-store'
import type { GenerationTask } from '../../../src/services/generation/generation-harness'

/**
 * 真实安装验证：读**应用数据根里装好的** Skill，不是仓库里的产物。
 *
 * 与 prompt-skills-full-chain.test.ts 的分工：
 *   - 那个测「仓库里的 118 份产物」在任何机器上都成立；
 *   - 这个测「装到这台机器上的副本」能被注册中心扫到、能绑、能注入。
 *
 * 装好的目录不存在时整组跳过（别人的机器上不会预先装好）。
 */
const APP_DATA = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'ai-novel-writer-data')
  : null

function installedSkillsRoot(): string | null {
  if (!APP_DATA || !existsSync(path.join(APP_DATA, 'generations'))) return null
  const dirs = readdirSync(path.join(APP_DATA, 'generations'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.endsWith('.staging'))
    .map(entry => entry.name).sort()
  const latest = dirs.at(-1)
  if (!latest) return null
  const skills = path.join(APP_DATA, 'generations', latest, 'skills')
  return existsSync(skills) ? skills : null
}

const root = installedSkillsRoot()

/** index.json 里的 17 个注入点（含 `plot-outline:chapter`）。 */
const INJECTION_POINTS = Object.keys(
  JSON.parse(readFileSync(path.resolve('data/prompt-skills/index.json'), 'utf8')).injectionPoints as Record<string, string>,
)

describe.skipIf(!root)('真实安装：应用数据根里的 Skill 能被扫到、绑上、注入', () => {
  const loaded = () => {
    const skills = new Map<string, NonNullable<ReturnType<typeof parseSkillMd>>>()
    for (const dir of readdirSync(root!)) {
      const file = path.join(root!, dir, 'SKILL.md')
      if (!existsSync(file)) continue
      const skill = parseSkillMd(readFileSync(file, 'utf8'), dir, 'user', path.join(root!, dir), file)
      if (skill) skills.set(skill.skillId, skill)
    }
    return skills
  }

  it('装好的每一份都能被 parseSkillMd 注册上（name 过白名单、内容可解析）', () => {
    const skills = loaded()
    expect(skills.size).toBeGreaterThan(0)
    for (const [skillId, skill] of skills) {
      expect(skill.writingSkill.compatible, `${skillId} 不兼容：${skill.writingSkill.reasons.join(',')}`).toBe(true)
      expect(skill.writingSkill.metadata.stage, `${skillId} 没有 stage`).toBeTruthy()
    }
    console.log(`  扫到 ${skills.size} 份，全部兼容`)
  })

  it('装好的 Skill 能真的注入到它自己声明的那一格，且 applies_to 生效', () => {
    const skills = [...loaded().values()]
    const task = (purpose: string): GenerationTask => ({
      purpose, output: 'visible-text',
      messages: [{ role: 'system', content: '系统' }, { role: 'user', content: '原任务' }],
    })

    const withAppliesTo = skills.filter(skill => skill.writingSkill.metadata.appliesTo?.length)
    expect(withAppliesTo.length, '装好的这批里应该有声明了 applies_to 的').toBeGreaterThan(0)

    for (const skill of withAppliesTo) {
      const stage = skill.writingSkill.metadata.stage!
      const appliesTo = skill.writingSkill.metadata.appliesTo!
      // 一注入点一格：作者会把这份 Skill 绑在它声明的那一格上。
      // 把同一份绑到**每一个**它声明的注入点，验证每个点都真的能注进去。
      const bindings = Object.fromEntries(appliesTo.map(purpose => [
        purpose, {
          guidance: {
            skillId: skill.skillId,
            name: skill.writingSkill.metadata.displayName ?? skill.metadata.name,
            stage, kind: 'guidance', source: 'user', writingLanguage: 'zh-CN',
            content: skill.writingSkill.content,
            utf8Bytes: skill.writingSkill.utf8Bytes,
            appliesTo,
          },
        },
      ]))
      const context = {
        writingSkills: bindings,
        writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
      } as unknown as WorkflowContext

      // 声明的那个点必注入
      for (const point of appliesTo) {
        expect(injectWritingSkillIntoTask(task(point), context).skillName, `${skill.metadata.name} @ ${point}`)
          .toBeTruthy()
        // 带上常见后缀也必须命中（-batch / -resume / :compact-single:…）。
        if (!point.includes(':')) {
          expect(injectWritingSkillIntoTask(task(`${point}-batch`), context).skillName, `${skill.metadata.name} @ ${point}-batch`)
            .toBeTruthy()
        }
      }
      // 一个不在声明里的点：一注入点一格 → 那一格根本没绑，所以既不注入也不报「跳过」。
      const outside = 'generate-global-config'
      if (!appliesTo.some((entry: string) => writingSkillPurposeMatches(entry, outside))) {
        const skipped = injectWritingSkillIntoTask(task(outside), context)
        expect(skipped.skillName).toBeUndefined()
        expect(skipped.skipped).toBeUndefined()
      }
    }
    console.log(`  ${withAppliesTo.length} 份带 applies_to 的装好了，各自只在自己声明的那几格生效`)
  })

  it('装好的每一份都只在它声明的注入点上生效，不会因为同属一个 stage 就全阶段注入', () => {
    const skills = [...loaded().values()]
    const task = (purpose: string): GenerationTask => ({
      purpose, output: 'visible-text',
      messages: [{ role: 'user', content: '原任务' }],
    })
    const wrong: string[] = []

    for (const skill of skills) {
      const stage = skill.writingSkill.metadata.stage!
      const kind = (skill.writingSkill.metadata.kind ?? 'guidance') as 'guidance' | 'style'
      const declared = skill.writingSkill.metadata.appliesTo
      // 绑在它自己那一格：没声明的按 stage 的代表格，声明了的按第一个声明点。
      const anchor = declared?.[0] ?? (stage === 'drafting' ? 'chapter-draft'
        : stage === 'review' ? 'review-chapter'
          : stage === 'refinement' ? 'refine-draft' : 'generate-core-seed')
      const context = {
        writingSkills: {
          [anchor]: {
            [kind]: {
              skillId: skill.skillId,
              name: skill.writingSkill.metadata.displayName ?? skill.metadata.name,
              stage, kind, source: 'user', writingLanguage: 'zh-CN',
              content: skill.writingSkill.content,
              utf8Bytes: skill.writingSkill.utf8Bytes,
              ...(declared ? { appliesTo: declared } : {}),
            },
          },
        },
        writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
      } as unknown as WorkflowContext

      for (const purpose of INJECTION_POINTS) {
        const injected = injectWritingSkillIntoTask(task(purpose), context)
        const didInject = Boolean(injected.skillName || injected.styleName)
        const onAnchor = writingSkillPurposeMatches(anchor, purpose)
        const shouldInject = onAnchor && (!declared || declared.some(entry => writingSkillPurposeMatches(entry, purpose)))
        if (didInject !== shouldInject) {
          wrong.push(`${skill.skillId} @ ${purpose}：应注入=${shouldInject} 实际=${didInject}`)
        }
      }
    }
    expect(wrong).toEqual([])
    console.log(`  ${skills.length} 份装好的 Skill 各自只在自己声明的那一格生效`)
  })
})
