import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSkillMd } from '../services/agent/skill-registry'

/**
 * 守「结构化筛选真的能缩小范围」这件事，而不是只守 UI 渲染。
 *
 * 背景：`chapter-draft` 一格上适用 27 份，作者没法选。
 * 加了「篇幅 × 产品线/作者」两个筛选轴后，要能落到个位数。
 *
 * 这条测试直接用装盘数据算，不依赖组件渲染——
 * 因为真正的问题是**数据上分不开**，不是按钮画不出来。
 * 如果哪天分辨率崩了（比如散件又都落到同一个 key），这里会先红。
 */

const IND = path.resolve(__dirname, '../../data/prompt-skills/individual')
const matches = (entry: string, purpose: string) =>
  purpose === entry || purpose.startsWith(`${entry}-`) || purpose.startsWith(`${entry}:`)

interface Row {
  id: string
  name: string
  kind?: string
  retired: boolean
  format?: string
  line?: string
  lineLabel?: string
  author?: string
  appliesTo: readonly string[]
}

function loadAll(): Row[] {
  const rows: Row[] = []
  for (const e of fs.readdirSync(IND, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    const dir = path.join(IND, e.name)
    const file = path.join(dir, 'SKILL.md')
    if (!fs.existsSync(file)) continue
    const loaded = parseSkillMd(fs.readFileSync(file, 'utf8'), e.name, 'user', dir, file)
    if (!loaded) continue
    const m = loaded.writingSkill.metadata
    rows.push({
      id: e.name,
      name: m.displayName ?? loaded.metadata.name,
      kind: m.kind,
      retired: m.retired === true,
      format: m.format,
      line: m.line,
      lineLabel: m.lineLabel,
      author: m.author,
      appliesTo: m.appliesTo ?? [],
    })
  }
  return rows
}

/** 与 SkillSettings.facetKey 同一套规则：产品线优先，散件退到作者。 */
function facetKey(row: Row): string {
  if (row.line && row.line !== '(散件)' && row.lineLabel) return row.lineLabel
  return `散件 · ${row.author ?? '未知作者'}`
}

describe('结构化筛选能把候选缩到可选范围', () => {
  const all = loadAll()
  const live = all.filter(r => !r.retired && r.kind === 'guidance')

  it('装盘里带 format（筛选轴之一）的 Skill 足够多', () => {
    const withFormat = live.filter(r => r.format)
    expect(withFormat.length).toBe(live.length)
  })

  it('散件按作者分得开，不会全落进同一个组合', () => {
    const loose = live.filter(r => !r.line || r.line === '(散件)')
    expect(loose.length, '散件应该有一批').toBeGreaterThan(10)
    const keys = new Set(loose.map(facetKey))
    // 34 份散件分属 7 个作者；至少要分得出 5 组，否则等于没筛
    expect(keys.size, `散件只分出 ${keys.size} 组：${[...keys].join(' / ')}`).toBeGreaterThanOrEqual(5)
  })

  it('chapter-draft 一格：任何「篇幅 × 分组」组合都不超过 6 份', () => {
    const here = live.filter(r => r.appliesTo.some(e => matches(e, 'chapter-draft')))
    expect(here.length, '这一格本来就有很多份').toBeGreaterThan(20)

    const combos = new Map<string, number>()
    for (const r of here) {
      const key = `${r.format ?? '?'} × ${facetKey(r)}`
      combos.set(key, (combos.get(key) ?? 0) + 1)
    }
    const worst = [...combos.entries()].sort((a, b) => b[1] - a[1])[0]
    expect(worst[1], `最大组合仍是 ${worst[1]} 份：${worst[0]}`).toBeLessThanOrEqual(6)
  })

  it('平均每个组合的份数明显小于整格份数', () => {
    for (const point of ['chapter-draft', 'chapter-blueprint-directory', 'generate-plot-architecture']) {
      const here = live.filter(r => r.appliesTo.some(e => matches(e, point)))
      if (here.length < 10) continue
      const combos = new Set(here.map(r => `${r.format ?? '?'} × ${facetKey(r)}`))
      const avg = here.length / combos.size
      expect(avg, `${point}: ${here.length} 份 / ${combos.size} 组 = 平均 ${avg.toFixed(1)} 份`).toBeLessThan(5)
    }
  })
})
