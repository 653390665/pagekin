import { describe, expect, it } from 'vitest'
import { stripLeadingDuplicateChapterHeading } from '../export-service'

describe('stripLeadingDuplicateChapterHeading', () => {
  it('strips exact and variant Markdown ATX chapter headings', () => {
    expect(stripLeadingDuplicateChapterHeading('# 第1章 风起\n\n夜风吹过长街。', 1, '风起', 'zh-CN'))
      .toBe('夜风吹过长街。')
    expect(stripLeadingDuplicateChapterHeading('## 第 1 章：风起\n\n夜风吹过长街。', 1, '风起', 'zh-CN'))
      .toBe('夜风吹过长街。')
    expect(stripLeadingDuplicateChapterHeading('### 第一章 风起\n\n夜风吹过长街。', 1, '风起', 'zh-CN'))
      .toBe('夜风吹过长街。')
    expect(stripLeadingDuplicateChapterHeading('\n\n# Chapter 12: The Storm\n\nRain hit the glass.', 12, 'The Storm', 'en-US'))
      .toBe('Rain hit the glass.')
  })

  it('strips plain-text and bold duplicate chapter headings', () => {
    expect(stripLeadingDuplicateChapterHeading('第1章 风起\n\n夜风吹过长街。', 1, '风起', 'zh-CN'))
      .toBe('夜风吹过长街。')
    expect(stripLeadingDuplicateChapterHeading('第十二章：归途\n\n雪落无声。', 12, '归途', 'zh-CN'))
      .toBe('雪落无声。')
    expect(stripLeadingDuplicateChapterHeading('**第3章 破局**\n\n灯火亮起。', 3, '破局', 'zh-CN'))
      .toBe('灯火亮起。')
    expect(stripLeadingDuplicateChapterHeading('第1章\n\n夜风吹过长街。', 1, '风起', 'zh-CN'))
      .toBe('夜风吹过长街。')
    expect(stripLeadingDuplicateChapterHeading('Chapter 2 - Dawn\n\nThe sky turned pale.', 2, 'Dawn', 'en-US'))
      .toBe('The sky turned pale.')
  })

  it('preserves opening prose sentences that are not duplicate headings', () => {
    const prose1 = '第一章：The sign reads “夜航 Café”.'
    expect(stripLeadingDuplicateChapterHeading(prose1, 1, '起航', 'zh-CN')).toBe(prose1)

    const prose2 = '第四章：归航。'
    expect(stripLeadingDuplicateChapterHeading(prose2, 4, '归来', 'zh-CN')).toBe(prose2)

    const prose3 = '第2章 风起\n\n正文还在讲第1章的事。'
    expect(stripLeadingDuplicateChapterHeading(prose3, 1, '风起', 'zh-CN')).toBe(prose3)

    const singleLinePlain = '第1章 风起'
    expect(stripLeadingDuplicateChapterHeading(singleLinePlain, 1, '风起', 'zh-CN')).toBe(singleLinePlain)
  })
})
