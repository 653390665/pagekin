import { appErrorMessage, englishWithReason } from '../../../i18n/app-errors'
import { sanitizeDraftText, composeDraftVisibleContinuation, DRAFT_CONDENSE_PURPOSE, DRAFT_VISIBLE_TEXT_VERSION, isDraftVisibleTextVersion, type DraftVisibleTextVersion } from '../../../shared/draft-visible-text'
import { DRAFT_RECONCILE_PURPOSE, draftReconciliationBlock } from '../../../shared/draft-reconciliation'
import { DEFAULT_MATERIAL_ADMISSION } from '../../../shared/generation-owner-contract'
import { DRAFT_SHORT_OUTLINE_PURPOSE, DRAFT_SHORT_OUTLINE_UNITS, draftShortOutlinePrompt, draftShortOutlineBlock, draftShortOutlineTask } from '../../../shared/draft-short-outline'
import { isWorkflowCancellation, WorkflowCancelledError } from '../workflow-cancellation'
export { sanitizeDraftText } from '../../../shared/draft-visible-text'
import type { GenerationRuntime, MainGenerationRunHandle } from '../../generation/generation-runtime'
import { formatResourceUri } from '../../../shared/project-paths'
import { selectAuthoredConfigFacts, type AuthoredConfigFactsSource as ConfigFactsSource } from '../authored-config-facts'
import {
  BaseWorkflowCommand,
  injectWritingSkillIntoSession,
  injectWritingSkillIntoTask,
  keepReceiptFailuresOnCancel,
  resolveWritingSkillSlot,
  writingSkillSizeNote,
  type CommandExecuteParams,
  type LLMCompletion,
} from './base-command'
import { routeModelId } from '../../model-routing'
import { useProjectStore } from '../../../stores/project-store'
import { hashAuthorText } from '../../../shared/source-ref'
import { resolvePromptTemplate } from '../../prompt-templates'
import { ChapterPromptBuilder } from '../../prompts/prompt-builder'
import { ipc } from '../../ipc-client'
import { unwrapKnowledgeValue } from '../../knowledge-service'
import { projectSessionContextFromProject, sameProjectSessionContext } from '../../../shared/project-session-context'
import type { ProjectSessionContext } from '../../../shared/ipc-channels'
import {
  requireWorkflowProjectSession,
  workflowUiText,
  workflowWritingLanguage,
  workflowMainProcessError,
} from '../workflow-project-session'
import {
  DIR_PROMPTS
} from '../../../shared/project-paths'
import type { ChapterInfo } from '../chapter-workflow'
import { normalizeChapterWordsTarget } from '../chapter-creation-parameters'
import {
  throwIfTerminalProviderFailure,
  type GenerationAttemptReceipt,
  type GenerationOutcome,
  type GenerationSession,
  TerminalProviderFailureError,
} from '../../generation/generation-harness'
import { networkFailureText, providerHttpFailureText } from '../../generation/prompt-budget-failure'
import { createBoundedCompletionError } from '../bounded-completion'
import type { WritingLanguage } from '../../../shared/writing-language'
import type { FinalizedContinuityProjection } from '../../../shared/finalized-continuity'
import { chapterThreadTasks, parseChapterThreadTasks } from '../../../shared/narrative-thread'
import { activeNarrativeThreadBlock, listRelevantNarrativeThreads, readCharacterProfiles } from '../chapter-context-readers'
import { collectMustShowSources, mustShowForChapter } from '../../../shared/chapter-goal-review'
import { promptLanguageText } from '../../prompt-language'
import { countDraftUnits, draftTargetUnitRange } from '../../../shared/draft-units'
import {
  assembleChapterMaterials,
  ChapterMaterialCapacityError,
  type ChapterMaterialAssembly,
  type ChapterMaterialReference,
  type FinalizedMaterialSource,
  type SelectedCandidateDraft,
} from '../chapter-materials'
import type { DraftSourceDependency } from '../../../shared/draft-source-dependency'
import { pluralEn } from '../../../shared/plural-en'
import {
  CHARACTER_TIMELINE_INPUT_ID,
  DEFAULT_DEPENDENCIES,
  DRAFT_GENERATION_BUDGET,
  MAX_AUTO_CONTINUE_ROUNDS,
  appendVisibleDraftContinuation,
  chapterExecutionContractText,
  chapterLengthContractText,
  completionFromOutcome,
  createDraftStreamPreview,
  draftAuthorMaterialBlock,
  draftTooShortError,
  exactParagraphs,
  hasSubstantialPreviousChapterReuse,
  logDraftAttempt,
  observeWorkflowCancellation,
  recordedCharacterTimeline,
  recordedThreadTasks,
  recoveryChapterSource,
  recoveryFailureCode,
  sha256Hex,
  shownReason,
  synopsisForDraftChapter,
  toWriterChapterInfo,
  visibleDraftStreamText,
  withoutExactParagraphDuplicates,
  workflowGenerationModelId,
  type DraftCandidate,
  type GenerateDraftCommandDependencies,
  type GenerateDraftCommandOptions,
  type WriterChapterInfo,
} from './draft-generation-helpers'

export { countDraftUnits } from '../../../shared/draft-units'
export { previousChapterEnding } from '../chapter-materials'
export {
  DRAFT_GENERATION_BUDGET,
  appendVisibleDraftContinuation,
  synopsisForDraftChapter,
  visibleDraftStreamText,
  type GenerateDraftCommandDependencies,
  type GenerateDraftCommandOptions,
} from './draft-generation-helpers'

export class GenerateDraftCommand extends BaseWorkflowCommand {
  private readonly dependencies: GenerateDraftCommandDependencies
  private readonly selectedCandidateDrafts: readonly SelectedCandidateDraft[]
  private readonly resumeHandle?: MainGenerationRunHandle
  private readonly batchId?: string

  constructor(
    private chapterInfo: ChapterInfo,
    options: GenerateDraftCommandOptions = {},
  ) {
    super()
    this.dependencies = { ...DEFAULT_DEPENDENCIES, ...options.dependencies }
    this.resumeHandle = options.resumeHandle ? Object.freeze({ ...options.resumeHandle }) : undefined
    this.batchId = options.batchId
    this.selectedCandidateDrafts = Object.freeze([...(options.selectedCandidateDrafts ?? [])])
  }

  async execute(params: CommandExecuteParams): Promise<string> {
    const { context, callbacks } = params
    try {
      return await this.generate(params)
    } catch (error) {
      const failed = context.mainGenerationRunHandle
      if (!failed || this.resumeHandle || this.batchId || context.agentWorkflowRegistrationId || context.cancelled
        || !(error instanceof TerminalProviderFailureError && error.receipt.retryWithLearnedWindow)) throw error
      callbacks.log(workflowUiText(context,
        '  模型的实际窗口比预计小，已收缩可选材料，自动重试一次。',
        '  The model window is smaller than expected. Trimmed optional material and retrying once.'))
      try {
        return await this.generate(params, failed)
      } catch (retryError) {
        if (context.cancelled) await ipc.invokeWithProjectSession(requireWorkflowProjectSession(context), 'generation:cancel', failed).catch(() => undefined)
        throw retryError
      }
    }
  }

