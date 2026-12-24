import { describe, expect, it } from 'vitest'
import {
  buildDirectFillPromotionPlan,
  buildSettingMaterialExtractionPrompt,
  deduplicateSettingMaterialFiles,
  inferDirectFillTarget,
  inspectSettingMaterialBudget,
  joinSettingMaterialsForPrompt,
  parseExtractedSettingFields,
  resolveSettingExtractionBudgetChars,
} from '../setting-material-parser'

describe('setting material parser', () => {
  it('allocates balanced per-file excerpts without splitting surrogate pairs', () => {
    const first = `${'世'.repeat(2000)}😀结尾`
    const second = `${'纲'.repeat(2000)}结束`
    const joined = joinSettingMaterialsForPrompt([
      { fileName: '世界观设定白皮书.docx', text: first },
      { fileName: '小说大纲.docx', text: second },
    ], 2500)

    expect(joined).toContain('世界观设定白皮书.docx')
    expect(joined).toContain('小说大纲.docx')
    expect(joined).toContain('已截断')
    expect(joined).not.toContain('\uFFFD')
  })

  it('builds English and Chinese extraction prompts cleanly', () => {
    expect(buildSettingMaterialExtractionPrompt('资料', 'zh-CN').user).toContain('worldSetting')
    expect(buildSettingMaterialExtractionPrompt('Notes', 'en-US').user).toContain('worldbuilding')
  })

  it('parses valid extracted setting fields, strips empty values, and rejects invalid enums', () => {
    const raw = `以下是整理好的 JSON：\n${JSON.stringify({
      genre: '悬疑怪谈',
      subGenre: '都市异闻',
      plotStructure: 'three_act',
      narrativePov: 'invalid_enum',
      goldenFinger: '因果天平：每次收容怪谈需付出等价代价',
      worldSetting: '现代都市表层之下隐藏深渊收容区，规则不可违逆。',
      worldbuilding: '# 深渊世界观\n\n## 三大禁区\n- 旧港区',
      premise: '',
      synopsis: '第一卷：左道事务所建立与深渊糖果事件。',
      unknownKey: 'should-be-ignored',
    })}`

    const parsed = parseExtractedSettingFields(raw)
    expect(parsed).toEqual({
      genre: '悬疑怪谈',
      subGenre: '都市异闻',
      plotStructure: 'three_act',
      goldenFinger: '因果天平：每次收容怪谈需付出等价代价',
      worldSetting: '现代都市表层之下隐藏深渊收容区，规则不可违逆。',
      worldbuilding: '# 深渊世界观\n\n## 三大禁区\n- 旧港区',
      synopsis: '第一卷：左道事务所建立与深渊糖果事件。',
    })
    expect(parsed).not.toHaveProperty('narrativePov')
    expect(parsed).not.toHaveProperty('premise')
    expect(parsed).not.toHaveProperty('unknownKey')
  })

  it('scales extraction budget with model context window and reports truncation accurately', () => {
    expect(resolveSettingExtractionBudgetChars(undefined)).toBe(36_000)
    expect(resolveSettingExtractionBudgetChars(32_000)).toBe(24_000)
    expect(resolveSettingExtractionBudgetChars(128_000)).toBe(57_600)
    expect(resolveSettingExtractionBudgetChars(1_000_000)).toBe(180_000)

    const summary = inspectSettingMaterialBudget([
      { fileName: '世界观设定白皮书.md', text: '世'.repeat(4000) },
      { fileName: '深渊糖果机制.md', text: '糖'.repeat(500) },
    ], 3000)
    expect(summary.truncated).toBe(true)
    expect(summary.files[0]).toMatchObject({ fileName: '世界观设定白皮书.md', originalChars: 4000, keptChars: 1500, truncated: true })
    expect(summary.files[1]).toMatchObject({ fileName: '深渊糖果机制.md', originalChars: 500, keptChars: 500, truncated: false })
  })

  it('deduplicates same-stem files preferring markdown/text over docx', () => {
    const { kept, dropped } = deduplicateSettingMaterialFiles([
      { fileName: '世界观设定白皮书.docx', text: 'docx' },
      { fileName: '世界观设定白皮书.md', text: 'markdown' },
      { fileName: '深渊糖果机制.txt', text: 'txt' },
      { fileName: '深渊糖果机制.docx', text: 'docx-2' },
    ])
    expect(kept.map(item => item.fileName)).toEqual(['世界观设定白皮书.md', '深渊糖果机制.txt'])
    expect(dropped.map(item => `${item.item.fileName}->${item.keptFileName}`)).toEqual([
      '世界观设定白皮书.docx->世界观设定白皮书.md',
      '深渊糖果机制.docx->深渊糖果机制.txt',
    ])
  })

  it('infers lossless direct-fill routes and preserves merged slot text verbatim', () => {
    expect(inferDirectFillTarget('世界观设定白皮书.md')).toBe('worldbuilding')
    expect(inferDirectFillTarget('小说大纲.md')).toBe('synopsis')
    expect(inferDirectFillTarget('入队契机.md')).toBe('premise')
    expect(inferDirectFillTarget('深渊糖果机制.md')).toBe('goldenFinger')
    expect(inferDirectFillTarget('左妄人设.md')).toBe('character-extract')
    expect(inferDirectFillTarget('遗物大全.md')).toBe('knowledge')

    const plan = buildDirectFillPromotionPlan([
      { material: { fileName: '小说大纲.md', text: '第一卷' }, target: 'synopsis' },
      { material: { fileName: '左道指南.md', text: '施工细纲' }, target: 'synopsis' },
      { material: { fileName: '遗物大全.md', text: 'NO.001' }, target: 'knowledge' },
      { material: { fileName: '左妄人设.md', text: '主角档案' }, target: 'character-extract' },
      { material: { fileName: '废稿.md', text: '跳过' }, target: 'skip' },
    ])
    expect(plan.patch).toEqual({ synopsis: '第一卷\n\n---\n\n施工细纲' })
    expect(plan.knowledgeMaterials.map(item => item.fileName)).toEqual(['遗物大全.md'])
    expect(plan.characterMaterials.map(item => item.fileName)).toEqual(['左妄人设.md'])
  })
})
