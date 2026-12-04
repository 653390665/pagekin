import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { WRITING_SKILL_PURPOSES, inspectWritingSkillMarkdown, writingSkillPurposeMatches } from '../shared/writing-skills'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 端到端：装进去的 `applies_to`，读回来以后真的只在那几个注入点生效。
 *
 * 这不是单元测试的重复——前两组分别测「frontmatter 能解析」和「注入函数按 purpose 过滤」，
 * 但真正会出错的是这两段接不上：生成脚本写的是 `applies_to: [a, b]`，解析器认的键是
 * `applies_to`，注入函数读的是 metadata.appliesTo。任一环名字/形状对不上，Skill 就静默失效。
 *
 * 绑定是**一注入点一格**：一份 Skill 放在哪一格，只影响那一格（及其后缀）。
 */
const ROOT = path.resolve(__dirname, '../../data/prompt-skills/individual')
const INDEX = JSON.parse(readFileSync(path.resolve(__dirname, '../../data/prompt-skills/index.json'), 'utf8')) as {
  injectionPoints: Record<string, string>
  appliesTo: Record<string, { skillIds: string[]; points: string[] }>
}

function loadGeneratedSkill(dir: string) {
  const raw = readFileSync(path.join(ROOT, dir, 'SKILL.md'), 'utf8')
  return inspectWritingSkillMarkdown(raw)
}

const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '原任务正文' },
  ],
})

/** 把 Skill 绑在 `purpose` 这一格上（模拟作者在设置页里选的那一格）。 */
const contextAt = (skill: ReturnType<typeof loadGeneratedSkill>, purpose: string): WorkflowContext => ({
  writingSkills: {
    [purpose]: {
      guidance: {
        skillId: `user:${skill.metadata.name}`,
        name: skill.metadata.displayName ?? skill.metadata.name,
        stage: skill.metadata.stage ?? 'planning',
        kind: 'guidance',
        source: 'user',
        writingLanguage: 'zh-CN',
        content: skill.content,
        utf8Bytes: skill.utf8Bytes,
        ...(skill.metadata.appliesTo ? { appliesTo: skill.metadata.appliesTo } : {}),
      },
    },
  },
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN',
  interfaceLocale: 'zh-CN',
} as unknown as WorkflowContext)

const userContent = (injected: ReturnType<typeof injectWritingSkillIntoTask>) =>
  injected.task.messages.find(message => message.role === 'user')?.content ?? ''