  private async generate({ step, context, callbacks }: CommandExecuteParams, contextWindowRetryOf?: MainGenerationRunHandle): Promise<string> {
    const uiText = (zhCNText: string, enUSText: string) => workflowUiText(context, zhCNText, enUSText)
    const expectedProjectPath = this.chapterInfo.projectPath
    const projectSession = requireWorkflowProjectSession(context)
    const project = useProjectStore.getState().currentProject
    if (!project || !sameProjectSessionContext(
      projectSession,
      projectSessionContextFromProject(project),
    )) {
      throw new Error(uiText(
        '当前项目已切换，章节生成已停止',
        'The project changed, so chapter generation was stopped.',
      ))
    }
    const novelConfig = Object.freeze({ ...project.novelConfig })
    const writingLanguage = workflowWritingLanguage(context)
    const defaultMain = this.dependencies.createRuntime === DEFAULT_DEPENDENCIES.createRuntime
    const isFirstChapter = this.chapterInfo.chapterNumber === 1
    const templateKey = isFirstChapter ? 'first_chapter_draft' : 'next_chapter_draft'
    const targetChars = normalizeChapterWordsTarget(this.chapterInfo.wordsTarget, novelConfig.wordsPerChapter)
    const knowledgeQueryHint = this.chapterInfo.knowledgeQueryHint?.trim() ?? ''
    const searchQuery = [knowledgeQueryHint, this.chapterInfo.title, this.chapterInfo.keyEvents,
      this.chapterInfo.characters.join(' ')].filter(Boolean).join(' ')
    const earlyRecovery = defaultMain && this.resumeHandle
      ? await ipc.invokeWithProjectSession(projectSession, 'generation:read-context', { handle: this.resumeHandle }) : null
    if (earlyRecovery?.draftSave.kind === 'changed') throw new Error('GENERATION_DRAFT_RECEIPT_INVALID')
    if (earlyRecovery?.draftSave.kind === 'current') {
      const saved = earlyRecovery.draftSave.receipt
      if (earlyRecovery.operation !== 'chapter-draft' || earlyRecovery.chapterNumber !== this.chapterInfo.chapterNumber
        || saved.contentHash !== await sha256Hex(saved.content)) throw new Error('GENERATION_DRAFT_RECOVERY_SCOPE_INVALID')
      this.assertNotCancelled(context)
      context.mainGenerationRunHandle = this.resumeHandle
      return this.publishSavedDraft({ context, callbacks, projectSession, expectedProjectPath,
        cleanDraftText: saved.content, id: saved.id, nextVersion: saved.version, mergedGuidance: '',
        targetChars: Number(earlyRecovery.authorInputs.find(input => input.id === 'draft:target-units')?.text) })
    }
    const threadsAtStart = this.resumeHandle ? undefined : await listRelevantNarrativeThreads(expectedProjectPath, projectSession, this.chapterInfo)
    if (threadsAtStart === null) callbacks.log(uiText(
      '  伏笔线索没能读取：本章不列线索硬任务，正文照常写；可到「剧情与伏笔」查看线索。',
      '  Narrative threads could not be read: this chapter has no thread tasks and is written as usual. Check them under Plot & threads.',
    ))
    const threadTaskSelection = this.resumeHandle
      ? { tasks: (earlyRecovery ? recordedThreadTasks(earlyRecovery.authorInputs) : parseChapterThreadTasks(this.chapterInfo.threadTasks ?? [])) ?? [], leftOut: 0 }
      : chapterThreadTasks(threadsAtStart ?? [], this.chapterInfo.chapterNumber)
    /*
     * 本章「【第N章必现】」。
     *
     * 和审稿用同一个收集函数（`collectMustShowSources`），两边看到同一份。
     * 这解决了一个死循环：作者按角色卡提示把必现写进世界观，
     * 写稿链路收不到（骨架被架构版让位）、审稿却按它判「没写」。
     *
     * **恢复运行不读**：恢复要复用开跑时冻结的材料，多发一次 IPC 会让
     * 「从原资料快照恢复，不发起新请求」这条保证失效。
     * 收集失败也不阻断写稿——必现是硬目标，不是前置条件。
     */
    const mustShowSources = this.resumeHandle
      ? null
      : await ipc
        .invokeWithProjectSession(projectSession, 'db:project-core-get', expectedProjectPath)
        .catch(() => null)
    if (threadTaskSelection.tasks.length > 0) {
      const { tasks, leftOut } = threadTaskSelection
      callbacks.log(uiText(
        `  本章硬任务线索 ${tasks.length} 条${leftOut > 0 ? `；另有 ${leftOut} 条到期或逾期线索本次未列入` : ''}`,
        `  Thread tasks for this chapter: ${tasks.length}${leftOut > 0 ? `; ${leftOut} more due or overdue ${pluralEn(leftOut, 'thread')} not listed this time` : ''}`,
      ))
    }
    if (defaultMain) context.generationModelId = workflowGenerationModelId(context) || routeModelId('chapter-draft') || undefined
    const prepareFromCurrentRoster = async () => {
      const characterMaterial = await readCharacterProfiles(
        expectedProjectPath,
        projectSession,
        writingLanguage,
        this.chapterInfo.chapterNumber,
        this.chapterInfo.characters,
        this.resumeHandle ? recordedCharacterTimeline(earlyRecovery?.authorInputs ?? []) : undefined,
      )
      const mustShow = mustShowSources
        ? mustShowForChapter(
          this.chapterInfo.chapterNumber,
          collectMustShowSources({
            worldbuilding: mustShowSources.worldbuilding,
            worldSetting: mustShowSources.worldSetting,
            premise: mustShowSources.premise,
            coreOutline: mustShowSources.coreOutline,
            protagonistProfile: novelConfig.protagonistProfile,
            supportingCharacters: novelConfig.supportingCharacters,
            characterNotes: characterMaterial.characterNotes,
            characterDossiers: characterMaterial.characterDossiers,
          }),
        )
        : []
      const writerChapterInfo = toWriterChapterInfo(this.chapterInfo, threadTaskSelection.tasks, mustShow)
      const authorInputs = [{ id: 'draft:chapter-info', text: JSON.stringify(writerChapterInfo) },
        { id: 'draft:author-config', text: JSON.stringify(novelConfig) },
        { id: 'draft:target-units', text: String(targetChars) },
        ...(Object.keys(characterMaterial.timeline).length ? [{ id: CHARACTER_TIMELINE_INPUT_ID, text: JSON.stringify(characterMaterial.timeline) }] : [])]
      const prepared = defaultMain && !this.resumeHandle
        ? await ipc.invokeWithProjectSession(projectSession, 'generation:prepare-draft-context', {
          chapterNumber: this.chapterInfo.chapterNumber, modelId: context.generationModelId!,
          promptKeys: [templateKey], skillStages: ['drafting'], authorInputs, query: searchQuery,
          selectedDraftIds: [...new Set(this.selectedCandidateDrafts.filter(item => item.chapterNumber < this.chapterInfo.chapterNumber).map(item => item.draftId))],
          characterRosterRevision: characterMaterial.rosterRevision,
          ...(this.batchId ? { batchId: this.batchId } : {}),
          ...(contextWindowRetryOf ? { contextWindowRetryOf } : {}),
        }).catch(error => {
          const code = error instanceof Error ? /(?:^|:\s)(KNOWLEDGE_BASE_NATIVE_UNAVAILABLE|LEGACY_VECTOR_MIGRATION_BLOCKED)$/u.exec(error.message)?.[1] : undefined
          if (code) throw Object.assign(new Error(appErrorMessage(context.interfaceLocale, { code })), { code })
          throw error
        }) : null
      return { characterMaterial, authorInputs, prepared, writerChapterInfo }
    }
    const { characterMaterial, authorInputs, prepared, writerChapterInfo } = await prepareFromCurrentRoster().catch(error => {
      if (!(error instanceof Error && /(?:^|:\s)GENERATION_DRAFT_PREPARATION_CHANGED$/u.test(error.message))) throw error
      return prepareFromCurrentRoster()
    })
    if (characterMaterial.timelineUnavailable) callbacks.log(uiText(
      '  人物时间线没能读取：本章按档案里的最新状态写，正文照常。',
      '  Character timeline could not be read: this chapter uses the latest profile states and is written as usual.',
    ))
    const knowledgeSnapshot = prepared?.knowledgeSnapshot ?? earlyRecovery?.knowledgeSnapshot
    // Recovery uses the original main snapshot, including retrieval hints outside the writer prompt.
    if (defaultMain && (!knowledgeSnapshot || prepared && knowledgeSnapshot.query !== searchQuery))
      throw new Error('GENERATION_DRAFT_KNOWLEDGE_SNAPSHOT_REQUIRED')
    const sourceDraft = await ipc.invokeWithProjectSession(
      projectSession,
      'db:draft-get-latest',
      this.chapterInfo.chapterNumber,
      expectedProjectPath,
    )

    callbacks.log(uiText(
      '拼装章节上下文 (强类型注入中)...',
      'Building chapter context...',
    ))

    const { coreOutline, worldSetting, goldenFinger, protagonistProfile, supportingCharacters } = novelConfig
    /*
     * 架构已有对应内容时，设定页那两栏不再作为独立事实注入。
     *
     * `core_outline` / `world_setting` 与架构的 `premise` / `worldbuilding`
     * 是两组独立的列，表结构刻意分开，让作者手写的骨架不被 AI 覆盖。
     * 但正文生成时两边都会注入——原有的去重只剔除「整段完全相同」的段落，
     * 而架构产物通常是设定页那几句的扩写版：
     *
     *   设定页：现代都市，异能在市井
     *   架构页：# 世界观\n\n现代都市，异能隐于市井。存在靠排期…
     *
     * 整段不同 → 去重失效 → 模型收到两份同类但措辞不同的设定。
     *
     * 规则：**架构有内容时以架构为准**。判断在 readArchitecture 里做，
     * 因为它同时握着架构正文和设定事实，一次读取就能定。
     */
    const authoredConfigFacts = await this.readAuthoredConfigFacts(
      expectedProjectPath,
      projectSession,
      this.chapterInfo.chapterNumber,
      { coreOutline, worldSetting, goldenFinger, protagonistProfile, supportingCharacters },
      /*
       * 角色卡里已有的全部人名。
       *
       * 用来判断设定页那两栏自由文本是在「补充卡里没有的人」还是「重复卡里已有的人」。
       * 只传全部名单、不传「本章选中」——后者取决于蓝图有没有写对名字，
       * 拿它做仲裁会因为一个拼写错误把作者写的人设整段丢掉。
       */
      characterMaterial.rosterNames ?? [],
    )
    const architecture = await this.readArchitecture(
      expectedProjectPath,
      projectSession,
      this.chapterInfo.chapterNumber,
      authoredConfigFacts,
    )
    const projectPrompts = await this.readProjectPrompts(
      expectedProjectPath,
      projectSession,
      writingLanguage,
    )
    const mergedGuidance = [
      novelConfig.globalGuidance?.trim() || '',
      projectPrompts,
    ].filter(Boolean).join('\n\n')

    let futureBlueprintsStr = promptLanguageText(
      writingLanguage,
      '（无后续蓝图）',
      '(no future chapter blueprints)',
    )
    try {
      const { loadDirectoryBlueprints } = await import('../directory-workflow')
      const allBlueprints = await loadDirectoryBlueprints(expectedProjectPath, projectSession)
      const futureBlueprintsArr = allBlueprints.filter(
        b => b.chapterNumber > this.chapterInfo.chapterNumber && b.chapterNumber <= this.chapterInfo.chapterNumber + 5
      )
      if (futureBlueprintsArr.length > 0) {
        futureBlueprintsStr = futureBlueprintsArr.map(b => promptLanguageText(
          writingLanguage,
          `第${b.chapterNumber}章 ${b.title}：${b.keyEvents}`,
          `Chapter ${b.chapterNumber}: ${b.title} — ${b.keyEvents}`,
        )).join('\n')
      }
    } catch { /* 忽略 */ }

    const template = await resolvePromptTemplate(templateKey, projectSession, writingLanguage)
    if (!template) throw new Error(uiText(
      `未找到模板: ${templateKey}`,
      `Template not found: ${templateKey}`,
    ))

    // ==========================================
    // Prompt 构建——按「稳定前缀 → 可变后缀」排列
    // 以最大化 LLM 上下文缓存命中率
    // ==========================================
    const writingStyle = novelConfig.writingStyle?.trim() || ''
    const promptOnlyConfigKeys = new Set([
      'globalGuidance',
      'writingStyle',
      'coreOutline',
      'worldSetting',
      'goldenFinger',
      'protagonistProfile',
      // 与 protagonistProfile 同理：上述作者事实现已整段进入正文材料，避免在配置 JSON 里重复一份。
      'supportingCharacters',
      // 参考作品已并进「文风」一节（只借调性与节奏）。留在 JSON 里会变成
      // 两条互相矛盾的指示：一边说「只借调性」，一边又把它当作者事实摆在事实源里。
      'referenceWorks',
    ])
    const novelConfigFacts = Object.fromEntries(
      Object.entries(novelConfig).filter(([key]) => !promptOnlyConfigKeys.has(key)),
    )
    const novelConfigFactsJson = JSON.stringify(novelConfigFacts, null, 2)
    let knowledgeReferences: ChapterMaterialReference[] = []
    try {
      callbacks.log(uiText(
        '  检索知识库相关片段...',
        '  Searching the knowledge base for relevant passages...',
      ))
      if (knowledgeQueryHint) {
        callbacks.log(uiText(
          `  追加用户检索关键词：${knowledgeQueryHint}`,
          `  Added author search keywords: ${knowledgeQueryHint}`,
        ))
      }
      const results = defaultMain ? knowledgeSnapshot!.items : unwrapKnowledgeValue(await ipc.invokeWithProjectSession(
        projectSession,
        'kb:search-writing-context',
        searchQuery,
        5,
        expectedProjectPath,
      ))
      if (results.length > 0) {
        knowledgeReferences = results.map((result: { documentId?: string; fileName: string; score: number; text: string; rank?: number; corpusKind?: string }, index: number) => {
          const finalizedChapter = result.documentId ? prepared?.finalizedDocumentChapters?.[result.documentId] : undefined
          const sourceTag = finalizedChapter !== undefined
            ? promptLanguageText(
              writingLanguage,
              `【本书已定稿正史·第${finalizedChapter}章】`,
              `[Finalized Canon · Chapter ${finalizedChapter}] `,
            )
            : result.corpusKind === 'reference'
              ? promptLanguageText(
                writingLanguage,
                '【作者导入参考作品（非本书已发生正史）】',
                '[Imported Reference Work (not established canon)] ',
              )
              : promptLanguageText(
                writingLanguage,
                '【作者导入知识库资料（非已定稿正史）】',
                '[Author KB Material (not finalized canon)] ',
              )
          return {
            text: result.text,
            rendered: promptLanguageText(
              writingLanguage,
              `[${index + 1}] (${sourceTag}${result.fileName}, 相关度 ${(result.score * 100).toFixed(0)}%)\n${result.text}`,
              `[${index + 1}] (${sourceTag}${result.fileName}, relevance ${(result.score * 100).toFixed(0)}%)\n${result.text}`,
            ),
            deduplicateAgainstFinalized: true,
            ...(result.rank === undefined ? {} : { knowledgeRank: result.rank }),
          }
        })
      } else {
        const emptyContext = promptLanguageText(writingLanguage, '（知识库中无相关内容）', '(no relevant knowledge-base context)')
        knowledgeReferences = [{ text: emptyContext, rendered: emptyContext }]
      }
    } catch {
      const unavailableContext = promptLanguageText(writingLanguage, '（知识库检索不可用）', '(knowledge-base search unavailable)')
      knowledgeReferences = [{ text: unavailableContext, rendered: unavailableContext }]
    }
    const chapterLengthContract = chapterLengthContractText(writingLanguage, targetChars)
    /*
     * 参考作品并进「文风」这一节。
     *
     * 原来它在配置 JSON 里裸着一条 "referenceWorks": "《证道》"，
     * 模型读不出这是「调性可以学它」还是「世界观必须照它」。而占位符又写着
     * 「参考《证道》的修炼体系」，暗示修炼体系会进到这本书——实际不会。
     *
     * 这里把它显式写成一条风格指引，并限定边界：只借调性与节奏，
     * 不搬它的设定和情节。放在文风后面，是因为它们管的是同一件事
     * （怎么表达），而不是同一件事的两份拷贝。
     */
    const referenceWorks = novelConfig.referenceWorks?.trim() || ''
    const styleWithReferences = [
      writingStyle,
      referenceWorks
        ? promptLanguageText(
          writingLanguage,
          `【参考作品：${referenceWorks}】\n只借用它的调性与节奏（叙事密度、句子长短、情绪浓度）。不要搬用它的世界观设定、角色或情节，也不要写出它的原文。`,
          `[Reference works: ${referenceWorks}]\nBorrow only its tone and pacing (narrative density, sentence length, emotional intensity). Do not import its worldbuilding, characters, or plot, and do not reproduce its text.`,
        )
        : '',
    ].filter(Boolean).join('\n\n')
    const promptBuilder = new ChapterPromptBuilder(template, writingLanguage)
      // ---- 缓存命中区（跨章稳定，前缀对齐）----
      .withArchitecture(architecture)
      .withGlobalGuidance(mergedGuidance)
      .withWritingStyle(styleWithReferences)
      .withNovelConfig(novelConfigFactsJson)
      .withWordNumber(targetChars)
      // ---- 章节公共区（首章与后续章都必须完整注入）----
      .withChapterInfo(writerChapterInfo)
      .withCharacterStates('')
      .withFutureBlueprints('')
      .withFilteredContext('')
      .withUserGuidance(this.chapterInfo.userGuidance?.trim() || promptLanguageText(
        writingLanguage,
        '（无微操指导）',
        '(no author guidance)',
      ))

    let finalizedSources: FinalizedMaterialSource[] = []
    if (!isFirstChapter) {
      const finalized = await this.readFinalizedMaterials(
        expectedProjectPath,
        this.chapterInfo.chapterNumber,
        projectSession,
        this.chapterInfo.characters,
      )
      finalizedSources = finalized.sources
      callbacks.log(uiText(
        `  已定位定稿连续性原文（${finalized.locatedFactCandidates} 条候选）`,
        `  Located finalized continuity excerpts (${finalized.locatedFactCandidates} ${pluralEn(finalized.locatedFactCandidates, 'candidate')})`,
      ))
      promptBuilder
        // Old summaries, currentState and previous-ending slots stay empty. One
        // source-labelled material package is appended below.
        .withGlobalSummary('')
        .withPreviousEnding('')
        .withShortSummary('')
    }
    const activeThreads = activeNarrativeThreadBlock(threadsAtStart !== undefined ? threadsAtStart ?? []
      : await listRelevantNarrativeThreads(expectedProjectPath, projectSession, this.chapterInfo) ?? [], this.chapterInfo.chapterNumber, writingLanguage)

    if (defaultMain && earlyRecovery?.selectedDraftIds.length && !earlyRecovery.selectedDrafts)
      throw new Error('GENERATION_DRAFT_SOURCE_CHANGED')
    const explicitlyRequiredDraftIds = new Set(this.selectedCandidateDrafts
      .filter(candidate => candidate.required === true).map(candidate => candidate.draftId))
    const selectedCandidateDrafts = (defaultMain ? prepared?.selectedDrafts ?? earlyRecovery?.selectedDrafts ?? [] : this.selectedCandidateDrafts)
      .filter(candidate => candidate.chapterNumber < this.chapterInfo.chapterNumber)
      .map(candidate => explicitlyRequiredDraftIds.has(candidate.draftId) && candidate.required !== true
        ? { ...candidate, required: true }
        : candidate)
      .sort((left, right) => left.chapterNumber - right.chapterNumber)
    const previousChapterNumber = this.chapterInfo.chapterNumber - 1
    const hasRequiredPreviousCandidate = selectedCandidateDrafts.some(candidate => (
      candidate.chapterNumber === previousChapterNumber && Boolean(candidate.content.trim())
    ))
    const requiredFinalizedSource = finalizedSources.find(source => (
      source.chapterNumber === previousChapterNumber
      && source.sourceStatus !== 'invalid'
      && Boolean(source.content.trim())
    ))
    if (!isFirstChapter && !hasRequiredPreviousCandidate && !requiredFinalizedSource) {
      throw new Error(uiText(
        `无法固定第 ${previousChapterNumber} 章的必需定稿来源，已停止生成。请修复或重新定稿该章后再试。`,
        `The required finalized source for Chapter ${previousChapterNumber} could not be fixed, so generation stopped. Repair or re-finalize that chapter and try again.`,
      ))
    }
    const chapterExecutionContract = chapterExecutionContractText(writingLanguage, writerChapterInfo)
    const systemRole = `${promptBuilder.getSystemRole()}\n\n${chapterExecutionContract.rules}`
    const composeInitialPrompt = (materialsText: string, reconciliationBlock: string) => [materialsText, promptBuilder.build(),
      reconciliationBlock, chapterExecutionContract.authorItems, chapterLengthContract]
      .filter(Boolean)
      .join('\n\n')
    const withSkill = (content: string) => injectWritingSkillIntoTask({ purpose: 'chapter-draft', output: 'visible-text',
      messages: [{ role: 'user', content }] }, context).task.messages[0]!.content
    const utf8Units = (text: string) => new TextEncoder().encode(text).length
    let chapterMaterials: ChapterMaterialAssembly
    try {
      chapterMaterials = await assembleChapterMaterials({
        identity: { projectId: projectSession.projectId, epoch: projectSession.leaseId },
        writingLanguage,
        admission: prepared ? { kind: 'budget', budget: prepared.materialBudget } : earlyRecovery?.materialAdmission ?? DEFAULT_MATERIAL_ADMISSION,
        // 短细纲是首稿提示词里后追加的生成内容，按它的目标字数预留。时间线有自己的条数上限，不占可选材料的额度。
        nonMaterialUnits: utf8Units(withSkill(composeInitialPrompt('', ''))) + utf8Units(systemRole)
          + utf8Units(draftShortOutlineBlock(writingLanguage, '字'.repeat(DRAFT_SHORT_OUTLINE_UNITS)))
          - characterMaterial.timelineUnits,
        authorProjectFacts: authoredConfigFacts,
        characterProfiles: characterMaterial.text,
        futurePlans: futureBlueprintsStr,
        references: [
          ...(activeThreads.text ? [{ text: activeThreads.text, rendered: activeThreads.text, priority: 'high' as const }] : []),
          ...knowledgeReferences,
        ],
        finalized: finalizedSources,
        candidates: selectedCandidateDrafts,
        relevanceTerms: [
          this.chapterInfo.title,
          this.chapterInfo.keyEvents,
          ...this.chapterInfo.characters,
        ],
      })
      if (activeThreads.text && chapterMaterials.decision.omitted.some(item => item.sourceId === 'reference:0')) {
        callbacks.log(uiText(
          '  警告：可用上下文预算不足，活跃伏笔线索块本次未能纳入提示词。',
          '  Warning: active narrative threads could not fit within the remaining optional context budget.',
        ))
      }
    } catch (error) {
      if (!(error instanceof ChapterMaterialCapacityError)) throw error
      const blocked = error.decision.decision === 'capacity-conflict'
        ? `${error.decision.blockingSourceId}:${error.decision.blockingReason}`
        : error.decision.remainingRequired.join('、')
      callbacks.log(uiText(
        `  必需材料超出上下文容量（${error.decision.decision}）：${blocked}`,
        `  Required material exceeds the context capacity (${error.decision.decision}): ${blocked}`,
      ))
      throw new Error(uiText(
        '本章必需材料（作者资料、角色档案、后续计划、上一章正文）超出上下文容量，已停止生成。请精简这些内容后重试。',
        'The required material for this chapter (author facts, character profiles, future plans, previous chapter prose) exceeds the context capacity, so generation stopped. Trim it and try again.',
      ))
    }
    const admittedCandidateSourceIds = new Set(chapterMaterials.selection.included
      .map(material => material.ref.sourceId)
      .filter(sourceId => sourceId.startsWith('candidate:')))
    if (selectedCandidateDrafts.length > 0 && admittedCandidateSourceIds.size === 0) {
      throw new Error('GENERATION_DRAFT_REQUIRED_PREDECESSOR_NOT_ADMITTED')
    }
    if (selectedCandidateDrafts.length === 0 && requiredFinalizedSource
      && !chapterMaterials.selection.included.some(material => material.ref.sourceId === `finalized:${requiredFinalizedSource.draftId}`)) {
      throw new Error('GENERATION_DRAFT_REQUIRED_PREDECESSOR_NOT_ADMITTED')
    }
    if (activeThreads.count === 0 && activeThreads.leftOut > 0) {
      callbacks.log(uiText(
        `  相关活跃叙事线索 ${activeThreads.leftOut} 条都超出长度上限，本次未纳入`,
        `  ${activeThreads.leftOut} relevant active narrative ${pluralEn(activeThreads.leftOut, 'thread')} did not fit the length limit`,
      ))
    }
    if (activeThreads.count > 0) {
      const leftOut = activeThreads.leftOut > 0
        ? uiText(`；另有 ${activeThreads.leftOut} 条超出条数或长度上限，本次未纳入`, `; ${activeThreads.leftOut} more did not fit the count or length limit`)
        : ''
      callbacks.log(chapterMaterials.selection.included.some(material => material.text === activeThreads.text)
        ? uiText(
            `  已加载相关活跃叙事线索（${activeThreads.count} 条${leftOut}）`,
            `  Loaded relevant active narrative threads (${activeThreads.count}${leftOut})`,
          )
        : uiText(
            `  相关活跃叙事线索（${activeThreads.count} 条）被可选材料预算省掉，本次未进入提示`,
            `  Relevant active narrative threads (${activeThreads.count}) were left out by the optional material budget`,
          ))
    }
    if (chapterMaterials.omissions.length > 0) {
      callbacks.log(uiText(
        `  可选材料覆盖缺口：${chapterMaterials.omissions.length} 项`,
        `  Optional material coverage gaps: ${chapterMaterials.omissions.length}`,
      ))
    }
    if (chapterMaterials.decision.omitted.some(item => item.reason === 'budget')) {
      const boundSlot = resolveWritingSkillSlot(context.writingSkills, 'chapter-draft')
      if (boundSlot?.slot.guidance || boundSlot?.slot.style) {
        callbacks.log(uiText(
          `  提示：当前已挂载正文写作 Skill ${writingSkillSizeNote(context, 'chapter-draft')}，如发现前文/知识库被剪裁过多可改换更精简的 Skill 或增大模型上下文。`,
          `  Note: active chapter-draft Skill ${writingSkillSizeNote(context, 'chapter-draft')} counts toward prompt capacity; switch to a lighter Skill or larger context model if optional history was trimmed.`,
        ))
      }
    }
    // 仅历史恢复沿用已记录的对账块；新 run 直接使用作者材料与定稿事实。
    const prompt = composeInitialPrompt(chapterMaterials.text, '')
    const outlinePrompt = draftShortOutlinePrompt(writingLanguage, prompt)
    const materialDecision = { ...chapterMaterials.decision, promptHash: await hashAuthorText(withSkill(prompt)),
      ...(!this.resumeHandle ? { shortOutlinePromptHash: await hashAuthorText(withSkill(outlinePrompt)) } : {}) }
    const previousEnding = chapterMaterials.previousEnding

    callbacks.log(uiText(
      '调用 AI 生成章节草稿...',
      'Calling AI to generate the chapter draft...',
    ))
    let mainOwned = false
    let alreadySaved = false
    let draftPersisted = false
    let recoverableDraftCandidate = ''
    const priorSave = this.resumeHandle
      ? await ipc.invokeWithProjectSession(projectSession, 'generation:read-context', { handle: this.resumeHandle })
      : null
    if (priorSave?.draftSave.kind === 'changed') throw new Error('GENERATION_DRAFT_RECEIPT_INVALID')
    let planning = true
    const workflowStepId = step && typeof step === 'object' && 'id' in step && typeof step.id === 'string'
      ? step.id
      : 'generate-draft'
    try {
      this.assertNotCancelled(context)
      const cancellation = observeWorkflowCancellation(context)
      let runtime: GenerationRuntime | null = null
      let cleanDraftText: string
      let acknowledgedPreview = ''
      let replacingPreview = false
      let compositionVersion: DraftVisibleTextVersion = DRAFT_VISIBLE_TEXT_VERSION
      // 对账输出不是正文：对账请求进行期间不把它的快照显示到写作面板。
      const mainCallbacks = { ...callbacks,
        appendText: (text: string) => { if (!planning) callbacks.appendText(text) },
        ...(callbacks.replaceText ? { replaceText: (text: string) => {
          if (!planning) callbacks.replaceText?.(replacingPreview ? text : composeDraftVisibleContinuation(acknowledgedPreview, text, compositionVersion))
        } } : {}),
      }
      try {
        const generationModelId = workflowGenerationModelId(context)
        if (priorSave?.draftSave.kind === 'current') {
          if (priorSave.operation !== 'chapter-draft' || priorSave.chapterNumber !== this.chapterInfo.chapterNumber)
            throw new Error('GENERATION_DRAFT_RECOVERY_SCOPE_INVALID')
          mainOwned = true
          alreadySaved = true
          context.mainGenerationRunHandle = this.resumeHandle
          cleanDraftText = priorSave.draftSave.receipt.content
        } else {
        runtime = await this.dependencies.createRuntime({
          budget: DRAFT_GENERATION_BUDGET,
          ...(generationModelId ? { modelId: generationModelId } : {}),
        }, { context, callbacks: mainCallbacks, selection: {
          operation: 'chapter-draft', chapterNumber: this.chapterInfo.chapterNumber,
          ...(prepared ? { preparationId: prepared.preparationId } : {}),
          ...(this.batchId ? { batchId: this.batchId } : {}),
          promptKeys: [templateKey], skillStages: ['drafting'], output: 'visible-text',
          selectedDraftIds: [...new Set(selectedCandidateDrafts.map(item => item.draftId))],
          selectedFinalizedDraftIds: [...new Set(chapterMaterials.consumedFinalizedSources.map(item => item.draftId))],
          selectedBlueprintChapterNumbers: Array.from({ length: 6 }, (_, index) => this.chapterInfo.chapterNumber + index),
          // S10B 步骤 3：本次准入的脱敏收据随冻结上下文一起进主进程，并被恢复指纹绑定。
          materialDecision,
          authorInputs,
          ...(this.resumeHandle ? { resumeHandle: this.resumeHandle } : {}),
          ...(contextWindowRetryOf ? { restartHandle: contextWindowRetryOf, retryNonce: 'context-window' } : {}),
        } })
        mainOwned = (runtime as { mainOwned?: boolean }).mainOwned === true
        cleanDraftText = await runtime.execute(async ({ session }) => {
          let recovery = mainOwned && this.resumeHandle
            ? await ipc.invokeWithProjectSession(projectSession, 'generation:read-context', { handle: context.mainGenerationRunHandle! })
            : null
          if (recovery?.draftSave.kind === 'changed') throw new Error('GENERATION_DRAFT_RECEIPT_INVALID')
          if (this.resumeHandle && !mainOwned) throw new Error('GENERATION_DRAFT_LEGACY_RESUME_REFUSED')
          let reconciliationArtifactIds = new Set([...(recovery?.draftReconciliation?.artifactIds ?? []), ...(recovery?.draftShortOutline?.artifactIds ?? [])])
          const retryOutline = recovery?.draftShortOutline?.retry?.kind === 'available'
          const outlinedOnly = !!recovery?.draftShortOutline?.completedOutput && !recovery.composition
            && recovery.attemptedPurposes.every(purpose => purpose === DRAFT_SHORT_OUTLINE_PURPOSE)
          // 对账已完成而首稿尚未发出（如进程在两者之间中断）：沿用记录的对账结果直接生成首稿。
          const reconciledOnly = !!recovery && !recovery.composition && recovery.draftSave.kind === 'absent' && recovery.attemptedPurposes.length > 0
            && recovery.attemptedPurposes.every(purpose => purpose === DRAFT_RECONCILE_PURPOSE)
          const failedBatchView = recovery && this.batchId && recovery.batchId === this.batchId
            && !recovery.composition && recovery.draftSave.kind === 'absent' && recovery.lastCompositionFinishReason === null
            && recovery.attemptedPurposes.at(-1) === 'chapter-draft'
            ? await ipc.invokeWithProjectSession(projectSession, 'generation:read', this.resumeHandle!) : null
          const lastAttempt = failedBatchView?.budgetDiagnostics?.at(-1)
          const retryFailedBatch = !!failedBatchView && failedBatchView.status === 'running' && !failedBatchView.nonReplayable
            && failedBatchView.handle.runId === this.resumeHandle?.runId && (failedBatchView.ledger?.physicalRequests ?? 0) > 0
            && !failedBatchView.ledger?.blockedCode && lastAttempt?.finishReason === null
            && (lastAttempt.failureCode === 'GENERATION_PROVIDER_FAILED' || lastAttempt.failureCode === 'NETWORK_ERROR')
            && ![...failedBatchView.artifacts, ...(failedBatchView.candidates ?? [])].some(artifact => !reconciliationArtifactIds.has(artifact.artifactId) && artifact.text.trim())
            && !failedBatchView.unsavedTails?.some(tail => tail.text.trim())
          if (recovery && (recovery.operation !== 'chapter-draft'
            || recovery.chapterNumber !== this.chapterInfo.chapterNumber
            || !retryOutline && !retryFailedBatch && !reconciledOnly && !outlinedOnly && (!recovery.composition || !isDraftVisibleTextVersion(recovery.composition.algorithm)
              || !['stop', 'length'].includes(recovery.lastCompositionFinishReason ?? ''))))
            throw new Error('GENERATION_DRAFT_RECOVERY_EVIDENCE_REQUIRED')
          if (recovery?.composition && isDraftVisibleTextVersion(recovery.composition.algorithm))
            compositionVersion = recovery.composition.algorithm
          const recoveredAuthorInputs = recovery?.authorInputs
          if (recoveredAuthorInputs && (authorInputs.some(input => recoveredAuthorInputs.find(item => item.id === input.id)?.text !== input.text)
            || recoveredAuthorInputs.some(item => item.id === CHARACTER_TIMELINE_INPUT_ID) && !authorInputs.some(input => input.id === CHARACTER_TIMELINE_INPUT_ID)))
            throw new Error('GENERATION_DRAFT_RECOVERY_AUTHOR_INPUT_CHANGED')
          const sameIds = (a: readonly number[], b: readonly number[]) => JSON.stringify([...new Set(a)].sort((a, b) => a - b)) === JSON.stringify([...new Set(b)].sort((a, b) => a - b))
          if (recovery && (!sameIds(recovery.selectedDraftIds, selectedCandidateDrafts.map(item => item.draftId))
            || !sameIds(recovery.selectedFinalizedDraftIds, chapterMaterials.consumedFinalizedSources.map(item => item.draftId))
            || !sameIds(recovery.selectedBlueprintChapterNumbers, Array.from({ length: 6 }, (_, index) => this.chapterInfo.chapterNumber + index))))
            throw new Error('GENERATION_DRAFT_RECOVERY_SOURCE_SELECTION_CHANGED')
          let acknowledgedIds: string[] = [...(recovery?.composition?.artifactIds ?? [])]
          acknowledgedPreview = recovery?.composition?.text ?? ''
          const acknowledge = async (outcome: GenerationOutcome, text: string) => {
            if (!mainOwned || !text || !['stop', 'length'].includes(outcome.finishReason)) return
            const handle = context.mainGenerationRunHandle
            const artifact = outcome.receipt.visibleArtifact
            if (!handle || !artifact) throw new Error('GENERATION_COMPOSITION_ARTIFACT_REQUIRED')
            if (reconciliationArtifactIds.has(artifact.artifactId)) throw new Error('GENERATION_COMPOSITION_SOURCE_INVALID')
            const hash = await sha256Hex(text)
            const expectedIds = [...acknowledgedIds, artifact.artifactId]
            const receipt = await ipc.invokeWithProjectSession(projectSession, 'generation:compose-visible',
              handle, expectedIds, hash, compositionVersion)
            if (receipt.text !== text || receipt.textHash !== hash || receipt.algorithm !== compositionVersion
              || JSON.stringify(receipt.artifactIds) !== JSON.stringify(expectedIds))
              throw new Error('GENERATION_COMPOSITION_RECEIPT_MISMATCH')
            acknowledgedIds = [...receipt.artifactIds]
            acknowledgedPreview = receipt.text
          }
          const draftingSession = injectWritingSkillIntoSession(keepReceiptFailuresOnCancel(session, context), context)
          const draftingSlot = resolveWritingSkillSlot(context.writingSkills, 'chapter-draft')?.slot
          const draftingLabel = [draftingSlot?.guidance?.name, draftingSlot?.style?.name].filter(Boolean).join(' + ')
          if (draftingLabel) {
            callbacks.log(uiText(
              `本次 drafting 阶段使用已冻结写作 Skill：${draftingLabel} ${writingSkillSizeNote(context, 'chapter-draft')}`,
              `Using the workflow-start-frozen writing skill for drafting: ${draftingLabel} ${writingSkillSizeNote(context, 'chapter-draft')}`,
            ))
          }
          const recordedReconciliation = recovery?.draftReconciliation?.completedOutput
          let shortOutline = recovery?.draftShortOutline?.completedOutput ?? ''
          let outlined: GenerationOutcome | undefined
          if (!recovery) {
            callbacks.log(uiText('生成短细纲...', 'Generating a short chapter outline...'))
            outlined = await draftingSession.complete(draftShortOutlineTask(writingLanguage, outlinePrompt), { signal: cancellation.signal })
            logDraftAttempt(callbacks, context, { zhCN: '短细纲', enUS: 'Short outline' }, outlined.receipt)
            if (outlined.status === 'completed' && outlined.finishReason === 'stop' && outlined.content.trim()) {
              shortOutline = outlined.content
            } else if (mainOwned) {
              recovery = await ipc.invokeWithProjectSession(projectSession, 'generation:read-context', { handle: context.mainGenerationRunHandle! })
              if (recovery.draftSave.kind === 'changed') throw new Error('GENERATION_DRAFT_RECEIPT_INVALID')
            }
          }
          if (recovery?.draftShortOutline?.retry?.kind === 'available') {
            this.assertNotCancelled(context)
            callbacks.log(uiText('重新生成短细纲...', 'Retrying the short chapter outline...'))
            const retried = await ipc.invokeWithProjectSession(projectSession, 'generation:retry-draft-short-outline', {
              handle: context.mainGenerationRunHandle!, failedAttemptId: recovery.draftShortOutline.retry.failedAttemptId,
            })
            outlined = retried.outcome
            logDraftAttempt(callbacks, context, { zhCN: '短细纲', enUS: 'Short outline' }, outlined.receipt)
            throwIfTerminalProviderFailure(outlined.receipt)
            if (outlined.status === 'completed' && outlined.finishReason === 'stop' && outlined.content.trim()) {
              recovery = await ipc.invokeWithProjectSession(projectSession, 'generation:read-context', { handle: context.mainGenerationRunHandle! })
              if (recovery.draftSave.kind === 'changed') throw new Error('GENERATION_DRAFT_RECEIPT_INVALID')
              shortOutline = recovery.draftShortOutline?.completedOutput ?? ''
              if (shortOutline !== outlined.content || !outlined.receipt.visibleArtifact
                || !recovery.draftShortOutline?.artifactIds.includes(outlined.receipt.visibleArtifact.artifactId))
                throw new Error('GENERATION_DRAFT_SHORT_OUTLINE_FAILED')
              reconciliationArtifactIds = new Set([...(recovery.draftReconciliation?.artifactIds ?? []), ...recovery.draftShortOutline.artifactIds])
            }
          }
          if (outlined && (outlined.status !== 'completed' || outlined.finishReason !== 'stop' || !outlined.content.trim())) {
            // 作者取消时请求会被截断着返回，主进程不把取消码交给渲染端；带失败码的是真实失败，照常报短细纲失败。
            // 重试结果直接来自 IPC，不经过 keepReceiptFailuresOnCancel，所以这里自己分辨。
            if (!outlined.receipt.failureCode) this.assertNotCancelled(context)
            const providerMessage = providerHttpFailureText(outlined.receipt, context.interfaceLocale)
              ?? networkFailureText(outlined.receipt, context.interfaceLocale)
            if (providerMessage) throw new Error(providerMessage)
            const reason = outlined.finishReason === 'length'
              ? uiText('模型输出被截断', 'the model output was truncated')
              : !outlined.content.trim() ? uiText('模型未返回可见内容', 'the model returned no visible content')
                : uiText('模型未正常完成输出', 'the model did not complete the output normally')
            const diagnostic = `(GENERATION_DRAFT_SHORT_OUTLINE_FAILED; status=${outlined.status}; finishReason=${outlined.finishReason})`
            throw new Error(uiText(`短细纲生成失败：${reason}。正文尚未开始。${diagnostic}`,
              `The short chapter outline failed: ${reason}. Drafting has not started. ${diagnostic}`))
          }
          if (recovery?.draftShortOutline && !shortOutline) throw new Error('GENERATION_DRAFT_SHORT_OUTLINE_FAILED')
          const reconciliationBlock = [recordedReconciliation ? draftReconciliationBlock(writingLanguage, recordedReconciliation) : '',
            shortOutline ? draftShortOutlineBlock(writingLanguage, shortOutline) : ''].filter(Boolean).join('\n\n')
          const initialPrompt = shortOutline ? `${prompt}\n\n${draftShortOutlineBlock(writingLanguage, shortOutline)}`
            : composeInitialPrompt(chapterMaterials.text, reconciliationBlock)
          const originalDraftTask = recovery?.draftShortOutline?.initialDraftTask
          if (recovery?.draftShortOutline && (recovery.draftShortOutline.promptHash !== await hashAuthorText(withSkill(outlinePrompt))
            || recovery.attemptedPurposes.includes('chapter-draft') && !originalDraftTask
            || originalDraftTask && (originalDraftTask.messages.find(message => message.role === 'user')?.content !== withSkill(initialPrompt)
              || originalDraftTask.messages.find(message => message.role === 'system')?.content !== systemRole)))
            throw new Error('GENERATION_DRAFT_SHORT_OUTLINE_IDENTITY_CHANGED')
          planning = false
          this.assertNotCancelled(context)
          callbacks.setProgress(10)
          const preview = createDraftStreamPreview(
            callbacks.replaceText,
            visibleDraftStreamText,
          )
          let initialVisibleDraft: string
          let initialFinishReason: LLMCompletion['finishReason']
          let initialReceipt: GenerationAttemptReceipt | undefined
          let initialReasoning = true
          if (recovery?.composition) {
            initialVisibleDraft = recovery.composition!.text
            initialFinishReason = recovery.lastCompositionFinishReason as 'stop' | 'length'
            preview.stop()
          } else {
            let initialOutcome: GenerationOutcome
            try {
              initialOutcome = await draftingSession.complete({
                purpose: 'chapter-draft',
                budgetDemand: { kind: 'draft-units', writingLanguage, requestedUnits: targetChars, segmentable: false },
                reasoningStage: 'drafting',
                output: 'visible-text',
                messages: [
                  { role: 'system', content: systemRole },
                  { role: 'user', content: initialPrompt },
                ],
              }, {
                signal: cancellation.signal,
                ...(!mainOwned ? { onChunk: (chunk: string) => {
                  if (context.cancelled) return
                  preview.push(chunk)
                } } : {}),
              })
            } catch (error) {
              recoverableDraftCandidate = preview.snapshot()
              throw error
            } finally {
              preview.stop()
            }
            const initialCompletion = completionFromOutcome(initialOutcome)
            logDraftAttempt(
              callbacks,
              context,
              { zhCN: '初始生成', enUS: 'Initial generation' },
              initialOutcome.receipt,
            )
            callbacks.log(uiText(
              `  初始生成响应结束：finishReason=${initialCompletion.finishReason}`,
              `  Initial generation response ended: finishReason=${initialCompletion.finishReason}`,
            ))
            initialVisibleDraft = sanitizeDraftText(this.stripThinkingTags(initialCompletion.content), compositionVersion)
            initialFinishReason = initialCompletion.finishReason
            initialReceipt = initialOutcome.receipt
            initialReasoning = initialOutcome.receipt.capabilities.reasoning === true
            await acknowledge(initialOutcome, initialVisibleDraft)
            }
          recoverableDraftCandidate = initialVisibleDraft
          callbacks.log(uiText(
            `  初始生成可见单位：visibleUnits=${countDraftUnits(initialVisibleDraft)}`,
            `  Initial generation visible units: visibleUnits=${countDraftUnits(initialVisibleDraft)}`,
          ))
          callbacks.replaceText?.(initialVisibleDraft)
          callbacks.setProgress(90)
          this.assertNotCancelled(context)
          const completedDraft = await this.extendDraftIfNeeded({
            session: draftingSession,
            compositionVersion,
            mainOwned,
            acknowledge,
            signal: cancellation.signal,
            initialDraft: initialVisibleDraft,
            initialFinishReason,
            initialReceipt,
            initialRounds: recovery?.attemptedPurposes.filter(purpose => purpose === 'chapter-draft-continuation' || purpose === 'chapter-draft-no-progress-recovery').length,
            noProgressRecoveryUsed: recovery?.attemptedPurposes.includes('chapter-draft-no-progress-recovery'),
            targetChars,
            callbacks,
            context,
            systemRole,
            chapterInfo: writerChapterInfo,
            globalGuidance: mergedGuidance,
            writingStyle,
            novelConfigFacts: novelConfigFactsJson,
            chapterMaterials: chapterMaterials.text,
            reconciliation: reconciliationBlock,
            writingLanguage,
            reasoning: initialReasoning,
            onRecoverableCandidate: candidate => { recoverableDraftCandidate = candidate },
          })
          recoverableDraftCandidate = completedDraft.text
          replacingPreview = true
          const lengthCheckedDraft = await this.condenseDraftIfNeeded({
            session: draftingSession,
            compositionVersion,
            acknowledge,
            signal: cancellation.signal,
            candidate: completedDraft,
            alreadyAttempted: recovery?.attemptedPurposes.includes(DRAFT_CONDENSE_PURPOSE) === true,
            targetChars,
            callbacks,
            context,
            systemRole,
            chapterInfo: writerChapterInfo,
            globalGuidance: mergedGuidance,
            writingStyle,
            novelConfigFacts: novelConfigFactsJson,
            chapterMaterials: chapterMaterials.text,
            reconciliation: reconciliationBlock,
            writingLanguage,
          })
          recoverableDraftCandidate = lengthCheckedDraft
          return lengthCheckedDraft
        })
        }
      } catch (error) {
        if (context.cancelled && isWorkflowCancellation(error)) throw new WorkflowCancelledError(uiText('工作流已取消', 'Workflow was cancelled.'))
        throw error
      } finally {
        cancellation.dispose()
        if (runtime) {
          try { await runtime.close() } catch { /* execute close failure already fails before persistence */ }
        }
      }
      this.assertNotCancelled(context)
      if (!alreadySaved) {
        const units = countDraftUnits(cleanDraftText)
        const range = draftTargetUnitRange(targetChars)
        if (units < range.minimum) throw draftTooShortError(context, units, targetChars)
      }
      if (!alreadySaved && hasSubstantialPreviousChapterReuse(previousEnding, cleanDraftText, writingLanguage)) {
        throw new Error(uiText(
          '新章节开头与上一章结尾存在大段重演，结果未保存。请重新生成，并让本章从上一章已完成事件之后继续。',
          'The new chapter substantially replays the previous ending, so it was not saved. Regenerate it and continue after the events already completed in the previous chapter.',
        ))
      }

      // 落于数据库
      if (!sameProjectSessionContext(
        projectSession,
        projectSessionContextFromProject(useProjectStore.getState().currentProject),
      )) {
        throw new Error(uiText(
          '当前项目已切换，已拒绝保存章节草稿',
          'The project changed, so saving the chapter draft was refused.',
        ))
      }
      this.assertNotCancelled(context)
      if (mainOwned && !alreadySaved
        && JSON.stringify(useProjectStore.getState().currentProject?.novelConfig) !== JSON.stringify(novelConfig))
        throw new Error('GENERATION_DRAFT_AUTHOR_CONFIG_CHANGED')
      const createResult = mainOwned ? await (async () => {
        const handle = context.mainGenerationRunHandle
        if (!handle) throw new Error('GENERATION_COMPOSITION_HANDLE_REQUIRED')
        const saved = await ipc.invokeWithProjectSession(projectSession, 'generation:commit-draft', {
          handle, chapterNumber: this.chapterInfo.chapterNumber, source: 'write',
          ...(this.batchId ? { batchId: this.batchId } : {}),
          expectedCompositionHash: await sha256Hex(cleanDraftText),
        })
        if (saved.content !== cleanDraftText || saved.contentHash !== await sha256Hex(cleanDraftText))
          throw new Error('GENERATION_DRAFT_COMMIT_RECEIPT_MISMATCH')
        return saved
      })() : await (async () => {
        const nextVersion: number = await ipc.invokeWithProjectSession(
          projectSession,
          'db:draft-next-version',
          this.chapterInfo.chapterNumber,
          expectedProjectPath,
        )
        this.assertNotCancelled(context)
        const finalizedDependencies: DraftSourceDependency[] = await Promise.all(
          chapterMaterials.consumedFinalizedSources.map(async source => source.sourceIdentity?.kind === 'finalized'
            ? {
                kind: 'finalized' as const,
                draftId: source.draftId,
                chapterNumber: source.chapterNumber,
                finalizationId: source.sourceIdentity.finalizationId,
                contentHash: source.sourceIdentity.contentHash,
              }
            : {
                kind: 'legacy-finalized' as const,
                draftId: source.draftId,
                chapterNumber: source.chapterNumber,
                contentHash: await sha256Hex(source.content),
              }),
        )
        const finalizedDraftIds = new Set(finalizedDependencies.map(dependency => dependency.draftId))
        const candidateDependencies: DraftSourceDependency[] = await Promise.all(
          selectedCandidateDrafts
            .filter(candidate => admittedCandidateSourceIds.has(`candidate:${candidate.draftId}`)
              && !finalizedDraftIds.has(candidate.draftId))
            .map(async candidate => ({
              draftId: candidate.draftId,
              contentHash: await sha256Hex(candidate.content),
            })),
        )
        const saved = await ipc.invokeWithProjectSession(projectSession, 'db:draft-create', {
          chapterNumber: this.chapterInfo.chapterNumber,
          version: nextVersion,
          source: 'write',
          content: cleanDraftText,
          wordCount: countDraftUnits(cleanDraftText),
          sourceDependencies: [...candidateDependencies, ...finalizedDependencies],
        }, expectedProjectPath)
          return { ...saved, version: nextVersion }
      })()
      const nextVersion = createResult.version
      if (!createResult.success || !createResult.id) {
        throw workflowMainProcessError(context.interfaceLocale, 'error' in createResult ? createResult.error : undefined, '章节草稿保存失败', 'Failed to save the chapter draft.')
      }
      this.assertNotCancelled(context)
      draftPersisted = true
      return this.publishSavedDraft({ context, callbacks, projectSession, expectedProjectPath,
        cleanDraftText, id: createResult.id, nextVersion, mergedGuidance, targetChars })
    } catch (error) {
      if (!mainOwned && !draftPersisted && recoverableDraftCandidate) {
        callbacks.replaceText?.(recoverableDraftCandidate)
        const failureCode = recoveryFailureCode(error)
        const failureReason = error instanceof Error ? error.message : String(error)
        try {
          const result = await ipc.invokeWithProjectSession(
            projectSession,
            'db:recovery-candidate-record',
            {
              runId: context.runId,
              stepId: workflowStepId,
              chapterNumber: this.chapterInfo.chapterNumber,
              chapterTitle: this.chapterInfo.title,
              source: recoveryChapterSource(this.chapterInfo),
              sourceDraft: sourceDraft ? { id: sourceDraft.id, version: sourceDraft.version } : null,
              visibleText: recoverableDraftCandidate,
              failureCode,
              failureReason,
            },
            expectedProjectPath,
          )
          if (!result.success || !result.candidate) {
            throw workflowMainProcessError(context.interfaceLocale, result.error, '存储层拒绝写入', 'Storage rejected the write.')
          }
          callbacks.log(uiText(
            '生成未能安全完成；已收到的可见正文已保存为项目恢复候选，未进入草稿库。',
            'Generation could not complete safely. The visible prose was saved as a project recovery candidate and was not added to the draft library.',
          ))
        } catch (persistenceError) {
          // failureReason 原样进恢复记录供定位；给作者看的说明按界面语言解释登记过的码。
          const failureDetail = shownReason(context, error)
          const persistenceDetail = shownReason(context, persistenceError)
          callbacks.log(uiText(
            `恢复候选保存失败；可见正文仍保留在当前步骤中：${persistenceDetail}`,
            englishWithReason(context.interfaceLocale, 'Saving the recovery candidate failed. The visible prose remains in the current step', persistenceDetail, ': '),
          ))
          throw new Error(uiText(
            `${failureDetail}；恢复候选保存失败：${persistenceDetail}`,
            englishWithReason(context.interfaceLocale, `${failureDetail}; saving the recovery candidate failed`, persistenceDetail, ': '),
          ))
        }
      } else if (!mainOwned && !draftPersisted) {
        callbacks.replaceText?.('')
      }
      throw error
    }
  }

