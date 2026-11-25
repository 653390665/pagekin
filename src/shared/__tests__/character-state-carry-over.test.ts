import { describe, expect, it } from 'vitest'

import { droppedCarryOverItems, isCarryOverStateField } from '../character-state-carry-over'

describe('droppedCarryOverItems', () => {
  it('reports the entries a shorter list silently lost', () => {
    expect(droppedCarryOverItems('keyItems', '干粮、水壶、城防地图', '钱袋'))
      .toEqual(['干粮', '水壶', '城防地图'])
  })

  it('reports nothing when every entry is still present, even reordered or re-annotated', () => {
    expect(droppedCarryOverItems('keyItems', '干粮、水壶、城防地图', '城防地图（第3章换得）、干粮 x2、水壶')).toEqual([])
  })

  it('reports only the missing entries, not the whole list', () => {
    expect(droppedCarryOverItems('keyItems', '干粮、水壶、城防地图', '干粮、水壶、铜钱')).toEqual(['城防地图'])
  })

  it('lets an entry the author already marked as gone disappear', () => {
    expect(droppedCarryOverItems('keyItems', '干粮（已用完）、水壶、城防地图', '水壶、城防地图')).toEqual([])
    expect(droppedCarryOverItems('keyItems', '疗伤药（已服用）、水壶', '水壶')).toEqual([])
  })

  it('treats an explicitly emptied field as a deliberate clear', () => {
    expect(droppedCarryOverItems('keyItems', '干粮、水壶、城防地图', '')).toEqual([])
    expect(droppedCarryOverItems('keyItems', '干粮、水壶、城防地图', '   ')).toEqual([])
  })

  it('does not guess entry boundaries in prose or a single entry', () => {
    expect(droppedCarryOverItems('keyItems', '一把祖传的青铜短剑', '钱袋')).toEqual([])
    expect(droppedCarryOverItems('keyItems', '', '钱袋')).toEqual([])
  })

  it('ignores separators used inside one entry', () => {
    expect(droppedCarryOverItems('keyItems', '干粮，水壶；城防地图', '干粮/水壶/城防地图')).toEqual([])
  })

  it('only guards the accumulating fields', () => {
    // 位置、心理、近期事件本来就该整体替换：本章没提到的旧地点不算丢失。
    expect(droppedCarryOverItems('location', '北塔、旧站、码头', '青石关')).toEqual([])
    expect(droppedCarryOverItems('recentEvents', '甲、乙、丙', '丁')).toEqual([])
    expect(isCarryOverStateField('keyItems')).toBe(true)
    expect(isCarryOverStateField('location')).toBe(false)
  })
})
