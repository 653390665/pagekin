import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { parseSkillMd } from '../services/agent/skill-registry'

/**
 * 守「两步走」这条链路：角色卡出档案 → 主角人设做二次加工。
 *
 * 两个必须同时成立的条件：
 *   1. generate-field 的上下文里要能读到 supportingCharacters，
 *      否则第二步看不到第一步的产物，所谓"完善"变成"重写"。
 *   2. 主角人设那一格绑的方法档要明确要求"补充而不是重写"。
 *
 * 还有一条正确性问题：角色卡的 dossier_field 不能再说档案进 protagonistProfile——
 * 它们绑在 supporting-characters 上，产物必然进 supportingCharacters。
 */

const FIELD_CMD = 'src/services/workflows/commands/generate-field.command.ts'
const IND = 'data/prompt-skills/individual'

describe('角色卡 → 主角人设的二次加工链路', () => {
  it('字段级生成的上下文会带上 supportingCharacters', () => {
    const src = readFileSync(FIELD_CMD, 'utf8')
    const start = src.indexOf('private buildContext')
    const end = src.indexOf('private fieldRequirements', start)
    const ctx = src.slice(start, end)
    expect(ctx, 'buildContext 没读 supportingCharacters，第二步就看不到第一步的产物')
      .toContain('config.supportingCharacters')
  })

  it('角色卡的 dossier_field 与它绑定的那一格一致', () => {
    // 落点必须跟着注入点走：主角卡绑主角人设 → protagonistProfile；
    // 配角卡绑配角与人设补充 → supportingCharacters。
    // 以前主角卡绑在配角格、dossier_field 却写 protagonistProfile，界面提示与实际落点不符。
    const cards: { name: string; field?: string; appliesTo: string }[] = []
    for (const e of readdirSync(IND, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const f = path.join(IND, e.name, 'SKILL.md')
      if (!existsSync(f)) continue
      const fm = readFileSync(f, 'utf8').split(/^---$/m)[1] ?? ''
      const g = (k: string) => (fm.match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) ?? [])[1]?.trim()
      const field = g('dossier_field')
      if (!field) continue
      cards.push({
        name: g('display_name') ?? e.name,
        field,
        appliesTo: g('applies_to') ?? '',
      })
    }

    expect(cards.length, '应该有一批角色卡').toBeGreaterThan(0)
    const wrong = cards.filter(c => {
      const isHero = c.appliesTo.includes('generate-field-protagonist-profile')
      return isHero ? c.field !== 'protagonistProfile' : c.field !== 'supportingCharacters'
    })
    expect(wrong.map(c => `${c.name} → ${c.field}（绑在 ${c.appliesTo}）`), '落点与注入点不一致').toEqual([])
  })

  it('主角人设格里同时有主角卡和方法档', () => {
    const hits: string[] = []
    for (const e of readdirSync(IND, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const f = path.join(IND, e.name, 'SKILL.md')
      if (!existsSync(f)) continue
      const fm = readFileSync(f, 'utf8').split(/^---$/m)[1] ?? ''
      const g = (k: string) => (fm.match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) ?? [])[1]?.trim()
      if (g('retired') === 'true' || g('superseded_by')) continue
      if (g('kind') !== 'guidance') continue
      if (!(g('applies_to') ?? '').includes('generate-field-protagonist-profile')) continue
      hits.push(g('display_name') ?? e.name)
    }

    expect(hits, '主角人设格至少要有：主角卡 + 软肋方法档').toContain('主角的软肋要正好是能力的代价')
    // 至少两张主角卡（宝可梦 / 克苏鲁）
    expect(hits.filter(n => n.includes('主角')).length, `只有 ${hits.length} 个：${hits.join('、')}`)
      .toBeGreaterThanOrEqual(2)
  })

  it('主角人设的方法档要求「补充而非重写」，且有输入时的分支', () => {
    const dir = path.join(IND, 'protagonist-weakness-is-the-cost')
    const f = path.join(dir, 'SKILL.md')
    expect(existsSync(f), '主角人设方法档没生成').toBe(true)
    const loaded = parseSkillMd(readFileSync(f, 'utf8'), 'protagonist-weakness-is-the-cost', 'user', dir, f)
    const body = loaded!.content

    // 有输入时的分支：先看有没有现成档案
    expect(body).toContain('先看上下文里有没有现成档案')
    // 明确要求不重写
    expect(body).toContain('不要重写')
    // 只补三项
    expect(body).toContain('显性目标')
    expect(body).toContain('深层渴望')
    expect(body).toContain('成长弧')
  })

  it('主角人设的方法档仍然只声明自己那一格', () => {
    const dir = path.join(IND, 'protagonist-weakness-is-the-cost')
    const f = path.join(dir, 'SKILL.md')
    const loaded = parseSkillMd(readFileSync(f, 'utf8'), 'protagonist-weakness-is-the-cost', 'user', dir, f)
    expect(loaded!.writingSkill.metadata.appliesTo).toEqual(['generate-field-protagonist-profile'])
  })
})
