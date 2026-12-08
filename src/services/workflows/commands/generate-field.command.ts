import { BaseWorkflowCommand, CommandExecuteParams, boundGuidanceName, type WorkflowGenerationRuntimeDependencies } from './base-command'
import { useProjectStore } from '../../../stores/project-store'
import type { NovelConfig, ProjectData } from '../../../shared/ipc-channels'
import {
  projectSessionContextFromProject,
  sameProjectSessionContext,
} from '../../../shared/project-session-context'
import { requireWorkflowProjectSession } from '../workflow-project-session'
import { workflowUiText, workflowWritingLanguage } from '../workflow-project-session'
import { composePromptSystemRole, resolvePromptTemplate, renderPrompt } from '../../prompt-templates'
import { promptLanguageText } from '../../prompt-language'
import type { WritingLanguage } from '../../../shared/writing-language'
import type { GenerationOperation } from '../../../shared/model-stage-routing'
import { GenerationAttemptError, PromptBudgetExceededError, TerminalProviderFailureError } from '../../generation/generation-harness'
import { BoundedCompletionFailure } from '../bounded-completion'
import { isWorkflowCancellation } from '../workflow-cancellation'
import {
  GENERATED_GLOBAL_GUIDANCE_MAX_CHARS,
  GENERATED_GLOBAL_GUIDANCE_MAX_RULES,
  GENERATED_GLOBAL_GUIDANCE_MIN_RULES,
  REPLACE_FIELDS,
  isGeneratedGlobalGuidanceValid,
  preserveAuthorText,
} from '../novel-config-expansion'
import { configText, recordAiSources } from '../../../shared/novel-config-ai-sources'
import { parseBookTitleCandidates } from '../../../shared/book-title'

/**
 * 支持的单字段生成 Key
 * 每个 key 对应 NovelConfig 中的一个文本字段
 */
export type GeneratableField =
  | 'coreOutline'
  | 'worldSetting'
  | 'goldenFinger'
  | 'protagonistProfile'
  /** 配角/反派/系统的完整档案（十几栏），与 protagonistProfile 同类的自由文本。 */
  | 'supportingCharacters'
  | 'globalGuidance'
  | 'writingStyle'
  /**
   * 书名。落在 `ProjectData.name`（库里的 project_core.project_name），不是 NovelConfig 字段，
   * 所以提交路径与其余字段不同（见 executeWithinGeneration 的分支）。
   */
  | 'bookTitle'
  /**
   * 作品简介。落点是 project_core.book_synopsis，走 NovelConfig 通道，
   * 与 synopsis（情节总大纲）互不相干。
   */
  | 'bookSynopsis'

type FieldGenerationInput = Pick<ProjectData, 'name' | 'novelConfig' | 'aiSources'>

/**
 * 这次字段生成想要什么。
 *
 * `fill`（默认）= 按作者已有的设定把这一格补出来。
 * `brainstorm`  = 作者还没有想法，先给出几个可选方向。
 *
 * ## 为什么要区分
 *
 * 「核心大纲」这一格原来只有 `fill`：AI 按「已有配置」写。
 * 而作者真正卡住的时刻是**还没有任何想法**——那时点「AI 生成」，
 * 模型只能从类型和篇幅里编，编出来的东西既不基于作者意图，也不该被当成定稿。
 *
 * 更关键的是链路顺序：脑洞类 Skill 绑在架构页「故事前提」（`generate-core-seed`），
 * 而进入架构页需要预设 `guardArchitectureGeneration` 通过，
 * 那个守卫要求核心大纲 / 主角人设 / 世界观至少有一项非空。
 * 于是「我完全没想法」的作者走不进链路，脑洞能力在他最需要时不可用。
 *
 * 把 `brainstorm` 放回设定页第一格，作者的起点才是对的：
 * 不知道写什么 → 让 AI 给几个方向 → 选中一个 → 成为核心大纲 → 往上走。
 */
export type FieldGenerationIntent = 'fill' | 'brainstorm'

const FIELD_OPERATIONS = {
  coreOutline: 'generate-field:core-outline',
  worldSetting: 'generate-field:world-setting',
  goldenFinger: 'generate-field:golden-finger',
  protagonistProfile: 'generate-field:protagonist-profile',
  supportingCharacters: 'generate-field:supporting-characters',
  globalGuidance: 'generate-field:global-guidance',
  writingStyle: 'generate-field:writing-style',
  bookTitle: 'generate-field:book-title',
  bookSynopsis: 'generate-field:book-synopsis',
} as const satisfies Record<GeneratableField, GenerationOperation>

