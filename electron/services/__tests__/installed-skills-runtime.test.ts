import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { parseSkillMd } from '../../../src/services/agent/skill-registry'
import { injectWritingSkillIntoTask } from '../../../src/services/workflows/commands/base-command'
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

  it('装好的 Skill 能真的注入到对应阶段，且 applies_to 生效', () => {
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
      const context = {
        writingSkills: {
          [stage]: {
            guidance: {
              skillId: skill.skillId,
              name: skill.writingSkill.metadata.displayName ?? skill.metadata.name,
              stage, kind: 'guidance', source: 'user', writingLanguage: 'zh-CN',
              content: skill.writingSkill.content,
              utf8Bytes: skill.writingSkill.utf8Bytes,
              appliesTo,
            },
          },
        },
        writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
      } as unknown as WorkflowContext

      // 声明的那个点必注入
      for (const point of appliesTo) {
        expect(injectWritingSkillIntoTask(task(point), context, stage).skillName, `${skill.metadata.name} @ ${point}`)
          .toBeTruthy()
      }
      // 一个明确不在列表里的点必跳过，并给原因
      const outside = 'generate-global-config'
      if (!appliesTo.some((entry: string) => outside === entry || outside.startsWith(`${entry}-`))) {
        const skipped = injectWritingSkillIntoTask(task(outside), context, stage)
        expect(skipped.skillName).toBeUndefined()
        expect(skipped.skipped?.length).toBeGreaterThan(0)
      }
    }
    console.log(`  ${withAppliesTo.length} 份带 applies_to 的装了并在自己那一步生效`)
  })
})
