import { chapterTimeContinuity } from '../../../shared/chapter-time-continuity'
import { displayedErrorMessage } from '../../../i18n/app-errors'
import {
  sanitizeDraftText,
  composeDraftVisibleContinuation,
  DRAFT_VISIBLE_TEXT_VERSION,
  type DraftVisibleTextVersion,
} from '../../../shared/draft-visible-text'
import { isWorkflowCancellation } from '../workflow-cancellation'
import { createWorkflowMainGenerationRuntime, type WorkflowMainGenerationRequest } from '../workflow-main-generation'
import type { MainGenerationRunHandle } from '../../generation/generation-runtime'
import {
  type CommandExecuteParams,
  type LLMCompletion,
} from './base-command'
import {
  workflowUiText,
} from '../workflow-project-session'
import type { ChapterInfo } from '../chapter-workflow'
import {
  type CreateGenerationRuntimeOptions,
  type GenerationRuntime,
} from '../../generation/generation-runtime'
import {
  type GenerationAttemptReceipt,
  type GenerationOutcome,
} from '../../generation/generation-harness'
import type { WritingLanguage } from '../../../shared/writing-language'
import { parseChapterThreadTasks, type ChapterThreadTask } from '../../../shared/narrative-thread'
import { threadScheduleNote } from '../chapter-context-readers'
import { promptLanguageText } from '../../prompt-language'
import { draftTargetUnitRange } from '../../../shared/draft-units'
import type { RecoveryChapterSource } from '../../../shared/recovery-candidate'
import type { CharacterTimelinePromptLines } from '../../../shared/character-timeline-prompt'
import type { SelectedCandidateDraft } from '../chapter-materials'

export const MAX_AUTO_CONTINUE_ROUNDS = 7
const NEXT_CHAPTER_HEAD_MAX_CHARS = 1200
const CROSS_CHAPTER_REUSE_CJK_NGRAM_CHARS = 8
const CROSS_CHAPTER_REUSE_ENGLISH_NGRAM_CHARS = 20
const CROSS_CHAPTER_REUSE_LONG_RUN_CHARS = 80
const STREAM_PREVIEW_INTERVAL_MS = 250

type ChapterHeading = Readonly<{
  lineIndex: number
  from: number
  to: number
  markdownLevel: number
}>

