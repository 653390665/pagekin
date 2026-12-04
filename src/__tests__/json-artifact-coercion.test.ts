import { describe, expect, it } from 'vitest'
import {
  coerceJsonArtifactToMarkdown,
  jsonArrayToMarkdown,
  parseJsonObjectArray,
} from '../shared/json-artifact-coercion'

/**
 * 守「Skill 强制 JSON 但那步要可见文本」这条收口。
 *
 * 四份真实 Skill 的产物形状（从装盘正文抄的）：
 *   lwl-事件生成    [{name,event_type,description,content,related_characters,key_events,locations[]}]
 *   lwl-世界观生成  [{name,description,geography,history,culture,magic_system}]
 *   天马·三幕式     [{title,outline}]
 *   天马·设定强化   [{title,outline}]
 */

describe('JSON 产物转可读文本', () => {
  it('识别「整个响应就是一个对象数组」', () => {
    expect(parseJsonObjectArray('[{"a":1}]')).toEqual([{ a: 1 }])
    // 不是数组 / 不是对象数组 / 空数组 / 坏 JSON → 都不认
    expect(parseJsonObjectArray('{"a":1}')).toBeNull()
    expect(parseJsonObjectArray('[1,2,3]')).toBeNull()
    expect(parseJsonObjectArray('[]')).toBeNull()
    expect(parseJsonObjectArray('[{"a":}')).toBeNull()
    // 前面有散文也不算——只处理「整个响应就是 JSON」
    expect(parseJsonObjectArray('这是大纲：[{"a":1}]')).toBeNull()
  })

  it('lwl-事件生成 的形状能转成有标题有字段的 Markdown', () => {
    const raw = JSON.stringify([
      {
        name: '主角觉醒线',
        event_type: '主线',
        description: '从普通人到拯救世界',
        content: '第一阶段发现异常；第二阶段寻找真相',
        related_characters: '李明（主角），张教授（导师）',
        key_events: '意外获得能力，遇见导师',
        locations: ['江湖', '城市', '国家'],
      },
    ])
    const md = coerceJsonArtifactToMarkdown(raw, 'zh-CN')

    expect(md).toContain('## 主角觉醒线')
    expect(md).toContain('类型：主线')
    expect(md).toContain('相关角色：李明（主角），张教授（导师）')
    // 数组字段用顿号连起来，不是 JSON 数组
    expect(md).toContain('地点：江湖、城市、国家')
    expect(md).not.toContain('"name"')
    expect(md).not.toContain('[')
  })

  it('lwl-世界观生成 的六个字段都在', () => {
    const raw = JSON.stringify([
      {
        name: '灵气复苏',
        description: '现代都市灵气回归',
        geography: '东亚大陆',
        history: '三十年前开始',
        culture: '宗门与官方共存',
        magic_system: '炼气九层',
      },
    ])
    const md = coerceJsonArtifactToMarkdown(raw, 'zh-CN')
    // name 变成条目标题（## 灵气复苏），不再重复成「名称：」条目
    expect(md).toContain('## 灵气复苏')
    for (const label of ['简介', '地理', '历史', '文化', '特殊体系']) {
      expect(md, `缺 ${label}`).toContain(label)
    }
  })

  it('天马两份的 title+outline 形状', () => {
    const raw = JSON.stringify([
      { title: '第一章 日常的终点', outline: '【第一幕·引入】主角的日常…【钩子】…' },
      { title: '第二章 异变的征兆', outline: '【第二幕·展开】…' },
    ])
    const md = coerceJsonArtifactToMarkdown(raw, 'zh-CN')
    expect(md).toContain('## 第一章 日常的终点')
    expect(md).toContain('大纲：【第一幕·引入】')
    expect(md).toContain('## 第二章 异变的征兆')
  })

  it('普通可见文本原样返回（不误伤）', () => {
    const prose = '## 世界观\n\n这是一个灵气复苏的现代都市…'
    expect(coerceJsonArtifactToMarkdown(prose, 'zh-CN')).toBe(prose)
  })

  it('英文界面用英文字段名', () => {
    const md = jsonArrayToMarkdown([{ name: 'A', description: 'B' }], 'en-US')
    expect(md).toContain('## A')
    expect(md).toContain('Description：B')
  })

  it('未登记的字段原样用键名，不丢信息', () => {
    const md = jsonArrayToMarkdown([{ name: 'X', custom_field: 'Y' }], 'zh-CN')
    expect(md).toContain('custom_field：Y')
  })
})
