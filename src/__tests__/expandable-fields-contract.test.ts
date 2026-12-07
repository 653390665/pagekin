import { describe, expect, it } from 'vitest'

import { mergeExpandedNovelConfig, EXPANDABLE_NOVEL_CONFIG_FIELDS } from '../services/workflows/novel-config-expansion'
import { recordAiSources } from '../shared/novel-config-ai-sources'

/**
 * 守「底部一键补全」的承诺：AI 会保留原文，只在后面补充。
 *
 * ## 这是真实事故的复发路径
 *
 * 界面底部「AI 补全其余设定」弹出的确认框写着：
 *   「下面这些已经有你写的内容。AI 会保留原文，只在后面补充」
 * 名单里明确列出「世界观 · 骨架」。
 *
 * 而 `mergeExpandedNovelConfig` 的实现是：
 *   1. `merged = { ...generated }`   —— 先**全取** AI 结果
 *   2. 再只对 `EXPANDABLE_NOVEL_CONFIG_FIELDS` 里的字段做 preserveAuthorText
 *
 * 所以：字段一旦从那份名单里漏掉，就会**直接取 AI 那一份**——
 * 作者 1400 字的世界观被整段替换，而弹窗还在说「保留原文」。
 *
 * 它确实漏掉过一次（变体测试的备份覆盖失误）。这个测试就是那道防线。
 */

const AUTHOR_TEXT = '旧港以潮汐计时。'.repeat(50)
const AI_TEXT = 'AI 新写的世界观，与原文完全不同。'

describe('底部一键补全：名单必须覆盖弹窗承诺的每一个字段', () => {
  it('骨架与核心大纲**不进补全**（它们是作者的输入，不是待补的内容）', () => {
    // 这两栏的字段说明写着「只写骨架，不用写全」，架构页拿它们当展开起点。
    // 被追加会变成「骨架 + 完整版」混合文本，下一次架构又拿混合文本来展开。
    expect(EXPANDABLE_NOVEL_CONFIG_FIELDS).toContain('worldSetting')   // 仍在保留名单里（不覆盖原文）
    expect(EXPANDABLE_NOVEL_CONFIG_FIELDS).toContain('coreOutline')
    // 但合并时 AI 结果不写入它们
    const merged = mergeExpandedNovelConfig(
      { worldSetting: AUTHOR_TEXT, coreOutline: '作者的核心大纲' },
      { worldSetting: AI_TEXT, coreOutline: 'AI 的核心大纲' },
    )
    expect(merged.worldSetting, '骨架被 AI 结果覆盖/追加了').toBe(AUTHOR_TEXT)
    expect(merged.coreOutline, '核心大纲被 AI 结果覆盖了').toBe('作者的核心大纲')
  })

  it('弹窗列出的字段都在保留名单里', () => {
    // 对照 configFieldsToExpand 里给作者看的那份清单（已排除骨架和核心大纲）
    const listedInDialog = [
      'goldenFinger',
      'protagonistProfile',
      'supportingCharacters',
      'globalGuidance',
      'writingStyle',
      'referenceWorks',
    ] as const
    for (const field of listedInDialog) {
      expect(EXPANDABLE_NOVEL_CONFIG_FIELDS, `${field} 弹窗说要保留，名单里却没有`).toContain(field)
    }
    // 弹窗不再列这两栏
    expect(listedInDialog).not.toContain('worldSetting' as never)
    expect(listedInDialog).not.toContain('coreOutline' as never)
  })

  it('真实合并：作者原文 + AI 结果 → 原文仍在前面（非排除字段）', () => {
    const merged = mergeExpandedNovelConfig(
      { protagonistProfile: AUTHOR_TEXT },
      { protagonistProfile: AI_TEXT },
    )
    expect(merged.protagonistProfile).toContain(AUTHOR_TEXT)
    expect(merged.protagonistProfile).toContain(AI_TEXT)
  })

  it('AI 结果包含原文时不重复（避免两遍）', () => {
    const merged = mergeExpandedNovelConfig(
      { protagonistProfile: AUTHOR_TEXT },
      { protagonistProfile: `${AUTHOR_TEXT}\n\n${AI_TEXT}` },
    )
    expect(merged.protagonistProfile).toBe(`${AUTHOR_TEXT}\n\n${AI_TEXT}`)
  })

  it('原文为空时直接用 AI 结果', () => {
    const merged = mergeExpandedNovelConfig({ protagonistProfile: '' }, { protagonistProfile: AI_TEXT })
    expect(merged.protagonistProfile).toBe(AI_TEXT)
  })

  it('标记不能说谎：原文还在时才算「扩写」', () => {
    const before = { protagonistProfile: AUTHOR_TEXT }
    const merged = mergeExpandedNovelConfig(before, { protagonistProfile: AI_TEXT })
    const sources = recordAiSources(before, undefined, merged)
    expect(merged.protagonistProfile).toContain(AUTHOR_TEXT)
    expect(sources.protagonistProfile?.kind).toBe('expanded')
  })

  it('原文被替换时不能记成「扩写」', () => {
    const before = { protagonistProfile: AUTHOR_TEXT }
    const replaced = { protagonistProfile: AI_TEXT }
    const sources = recordAiSources(before, undefined, replaced)
    expect(sources.protagonistProfile?.kind, '原文没了却记成 expanded 会误导作者').not.toBe('expanded')
  })
})
