import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 守三条已经用实测确定下来的规则，防止以后再退回「靠兜底全注入」。
 *
 * 1. drafting / review / refinement 的每份 guidance 都必须声明 applies_to。
 *    没声明 = 会被允许绑到任何注入点（注入只看 applies_to，不看 stage），
 *    实测把「短篇直出」(5.6KB) 绑到「故事前提」，它会抢走该步的合同。
 * 2. 退役的必须带理由，理由必须说清「产物是什么、为什么对不上」。
 * 3. 退役的不能同时有 applies_to —— 那会让「不列入任何步骤」变成谎话。
 */

const DIR = 'data/prompt-skills/individual'

function readAll() {
  const out = []
  for (const entry of readdirSync(DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = join(DIR, entry.name, 'SKILL.md')
    if (!existsSync(file)) continue
    const raw = readFileSync(file, 'utf8')
    const fm = raw.split(/^---$/m)[1] ?? ''
    const get = (key: string) => {
      const m = (fm.match(new RegExp('^' + key + ':\\s*(.*)$', 'm')) ?? [])[1]
      return m === undefined ? undefined : m.trim()
    }
    out.push({
      dir: entry.name,
      name: get('display_name') ?? entry.name,
      stage: get('stage'),
      kind: get('kind'),
      appliesTo: get('applies_to'),
      retired: get('retired') === 'true',
      retiredReason: get('retired_reason'),
      supersededBy: get('superseded_by'),
    })
  }
  return out
}

describe('Skill 声明与退役的规则', () => {
  const all = readAll()

  it('装盘清单读得到（防止路径写错导致测试空转）', () => {
    expect(all.length).toBeGreaterThan(100)
  })

  it('drafting / review / refinement 的方法档全部声明了 applies_to', () => {
    // 风格档（kind: style）只进风格槽，本来就不该声明注入点，排除。
    const loose = all.filter(s =>
      ['drafting', 'review', 'refinement'].includes(s.stage ?? '')
      && s.kind === 'guidance'
      && !s.retired
      && !s.supersededBy
      && s.appliesTo === undefined)
    expect(loose.map(s => s.name)).toEqual([])
  })

  it('退役的必须带理由，且理由不是空话', () => {
    const retired = all.filter(s => s.retired)
    expect(retired.length).toBeGreaterThan(0)
    for (const s of retired) {
      expect(s.retiredReason, `${s.name} 缺 retired_reason`).toBeTruthy()
      // 理由要说清「产物是什么」或「为什么对不上」，不能只有一两个字。
      expect((s.retiredReason ?? '').length, `${s.name} 的理由太短`).toBeGreaterThan(10)
    }
  })

  it('退役的不能同时声明 applies_to', () => {
    const contradictory = all.filter(s => s.retired && s.appliesTo !== undefined)
    expect(contradictory.map(s => s.name)).toEqual([])
  })

  it('declared 的 applies_to 只指向真实存在的注入点', async () => {
    const { WRITING_SKILL_PURPOSES } = await import('../shared/writing-skills')
    const known = new Set(WRITING_SKILL_PURPOSES)
    const bad: string[] = []
    for (const s of all) {
      if (!s.appliesTo) continue
      const points = s.appliesTo.replace(/^\[|\]$/g, '').split(',').map(x => x.trim()).filter(Boolean)
      for (const p of points) {
        if (!known.has(p as never)) bad.push(`${s.name} → ${p}`)
      }
    }
    expect(bad).toEqual([])
  })
})
