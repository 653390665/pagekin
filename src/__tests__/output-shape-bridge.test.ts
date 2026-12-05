import { describe, expect, it } from 'vitest'
import { OUTPUT_SHAPE_BRIDGES, outputShapeBridgeText } from '../shared/output-shape-bridge'
import { BLUEPRINT_SEMANTIC_CONTRACT_MANIFEST } from '../shared/blueprint-semantic-contract'

/**
 * 输出形状桥接：章纲类 Skill 自带 Markdown 模板，而这一步要 JSON。
 *
 * 桥接做的事：保留方法论，把输出收口成 JSON。这里锁住三件事——
 *   1. 桥接说明里必须出现全部必需字段名（否则模型漏字段）
 *   2. 只对需要桥接的注入点生效（别污染正文、世界观那些步骤）
 *   3. 明确说了「覆盖上面的模板」（否则模型会照 Skill 的模板写 Markdown）
 */
describe('输出形状桥接', () => {
  it('章纲那一步的桥接说明覆盖全部必需字段', () => {
    const text = outputShapeBridgeText('chapter-blueprint-directory', 'zh-CN')
    expect(text).toBeTruthy()
    for (const field of BLUEPRINT_SEMANTIC_CONTRACT_MANIFEST.requiredFields) {
      expect(text, `桥接说明缺字段 ${field}`).toContain(field)
    }
  })

  it('明确声明优先级高于 Skill 自带模板', () => {
    // 模型最容易犯的错是「照最近的那份模板写」。必须在字面上压过它。
    const zh = outputShapeBridgeText('chapter-blueprint-directory', 'zh-CN')
    expect(zh).toContain('优先级高于上面任何模板')
    expect(zh).toContain('不要输出模板里的')

    const en = outputShapeBridgeText('chapter-blueprint-directory', 'en-US')
    expect(en).toContain('overrides any template above')
    expect(en).toContain('Do not emit the template')
  })

  it('只对需要收口的注入点生效', () => {
    // 正文、审稿这些步骤本来就产自由文本，再加一份「输出形状」只会干扰。
    //
    // 世界观与大纲已不在这个名单里：它们是**续接桥**（不是输出形状桥），
    // 实测证明两份 Skill 都会要求「再定义一遍」金手指/力量体系，
    // 而他们的输入里已经有上游产物，所以必须在注入时划清「以上游为准」。
    // 见 continuity-bridge.test.ts。
    for (const point of ['chapter-draft', 'review-chapter', 'generate-core-seed', 'refine-draft']) {
      expect(outputShapeBridgeText(point, 'zh-CN'), `${point} 不该有桥接`).toBe('')
    }
  })

  it('未知注入点不产生任何内容', () => {
    expect(outputShapeBridgeText('不存在的注入点', 'zh-CN')).toBe('')
    expect(outputShapeBridgeText('', 'zh-CN')).toBe('')
  })

  it('映射表覆盖全部必需字段，没有多余条目', () => {
    const bridge = OUTPUT_SHAPE_BRIDGES['chapter-blueprint-directory']
    const mapped = new Set(bridge.mapping.map(item => item.field))
    // `chapterNumber` 是系统给定的章号，不来自 Skill 的模板内容，所以不需要映射说明。
    const needsMapping = BLUEPRINT_SEMANTIC_CONTRACT_MANIFEST.requiredFields
      .filter(field => field !== 'chapterNumber')
    for (const field of needsMapping) {
      expect(mapped.has(field), `${field} 没有映射说明`).toBe(true)
    }
    // 反向：映射里不该有合同之外的字段名。
    const required = new Set<string>(BLUEPRINT_SEMANTIC_CONTRACT_MANIFEST.requiredFields)
    for (const field of mapped) {
      expect(required.has(field), `映射里有合同外的字段 ${field}`).toBe(true)
    }
  })
})