function parseChapterHeading(line: string, lineIndex: number): ChapterHeading | null {
  const match = /^\s*(?:(#{1,6})[\t ]+)?(?:第\s*([1-9]\d*)(?:\s*[–—-]\s*([1-9]\d*))?\s*章|Chapters?[\t ]+([1-9]\d*)(?:[\t ]*[–—-][\t ]*([1-9]\d*))?)(?=[\t ]*(?:[:：.．—-]|$))/iu.exec(line)
  if (!match) return null
  // Bare headings must use the production outline's explicit title separator.
  if (!match[1] && !/^[\t ]*[:：]\s*\S/u.test(line.slice(match[0].length))) return null
  const from = Number(match[2] ?? match[4])
  const to = Number(match[3] ?? match[5] ?? from)
  return {
    lineIndex,
    from,
    to,
    markdownLevel: match[1]?.length ?? 0,
  }
}

/**
 * Project an explicitly chapter-structured synopsis onto one chapter without
 * cutting any selected section. Ambiguous or unlocatable structures stay
 * verbatim so author facts are never discarded on a guess.
 */
export function synopsisForDraftChapter(synopsis: string, chapterNumber: number): string {
  // Quoted examples can contain chapter-like headings; do not interpret them.
  if (/^\s*(?:`{3,}|~{3,})/mu.test(synopsis)) return synopsis.trim()
  const lines = synopsis.trim().split(/\r?\n/u)
  const headings = lines
    .map((line, lineIndex) => parseChapterHeading(line, lineIndex))
    .filter((heading): heading is ChapterHeading => heading !== null)
  if (headings.length < 2) return synopsis.trim()

  const firstLevel = headings[0]!.markdownLevel
  const hasConsistentHeadingStyle = headings.every(heading => heading.markdownLevel === firstLevel)
  const hasStrictChapterOrder = headings.every((heading, index) => (
    heading.from <= heading.to
    && (index === 0 || heading.from > headings[index - 1]!.to)
  ))
  const currentHeadings = headings.filter(heading => heading.from <= chapterNumber && chapterNumber <= heading.to)
  if (!hasConsistentHeadingStyle || !hasStrictChapterOrder || currentHeadings.length !== 1) {
    return synopsis.trim()
  }

  const headingsByLine = new Map(headings.map(heading => [heading.lineIndex, heading]))
  let activeRange: Pick<ChapterHeading, 'from' | 'to'> | null = null
  const projected: string[] = []
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!
    const chapterHeading = headingsByLine.get(lineIndex)
    if (chapterHeading) {
      activeRange = chapterHeading
    } else {
      const markdownHeading = /^\s*(#{1,6})\s+/u.exec(line)
      if (markdownHeading && (firstLevel === 0 || markdownHeading[1]!.length <= firstLevel)) {
        activeRange = null
      }
    }
    if (
      activeRange === null
      || (activeRange.from <= chapterNumber && chapterNumber <= activeRange.to)
    ) projected.push(line)
  }
  return projected.join('\n').trim()
}

export function exactParagraphs(values: readonly string[]): ReadonlySet<string> {
  return new Set(values.flatMap(value => (
    value.split(/\r?\n\s*\r?\n/u).map(paragraph => paragraph.trim()).filter(Boolean)
  )))
}

export function withoutExactParagraphDuplicates(content: string, duplicates: ReadonlySet<string>): string {
  return content
    .split(/\r?\n\s*\r?\n/u)
    .map(paragraph => paragraph.trim())
    .filter(paragraph => paragraph && !duplicates.has(paragraph))
    .join('\n\n')
}

const THINKING_TAGS = ['<think>', '</think>'] as const

/**
 * Convert the cumulative raw stream into safe provisional prose. A suffix that
 * could still become a thinking tag is withheld so split tags never flash in
 * the writing panel before the next chunk arrives.
 */
export function visibleDraftStreamText(rawText: string): string {
  const lower = rawText.toLowerCase()
  let safeEnd = rawText.length
  const longestTag = Math.max(...THINKING_TAGS.map(tag => tag.length))
  for (let length = 1; length < longestTag && length <= rawText.length; length += 1) {
    const suffix = lower.slice(-length)
    if (THINKING_TAGS.some(tag => tag.startsWith(suffix))) {
      safeEnd = rawText.length - length
    }
  }
  return sanitizeDraftText(rawText.slice(0, safeEnd))
}

export function createDraftStreamPreview(
  replaceText: ((text: string) => void) | undefined,
  composeVisibleText: (rawText: string) => string,
  initialRenderedText = '',
): { push(chunk: string): void; snapshot(): string; stop(): void } {
  let active = true
  let rawText = ''
  let renderedText = initialRenderedText
  let lastRenderedAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const render = () => {
    timer = undefined
    if (!active || !replaceText) return
    const nextText = composeVisibleText(rawText)
    if (nextText === renderedText) return
    renderedText = nextText
    lastRenderedAt = Date.now()
    replaceText(nextText)
  }

  return {
    push(chunk) {
      if (!active) return
      rawText += chunk
      if (!replaceText || timer) return
      if (lastRenderedAt === 0) {
        render()
        return
      }
      const delay = Math.max(0, STREAM_PREVIEW_INTERVAL_MS - (Date.now() - lastRenderedAt))
      timer = setTimeout(render, delay)
    },
    snapshot() {
      return composeVisibleText(rawText)
    },
    stop() {
      active = false
      if (timer) clearTimeout(timer)
      timer = undefined
    },
  }
}

export const DRAFT_GENERATION_BUDGET = Object.freeze({
  maxAttempts: 9,
  maxRequestedOutputTokens: 32_768,
  maxRequestedOutputTokensPerAttempt: 8192,
  deadlineMs: 20 * 60_000,
})

export interface GenerateDraftCommandDependencies {
  createRuntime(options: CreateGenerationRuntimeOptions, mainRequest?: WorkflowMainGenerationRequest): Promise<GenerationRuntime>
}

export interface GenerateDraftCommandOptions {
  /** Exact saved draft versions selected by this batch; never inferred as finalized history. */
  readonly selectedCandidateDrafts?: readonly SelectedCandidateDraft[]
  readonly resumeHandle?: MainGenerationRunHandle
  readonly batchId?: string
  readonly dependencies?: Partial<GenerateDraftCommandDependencies>
}

export const DEFAULT_DEPENDENCIES: GenerateDraftCommandDependencies = {
  createRuntime: (_options, mainRequest) => {
    if (!mainRequest) throw new Error('DRAFT_MAIN_GENERATION_REQUEST_REQUIRED')
    return createWorkflowMainGenerationRuntime(mainRequest)
  },
}

export type WriterChapterInfo = Pick<ChapterInfo,
  | 'chapterNumber'
  | 'title'
  | 'role'
  | 'purpose'
  | 'characters'
  | 'keyEvents'
  | 'suspenseHook'
  | 'chapterStart'
  | 'chapterEnd'
  | 'keepOut'
  | 'pov'
  | 'userGuidance'
  | 'notes'
  | 'threadTasks'
> & {
  /**
   * 本章「【第N章必现】」的具体要求。
   *
   * 这些行本来就在作者文本里（世界观、前提、角色备注），会随材料一起进 prompt。
   * 但混在三千字世界观中间，模型很容易漏。单独列出来当硬目标，
   * 与蓝图 keyEvents、线索任务并列——它们是同一类东西：这一章必须写到的事。
   *
   * 来源由 `collectMustShowSources` 统一收集，和审稿用同一份，
   * 避免「写稿没收到、审稿判没写」。
   */
  mustShow?: readonly string[]
}

/** Keep workflow metadata out of both initial and continuation writer prompts. */
export function toWriterChapterInfo(
  chapterInfo: ChapterInfo,
  threadTasks: readonly ChapterThreadTask[],
  mustShow: readonly string[],
): WriterChapterInfo {
  return {
    chapterNumber: chapterInfo.chapterNumber,
    title: chapterInfo.title,
    role: chapterInfo.role,
    purpose: chapterInfo.purpose,
    characters: chapterInfo.characters,
    keyEvents: chapterInfo.keyEvents,
    suspenseHook: chapterInfo.suspenseHook,
    ...(chapterInfo.chapterStart?.trim() ? { chapterStart: chapterInfo.chapterStart.trim() } : {}),
    ...(chapterInfo.chapterEnd?.trim() ? { chapterEnd: chapterInfo.chapterEnd.trim() } : {}),
    ...(chapterInfo.keepOut?.trim() ? { keepOut: chapterInfo.keepOut.trim() } : {}),
    ...(chapterInfo.pov?.trim() ? { pov: chapterInfo.pov.trim() } : {}),
    userGuidance: chapterInfo.userGuidance,
    ...(chapterInfo.notes?.trim() ? { notes: chapterInfo.notes } : {}),
    ...(threadTasks.length ? { threadTasks } : {}),
    ...(mustShow.length ? { mustShow } : {}),
  }
}

/** 恢复只认开跑时记下的任务；记录里没有这一项的旧运行不补任务。 */
export function recordedThreadTasks(authorInputs: readonly { id: string; text: string }[]): ChapterThreadTask[] | null {
  const text = authorInputs.find(input => input.id === 'draft:chapter-info')?.text
  if (text === undefined) return null
  const recorded = (JSON.parse(text) as { threadTasks?: unknown }).threadTasks
  return recorded === undefined ? [] : parseChapterThreadTasks(recorded)
}

export const CHARACTER_TIMELINE_INPUT_ID = 'draft:character-timeline'

/** 恢复只认开跑时记下的时间线；旧运行没有这一项，所有角色沿用档案原来的行，提示词才对得上当初的哈希。 */
export function recordedCharacterTimeline(authorInputs: readonly { id: string; text: string }[]): CharacterTimelinePromptLines {
  const text = authorInputs.find(input => input.id === CHARACTER_TIMELINE_INPUT_ID)?.text
  return text === undefined ? {} : JSON.parse(text) as CharacterTimelinePromptLines
}

export function threadTaskLines(tasks: readonly ChapterThreadTask[]): { zhCN: string[]; enUS: string[] } {
  return {
    zhCN: tasks.map(task => `- 本章推进或回收：${task.title}（${threadScheduleNote(task.schedule).zhCN}；作者意图：${task.authorIntent}）`),
    enUS: tasks.map(task => `- Advance or resolve in this chapter: ${task.title} (${threadScheduleNote(task.schedule).enUS}; author intent: ${task.authorIntent})`),
  }
}

export function hasSubstantialPreviousChapterReuse(
  previousEnding: string,
  draft: string,
  writingLanguage: WritingLanguage,
): boolean {
  const ngramCharacters = writingLanguage === 'en-US'
    ? CROSS_CHAPTER_REUSE_ENGLISH_NGRAM_CHARS
    : CROSS_CHAPTER_REUSE_CJK_NGRAM_CHARS
  const normalize = (text: string) => text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
  const previous = normalize(previousEnding)
  const nextHead = normalize(draft.slice(0, NEXT_CHAPTER_HEAD_MAX_CHARS))
  if (previous.length < ngramCharacters || nextHead.length < ngramCharacters) {
    return false
  }

  const previousNgrams = new Set<string>()
  for (let index = 0; index <= previous.length - ngramCharacters; index += 1) {
    previousNgrams.add(previous.slice(index, index + ngramCharacters))
  }

  const covered = new Uint8Array(nextHead.length)
  for (let index = 0; index <= nextHead.length - ngramCharacters; index += 1) {
    if (!previousNgrams.has(nextHead.slice(index, index + ngramCharacters))) continue
    for (let offset = index; offset < index + ngramCharacters; offset += 1) {
      covered[offset] = 1
    }
  }

  let runLength = 0
  for (let index = 0; index <= covered.length; index += 1) {
    if (covered[index]) {
      runLength += 1
      continue
    }
    if (runLength >= CROSS_CHAPTER_REUSE_LONG_RUN_CHARS) return true
    runLength = 0
  }
  return false
}

export function observeWorkflowCancellation(context: CommandExecuteParams['context']): {
  signal: AbortSignal
  dispose(): void
} {
  const controller = new AbortController()
  const timer = setInterval(() => {
    if (context.cancelled) controller.abort()
  }, 25)
  if (context.cancelled) controller.abort()
  return {
    signal: controller.signal,
    dispose: () => clearInterval(timer),
  }
}

export function logDraftAttempt(
  callbacks: CommandExecuteParams['callbacks'],
  context: CommandExecuteParams['context'],
  phase: { zhCN: string; enUS: string },
  receipt: GenerationAttemptReceipt,
): void {
  callbacks.log(workflowUiText(
    context,
    `  ${phase.zhCN}：本次请求输出额度 ${receipt.budget.requestedOutputTokens}` +
      `（单次额度 ${receipt.budget.maxRequestedOutputTokensPerAttempt}，` +
      `累计 ${receipt.budget.cumulativeRequestedOutputTokens}/${receipt.budget.maxRequestedOutputTokens}）`,
    `  ${phase.enUS}: request output allowance ${receipt.budget.requestedOutputTokens} ` +
      `(per-attempt allowance ${receipt.budget.maxRequestedOutputTokensPerAttempt}, ` +
      `cumulative ${receipt.budget.cumulativeRequestedOutputTokens}/${receipt.budget.maxRequestedOutputTokens})`,
  ))
}

export function completionFromOutcome(outcome: GenerationOutcome): LLMCompletion {
  return { content: outcome.content, finishReason: outcome.finishReason, receipt: outcome.receipt }
}

export function workflowGenerationModelId(context: CommandExecuteParams['context']): string | undefined {
  return context.generationModelId?.trim() || undefined
}

export function recoveryFailureCode(error: unknown): string {
  if (isWorkflowCancellation(error)) return 'CANCELLED'
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code.slice(0, 160)
  }
  return 'GENERATION_FAILED'
}

export type DraftCandidate = { text: string; finishReason: 'stop' | 'length' }

export function draftTooShortError(
  context: CommandExecuteParams['context'],
  units: number,
  targetUnits: number,
): Error {
  return new Error(workflowUiText(
    context,
    `模型已声明生成结束，但正文仅约 ${units}/${targetUnits} 字，明显未达到章节目标，结果未保存。` +
      '请提高最大输出 Tokens、降低本章目标字数，或改用输出能力更强的模型后重试。',
    `The model reported completion, but the draft is only about ${units}/${targetUnits} units and clearly misses the chapter target, so it was not saved. ` +
      'Increase the maximum output tokens, lower the chapter target, or use a model with greater output capacity and try again.',
  ))
}

export function chapterLengthContractText(writingLanguage: WritingLanguage, targetUnits: number): string {
  const { minimum, maximum } = draftTargetUnitRange(targetUnits)
  const aimLow = Math.round(targetUnits * 0.85)
  return promptLanguageText(
    writingLanguage,
    `【本章篇幅合同】\n目标 ${targetUnits} 字（按汉字计，不含标点）；请写到约 ${aimLow}–${targetUnits} 字。${maximum} 字是参考上限，超出时只提示并保留完整正文；少于 ${minimum} 字会被退回。篇幅紧张时，压缩描写与过渡、减少场景数量，而不是删掉必需事件；本章蓝图中的全部作者任务和必需事件都要落实，不得删除、改写或截断，也不要为凑字数增加无关内容。`,
    `[Chapter length contract]\nTarget: ${targetUnits} words (counted as words, excluding punctuation); aim for about ${aimLow}-${targetUnits} words. ${maximum} words is a reference maximum; longer complete drafts are kept with a notice. Drafts under ${minimum} words are rejected. When space is tight, compress description and transitions and use fewer scenes rather than dropping required events; realize every author task and required event in the chapter blueprint without deleting, rewriting, or truncating them, and do not add unrelated content to fill space.`,
  )
}

/**
 * 固定解释规则与作者原文分开角色；规则只由写作语言、是否有前驱、有无线索任务决定，不随作者原文变化。
 * 首稿、续写、压缩和历史恢复共用规则，但不扩大各次请求的操作范围。
 */
export function chapterExecutionContractText(writingLanguage: WritingLanguage, chapterInfo: WriterChapterInfo): {
  rules: string
  authorItems: string
} {
  const executionItems = [
    { zhCN: '必需事件', enUS: 'Required events', value: chapterInfo.keyEvents },
    { zhCN: '章节钩子', enUS: 'Chapter hook', value: chapterInfo.suspenseHook },
    { zhCN: '本章起点', enUS: 'Chapter start', value: chapterInfo.chapterStart },
    { zhCN: '本章终点', enUS: 'Chapter end', value: chapterInfo.chapterEnd },
    { zhCN: '本章不要写（严格禁止）', enUS: 'Keep out of this chapter (strictly forbidden)', value: chapterInfo.keepOut },
    { zhCN: '视角人物', enUS: 'Point of view', value: chapterInfo.pov },
    { zhCN: '作者本章指导', enUS: 'Author guidance for this chapter', value: chapterInfo.userGuidance },
    { zhCN: '章节要点/备注', enUS: 'Chapter notes', value: chapterInfo.notes },
    /*
     * 本章「【第N章必现】」。
     *
     * 这些行原本只存在于作者文本（世界观、前提、角色备注）里，随材料一起进 prompt，
     * 混在几千字中间很容易被漏掉。列进「本章执行合同」当硬目标，
     * 和必需事件同一级别——它们本来就是同一类东西：这一章不能少的事。
     */
    {
      zhCN: '本章必现',
      enUS: 'Must appear this chapter',
      value: chapterInfo.mustShow?.length ? chapterInfo.mustShow.join('；') : undefined,
    },
  ]
  const threadTasks = threadTaskLines(chapterInfo.threadTasks ?? [])
  const zhItems = [...executionItems.flatMap(item => item.value?.trim() ? [`- ${item.zhCN}: ${item.value}`] : []), ...threadTasks.zhCN].join('\n')
  const enItems = [...executionItems.flatMap(item => item.value?.trim() ? [`- ${item.enUS}: ${item.value}`] : []), ...threadTasks.enUS].join('\n')
  const hasPredecessor = chapterInfo.chapterNumber > 1
  const hasThreadTasks = threadTasks.zhCN.length > 0
  const rules = promptLanguageText(
    writingLanguage,
    `【本章执行合同】
【作者本章任务】按作者原文含义遵循：明确要求在本章发生的事件与收束须由正文动作或结果落实；持续状态、知情边界、禁止事项和文风要求是叙述约束，不要仅为证明遵守而新增或反复确认动作、对话或解释。悬念按原文揭示时点处理，留待后文的事不得提前写成已完成；作者明确要求的回顾、回忆、动作、揭示或反复仍按原文执行。后一项动作必须承接正文实际形成的物品持有、人物知情和计划完成状态。
【本章可推进的事件】可以写与既有事实相容的新行动和结果；普通无代价情节无需增加代价。${hasThreadTasks ? `
【伏笔线索任务】「本章推进或回收」下的线索（到期、逾期或作者指定本章推进），本章正文必须让每条都有实质变化：写出新的线索、行动、代价或真相，或按作者意图把它收束；只让人物提一句或由旁白概括不算推进。` : ''}${hasPredecessor ? `
【前文已定稿事实】本章蓝图、章节计划或必需事件的措辞与已定稿章节中确立的事实（包括作者在定稿中的最新更正）冲突时，以定稿事实为准：按与定稿事实一致的方式落实该条目，不得把已撤回、取消或被取代的计划追溯写成已执行。人物身份、物品持有、人物知情、付款与收回及事件时点应承接前文；付款、收回、失去等状态改变必须按事件先后写清，不能把同一笔钱款或物品同时写成已收回与仍然失去。
【前文计划与本章决定】人物的等待、暂停或撤回是当时的计划状态，不是作者禁令；本章可以先写出人物基于既有事实作出的新决定、理由及连续性依据，再推进或替换计划，但不能违反作者明确禁令、必需呈现或既成事实。
【本章事件兑现】作者或本章蓝图要求在本章发生的事件，必须在本章通过具体行动及其实际后果发生；复述、确认或记账前章已发生的结果不能替代本章要求发生的动作或结果。
【前文待核实问题】定稿只发现疑点、提出猜测或写明待核实时，不能把某一解释、原因或哪一方出错写成已确认事实；本章可以通过新线索和调查推进并解决疑点，但须先写出与既有事实相容且足以支持结论的核验过程与证据，证据不足时保留疑点，结论的方向、时间和因果前后必须一致。
${chapterTimeContinuity('zh-CN')}` : ''}
【操作边界】本合同不扩大本次请求的操作范围：续写及无进展恢复只接续已有正文，不重写旧文；已达目标篇幅时只补完断句并收束。压缩只删减既有正文，不新增情节或修补缺失事件。`,
    `[Current-chapter execution contract]
[Author tasks for this chapter] Follow the author text according to its meaning: events and outcomes explicitly required in this chapter must be realized through manuscript action or outcome. Ongoing states, knowledge boundaries, prohibitions, and style requests are narrative constraints; do not add or repeatedly confirm actions, dialogue, or explanations merely to prove compliance. Follow the reveal timing specified by the author; do not present what is reserved for later chapters as already completed. Still carry out explicitly requested recollections, flashbacks, actions, reveals, or repetition. Each later action must continue from the item ownership, character knowledge, and plan-completion state actually established in the prose.
[Events this chapter may advance] New actions and outcomes consistent with established facts are allowed. Ordinary events need no added cost.${hasThreadTasks ? `
[Narrative thread tasks] Threads listed under "Advance or resolve in this chapter" are due, overdue, or assigned to this chapter by the author. The prose must change each of them substantively: show a new clue, action, cost, or truth, or resolve it as the author intends. A passing mention by a character or a narrator summary does not count as advancing it.` : ''}${hasPredecessor ? `
[Established finalized facts] When the chapter blueprint, chapter plans, or the wording of required events conflict with facts established in finalized chapters (including the author's latest corrections in them), the finalized facts prevail: realize the item consistently and never retroactively portray a withdrawn, cancelled, or superseded plan as executed. Preserve identities, item ownership, character knowledge, payments and recoveries, and event times from prior prose. Keep the order and result of paying, recovering, or losing money or property consistent; do not describe the same amount or item as both recovered and still lost.
[Prior plans and current decisions] Characters' waiting, paused, or withdrawn plans describe their prior intention, not an author prohibition; this chapter may first show a new decision grounded in established facts, the character's reason, and continuity evidence, then advance or replace the plan without violating explicit author prohibitions, required on-page events, or completed facts.
[Required events in this chapter] Events required by the author or this chapter blueprint to happen in this chapter must happen through concrete action and actual consequence here; merely repeating, confirming, or accounting for an outcome already completed in an earlier chapter cannot replace the action or outcome required in this chapter.
[Unverified prior questions] If a finalized chapter only discovers a discrepancy, raises a suspicion, or leaves a question for verification, do not present an explanation, cause, or which side is wrong as confirmed. This chapter may pursue new clues and resolve the question, but first show a verification process and evidence sufficient for a conclusion consistent with established facts; otherwise keep it unresolved. The conclusion's direction, timing, and causality must remain consistent throughout.
${chapterTimeContinuity('en-US')}` : ''}
[Operation boundary] This contract does not expand the current request's scope: continuation and no-progress recovery only append to existing prose without rewriting it; at the target length, only finish the truncated sentence and close. Condensing only cuts existing prose and must not add plot or repair missing events.`,
  )
  return { rules, authorItems: promptLanguageText(writingLanguage, zhItems, enItems) }
}

/** 自动续写与压缩修订共用的作者资料块：本章蓝图、全局写作要求、文风、小说配置事实与章节材料。 */
export function draftAuthorMaterialBlock(writingLanguage: WritingLanguage, material: {
  chapterInfo: WriterChapterInfo
  globalGuidance: string
  writingStyle: string
  novelConfigFacts: string
  chapterMaterials: string
  /** 生成前定稿对账注入块；无对账时为空。 */
  reconciliation?: string
}): string {
  const reconciliation = material.reconciliation ? `${material.reconciliation}\n\n` : ''
  return promptLanguageText(
    writingLanguage,
    `【本章蓝图】
${JSON.stringify(material.chapterInfo, null, 2)}

【全局写作要求】
${material.globalGuidance}

【文风要求】
${material.writingStyle || '（无）'}

【文风适用边界】
- 文风仅用于选择表达方式，不是新增事实或事件要求；无需逐条强行兑现。
- 作者明确事实与指导、实际前文、本章关键因果和本章篇幅优先。不得用文风改写这些内容或仅为兑现文风增加场景、动作或事件；不得把作者明确事实或要求降格为推测。

【小说配置事实】
${material.novelConfigFacts}

${material.chapterMaterials}

${reconciliation}${chapterExecutionContractText(writingLanguage, material.chapterInfo).authorItems}`,
    `[Current chapter blueprint]
${JSON.stringify(material.chapterInfo, null, 2)}

[Project-wide writing guidance]
${material.globalGuidance}

[Writing style]
${material.writingStyle || '(none)'}

[Writing-style applicability]
- Writing style selects expression only; it adds no facts or events, and not every item must be forced into the manuscript.
- Explicit author facts and guidance, actual prior prose, the chapter's key causality, and its target length take priority. Do not use style guidance to rewrite them, relabel explicit author facts or requirements as guesses, or add scenes, actions, or events merely to satisfy style guidance.

[Novel configuration facts]
${material.novelConfigFacts}

${material.chapterMaterials}

${reconciliation}${chapterExecutionContractText(writingLanguage, material.chapterInfo).authorItems}`,
  )
}

export function recoveryChapterSource(chapter: ChapterInfo): RecoveryChapterSource {
  return {
    chapterNumber: chapter.chapterNumber,
    title: chapter.title,
    role: chapter.role,
    purpose: chapter.purpose,
    keyEvents: chapter.keyEvents,
    characters: [...chapter.characters],
    suspenseHook: chapter.suspenseHook ?? '',
    userGuidance: chapter.userGuidance ?? '',
    ...(chapter.notes?.trim() ? { notes: chapter.notes } : {}),
  }
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Join a visible continuation without allowing a repeated prompt tail to count as new prose. */
export function appendVisibleDraftContinuation(draft: string, continuation: string,
  version: DraftVisibleTextVersion = DRAFT_VISIBLE_TEXT_VERSION): string {
  return composeDraftVisibleContinuation(draft, continuation, version)
}

/**
 * 拼进日志与失败说明的原因：只看 message，裸码（含 IPC 前缀）按界面语言说明。不看 error.code，
 * 因为带码的错误（workflowMainProcessError）message 里已经写好了概述，按码替换会丢掉它。
 */
export function shownReason(context: Pick<CommandExecuteParams['context'], 'interfaceLocale'>, error: unknown): string {
  return displayedErrorMessage(context.interfaceLocale, error instanceof Error ? error.message : error)
}
