import { describe, expect, it } from 'vitest'

import { slicePlotOutlineRange } from '../shared/plot-outline-contract'

/**
 * 守「蓝图只看本批章节的大纲」。
 *
 * ## 原来的缺口
 *
 * 蓝图生成把**整本** `synopsis`（100 章）塞进 prompt，而这一次只写
 * 第 3–7 章。模型在读 100 章大纲时很难把注意力放在「第 5 章写了什么」上，
 * 实测里它常按整体印象排章——这是「蓝图和正文对不上」的最后一环。
 *
 * ## 裁剪的边界
 *
 * 只读，不重建：范围外的原文一个字都不动。
 * 认不出章节结构就原样返回——宁可给整篇，也不因为解析失败丢掉大纲。
 */

const OUTLINE = [
  '# 情节大纲',
  '',
  '## 第1章：雾钟提前',
  '钟在丑时响了。主角第一次进码头。',
  '',
  '## 第2章：空棺',
  '父亲的棺是空的。',
  '',
  '## 第3章：盐引',
  '三家盐商开始互相试探。',
  '',
  '## 第4章：旧账',
  '账本被翻出来，出现第三个人的笔迹。',
  '',
  '## 第5章：沉船',
  '沉船在浅滩露出来。',
].join('\n')

describe('情节大纲按章节范围裁剪', () => {
  it('只取出范围内那几章', () => {
    const sliced = slicePlotOutlineRange(OUTLINE, { from: 3, to: 4 })
    expect(sliced).toContain('第3章：盐引')
    expect(sliced).toContain('第4章：旧账')
    expect(sliced).not.toContain('第1章：雾钟提前')
    expect(sliced).not.toContain('第5章：沉船')
  })

  it('单章范围只给它自己那一章', () => {
    const sliced = slicePlotOutlineRange(OUTLINE, { from: 5, to: 5 })
    expect(sliced).toContain('第5章：沉船')
    expect(sliced).not.toContain('第4章：旧账')
  })

  it('范围外一个字都不改：不重排标题、不加覆盖说明', () => {
    /*
     * 与 `renderPlotOutlineRange` 的区别就在这：那个负责重建大纲，
     * 会补标题、补「已覆盖到第 N 章」的说明。这里只读。
     */
    const sliced = slicePlotOutlineRange(OUTLINE, { from: 3, to: 3 })
    expect(sliced).not.toContain('大纲批次进度')
    expect(sliced.startsWith('## 第3章：盐引')).toBe(true)
    // 章节正文原样保留
    expect(sliced).toContain('三家盐商开始互相试探。')
  })

  it('没有章节结构时原样返回', () => {
    /*
     * 作者可能把情节大纲写成一整段散文，没有「第N章」标题。
     * 这时裁剪无从下手——给整篇是唯一安全的选择。
     */
    const prose = '主角在码头长大，父亲被杀，他用十年查清真相。'
    expect(slicePlotOutlineRange(prose, { from: 3, to: 4 })).toBe(prose)
  })

  it('范围完全落在已有章节之外时原样返回', () => {
    // 例如大纲只写到第 5 章、但要生成第 20 章的蓝图：不能返回空。
    expect(slicePlotOutlineRange(OUTLINE, { from: 20, to: 22 })).toBe(OUTLINE)
  })

  it('认得出「第3-5章」这类合并标题', () => {
    const grouped = [
      '## 第1章：开局',
      '开局内容。',
      '',
      '## 第3-5章：盐战',
      '三章合并写的盐战。',
    ].join('\n')
    const sliced = slicePlotOutlineRange(grouped, { from: 4, to: 4 })
    expect(sliced).toContain('盐战')
    expect(sliced).not.toContain('开局内容')
  })

  it('认得出英文标题', () => {
    const english = [
      '# Plot Outline',
      '',
      '## Chapter 1: Fog Bell',
      'The bell rings early.',
      '',
      '## Chapter 2: Empty Coffin',
      'The coffin is empty.',
    ].join('\n')
    const sliced = slicePlotOutlineRange(english, { from: 2, to: 2 })
    expect(sliced).toContain('Empty Coffin')
    expect(sliced).not.toContain('Fog Bell')
  })
})