const FIELD_LABELS: Record<GeneratableField, readonly [string, string]> = {
  coreOutline: ['核心大纲', 'Core outline'],
  worldSetting: ['世界观设定', 'World setting'],
  goldenFinger: ['金手指/核心卖点', 'Special advantage / core story engine'],
  protagonistProfile: ['主角人设', 'Protagonist profile'],
  supportingCharacters: ['配角与人设补充', 'Supporting cast'],  globalGuidance: ['全局写作要求', 'Global writing guidance'],
  writingStyle: ['文风配置', 'Writing-style guide'],
  bookTitle: ['书名', 'Book title'],
  bookSynopsis: ['作品简介', 'Book blurb'],
}

/**
 * 单字段 AI 生成命令
 * 根据已有的 NovelConfig 上下文，只生成指定字段的内容
 */
export class GenerateFieldCommand extends BaseWorkflowCommand<string> {
  constructor(
    private fieldKey: GeneratableField,
    generationDependencies?: WorkflowGenerationRuntimeDependencies,
    /** 缺省 `fill`：按已有设定补全这一格。 */
    private readonly intent: FieldGenerationIntent = 'fill',
  ) {
    super(generationDependencies)
  }

  async execute(params: CommandExecuteParams): Promise<string> {
    const currentProject = useProjectStore.getState().currentProject
    if (!currentProject) throw new Error(workflowUiText(params.context, '当前项目已切换，字段生成已停止', 'The current project changed, so field generation stopped.'))
    const expectedInput: FieldGenerationInput = structuredClone({
      name: currentProject.name,
      novelConfig: currentProject.novelConfig,
      aiSources: currentProject.aiSources,
    })
    return this.executeWithGenerationRuntime('text', params, () => this.executeWithinGeneration(params, expectedInput), {
      authorInputs: [{ id: 'field:author-config', text: JSON.stringify(expectedInput.novelConfig) }],
      operation: FIELD_OPERATIONS[this.fieldKey], promptKeys: ['generate_novel_config_field'], skillStages: ['planning'], output: 'visible-text',
    })
  }

