import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 作品简介与其余字段的差别只有一处：它是一份成品文案，生成即整段替换，
 * 不与作者原文拼接；synopsis（情节总大纲）一个字都不能动。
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

const projectPath = 'C:\\novels\\blurb'
const originalGenerateStream = useFakeModelStream.getState().generateStream
const originalDefaultModelId = useLLMStore.getState().defaultModelId

const callbacks: StepCallbacks = { log: vi.fn(), setProgress: vi.fn(), appendText: vi.fn() }

const context: WorkflowContext = {
  runId: 'blurb-run',
  projectPath,
  projectSession: { projectId: projectPath, leaseId: 'lease-blurb', projectPath },
  writingLanguage: 'zh-CN',
  uiLocale: 'zh-CN', interfaceLocale: shown('zh-CN'),
  data: {},
  cancelled: false,
}

function project(bookSynopsis: string) {
  return {
    id: projectPath,
    name: '雨夜列车',
    path: projectPath,
    sessionLease: 'lease-blurb',
    novelConfig: {
      genre: '悬疑', subGenre: '', targetAudience: '男性读者', totalChapters: 100, wordsPerChapter: 3000,
      plotStructure: 'three_act', narrativePOV: 'third_limited',
      coreOutline: '一个雨夜，列车停在了不该停的站。',
      worldSetting: '', goldenFinger: '', protagonistProfile: '', globalGuidance: '',
      writingStyle: '', referenceWorks: '',
      bookSynopsis,
    },
  }
}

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
  useProjectStore.setState({ saveProject: vi.fn(async () => true) } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useProjectStore.setState({ currentProject: null })
  useLLMStore.setState({ defaultModelId: originalDefaultModelId })
  useFakeModelStream.setState({ generateStream: originalGenerateStream })
})

describe('GenerateFieldCommand bookSynopsis', () => {
  it('writes the blurb into its own field and leaves the plot outline alone', async () => {
    useProjectStore.setState({ currentProject: project('') as never })
    modelReturns('列车在雨里停了四十分钟。\n\n程野下车，站台上没有人。')

    const result = await new GenerateFieldCommand('bookSynopsis').execute({ step: {}, context, callbacks } as never)

    expect(result).toContain('程野下车')
    const config = useProjectStore.getState().currentProject?.novelConfig
    expect(config?.bookSynopsis).toContain('程野下车')
    // 简介不是情节总大纲：synopsis 是另一条链路，这里连字段都没有。
    expect(config).not.toHaveProperty('synopsis')
    expect(config?.coreOutline).toBe('一个雨夜，列车停在了不该停的站。')
  })

  it('replaces an existing blurb instead of appending to it', async () => {
    useProjectStore.setState({ currentProject: project('旧简介：列车晚点，有人失踪。') as never })
    modelReturns('新简介：站台上只剩一盏灯。')

    await new GenerateFieldCommand('bookSynopsis').execute({ step: {}, context, callbacks } as never)

    const written = useProjectStore.getState().currentProject?.novelConfig.bookSynopsis ?? ''
    expect(written).toBe('新简介：站台上只剩一盏灯。')
    // 拼接会产生两段互不相干的简介，所以这里必须是替换。
    expect(written).not.toContain('旧简介')
    expect(callbacks.log).toHaveBeenCalledWith(expect.stringContaining('原有简介已被这次生成的替换'))
  })
})
