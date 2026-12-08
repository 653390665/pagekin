/**
 * start_workflow — 触发创作工作流
 */
import { buildAgentTool, createToolArtifact } from '../tool-registry'
import { launchCreativeWorkflow, type CreativeIntent } from '../../workflows/creative-workflow-launcher'
import { assertAgentToolActive, requireAgentProject, agentToolErrorDetail } from './project-context'
import { DEFAULT_WRITING_LANGUAGE, writingLanguageText } from '../../../shared/writing-language'
import { APP_BRAND } from '../../../shared/brand'
import { containsHan } from '../../../i18n/app-errors'

export const startWorkflowTool = buildAgentTool({
  name: 'start_workflow',
  description: `触发${APP_BRAND.zhName}的创作工作流。当前支持生成架构（generate_architecture）、生成蓝图（generate_blueprint）和生成草稿（generate_draft）。这将在 AI 输出面板中执行对应的多步骤创作流程。`,
  descriptionEn: `Start a ${APP_BRAND.enName} creative workflow for architecture generation (generate_architecture), blueprint generation (generate_blueprint), or chapter drafting (generate_draft).`,
  source: 'builtin',
  inputSchema: {
    type: 'object',
    properties: {
      workflow: {
        type: 'string',
        description: '工作流类型',
        descriptionEn: 'Workflow type',
        enum: ['generate_architecture', 'generate_blueprint', 'generate_draft'],
      },
      chapter_number: {
        type: 'number',
        description: '章节号（generate_draft 必填）',
        descriptionEn: 'Chapter number, required for generate_draft',
      },
      start_chapter: { type: 'integer', description: '规划起始章号，默认 1', descriptionEn: 'First planning chapter; defaults to 1' },
      chapter_count: { type: 'integer', description: '本次规划章数，默认 5，最多 10', descriptionEn: 'Planning chapters for this action; defaults to 5, at most 10' },
      target_units: { type: 'integer', description: '每章规划叙述目标，默认 600 字；实际完整输出可超过目标', descriptionEn: 'Per-chapter planning target; defaults to 600 words. Longer complete output is accepted' },
    },
    required: ['workflow'],
  },
  requiresConfirmation: true,
  isReadOnly: false,
  execute: async (args, context) => {
    const writingLanguage = context?.writingLanguage ?? DEFAULT_WRITING_LANGUAGE
    const text = (zhCN: string, enUS: string) => writingLanguageText(writingLanguage, zhCN, enUS)
    const workflow = args.workflow as string
    const chapterNumber = args.chapter_number as number | undefined

    if (!workflow) {
      return { success: false, content: '', error: text('缺少 workflow 参数', 'The workflow argument is required') }
    }
    const workflowNames: Record<string, readonly [string, string]> = {
      generate_draft: ['写稿', 'draft'],
      review: ['审稿', 'review'],
      refine: ['修稿', 'refinement'],
      finalize: ['定稿', 'finalization'],
      generate_blueprint: ['生成蓝图', 'blueprint generation'],
      generate_architecture: ['生成架构', 'architecture generation'],
    }
    const workflowName = workflowNames[workflow]
    const displayName = workflowName ? text(...workflowName) : workflow
    const chapterInfo = chapterNumber !== undefined
      ? text(`（第 ${chapterNumber} 章）`, ` (Chapter ${chapterNumber})`)
      : ''

    const supportedWorkflows = ['generate_architecture', 'generate_blueprint', 'generate_draft']
    if (!supportedWorkflows.includes(workflow)) {
      const legacyDraftRequired = ['review', 'refine', 'finalize'].includes(workflow)
      return {
        success: false,
        content: '',
        error: legacyDraftRequired
          ? text(
            `${displayName}${chapterInfo}需要明确的草稿身份，暂不支持通过对话直接启动，请在章节编辑器中操作。`,
            `Could not start the ${displayName}${chapterInfo} workflow.`,
          )
          : text(
            `不支持的工作流：${workflow}。仅支持 generate_architecture、generate_blueprint、generate_draft。`,
            `Unsupported workflow "${workflow}". Allowed values: generate_architecture, generate_blueprint, generate_draft.`,
          ),
      }
    }
    const { project, projectSession } = requireAgentProject(context)
    const projectPath = project.path
    const generationModelId = context?.selectedModelId?.trim() || undefined

    // 需要章节号的工作流
    if (workflow === 'generate_draft' && chapterNumber === undefined) {
      return {
        success: false,
        content: '',
        error: text(
          `${workflow} 工作流需要指定 chapter_number 参数`,
          `The ${workflow} workflow requires a chapter_number argument`,
        ),
      }
    }

    try {
      assertAgentToolActive(context)
      if (!context?.agentToolAction) throw new Error(text('缺少主进程签发的工具动作，工作流未启动。', 'The main-issued tool action is missing; the workflow was not started.'))
      const receipt = await launchCreativeWorkflow({
        workflow,
        ...(chapterNumber === undefined ? {} : { chapterNumber }),
      } as CreativeIntent, projectSession, {
        generationModelId,
        ...(context?.agentToolAction ? { agentToolAction: context.agentToolAction } : {}),
        assertActive: () => assertAgentToolActive(context),
        onRegistered: context?.markSideEffectStarted,
      })

      return {
        success: true,
        content: text(
          `已启动「${displayName}${chapterInfo}」工作流（运行 ID：${receipt.runId}，状态：${receipt.status}）。`,
          `Started the ${displayName}${chapterInfo} workflow (run ID: ${receipt.runId}; status: ${receipt.status}).`,
        ),
        artifacts: [createToolArtifact({
          type: 'workflow_started',
          name: `${displayName}${chapterInfo}`,
          projectPath,
          projectSession,
          runId: receipt.runId,
          status: receipt.status,
        })],
      }
    } catch (error) {
      const detail = agentToolErrorDetail(context, error)
      return {
        success: false,
        content: '',
        error: !detail || (writingLanguage === 'en-US' && containsHan(detail))
          ? text(`启动「${displayName}${chapterInfo}」工作流失败。`, `Could not start the ${displayName}${chapterInfo} workflow.`)
          : detail,
      }
    }
  },
})