  private async publishSavedDraft({ context, callbacks, projectSession, expectedProjectPath,
    cleanDraftText, id, nextVersion, mergedGuidance, targetChars }: {
    context: CommandExecuteParams['context']; callbacks: CommandExecuteParams['callbacks']
    projectSession: ProjectSessionContext; expectedProjectPath: string
    cleanDraftText: string; id: number; nextVersion: number; mergedGuidance: string; targetChars: number
  }): Promise<string> {
    const uiText = (zh: string, en: string) => workflowUiText(context, zh, en)
    callbacks.replaceText?.(cleanDraftText)

    const pseudoPath = formatResourceUri({ kind: 'draft', id })

    context.data.draft = cleanDraftText
    context.data.draftContent = cleanDraftText
    context.data.draftPath = pseudoPath
    context.data.draftId = id
    context.data.draftVersion = nextVersion
    context.data.chapterNumber = this.chapterInfo.chapterNumber
    context.data.chapterInfo = this.chapterInfo
    context.data.mergedGuidance = mergedGuidance
    context.data.shortSummary = ''

    try {
      const { useDraftStore } = await import('../../../stores/draft-store')
      await useDraftStore.getState().loadAllDrafts(expectedProjectPath, projectSession)
    } catch { /* 忽略 */ }

    try {
      if (!sameProjectSessionContext(
        projectSession,
        projectSessionContextFromProject(useProjectStore.getState().currentProject),
      )) throw new Error(uiText(
        '当前项目已切换，已拒绝打开旧草稿',
        'The project changed, so opening the old draft was refused.',
      ))
      const { useEditorStore } = await import('../../../stores/editor-store')
      useEditorStore.getState().openFile({
        id: pseudoPath,
        name: uiText(
        `第${this.chapterInfo.chapterNumber}章 ${this.chapterInfo.title} v${nextVersion}`,
        `Chapter ${this.chapterInfo.chapterNumber} ${this.chapterInfo.title} v${nextVersion}`,
        ),
        type: 'chapter',
        filePath: pseudoPath,
        content: cleanDraftText,
        savedContent: cleanDraftText,
        draftId: id,
        chapterNumber: this.chapterInfo.chapterNumber,
        draftStatus: 'draft',
        projectKey: expectedProjectPath,
        projectSessionLease: projectSession.leaseId,
      })
    } catch { /* 忽略 */ }

    callbacks.log(uiText(
      `草稿已自动入库保存为版本 v${nextVersion}（${countDraftUnits(cleanDraftText)} 字）`,
      `Draft saved automatically as version v${nextVersion} (${countDraftUnits(cleanDraftText)} ${pluralEn(countDraftUnits(cleanDraftText), 'unit')})`,
    ))
    const units = countDraftUnits(cleanDraftText), { maximum } = draftTargetUnitRange(targetChars)
    if (units > maximum) callbacks.log(uiText(
      `第${this.chapterInfo.chapterNumber}章字数超过约定`,
      `Chapter ${this.chapterInfo.chapterNumber} exceeds the agreed length.`,
    ))
    return cleanDraftText
  }

