import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 守「脑洞能力出现在链路起点」。
 *
 * ## 原来的次序问题
 *
 * 链路是 设定 → 架构 → 蓝图 → 正文。而脑洞类 Skill 绑在
 * `generate-core-seed`，也就是**架构页第一节「故事前提」**。
 *
 * 同时 `guardArchitectureGeneration` 要求：
 *
 *   核心大纲 / 主角人设 / 世界观 至少一项非空，否则阻断进入架构页
 *
 * 于是「我完全没想法」的作者卡在门口——脑洞能力在他最需要的时候恰好不可用。
 * 而脑洞的本质就是「我没有想法，帮我编几个」。
 *
 * ## 现在的位置
 *
 * 设定页第一格「核心大纲」旁边有一个「我还没想法」，
 * 走 `GenerateFieldCommand` 的 `brainstorm` 意图：
 * 产出 3–5 个**方向**，不直接写进字段，作者挑一个再采用。
 */

const source = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('脑洞在链路起点可用', () => {
  it('架构页核心大纲锚点有「我还没想法」入口', () => {
    const anchor = source('src/components/stage/architecture/ArchitectureSeedAnchor.tsx')
    expect(anchor).toContain('brainstorm')
    expect(anchor).toMatch(/form\.generateField\('coreOutline',\s*'brainstorm'\)/)
    expect(anchor).toContain('我还没想法')
  })

  it('入口只在核心大纲为空时出现', () => {
    /*
     * 已经有核心大纲时不需要「给几个方向」——那时作者要的是
     * 「按我写的补全其余设定」，也就是原来的「AI 生成」。
     * 两个按钮同时出现会让作者不知道该点哪个。
     */
    const lines = source('src/components/stage/architecture/ArchitectureSeedAnchor.tsx').split('\n')
    // 只找 JSX 属性那一行（单独一个 data-brainstorm），注释里也提到过这个词。
    const at = lines.findIndex(line => line.trim() === 'data-brainstorm')
    expect(at, '找不到脑洞入口的 JSX 属性').toBeGreaterThan(0)
    // 往上找到包住它的条件
    const above = lines.slice(Math.max(0, at - 30), at).join('\n')
    expect(above, '脑洞入口没有用「核心大纲为空」挡着').toContain('!outline.trim()')
  })

  it('脑洞产物是候选，不直接落进核心大纲', () => {
    /*
     * 作者此刻还没决定写什么。自动填入会让他以为「AI 已经替我定了」，
     * 而真正该发生的是「我看到几个方向，挑一个再往下走」。
     */
    const form = source('src/components/editor/use-novel-config-form.ts')
    expect(form).toContain('brainstormResult')
    expect(form).toMatch(/if \(intent === 'brainstorm'/)
    // 结果存进临时状态，而不是 updateNovelConfig
    expect(form).toMatch(/setBrainstormResult\(\{\s*field:\s*fieldKey,\s*text:/)
  })

  it('作者选定后才写进核心大纲', () => {
    const anchor = source('src/components/stage/architecture/ArchitectureSeedAnchor.tsx')
    expect(anchor).toMatch(/onUse=\{\(draft\)\s*=>\s*\{\s*form\.update\('coreOutline',\s*draft\)/)
  })

  it('brainstorm 的提示词要求多个方向、且不许写成完整大纲', () => {
    const command = source('src/services/workflows/commands/generate-field.command.ts')
    expect(command).toContain('brainstormRequirements')
    expect(command).toContain('3–5')
    expect(command).toContain('不要写成完整大纲')
  })

  it('brainstorm 与 fill 用的不是同一份字段要求', () => {
    /*
     * `fill` 要求「不少于 150 字、含开局困境与最终危机」——
     * 那是**一整段大纲**的形状。用它来生成候选方向会得到一段成稿，
     * 作者没有可挑的余地。
     */
    const command = source('src/services/workflows/commands/generate-field.command.ts')
    expect(command).toMatch(
      /field_requirements:\s*this\.intent === 'brainstorm'\s*\?\s*this\.brainstormRequirements\(writingLanguage\)\s*:\s*this\.fieldRequirements/,
    )
  })
})

describe('守卫仍要求先有起点（脑洞负责填这个起点）', () => {
  it('guardArchitectureGeneration 仍阻断没有起点的项目', () => {
    /*
     * 这条**不该**被放宽：架构生成需要至少一条作者事实作为依据，
     * 否则模型只能凭空编。
     *
     * 正确的解法是让起点更容易被填上（设定页的脑洞入口），
     * 而不是放行一个什么都没有的项目。
     */
    const guard = source('src/services/workflow-guards.ts')
    expect(guard).toContain('coreOutline?.trim()')
    expect(guard).toContain('protagonistProfile?.trim()')
    expect(guard).toContain('worldSetting?.trim()')
  })
})
