import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import {
  BINDING_UI_LIVES_ELSEWHERE,
  WRITING_SKILL_PURPOSES,
  type WritingSkillPurpose,
} from '../shared/writing-skills'

/**
 * 守「每种能力只有一个绑定入口」。
 *
 * ## 这轮的问题
 *
 * 同一件事能在两个地方绑 Skill，作者无法判断哪个算数：
 *
 *   核心大纲   设定页那格 + 设置页「重算核心大纲」
 *   情节大纲   架构页那格 + 设置页「情节大纲」+ 设置页「情节大纲续写」
 *   世界观     设定页「骨架」+ 架构页「完整版」+ 设置页「世界观」
 *
 * 前两行是**同一个键**，两边都能改，改完另一边显示的却是旧值。
 * 第三行是**真的两件事**（骨架 vs 完整版），两处都该有——这正是要区分的。
 *
 * ## 判据
 *
 * `BINDING_UI_LIVES_ELSEWHERE` 是唯一真相：
 *   在集合里   → 入口在页面内，设置页不列
 *   不在集合里 → 入口在设置页，页面内不列
 *
 * 这里检查的是「集合与界面实际渲染一致」，不是「集合里写了什么」——
 * 光把键加进集合、界面照旧渲染，这个 bug 就会原样复发。
 */

const ROOT = process.cwd()

function source(relative: string): string {
  return readFileSync(path.join(ROOT, relative), 'utf8')
}

describe('绑定入口唯一性', () => {
  it('设置页不渲染任何「入口在别处」的注入点', () => {
    const settings = source('src/components/settings/SkillSettings.tsx')
    /*
     * 设置页用 `BINDING_UI_LIVES_ELSEWHERE.has(purpose)` 过滤。
     * 若哪天有人绕过这个过滤直接 `.map` 全部 purposes，这条会红——
     * 那时设置页会把每格都渲染一遍，与「入口唯一」直接矛盾。
     */
    expect(settings).toContain('BINDING_UI_LIVES_ELSEWHERE')
    expect(settings).toMatch(/filter\(\s*purpose\s*=>\s*!BINDING_UI_LIVES_ELSEWHERE\.has\(purpose\)/)
  })

  it('核心大纲的入口在设定页，不在设置页', () => {
    // 这一格曾经漏登记：两边都能绑同一个键。
    expect(BINDING_UI_LIVES_ELSEWHERE.has('generate-field-core-outline' as WritingSkillPurpose)).toBe(true)
    const setup = source('src/components/stage/setup/setup-fields.ts')
    expect(setup).toContain("OUTLINE_FIELD_PURPOSE = 'generate-field-core-outline'")
  })

  it('设定页每个字段的注入点都登记为「入口在页面内」', () => {
    /*
     * `SHEET_FIELD_PURPOSE` 里的每一格都有 `FieldSkillPicker`。
     * 只要有一格没登记进集合，它就会同时出现在设置页和设定页。
     */
    const setup = source('src/components/stage/setup/setup-fields.ts')
    const block = setup.slice(
      setup.indexOf('SHEET_FIELD_PURPOSE'),
      setup.indexOf('OUTLINE_FIELD_PURPOSE'),
    )
    const purposes = [...block.matchAll(/:\s*'(generate-field-[\w-]+)'/g)].map(m => m[1])
    expect(purposes.length, '没解析到任何字段注入点——提取逻辑坏了').toBeGreaterThan(5)
    for (const purpose of purposes) {
      expect(
        BINDING_UI_LIVES_ELSEWHERE.has(purpose as WritingSkillPurpose),
        `${purpose} 在设定页有选择器，却没登记为「入口在页面内」——它会同时出现在设置页`,
      ).toBe(true)
    }
  })

  it('集合里不含「不该排除」的注入点', () => {
    /*
     * 反向错误同样有害：把正文、审稿、修稿这类**没有页面内入口**的步骤
     * 错登记进集合，它们会在设置页消失，作者再也绑不上。
     */
    for (const purpose of [
      'chapter-draft', 'review-chapter', 'refine-draft', 'refine-from-review',
      'chapter-blueprint-directory', 'generate-core-seed',
    ] as const) {
      expect(
        BINDING_UI_LIVES_ELSEWHERE.has(purpose),
        `${purpose} 没有页面内入口，不该被排除出设置页`,
      ).toBe(false)
    }
  })

  it('集合里的每个键都是合法注入点', () => {
    // 打错字会让过滤静默失效：has() 对不存在的键永远返回 false，
    // 那一格就同时出现在两处，而没有任何报错。
    for (const purpose of BINDING_UI_LIVES_ELSEWHERE) {
      expect(
        WRITING_SKILL_PURPOSES as readonly string[],
        `${purpose} 不是合法注入点——拼错了会让排除静默失效`,
      ).toContain(purpose)
    }
  })
})

describe('页面内选择器与设置页用同一套候选判据', () => {
  it('页面内也认「未声明 applies_to = 每一步都注入」', () => {
    /*
     * 注入侧（`base-command.ts:appliesToPurpose`）对「没声明 applies_to」
     * 的处理是**每一步都注入**。设置页据此把它们列进「其他 Skill（每一步都注入）」。
     *
     * 页面内曾经说「库里已有的都没有声明适用这一格，绑上去会被跳过」——
     * 那句是**假的**：它们绑上真的会注入。而且两处判据不同，
     * 同一件事一处说能绑、一处说会被跳过。
     */
    const picker = source('src/components/stage/setup/FieldSkillPicker.tsx')
    expect(picker).toContain('universalCandidates')
    // 不能只靠「声明了才要」的过滤，否则未声明的会被当成不可用
    expect(picker).toMatch(/!skill\.writingSkill\.metadata\.appliesTo\?\.length/)
    // 文案不能再声称「绑上去会被跳过」适用于所有已装 Skill
    expect(picker).not.toMatch(/库里已有的都没有声明适用这一格，绑上去会被跳过/)
  })

  it('「正在读取」与「读完了但没有」是两种状态', () => {
    /*
     * 四个选择器同时挂载时各自 `loadAll()`，串行扫 121 份文件。
     * 截图里「情节大纲」那格整块消失，其实是它还没轮到——
     * 作者看到的是「这一节没有 Skill 入口」，另外三节有，像是坏了一半。
     */
    const picker = source('src/components/stage/setup/FieldSkillPicker.tsx')
    expect(picker).toContain('data-skill-loading')
    expect(picker).toMatch(/if \(!loaded\)/)
  })
})