  private shouldAutoContinue(
    currentText: string,
    targetChars: number,
    rounds: number,
    finishReason: LLMCompletion['finishReason'],
  ): boolean {
    if (rounds >= MAX_AUTO_CONTINUE_ROUNDS) return false
    const currentChars = countDraftUnits(currentText)
    if (currentChars > draftTargetUnitRange(targetChars).maximum) return false
    if (finishReason === 'stop') {
      return currentChars < draftTargetUnitRange(targetChars).minimum
    }
    return finishReason === 'length'
  }

  private async extendDraftIfNeeded(params: {
    session: GenerationSession
    compositionVersion: DraftVisibleTextVersion
    mainOwned?: boolean
    acknowledge?: (outcome: GenerationOutcome, text: string) => Promise<void>
    signal: AbortSignal
    initialDraft: string
    initialRounds?: number
    noProgressRecoveryUsed?: boolean
    initialFinishReason: LLMCompletion['finishReason']
    initialReceipt?: GenerationAttemptReceipt
    targetChars: number
    callbacks: CommandExecuteParams['callbacks']
    context: CommandExecuteParams['context']
    systemRole: string
    chapterInfo: WriterChapterInfo
    globalGuidance: string
    writingStyle: string
    novelConfigFacts: string
    chapterMaterials: string
    reconciliation?: string
    writingLanguage: WritingLanguage
    reasoning: boolean
    onRecoverableCandidate(candidate: string): void
  }): Promise<DraftCandidate> {
    const uiText = (zhCNText: string, enUSText: string) => workflowUiText(
      params.context,
      zhCNText,
      enUSText,
    )
    let draft = params.initialDraft
    let rounds = params.initialRounds ?? 0
    let lastFinishReason = params.initialFinishReason
    let lastReceipt = params.initialReceipt
    let noProgressRecoveryUsed = params.noProgressRecoveryUsed ?? false
    let recoveryPending = false

    if (
      params.reasoning
      && lastFinishReason === 'length'
      && countDraftUnits(draft) < 100
    ) {
      throw new Error(
        uiText(
          '模型的输出预算主要消耗在推理阶段，尚未产生足够正文。无法安全续接隐藏推理过程；' +
            '请关闭模型思考模式、提高最大输出 Tokens，或改用更适合正文创作的非推理模型。',
          'The model spent most of its output budget on reasoning and did not produce enough prose. Hidden reasoning cannot be continued safely. ' +
            'Disable reasoning mode, increase the maximum output tokens, or use a non-reasoning model better suited to drafting.',
        ),
      )
    }

    while (this.shouldAutoContinue(draft, params.targetChars, rounds, lastFinishReason)) {
      if (params.context.cancelled) break
      rounds += 1
      const currentChars = countDraftUnits(draft)
      params.callbacks.log(uiText(
        `  自动续写第 ${rounds} 段：当前约 ${currentChars}/${params.targetChars} 字`,
        `  Auto-continuation ${rounds}: currently about ${currentChars}/${params.targetChars} units`,
      ))

      // 续写额度：未到目标时补足剩余篇幅；已到目标（长度截断）时只允许补完断句并收束。两者都不得越过门禁上限。
      const range = draftTargetUnitRange(params.targetChars)
      const remaining = Math.max(0, params.targetChars - currentChars)
      const ceiling = Math.max(0, range.maximum - currentChars)
      const allowance = remaining > 0 ? Math.min(remaining, ceiling) : Math.min(150, ceiling)
      const visibleDraft = sanitizeDraftText(draft, params.compositionVersion)
      const recoveryInstruction = recoveryPending
        ? promptLanguageText(
            params.writingLanguage,
            '上一轮续写达到输出上限且没有增加足够的新正文，已被全部丢弃。\n'
              + '这是本次任务唯一一次无进展恢复机会：请直接推进下一事件、动作或对话，禁止复述已写末尾。\n\n',
            'The previous continuation reached the output limit without adding enough new prose, so it was discarded in full.\n'
              + 'This is the only no-progress recovery attempt: advance directly to the next event, action, or line of dialogue without repeating the existing ending.\n\n',
          )
        : ''
      const lengthInstruction = remaining > 0
        ? promptLanguageText(
            params.writingLanguage,
            `- 本次续写补足约 ${allowance} 字即可，新增部分绝不超过 ${ceiling} 字；接近时按本章结束状态收束，停在完整句子和自然段落末尾。`,
            `- Add about ${allowance} words in this continuation and never more than ${ceiling}; as you approach that length, close at the chapter's ending state and stop at the end of a complete sentence and paragraph.`,
          )
        : promptLanguageText(
            params.writingLanguage,
            `- 本章已达到目标篇幅：只补完被截断的句子并收束当前场景，新增部分约 ${allowance} 字以内、绝不超过 ${ceiling} 字，不要展开新事件。`,
            `- The chapter has reached its target length: only finish the truncated sentence and close the current scene in about ${allowance} words or fewer, never more than ${ceiling}; do not start new events.`,
          )
      const authorMaterial = draftAuthorMaterialBlock(params.writingLanguage, params)
      const lengthContract = chapterLengthContractText(params.writingLanguage, params.targetChars)
      const continuationPrompt = promptLanguageText(
        params.writingLanguage,
        `${recoveryInstruction}请无缝续写当前章节正文。

【硬性要求】
- 只输出新增正文，不要复述已写内容。
- 根据下方本章已写正文全文，从末尾自然接下去，保持同一场景逻辑或合理转场。
${lengthInstruction}
- 不要输出标题、解释、总结、Markdown、思考过程或“点我继续”。
- 避免重复已写正文中的整句、整段、动作链和意象。
- 不提前写后续章节，只完成本章蓝图允许的内容。

${lengthContract}

${authorMaterial}

【本章已写正文全文】
${visibleDraft}`,
        `${recoveryInstruction}Continue the current chapter seamlessly.

[Requirements]
- Output only new manuscript prose; do not repeat existing text.
- Read the full existing manuscript below and continue naturally from its ending, preserving the same scene logic or making a justified transition.
${lengthInstruction}
- Do not output a title, explanation, summary, Markdown, reasoning, or an interface continuation prompt.
- Avoid repeating complete sentences, paragraphs, action sequences, or imagery from the existing manuscript.
- Complete only the current chapter blueprint; do not advance later chapters.

${lengthContract}

${authorMaterial}

[Full existing manuscript for this chapter]
${visibleDraft}`,
      )

      const preview = createDraftStreamPreview(
        params.callbacks.replaceText,
        rawText => appendVisibleDraftContinuation(draft, visibleDraftStreamText(rawText)),
        draft,
      )
      let outcome: GenerationOutcome
      try {
        outcome = await params.session.complete({
          purpose: recoveryPending
            ? 'chapter-draft-no-progress-recovery'
            : 'chapter-draft-continuation',
          reasoningStage: 'drafting',
          output: 'visible-text',
          budgetDemand: { kind: 'draft-units', writingLanguage: params.writingLanguage, requestedUnits: Math.max(1, allowance), segmentable: false },
          messages: [
            { role: 'system', content: params.systemRole },
            { role: 'user', content: continuationPrompt },
          ],
        }, {
          signal: params.signal,
          ...(!params.mainOwned ? { onChunk: (chunk: string) => {
            if (params.context.cancelled) return
            preview.push(chunk)
          } } : {}),
        })
      } catch (error) {
        params.onRecoverableCandidate(preview.snapshot())
        throw error
      } finally {
        preview.stop()
      }
      const addition = completionFromOutcome(outcome)
      lastReceipt = outcome.receipt
      logDraftAttempt(
        params.callbacks,
        params.context,
        { zhCN: `自动续写第 ${rounds} 段`, enUS: `Auto-continuation ${rounds}` },
        outcome.receipt,
      )
      params.callbacks.log(uiText(
        `  自动续写第 ${rounds} 段响应结束：finishReason=${addition.finishReason}`,
        `  Auto-continuation ${rounds} response ended: finishReason=${addition.finishReason}`,
      ))
      this.assertNotCancelled(params.context)
      const beforeChars = countDraftUnits(draft)
      const visibleAddition = sanitizeDraftText(this.stripThinkingTags(addition.content), params.compositionVersion)
      const candidateDraft = appendVisibleDraftContinuation(
        draft,
        visibleAddition,
        params.compositionVersion,
      )
      const mergedDelta = countDraftUnits(candidateDraft) - beforeChars
      const accepted = addition.finishReason === 'stop' || mergedDelta >= 300
      params.callbacks.log(uiText(
        `  自动续写可见单位：visibleUnitsBefore=${beforeChars} `
          + `candidateVisibleUnits=${countDraftUnits(visibleAddition)} `
          + `mergedDelta=${mergedDelta} accepted=${accepted}`,
        `  Auto-continuation visible units: visibleUnitsBefore=${beforeChars} `
          + `candidateVisibleUnits=${countDraftUnits(visibleAddition)} `
          + `mergedDelta=${mergedDelta} accepted=${accepted}`,
      ))
      if (addition.finishReason === 'length' && mergedDelta < 300) {
        params.callbacks.replaceText?.(draft)
        if (noProgressRecoveryUsed) {
          throw new Error(uiText(
            '唯一一次无进展恢复请求仍未增加足够的新正文，结果未保存。请缩短章节目标后重试。',
            'The single no-progress recovery request still did not add enough new prose, so the result was not saved. Shorten the chapter target and try again.',
          ))
        }
        noProgressRecoveryUsed = true
        recoveryPending = true
        lastFinishReason = addition.finishReason
        params.callbacks.log(uiText(
          '  本轮低增量截断内容已丢弃，将使用剩余预算执行一次无进展恢复请求',
          '  Discarded this low-progress truncated continuation; using the remaining budget for one no-progress recovery request',
        ))
        continue
      }
      await params.acknowledge?.(outcome, candidateDraft)
      draft = candidateDraft
      params.onRecoverableCandidate(draft)
      params.callbacks.replaceText?.(draft)
      lastFinishReason = addition.finishReason
      recoveryPending = false
      if (mergedDelta < 300) break
    }

    this.assertNotCancelled(params.context)
    if (lastFinishReason === 'length'
      && countDraftUnits(draft) > draftTargetUnitRange(params.targetChars).maximum) return { text: draft, finishReason: lastFinishReason }
    if (lastFinishReason !== 'stop') {
      const error = createBoundedCompletionError(lastFinishReason, params.context.uiLocale, lastReceipt, params.context.interfaceLocale)
      const lastFailureCode = lastReceipt?.failureCode
      // 终止类失败（上下文超长、推理耗尽）也要把码带出来，否则界面只能显示「达到长度限制」，
      // 而真正的原因与修法完全不同。
      if (lastFailureCode === 'GENERATION_PROVIDER_FAILED' || lastFailureCode === 'NETWORK_ERROR'
        || lastFailureCode === 'GENERATION_REASONING_EXHAUSTED' || lastFailureCode === 'GENERATION_CONTEXT_LENGTH_EXCEEDED')
        Object.assign(error, { code: lastFailureCode })
      if (lastFinishReason === 'length' && lastFailureCode !== 'GENERATION_REASONING_EXHAUSTED') error.message = uiText(error.message,
        'AI output reached the model maximum length and is incomplete. Increase the maximum output tokens or shorten the task, then try again.')
      throw error
    }

    const lowerBound = draftTargetUnitRange(params.targetChars).minimum
    const draftUnits = countDraftUnits(draft)
    if (draftUnits < lowerBound) throw draftTooShortError(params.context, draftUnits, params.targetChars)

    return { text: draft, finishReason: lastFinishReason }
  }