describe('真实产物：applies_to 从文件到注入全程有效', () => {
  it('长篇通用大纲-万字版：同时声明情节大纲与续写两个注入点', () => {
    const skill = loadGeneratedSkill('asset-xfj-outline-arch-9bb4e5')
    expect(skill.metadata.appliesTo).toEqual(['generate-plot-architecture', 'plot-outline:chapter'])
    expect(skill.metadata.stage).toBe('planning')
  })

  it('绑在情节大纲格上：generate-plot-architecture 及其后缀注入', () => {
    const skill = loadGeneratedSkill('asset-xfj-outline-arch-9bb4e5')
    const ctx = contextAt(skill, 'generate-plot-architecture')
    for (const purpose of [
      'generate-plot-architecture',
      'generate-plot-architecture-batch',
      'generate-plot-architecture-resume',
    ]) {
      const injected = injectWritingSkillIntoTask(task(purpose), ctx)
      expect(injected.skillName, `${purpose} 应注入`).toBeTruthy()
      expect(userContent(injected)).toContain(skill.content.slice(0, 40))
      expect(injected.skipped).toBeUndefined()
    }
  })

  it('一注入点一格：绑在情节大纲格不会串到续写格', () => {
    // 这是新语义与旧语义最大的不同：以前 planning 只有一格，绑一次整段流程都能用；
    // 现在续写是独立一格，必须单独绑（见下面那条）。
    const ctx = contextAt(loadGeneratedSkill('asset-xfj-outline-arch-9bb4e5'), 'generate-plot-architecture')
    const continuation = injectWritingSkillIntoTask(task('plot-outline:chapter:1:normal'), ctx)
    expect(continuation.skillName).toBeUndefined()
    // 续写格根本没绑，所以不是「按声明跳过」，而是没绑。
    expect(continuation.skipped).toBeUndefined()
    expect(userContent(continuation)).toBe('原任务正文')
  })

  it('续写路径必须命中大纲 Skill：绑在 plot-outline:chapter 后，plot-outline:chapter:<n>:<mode> 全部生效', () => {
    // 真实续写 request 的 purpose 由 plotOutlinePurpose(章号, 尝试) 生成：
    //   plot-outline:chapter:3:normal / plot-outline:chapter:3:compact
    // `applies_to` 与绑定键里写的都是 `plot-outline:chapter`，必须按 `:` 前缀认出来，
    // 否则整条续写路径一份 Skill 都带不上——界面显示已绑，生成时静默跳过。
    const skill = loadGeneratedSkill('asset-xfj-outline-arch-9bb4e5')
    const ctx = contextAt(skill, 'plot-outline:chapter')

    for (const purpose of [
      'plot-outline:chapter:1:normal',
      'plot-outline:chapter:1:compact',
      'plot-outline:chapter:12:normal',
      'plot-outline:chapter:997:compact',
    ]) {
      const injected = injectWritingSkillIntoTask(task(purpose), ctx)
      expect(injected.skillName, `${purpose} 必须命中大纲 Skill`).toBeTruthy()
      expect(userContent(injected)).toContain(skill.content.slice(0, 40))
      expect(injected.skipped).toBeUndefined()
    }

    // 反过来：它不该流到情节大纲之外的地方（同一份 Skill 的 applies_to 也守住了）。
    const outside = injectWritingSkillIntoTask(task('chapter-draft'), ctx)
    expect(outside.skillName).toBeUndefined()
  })

  it('全部 18 份大纲类资产都声明了续写注入点与情节大纲主注入点', () => {
    const outlines = Object.entries(INDEX.appliesTo).filter(([, value]) => value.points.includes('plot-outline:chapter'))
    expect(outlines.length, '大纲类资产应该都带上续写注入点').toBe(18)
    for (const [name, value] of outlines) {
      expect(value.points, `${name} 少了情节大纲主注入点`).toContain('generate-plot-architecture')
    }
  })

  it('五步各用各的：同一条产品线的 5 份规划 Skill 可以同时绑上，互不干扰', () => {
    // 这是整个 v3 改造要解决的原始问题。
    // v2 时代五个规划步骤全挤在 planning 一格，「同时只能绑一条」。
    // 现在按注入点绑，五份一起绑上，每一步只看到自己那份。
    const bindings: [string, string][] = [
      ['asset-xfj-premise-premise-d412b7', 'generate-core-seed'],
      ['asset-xfj-setting-world', 'generate-world-building'],
      // 角色卡产出的十几栏档案只能整份放进「配角与人设补充」这个自由文本字段，
      // 主角卡分支改绑「主角人设」——它产的是主角档案，不是配角。
      // 配角批量那条分支才留在 supporting-characters。
      ['asset-xfj-setting-cast-mode-main', 'generate-field-protagonist-profile'],
      ['asset-xfj-outline-arch-9bb4e5', 'generate-plot-architecture'],
      ['asset-xfj-beats-beats-b72693-mode-main', 'chapter-blueprint-directory'],
    ]

    // 五格同时存在——v2 里这不可能，因为只有一个键。
    const writingSkills: Record<string, unknown> = {}
    const names = new Map<string, string>()
    for (const [dir, purpose] of bindings) {
      const skill = loadGeneratedSkill(dir)
      const name = skill.metadata.displayName ?? skill.metadata.name
      names.set(purpose, name)
      writingSkills[purpose] = {
        guidance: {
          skillId: `user:${skill.metadata.name}`,
          name,
          stage: skill.metadata.stage ?? 'planning',
          kind: 'guidance',
          source: 'user',
          writingLanguage: 'zh-CN',
          content: skill.content,
          utf8Bytes: skill.utf8Bytes,
          ...(skill.metadata.appliesTo ? { appliesTo: skill.metadata.appliesTo } : {}),
        },
      }
    }
    const ctx = {
      writingSkills,
      writingLanguage: 'zh-CN',
      uiLocale: 'zh-CN',
      interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext

    // 每一步只注入自己那一份，且注入的确实是那一份的内容。
    for (const [dir, purpose] of bindings) {
      const skill = loadGeneratedSkill(dir)
      const injected = injectWritingSkillIntoTask(task(purpose), ctx)
      expect(injected.skillName, `${purpose} 必须注入自己的 Skill`).toBe(names.get(purpose))
      expect(userContent(injected)).toContain(skill.content.slice(0, 40))
    }

    // 关键：绑了 5 份，但每一步只带 1 份——不是 5 份全塞进每一个请求。
    // 换成 v2 就是「planning 一格只能留一条」，另外四条根本没地方存。
    //
    // 判据不能用「内容前 40 字」：所有 Skill 都带同一段标准开头（来源与优先级），
    // 前 40 字本来就应该一样。改用「补充写作 Skill」这个注入块的标题——它每注入一份出现一次。
    for (const [, purpose] of bindings) {
      const content = userContent(injectWritingSkillIntoTask(task(purpose), ctx))
      const injectedBlocks = content.split('【补充写作 Skill：').length - 1
      expect(injectedBlocks, `${purpose} 这一格只该注入 1 份，实际 ${injectedBlocks} 份`).toBe(1)
    }
  })

  it('index.json 的注入点清单与 WRITING_SKILL_PURPOSES 必须逐项一致', () => {
    // 两份清单各管一头：
    //   index.json        → 构建时哪些 applies_to 声明算合法
    //   WRITING_SKILL_PURPOSES → 运行时哪些键能写进绑定文件、设置页显示哪几格
    // 只改一边是静默的：注入函数认得新键，但没有任何合法路径能绑上它。
    // `plot-outline:chapter` 就白改过一轮——index.json 加了、运行时清单没加，
    // 表面上「修好了续写」，实际 `resolveWritingSkillSlot` 永远返回 undefined。
    const indexPoints = Object.keys(INDEX.injectionPoints)
    expect(new Set(indexPoints)).toEqual(new Set(WRITING_SKILL_PURPOSES))
    expect(indexPoints).toHaveLength(WRITING_SKILL_PURPOSES.length)
    // 18 = 16 个流程注入点 + plot-outline:chapter + generate-field（8 个单字段重算合成一格）。
    expect(indexPoints).toContain('plot-outline:chapter')
    expect(indexPoints).toContain('generate-field')
  })

  it('每个注入点都能被某个真实 purpose 命中，且不误伤', () => {
    // 反向检查：清单里的键必须真的存在于某条调用链上，否则设置页会多出一格永远没有候选的绑定。
    const realPurposes = [
      'generate-global-config', 'generate-global-config-replacement', 'generate-global-guidance-replacement',
      'generate-core-seed', 'character-architecture-manifest', 'character-architecture-details',
      'generate-world-building', 'generate-plot-architecture', 'generate-plot-architecture-batch',
      'plot-outline:chapter:1:normal', 'plot-outline:chapter:12:compact',
      'chapter-blueprint-directory', 'chapter-blueprint-directory:compact-single:chapter-3',
      'chapter-draft', 'chapter-draft-continuation', 'chapter-draft-short-outline',
      'generate-field:world-setting', 'generate-field:book-title',
      'review-chapter', 'review-chapter-rebuild', 'refine-draft', 'refine-from-review',
      'import-inference', 'import-chapter-blueprints', 'planning-material-character-extraction',
    ]
    for (const purpose of realPurposes) {
      const hit = WRITING_SKILL_PURPOSES.some(key => writingSkillPurposeMatches(key, purpose))
      expect(hit, `${purpose} 匹配不上任何注入点`).toBe(true)
    }
  })

  it('声明了 applies_to 的产物：绑在哪一格，只注入那一格及其后缀', () => {
    // 番茄长篇正文通用 —— drafting/guidance。以前没有 applies_to（靠 stage 兜底全注入），
    // 现在补上了 `['chapter-draft']`：它只在这条流水线上生效，不再污染别的注入点。
    const skill = loadGeneratedSkill('asset-xfj-prose-prose-d96dfd')
    expect(skill.metadata.appliesTo).toEqual(['chapter-draft'])

    const ctx = contextAt(skill, 'chapter-draft')
    for (const purpose of ['chapter-draft', 'chapter-draft-continuation', 'chapter-draft-condense', 'chapter-draft-short-outline']) {
      expect(injectWritingSkillIntoTask(task(purpose), ctx).skillName, purpose).toBeTruthy()
    }
    // 也不会越界到别的绑定格。
    expect(injectWritingSkillIntoTask(task('review-chapter'), ctx).skillName).toBeUndefined()
  })

  it('applies_to 的前缀规则与绑定查表用的是同一个函数', () => {
    // 两处各写一份前缀规则时，会出现「界面能绑、生成时静默跳过」。这里锁住只有一个来源。
    expect(writingSkillPurposeMatches('plot-outline:chapter', 'plot-outline:chapter:3:normal')).toBe(true)
    expect(writingSkillPurposeMatches('chapter-blueprint-directory', 'chapter-blueprint-directory:compact-single:chapter-2')).toBe(true)
    expect(writingSkillPurposeMatches('generate-plot-architecture', 'generate-plot-architecture-batch')).toBe(true)
    expect(writingSkillPurposeMatches('generate-plot-architecture-batch', 'generate-plot-architecture')).toBe(false)
  })
})
