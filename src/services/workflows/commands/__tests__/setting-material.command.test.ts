import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shown } from '../../../../i18n/__tests__/shown-locale'
import type { GenerationTask } from '../../../generation/generation-harness'
import { useProjectStore } from '../../../../stores/project-store'
import type { StepCallbacks, WorkflowContext } from '../../../../stores/workflow-store'
import type { WorkflowGenerationRuntimeDependencies } from '../base-command'
import { ExtractSettingMaterialFieldsCommand } from '../setting-material.command'
import { fakeRuntimeDependencies } from './workflow-generation-runtime.fixture'

const projectPath = 'C:\\novels\\zuodao'
const projectSession = { projectId: 'project-zuodao', leaseId: 'lease-zuodao', projectPath }
const context: WorkflowContext = {
  runId: 'setting-material-run',
  projectPath,
  projectSession,
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN',
  interfaceLocale: shown('zh-CN'),
  data: {},
  cancelled: false,
}
const callbacks: StepCallbacks = {
  log: vi.fn(),
  setProgress: vi.fn(),
  appendText: vi.fn(),
}

const originalProject = useProjectStore.getState().currentProject

describe('ExtractSettingMaterialFieldsCommand', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    context.data = {}
    context.cancelled = false
    useProjectStore.setState({
      currentProject: {
        id: projectSession.projectId,
        name: '左道指南',
        path: projectPath,
        sessionLease: projectSession.leaseId,
        novelConfig: { writingLanguage: 'zh-CN' },
      } as never,
    })
  })

  afterEach(() => {
    useProjectStore.setState({ currentProject: originalProject })
  })

  it('aligns main-generation outputContract with structured-data JSON tasks and repairs invalid JSON once', async () => {
    let declaredOutput: string | undefined
    const observedOutputs: string[] = []
    let callCount = 0

    const inner = fakeRuntimeDependencies(async () => {
      callCount += 1
      return {
        content: callCount === 1
          ? 'not valid json'
          : JSON.stringify({
              genre: '都市怪谈',
              worldSetting: '左道事务所底层铁律',
              coreOutline: '主角以民俗偏方收容怪谈。',
            }),
        finishReason: 'stop',
      }
    })

    const deps: WorkflowGenerationRuntimeDependencies = {
      async createRuntime(options, mainSelection) {
        declaredOutput = mainSelection?.selection.output
        const runtime = await inner.createRuntime(options, mainSelection)
        return {
          close: () => runtime.close(),
          execute: operation => runtime.execute(async ({ session }) => {
            const wrappedSession = {
              ...session,
              complete: async (task: GenerationTask, callOptions?: unknown) => {
                observedOutputs.push(task.output)
                if (task.output !== declaredOutput) {
                  throw new Error('GENERATION_OUTPUT_CONTRACT_CHANGED')
                }
                return (session.complete as (task: GenerationTask, opts?: unknown) => Promise<unknown>)(task, callOptions)
              },
            }
            return operation({ session: wrappedSession as typeof session })
          }),
        }
      },
    }

    const result = await new ExtractSettingMaterialFieldsCommand(
      [{ fileName: '世界观设定白皮书.md', text: '海京市存在异常收容规则。' }],
      deps,
    ).execute({ step: { id: 'extract', name: '识别设定与架构字段', status: 'running', progress: 0 }, context, callbacks })

    expect(declaredOutput).toBe('structured-data')
    expect(observedOutputs).toEqual(['structured-data', 'structured-data'])
    expect(result).toEqual({
      genre: '都市怪谈',
      worldSetting: '左道事务所底层铁律',
      coreOutline: '主角以民俗偏方收容怪谈。',
    })
  })
})
