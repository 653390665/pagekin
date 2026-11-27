import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { inspectWritingSkillMarkdown } from '../shared/writing-skills'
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
 * 这里直接拿 `data/prompt-skills/` 里的真实产物跑一遍。
 */
const ROOT = path.resolve(__dirname, '../../data/prompt-skills/individual')

/** 从真实产物里挑一份：它声明了 applies_to，而且绑在 planning 上。 */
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

const contextWith = (skill: ReturnType<typeof loadGeneratedSkill>): WorkflowContext => ({
  writingSkills: {
    planning: {
      guidance: {
        skillId: `user:${skill.metadata.name}`,
        name: skill.metadata.displayName ?? skill.metadata.name,
        stage: 'planning',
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

describe('真实产物：applies_to 从文件到注入全程有效', () => {
  it('长篇通用大纲-万字版：只进 generate-plot-architecture', () => {
    const skill = loadGeneratedSkill('asset-xfj-outline-arch-9bb4e5')
    expect(skill.metadata.appliesTo).toEqual(['generate-plot-architecture'])
    expect(skill.metadata.stage).toBe('planning')

    const ctx = contextWith(skill)
    expect(injectWritingSkillIntoTask(task('generate-plot-architecture'), ctx, 'planning').skillName)
      .toBeTruthy()

    for (const purpose of [
      'generate-core-seed', 'generate-world-building', 'character-architecture-manifest',
      'character-architecture-details', 'chapter-blueprint-directory',
    ]) {
      const injected = injectWritingSkillIntoTask(task(purpose), ctx, 'planning')
      expect(injected.skillName, `${purpose} 不该注入`).toBeUndefined()
      expect(injected.skipped?.[0]?.purpose).toBe(purpose)
    }
  })

  it('带后缀的 purpose 也命中：generate-plot-architecture-batch', () => {
    const ctx = contextWith(loadGeneratedSkill('asset-xfj-outline-arch-9bb4e5'))
    expect(injectWritingSkillIntoTask(task('generate-plot-architecture-batch'), ctx, 'planning').skillName)
      .toBeTruthy()
    expect(injectWritingSkillIntoTask(task('generate-plot-architecture-resume'), ctx, 'planning').skillName)
      .toBeTruthy()
  })

  it('没声明 applies_to 的产物行为不变：该阶段每个注入点都注入', () => {
    // 番茄长篇正文通用 —— drafting/guidance，没有 applies_to。
    const skill = loadGeneratedSkill('asset-xfj-prose-prose-d96dfd')
    expect(skill.metadata.appliesTo).toBeUndefined()

    const ctx = {
      writingSkills: {
        drafting: {
          guidance: {
            skillId: `user:${skill.metadata.name}`,
            name: skill.metadata.displayName ?? skill.metadata.name,
            stage: 'drafting', kind: 'guidance', source: 'user',
            writingLanguage: 'zh-CN', content: skill.content, utf8Bytes: skill.utf8Bytes,
          },
        },
      },
      writingLanguage: 'zh-CN', uiLocale: 'zh-CN', interfaceLocale: 'zh-CN',
    } as unknown as WorkflowContext

    for (const purpose of ['chapter-draft', 'batch-chapters', 'editor-inline']) {
      expect(injectWritingSkillIntoTask(task(purpose), ctx, 'drafting').skillName, purpose).toBeTruthy()
    }
  })
})
