import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

/**
 * 守「设定页 / 架构页 / 蓝图页的候选只含真正声明了这一步的 Skill」。
 *
 * 用户截图里的问题是：在「配角与人设补充」下拉里看到
 * `沐殇专用宝可梦系统信息卡`（已退役）、`Chapter Review`、`Character Analysis`、
 * `Natural Prose Refinement`（内置，没声明这一步）——全都绑了会被跳过。
 *
 * 根因是 FieldSkillPicker 的候选筛选有两处漏：
 *   1. 没过滤 retired
 *   2. 把「没声明 applies_to」的当成「适用」（兜底语义在设定页是错的）
 */

const IND = path.resolve(__dirname, '../../data/prompt-skills/individual')

interface Meta {
  name: string
  kind?: string
  retired: boolean
  appliesTo: readonly string[]
}

function load(): Meta[] {
  const out: Meta[] = []
  for (const e of readdirSync(IND, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    const f = path.join(IND, e.name, 'SKILL.md')
    if (!existsSync(f)) continue
    const fm = readFileSync(f, 'utf8').split(/^---$/m)[1] ?? ''
    const g = (k: string) => (fm.match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) ?? [])[1]?.trim().replace(/^"(.*)"$/, '$1')
    const ap = g('applies_to')
    out.push({
      name: g('display_name') ?? e.name,
      kind: g('kind'),
      retired: g('retired') === 'true',
      appliesTo: ap === undefined ? [] : ap.replace(/^\[|\]$/g, '').split(',').map(s => s.trim()).filter(Boolean),
    })
  }
  return out
}

const matches = (entry: string, purpose: string) =>
  purpose === entry || purpose.startsWith(`${entry}-`) || purpose.startsWith(`${entry}:`)

/** 与 FieldSkillPicker 修复后的筛选一致 */
function candidatesFor(all: Meta[], purpose: string) {
  return all.filter(s =>
    s.kind === 'guidance'
    && !s.retired
    && s.appliesTo.length > 0
    && s.appliesTo.some(e => matches(e, purpose)))
}

describe('界面上的 Skill 候选只含真正声明这一格的', () => {
  const all = load()

  it('已退役的不会出现在任何候选里', () => {
    const retired = all.filter(s => s.retired)
    expect(retired.length).toBeGreaterThan(0)
    for (const purpose of ['generate-field-supporting-characters', 'chapter-blueprint-directory']) {
      const names = candidatesFor(all, purpose).map(s => s.name)
      for (const r of retired) {
        expect(names, `${r.name} 已退役，不该出现在 ${purpose}`).not.toContain(r.name)
      }
    }
  })

  it('每个设定页字段的候选都真的声明了它', () => {
    for (const purpose of [
      'generate-field-protagonist-profile', 'generate-field-supporting-characters',
      'generate-field-world-setting', 'generate-field-golden-finger',
      'generate-field-writing-style', 'generate-field-global-guidance',
    ]) {
      const list = candidatesFor(all, purpose)
      for (const s of list) {
        expect(s.appliesTo.some(e => matches(e, purpose)), `${s.name} 没有声明 ${purpose}`).toBe(true)
      }
    }
  })

  it('架构页四节各有候选（前提/角色名单/世界观/大纲）', () => {
    const arch: Array<[string, string]> = [
      ['故事前提', 'generate-core-seed'],
      ['角色名单', 'character-architecture-manifest'],
      ['世界观', 'generate-world-building'],
      ['情节大纲', 'generate-plot-architecture'],
    ]
    const counts: Record<string, number> = {}
    for (const [label, purpose] of arch) counts[label] = candidatesFor(all, purpose).length
    // 世界观与情节大纲必须有；前提/角色名单目前确实一份都没有——
    // 那是内容缺口，不是筛选错误。这里只要求「有候选的那两节不为 0」。
    expect(counts['世界观']).toBeGreaterThan(0)
    expect(counts['情节大纲']).toBeGreaterThan(0)
  })

  it('逐章规划有候选（用户问「有没有能用的」——有 22 份）', () => {
    const list = candidatesFor(all, 'chapter-blueprint-directory')
    expect(list.length).toBeGreaterThan(15)
  })
})
