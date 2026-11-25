import { describe, expect, it } from 'vitest'

import { normalizeBookTitle, parseBookTitleCandidates } from '../book-title'

describe('normalizeBookTitle', () => {
  it('strips numbering, bullets and title brackets', () => {
    expect(normalizeBookTitle('1. 《雨夜列车》')).toBe('雨夜列车')
    expect(normalizeBookTitle('- 「灰灯客栈」')).toBe('灰灯客栈')
    expect(normalizeBookTitle('（2）雾中灯塔')).toBe('雾中灯塔')
  })

  it('strips a label prefix', () => {
    expect(normalizeBookTitle('书名：雨夜列车')).toBe('雨夜列车')
    expect(normalizeBookTitle('候选 3: 雾中灯塔')).toBe('雾中灯塔')
  })

  it('strips a trailing parenthetical note', () => {
    expect(normalizeBookTitle('雨夜列车（12 字以内）')).toBe('雨夜列车')
  })

  it('leaves a plain title alone', () => {
    expect(normalizeBookTitle('灰灯客栈')).toBe('灰灯客栈')
  })
})

describe('parseBookTitleCandidates', () => {
  it('picks short standalone lines and skips prose', () => {
    const text = [
      '1. 《雨夜列车》',
      '这个名字取自最后一章的意象，暗示主角再也回不去。',
      '2. 灰灯客栈',
      '3. 雾中灯塔。',
      '- 云上档案',
    ].join('\n')
    expect(parseBookTitleCandidates(text).map(item => item.title)).toEqual([
      '雨夜列车',
      '灰灯客栈',
      '云上档案',
    ])
  })

  it('skips lines whose colon introduces an explanation', () => {
    const text = '雨夜列车：一个关于逃离与回望的故事\n灰灯客栈'
    expect(parseBookTitleCandidates(text).map(item => item.title)).toEqual(['灰灯客栈'])
  })

  it('deduplicates and caps the list', () => {
    const text = Array.from({ length: 20 }, (_, index) => `${index + 1}. 书名${index}`).join('\n')
    const candidates = parseBookTitleCandidates(`${text}\n1. 书名0`)
    expect(candidates).toHaveLength(8)
    expect(new Set(candidates.map(item => item.title)).size).toBe(8)
  })

  it('rejects a single character and overly long lines', () => {
    expect(parseBookTitleCandidates('雨')).toEqual([])
    expect(parseBookTitleCandidates('一'.repeat(41))).toEqual([])
  })

  it('returns an empty list for empty input', () => {
    expect(parseBookTitleCandidates('')).toEqual([])
    expect(parseBookTitleCandidates('   \n\n  ')).toEqual([])
  })

  it('keeps the original line for traceability', () => {
    const [first] = parseBookTitleCandidates('1. 《雨夜列车》')
    expect(first.source).toBe('1. 《雨夜列车》')
    expect(first.title).toBe('雨夜列车')
  })
})
