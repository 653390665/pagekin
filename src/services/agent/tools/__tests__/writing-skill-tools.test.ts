import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectSessionContext } from '../../../../shared/ipc-channels'
import { toolRegistry } from '../../tool-registry'
import { shown } from '../../../../i18n/__tests__/shown-locale'

const invoke = vi.fn()
const saveWritingSkillBinding = vi.fn()

vi.mock('../../../ipc-client', () => ({ ipc: { invoke } }))
vi.mock('../../writing-skill-bindings', () => ({ saveWritingSkillBinding }))
vi.mock('../../../../stores/project-store', () => ({
  useProjectStore: { getState: () => ({
    currentProject: {
      id: 'project-1',
      path: 'C:/novels/project-1',
      sessionLease: 'lease-1',
    },
  }) },
}))

const projectSession: ProjectSessionContext = {
  projectId: 'project-1',
  projectPath: 'C:/novels/project-1',
  leaseId: 'lease-1',
}

describe('writing skill agent tools', () => {
  beforeEach(() => {
    invoke.mockReset()
    saveWritingSkillBinding.mockReset()
  })

  it('keeps GitHub inspection read-only and returns a candidate summary', async () => {
    invoke.mockResolvedValue({
      success: true,
      inspection: {
        sourceUrl: 'https://github.com/acme/skill',
        resolvedUrl: 'https://raw.githubusercontent.com/acme/skill/main/SKILL.md',
        metadata: { name: 'scene-craft', description: 'Scene craft', language: 'en-US' },
        compatible: true,
        reasons: [],
        suggestedStage: 'drafting',
        utf8Bytes: 120,
      },
    })
    const { inspectWritingSkillTool } = await import('../inspect-writing-skill.tool')
    expect(inspectWritingSkillTool.requiresConfirmation).toBe(false)
    await expect(inspectWritingSkillTool.execute({
      source_url: 'https://github.com/acme/skill',
    })).resolves.toMatchObject({ success: true, content: expect.stringContaining('scene-craft') })
    expect(invoke).toHaveBeenCalledWith('skills:inspect-github', 'https://github.com/acme/skill')
  })

  it('makes installation an explicit confirmation write and only accepts a source URL', async () => {
    invoke
      .mockResolvedValueOnce({ success: true, skill: { name: 'scene-craft', source: 'user' } })
      .mockResolvedValueOnce([])
    const { installWritingSkillTool } = await import('../install-writing-skill.tool')
    expect(installWritingSkillTool.requiresConfirmation).toBe(true)
    expect(installWritingSkillTool.inputSchema.properties).toEqual({
      source_url: expect.objectContaining({ type: 'string' }),
    })
    await expect(installWritingSkillTool.execute({
      source_url: 'https://github.com/acme/skill',
      content: 'forged prompt',
    })).resolves.toMatchObject({ success: true })
    expect(invoke).toHaveBeenNthCalledWith(1, 'skills:install-github', 'https://github.com/acme/skill')
  })

  it('binds a compatible installed skill to one confirmed project injection point', async () => {
    const { skillRegistry } = await import('../../skill-registry')
    await skillRegistry.loadAll()
    const { bindWritingSkillTool } = await import('../bind-writing-skill.tool')
    expect(bindWritingSkillTool.requiresConfirmation).toBe(true)
    expect(bindWritingSkillTool.inputSchema.properties).toMatchObject({
      purpose: expect.objectContaining({ enum: expect.arrayContaining(['generate-core-seed', 'chapter-draft', 'refine-draft']) }),
    })
    // 入参从 stage 变成 purpose：一个注入点一格。
    await expect(bindWritingSkillTool.execute({
      skill_id: 'builtin:natural-prose-refinement',
      purpose: 'refine-draft',
    }, { projectSession, selectedModelId: null, uiLocale: 'zh-CN', interfaceLocale: shown('zh-CN'), writingLanguage: 'zh-CN' })).resolves.toMatchObject({ success: true })
    expect(saveWritingSkillBinding).toHaveBeenCalledWith(
      projectSession,
      'refine-draft',
      'guidance',
      'builtin:natural-prose-refinement',
    )
  })

  it('rejects a stage name that is not an injection point', async () => {
    const { skillRegistry } = await import('../../skill-registry')
    await skillRegistry.loadAll()
    const { bindWritingSkillTool } = await import('../bind-writing-skill.tool')
    // 旧参数名（stage）与新值域都不接受：它得是 16 个 purpose 之一。
    await expect(bindWritingSkillTool.execute({
      skill_id: 'builtin:natural-prose-refinement',
      purpose: 'refinement',
    }, { projectSession, selectedModelId: null, uiLocale: 'zh-CN', interfaceLocale: shown('zh-CN'), writingLanguage: 'zh-CN' }))
      .resolves.toMatchObject({ success: false })
    expect(saveWritingSkillBinding).not.toHaveBeenCalled()
  })

  it('keeps inspection-first and prompt-only safety semantics in the English catalog', async () => {
    const { inspectWritingSkillTool } = await import('../inspect-writing-skill.tool')
    const { installWritingSkillTool } = await import('../install-writing-skill.tool')
    const { bindWritingSkillTool } = await import('../bind-writing-skill.tool')
    toolRegistry.clear()
    toolRegistry.registerAll([inspectWritingSkillTool, installWritingSkillTool, bindWritingSkillTool])

    const prompt = toolRegistry.generateToolPrompt('en-US')
    expect(prompt).toContain('Inspect a public GitHub repository')
    expect(prompt).toContain('must be inspected before installation')
    expect(prompt).toContain('prompt-only')
    expect(prompt).toContain('never executes code')
    expect(prompt).toContain('A public GitHub repo, tree, blob, or raw SKILL.md HTTPS URL')
    expect(prompt).not.toMatch(/[\u3400-\u9fff]/)
  })

  it('guards retired, superseded, wrong-language, and wrong-step skills and broadcasts REFRESH_RESOURCE on bind', async () => {
    const { skillRegistry } = await import('../../skill-registry')
    const { globalEventBus } = await import('../../../../shared/event-bus')
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          {
            name: 'retired-skill',
            baseDir: 'managed://skills/retired-skill',
            filePath: 'managed://skills/retired-skill/SKILL.md',
            content: '---\nname: retired-skill\ndescription: retired\nlanguage: zh-CN\nstage: planning\nretired: true\n---\nRetired.',
            bundle: { status: 'none' },
          },
          {
            name: 'superseded-skill',
            baseDir: 'managed://skills/superseded-skill',
            filePath: 'managed://skills/superseded-skill/SKILL.md',
            content: '---\nname: superseded-skill\ndescription: old\nlanguage: zh-CN\nstage: planning\nsuperseded_by: [newer-skill]\n---\nOld.',
            bundle: { status: 'none' },
          },
          {
            name: 'en-only-skill',
            baseDir: 'managed://skills/en-only-skill',
            filePath: 'managed://skills/en-only-skill/SKILL.md',
            content: '---\nname: en-only-skill\ndescription: en\nlanguage: en-US\nstage: drafting\napplies_to: [chapter-draft]\n---\nEnglish.',
            bundle: { status: 'none' },
          },
          {
            name: 'world-only-skill',
            baseDir: 'managed://skills/world-only-skill',
            filePath: 'managed://skills/world-only-skill/SKILL.md',
            content: '---\nname: world-only-skill\ndescription: world\nlanguage: zh-CN\nstage: planning\napplies_to: [generate-world-building]\n---\nWorld.',
            bundle: { status: 'none' },
          },
        ]
      }
      return []
    })
    await skillRegistry.loadAll()
    const { bindWritingSkillTool } = await import('../bind-writing-skill.tool')
    const ctx = {
      projectSession,
      selectedModelId: null,
      uiLocale: 'zh-CN' as const,
      interfaceLocale: shown('zh-CN'),
      writingLanguage: 'zh-CN' as const,
    }

    await expect(bindWritingSkillTool.execute({ skill_id: 'user:retired-skill', purpose: 'chapter-draft' }, ctx))
      .resolves.toMatchObject({ success: false })
    await expect(bindWritingSkillTool.execute({ skill_id: 'user:superseded-skill', purpose: 'chapter-draft' }, ctx))
      .resolves.toMatchObject({ success: false })
    await expect(bindWritingSkillTool.execute({ skill_id: 'user:en-only-skill', purpose: 'chapter-draft' }, ctx))
      .resolves.toMatchObject({ success: false })
    await expect(bindWritingSkillTool.execute({ skill_id: 'user:world-only-skill', purpose: 'chapter-draft' }, ctx))
      .resolves.toMatchObject({ success: false })
    expect(saveWritingSkillBinding).not.toHaveBeenCalled()

    const emitted: unknown[] = []
    const off = globalEventBus.on('REFRESH_RESOURCE', payload => emitted.push(payload))
    try {
      await expect(bindWritingSkillTool.execute({ skill_id: 'user:world-only-skill', purpose: 'generate-world-building' }, ctx))
        .resolves.toMatchObject({ success: true })
      expect(saveWritingSkillBinding).toHaveBeenCalledWith(
        projectSession,
        'generate-world-building',
        'guidance',
        'user:world-only-skill',
      )
      expect(emitted).toContainEqual(expect.objectContaining({
        resources: ['writingSkills'],
        projectPath: projectSession.projectPath,
      }))
    } finally {
      off()
    }
  })
})
