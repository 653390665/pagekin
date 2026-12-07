import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { selectAuthoredConfigFacts } from '../services/workflows/authored-config-facts'
import { collectMustShowSources, mustShowForChapter } from '../shared/chapter-goal-review'

/**
 * 守两组「看起来重复、实际分工不同」的字段。
 *
 * 作者反复问过同一类问题：
 *
 *   世界观为什么有「骨架」和「完整版」两栏？
 *   核心大纲和情节大纲有什么区别？
 *
 * 答案不在文档里，在代码里。这两组关系一旦被改动，作者看到的界面就会
 * 重新变成「两处写同一件事」，所以把它们固定下来。
 */

const source = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('世界观：底稿是输入，完整版是产物', () => {
  it('完整版有内容时，底稿让位、不进正文', () => {
    /*
     * 这是两组字段**不会冲突**的唯一依据。
     *
     * 没有这条仲裁，两份同类但措辞不同的设定会同时进 prompt，
     * 模型只能自己挑一个，结果不可复现。
     */
    const result = selectAuthoredConfigFacts(
      { premise: '', worldbuilding: '完整版：漕运衰败后的旧港，盐引由三家把持。', rosterNames: [] },
      { worldSetting: '底稿：旧港', coreOutline: '', goldenFinger: '', protagonistProfile: '', supportingCharacters: '' },
    )
    expect(result.facts.join('\n')).not.toContain('底稿：旧港')
    expect(result.yielded.map(y => y.field)).toContain('worldSetting')
  })

  it('还没生成完整版时，底稿顶上、当正文用', () => {
    // 少这一条，作者在生成架构之前写的一切都会被静默丢掉。
    const result = selectAuthoredConfigFacts(
      { premise: '', worldbuilding: '', rosterNames: [] },
      { worldSetting: '底稿：旧港', coreOutline: '', goldenFinger: '', protagonistProfile: '', supportingCharacters: '' },
    )
    expect(result.facts.join('\n')).toContain('底稿：旧港')
    expect(result.yielded).toHaveLength(0)
  })

  it('底稿和完整版同时有内容时，底稿不进入作者事实', () => {
    /*
     * `selectAuthoredConfigFacts` 只负责**作者配置那几列**要不要让位；
     * 架构正文由 `readArchitecture` 单独读取，不经过这里。
     *
     * 所以这条只断言一件事：底稿让位了，不会重复进 prompt。
     * 「完整版进正文」由 `draft-architecture-precedence.test.ts` 守。
     */
    const result = selectAuthoredConfigFacts(
      { premise: '', worldbuilding: '完整版内容', rosterNames: [] },
      { worldSetting: '底稿内容', coreOutline: '', goldenFinger: '', protagonistProfile: '', supportingCharacters: '' },
    )
    expect(result.facts.join('\n')).not.toContain('底稿内容')
    expect(result.yielded.map(y => y.field)).toContain('worldSetting')
  })
})

describe('【第N章必现】写在哪都生效', () => {
  it('六个来源一视同仁', () => {
    /*
     * 这条曾经不成立：只有「世界观 · 骨架」和「角色卡备注」被扫描，
     * 写进完整版 / 故事前提 / 主角人设的必现标记**写稿看不到**，
     * 而作者按界面提示写下去，得到的是「写稿没收到、审稿判没写」。
     *
     * 现在收集与写稿都走同一个函数，来源不同不该影响生效。
     */
    const marker = '【第5章必现】林舟必须认出父亲'
    for (const field of ['worldbuilding', 'worldSetting', 'premise', 'protagonistProfile', 'supportingCharacters']) {
      const sources = collectMustShowSources({ [field]: marker })
      expect(mustShowForChapter(5, sources), `${field} 里的必现标记没被收集`).toContain('林舟必须认出父亲')
    }
    const fromNotes = collectMustShowSources({ characterNotes: [marker] })
    expect(mustShowForChapter(5, fromNotes)).toContain('林舟必须认出父亲')
  })

  it('写稿读取底稿时不受「架构赢」仲裁影响', () => {
    /*
     * 这是底稿真正的价值：即使完整版已经生成、底稿不再进正文主体，
     * 底稿里的必现标记仍然生效。
     *
     * 修这条时容易顺手把 `worldSetting` 从收集来源里删掉（因为它「让位了」），
     * 那会让作者写在底稿里的必现要求静默失效。
     */
    const draft = source('src/services/workflows/commands/generate-draft.command.ts')
    expect(draft).toMatch(/worldSetting:\s*mustShowSources\.worldSetting/)
  })

  it('只匹配指定章号', () => {
    const sources = collectMustShowSources({ worldbuilding: '【第5章必现】第五章的事\n【第6章必现】第六章的事' })
    expect(mustShowForChapter(5, sources)).toEqual(['第五章的事'])
    expect(mustShowForChapter(6, sources)).toEqual(['第六章的事'])
    expect(mustShowForChapter(7, sources)).toEqual([])
  })
})

