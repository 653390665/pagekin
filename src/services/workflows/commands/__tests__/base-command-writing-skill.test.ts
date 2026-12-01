import { describe, expect, it, vi } from 'vitest'
import type { GenerationSession, GenerationTask } from '../../../generation/generation-harness'
import type { CommandExecuteParams, WorkflowGenerationRuntimeDependencies } from '../base-command'
import { shown } from '../../../../i18n/__tests__/shown-locale'

describe('BaseWorkflowCommand writing skill injection', () => {
  it('does not infer a writing skill from the model reasoning stage', async () => {
    const complete = vi.fn(async (task: GenerationTask) => {
      expect(task.purpose).toBe('workflow')
      return {
        content: 'analysis',
        finishReason: 'stop' as const,
        budget: {} as never,
        receipt: {
          model: {} as never,
          capabilities: {} as never,
          budget: {} as never,
          finishReason: 'stop' as const,
        },
      }
    })
    const session = { budget: {}, complete } as unknown as GenerationSession
    const dependencies: WorkflowGenerationRuntimeDependencies = {
      createRuntime: async () => ({
        execute: operation => operation({ session }),
        close: async () => {},
      }),
    }
    const { BaseWorkflowCommand } = await import('../base-command')
    class Probe extends BaseWorkflowCommand<string> {
      async execute(params: CommandExecuteParams) {
        return this.executeWithGenerationRuntime('text', params, () => this.callLLM(
          'ANALYZE STYLE',
          'SYSTEM',
          params.callbacks,
          // 只给了 reasoningStage，没给 writingSkill 开关。
          { reasoningStage: 'review' },
          params.context,
        ))
      }
    }

    await new Probe(dependencies).execute({
      step: {},
      context: {
        runId: 'analysis-run', projectPath: 'C:/novels/project',
        projectSession: { projectId: 'project', projectPath: 'C:/novels/project', leaseId: 'lease' },
        writingLanguage: 'en-US', uiLocale: 'en-US', interfaceLocale: shown('en-US'), data: {}, cancelled: false,
        // 这一格绑了 Skill：如果注入由 reasoningStage 推导，它就会被拼进去。
        writingSkills: Object.freeze({
          'review-chapter': { guidance: Object.freeze({
            kind: 'guidance', skillId: 'user:review-craft', name: 'Review craft', stage: 'review', source: 'user',
            writingLanguage: 'en-US', content: 'This must not be injected.', utf8Bytes: 26,
          }) },
        }),
      },
      callbacks: { log: vi.fn(), setProgress: vi.fn(), appendText: vi.fn() },
    })

    expect(complete.mock.calls[0]?.[0].messages[1].content).toBe('ANALYZE STYLE')
    expect(complete.mock.calls[0]?.[0].promptBudget).toBeUndefined()
  })

  it('freezes one injection-point skill, prepends it below author contracts, and attributes its budget', async () => {
    const frozenSkill = Object.freeze({
      skillId: 'user:scene-craft',
      kind: 'guidance' as const,
      name: 'Scene craft',
      stage: 'drafting' as const,
      source: 'user' as const,
      writingLanguage: 'en-US' as const,
      content: 'Prefer concrete action and causal change.',
      utf8Bytes: 41,
    })
    const complete = vi.fn(async (task: GenerationTask) => {
      expect(task.messages).toHaveLength(2)
      return {
        content: 'chapter',
        finishReason: 'stop' as const,
        budget: {} as never,
        receipt: {
          model: {} as never,
          capabilities: {} as never,
          budget: {} as never,
          finishReason: 'stop' as const,
        },
      }
    })
    const session = { budget: {}, complete } as unknown as GenerationSession
    const dependencies: WorkflowGenerationRuntimeDependencies = {
      createRuntime: async () => ({
        execute: operation => operation({ session }),
        close: async () => {},
      }),
    }
    const { BaseWorkflowCommand } = await import('../base-command')
    class Probe extends BaseWorkflowCommand<string> {
      async execute(params: CommandExecuteParams) {
        return this.executeWithGenerationRuntime('text', params, () => this.callLLM(
          'AUTHOR FACTS\nOUTPUT CONTRACT',
          'HIDDEN SYSTEM CONTRACT',
          params.callbacks,
          // 开关 + purpose：绑定按 purpose 查表，阶段由 purpose 推出来。
          { purpose: 'chapter-draft', reasoningStage: 'drafting', writingSkill: true },
          params.context,
        ))
      }
    }
    const callbacks = {
      log: vi.fn(), setProgress: vi.fn(), appendText: vi.fn(), setPromptBudgetReport: vi.fn(),
    }
    await new Probe(dependencies).execute({
      step: {},
      context: {
        runId: 'skill-run', projectPath: 'C:/novels/project',
        projectSession: { projectId: 'project', projectPath: 'C:/novels/project', leaseId: 'lease' },
        writingLanguage: 'en-US', uiLocale: 'en-US', interfaceLocale: shown('en-US'), data: {}, cancelled: false,
        writingSkills: Object.freeze({ 'chapter-draft': { guidance: frozenSkill } }),
      },
      callbacks,
    })

    const task = complete.mock.calls[0]?.[0]
    expect(task.messages[1].content).toMatch(/^\[Supplemental writing skill: Scene craft\]/)
    expect(task.messages[1].content.indexOf('Prefer concrete action'))
      .toBeLessThan(task.messages[1].content.indexOf('AUTHOR FACTS'))
    expect(task.promptBudget?.sections[0]).toMatchObject({
      sectionName: 'writing-skill',
      displayName: 'Scene craft',
      messageIndex: 1,
      finalText: expect.stringContaining('Prefer concrete action'),
    })
    expect(callbacks.log).toHaveBeenCalledWith(expect.stringContaining('Scene craft'))
  })

  it('writingSkill: true with an unbound purpose injects nothing', async () => {
    const complete = vi.fn(async (task: GenerationTask) => {
      expect(task.messages[1].content).toBe('ORIGINAL')
      return {
        content: 'chapter', finishReason: 'stop' as const, budget: {} as never,
        receipt: {
          model: {} as never, capabilities: {} as never, budget: {} as never, finishReason: 'stop' as const,
        },
      }
    })
    const session = { budget: {}, complete } as unknown as GenerationSession
    const dependencies: WorkflowGenerationRuntimeDependencies = {
      createRuntime: async () => ({ execute: operation => operation({ session }), close: async () => {} }),
    }
    const { BaseWorkflowCommand } = await import('../base-command')
    class Probe extends BaseWorkflowCommand<string> {
      async execute(params: CommandExecuteParams) {
        return this.executeWithGenerationRuntime('text', params, () => this.callLLM(
          'ORIGINAL', 'SYSTEM', params.callbacks,
          // 开关开着，但 chapter-draft 这一格没绑：不能退回到「同阶段的某一格」。
          { purpose: 'chapter-draft', reasoningStage: 'drafting', writingSkill: true },
          params.context,
        ))
      }
    }
    const callbacks = { log: vi.fn(), setProgress: vi.fn(), appendText: vi.fn(), setPromptBudgetReport: vi.fn() }
    await new Probe(dependencies).execute({
      step: {},
      context: {
        runId: 'skill-run', projectPath: 'C:/novels/project',
        projectSession: { projectId: 'project', projectPath: 'C:/novels/project', leaseId: 'lease' },
        writingLanguage: 'en-US', uiLocale: 'en-US', interfaceLocale: shown('en-US'), data: {}, cancelled: false,
        writingSkills: Object.freeze({ 'chapter-draft-short-outline': { guidance: Object.freeze({
          kind: 'guidance' as const, skillId: 'user:short', name: 'Short outline', stage: 'drafting' as const,
          source: 'user' as const, writingLanguage: 'en-US' as const, content: 'SHORT ONLY', utf8Bytes: 10,
        }) } }),
      },
      callbacks,
    })
    expect(complete).toHaveBeenCalledOnce()
    expect(callbacks.log).not.toHaveBeenCalledWith(expect.stringContaining('Short outline'))
  })
})
