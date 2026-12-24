import { promptLanguageText } from '../../prompt-language'
import type { PlanningMaterial } from '../../knowledge-service'
import {
  buildSettingMaterialExtractionPrompt,
  joinSettingMaterialsForPrompt,
  parseExtractedSettingFields,
  type ExtractedSettingFields,
} from '../../../shared/setting-material-parser'
import { projectSessionContextFromProject, sameProjectSessionContext } from '../../../shared/project-session-context'
import { useProjectStore } from '../../../stores/project-store'
import { GenerationAttemptError, TerminalProviderFailureError } from '../../generation/generation-harness'
import {
  requireWorkflowProjectSession,
  workflowUiText,
  workflowWritingLanguage,
} from '../workflow-project-session'
import {
  BaseWorkflowCommand,
  type CommandExecuteParams,
  type WorkflowGenerationRuntimeDependencies,
} from './base-command'

export class ExtractSettingMaterialFieldsCommand extends BaseWorkflowCommand<ExtractedSettingFields> {
  constructor(
    private readonly materials: readonly PlanningMaterial[],
    generationDependencies?: WorkflowGenerationRuntimeDependencies,
    private readonly maxInputChars?: number,
  ) {
    super(generationDependencies)
  }

  async execute(params: CommandExecuteParams): Promise<ExtractedSettingFields> {
    return this.executeWithGenerationRuntime('structured', params, () => this.executeWithinGeneration(params), {
      operation: 'generate-field:core-outline',
      promptKeys: ['generate_novel_config_field'],
      skillStages: ['planning'],
      output: 'structured-data',
      authorInputs: this.materials.map((material, index) => ({
        id: `setting-material:${index}`,
        text: JSON.stringify({ fileName: material.fileName, text: material.text }),
      })),
    })
  }

  private async executeWithinGeneration({ context, callbacks }: CommandExecuteParams): Promise<ExtractedSettingFields> {
    const projectSession = requireWorkflowProjectSession(context)
    const writingLanguage = workflowWritingLanguage(context)
    const text = (zhCNText: string, enUSText: string) => workflowUiText(context, zhCNText, enUSText)
    if (!sameProjectSessionContext(
      projectSession,
      projectSessionContextFromProject(useProjectStore.getState().currentProject),
    )) {
      throw new Error(text('当前项目已切换，设定提取已停止', 'The project changed, so setting extraction stopped.'))
    }

    const joined = joinSettingMaterialsForPrompt(this.materials, this.maxInputChars)
    if (!joined) {
      return {}
    }

    callbacks.log(text('正在从资料中提取设定与架构字段...', 'Extracting setup and architecture fields from materials...'))
    callbacks.setProgress(25)

    const { system, user } = buildSettingMaterialExtractionPrompt(joined, writingLanguage)
    const completion = await this.callLLMResult(
      user,
      system,
      callbacks,
      {
        responseFormat: { type: 'json_object' },
        purpose: 'generate-field:core-outline',
        reasoningStage: 'planning',
      },
      context,
    )
    this.assertNotCancelled(context)
    if (completion.finishReason !== 'stop') {
      throw this.createIncompleteCompletionError(context, completion.finishReason, completion.receipt)
    }

    try {
      const fields = parseExtractedSettingFields(completion.content)
      callbacks.setProgress(100)
      return fields
    } catch {
      const repairPrompt = promptLanguageText(
        writingLanguage,
        `下面这段本应是 JSON 对象的提取结果格式损坏，请直接输出修复后的单个合法 JSON 对象（禁止 Markdown 代码围栏与解释）：\n\n${completion.content}`,
        `The extracted payload below should be a single valid JSON object. Output only the repaired JSON object with no Markdown fence or commentary:\n\n${completion.content}`,
      )
      const repaired = await this.callLLMResult(
        repairPrompt,
        system,
        callbacks,
        {
          responseFormat: { type: 'json_object' },
          purpose: 'generate-field:core-outline',
          reasoningStage: 'planning',
        },
        context,
      )
      this.assertNotCancelled(context)
      if (repaired.finishReason !== 'stop') {
        throw this.createIncompleteCompletionError(context, repaired.finishReason, repaired.receipt)
      }
      try {
        const fields = parseExtractedSettingFields(repaired.content)
        callbacks.setProgress(100)
        return fields
      } catch (error) {
        if (error instanceof TerminalProviderFailureError || error instanceof GenerationAttemptError) throw error
        throw new Error(text(
          'AI 未返回有效的设定 JSON 结构，请重试或拆分资料后再次提取。',
          'The AI did not return a valid settings JSON object. Retry or split the materials.',
        ))
      }
    }
  }
}
