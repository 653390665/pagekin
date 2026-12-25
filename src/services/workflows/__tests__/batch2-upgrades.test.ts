import { beforeEach, describe, expect, it } from 'vitest'

import {
  blueprintWritePrefill,
  chapterWriteFormFromPrefill,
} from '../chapter-write-launch'
import { createChapterInfoFromDialogInput } from '../chapter-creation-parameters'
import type { ChapterBlueprint } from '../directory-workflow'
import { useEditorStore } from '../../../stores/editor-store'
import {
  plotOutlineConfirmedPrefix,
  plotOutlineNextChapter,
  plotOutlineRangeEffect,
  renderPlotOutlineRange,
  validPlotOutlineEntry,
} from '../../../shared/plot-outline-contract'
import { outlineProgress } from '../../../shared/plot-outline-checkpoint'

describe('Batch 2: blueprint suspenseHook passthrough', () => {
  it('carries suspenseHook from blueprint prefill through form into ChapterInfo', () => {
    const blueprint: ChapterBlueprint = {
      chapterNumber: 3,
      title: '黑匣拍卖',
      role: '转折',
      purpose: '玛拉被迫买下封死的黑匣',
      characters: ['玛拉', '拍卖师'],
      keyEvents: '拍卖师喊到第二次，玛拉押上最后一枚金币。',
      suspenseHook: '她掂了掂盒子，比记忆中轻了一半。',
      userGuidance: '先别写盒子里有什么',
      notes: '',
      notesUpdatedAt: '',
    }

    const prefill = blueprintWritePrefill(blueprint)
    expect(prefill.suspenseHook).toBe('她掂了掂盒子，比记忆中轻了一半。')

    const form = chapterWriteFormFromPrefill({ ...prefill, chapterNumber: 3 }, 3000)
    expect(form.suspenseHook).toBe('她掂了掂盒子，比记忆中轻了一半。')

    const info = createChapterInfoFromDialogInput({
      projectPath: 'C:\\book',
      chapterNumber: form.chapterNumber,
      title: form.title,
      role: form.role,
      purpose: form.purpose,
      keyEvents: form.keyEvents,
      characters: form.characters,
      suspenseHook: form.suspenseHook,
      userGuidance: form.userGuidance,
      knowledgeQueryHint: form.knowledgeHint,
      wordsTarget: form.wordsTarget,
      defaultWordsTarget: 3000,
    })

    expect(info.suspenseHook).toBe('她掂了掂盒子，比记忆中轻了一半。')
  })
})

describe('Batch 2: editor tab reordering', () => {
  beforeEach(() => {
    useEditorStore.setState({
      tabs: [
        { id: 'tab-a', name: '设定', type: 'config' },
        { id: 'tab-b', name: '架构', type: 'outline' },
        { id: 'tab-c', name: '第 1 章', type: 'chapter' },
      ],
      activeTabId: 'tab-b',
    })
  })

  it('moves tabs to new positions while preserving activeTabId', () => {
    useEditorStore.getState().moveTab(0, 2)
    expect(useEditorStore.getState().tabs.map(t => t.id)).toEqual(['tab-b', 'tab-c', 'tab-a'])
    expect(useEditorStore.getState().activeTabId).toBe('tab-b')

    useEditorStore.getState().moveTab(2, 1)
    expect(useEditorStore.getState().tabs.map(t => t.id)).toEqual(['tab-b', 'tab-a', 'tab-c'])
  })

  it('ignores out-of-range or no-op moves safely', () => {
    useEditorStore.getState().moveTab(-1, 1)
    useEditorStore.getState().moveTab(0, 99)
    useEditorStore.getState().moveTab(1, 1)
    expect(useEditorStore.getState().tabs.map(t => t.id)).toEqual(['tab-a', 'tab-b', 'tab-c'])
  })
})

