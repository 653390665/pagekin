import { describe, expect, it } from 'vitest'

import {
  chapterExecutionContractText,
  toWriterChapterInfo,
} from '../commands/draft-generation-helpers'
import {
  buildBlueprintKeepOutReviewBlock,
  parseBlueprintKeepOutItems,
} from '../commands/review-chapter.command'
import {
  protectsRecordedDeath,
  writesCausedDeath,
} from '../../../shared/character-state-carry-over'

describe('Batch 3A: blueprint continuity & keep-out wiring', () => {
  it('injects chapterStart, chapterEnd, keepOut, and pov into WriterChapterInfo and execution contract', () => {
    const writerInfo = toWriterChapterInfo({
      projectPath: 'C:\\book',
      chapterNumber: 1,
      title: '黑匣拍卖',
      role: '起',
      purpose: '阻止拍卖',
      characters: ['玛拉'],
      keyEvents: '玛拉押上最后一枚金币',
      suspenseHook: '盒子比记忆轻一半',
      chapterStart: '拍卖师第二次喊价',
      chapterEnd: '玛拉接过封死的盒子',
      keepOut: '不要写盒子里有什么；不要让幕后黑手露面',
      pov: '玛拉',
      userGuidance: '',
    }, [], [])

    expect(writerInfo.chapterStart).toBe('拍卖师第二次喊价')
    expect(writerInfo.chapterEnd).toBe('玛拉接过封死的盒子')
    expect(writerInfo.keepOut).toBe('不要写盒子里有什么；不要让幕后黑手露面')
    expect(writerInfo.pov).toBe('玛拉')

    const contract = chapterExecutionContractText('zh-CN', writerInfo)
    expect(contract.authorItems).toContain('本章起点: 拍卖师第二次喊价')
    expect(contract.authorItems).toContain('本章终点: 玛拉接过封死的盒子')
    expect(contract.authorItems).toContain('本章不要写（严格禁止）: 不要写盒子里有什么；不要让幕后黑手露面')
    expect(contract.authorItems).toContain('视角人物: 玛拉')
  })

  it('parses keepOut items and builds mandatory severity=error review instructions', () => {
    const items = parseBlueprintKeepOutItems('- 不要揭晓盒子里有什么\n2. 不要让幕后黑手露面；不要解释信的来历')
    expect(items).toEqual(['不要揭晓盒子里有什么', '不要让幕后黑手露面', '不要解释信的来历'])

    const zhBlock = buildBlueprintKeepOutReviewBlock('不要揭晓盒子里有什么；不要让幕后黑手露面', 'zh-CN')
    expect(zhBlock).toContain('【本章不要写（逐条硬核查）】')
    expect(zhBlock).toContain('- 不要揭晓盒子里有什么')
    expect(zhBlock).toContain('severity="error"')

    const enBlock = buildBlueprintKeepOutReviewBlock('Leave the box contents out', 'en-US')
    expect(enBlock).toContain('[Keep out of this chapter — mandatory item-by-item check]')
    expect(enBlock).toContain('- Leave the box contents out')
    expect(enBlock).toContain('severity="error"')

    expect(buildBlueprintKeepOutReviewBlock('   ', 'zh-CN')).toBe('')
  })
})

describe('Batch 3A: character death protection guard', () => {
  it('recognizes real death statements and ignores non-fatal expressions', () => {
    expect(writesCausedDeath('已死（第12章码头伏击中被毒箭射杀）')).toBe(true)
    expect(writesCausedDeath('身亡，死于坍塌的矿井')).toBe(true)
    expect(writesCausedDeath('Deceased — killed at the harbor ambush')).toBe(true)

    expect(writesCausedDeath('假死脱身，潜伏城外')).toBe(false)
    expect(writesCausedDeath('重伤濒死，被师妹救回')).toBe(false)
    expect(writesCausedDeath('死里逃生，左肩中箭未死')).toBe(false)
    expect(writesCausedDeath('Feigned death to escape the guards')).toBe(false)
    expect(writesCausedDeath('Near-death after the duel')).toBe(false)
  })

  it('holds non-death updates for review once death is recorded on a character', () => {
    const deadFields = [
      { field: 'physicalState' as const, value: '已死（死于毒箭）' },
      { field: 'location' as const, value: '旧码头' },
      { field: 'recentEvents' as const, value: '第12章遇害身亡' },
    ]

    // 试图把已死角色改成健康或在客栈喝茶 -> 拦截
    expect(protectsRecordedDeath('physicalState', '已死（死于毒箭）', '轻伤，已包扎', deadFields)).toBe(true)
    expect(protectsRecordedDeath('location', '旧码头', '城南酒馆', deadFields)).toBe(true)
    expect(protectsRecordedDeath('mentalState', '', '心情平静', deadFields)).toBe(true)
    expect(protectsRecordedDeath('recentEvents', '第12章遇害身亡', '与主角约定明日见面', deadFields)).toBe(true)

    // 保留死亡事实的补充记录 -> 允许
    expect(protectsRecordedDeath('physicalState', '已死（死于毒箭）', '已死（第12章死于毒箭，遗体安葬于北坡）', deadFields)).toBe(false)
    // 物品清单（如遗物交接）不走死亡保护
    expect(protectsRecordedDeath('keyItems', '铜钥匙', '无', deadFields)).toBe(false)
    // 未死亡角色的正常更新 -> 允许
    expect(protectsRecordedDeath('physicalState', '重伤濒死', '已脱离危险', [
      { field: 'physicalState', value: '重伤濒死' },
    ])).toBe(false)
  })
})
