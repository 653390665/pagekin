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
})
