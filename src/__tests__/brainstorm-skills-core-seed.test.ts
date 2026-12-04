import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { inspectWritingSkillMarkdown, writingSkillPurposeMatches } from '../shared/writing-skills'
import { injectWritingSkillIntoTask } from '../services/workflows/commands/base-command'
import type { WorkflowContext } from '../stores/workflow-store'
import type { GenerationTask } from '../services/generation/generation-harness'

/**
 * 「故事前提」那一步，脑洞类 Skill 现在真的能被选中、也真的会注入。
 *
 * ## 为什么这条要有
 *
 * 以前这批脑洞 Skill 全标了 `retired: true`，理由是「一次产多个候选，
 * 和单份故事前提的合同冲突」。但 `premise` 模板本来就是**两步式**：
 * 先给 5 个机制不同的方向，再挑一个展开成四小节
 * （见 `builtin-prompt-templates.ts`）。既然系统自己就要多候选，
 * 「一次产多个」不再是退役理由——所以其中形状能落进两步式的 5 份解除退役。
 *
 * 这条测试把「解除退役」拆成三层分别守住，因为任何一层断了都只会表现为
 * 「界面里选不到」，不报错：
 *   1. 文件层：frontmatter 是 `applies_to: [generate-core-seed]`，且**没有** `retired`
 *   2. 账本层：`index.json` 的 appliesTo 收得到它们（check 脚本据此判断漂移）
 *   3. 注入层：绑在这一格时确实注入，且只在 `generate-core-seed` 生效
 */

const IND = path.resolve(__dirname, '../../data/prompt-skills/individual')
const INDEX = JSON.parse(readFileSync(path.resolve(__dirname, '../../data/prompt-skills/index.json'), 'utf8')) as {
  appliesTo: Record<string, { skillIds: string[]; points: string[] }>
}

/** 解除退役的 5 份脑洞 Skill（资产名）。改这份名单时，`build-skills.mjs` 的
 *  `BRAINSTORM_CORE_SEED` 要一起改——那条名单是生成侧的唯一来源。 */
const BRAINSTORM_ASSETS = [
  '【小飞鸡】五个长篇脑洞任你挑~开书没灵感？用我！',
  '【小飞鸡】爆款短篇第一步，词条+详细脑洞生成',
  '天马-脑洞生成-番茄爆款',
  'fire定制脑洞',
  '【风华出品】短篇专属一键破解爆款小说并生成脑洞(第一步）',
]

/** 仍在退役名单里的脑洞类：形状确实对不上，不能顺手放开。 */
const STILL_RETIRED = [
  '【风华出品】老福特脑洞生成器(第一步）',
  '爆款-番茄风【金手指】',
  '猫头鹰-短篇故事脑洞生成（需人机互动,小白勿用）',
  '【风华出品】私有化流程2',
  '【风华出品】一键融梗换心',
]

function frontmatterOf(asset: string): Record<string, string | undefined> {
  const dir = readdirSync(IND, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(IND, entry.name, 'SKILL.md'))
    .find(file => existsSync(file) && readFileSync(file, 'utf8').includes(`source_asset: ${JSON.stringify(asset)}`))
  if (!dir) throw new Error(`找不到 ${asset} 的 SKILL.md`)
  const fm = readFileSync(dir, 'utf8').split(/^---$/m)[1] ?? ''
  const get = (key: string) => (fm.match(new RegExp(`^${key}:\\s*(.*)$`, 'm')) ?? [])[1]?.trim()
  return { file: dir, appliesTo: get('applies_to'), retired: get('retired'), reason: get('retired_reason'), name: get('display_name') }
}

const task = (purpose: string): GenerationTask => ({
  purpose,
  output: 'visible-text',
  messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '原任务正文' },
  ],
})

describe('脑洞 Skill 可以在「故事前提」这一步被选中', () => {
  it('5 份解除退役的文件层：声明了 generate-core-seed，且不再 retired', () => {
    for (const asset of BRAINSTORM_ASSETS) {
      const fm = frontmatterOf(asset)
      expect(fm.retired, `${asset} 仍在退役`).toBeUndefined()
      expect(fm.appliesTo, `${asset} 没声明注入点`).toContain('generate-core-seed')
    }
  })

  it('5 份解除退役的账本层：index.json 的 appliesTo 收得到，界面据此显示', () => {
    const declared = Object.entries(INDEX.appliesTo)
      .filter(([, value]) => value.points.includes('generate-core-seed'))
      .map(([asset]) => asset)
    for (const asset of BRAINSTORM_ASSETS) {
      expect(declared, `${asset} 没进账本，check 会报漂移且界面看不到`).toContain(asset)
    }
  })

  it('文件里带一句「先发散、再收口」，作者绑上时就知道它产多个不会带偏', () => {
    // 这句是给作者看的：模板本身已是两步式，此句只把要求提前到 Skill 跟前。
    for (const asset of BRAINSTORM_ASSETS) {
      const { file } = frontmatterOf(asset)
      const text = readFileSync(file!, 'utf8')
      expect(text, `${asset} 缺两步式说明`).toContain('先发散，再收口')
      expect(text).toContain('最终只展开一个')
    }
  })

  it('仍在退役的 5 份脑洞：确实还 retired，理由与「产多个」无关', () => {
    for (const asset of STILL_RETIRED) {
      const fm = frontmatterOf(asset)
      expect(fm.retired, `${asset} 不该被放开`).toBe('true')
      expect(fm.appliesTo, `${asset} 退役时不能同时声明 applies_to`).toBeUndefined()
      // 理由必须说清「缺什么」，而不是笼统的「非单份前提」。
      expect(fm.reason ?? '', `${asset} 的退役理由太笼统`).toMatch(/只产|缺|依赖|多轮|整篇|结构规范|例文/)
    }
  })

  it('账本里 generate-core-seed 恰好只剩这 5 份（没有别的隐藏退役项被误放开）', () => {
    const declared = Object.entries(INDEX.appliesTo)
      .filter(([, value]) => value.points.includes('generate-core-seed'))
      .map(([asset]) => asset)
      .sort()
    expect(declared).toEqual([...BRAINSTORM_ASSETS].sort())
  })

  it('注入层：绑在 generate-core-seed 上确实注入，且不越界到别的注入点', () => {
    const file = frontmatterOf(BRAINSTORM_ASSETS[0]!).file!
    const skill = inspectWritingSkillMarkdown(readFileSync(file, 'utf8'))
    const context = {
      writingSkills: {
        'generate-core-seed': {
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
    } as unknown as WorkflowContext

    const injected = injectWritingSkillIntoTask(task('generate-core-seed'), context)
    expect(injected.skillName, '绑在故事前提这一格却没注入').toBeTruthy()
    expect(injected.skipped).toBeUndefined()

    // 反向：声明收窄了，不能流到世界观、正文这些别的格。
    for (const other of ['generate-world-building', 'chapter-draft', 'chapter-blueprint-directory']) {
      expect(injectWritingSkillIntoTask(task(other), context).skillName, `${other} 不该拿到它`).toBeUndefined()
    }
  })

  it('前缀规则没被改坏：generate-core-seed 仍精确匹配，不吞 generate-* 的其它注入点', () => {
    expect(writingSkillPurposeMatches('generate-core-seed', 'generate-core-seed')).toBe(true)
    expect(writingSkillPurposeMatches('generate-core-seed', 'generate-world-building')).toBe(false)
  })
})
