import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectStore } from '../stores/project-store'
import type { StepCallbacks, WorkflowContext } from '../stores/workflow-store'
import { GenerateFieldCommand as RuntimeGenerateFieldCommand } from '../services/workflows/commands/generate-field.command'
import { workflowRuntimeDependencies } from '../services/workflows/commands/__tests__/workflow-generation-runtime.fixture'
import { shown } from '../i18n/__tests__/shown-locale'

/**
 * 守「生成配角时，旧配角档案不能被当成要沿用的已有事实」。
 *
 * 现场：`buildContext` 把 `supportingCharacters` 和类型、世界观一样
 * 列进「已有配置」。而生成配角这一步，这一格**既是上下文又是写入目标**。
 *
 * 模型读到「已有配置里有柳三娘、赵九」，就以为配角已经写好了：
 * 要么原样抄一遍，要么只补一两个凑数。
 *
 * 实测（同一份配角 Skill、同一份设定，各跑两轮）：
 *   上下文里没有旧档案     → 6 人 / 5 人，全是新角色
 *   以「已有配置」形式给出  → 5 人 / 2 人，且两人都是原样重复
 *   给出但标明「不要重复」  → 6 人 / 3 人，全是新角色
 *
 * 所以生成配角时旧档案要单独成节、标题写明「已经写好，请写新的」；
 * 其余字段（尤其是生成主角时）仍然要能看到配角，关系才咬得合。
 */

class GenerateFieldCommand extends RuntimeGenerateFieldCommand {
  constructor(...args: ConstructorParameters<typeof RuntimeGenerateFieldCommand>) {
    super(args[0], workflowRuntimeDependencies)
  }
}

const projectPath = 'C:\\novels\\supporting-context'
const callbacks: StepCallbacks = {
  log: vi.fn(),
  setProgress: vi.fn(),
  appendText: vi.fn(),
}

const OLD_CAST = '柳三娘，四十三岁，镇口酒肆的老板娘。'

function project() {
  return {
    id: projectPath,
    name: projectPath,
    path: projectPath,
    sessionLease: 'lease-A',
    novelConfig: {
      genre: '悬疑',
      coreOutline: '边镇孤儿追查养父之死。',
      supportingCharacters: OLD_CAST,
      protagonistProfile: '秦照野，二十一岁，镇上打杂的孤儿。',
    },
  }
}

function context(): WorkflowContext {
  return {
    runId: 'supporting-context-run',
    projectPath,
    projectSession: { projectId: projectPath, leaseId: 'lease-A', projectPath },
    writingLanguage: 'zh-CN',
    uiLocale: 'zh-CN',
    interfaceLocale: shown('zh-CN'),
    generationModelId: 'test-model',
    data: {},
    cancelled: false,
  } as WorkflowContext
}

async function promptFor(fieldKey: ConstructorParameters<typeof GenerateFieldCommand>[0]): Promise<string> {
  const command = new GenerateFieldCommand(fieldKey)
  const callLlm = vi.spyOn(
    command as unknown as { callLLM: (...args: unknown[]) => Promise<string> },
    'callLLM',
  ).mockResolvedValue('生成结果')
  await command.execute({ step: {}, context: context(), callbacks })
  return String(callLlm.mock.calls[0]?.[0] ?? '')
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
  useProjectStore.setState({ currentProject: project() as never })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useProjectStore.setState({ currentProject: null })
})

describe('生成配角时，旧档案是「已存在」不是「已有配置」', () => {
  it('旧档案不能出现在「已有配置」列表里（会被当成要沿用的事实）', async () => {
    const prompt = await promptFor('supportingCharacters')
    const configSection = prompt.split('【已经写好的配角')[0]
    expect(configSection).not.toContain('配角与人设补充:')
    // 但仍然要看得到旧档案——否则模型会造出和旧角色重名/撞设定的人
    expect(prompt).toContain(OLD_CAST)
  })

  it('旧档案单独成节，标题明确要求写新角色', async () => {
    const prompt = await promptFor('supportingCharacters')
    expect(prompt).toContain('已经写好的配角')
    expect(prompt).toContain('不要重复')
    expect(prompt).toContain('请写新的角色')
  })

  it('旧档案在提示里只出现一次（不能两处都放，等于加强「沿用」暗示）', async () => {
    const prompt = await promptFor('supportingCharacters')
    const occurrences = prompt.split(OLD_CAST).length - 1
    expect(occurrences).toBe(1)
  })

  it('生成主角时仍然能看到配角档案（关系要咬合）', async () => {
    const prompt = await promptFor('protagonistProfile')
    expect(prompt).toContain('配角与人设补充:')
    expect(prompt).toContain(OLD_CAST)
    // 主角那一步不该出现「已存在、请写新的」这种配角专用措辞
    expect(prompt).not.toContain('已经写好的配角')
  })

  it('没有旧配角时不多出一个空小节', async () => {
    useProjectStore.setState({
      currentProject: { ...project(), novelConfig: { ...project().novelConfig, supportingCharacters: '' } } as never,
    })
    const prompt = await promptFor('supportingCharacters')
    expect(prompt).not.toContain('已经写好的配角')
  })
})
