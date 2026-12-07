import { describe, expect, it } from 'vitest'
import { extractAuthoredNames } from '../authored-names'

/**
 * 从作者档案里提取人名。
 *
 * 只认高置信度写法：行首名字 + 逗号/冒号/破折号/括号。
 * 宁可少提，也不把普通词当人名——错提比漏提更糟：
 * 模型会围绕一个不存在的人编出一整条线。
 */

const PROTAGONIST = `秦昭野，二十一岁，辽东青石镇上打杂跑腿的孤儿。身量颀长骨架宽大，
常年搬货劈柴练出一身深栗色紧实筋肉，左眉尾一道幼年旧疤。

显性目标很直接：养父秦老爹被一伙来历不明的人杀死在更楼上。

**性格**：认准的事九头牛拉不回
**弱点**：天生神力，动手不知轻重`

const SUPPORTING = `秦老爹，五十七岁，走关内外关卡的老跑商。
关无恙，二十六岁，青石镇巡检司捕头。
杜横，四十岁，镇上「带点货」的掌柜。
苏横，三十九岁，镇上盐号账房。`

const REAL_WORLD = `辽东镇位于辽河下游，军屯与民屯交错。
卫所军官吃空额，巡检司捕快形同虚设。`

describe('从作者档案提取人名', () => {
  it('主角档案里认出本人', () => {
    expect(extractAuthoredNames(PROTAGONIST)).toContain('秦昭野')
  })

  it('配角档案里认出全部四个', () => {
    const names = extractAuthoredNames(SUPPORTING)
    for (const expected of ['秦老爹', '关无恙', '杜横', '苏横']) {
      expect(names, `漏了 ${expected}`).toContain(expected)
    }
  })

  it('不把「性格 / 弱点」这类小标题当人名', () => {
    /*
     * 这是最重要的一条：`**性格**：` 和 `秦昭野，` 是同一个形状。
     * 错提会让模型围绕一个不存在的人编出一整条故事线。
     */
    const names = extractAuthoredNames(PROTAGONIST)
    expect(names).not.toContain('性格')
    expect(names).not.toContain('弱点')
  })

  it('世界观文本里不硬造人名', () => {
    // 「辽东镇位于…」是地名开头，不是人。没有明确的人名标记就不提。
    expect(extractAuthoredNames(REAL_WORLD)).toHaveLength(0)
  })

  it('空文本返回空数组', () => {
    expect(extractAuthoredNames('')).toEqual([])
    expect(extractAuthoredNames(null)).toEqual([])
    expect(extractAuthoredNames(undefined)).toEqual([])
  })

  it('不会把「以上 / 注意」这类起始词当人名', () => {
    const text = '以上，是全部设定。\n注意：不要改。'
    const names = extractAuthoredNames(text)
    expect(names).not.toContain('以上')
    expect(names).not.toContain('注意')
  })

  it('同一名字出现多次只保留一次', () => {
    const text = '秦昭野，二十一岁。\n秦昭野，孤儿。\n秦昭野，神力。'
    expect(extractAuthoredNames(text).filter(n => n === '秦昭野')).toHaveLength(1)
  })
})