describe('Batch 2: plot outline continuation tolerance', () => {
  it('allows continuing after hand-written chapters appended to a batch outline and preserves them verbatim', () => {
    const synopsis = [
      '# 情节大纲',
      '',
      '## 第1章：雨夜',
      '收到匿名来信。',
      '',
      '## 第2章：码头',
      '发现失踪船员的日志。',
      '',
      '## 第3章：手写的新章',
      '作者自己手写的一段细节，必须原样保留。',
    ].join('\n')

    const source = { synopsis, totalChapters: 10, writingLanguage: 'zh-CN' as const }
    expect(outlineProgress(synopsis, null, 'zh-CN', 10)).toEqual({ kind: 'partial', coveredTo: 3, total: 10 })
    expect(plotOutlineNextChapter(source)).toBe(4)
    expect(plotOutlineRangeEffect(source, { from: 4, to: 5 })).toEqual({ kind: 'continue', after: 3 })

    const merged = renderPlotOutlineRange('## 第4章：灯塔\n登上灯塔。', { from: 4, to: 4 }, source)
    expect(merged).toContain('## 第3章：手写的新章\n作者自己手写的一段细节，必须原样保留。')
    expect(merged).toContain('## 第4章：灯塔\n登上灯塔。')
    expect(merged).toContain('> 本大纲已覆盖至第 4 章（全书 10 章）')
  })

  it('continues and preserves a customized, prefixed, or removed first-line title', () => {
    const customTitleSynopsis = [
      '# 雾港卷一总纲',
      '',
      '## 第1章：起雾',
      '港口封锁。',
      '',
      '## 第2章：钟响',
      '钟楼发出警报。',
      '',
      '> 本大纲已覆盖至第 2 章（全书 6 章），其余章节将在后续批次继续生成。',
    ].join('\n')

    const source = { synopsis: customTitleSynopsis, totalChapters: 6, writingLanguage: 'zh-CN' as const }
    expect(plotOutlineNextChapter(source)).toBe(3)
    const next = renderPlotOutlineRange('## 第3章：追踪\n追上嫌疑人。', { from: 3, to: 3 }, source)
    expect(next.startsWith('# 雾港卷一总纲\n\n## 第1章：起雾')).toBe(true)
    expect(next).not.toContain('# 情节大纲')

    const noTitleSynopsis = '## 第1章：起雾\n港口封锁。\n\n## 第2章：钟响\n钟楼发出警报。'
    const noTitleSource = { synopsis: noTitleSynopsis, totalChapters: 6, writingLanguage: 'zh-CN' as const }
    expect(plotOutlineNextChapter(noTitleSource)).toBe(3)
    const noTitleNext = renderPlotOutlineRange('## 第3章：追踪\n追上嫌疑人。', { from: 3, to: 3 }, noTitleSource)
    expect(noTitleNext.startsWith('## 第1章：起雾')).toBe(true)
  })

  it('marks a full contiguous outline as complete even if a stale coverage note remains', () => {
    const full = [
      '# 情节大纲',
      '',
      '## 第1章：开局',
      '拿到线索并启程前往雾港，调查旧船长留下的秘密。',
      '',
      '## 第2章：真相',
      '查明幕后真相，守塔人交出最后一把钥匙。',
      '',
      '> 本大纲已覆盖至第 1 章（全书 2 章），其余章节将在后续批次继续生成。',
    ].join('\n')
    expect(outlineProgress(full, null, 'zh-CN', 2)).toEqual({ kind: 'complete' })
  })

  it('rejects a heading-only chapter in the prefix and rejects model entries echoing the batch coverage note', () => {
    const headingOnly = '# 情节大纲\n\n## 第1章：开局\n有正文。\n\n## 第2章：只有标题'
    expect(() => plotOutlineConfirmedPrefix(
      { synopsis: headingOnly, totalChapters: 5, writingLanguage: 'zh-CN' },
      { from: 3, to: 3 },
    )).toThrow('GENERATION_PLOT_OUTLINE_PREFIX_INVALID')

    const echoedCoverage = [
      '## 第3章：追踪',
      '追上嫌疑人。',
      '> 本大纲已覆盖至第 3 章（全书 10 章），其余章节将在后续批次继续生成。',
    ].join('\n')
    expect(validPlotOutlineEntry(echoedCoverage, 3)).toBe(false)
  })
})
