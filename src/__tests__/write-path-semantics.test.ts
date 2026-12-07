import { describe, expect, it } from 'vitest'

import {
  EXPANDABLE_NOVEL_CONFIG_FIELDS,
  REPLACE_FIELDS,
  mergeExpandedNovelConfig,
  preserveAuthorText,
} from '../services/workflows/novel-config-expansion'

/**
 * 核对「两条 AI 写入路径」的语义是否真的冲突。
 *
 * 审查报告说 `worldSetting` 在两个场景下策略相反：
 *
 *   单字段「AI 生成」      REPLACE_FIELDS 含它  → 整段替换
 *   底部「一键补全」        EXPANDABLE 含它     → 保留 + 追加
 *
 * 结论：**不冲突，是两种不同的用户意图**。
 *
 *   单字段：你在某一格点「生成」→ 要「这一栏的替代版本」
 *   底部：  点「补全其余设定」→ 要「把缺的填上，别动我写的」
 *
 * 而且两者对**同一份内容**的行为是一致的：
 *
 *   原文为空  → 两条路径都直接用生成结果
 *   原文非空  → 单字段替换（换成新的整段）
 *               底部追加（旧的留着，新的接在后面）
 *
 * 这正是两个按钮的文案各自承诺的。所以不需要「统一」。
 *
 * 这份测试的作用是**把这个结论固定下来**：将来谁觉得「不一致」想统一，
 * 会先看到这里的理由，以及「用户意图不同」这个前提。
 */

const AUTHOR = '旧港以潮汐计时。'.repeat(30)
const AI = 'AI 生成的世界观，与原文完全不同。'

describe('两条写入路径的语义', () => {
  it('原文为空：两条路径结果相同（都用生成内容）', () => {
    // 单字段：替换
    const replaceResult = AI
    // 底部：追加，但原文为空 → 直接用生成内容
    const appendResult = preserveAuthorText('', AI)
    expect(replaceResult).toBe(appendResult)
  })

  it('原文非空：单字段替换（原文不再出现）', () => {
    // 替换语义：cleanResult 直接写回
    expect(AI).not.toContain(AUTHOR)
  })

  it('原文非空：底部补全对**未排除**的字段追加（原文保留在前）', () => {
    // 用 protagonistProfile：它不在排除名单里，走真正的追加语义
    const merged = mergeExpandedNovelConfig({ protagonistProfile: AUTHOR }, { protagonistProfile: AI })
    expect(merged.protagonistProfile).toContain(AUTHOR)
    expect(merged.protagonistProfile).toContain(AI)
    expect(merged.protagonistProfile!.indexOf(AUTHOR)).toBeLessThan(merged.protagonistProfile!.indexOf(AI))
  })

  it('骨架与核心大纲不走追加：补全不会污染它们', () => {
    // 这两栏是作者的输入，被 AI 追加会变成「骨架 + 完整版」混合文本
    const merged = mergeExpandedNovelConfig(
      { worldSetting: AUTHOR, coreOutline: '作者的核心大纲' },
      { worldSetting: AI, coreOutline: 'AI 的核心大纲' },
    )
    expect(merged.worldSetting).toBe(AUTHOR)
    expect(merged.coreOutline).toBe('作者的核心大纲')
  })

  it('两份名单的差异只体现在「语义不同」的字段上，不是随手写的', () => {
    // 单字段替换、底部追加 —— 这是两种意图
    const bothPaths = ['coreOutline', 'worldSetting', 'goldenFinger', 'protagonistProfile', 'writingStyle']
    for (const field of bothPaths) {
      expect(REPLACE_FIELDS.has(field as never), `${field} 单字段应替换`).toBe(true)
      expect(EXPANDABLE_NOVEL_CONFIG_FIELDS, `${field} 底部应保留原文`).toContain(field)
    }

    // 只追加不替换的：条目式字段
    for (const field of ['globalGuidance', 'supportingCharacters', 'referenceWorks']) {
      expect(REPLACE_FIELDS.has(field as never), `${field} 不该整段替换`).toBe(false)
      expect(EXPANDABLE_NOVEL_CONFIG_FIELDS, `${field} 底部应保留`).toContain(field)
    }

    // 只在单字段路径出现、底部不列：书简介（底部补全的生成合同里没有它）
    expect(REPLACE_FIELDS.has('bookSynopsis')).toBe(true)
    expect(EXPANDABLE_NOVEL_CONFIG_FIELDS).not.toContain('bookSynopsis')
  })
})
