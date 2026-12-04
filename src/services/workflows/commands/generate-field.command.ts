import { BaseWorkflowCommand, CommandExecuteParams, type WorkflowGenerationRuntimeDependencies } from './base-command'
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
      field_requirements: this.fieldRequirements(config, writingLanguage),
    }, writingLanguage)
    const systemPrompt = composePromptSystemRole(template, writingLanguage)

    const requestFieldCompletion = async (requestPrompt: string, purpose: string): Promise<string> => {
      try {
        return await this.callLLM(
          requestPrompt,
          systemPrompt,
          callbacks,
          { purpose, reasoningStage: 'planning', writingSkill: true },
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
    let result = await requestFieldCompletion(prompt, `generate-field-${this.fieldKey.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`)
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
    const { updateNovelConfig, setAiSources, saveProject } = projectState
    /*
     * 写回策略：成段叙述**替换**，可枚举条目**追加**。
     *
     * 为什么必须分开：
     *   「世界观」是一段连贯叙述。作者先写了 10 段，再点一次 AI 生成，
     *   追加会得到 20 段互不衔接的文字——读者一眼能看出是拼的。
     *   以前只有「简介」享受替换，其余 8 个字段一律追加，于是
     *   世界观、主角人设这些成段字段每生成一次就变长一倍。
     *
     *   「写作要求」是 4–8 条规则、「配角与人设补充」是多个角色档案、
     *   「参考作品」是列表——这些替换会丢掉作者已确认的条目，所以追加。
     */
    const REPLACE_FIELDS = new Set<GeneratableField>([
      // 一段连贯叙述：两段拼在一起就是两份稿子
      'coreOutline',
      'worldSetting',
      'protagonistProfile',
      'goldenFinger',
      'writingStyle',
      'bookSynopsis',
    ])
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
     * 配角与人设补充也要进上下文。
     *
     * 两个理由：
     * 1. 角色卡（十几栏档案）的落点就是它。生成「主角人设」时如果看不到它，
     *    就无法在已有档案上做二次加工——只能从零重写，把前面跑出来的东西丢掉。
     * 2. 这本来就是作者已经确认的事实。世界观、写作要求这些字段
     *    不知道书里有谁，写出来的规则会悬空。
     */
    if (config.supportingCharacters?.trim())
      parts.push(line('配角与人设补充', 'Supporting cast', config.supportingCharacters))
    if (config.globalGuidance?.trim())
      parts.push(line('全局写作要求', 'Global writing guidance', config.globalGuidance))
    if (config.referenceWorks?.trim())
      parts.push(line('参考作品', 'Reference works', config.referenceWorks))
    if (config.writingStyle?.trim())
      parts.push(line('文风描述', 'Writing style', config.writingStyle))
    return parts.length > 0
      ? parts.join('\n')
      : promptLanguageText(writingLanguage, '（尚未填写任何配置）', '(No configuration has been provided yet.)')
  }

  private fieldRequirements(config: NovelConfig, writingLanguage: WritingLanguage): string {
    const fieldPrompts: Record<GeneratableField, readonly [string, string]> = {
      coreOutline: ['不少于150字，包含主角开局困境、核心目标、主要冲突升级与最终危机，明确故事的差异化吸引力。', 'Write at least 150 words covering the protagonist’s opening predicament, core objective, escalating conflict, final crisis, and distinctive story appeal.'],
      worldSetting: ['描述时代、地点、力量或制度规则、权力结构和稀缺资源；每项设定都应能制造具体冲突。', 'Describe the era, setting, governing rules or power system, power structure, and scarce resources. Every element should create concrete conflict.'],
      goldenFinger: ['说明差异化优势的来源、机制、成长路径、限制与代价，使其与世界规则发生冲突而非成为万能能力。', 'Define the origin, mechanism, growth path, limits, and cost of the protagonist’s special advantage. It must interact with world rules rather than solve everything.'],
      protagonistProfile: ['包含外在形象、真实个性、反差弱点、显性目标、深层渴望，以及清晰的成长弧起点和方向。', 'Include public persona, true personality, a contrasting weakness, visible goal, deeper desire, and a clear starting point and direction for the character arc.'],
      supportingCharacters: ['为 2–4 位关键配角各写一段完整档案：身份、性格、与主角的关系、自己的目标与阻碍、在故事中的作用。只写配角，不要重复主角人设。', 'Write a full dossier for each of 2–4 key supporting characters: identity, personality, relationship to the protagonist, their own goals and obstacles, and their role in the story. Supporting characters only — do not repeat the protagonist.'],
      globalGuidance: ['写 4–8 条跨章节长期有效的简短执行规则，总计不超过 600 字；禁止逐章列大纲、分配章节区间或复述核心大纲。', 'Write 4–8 short, stable, cross-chapter execution rules within 600 characters. Do not enumerate chapters, allocate chapter ranges, or restate the core outline.'],
      writingStyle: [`提供不少于100字的可执行文风指南，涵盖节奏、场景切换、描写密度、对话、用词、情感基调和标志性手法，并适配${config.genre || '当前题材'}与${config.targetAudience || '目标受众'}。`, `Provide an actionable style guide of at least 100 words covering pacing, scene transitions, descriptive density, dialogue, diction, emotional tone, and signature techniques, suited to ${config.genre || 'the genre'} and ${config.targetAudience || 'the target audience'}.`],
      bookTitle: [
        `给 5 个可用的书名候选，每个独占一行，行首写序号。` +
        `每个书名 2–20 个字符，不加书名号、不加引号、不加解释。` +
        `不要输出任何分析、理由或推荐语，也不要复述故事梗概。` +
        `题材为${config.genre || '未指定'}${config.subGenre ? `（${config.subGenre}）` : ''}，` +
        `面向${config.targetAudience || '未指定受众'}；` +
        `每个书名要能一句话看出核心冲突或反差，5 个之间不要只换同义词。`,
        `Give 5 usable book title candidates, one per line, each starting with its index. ` +
        `Each title is 2–20 characters, with no quotation marks, brackets, or explanation. ` +
        `Output no analysis, rationale, or recommendation, and do not restate the synopsis. ` +
        `Genre is ${config.genre || 'unspecified'}${config.subGenre ? ` (${config.subGenre})` : ''}, ` +
        `audience is ${config.targetAudience || 'unspecified'}. ` +
        `Each title must signal the core conflict or a contrast in one glance, and the five must not be synonyms of each other.`,
      ],
      bookSynopsis: [
        `写一段 180–260 字、可以直接贴到发布页的作品简介。` +
        `一句话一段，每段都要有具体的人、地点或动作，不要罗列设定名词。` +
        `开头第一段就交代主角的处境和冲突，不要写“本书讲述了”“这是一个关于”。` +
        `中间用一两段写清最抓人的场面或反差，让人看出这本书和同类作品哪里不同。` +
        `结尾停在悬念上，不要交代结局，也不要把全书大纲复述一遍。` +
        `不加书名号、不加小标题、不加 Markdown、不加“标签：”之类的前缀，只输出简介正文。` +
        `适配${config.genre || '当前题材'}${config.subGenre ? `（${config.subGenre}）` : ''}，` +
        `面向${config.targetAudience || '目标受众'}。`,
        `Write a 180–260-word blurb that can be pasted straight into a store page. ` +
        `One sentence per paragraph, each with a concrete person, place, or action rather than a list of setting nouns. ` +
        `Open with the protagonist's situation and the conflict; never start with "This book tells the story of". ` +
        `Use the middle to show the single most gripping scene or contrast, so a reader sees how this differs from its shelf neighbours. ` +
        `Stop on an unresolved hook: do not state the ending, and do not retell the outline. ` +
        `No title brackets, headings, Markdown, or "Tags:" prefixes; output only the blurb itself. ` +
        `Suited to ${config.genre || 'the genre'}${config.subGenre ? ` (${config.subGenre})` : ''}, for ${config.targetAudience || 'the target audience'}.`,
      ],
    }
    return promptLanguageText(writingLanguage, ...fieldPrompts[this.fieldKey])
  }
}