  private async executeWithinGeneration({ context, callbacks }: CommandExecuteParams, expectedInput: FieldGenerationInput): Promise<string> {
    const projectSession = requireWorkflowProjectSession(context)
    const project = useProjectStore.getState().currentProject
    if (
      !project
      || !sameProjectSessionContext(
        projectSession,
        projectSessionContextFromProject(project),
      )
    ) {
      throw new Error(workflowUiText(
        context,
        '当前项目已切换，字段生成已停止',
        'The current project changed, so field generation stopped.',
      ))
    }

    const expectedConfig = expectedInput.novelConfig
    const config = expectedConfig
    const writingLanguage = workflowWritingLanguage(context)
    const labelPair = FIELD_LABELS[this.fieldKey]
    const label = workflowUiText(context, labelPair[0], labelPair[1])

    callbacks.log(workflowUiText(context, `正在为「${label}」生成内容...`, `Generating “${label}”...`))

    // 构建上下文摘要（已填写的字段作为参考）
    const contextSummary = this.buildContext(expectedInput, writingLanguage)
    // 这一步的真实 purpose，注入和「要不要让出内容清单」都按它判，两处不能各写一份。
    const purpose = `generate-field-${this.fieldKey.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`
    /*
     * 绑了方法档就让出内容清单：Skill 对「写哪几栏」说得比代码细，
     * 而代码这几句是硬性要求，模型只交付这几项就算完成任务。
     * 判据与注入一致（base-command 的 boundGuidanceName 走同一套 appliesTo），
     * 否则会出现「提示词以为要让位、实际什么都没注入」。
     */
    const guidanceSkillName = boundGuidanceName(context, purpose)
    // 构建针对性 prompt
    const template = await resolvePromptTemplate(
      'generate_novel_config_field',
      projectSession,
      writingLanguage,
    )
    if (!template) throw new Error(workflowUiText(context, '未找到字段生成提示词', 'Field-generation prompt is unavailable'))
    const prompt = renderPrompt(template, {
      existing_config: contextSummary,
      field_label: promptLanguageText(writingLanguage, labelPair[0], labelPair[1]),
      field_requirements: this.intent === 'brainstorm'
        ? this.brainstormRequirements(writingLanguage)
        : this.fieldRequirements(config, writingLanguage, Boolean(guidanceSkillName)),
    }, writingLanguage)
    const systemPrompt = composePromptSystemRole(template, writingLanguage)

    const requestFieldCompletion = async (requestPrompt: string, requestPurpose: string): Promise<string> => {
      try {
        return await this.callLLM(
          requestPrompt,
          systemPrompt,
          callbacks,
          { purpose: requestPurpose, reasoningStage: 'planning', writingSkill: true },
          context,
        )
      } catch (error) {
        if (isWorkflowCancellation(error)) this.assertNotCancelled(context)
        if (error instanceof BoundedCompletionFailure || error instanceof PromptBudgetExceededError
          || error instanceof TerminalProviderFailureError) {
          throw error
        }
        const safeMessage = workflowUiText(
          context,
          '字段生成失败，请重试。',
          'Field generation failed. Please try again.',
        )
        if (error instanceof GenerationAttemptError) {
          const code = error.code === 'CANCELLED'
            || error.code === 'DEADLINE_EXHAUSTED'
            || error.code === 'PROVIDER_REQUEST_FAILED'
            ? error.code
            : 'PROVIDER_REQUEST_FAILED'
          throw new GenerationAttemptError(code, safeMessage, error.receipt)
        }
        throw new Error(safeMessage)
      }
    }
    let result = await requestFieldCompletion(prompt, purpose)
    this.assertNotCancelled(context)
    let cleanResult = this.stripThinkingTags(result).trim()

    // 书名不是 NovelConfig 字段，落点是 ProjectData.name：清洗出候选、取第一个，走 project:save。
    if (this.fieldKey === 'bookTitle') {
      return this.saveBookTitle(cleanResult, context, projectSession, expectedInput, callbacks)
    }

    if (!cleanResult && this.fieldKey !== 'globalGuidance') {
      callbacks.log(workflowUiText(context, `「${label}」生成返回空结果`, `Generation returned no content for “${label}”.`))
      return ''
    }
    if (this.fieldKey === 'globalGuidance' && !isGeneratedGlobalGuidanceValid(cleanResult)) {
      callbacks.log(workflowUiText(
        context,
        '首轮全局写作要求不符合 4–8 条简短规则合同，正在执行唯一一次字段级完整替代。',
        'The first global-guidance candidate did not satisfy the 4–8 short-rule contract; requesting the single field-level replacement.',
      ))
      result = await requestFieldCompletion(
        `${prompt}\n\n${promptLanguageText(
          writingLanguage,
          `【纠正规则】上一轮候选无效且已丢弃。只重新生成“全局写作要求”字段：${GENERATED_GLOBAL_GUIDANCE_MIN_RULES}–${GENERATED_GLOBAL_GUIDANCE_MAX_RULES} 条，每条独占一行，总计不超过 ${GENERATED_GLOBAL_GUIDANCE_MAX_CHARS} 字符。只输出规则正文，不要标题、解释、Markdown 或逐章大纲。`,
          `[Correction contract] The previous candidate was invalid and discarded. Regenerate only the Global writing guidance field: ${GENERATED_GLOBAL_GUIDANCE_MIN_RULES}–${GENERATED_GLOBAL_GUIDANCE_MAX_RULES} rules, one rule per line, within ${GENERATED_GLOBAL_GUIDANCE_MAX_CHARS} characters total. Output only the rules, with no title, explanation, Markdown, or chapter-by-chapter outline.`,
        )}`,
        'generate-field-global-guidance-replacement',
      )
      this.assertNotCancelled(context)
      cleanResult = this.stripThinkingTags(result).trim()
      if (!isGeneratedGlobalGuidanceValid(cleanResult)) {
        throw new Error(workflowUiText(
          context,
          `全局写作要求仍不符合 ${GENERATED_GLOBAL_GUIDANCE_MIN_RULES}–${GENERATED_GLOBAL_GUIDANCE_MAX_RULES} 条且不超过 ${GENERATED_GLOBAL_GUIDANCE_MAX_CHARS} 字符的合同，结果未保存。`,
          `The global writing guidance still does not satisfy the ${GENERATED_GLOBAL_GUIDANCE_MIN_RULES}–${GENERATED_GLOBAL_GUIDANCE_MAX_RULES}-rule, ${GENERATED_GLOBAL_GUIDANCE_MAX_CHARS}-character contract, so it was not saved.`,
        ))
      }
    }

    // LLM 返回后再次核对冻结项目，禁止把旧项目上下文写入后来切换的项目。
    let projectState = useProjectStore.getState()
    if (!sameProjectSessionContext(
      projectSession,
      projectSessionContextFromProject(projectState.currentProject),
    )) {
      throw new Error(workflowUiText(
        context,
        '当前项目已切换，字段生成结果未保存',
        'The current project changed, so the generated field was not saved.',
      ))
    }

    // updateNovelConfig 是同步操作，此处检查与修改之间不会让出事件循环。
    this.assertNotCancelled(context)
    // 脑洞方向仅作为预览候选返回给作者挑选，不直接覆写项目配置。
    if (this.intent === 'brainstorm') {
      callbacks.log(workflowUiText(
        context,
        `「${label}」已生成候选方向，请挑选确认后再写入`,
        `Generated brainstorm directions for “${label}”; pick one to apply.`,
      ))
      return cleanResult
    }
    const { updateNovelConfig, setAiSources, saveProject } = projectState
    const replaces = REPLACE_FIELDS.has(this.fieldKey)
    const hadAuthorText = configText(config[this.fieldKey]).trim() !== ''
    const expandedResult = replaces
      ? cleanResult
      : preserveAuthorText(config[this.fieldKey], cleanResult)

    /*
     * 合并后的结果要再过一次合同。
     *
     * 这个字段的硬校验（4–8 条 / ≤600 字）跑在上面，检验对象是 cleanResult
     * ——也就是「这一次生成的内容」。但写回用的是 expandedResult，
     * 追加模式下它是「旧 6 条 + 新 6 条」= 12 条，超限却没人检查。
     *
     * 所以这里补一道：合并后不合规就不写回，保留原文，让作者知道原因。
     */
    if (this.fieldKey === 'globalGuidance' && !isGeneratedGlobalGuidanceValid(expandedResult)) {
      throw new Error(workflowUiText(
        context,
        `与已有的写作要求合并后超出合同（${GENERATED_GLOBAL_GUIDANCE_MIN_RULES}–${GENERATED_GLOBAL_GUIDANCE_MAX_RULES} 条，总计不超过 ${GENERATED_GLOBAL_GUIDANCE_MAX_CHARS} 字），结果未保存。`
          + `请先精简已有的写作要求，或清空后再生成。`,
        `Merged with the existing guidance it exceeds the contract (${GENERATED_GLOBAL_GUIDANCE_MIN_RULES}–${GENERATED_GLOBAL_GUIDANCE_MAX_RULES} rules, ${GENERATED_GLOBAL_GUIDANCE_MAX_CHARS} chars total), so it was not saved. `
          + 'Trim the existing rules first, or clear the field and generate again.',
      ))
    }

    if (hadAuthorText && replaces) {
      callbacks.log(workflowUiText(
        context,
        `这一栏是一段完整叙述，已用新生成的内容替换（原文 ${configText(config[this.fieldKey]).length} 字）`,
        `This field holds one continuous piece, so the previous text (${configText(config[this.fieldKey]).length} chars) was replaced.`,
      ))
    }
    const written: Partial<NovelConfig> = { [this.fieldKey as keyof NovelConfig]: expandedResult }
    const aiSources = recordAiSources(config, expectedInput.aiSources, written)
    const mainOwned = this.requireGenerationExecution().mainOwned
    let generatedSaved = false
    if (mainOwned) {
      const handle = context.mainGenerationRunHandle
      if (!handle) throw new Error('GENERATION_COMMIT_HANDLE_REQUIRED')
      generatedSaved = await projectState.commitGeneratedNovelConfig(written, expectedConfig, projectSession, handle, undefined, aiSources)
    } else {
      updateNovelConfig(written, projectSession)
      setAiSources(aiSources, projectSession)
    }
    if (!sameProjectSessionContext(
      projectSession,
      projectSessionContextFromProject(useProjectStore.getState().currentProject),
    )) {
      throw new Error(workflowUiText(
        context,
        '当前项目已切换，字段生成结果未保存',
        'The current project changed, so the generated field was not saved.',
      ))
    }
    this.assertNotCancelled(context)
    const saved = mainOwned ? generatedSaved : await saveProject(projectSession)
    this.assertNotCancelled(context)
    projectState = useProjectStore.getState()
    if (!saved) {
      throw new Error(workflowUiText(
        context,
        '字段生成结果保存失败',
        'The generated field could not be saved.',
      ))
    }
    if (!sameProjectSessionContext(
      projectSession,
      projectSessionContextFromProject(projectState.currentProject),
    )) {
      throw new Error(workflowUiText(
        context,
        '当前项目已切换，字段生成已停止',
        'The current project changed, so field generation stopped.',
      ))
    }
    callbacks.log(workflowUiText(context, `「${label}」已生成并保存`, `“${label}” was generated and saved.`))

    return expandedResult
  }

