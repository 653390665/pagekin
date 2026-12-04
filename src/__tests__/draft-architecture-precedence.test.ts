import { describe, expect, it } from 'vitest'
import { selectAuthoredConfigFacts } from '../services/workflows/authored-config-facts'

/**
 * 守「架构有内容时，设定页同名栏让位」这条规则。
 *
 * 背景：project_core 里两组列并存——
 *   core_outline / world_setting  作者配置的骨架
 *   premise / worldbuilding       架构产物
 *
 * 正文生成时两边都会注入，而架构通常是设定页的扩写版，
 * 整段不同所以原有去重（只剔除完全相同的段落）失效，
 * 模型会收到两份同类但措辞不同的设定。
 *
 * 规则：架构有内容 → 设定页那一栏不再作为独立事实。
 */

const config = {
  coreOutline: '作者写的核心大纲',
  worldSetting: '作者写的世界观',
  goldenFinger: '金手指',
  protagonistProfile: '主角档案',
  supportingCharacters: '配角档案',
}

describe('架构优先：同名栏不再重复注入', () => {
  it('架构为空时，设定页五栏全部注入', () => {
    expect(selectAuthoredConfigFacts({}, config)).toEqual([
      '作者写的核心大纲',
      '作者写的世界观',
      '金手指',
      '主角档案',
      '配角档案',
    ])
  })

  it('架构有前提时，设定页核心大纲让位', () => {
    const facts = selectAuthoredConfigFacts({ premise: '# 故事前提\n\nAI 写的前提' }, config)
    expect(facts).not.toContain('作者写的核心大纲')
    // 世界观还没生成，仍然保留
    expect(facts).toContain('作者写的世界观')
  })

  it('架构有世界观时，设定页世界观让位', () => {
    const facts = selectAuthoredConfigFacts({ worldbuilding: '# 世界观\n\nAI 写的世界观' }, config)
    expect(facts).not.toContain('作者写的世界观')
    expect(facts).toContain('作者写的核心大纲')
  })

  it('架构两节都有时，只留没有对应列的三项', () => {
    expect(selectAuthoredConfigFacts({ premise: 'p', worldbuilding: 'w' }, config)).toEqual([
      '金手指', '主角档案', '配角档案',
    ])
  })

  it('金手指与角色档案始终保留（架构没有对应的列）', () => {
    const facts = selectAuthoredConfigFacts({ premise: 'p', worldbuilding: 'w' }, config)
    expect(facts).toContain('金手指')
    expect(facts).toContain('主角档案')
    expect(facts).toContain('配角档案')
  })

  it('空白字符串不算有内容', () => {
    const facts = selectAuthoredConfigFacts({ premise: '   ', worldbuilding: '' }, config)
    expect(facts).toContain('作者写的核心大纲')
    expect(facts).toContain('作者写的世界观')
  })

  it('core 读不到时退回设定页全部（不因为一次读取失败就丢作者事实）', () => {
    expect(selectAuthoredConfigFacts(null, config)).toHaveLength(5)
    expect(selectAuthoredConfigFacts(undefined, config)).toHaveLength(5)
  })
})