  private async condenseDraftIfNeeded(params: {
    session: GenerationSession
    compositionVersion: DraftVisibleTextVersion
    acknowledge: (outcome: GenerationOutcome, text: string) => Promise<void>
    signal: AbortSignal
    candidate: DraftCandidate
    alreadyAttempted: boolean
    targetChars: number
    callbacks: CommandExecuteParams['callbacks']
    context: CommandExecuteParams['context']
    systemRole: string
    chapterInfo: WriterChapterInfo
    globalGuidance: string
    writingStyle: string
    novelConfigFacts: string
    chapterMaterials: string
    reconciliation?: string
    writingLanguage: WritingLanguage
  }): Promise<string> {
    const uiText = (zhCNText: string, enUSText: string) => workflowUiText(params.context, zhCNText, enUSText)
    const range = draftTargetUnitRange(params.targetChars)
    const original = () => {
      this.assertNotCancelled(params.context)
      if (params.candidate.finishReason !== 'stop') throw this.createIncompleteCompletionError(params.context, params.candidate.finishReason)
      params.callbacks.replaceText?.(params.candidate.text)
      return params.candidate.text
    }
    const originalUnits = countDraftUnits(params.candidate.text)
    if (originalUnits <= range.maximum || params.alreadyAttempted) return original()
    params.callbacks.log(uiText(
      `  正文约 ${originalUnits} 字，超出参考上限 ${range.maximum} 字，执行唯一一次压缩修订`,
      `  Draft is about ${originalUnits} units, above the reference maximum of ${range.maximum}; running the single condense revision`,
    ))
    // 顺序：任务与硬性要求 → 作者资料块 → 篇幅合同 → 待压缩正文；固定执行规则在 system。
    const authorMaterial = draftAuthorMaterialBlock(params.writingLanguage, params)
    const lengthContract = chapterLengthContractText(params.writingLanguage, params.targetChars)
    // 篇幅现状：告知模型待压缩正文当前长度与需删量（只说“须落入区间”时，模型常原样返回而压缩不足）。
    // 压缩仅在 originalUnits > range.maximum 时触发，故 cutUnits > 0；ceilUnits 不超过 range.maximum 且必大于 aimUnits。
    const aimUnits = Math.round(params.targetChars * 0.89)
    const ceilUnits = Math.min(range.maximum, Math.max(Math.round(params.targetChars * 1.05), aimUnits + 1))
    const cutUnits = originalUnits - aimUnits
    const cutPercent = Math.round(cutUnits / originalUnits * 100)
    const condensePrompt = promptLanguageText(
      params.writingLanguage,
      `请把下面的本章正文压缩修订到可接受篇幅内，输出修订后的完整正文。

【篇幅现状】待压缩正文当前约 ${originalUnits} 字，超出上限。请压缩到约 ${aimUnits} 字（参考上限 ${ceilUnits} 字），即删去约 ${cutUnits} 字，约占全文 ${cutPercent}%。做法：逐段压缩，每段都删减描写、重复动作和心理，不要只删某一段。

【硬性要求】
- 修订后正文建议在 ${range.minimum}–${range.maximum} 字之间；完整事件和作者事实优先，仍超长时保留完整正文。按下方篇幅合同写到约 ${Math.round(params.targetChars * 0.85)}–${params.targetChars} 字。
- 保留本章蓝图中的全部必需事件、作者任务和情节事实，保留人物身份与关系，保留本章结尾的收束与钩子。
- 只通过删减冗余描写、重复动作、重复心理和啰嗦对话来缩短；不得新增情节、人物、设定或事实，不得改变事件顺序与因果。
- 只输出修订后的完整正文；不要输出标题、解释、总结、Markdown、思考过程或“点我继续”。

${authorMaterial}

${lengthContract}

【待压缩正文】
${params.candidate.text}`,
      `Condense the chapter manuscript below into the acceptable length and output the complete revised manuscript.

[Current length] The manuscript to condense is about ${originalUnits} words, above the ceiling. Condense it to about ${aimUnits} words (reference maximum ${ceilUnits} words), which means cutting about ${cutUnits} words, roughly ${cutPercent}% of the text. Method: condense paragraph by paragraph, trimming description, repeated actions, and repeated introspection in every paragraph rather than cutting only one part.

[Requirements]
- Aim for between ${range.minimum} and ${range.maximum} words; complete events and author facts take priority, and a longer complete manuscript is retained. Following the length contract below, aim for about ${Math.round(params.targetChars * 0.85)}-${params.targetChars} words.
- Keep every required event, author task, and plot fact from the chapter blueprint, keep character identities and relationships, and keep the chapter ending and hook.
- Shorten only by cutting redundant description, repeated actions, repeated introspection, and wordy dialogue; do not add plot, characters, setting, or facts, and do not change event order or causality.
- Output only the complete revised manuscript; do not output a title, explanation, summary, Markdown, reasoning, or an interface continuation prompt.

${authorMaterial}

${lengthContract}

[Manuscript to condense]
${params.candidate.text}`,
    )
    let outcome: GenerationOutcome
    try {
      outcome = await params.session.complete({
        purpose: DRAFT_CONDENSE_PURPOSE,
        reasoningStage: 'drafting',
        output: 'visible-text',
        budgetDemand: { kind: 'draft-units', writingLanguage: params.writingLanguage, requestedUnits: params.targetChars, segmentable: false },
        messages: [
          { role: 'system', content: params.systemRole },
          { role: 'user', content: condensePrompt },
        ],
      }, { signal: params.signal })
    } catch (error) {
      if (params.context.cancelled || params.signal.aborted) throw error
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
      if (code !== 'GENERATION_PROVIDER_FAILED' && code !== 'NETWORK_ERROR' && code !== 'GENERATION_CONTEXT_LENGTH_EXCEEDED') throw error
      const detail = shownReason(params.context, error)
      params.callbacks.log(uiText(
        `  压缩修订未完成，保留原稿：${detail}`,
        englishWithReason(params.context.interfaceLocale, '  Condense revision did not complete; keeping the original draft', detail, ': '),
      ))
      return original()
    }
    this.assertNotCancelled(params.context)
    if (outcome.finishReason === 'cancelled') throw this.createIncompleteCompletionError(params.context, 'cancelled')
    logDraftAttempt(params.callbacks, params.context, { zhCN: '压缩修订', enUS: 'Condense revision' }, outcome.receipt)
    const condensed = sanitizeDraftText(this.stripThinkingTags(outcome.content), params.compositionVersion)
    const units = countDraftUnits(condensed)
    const accepted = outcome.finishReason === 'stop' && units >= range.minimum
    params.callbacks.log(uiText(
      `  压缩修订响应结束：finishReason=${outcome.finishReason} visibleUnits=${units} accepted=${accepted}`,
      `  Condense revision response ended: finishReason=${outcome.finishReason} visibleUnits=${units} accepted=${accepted}`,
    ))
    if (!accepted) return original()
    await params.acknowledge(outcome, condensed)
    params.callbacks.replaceText?.(condensed)
    return condensed
  }

