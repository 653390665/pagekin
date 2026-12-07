import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { extractAuthoredNames } from '../shared/authored-names'

/**
 * 守「作者写好的档案，名单不要再重编一遍」。
 *
 * ## 用户的判断
 *
 * 「不是有主角和配角生成的 skill 吗？生成完之后直接交接过去不就好了吗」
 *
 * 对。`CharacterIdentitySlot` 只要求五个字段：
 *
 *   slotId, name, role, narrativeDuty, relations[]
 *
 * 而设定页那两栏（主角人设 / 配角与人设补充）里，作者已经写好了
 * **谁是谁**。名单这一步真正要补的只有 `narrativeDuty`（叙事职能）
 * 和 `relations`（关系网），不是重新发明人名。
 *
 * ## 为什么要在代码侧提取人名
 *
 * 档案是一整段自由文本，人名混在外貌、性格、来历里。模型面对它时
 * 实测会漏掉配角、或把地名/栏目标题当成人名。先摘成结构化清单，
 * 模型只需回答「这些人的职能和关系」。
 *
 * ## 一个不能忘的约束
 *
 * 身份清单这一步的 prompt 有 32768 字节硬上限，余量只剩几十字节。
 * 所以新增说明必须挂在条件里——`architecture.command.test.ts` 里
 * 「预算超限」那条测试会立刻发现挤爆。
 */

const source = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

const PROTAGONIST = `秦昭野，二十一岁，辽东青石镇上打杂跑腿的孤儿。
**性格**：认准的事九头牛拉不回
**弱点**：天生神力，动手不知轻重`

const SUPPORTING = `秦老爹，五十七岁，走关内外关卡的老跑商。
关无恙，二十六岁，青石镇巡检司捕头。
杜横，四十岁，镇上「带点货」的掌柜。`

describe('作者档案的人名会交接给名单步骤', () => {
  it('从主角与配角两栏都提取', () => {
    expect(extractAuthoredNames(PROTAGONIST)).toContain('秦昭野')
    expect(extractAuthoredNames(SUPPORTING)).toEqual(
      expect.arrayContaining(['秦老爹', '关无恙', '杜横']),
    )
  })

  it('名单步骤把提取结果作为 authoredNames 传入', () => {
    const command = source('src/services/workflows/commands/architecture.command.ts')
    expect(command).toContain('extractAuthoredNames')
    expect(command).toContain('authoredCastNames')
    expect(command).toMatch(/authoredCastNames\.length > 0 \? \{ authoredNames: authoredCastNames \}/)
  })

  it('两栏都为空时不注入这个键', () => {
    /*
     * 空数组会让模型以为「作者写了 0 个人」，
     * 反而更容易让它自由发挥。条件展开只在该有内容时才加。
     */
    const command = source('src/services/workflows/commands/architecture.command.ts')
    const marker = command.indexOf('authoredNames: authoredCastNames')
    const before = command.slice(Math.max(0, marker - 120), marker)
    expect(before).toContain('authoredCastNames.length > 0')
  })

  it('提示词要求 authoredNames 里的人必须原样成为成员', () => {
    const prompt = source('src/services/prompt-language.ts')
    expect(prompt).toContain('authoredNames 里的名字来自作者档案，必须原样成为清单成员')
    expect(prompt).toContain('Every name in authoredNames comes from the author profile')
  })

  it('新增说明挂在条件里，不挤占固定预算', () => {
    /*
     * 身份清单 prompt 有 32768 字节硬上限，余量只剩几十字节。
     * 无条件加字会让「预算超限」那条测试从「第二次调用才抛」
     * 变成「第一次调用前就抛」——功能没坏，但降级路径被挤掉。
     */
    const prompt = source('src/services/prompt-language.ts')
    const zhBlock = prompt.slice(prompt.indexOf('manifestTask: (context, minimum)'), prompt.indexOf('detailTask: input'))
    expect(zhBlock).toContain("context.includes('authoredNames')")
    const enBlock = prompt.slice(prompt.indexOf('[Identity-planning context]'), prompt.indexOf('[Character-detail context]'))
    expect(enBlock).toContain("context.includes('authoredNames')")
  })

  it('不会把档案里的栏目标题当成人名', () => {
    /*
     * `**性格**：` 与 `秦昭野，` 是同一个形状。错提会让模型
     * 围绕一个不存在的人编出一整条故事线。
     */
    const names = extractAuthoredNames(PROTAGONIST)
    expect(names).toContain('秦昭野')
    expect(names).not.toContain('性格')
    expect(names).not.toContain('弱点')
  })
})
