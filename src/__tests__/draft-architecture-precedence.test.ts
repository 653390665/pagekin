import { describe, expect, it } from 'vitest'
import { selectAuthoredConfigFacts } from '../services/workflows/authored-config-facts'

/**
 * 守「谁说了算」这条规则——它是四条链路共用的一份实现。
 *
 * 两组仲裁：
 *
 *   架构 vs 作者配置
 *     架构有 premise / worldbuilding → 设定页同名栏让位
 *
 *   角色卡 vs 作者自由文本
 *     卡里已经有这个人 → 自由文本让位
 *     卡里没有这个人 → 自由文本保留（它是唯一来源）
 *
 * 第二条是本轮新增。此前两个来源直接拼进同一个 prompt，模型自己挑一个，
 * 同一项目换个模型就会选出不同版本。
 */

const config = {
  coreOutline: '作者写的核心大纲',
  worldSetting: '作者写的世界观',
  goldenFinger: '金手指',
  protagonistProfile: '秦照野，二十一岁，辽东青石镇打杂的孤儿',
  supportingCharacters: '柳三娘，四十三岁，镇口酒肆的老板娘',
}

describe('架构优先：同名栏不再重复注入', () => {
  it('架构为空、卡里空 → 设定页五栏全部注入', () => {
    const { facts } = selectAuthoredConfigFacts({}, config)
    expect(facts).toEqual([
      '作者写的核心大纲',
      '作者写的世界观',
      '金手指',
      '秦照野，二十一岁，辽东青石镇打杂的孤儿',
      '柳三娘，四十三岁，镇口酒肆的老板娘',
    ])
  })

  it('架构有前提时，设定页核心大纲让位', () => {
    const { facts, yielded } = selectAuthoredConfigFacts({ premise: '# 故事前提\n\nAI 写的前提' }, config)
    expect(facts).not.toContain('作者写的核心大纲')
    expect(facts).toContain('作者写的世界观')
    // 让位要留痕：界面上要能回答「我这段为什么没进去」
    expect(yielded.map(entry => entry.field)).toContain('coreOutline')
  })

  it('架构有世界观时，设定页世界观让位', () => {
    const { facts } = selectAuthoredConfigFacts({ worldbuilding: '# 世界观\n\nAI 写的世界观' }, config)
    expect(facts).not.toContain('作者写的世界观')
    expect(facts).toContain('作者写的核心大纲')
  })

  it('金手指始终保留（架构没有对应的列）', () => {
    const { facts } = selectAuthoredConfigFacts({ premise: 'p', worldbuilding: 'w' }, config)
    expect(facts).toContain('金手指')
  })

  it('空白字符串不算有内容', () => {
    const { facts } = selectAuthoredConfigFacts({ premise: '   ', worldbuilding: '' }, config)
    expect(facts).toContain('作者写的核心大纲')
    expect(facts).toContain('作者写的世界观')
  })

  it('core 读不到时退回设定页全部（不因为一次读取失败就丢作者事实）', () => {
    expect(selectAuthoredConfigFacts(null, config).facts).toHaveLength(5)
    expect(selectAuthoredConfigFacts(undefined, config).facts).toHaveLength(5)
  })
})

describe('角色卡优先：卡里已有的人，自由文本让位', () => {
  it('卡里有「秦照野」→ 主角人设让位', () => {
    const { facts, yielded } = selectAuthoredConfigFacts(
      { rosterNames: ['秦照野'] },
      config,
    )
    expect(facts).not.toContain('秦照野，二十一岁，辽东青石镇打杂的孤儿')
    expect(yielded.find(entry => entry.field === 'protagonistProfile')?.reason).toBe('architecture-wins')
  })

  it('卡里有「柳三娘」→ 配角档案让位', () => {
    const { facts } = selectAuthoredConfigFacts(
      { rosterNames: ['柳三娘'] },
      config,
    )
    expect(facts).not.toContain('柳三娘，四十三岁，镇口酒肆的老板娘')
  })

  it('卡里没有这个人 → 自由文本保留（它是唯一来源）', () => {
    const { facts } = selectAuthoredConfigFacts(
      { rosterNames: ['赵九'] },
      config,
    )
    // 主角和配角都不在卡里，两段都该保留
    expect(facts).toContain('秦照野，二十一岁，辽东青石镇打杂的孤儿')
    expect(facts).toContain('柳三娘，四十三岁，镇口酒肆的老板娘')
  })

  it('自由文本不提到任何人名时也保留（它说的不是卡里那个人）', () => {
    const { facts } = selectAuthoredConfigFacts(
      { rosterNames: ['秦照野'] },
      { protagonistProfile: '一个沉默寡言、左手常年插在袖中的男人' },
    )
    expect(facts).toHaveLength(1)
  })

  it('卡里一个人都没有时，不误伤自由文本', () => {
    const { facts } = selectAuthoredConfigFacts({ rosterNames: [] }, config)
    expect(facts).toContain('秦照野，二十一岁，辽东青石镇打杂的孤儿')
    expect(facts).toContain('柳三娘，四十三岁，镇口酒肆的老板娘')
  })

  it('两组仲裁互不干扰：架构让位世界观，卡让位主角', () => {
    const { facts, yielded } = selectAuthoredConfigFacts(
      { worldbuilding: 'w', rosterNames: ['秦照野'] },
      config,
    )
    expect(facts).not.toContain('作者写的世界观')   // 架构赢
    expect(facts).not.toContain('秦照野，二十一岁，辽东青石镇打杂的孤儿') // 卡赢
    expect(facts).toContain('金手指')               // 无人竞争
    expect(facts).toContain('柳三娘，四十三岁，镇口酒肆的老板娘') // 卡里没有，保留
    expect(yielded).toHaveLength(2)
  })

  it('配角栏含未进卡的新角色时，不因其中 1 人已在卡里就整栏丢弃', () => {
    const mixed = '柳三娘，四十三岁，镇口酒肆的老板娘\n陈七，三十岁，码头老脚夫'
    const { facts, yielded } = selectAuthoredConfigFacts(
      { rosterNames: ['柳三娘'] },
      { ...config, supportingCharacters: mixed },
    )
    expect(facts).toContain(mixed)
    expect(yielded.map(entry => entry.field)).not.toContain('supportingCharacters')
  })

  it('配角栏分节全部角色都在卡里时正常让位，单角色属性多行不误判为新人', () => {
    const allCovered = '## 柳三娘\n镇口酒肆的老板娘\n\n## 陈七\n码头老脚夫'
    const singleProfileWithAttrs = '姓名：秦照野\n年龄：二十一岁\n性格：沉稳寡言'
    const { yielded } = selectAuthoredConfigFacts(
      { rosterNames: ['秦照野', '柳三娘', '陈七'] },
      { ...config, protagonistProfile: singleProfileWithAttrs, supportingCharacters: allCovered },
    )
    expect(yielded.map(entry => entry.field)).toContain('protagonistProfile')
    expect(yielded.map(entry => entry.field)).toContain('supportingCharacters')
  })
})