  // --- 抽取自原文件的辅助方法 ---
  /**
   * 决定哪些设定页字段算「作者独立事实」。
   *
   * 判据在 `selectAuthoredConfigFacts` 里，写稿、审稿、修稿共用同一份实现：
   *   - 架构已有对应内容 → 设定页那一栏让位
   *   - 角色卡里已有这个人 → 自由文本让位（角色卡是结构化事实）
   *
   * 传 `rosterNames` 是为了第二条：不知道卡里有哪些人，就没法判断
   * 自由文本是在补充还是在重复。
   */
  private async readAuthoredConfigFacts(
    projectPath: string,
    projectSession: ProjectSessionContext,
    _chapterNumber: number,
    config: ConfigFactsSource,
    rosterNames: readonly string[],
  ): Promise<string[]> {
    const core = await ipc.invokeWithProjectSession(projectSession, 'db:project-core-get', projectPath)
    return selectAuthoredConfigFacts(
      { premise: core?.premise, worldbuilding: core?.worldbuilding, rosterNames },
      config,
    ).facts
  }

  private async readArchitecture(
    projectPath: string,
    projectSession: ProjectSessionContext,
    chapterNumber: number,
    authoredConfigFacts: readonly string[],
  ): Promise<string> {
    const core = await ipc.invokeWithProjectSession(projectSession, 'db:project-core-get', projectPath)
    const duplicates = exactParagraphs(authoredConfigFacts)
    const parts: string[] = []
    if (core?.premise) parts.push(withoutExactParagraphDuplicates(core.premise, duplicates))
    if (core?.worldbuilding) parts.push(withoutExactParagraphDuplicates(core.worldbuilding, duplicates))
    if (core?.synopsis) {
      parts.push(withoutExactParagraphDuplicates(
        synopsisForDraftChapter(core.synopsis, chapterNumber),
        duplicates,
      ))
    }
    return parts.filter(Boolean).join('\n\n---\n\n')
  }

