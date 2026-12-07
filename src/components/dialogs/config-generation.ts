import type { NovelConfig } from '../../shared/ipc-channels'
import { createConfigGenerationWorkflow } from '../../services/workflows/architecture-workflow'
import { routeModelId } from '../../services/model-routing'
import { useLocaleStore } from '../../stores/locale-store'
import { useProjectStore } from '../../stores/project-store'
import { useWorkflowStore, workflowResourceConflictMessage } from '../../stores/workflow-store'
import { toast } from '../ui/Toast'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import { pluralEn } from '../../shared/plural-en'
import { configText } from '../../shared/novel-config-ai-sources'
import { SHEET_FIELDS } from '../stage/setup/setup-fields'

type Text = (zh: string, en: string) => string

/**
 * 已有作者内容的长字段：AI 填充会保留原文并追加，开始前要让作者确认扩写。
 *
 * 标签直接读设定页的字段表（SHEET_FIELDS），不在这里另抄一份。
 * 原来这里手写了「世界观设定」，而设定页那一栏叫「世界观 · 骨架」——
 * 同一个输入框在两个地方两个名字，作者会以为说的是两件事。
 */
/**
 * 底部补全会**跳过**的字段（有作者内容时）。
 *
 * 用来在确认框里说明一句：「这两栏不会被补全，因为你已经写了」。
 * 否则作者点了补全、发现骨架没变，会以为功能失效。
 */
export function configFieldsSkippedByExpansion(config: Partial<NovelConfig> | undefined, text: Text): string[] {
  const sheetLabel = new Map(
    SHEET_FIELDS.map(field => [field.id as string, text(...field.name)]),
  )
  const labelled: [unknown, string][] = [
    [config?.coreOutline, text('核心大纲', 'Core outline')],
    [config?.worldSetting, sheetLabel.get('worldSetting') ?? text('世界观', 'World')],
  ]
  return labelled.filter(([value]) => configText(value).trim()).map(([, label]) => label)
}

export function configFieldsToExpand(config: Partial<NovelConfig> | undefined, text: Text): string[] {
  const sheetLabel = new Map(
    SHEET_FIELDS.map(field => [field.id as string, text(...field.name)]),
  )
  /*
   * 这个清单是给作者看的「下面这些会被 AI 追加」。
   *
   * 所以它必须与**实际会被追加的字段**完全一致。原来有三处不符：
   *
   *   worldSetting / coreOutline  列了，但它们是「声称只写骨架」的两栏，
   *                               被追加会灌成「骨架 + 完整版」混合文本。
   *                               现在把它们排除出补全（见下面注释）。
   *   subGenre                    列了，但它属于作者选择（AUTHOR_CHOICE_FIELDS），
   *                               合并时 AI 结果被整条丢弃，一字不补。
   *   supportingCharacters        没列，但它其实会被追加。
   */
  const labelled: [unknown, string][] = [
    [config?.goldenFinger, sheetLabel.get('goldenFinger') ?? text('金手指', 'Core hook')],
    [config?.protagonistProfile, sheetLabel.get('protagonistProfile') ?? text('主角人设', 'Protagonist')],
    [config?.supportingCharacters, sheetLabel.get('supportingCharacters') ?? text('配角与人设补充', 'Supporting cast')],
    [config?.globalGuidance, sheetLabel.get('globalGuidance') ?? text('全局写作要求', 'Global guidance')],
    [config?.writingStyle, sheetLabel.get('writingStyle') ?? text('文风', 'Writing style')],
    [config?.referenceWorks, sheetLabel.get('referenceWorks') ?? text('参考作品', 'References')],
  ]
  return labelled.filter(([value]) => configText(value).trim()).map(([, label]) => label)
}

/**
 * 「骨架」和「核心大纲」不进补全——它们不是「待补的内容」，是**作者的输入**。
 *
 * 为什么必须排除：
 *
 *   这两栏的字段说明写着「这里只写骨架，不用写全」，架构页拿它们当展开的起点。
 *   一旦底部「AI 补全」往里追加 AI 的完整版，它们就变成「骨架 + 完整版」的混合文本：
 *
 *     - 作者以为自己在维护输入，其实输入已被产物污染
 *     - 下一次架构又把这段混合文本当骨架去展开，越滚越长
 *     - 而界面标记写「AI 扩写」，字段名和说明都没变，作者看不出发生了什么
 *
 * 想让 AI 补这两栏，用字段旁的「AI 生成」——那是明确的替换语义，且会先确认。
 */
export const EXPANSION_EXCLUDED_FIELDS: readonly (keyof NovelConfig)[] = [
  'coreOutline',
  'worldSetting',
]

/**
 * 按创作脑洞与当前规模在后台启动 AI 填充配置。规划环节没有可用模型、与正在运行的任务冲突时不启动，返回 false。
 * 设定页的 AI 补全与单项生成用它。
 */
export function startConfigGeneration({ idea, projectSession, onGenerated }: {
  idea: string
  projectSession: ProjectSessionContext
  onGenerated: (config: Partial<NovelConfig>) => void
}): boolean {
  const text = useLocaleStore.getState().text
  const { addLog, startWorkflow } = useWorkflowStore.getState()
  if (!routeModelId('generate-global-config')) {
    addLog('error', text('请先在设置中配置 AI 模型', 'Configure an AI model in Settings first.'))
    return false
  }
  const config = useProjectStore.getState().currentProject?.novelConfig
  const totalChapters = config?.totalChapters || 100
  const wordsPerChapter = config?.wordsPerChapter || 3000
  const workflow = createConfigGenerationWorkflow({
    projectPath: projectSession.projectPath,
    projectSession,
    idea,
    totalChapters,
    wordsPerChapter,
    onGenerated,
  })
  const conflict = useWorkflowStore.getState().getResourceConflict(workflow)
  if (conflict) {
    toast.warning(workflowResourceConflictMessage(useLocaleStore.getState().locale, conflict.title))
    return false
  }
  toast.info(text('正在根据脑洞生成小说配置...', 'Generating novel configuration from your idea...'))
  addLog('info', text(`正在根据创作脑洞生成小说配置（规模：${totalChapters} 章 / ${wordsPerChapter} 字/章）...`, `Generating novel configuration (${totalChapters} ${pluralEn(totalChapters, 'chapter')} / ${wordsPerChapter} ${pluralEn(wordsPerChapter, 'word')} per chapter)...`))
  // 后台执行 LLM 调用，由 WorkflowEngine 接管并显示运行状态。
  void startWorkflow(workflow)
  return true
}
