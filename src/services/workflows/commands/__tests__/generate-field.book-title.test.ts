import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 书名生成的提交路径与其它字段不同：落点是 ProjectData.name，
 * 且必须先从「带编号的候选列表」里清洗出书名。
 * 这里只测这两条差异，其余字段的路径由 generate-field.command.test.ts 覆盖。
 */

import { useProjectStore } from '../../../../stores/project-store'
import { useLLMStore } from '../../../../stores/llm-store'
import type { StepCallbacks, WorkflowContext } from '../../../../stores/workflow-store'
import { GenerateFieldCommand as RuntimeGenerateFieldCommand } from '../generate-field.command'
import { useFakeModelStream, workflowRuntimeDependencies } from './workflow-generation-runtime.fixture'
import { shown } from '../../../../i18n/__tests__/shown-locale'

class GenerateFieldCommand extends RuntimeGenerateFieldCommand {
  constructor(...args: ConstructorParameters<typeof RuntimeGenerateFieldCommand>) {
    super(args[0], workflowRuntimeDependencies)
  }
}

const projectPath = 'C:\\novels\\title'
const originalGenerateStream = useFakeModelStream.getState().generateStream
const originalDefaultModelId = useLLMStore.getState().defaultModelId

const callbacks: StepCallbacks = {
  log: vi.fn(),
  setProgress: vi.fn(),
  appendText: vi.fn(),
}

const context: WorkflowContext = {
  runId: 'title-run',
  projectPath,
  projectSession: { projectId: projectPath, leaseId: 'lease-title', projectPath },
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN', interfaceLocale: shown('zh-CN'),
  data: {},
  cancelled: false,
}

function project(name: string) {
  return {
    id: projectPath,
    name,
    path: projectPath,
    sessionLease: 'lease-title',
    novelConfig: {
      genre: '悬疑',
      subGenre: '',
      targetAudience: '男性读者',
      totalChapters: 100,
      wordsPerChapter: 3000,
      plotStructure: 'three_act',
      narrativePOV: 'third_limited',
      coreOutline: '一个雨夜，列车停在了不该停的站。',
      worldSetting: '',
      goldenFinger: '',
      protagonistProfile: '',
      globalGuidance: '',
      writingStyle: '',
      referenceWorks: '',
    },
  }
}

/** 让假的模型流返回一段固定文本。 */
function modelReturns(text: string) {
  useLLMStore.setState({ defaultModelId: 'model-1' })
  useFakeModelStream.setState({
    generateStream: vi.fn<typeof originalGenerateStream>(async (_messages, streamCallbacks) => {
      streamCallbacks.onDone?.(text, undefined, 'stop')
      return 'field-request'
    }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', {
    aiNovelAPI: {
      invoke: vi.fn(async (channel: string) => {
        if (channel === 'prompt:load-global') return { templates: [], diagnostics: [] }
        if (channel === 'fs:check-exists') return false
        return { success: true }
      }),
    },
  })
  useProjectStore.setState({
    currentProject: project('旧书名') as never,
    saveProject: vi.fn(async () => true),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useProjectStore.setState({ currentProject: null })
  useLLMStore.setState({ defaultModelId: originalDefaultModelId })
  useFakeModelStream.setState({ generateStream: originalGenerateStream })
})

describe('GenerateFieldCommand bookTitle', () => {
  it('cleans the first candidate and saves it as the project name', async () => {
    modelReturns('1. 《雨夜列车》\n2. 灰灯客栈\n3. 雾中灯塔')
    const saveProject = vi.fn(async () => true)
    useProjectStore.setState({ saveProject })

    const result = await new GenerateFieldCommand('bookTitle').execute({ step: {}, context, callbacks } as never)

    expect(result).toBe('雨夜列车')
    expect(useProjectStore.getState().currentProject?.name).toBe('雨夜列车')
    expect(saveProject).toHaveBeenCalledOnce()
    // 书名不是 NovelConfig 字段，不能顺手改写设定。
    expect(useProjectStore.getState().currentProject?.novelConfig.coreOutline)
      .toBe('一个雨夜，列车停在了不该停的站。')
  })

  it('saves nothing when the model returns prose instead of titles', async () => {
    modelReturns('这个书名取自最后一章的意象，暗示主角再也回不去。')
    const saveProject = vi.fn(async () => true)
    useProjectStore.setState({ saveProject })

    const result = await new GenerateFieldCommand('bookTitle').execute({ step: {}, context, callbacks } as never)

    expect(result).toBe('')
    expect(useProjectStore.getState().currentProject?.name).toBe('旧书名')
    expect(saveProject).not.toHaveBeenCalled()
  })
})
