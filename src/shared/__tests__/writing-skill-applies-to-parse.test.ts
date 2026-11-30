import { describe, expect, it } from 'vitest'

import { inspectWritingSkillMarkdown } from '../writing-skills'

/**
 * `applies_to` 的 frontmatter 解析。
 *
 * frontmatter 是手工写或脚本生成的，三种写法都要认；空数组按「未声明」处理——
 * 一个笔误不该让 Skill 静默变成「永远不注入」。
 */
const skill = (frontmatterExtra: string) => inspectWritingSkillMarkdown(
  `---\nname: probe\ndescription: probe\nstage: planning\nkind: guidance\n${frontmatterExtra}---\n正文\n`,
)

describe('applies_to 的解析', () => {
  it('缺省时不带 appliesTo（旧 Skill 完全不变）', () => {
    expect(skill('').metadata.appliesTo).toBeUndefined()
  })

  it('数组写法', () => {
    expect(skill('applies_to: [chapter-blueprint-directory, generate-core-seed]\n').metadata.appliesTo)
      .toEqual(['chapter-blueprint-directory', 'generate-core-seed'])
  })

  it('单个值写法', () => {
    expect(skill('applies_to: chapter-blueprint-directory\n').metadata.appliesTo)
      .toEqual(['chapter-blueprint-directory'])
  })

  it('JSON 字符串写法（脚本生成的常见形态）', () => {
    expect(skill('applies_to: \'["chapter-blueprint-directory","generate-core-seed"]\'\n').metadata.appliesTo)
      .toEqual(['chapter-blueprint-directory', 'generate-core-seed'])
  })

  it('去掉重复项与空白', () => {
    expect(skill('applies_to: [ a , a ,  b ]\n').metadata.appliesTo).toEqual(['a', 'b'])
  })

  it('空数组按未声明处理，不会让 Skill 静默失效', () => {
    expect(skill('applies_to: []\n').metadata.appliesTo).toBeUndefined()
    expect(skill('applies_to:\n').metadata.appliesTo).toBeUndefined()
  })

  it('解析出来的数组是冻结的，注入方改不动', () => {
    const appliesTo = skill('applies_to: [a]\n').metadata.appliesTo!
    expect(Object.isFrozen(appliesTo)).toBe(true)
  })
})

describe('superseded_by / bind_recommendation 的解析', () => {
  it('缺省时不带这两个字段（旧 Skill 行为完全不变）', () => {
    const metadata = skill('').metadata
    expect(metadata.supersededBy).toBeUndefined()
    expect(metadata.bindRecommendation).toBeUndefined()
  })

  it('superseded_by 与 applies_to 同一种列表写法', () => {
    const metadata = skill('superseded_by: [a-mode-main, a-mode-minor]\n').metadata
    expect(metadata.supersededBy).toEqual(['a-mode-main', 'a-mode-minor'])
    expect(Object.isFrozen(metadata.supersededBy)).toBe(true)
  })

  it('superseded_by 空数组按未声明处理', () => {
    expect(skill('superseded_by: []\n').metadata.supersededBy).toBeUndefined()
  })

  it('bind_recommendation: advisory 才被认，其它值忽略', () => {
    expect(skill('bind_recommendation: advisory\n').metadata.bindRecommendation).toBe('advisory')
    expect(skill('bind_recommendation: ADVISORY\n').metadata.bindRecommendation).toBe('advisory')
    expect(skill('bind_recommendation: optional\n').metadata.bindRecommendation).toBeUndefined()
  })
})