  /**
   * 书名提交：解析候选 → 取第一个 → 写 ProjectData.name。
   *
   * 与其它字段的三点不同，都在这里一处收口：
   * 1. 落点是 name（project_core.project_name），不是 NovelConfig 字段；
   * 2. 必须清洗，模型返回的是带编号的候选列表，直接把整段写进书名会把换行带进目录名；
   * 3. 不改目录。书名只影响库里的 project_name、顶栏与书架，`resolveProjectDir` 已在创建时定死。
   */
  private async saveBookTitle(
    text: string,
    context: CommandExecuteParams['context'],
    projectSession: ReturnType<typeof requireWorkflowProjectSession>,
    expectedInput: FieldGenerationInput,
    callbacks: CommandExecuteParams['callbacks'],
  ): Promise<string> {
    const candidates = parseBookTitleCandidates(text)
    if (candidates.length === 0) {
      callbacks.log(workflowUiText(
        context,
        '书名生成没有返回可用候选，结果未保存。',
        'Title generation returned no usable candidate, so nothing was saved.',
      ))
      return ''
    }
    const chosen = candidates[0].title
    const projectState = useProjectStore.getState()
    const project = projectState.currentProject
    if (
      !project
      || !sameProjectSessionContext(projectSession, projectSessionContextFromProject(project))
    ) {
      throw new Error(workflowUiText(context, '当前项目已切换，书名未保存', 'The current project changed, so the title was not saved.'))
    }
    projectState.updateProjectName(chosen, projectSession)
    this.assertNotCancelled(context)
    const saved = await projectState.saveProject(projectSession)
    this.assertNotCancelled(context)
    if (!saved) {
      throw new Error(workflowUiText(context, '书名保存失败', 'The title could not be saved.'))
    }
    callbacks.log(workflowUiText(
      context,
      candidates.length > 1
        ? `书名已生成并保存为「${chosen}」，另有 ${candidates.length - 1} 个候选可换。`
        : `书名已生成并保存为「${chosen}」。`,
      candidates.length > 1
        ? `Title saved as “${chosen}”; ${candidates.length - 1} more candidates are available.`
        : `Title saved as “${chosen}”.`,
    ))
    void expectedInput
    return chosen
  }

