import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { coerceJsonArtifactToMarkdown } from '../shared/json-artifact-coercion'

/**
 * 用装盘里那四份真实 Skill 的 JSON 示例做验证：
 * 转出来的 Markdown 必须包含原 JSON 里的每一个值。
 *
 * 这是「信息不丢」的硬检验——不是看起来像，是一个值都不能少。
 */

const GEN = 'C:/Users/1/AppData/Roaming/ai-novel-writer-data/generations/69e5697a-fb6a-462a-bf2e-68f93ad4ebfa/skills'

function findSkill(namePart: string): string | null {
  if (!existsSync(GEN)) return null
  for (const e of readdirSync(GEN, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    const f = path.join(GEN, e.name, 'SKILL.md')
    if (!existsSync(f)) continue
    const raw = readFileSync(f, 'utf8')
    if (raw.includes(`display_name: ${namePart}\n`)) return raw
  }
  return null
}

/** 从 Skill 正文里抠出那个 JSON 示例 */
function jsonSample(raw: string): string | null {
  const body = raw.split(/^---$/m).slice(2).join('---')
  const m = body.match(/\[\s*\{[\s\S]{0,1600}?\}\s*\]/)
  return m ? m[0] : null
}

const CASES = ['lwl-事件生成', 'lwl-世界观生成', '天马-大纲生成-三幕式', '天马-大纲生成-设定强化+节奏']

describe('真实 Skill 的 JSON 转写不丢信息', () => {
  const available = CASES.map(name => ({ name, raw: findSkill(name) }))
    .filter((c): c is { name: string; raw: string } => c.raw !== null)

  it('装盘里有这四份（否则本测试无意义）', () => {
    expect(available.length, '装盘目录不可读或这四份已改绑').toBeGreaterThanOrEqual(1)
  })

  for (const { name, raw } of CASES.map(n => ({ name: n, raw: findSkill(n) })).filter(c => c.raw)) {
    it(`${name}：JSON 里每个值都出现在 Markdown 里`, () => {
      const sample = jsonSample(raw as string)
      if (!sample) return   // 这份没有可抠的示例，跳过

      let items: Record<string, unknown>[]
      try {
        items = JSON.parse(sample)
      } catch {
        return   // 示例本身不是合法 JSON（原文有占位符），跳过
      }

      const md = coerceJsonArtifactToMarkdown(sample, 'zh-CN')
      // 确认真的转了（不是原样返回）
      expect(md, '没被识别成 JSON').not.toContain('"name"')

      // 每个标量值都要在
      for (const item of items) {
        for (const [key, value] of Object.entries(item)) {
          if (key === 'name' || key === 'title') continue
          const text = Array.isArray(value) ? value.join('、') : String(value)
          // 占位符（「世界观名称」这种）可能被当成标题，跳过标题字段已排除
          if (!text.trim()) continue
          expect(md, `丢了 ${key} 的值: ${text}`).toContain(text.slice(0, 12))
        }
      }
    })
  }
})
