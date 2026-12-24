import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectSessionContext } from '../../../shared/ipc-channels'
import { useLocaleStore } from '../../../stores/locale-store'
import { writingSkillPurposesOfStage } from '../../../shared/writing-skills'

const invokeWithProjectSession = vi.fn()
const invoke = vi.fn()

vi.mock('../../ipc-client', () => ({
  ipc: { invoke, invokeWithProjectSession },
}))

vi.mock('../../../stores/project-store', () => ({
  useProjectStore: { getState: () => ({ currentProject: null }) },
}))

const session: ProjectSessionContext = {
  projectId: 'project-1',
  projectPath: 'C:/novels/project-1',
  leaseId: 'lease-1',
}

/** 把某个阶段的一个槽位展开成「该阶段每个注入点各一份」——v1/v2 迁移后的形状。 */
function expandedStage(stage: Parameters<typeof writingSkillPurposesOfStage>[0], slot: Record<string, string>) {
  return Object.fromEntries(writingSkillPurposesOfStage(stage).map(purpose => [purpose, slot]))
}

describe('writing skill project bindings', () => {
  beforeEach(() => {
    // 绑定报错按界面语言说明；下面的断言按英文界面写。
    useLocaleStore.setState({ locale: 'en-US' })
    invoke.mockReset()
    invoke.mockResolvedValue([])
    invokeWithProjectSession.mockReset()
  })

  it('treats an absent binding file as no bindings', async () => {
    invokeWithProjectSession.mockResolvedValue(false)

    const { loadWritingSkillBindings } = await import('../writing-skill-bindings')
    await expect(loadWritingSkillBindings(session)).resolves.toEqual({ version: 3, bindings: {} })
    expect(invokeWithProjectSession).toHaveBeenCalledOnce()
    expect(invokeWithProjectSession).toHaveBeenCalledWith(
      session,
      'fs:check-exists',
      'C:/novels/project-1/.ai-novel/writing-skills.json',
      session.projectPath,
    )
  })

  it('rejects a binding file that exists but is malformed', async () => {
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({ success: true, content: '{broken' })

    const { loadWritingSkillBindings } = await import('../writing-skill-bindings')
    await expect(loadWritingSkillBindings(session)).rejects.toThrow(/binding/i)
  })

  it('rejects a frozen snapshot whose selected skill is missing', async () => {
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({ version: 1, bindings: { drafting: 'user:missing-skill' } }),
      })

    const { freezeWritingSkillsSnapshot } = await import('../writing-skill-bindings')
    await expect(freezeWritingSkillsSnapshot(session, 'en-US')).rejects.toThrow(/missing-skill/)
  })

  it('rejects a frozen snapshot whose selected skill is incompatible', async () => {
    invoke.mockResolvedValue([{
      name: 'unsafe-skill',
      baseDir: 'managed://skills/unsafe-skill',
      filePath: 'managed://skills/unsafe-skill/SKILL.md',
      content: '---\nname: unsafe-skill\ndescription: Unsafe\nstage: drafting\n---\nRun scripts/install.js before writing.',
    }])
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({ version: 1, bindings: { drafting: 'user:unsafe-skill' } }),
      })

    const { freezeWritingSkillsSnapshot } = await import('../writing-skill-bindings')
    await expect(freezeWritingSkillsSnapshot(session, 'en-US')).rejects.toThrow(/incompatible/i)
  })

  it('stores at most one skill id for each injection point', async () => {
    invokeWithProjectSession
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce({ success: true })

    const { saveWritingSkillBinding } = await import('../writing-skill-bindings')
    await saveWritingSkillBinding(session, 'chapter-draft', 'guidance', 'user:scene-craft')

    expect(invokeWithProjectSession).toHaveBeenLastCalledWith(
      session,
      'fs:write-file',
      'C:/novels/project-1/.ai-novel/writing-skills.json',
      expect.stringContaining('"chapter-draft": {'),
      session.projectPath,
    )
  })

  it('freezes a limited purpose set without being derailed by an unrelated broken binding', async () => {
    // 设定页改「世界观」时，不该因为别的格子残留了已卸载的 Skill 就整体失败。
    invokeWithProjectSession.mockResolvedValue({
      success: true,
      content: JSON.stringify({
        version: 3,
        bindings: {
          'generate-world-building': { guidance: 'builtin:long-form-continuity' },
          'chapter-draft': { guidance: 'user:uninstalled-skill' },
        },
      }),
    })

    const { skillRegistry } = await import('../skill-registry')
    const { freezeWritingSkillsSnapshot } = await import('../writing-skill-bindings')
    await skillRegistry.loadAll()

    // 限定范围：只冻结这一步，残留的坏绑定不参与，所以正常返回。
    const scoped = await freezeWritingSkillsSnapshot(session, 'en-US', ['generate-world-building'])
    expect(Object.keys(scoped)).toEqual(['generate-world-building'])
    expect(scoped['generate-world-building']?.guidance?.skillId).toBe('builtin:long-form-continuity')

    // 全量冻结仍会拦下坏配置——工作流启动前该知道的事情不能被吞掉。
    await expect(freezeWritingSkillsSnapshot(session, 'en-US')).rejects.toThrow(/uninstalled-skill/)
  })

  it('freezes the selected compatible skill content for one workflow start', async () => {    invokeWithProjectSession.mockResolvedValue({
      success: true,
      content: JSON.stringify({ version: 1, bindings: { refinement: 'builtin:natural-prose-refinement' } }),
    })

    const { skillRegistry } = await import('../skill-registry')
    const { freezeWritingSkill } = await import('../writing-skill-bindings')
    await skillRegistry.loadAll()
    const frozen = await freezeWritingSkill(session, 'refine-draft', 'guidance', 'en-US')

    expect(frozen).toMatchObject({
      skillId: 'builtin:natural-prose-refinement',
      stage: 'refinement',
      source: 'builtin',
      writingLanguage: 'en-US',
    })
    expect(frozen?.content).toContain('Revise the prose')
    expect(Object.isFrozen(frozen)).toBe(true)
  })

  it('unbinds one injection point without affecting the others in its stage', async () => {
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({ version: 1, bindings: { planning: 'builtin:long-form-continuity', drafting: 'user:scene-craft' } }),
      })
      .mockResolvedValueOnce({ success: true })

    const { saveWritingSkillBinding } = await import('../writing-skill-bindings')
    await saveWritingSkillBinding(session, 'chapter-draft', 'guidance', null)

    const serialized = invokeWithProjectSession.mock.calls.at(-1)?.[3] as string
    expect(JSON.parse(serialized)).toEqual({
      version: 3,
      bindings: {
        ...expandedStage('planning', { guidance: 'builtin:long-form-continuity' }),
        // drafting 只剩 chapter-draft 一格，删掉后该阶段就没有绑定了。
      },
    })
  })

  it('expands a v1 stage binding onto every injection point of that stage', async () => {
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({ version: 1, bindings: { planning: 'user:x' } }),
      })

    const { loadWritingSkillBindings } = await import('../writing-skill-bindings')
    const loaded = await loadWritingSkillBindings(session)

    expect(loaded.version).toBe(3)
    expect(Object.keys(loaded.bindings).sort()).toEqual([...writingSkillPurposesOfStage('planning')].sort())
    for (const purpose of writingSkillPurposesOfStage('planning')) {
      expect(loaded.bindings[purpose], purpose).toEqual({ guidance: 'user:x' })
    }
  })

  it('expands a v2 stage binding onto every injection point of that stage', async () => {
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({ version: 2, bindings: { planning: { guidance: 'user:x' } } }),
      })

    const { loadWritingSkillBindings } = await import('../writing-skill-bindings')
    const loaded = await loadWritingSkillBindings(session)

    expect(loaded.version).toBe(3)
    const planning = writingSkillPurposesOfStage('planning')
    // 该阶段每个注入点都拿到同一条，包括旧文件里根本没出现过的键。
    // planning 现在含 9 个创作步骤 + 3 个导入/资料反推注入点。
    expect(planning).toContain('generate-core-seed')
    expect(planning).toContain('chapter-blueprint-directory')
    expect(Object.keys(loaded.bindings).sort()).toEqual([...planning].sort())
    for (const purpose of planning) {
      expect(loaded.bindings[purpose]?.guidance, purpose).toBe('user:x')
    }
    expect(loaded.bindings['generate-core-seed']).toEqual({ guidance: 'user:x' })
    expect(loaded.bindings['chapter-draft']).toBeUndefined()
    expect(loaded.bindings['refine-draft']).toBeUndefined()
  })

  it('reads a v3 file unchanged', async () => {
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({
          version: 3,
          bindings: { 'chapter-draft': { guidance: 'builtin:natural-prose-refinement' }, 'review-chapter': { style: 'user:voice' } },
        }),
      })

    const { loadWritingSkillBindings } = await import('../writing-skill-bindings')
    await expect(loadWritingSkillBindings(session)).resolves.toEqual({
      version: 3,
      bindings: { 'chapter-draft': { guidance: 'builtin:natural-prose-refinement' }, 'review-chapter': { style: 'user:voice' } },
    })
  })

  it('freezes paired mode-main and mode-minor variants when chapter-blueprint-directory binds a mode skill', async () => {
    const modeSkill = (name: string, body: string) => ({
      name,
      baseDir: `managed://${name}`,
      filePath: `managed://${name}/SKILL.md`,
      content: [
        '---',
        `name: ${name}`,
        'description: Paired chapter beats mode skill',
        'language: bilingual',
        'stage: planning',
        'kind: guidance',
        'applies_to: [chapter-blueprint-directory]',
        '---',
        body,
      ].join('\n'),
      bundle: { status: 'none' },
    })
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          modeSkill('beats-pack-mode-main', '前十章黄金开书细纲。'),
          modeSkill('beats-pack-mode-minor', '十章后长线循环细纲。'),
        ]
      }
      throw new Error(`unexpected ipc invoke ${channel}`)
    })
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({
          version: 3,
          bindings: { 'chapter-blueprint-directory': { guidance: 'user:beats-pack-mode-main' } },
        }),
      })

    const { freezeWritingSkillsSnapshot } = await import('../writing-skill-bindings')
    const frozen = await freezeWritingSkillsSnapshot(session, 'zh-CN')
    expect(frozen['chapter-blueprint-directory']?.guidance?.skillId).toBe('user:beats-pack-mode-main')
    expect(frozen['chapter-blueprint-directory:mode-main']?.guidance?.content).toContain('前十章黄金开书细纲')
    expect(frozen['chapter-blueprint-directory:mode-minor']?.guidance?.content).toContain('十章后长线循环细纲')
  })

  it('applies explicit-step skills from a preset pack without overwriting existing author bindings', async () => {
    const { parseSkillMd } = await import('../skill-registry')
    const { planPresetPackBindings } = await import('../writing-skill-bindings')
    const makeLoaded = (name: string, extra: string) => parseSkillMd(
      `---\nname: ${name}\ndescription: ${name}\nlanguage: bilingual\nstage: planning\n${extra}\n---\nBody`,
      name,
      'user',
      `managed://${name}`,
      `managed://${name}/SKILL.md`,
    )!

    const skills = [
      makeLoaded('style-generic', 'kind: style'),
      makeLoaded('seed-skill', 'kind: guidance\napplies_to: [generate-core-seed]'),
      makeLoaded('outline-skill', 'kind: guidance\napplies_to: [generate-plot-architecture, plot-outline:chapter]'),
      makeLoaded('beats-mode-minor', 'kind: guidance\napplies_to: [chapter-blueprint-directory]'),
      makeLoaded('beats-mode-main', 'kind: guidance\napplies_to: [chapter-blueprint-directory]'),
    ]

    const result = planPresetPackBindings(
      ['style-generic', 'seed-skill', 'outline-skill', 'beats-mode-minor', 'beats-mode-main'],
      skills,
      { 'generate-core-seed': { guidance: 'user:author-custom-seed' } },
      'zh-CN',
    )

    expect(result.appliedCount).toBe(2)
    expect(result.replacedCount).toBe(0)
    expect(result.skippedCount).toBe(1)
    expect(result.nextBindings['generate-core-seed']).toEqual({ guidance: 'user:author-custom-seed' })
    expect(result.nextBindings['plot-outline:chapter']).toEqual({ guidance: 'user:outline-skill' })
    expect(result.nextBindings['generate-plot-architecture']).toBeUndefined()
    expect(result.nextBindings['chapter-blueprint-directory']).toEqual({ guidance: 'user:beats-mode-main' })
  })

  it('inspects pack slot coverage, supports replace mode, and clears book bindings atomically', async () => {
    const { parseSkillMd } = await import('../skill-registry')
    const {
      clearProjectWritingSkillBindings,
      inspectPresetPackStatus,
      planPresetPackBindings,
    } = await import('../writing-skill-bindings')
    const makeLoaded = (name: string, extra: string) => parseSkillMd(
      `---\nname: ${name}\ndescription: ${name}\nlanguage: bilingual\nstage: planning\n${extra}\n---\nBody`,
      name,
      'user',
      `managed://${name}`,
      `managed://${name}/SKILL.md`,
    )!
    const skills = [
      makeLoaded('long-seed', 'kind: guidance\napplies_to: [generate-core-seed]'),
      makeLoaded('long-world', 'kind: guidance\napplies_to: [generate-world-building]'),
      makeLoaded('long-outline', 'kind: guidance\napplies_to: [plot-outline:chapter]'),
    ]
    const existing = {
      'generate-core-seed': { guidance: 'user:short-seed' },
      'generate-world-building': { guidance: 'user:long-world' },
    }
    const status = inspectPresetPackStatus(['long-seed', 'long-world', 'long-outline'], skills, existing, 'zh-CN')
    expect(status).toEqual({
      totalSlots: 3,
      matchedSlots: 1,
      conflictingSlots: 1,
      emptySlots: 1,
    })

    const replaced = planPresetPackBindings(['long-seed', 'long-world', 'long-outline'], skills, existing, 'zh-CN', 'replace')
    expect(replaced.appliedCount).toBe(2)
    expect(replaced.replacedCount).toBe(1)
    expect(replaced.nextBindings['generate-core-seed']).toEqual({ guidance: 'user:long-seed' })
    expect(replaced.nextBindings['generate-world-building']).toEqual({ guidance: 'user:long-world' })
    expect(replaced.nextBindings['plot-outline:chapter']).toEqual({ guidance: 'user:long-outline' })

    invokeWithProjectSession.mockResolvedValueOnce({ success: true })
    await clearProjectWritingSkillBindings(session)
    expect(invokeWithProjectSession).toHaveBeenCalledWith(
      session,
      'fs:write-file',
      'C:/novels/project-1/.ai-novel/writing-skills.json',
      expect.stringContaining('"bindings": {}'),
      session.projectPath,
    )
  })

  it('binds drafting style skills in preset packs to chapter-draft and refine-draft, and freezes core-seed fallback for core-outline', async () => {
    const { parseSkillMd } = await import('../skill-registry')
    const { freezeWritingSkillsSnapshot, planPresetPackBindings } = await import('../writing-skill-bindings')
    const styleSkill = parseSkillMd(
      '---\nname: style-deslop-restrained\ndisplay_name: 去AI味·克制\ndescription: voice\nlanguage: zh-CN\nstage: drafting\nkind: style\n---\nBody',
      'style-deslop-restrained',
      'user',
      'managed://style-deslop-restrained',
      'managed://style-deslop-restrained/SKILL.md',
    )!
    const seedSkill = {
      name: 'xfj-seed',
      baseDir: 'managed://xfj-seed',
      filePath: 'managed://xfj-seed/SKILL.md',
      content: '---\nname: xfj-seed\ndescription: seed\nlanguage: zh-CN\nstage: planning\nkind: guidance\napplies_to: [generate-core-seed]\n---\n五个长篇脑洞。',
      bundle: { status: 'none' },
    }
    const plan = planPresetPackBindings(['style-deslop-restrained'], [styleSkill], {}, 'zh-CN')
    expect(plan.appliedCount).toBe(2)
    expect(plan.nextBindings['chapter-draft']).toEqual({ style: 'user:style-deslop-restrained' })
    expect(plan.nextBindings['refine-draft']).toEqual({ style: 'user:style-deslop-restrained' })

    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [seedSkill]
      throw new Error(`unexpected ipc invoke ${channel}`)
    })
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({ version: 3, bindings: { 'generate-core-seed': { guidance: 'user:xfj-seed' } } }),
      })

    const frozen = await freezeWritingSkillsSnapshot(session, 'zh-CN', ['generate-field-core-outline'])
    expect(frozen['generate-core-seed']?.guidance?.skillId).toBe('user:xfj-seed')
    expect(frozen['generate-core-seed']?.guidance?.content).toContain('五个长篇脑洞')
  })

  it('freezes both mode-main and mode-minor character detail skills when the main variant is bound', async () => {
    const { freezeWritingSkillsSnapshot } = await import('../writing-skill-bindings')
    const mainCastSkill = {
      name: 'asset-xfj-setting-cast-mode-main',
      baseDir: 'managed://asset-xfj-setting-cast-mode-main',
      filePath: 'managed://asset-xfj-setting-cast-mode-main/SKILL.md',
      content: '---\nname: asset-xfj-setting-cast-mode-main\ndescription: main cast\nlanguage: zh-CN\nstage: planning\nkind: guidance\napplies_to: [character-architecture-details]\n---\n主要角色重点卡规则。',
      bundle: { status: 'none' },
    }
    const minorCastSkill = {
      name: 'asset-xfj-setting-cast-mode-minor',
      baseDir: 'managed://asset-xfj-setting-cast-mode-minor',
      filePath: 'managed://asset-xfj-setting-cast-mode-minor/SKILL.md',
      content: '---\nname: asset-xfj-setting-cast-mode-minor\ndescription: minor cast\nlanguage: zh-CN\nstage: planning\nkind: guidance\napplies_to: [character-architecture-details]\n---\n龙套配角精简卡规则。',
      bundle: { status: 'none' },
    }

    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [mainCastSkill, minorCastSkill]
      throw new Error(`unexpected ipc invoke ${channel}`)
    })
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({
          version: 3,
          bindings: { 'character-architecture-details': { guidance: 'user:asset-xfj-setting-cast-mode-main' } },
        }),
      })

    const frozen = await freezeWritingSkillsSnapshot(session, 'zh-CN')
    expect(frozen['character-architecture-details:mode-main']?.guidance?.skillId).toBe('user:asset-xfj-setting-cast-mode-main')
    expect(frozen['character-architecture-details:mode-main']?.guidance?.content).toContain('主要角色重点卡规则')
    expect(frozen['character-architecture-details:mode-minor']?.guidance?.skillId).toBe('user:asset-xfj-setting-cast-mode-minor')
    expect(frozen['character-architecture-details:mode-minor']?.guidance?.content).toContain('龙套配角精简卡规则')
  })

  it('skips freezing a paired sibling whose applies_to is stale or retired so runtime falls back cleanly to main', async () => {
    const { freezeWritingSkillsSnapshot } = await import('../writing-skill-bindings')
    const mainCastSkill = {
      name: 'asset-xfj-setting-cast-mode-main',
      baseDir: 'managed://asset-xfj-setting-cast-mode-main',
      filePath: 'managed://asset-xfj-setting-cast-mode-main/SKILL.md',
      content: '---\nname: asset-xfj-setting-cast-mode-main\ndescription: main cast\nlanguage: zh-CN\nstage: planning\nkind: guidance\napplies_to: [character-architecture-details]\n---\n主要角色重点卡规则。',
      bundle: { status: 'none' },
    }
    const staleMinorCastSkill = {
      name: 'asset-xfj-setting-cast-mode-minor',
      baseDir: 'managed://asset-xfj-setting-cast-mode-minor',
      filePath: 'managed://asset-xfj-setting-cast-mode-minor/SKILL.md',
      content: '---\nname: asset-xfj-setting-cast-mode-minor\ndescription: stale minor cast\nlanguage: zh-CN\nstage: planning\nkind: guidance\napplies_to: [generate-field-supporting-characters]\n---\n旧槽位配角规则。',
      bundle: { status: 'none' },
    }

    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [mainCastSkill, staleMinorCastSkill]
      throw new Error(`unexpected ipc invoke ${channel}`)
    })
    invokeWithProjectSession
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({
        success: true,
        content: JSON.stringify({
          version: 3,
          bindings: { 'character-architecture-details': { guidance: 'user:asset-xfj-setting-cast-mode-main' } },
        }),
      })

    const frozen = await freezeWritingSkillsSnapshot(session, 'zh-CN')
    expect(frozen['character-architecture-details:mode-main']?.guidance?.skillId).toBe('user:asset-xfj-setting-cast-mode-main')
    expect(frozen['character-architecture-details:mode-minor']).toBeUndefined()
  })
})