  /** 构建已有配置的上下文摘要 */
  private buildContext({ name, novelConfig: config }: FieldGenerationInput, writingLanguage: WritingLanguage): string {
    const parts: string[] = []
    const line = (zhLabel: string, enLabel: string, value: string | number) => (
      `- ${promptLanguageText(writingLanguage, zhLabel, enLabel)}: ${value}`
    )
    // 生成书名的这一项不能把现有书名当成「沿用」的约束喂回去，否则模型只会复述它。
    if (name.trim() && this.fieldKey !== 'bookTitle') parts.push(line(
      '作者指定书名（沿用，不另拟书名）',
      'Author-provided title (keep this title; do not invent another)',
      name,
    ))
    if (config.genre) parts.push(line('类型', 'Genre', config.genre))
    if (config.subGenre) parts.push(line('细分类型', 'Subgenre', config.subGenre))
    if (config.targetAudience) parts.push(line('目标受众', 'Target audience', config.targetAudience))
    if (config.totalChapters) parts.push(line('总章数', 'Total chapters', config.totalChapters))
    if (config.wordsPerChapter) parts.push(line('每章目标字数', 'Target words per chapter', config.wordsPerChapter))
    if (config.coreOutline?.trim())
      parts.push(line('核心大纲', 'Core outline', config.coreOutline))
    if (config.worldSetting?.trim())
      parts.push(line('世界观设定', 'World setting', config.worldSetting))
    if (config.goldenFinger?.trim())
      parts.push(line('金手指体系', 'Special advantage', config.goldenFinger))
    if (config.protagonistProfile?.trim())
      parts.push(line('主角人设', 'Protagonist profile', config.protagonistProfile))
    /*
     * 配角与人设补充也要进上下文——但**生成配角这一步除外**。
     *
     * 两个理由支持放进上下文：
     * 1. 角色卡（十几栏档案）的落点就是它。生成「主角人设」时如果看不到它，
     *    就无法在已有档案上做二次加工——只能从零重写，把前面跑出来的东西丢掉。
     * 2. 这本来就是作者已经确认的事实。世界观、写作要求这些字段
     *    不知道书里有谁，写出来的规则会悬空。
     *
     * 但「生成配角」这一格不能这么放：它既是上下文、又是写入目标。
     * 旧档案一旦以「已有配置」的形式出现，模型会把它读成**已确认的事实**，
     * 于是要么原样抄一遍交差，要么只补一两个凑数。
     *
     * 实测（同一份配角 Skill、同一份设定，各跑两轮）：
     *   上下文里没有旧档案   → 6 人 / 5 人，全是新角色
     *   以「已有配置」形式给出 → 5 人 / 2 人，且柳三娘、赵九 是原样重复
     *   给出但标明「不要重复」 → 6 人 / 3 人，全是新角色
     *
     * 所以生成配角时改放到下面的「已存在」小节，并明确要求写新角色。
     */
    const supportingCharactersAsExisting = this.fieldKey === 'supportingCharacters'
    if (config.supportingCharacters?.trim() && !supportingCharactersAsExisting)
      parts.push(line('配角与人设补充', 'Supporting cast', config.supportingCharacters))
    if (config.globalGuidance?.trim())
      parts.push(line('全局写作要求', 'Global writing guidance', config.globalGuidance))
    if (config.referenceWorks?.trim())
      parts.push(line('参考作品', 'Reference works', config.referenceWorks))
    if (config.writingStyle?.trim())
      parts.push(line('文风描述', 'Writing style', config.writingStyle))

    const existing = parts.length > 0
      ? parts.join('\n')
      : promptLanguageText(writingLanguage, '（尚未填写任何配置）', '(No configuration has been provided yet.)')

    if (!supportingCharactersAsExisting || !config.supportingCharacters?.trim()) return existing
    /*
     * 生成配角时的收尾：旧档案单独成一节，标题就说清楚它是「已存在」。
     *
     * 标题措辞很关键——实测里同一份内容，「已有配置」和「已经写好的配角、
     * 请写新的」两种说法产出完全不同的结果。前者被当成要沿用的既有事实，
     * 后者被当成要避开的清单。
     */
    return [
      existing,
      '',
      promptLanguageText(
        writingLanguage,
        '【已经写好的配角（不要重复这些人，请写新的角色）】',
        '[Supporting characters already written — do not repeat these; write new ones]',
      ),
      config.supportingCharacters,
    ].join('\n')
  }