describe('核心大纲与情节大纲是不同的东西', () => {
  it('核心大纲让位于故事前提', () => {
    // 核心大纲是「谁、在哪、要什么、被什么挡住」，故事前提是它的提炼。
    const result = selectAuthoredConfigFacts(
      { premise: '故事前提：账房之子追查父仇。', worldbuilding: '', rosterNames: [] },
      { worldSetting: '', coreOutline: '核心大纲：秦昭野，二十一岁，追查养父死因。', goldenFinger: '', protagonistProfile: '', supportingCharacters: '' },
    )
    expect(result.facts.join('\n')).not.toContain('核心大纲：')
    expect(result.yielded.map(y => y.field)).toContain('coreOutline')
  })

  it('情节大纲按章切段进正文，不整篇塞进去', () => {
    // 全书 100 章的大纲整篇进 prompt 会挤掉真正的写作空间。
    const draft = source('src/services/workflows/commands/generate-draft.command.ts')
    expect(draft).toContain('synopsisForDraftChapter')
    expect(draft).toMatch(/synopsisForDraftChapter\(core\.synopsis,\s*chapterNumber\)/)
  })

  it('蓝图比大纲更细：本章执行合同要求 keyEvents 与 suspenseHook', () => {
    /*
     * 「蓝图是不是重复了大纲」的答案是字段层面的：
     * 大纲每章只有「标题 + 一段话」，蓝图要 7 个字段，
     * 其中 keyEvents / suspenseHook 会作为**硬目标**进写稿合同。
     */
    const blueprint = source('src/shared/blueprint-semantic-contract.ts')
    for (const field of ['chapterNumber', 'title', 'role', 'purpose', 'keyEvents', 'suspenseHook']) {
      expect(blueprint, `蓝图合同缺字段 ${field}`).toContain(`'${field}'`)
    }
    const draft = source('src/services/workflows/commands/generate-draft.command.ts')
    expect(draft).toContain("zhCN: '必需事件'")
    expect(draft).toContain("zhCN: '章节钩子'")
  })
})

describe('界面不再把底稿叫成「骨架」', () => {
  it('设定页字段名是「世界观 · 底稿」', () => {
    const fields = source('src/components/stage/setup/setup-fields.ts')
    // 只检查字段定义那一行：注释里提到旧名字是在解释改名原因，不算。
    const definition = fields.split('\n').find(line => line.includes('worldSetting: {'))
    expect(definition).toBeDefined()
    expect(definition).toContain('世界观 · 底稿')
    expect(definition).not.toContain('世界观 · 骨架')
  })

  it('架构页说明不再暗示两栏是同一件事', () => {
    const section = source('src/components/stage/architecture/ArchitectureSection.tsx')
    expect(section).toContain('世界观 · 底稿')
    // 用户可见文案里不该再出现旧名字（注释里的说明除外）。
    const visible = section.split('\n').filter(line =>
      line.includes("'") && !line.trim().startsWith('*') && !line.trim().startsWith('//'))
    expect(visible.join('\n')).not.toContain('世界观 · 骨架')
  })
})
