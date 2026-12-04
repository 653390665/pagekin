import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectStore } from '../stores/project-store'
import type { StepCallbacks, WorkflowContext } from '../stores/workflow-store'
import { GenerateFieldCommand as RuntimeGenerateFieldCommand } from '../services/workflows/commands/generate-field.command'
import type { FrozenWritingSkill } from '../services/agent/writing-skill-bindings'
import { workflowRuntimeDependencies } from '../services/workflows/commands/__tests__/workflow-generation-runtime.fixture'
import { shown } from '../i18n/__tests__/shown-locale'

/**
 * 绑了方法档时，代码里的字段清单必须让位。
 *
 * 现场：`asset-xfj-setting-cast-mode-main` 要求 12 栏档案、数量按用户指定；
 * 而 `fieldRequirements` 硬写「外在形象、真实个性……6 项」和「2–4 位各写一段」。
 * 代码这几句是硬性要求，模型只交付这几项就算完成任务——Skill 里剩下的栏位整片丢掉。
 *
 * 所以这里守三条：
 *   1. 绑了 Skill，清单不再出现（内容交给 Skill 说得更细的那套）；
 *   2. 绑了 Skill，数量与量词不再写死（「2–4 位」「一段」会让模型写短）；
 *   3. 没绑 Skill，兜底清单必须还在（不能把兜底一起删掉）。
 */

// callLLM 被 spy 掉，但运行时仍要先建出来：换掉真实 provider 依赖，测试才能只关心拼出来的 prompt。
class GenerateFieldCommand extends RuntimeGenerateFieldCommand {
  constructor(...args: ConstructorParameters<typeof RuntimeGenerateFieldCommand>) {
    super(args[0], workflowRuntimeDependencies)
  }
}

const projectPath = 'C:\\novels\\field-requirements'
const callbacks: StepCallbacks = {
  log: vi.fn(),
  setProgress: vi.fn(),
  appendText: vi.fn(),
}

function project() {
  return {
    id: projectPath,
    name: projectPath,
    path: projectPath,
    sessionLease: 'lease-A',
    novelConfig: { genre: '玄幻' },
  }
}

const castSkill = (appliesTo: readonly string[]): FrozenWritingSkill => ({
  skillId: 'user:cast-mode-main',
  name: '主角/重要配角详档',
  stage: 'planning',
  kind: 'guidance',
  source: 'user',
  writingLanguage: 'zh-CN',
  content: '十二栏档案，默认每次一个角色。',
  utf8Bytes: 60,
  appliesTo,
})

function contextWith(slotKey?: string, bound: FrozenWritingSkill = castSkill([])): WorkflowContext {
  return {
    runId: 'field-requirements-run',
    projectPath,
    projectSession: { projectId: projectPath, leaseId: 'lease-A', projectPath },
    writingLanguage: 'zh-CN',
    uiLocale: 'zh-CN',
    interfaceLocale: shown('zh-CN'),
    // 这条路要在没有真实 provider 的情况下走到 callLLM，模型 id 必须显式给出。
    generationModelId: 'test-model',
    ...(slotKey ? { writingSkills: { [slotKey]: { guidance: bound } } } : {}),
    data: {},
    cancelled: false,
  } as WorkflowContext
}

/** 抓这一次字段生成真正发出去的 prompt。 */
async function promptFor(
  fieldKey: ConstructorParameters<typeof GenerateFieldCommand>[0],
  context: WorkflowContext,
): Promise<string> {
  const command = new GenerateFieldCommand(fieldKey)
  const callLlm = vi.spyOn(
    command as unknown as { callLLM: (...args: unknown[]) => Promise<string> },
    'callLLM',
  ).mockResolvedValue('生成结果')
  await command.execute({ step: {}, context, callbacks })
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

describe('绑了方法档：字段清单让位', () => {
  it('主角人设不再带着代码那 6 项清单', async () => {
    const prompt = await promptFor(
      'protagonistProfile',
      contextWith('generate-field-protagonist-profile', castSkill(['generate-field-protagonist-profile'])),
    )
    expect(prompt).not.toContain('外在形象、真实个性、反差弱点')
    expect(prompt).not.toContain('成长弧起点和方向')
    // 落点边界仍要在：让的是「写哪几栏」，不是「这一格写谁」。
    expect(prompt).toContain('只写主角本人')
  })

  it('配角不再写死 2–4 位，也不用「段」暗示可以写短', async () => {
    const prompt = await promptFor(
      'supportingCharacters',
      contextWith('generate-field-supporting-characters', castSkill(['generate-field-supporting-characters'])),
    )
    expect(prompt).not.toContain('2–4 位')
    expect(prompt).not.toMatch(/各写一段/)
    expect(prompt).not.toContain('身份、性格、与主角的关系')
    // 数量交给 Skill：提示词里必须明说，模型才不会自己按旧习惯截成两三个。
    expect(prompt).toContain('以 Skill 为准')
    expect(prompt).toContain('不要重复主角人设')
  })

  it('其它字段一样让位：世界观 / 金手指 / 文风的清单都不再出现', async () => {
    const cases = [
      ['worldSetting', 'generate-field-world-setting', '每项设定都应能制造具体冲突'],
      ['goldenFinger', 'generate-field-golden-finger', '与万能能力'],
      ['writingStyle', 'generate-field-writing-style', '涵盖节奏、场景切换、描写密度'],
    ] as const
    for (const [field, purpose, dropped] of cases) {
      const prompt = await promptFor(field, contextWith(purpose, castSkill([purpose])))
      expect(prompt, `${field} 仍在用代码的内容清单`).not.toContain(dropped)
    }
  })

  it('bookTitle / bookSynopsis 的平台形状不让位：解析与展示依赖它', async () => {
    const title = await promptFor('bookTitle', contextWith('generate-field-book-title', castSkill(['generate-field-book-title'])))
    expect(title).toContain('5 个可用的书名候选')
    const synopsis = await promptFor('bookSynopsis', contextWith('generate-field-book-synopsis', castSkill(['generate-field-book-synopsis'])))
    expect(synopsis).toContain('180–260 字')
  })
})

describe('没绑方法档：兜底清单仍然在', () => {
  it('未绑定任何 Skill 时，主角 6 项与配角 2–4 位都保留', async () => {
    const protagonist = await promptFor('protagonistProfile', contextWith())
    expect(protagonist).toContain('外在形象、真实个性、反差弱点')
    expect(protagonist).toContain('成长弧起点和方向')

    const supporting = await promptFor('supportingCharacters', contextWith())
    expect(supporting).toContain('2–4 位')
    expect(supporting).toContain('身份、性格、与主角的关系')
  })

  it('绑在别的注入点、声明不覆盖这一步时，仍按未绑定处理（兜底不能丢）', async () => {
    // 复制真实故障：提示词以为要让位、注入其实按 applies_to 跳过了，
    // 字段就会变成只有边界、没有内容要求的半句话。
    const prompt = await promptFor(
      'supportingCharacters',
      contextWith('generate-field-supporting-characters', castSkill(['generate-field-protagonist-profile'])),
    )
    expect(prompt).toContain('2–4 位')
    expect(prompt).toContain('身份、性格、与主角的关系')
  })
})