  /**
   * 字段要求分两半：`contract` 是本系统不可让的（落点、边界、可解析的输出形状），
   * `contentGuide` 是内容清单（该写哪几栏）。
   *
   * 为什么要拆：作者绑了方法档（如「主角/重要配角详档」）时，Skill 正文对「写哪几栏」
   * 说得比这里细得多——12 栏档案、数量按用户指定。而代码这几句是**硬性要求**，
   * 模型只交付这 6 项 / 5 项就算完成任务，Skill 里剩下的栏位被整片丢掉。
   * 所以绑了 Skill 时内容清单让位，只保留 contract；没绑时两半都用，保持兜底。
   *
   * `contractWithSkill` 只给两个角色字段用：它们的数量与详细度本来就在代码里写死
   * （「2–4 位」「一段」），绑了 Skill 后要以 Skill 为准，不能再用「段」暗示可以写短。
   */
  /**
   * 「我还没想法，给我几个方向」时使用的字段要求。
   *
   * 与 `fill` 的差别是**产物形状不同**：
   *
   *   fill       直接产出这一格的内容（一段 150 字以上的大纲）
   *   brainstorm 产出 3–5 个**互不相同的方向**，每个方向自带一句话内核 + 两三句展开
   *
   * 为什么不允许它直接写成草稿：作者此刻还没有决定要写什么。
   * 直接给一段成稿会让他以为「AI 已经替我定了」，而真正该发生的是
   * 「我看到几个选项，挑一个再往下走」。
   *
   * 输出保持纯文本（这一步的 output 是 `visible-text`，不做 JSON 解析），
   * 作者选中后手动粘贴进核心大纲——那里本来就有「AI 生成会替换」的确认流程。
   */
  private brainstormRequirements(writingLanguage: WritingLanguage): string {
    return promptLanguageText(
      writingLanguage,
      [
        '这一格现在是**起方向**，不是写定稿。作者还没有决定要写什么故事。',
        '请给出 3–5 个**明显不同**的方向，每个方向包含：',
        '1. 一句话内核（不超过 30 字，要能当书名的注脚）',
        '2. 两三句展开：主角是谁、开局困境是什么、最核心的那个冲突',
        '3. 一个「为什么它和另外几个不一样」的区分点',
        '',
        '要求：',
        '- 方向之间要在**题材套路**或**冲突类型**上真的不同，不要只是换名字',
        '- 结合已填的类型、目标读者与篇幅；空着的就自己判断并说明依据',
        '- 不要写成完整大纲，不要写章节标题，不要分「第一幕第二幕」',
        '- 末尾用一句话提示：选定一个后把它写进核心大纲，再点「AI 生成」按它补全其余设定',
      ].join('\n'),
      [
        'This step generates **candidate directions**, not a finished outline. The author has not decided what story to write yet.',
        'Offer 3–5 **clearly different** directions. For each:',
        '1. A one-line core in under 30 words that could sit under the title.',
        '2. Two or three sentences: who the protagonist is, the opening predicament, and the central conflict.',
        '3. One distinguishing point explaining how it differs from the others.',
        '',
        'Rules:',
        '- The directions must differ in genre convention or conflict type, not merely in names.',
        '- Use the filled genre, audience, and length; where those are empty, decide and say why.',
        '- Do not write a full outline, chapter titles, or act structure.',
        '- End with one line: pick a direction, write it into the core outline, then generate again to fill the rest.',
      ].join('\n'),
    )
  }