  private async readProjectPrompts(
    projectPath: string,
    projectSession: ProjectSessionContext,
    writingLanguage: WritingLanguage,
  ): Promise<string> {
    try {
      const files = await ipc.invokeWithProjectSession(
        projectSession,
        'fs:list-dir',
        `${projectPath}/${DIR_PROMPTS}`,
        projectPath,
      )
      const mdFiles = files.filter((f: { isDir: boolean; name: string }) => !f.isDir && f.name.endsWith('.md'))
      if (mdFiles.length === 0) return ''
      const parts: string[] = []
      for (const f of mdFiles) {
        const result = await ipc.invokeWithProjectSession(projectSession, 'fs:read-file', f.path, projectPath)
        if (result.success && result.content.trim()) {
          parts.push(promptLanguageText(
            writingLanguage,
            `## 项目专属指导（${f.name.replace(/\.md$/, '')}）\n${result.content.trim()}`,
            `## Project-specific guidance (${f.name.replace(/\.md$/, '')})\n${result.content.trim()}`,
          ))
        }
      }
      return parts.join('\n\n')
    } catch { return '' }
  }

  private async readFinalizedMaterials(
    projectPath: string,
    currentChapter: number,
    projectSession: ProjectSessionContext,
    currentEntities: readonly string[],
  ): Promise<{ sources: FinalizedMaterialSource[]; locatedFactCandidates: number }> {
    const FULL_WINDOW = 5
    let finalizedContinuity: FinalizedContinuityProjection[] = []
    try {
      finalizedContinuity = await ipc.invokeWithProjectSession(
        projectSession,
        'db:continuity-list-before',
        currentChapter,
        projectPath,
      )
    } catch { /* Optional derived index may be unavailable; finalized prose still loads below. */ }

    const selected = finalizedContinuity.flatMap(projection => {
      const isRecent = projection.chapterNumber >= currentChapter - FULL_WINDOW
      const factEvidence = (projection.facts ?? []).filter(fact => {
        const entityRelevant = fact.entities.some(entity => currentEntities.includes(entity))
          || currentEntities.some(entity => (
            fact.statement.includes(entity) || fact.evidence.includes(entity)
          ))
        return isRecent || entityRelevant
      }).map(fact => fact.evidence).filter(Boolean)
      const candidateEvidence = (projection.characterStateCandidates ?? [])
        .filter(candidate => isRecent || currentEntities.includes(candidate.characterName))
        .map(candidate => candidate.value || candidate.characterName)
        .filter(Boolean)
      const evidence = [...new Set([...factEvidence, ...candidateEvidence])]
      return evidence.length > 0 ? [{ projection, evidence }] : []
    }).sort((left, right) => right.projection.chapterNumber - left.projection.chapterNumber).slice(0, 12)

    const sources: FinalizedMaterialSource[] = []
    for (const { projection, evidence } of selected) {
      try {
        const sourceDraftId = projection.sourceStatus === 'stale' && projection.currentFinalizedDraftId
          ? projection.currentFinalizedDraftId : projection.draftId
        const sourceRead = await ipc.invokeWithProjectSession(
          projectSession,
          'db:continuity-read-source',
          sourceDraftId,
          projectPath,
        )
        const content = sourceRead.status === 'valid'
          ? sourceRead.snapshot.content
          : sourceRead.status === 'legacy'
            ? sourceRead.content
            : ''
        if (projection.chapterNumber === currentChapter - 1 && !content.trim()) continue
        sources.push({
          chapterNumber: projection.chapterNumber,
          draftId: sourceDraftId,
          title: sourceRead.status === 'valid' ? sourceRead.snapshot.chapterTitle : sourceRead.status === 'legacy' ? sourceRead.chapterTitle : projection.chapterTitle,
          content,
          evidence,
          includeEnding: projection.chapterNumber === currentChapter - 1,
          sourceStatus: sourceRead.status === 'invalid'
            ? 'invalid'
            : sourceRead.status === 'legacy'
              ? 'legacy'
              : projection.sourceStatus ?? 'current',
          ...(sourceRead.status === 'valid'
            ? {
                sourceIdentity: {
                  kind: 'finalized' as const,
                  finalizationId: sourceRead.snapshot.source.finalizationId,
                  contentHash: sourceRead.snapshot.source.contentHash,
                },
              }
            : sourceRead.status === 'legacy'
              ? { sourceIdentity: { kind: 'legacy-finalized' as const } }
              : {}),
        })
      } catch {
        if (projection.chapterNumber === currentChapter - 1) continue
        sources.push({
          chapterNumber: projection.chapterNumber,
          draftId: projection.draftId,
          title: projection.chapterTitle,
          content: '',
          evidence,
          includeEnding: projection.chapterNumber === currentChapter - 1,
          sourceStatus: 'invalid',
        })
      }
    }

    if (!sources.some(source => (
      source.chapterNumber === currentChapter - 1
      && source.sourceStatus !== 'invalid'
      && Boolean(source.content.trim())
    ))) {
      try {
        const meta = await ipc.invokeWithProjectSession(
          projectSession,
          'db:draft-get-finalized',
          currentChapter - 1,
          projectPath,
        )
        if (meta) {
          try {
            const sourceRead = await ipc.invokeWithProjectSession(
              projectSession,
              'db:continuity-read-source',
              meta.id,
              projectPath,
            )
            sources.push({
              chapterNumber: currentChapter - 1,
              draftId: meta.id,
              title: sourceRead.status === 'valid'
                ? sourceRead.snapshot.chapterTitle
                : sourceRead.status === 'legacy'
                  ? sourceRead.chapterTitle
                  : meta.chapterTitle ?? '',
              content: sourceRead.status === 'valid'
                ? sourceRead.snapshot.content
                : sourceRead.status === 'legacy'
                  ? sourceRead.content
                  : '',
              evidence: [],
              includeEnding: true,
              sourceStatus: sourceRead.status === 'valid' ? 'current' : sourceRead.status,
              ...(sourceRead.status === 'valid'
                ? {
                    sourceIdentity: {
                      kind: 'finalized' as const,
                      finalizationId: sourceRead.snapshot.source.finalizationId,
                      contentHash: sourceRead.snapshot.source.contentHash,
                    },
                  }
                : sourceRead.status === 'legacy'
                  ? { sourceIdentity: { kind: 'legacy-finalized' as const } }
                  : {}),
            })
          } catch {
            sources.push({
              chapterNumber: currentChapter - 1,
              draftId: meta.id,
              title: meta.chapterTitle ?? '',
              content: '',
              evidence: [],
              includeEnding: true,
              sourceStatus: 'invalid',
            })
          }
        }
      } catch { /* Existing guard owns absence; do not invent a source identity. */ }
    }
    return { sources, locatedFactCandidates: selected.reduce((sum, item) => sum + item.evidence.length, 0) }
  }
}
