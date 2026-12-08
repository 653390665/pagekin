import { describe, expect, it } from 'vitest'
import {
  buildSettingMaterialExtractionPrompt,
  joinSettingMaterialsForPrompt,
  parseExtractedSettingFields,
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
})