  private fieldRequirements(
    config: NovelConfig,
    writingLanguage: WritingLanguage,
    guidanceSkillBound: boolean,
  ): string {
    interface FieldRequirement {
      contract: readonly [string, string]
      /** 绑了方法档时替代 contract 的写法：数量与详细度交给 Skill，只留落点。 */
      contractWithSkill?: readonly [string, string]
      /** 内容清单。绑了方法档就让给 Skill，不再重复。 */
      contentGuide?: readonly [string, string]
    }
    const fieldPrompts: Record<GeneratableField, FieldRequirement> = {
      coreOutline: {
        contract: [
          '这一格只放大纲本身：不要把世界观设定、角色档案、文风规矩一起写进来；已有配置是作者事实，不得改写。',
          'This field holds the outline only: do not fold in world building, character dossiers, or style rules. Existing configuration is author fact and must not be rewritten.',
        ],
        contentGuide: [
          '不少于150字，包含主角开局困境、核心目标、主要冲突升级与最终危机，明确故事的差异化吸引力。',
          'Write at least 150 words covering the protagonist’s opening predicament, core objective, escalating conflict, final crisis, and distinctive story appeal.',
        ],
      },
      worldSetting: {
        contract: [
          '这一格只放世界观设定条目；不要把剧情梗概或人物小传写成设定。',
          'This field holds world-building facts only: do not turn plot summaries or character backstories into setting entries.',
        ],
        contentGuide: [
          '描述时代、地点、力量或制度规则、权力结构和稀缺资源；每项设定都应能制造具体冲突。',
          'Describe the era, setting, governing rules or power system, power structure, and scarce resources. Every element should create concrete conflict.',
        ],
      },
      goldenFinger: {
        contract: [
          '这一格只放金手指本身（来源、机制、限制、代价）；不要复述世界观或人物档案。',
          'This field holds the special advantage itself (origin, mechanism, limits, cost) only; do not restate the world setting or character dossiers.',
        ],
        contentGuide: [
          '说明差异化优势的来源、机制、成长路径、限制与代价，使其与世界规则发生冲突而非成为万能能力。',
          'Define the origin, mechanism, growth path, limits, and cost of the protagonist’s special advantage. It must interact with world rules rather than solve everything.',
        ],
      },
      protagonistProfile: {
        contract: [
          '这一格只写主角本人；不要重复已有的配角档案，也不要把配角档案混进来。',
          'This field covers the protagonist alone; do not repeat or merge in existing supporting-cast dossiers.',
        ],
        contractWithSkill: [
          '这一格只写主角本人的完整详档，按 Skill 的输出模板逐栏写全；不要压缩成摘要，不要重复已有的配角档案。',
          'Write the protagonist’s full dossier in this field, one template section per section as the Skill specifies; do not compress it into a summary, and do not repeat existing supporting-cast dossiers.',
        ],
        contentGuide: [
          '包含外在形象、真实个性、反差弱点、显性目标、深层渴望，以及清晰的成长弧起点和方向。',
          'Include public persona, true personality, a contrasting weakness, visible goal, deeper desire, and a clear starting point and direction for the character arc.',
        ],
      },
      supportingCharacters: {
        contract: [
          '只写配角，不要重复主角人设。',
          'Supporting characters only — do not repeat the protagonist.',
        ],
        // 绑了 Skill 就别说「2–4 位」「一段」：Skill 要的是整份栏位档案，说「段」等于允许写短。
        contractWithSkill: [
          '这一格只写配角，按 Skill 的输出模板逐栏写全，写几位、写多细都以 Skill 为准；不要用段落摘要代替档案，不要重复主角人设。',
          'Write supporting characters only, one template section per section as the Skill specifies; how many and how detailed is the Skill’s call. Do not substitute paragraph summaries for dossiers, and do not repeat the protagonist.',
        ],
        contentGuide: [
          '为 2–4 位关键配角各写一份完整档案：身份、性格、与主角的关系、自己的目标与阻碍、在故事中的作用。',
          'Write a full dossier for each of 2–4 key supporting characters: identity, personality, relationship to the protagonist, their own goals and obstacles, and their role in the story.',
        ],
      },
      globalGuidance: {
        // 4–8 条 / 600 字由后面的硬校验兜底，绑不绑 Skill 都必须留在提示词里，否则模型不知道往哪对齐。
        contract: [
          '写 4–8 条规则，总计不超过 600 字；禁止逐章列大纲、分配章节区间或复述核心大纲。',
          'Write 4–8 rules within 600 characters. Do not enumerate chapters, allocate chapter ranges, or restate the core outline.',
        ],
        contentGuide: [
          '每条规则要跨章节长期有效、简短且可执行。',
          'Every rule must be short, actionable, and remain valid across all chapters.',
        ],
      },
      writingStyle: {
        contract: [
          '这一格只写在写作时可照做的文风规矩；不要复述剧情、世界观或角色档案。',
          'This field holds executable prose rules only; do not restate plot, world building, or character dossiers.',
        ],
        contentGuide: [
          `提供不少于100字的可执行文风指南，涵盖节奏、场景切换、描写密度、对话、用词、情感基调和标志性手法，并适配${config.genre || '当前题材'}与${config.targetAudience || '目标受众'}。`,
          `Provide an actionable style guide of at least 100 words covering pacing, scene transitions, descriptive density, dialogue, diction, emotional tone, and signature techniques, suited to ${config.genre || 'the genre'} and ${config.targetAudience || 'the target audience'}.`,
        ],
      },
      // 书名与简介的平台形状在下游会被解析 / 直接展示，属于系统合同，不能随 Skill 让位。
      bookTitle: {
        contract: [
          `给 5 个可用的书名候选，每个独占一行，行首写序号。` +
          `每个书名 2–20 个字符，不加书名号、不加引号、不加解释。` +
          `不要输出任何分析、理由或推荐语，也不要复述故事梗概。`,
          `Give 5 usable book title candidates, one per line, each starting with its index. ` +
          `Each title is 2–20 characters, with no quotation marks, brackets, or explanation. ` +
          `Output no analysis, rationale, or recommendation, and do not restate the synopsis.`,
        ],
        contentGuide: [
          `题材为${config.genre || '未指定'}${config.subGenre ? `（${config.subGenre}）` : ''}，` +
          `面向${config.targetAudience || '未指定受众'}；` +
          `每个书名要能一句话看出核心冲突或反差，5 个之间不要只换同义词。`,
          `Genre is ${config.genre || 'unspecified'}${config.subGenre ? ` (${config.subGenre})` : ''}, ` +
          `audience is ${config.targetAudience || 'unspecified'}. ` +
          `Each title must signal the core conflict or a contrast in one glance, and the five must not be synonyms of each other.`,
        ],
      },
      bookSynopsis: {
        contract: [
          `写一段 180–260 字、可以直接贴到发布页的作品简介。` +
          `一句话一段，不加书名号、不加小标题、不加 Markdown、不加“标签：”之类的前缀，只输出简介正文。` +
          `结尾停在悬念上，不要交代结局，也不要把全书大纲复述一遍。`,
          `Write a 180–260-word blurb that can be pasted straight into a store page. ` +
          `One sentence per paragraph; no title brackets, headings, Markdown, or "Tags:" prefixes; output only the blurb itself. ` +
          `Stop on an unresolved hook: do not state the ending, and do not retell the outline.`,
        ],
        contentGuide: [
          `每段都要有具体的人、地点或动作，不要罗列设定名词。` +
          `开头第一段就交代主角的处境和冲突，不要写“本书讲述了”“这是一个关于”。` +
          `中间用一两段写清最抓人的场面或反差，让人看出这本书和同类作品哪里不同。` +
          `适配${config.genre || '当前题材'}${config.subGenre ? `（${config.subGenre}）` : ''}，` +
          `面向${config.targetAudience || '目标受众'}。`,
          `Each paragraph needs a concrete person, place, or action rather than a list of setting nouns. ` +
          `Open with the protagonist's situation and the conflict; never start with "This book tells the story of". ` +
          `Use the middle to show the single most gripping scene or contrast, so a reader sees how this differs from its shelf neighbours. ` +
          `Suited to ${config.genre || 'the genre'}${config.subGenre ? ` (${config.subGenre})` : ''}, for ${config.targetAudience || 'the target audience'}.`,
        ],
      },
    }
    const entry = fieldPrompts[this.fieldKey]
    const contract = guidanceSkillBound && entry.contractWithSkill ? entry.contractWithSkill : entry.contract
    const parts = [promptLanguageText(writingLanguage, ...contract)]
    if (!guidanceSkillBound && entry.contentGuide) parts.push(promptLanguageText(writingLanguage, ...entry.contentGuide))
    return parts.join('\n')
  }
}
