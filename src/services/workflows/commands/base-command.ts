import type { WorkflowContext, StepCallbacks } from '../../../stores/workflow-store'
import { globalEventBus, EventPayloadMap } from '../../../shared/event-bus'
import type { LLMFinishReason, ProjectSessionContext } from '../../../shared/ipc-channels'
import type { BasePromptBuilder } from '../../prompts/prompt-builder'
import type { CreateGenerationRuntimeOptions, GenerationRuntime } from '../../generation/generation-runtime'
import {
  GenerationAttemptError,
  type GenerationAttemptReceipt,
  type GenerationSession,
  type GenerationTask,
  type PromptBudgetPolicy,
} from '../../generation/generation-harness'
import type { GenerationReasoningStage } from '../../../shared/reasoning-types'
import {
  completeBoundedCompletion,
  createBoundedCompletionError,
  redactVisibleCompletionText,
  type BoundedCompletion,
  type BoundedCompletionMode,
} from '../bounded-completion'
import { workflowUiText, workflowWritingLanguage } from '../workflow-project-session'
import { localize } from '../../../i18n/core'
import type { Locale } from '../../../i18n/types'
import type { FrozenWritingSkill } from '../../agent/writing-skill-bindings'
import { PURPOSE_FALLBACK_ROUTES, purposeAcceptsSkillAppliesTo, writingSkillPurposeMatches } from '../../../shared/writing-skills'
import { outputShapeBridgeText } from '../../../shared/output-shape-bridge'
import { ipc } from '../../ipc-client'
import { displayedErrorMessage } from '../../../i18n/app-errors'
import type { VisibleCompositionReceipt } from '../../../shared/generation-owner-contract'
import { composeVisibleContinuation } from '../../../shared/visible-continuation'
import { createWorkflowMainGenerationRuntime, type WorkflowMainGenerationSelection, type WorkflowMainGenerationRequest, type WorkflowMainGenerationRuntime } from '../workflow-main-generation'
import { isWorkflowCancellation, WorkflowCancelledError } from '../workflow-cancellation'
export type { WorkflowMainGenerationSelection } from '../workflow-main-generation'

export interface CommandExecuteParams {
  step: unknown
  context: WorkflowContext
  callbacks: StepCallbacks
}

export interface LLMCompletion {
  content: string
  finishReason: LLMFinishReason
  receipt: GenerationAttemptReceipt
}

type WorkflowLLMOptions = {
  responseFormat?: { type: string }
  purpose?: string
  reasoningStage?: GenerationReasoningStage
  promptBudget?: PromptBudgetPolicy
  /**
   * 这次调用注入写作 Skill。
   *
   * 绑定本身按 `task.purpose` 查表（一注入点一格），所以这里只是一个开关：
   * 不声明 = 不注入（agent / 编辑器内联 / 图谱这些调用本来就不该带 Skill）。
   * 以前这里要写具体阶段，现在阶段已经从 purpose 推得出来，再写一遍只会多一个可能写错的地方。
   */
  writingSkill?: true
  /** 审稿不报 10% / 90% 的通用进度：它自己按批报进度，两套一起跳会看着很乱。 */
  quietProgress?: true
}

/**
 * 这条 Skill 是否应当注入到当前这次请求（`task.purpose`）。
 *
 * 三条规则，按顺序：
 *   1. 已退役 → 一律不注入（fail-closed）
 *   2. `applies_to` 缺省 = 该注入点所有操作都注入（旧 Skill 全部这样，行为不变）
 *   3. 声明了但本条不在列 → 不注入，并让调用方拿到原因，好在日志里说清楚
 *
 * 第 1 条为什么必须在这里而不是只在界面：退役件通常没有 `applies_to`，
 * 而规则 2 会让它在**每个注入点**都生效。作者在界面上看不到它（候选已过滤），
 * 却在被它影响——「以为停用了、实际还在生效」比直接报错更糟。
 *
 * 匹配规则（purpose 常带后缀，必须按前缀认）：
 *   entry === purpose                              exact
 *   purpose 以 `entry-` 开头                       generate-plot-architecture → …-batch / …-resume
 *   purpose 以 `entry:` 开头                       chapter-blueprint-directory → …:compact-single:…
 * 不允许反向（entry 比 purpose 更长）：写得太细的声明不会意外命中别的操作。
 */
function matchesInjectionPoint(entry: string, purpose: string): boolean {
  return writingSkillPurposeMatches(entry, purpose)
}

function appliesToPurpose(skill: FrozenWritingSkill | undefined, purpose: string): boolean {
  if (!skill) return false
  if (skill.retired) return false
  if (!skill.appliesTo) return true
  return purposeAcceptsSkillAppliesTo(skill.appliesTo, purpose)
}

/** 不注入时的原因：退役与「声明不含本步」要分开说，否则日志会误导。 */
function skipReasonOf(skill: FrozenWritingSkill, purpose: string): 'retired' | 'not-declared' | null {
  if (skill.retired) return 'retired'
  if (!skill.appliesTo) return null
  return appliesToPurpose(skill, purpose) ? null : 'not-declared'
}

/**
 * 按 `task.purpose` 找它该用的绑定格。
 *
 * 先精确命中，再按前缀回退，且取最长匹配；最后按 PURPOSE_FALLBACK_ROUTES 回退到主创作者槽位。
 */
export function resolveWritingSkillSlot(
  writingSkills: WorkflowContext['writingSkills'],
  purpose: string,
): { purpose: string; slot: Readonly<Partial<Record<'guidance' | 'style', FrozenWritingSkill>>> } | undefined {
  if (!writingSkills) return undefined
  const exact = writingSkills[purpose]
  if (exact) return { purpose, slot: exact }
  let best: { purpose: string; slot: Readonly<Partial<Record<'guidance' | 'style', FrozenWritingSkill>>> } | undefined
  for (const [key, slot] of Object.entries(writingSkills)) {
    if (!slot || !matchesInjectionPoint(key, purpose)) continue
    if (!best || key.length > best.purpose.length) best = { purpose: key, slot }
  }
  if (best) return best
  for (const [routeKey, fallbackTargets] of Object.entries(PURPOSE_FALLBACK_ROUTES)) {
    if (!matchesInjectionPoint(routeKey, purpose)) continue
    for (const target of fallbackTargets) {
      const routedSlot = writingSkills[target]
      if (routedSlot) return { purpose: target, slot: routedSlot }
    }
  }
  return undefined
}

/**
 * 这一次请求真正会注入的 guidance Skill 名字；没有就 undefined。
 */
export function boundGuidanceName(context: WorkflowContext, purpose: string): string | undefined {
  const resolved = resolveWritingSkillSlot(context.writingSkills, purpose)
  const guidance = resolved?.slot.guidance
  return guidance && appliesToPurpose(guidance, purpose) ? guidance.name : undefined
}

export function injectWritingSkillIntoTask(
  task: GenerationTask,
  context: WorkflowContext,
): {
  task: GenerationTask
  skillName?: string
  styleName?: string
  skipped?: { name: string; purpose: string; reason: 'retired' | 'not-declared' }[]
} {
  const purpose = task.writingSkillPurpose ?? task.purpose
  const strippedTask: GenerationTask = task.writingSkillPurpose !== undefined
    ? (() => {
        const copy = { ...task }
        delete copy.writingSkillPurpose
        return copy
      })()
    : task
  // 纯 JSON 语法修复只补标点与闭合，不能注入创意写作 Skill（以免模型执行新指令或被预算拦截）。
  if (purpose.endsWith(':structured-syntax-repair')) return { task: strippedTask }
  const resolved = resolveWritingSkillSlot(context.writingSkills, purpose)
  const bound = resolved?.slot
  if (!bound?.guidance && !bound?.style) return { task: strippedTask }
  const skipped = [bound.guidance, bound.style]
    .map(skill => {
      if (!skill) return null
      const reason = skipReasonOf(skill, purpose)
      return reason ? { name: skill.name, purpose, reason } : null
    })
    .filter((entry): entry is { name: string; purpose: string; reason: 'retired' | 'not-declared' } => entry !== null)
  const guidance = appliesToPurpose(bound.guidance, purpose) ? bound.guidance : undefined
  const style = appliesToPurpose(bound.style, purpose) ? bound.style : undefined
  if (!guidance && !style) return { task: strippedTask, ...(skipped.length ? { skipped } : {}) }
  const userMessageIndex = strippedTask.messages.findIndex(message => message.role === 'user')
  if (userMessageIndex < 0) return { task: strippedTask, ...(skipped.length ? { skipped } : {}) }
  const writingLanguage = workflowWritingLanguage(context)
  const zh = writingLanguage !== 'en-US'

  // 顺序固定：方法在前、风格在后。风格只改语体，因此在提示词里显式降级，
  // 免得模型把"短句成段"当成压过剧情事实的硬要求。
  //
  // Skill 内容插在 user message **最前面**——这是有代价的：
  // 有些 Skill（章纲/细纲类）自带一套 Markdown 输出模板，模型会照着它写，
  // 而这一步真正要的是 JSON。所以对这类 Skill 要补一段「输出形状」说明，
  // 把它的方法论和后置的 JSON 合同接上（见 outputShapeBridge）。
  const blocks: { sectionName: string; displayName: string; text: string }[] = []
  if (guidance) {
    blocks.push({
      sectionName: 'writing-skill',
      displayName: guidance.name,
      /*
       * 优先级声明：Skill 只补充方法，合同优先。
       *
       * 试过在这里点名「字数 / 条数 / 字段数」，实测**没有可测效果**——
       * 6 轮 A/B，产出字数中位数差 2 字，两组区间完全重叠。
       *
       * 原因查清了：库里 Skill 里的数字多半是**流程说明**（"一次生成 2300 字，
       * 并附带标题"）或**下限**（"不得少于 2300 字"），它们和章节篇幅合同
       * 本来就不冲突；模型读得懂语境，不会拿流程说明当篇幅要求。
       *
       * 真正会冲突的只有「严格控制在 N–M 字之间」这一类（全库 1 份）。
       * 为一句话覆盖 46 份 Skill 的全部数字，代价大于收益，所以保持通用措辞。
       */
      text: zh
        ? `【补充写作 Skill：${guidance.name}】\n以下内容只能补充创作方法；作者事实、项目写作语言和后续输出合同始终优先。\n${guidance.content}`
        : `[Supplemental writing skill: ${guidance.name}]\nThis guidance may improve craft, but author facts, the project writing language, and the output contract below always take priority.\n${guidance.content}`,
    })
  }
  // 这份 Skill 自带输出模板、而这一步要另一种形状时，补一段桥接说明。
  // 放在 Skill 正文之后：先读方法论，再收口输出形状。
  const shapeBridge = guidance ? outputShapeBridgeText(purpose, writingLanguage) : ''
  if (shapeBridge) {
    blocks.push({ sectionName: 'output-shape', displayName: guidance!.name, text: shapeBridge })
  }
  if (style) {
    blocks.push({
      sectionName: 'writing-style',
      displayName: style.name,
      text: zh
        ? `【语体风格：${style.name}】\n以下只约束表达方式（句长、口语度、节奏、用词），不改人物、事实、情节与结构；与上述材料冲突时以材料为准。\n${style.content}`
        : `[Prose style: ${style.name}]\nThis only governs expression (sentence length, register, pacing, word choice). It never overrides characters, facts, plot, or structure; when they conflict, the material wins.\n${style.content}`,
    })
  }
  const block = blocks.map(entry => entry.text).join('\n\n')
  const messages = strippedTask.messages.map((message, index) => index === userMessageIndex
    ? { ...message, content: `${block}\n\n${message.content}` }
    : message)
  const promptBudget = {
    limitUtf8Bytes: strippedTask.promptBudget?.limitUtf8Bytes
      ?? new TextEncoder().encode(messages.map(message => message.content).join('')).byteLength,
    sections: [
      ...blocks.map(entry => ({
        sectionName: entry.sectionName,
        displayName: entry.displayName,
        messageIndex: userMessageIndex,
        finalText: entry.text,
      })),
      ...(strippedTask.promptBudget?.sections ?? []),
    ],
  }
  return {
    task: { ...strippedTask, messages, promptBudget },
    skillName: guidance?.name,
    styleName: style?.name,
    ...(skipped.length ? { skipped } : {}),
  }
}

/**
 * 主进程把存储、预算这些失败写进收据后照常返回结果，取消截断的结果则不带失败码（取消码不交给渲染端）。
 * 作者已取消时，带失败码的结果就地抛出带原码的失败，后面任何取消检查点都不会把它改记成取消；没取消时原样返回。
 */
export function keepReceiptFailuresOnCancel(session: GenerationSession, context: WorkflowContext): GenerationSession {
  return {
    budget: session.budget,
    complete: async (task, options) => {
      const outcome = await session.complete(task, options)
      const failureCode = outcome.receipt.failureCode
      if (failureCode && context.cancelled) {
        throw Object.assign(createBoundedCompletionError(outcome.finishReason, context.uiLocale ?? 'zh-CN', outcome.receipt, context.interfaceLocale), { code: failureCode })
      }
      return outcome
    },
  }
}

/**
 * 注入日志里的体积说明。
 *
 * Skill 是整段拼进 user message 的：绑一份 29KB 的规划提示词，会让带硬上限的请求
 * （角色架构那两步固定 32 KiB）直接抛 PromptBudgetExhaustedError。
 * 不打这两个数，作者只能看到「生成了几次之后突然失败」，无从判断是不是 Skill 太大。
 *
 * `purpose` 就是这次请求的 `task.purpose`。传不出具体 task 时（session 级日志）
 * 也至少要给 purpose，否则算出来的体积和真正注入的不是同一份。
 */
export function writingSkillSizeNote(
  context: WorkflowContext,
  requestPurpose: string,
  task?: GenerationTask,
): string {
  const purpose = task?.writingSkillPurpose ?? task?.purpose ?? requestPurpose
  const resolved = resolveWritingSkillSlot(context.writingSkills, purpose)
  const slot = resolved?.slot
  // 只算真的会注入的那部分：带 applies_to 的 Skill 在别的注入点按声明跳过，
  // 把它算进体积会让人以为「这次带了 29KB」而实际一分没带。
  const counted = [slot?.guidance, slot?.style].filter(skill => skill && appliesToPurpose(skill, purpose))
  const skillBytes = new TextEncoder().encode(
    counted.map(skill => skill!.content).join(''),
  ).byteLength
  const skillKb = (skillBytes / 1024).toFixed(1)
  if (!task) {
    return workflowUiText(context, `（Skill ${skillKb}KB）`, `(skill ${skillKb}KB)`)
  }
  const totalBytes = new TextEncoder().encode(task.messages.map(message => message.content).join('')).byteLength
  const limit = task.promptBudget?.limitUtf8Bytes
  return limit === undefined
    ? workflowUiText(context, `（Skill ${skillKb}KB，本请求不设固定上限）`, `(skill ${skillKb}KB; this request has no fixed cap)`)
    : workflowUiText(
      context,
      `（Skill ${skillKb}KB，本请求 ${(totalBytes / 1024).toFixed(1)}KB / 上限 ${(limit / 1024).toFixed(1)}KB）`,
      `(skill ${skillKb}KB; this request ${(totalBytes / 1024).toFixed(1)}KB of ${(limit / 1024).toFixed(1)}KB)`,
    )
}

/**
 * session 级注入：给这个 session 里**每个 task 各按自己的 purpose 注入**。
 *
 * 以前要外部传一个 stage，因为绑定是按 stage 存的。现在绑定按 purpose 存，
 * 而 `generate-draft` 一个 session 里就有 5 个 purpose（短细纲 / 正文 / 续写 / 压缩 /
 * 无进展重试）——外面根本没法用一个 stage 表达清楚。既然 `complete(task)` 手上
 * 一定有 task，就在这一层按 task.purpose 查表。
 */
export function injectWritingSkillIntoSession(
  session: GenerationSession,
  context: WorkflowContext,
): GenerationSession {
  return {
    budget: session.budget,
    complete: (task, options) => session.complete(
      injectWritingSkillIntoTask(task, context).task,
      options,
    ),
  }
}

export type WorkflowGenerationIntent = 'structured' | 'text' | 'character-architecture'

/**
 * Intent cost ceilings are product policy, never model profiles. The runtime
 * still plans every physical request from the frozen lease capability receipt.
 */
export const WORKFLOW_GENERATION_BUDGETS = Object.freeze({
  structured: Object.freeze({
    maxAttempts: 16,
    maxRequestedOutputTokens: 131_072,
    maxRequestedOutputTokensPerAttempt: 8192,
    deadlineMs: 10 * 60_000,
  }),
  text: Object.freeze({
    maxAttempts: 8,
    maxRequestedOutputTokens: 65_536,
    maxRequestedOutputTokensPerAttempt: 8192,
    deadlineMs: 20 * 60_000,
  }),
  'character-architecture': Object.freeze({
    // Worst recoverable path: manifest replacements, bounded detail batches,
    // and one syntax-only repair on a slow provider.
    maxAttempts: 12,
    maxRequestedOutputTokens: 98_304,
    maxRequestedOutputTokensPerAttempt: 8192,
    deadlineMs: 20 * 60_000,
  }),
})

export interface WorkflowGenerationRuntimeDependencies {
  createRuntime(options: CreateGenerationRuntimeOptions, main?: WorkflowMainGenerationRequest): Promise<GenerationRuntime>
}

const DEFAULT_GENERATION_DEPENDENCIES: WorkflowGenerationRuntimeDependencies = {
  createRuntime: (_options, main) => {
    if (!main) throw new Error('WORKFLOW_MAIN_GENERATION_REQUEST_REQUIRED')
    return createWorkflowMainGenerationRuntime(main)
  },
}

interface ActiveGenerationExecution {
  context: WorkflowContext
  session: GenerationSession
  signal: AbortSignal
  /**
   * 已打过注入日志的键，形如 `planning:generate-core-seed`。
   * 按「阶段 + 操作」而不是只按阶段记：带 applies_to 的 Skill 可能只在某一处注入，
   * 只按阶段记会让「这一步按声明跳过了」完全看不见。
   */
  loggedWritingSkillSteps: Set<string>
  runtime: GenerationRuntime
  mainOwned: boolean
}

function observeWorkflowCancellation(context: WorkflowContext): {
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

/**
 * 工作流执行环节的抽象基类 (Command Pattern)
 * 将原本混乱的 workflow 闭包拆分为可独立测试、状态解耦的命令单元。
 */
export abstract class BaseWorkflowCommand<TResult = string> {
  private readonly generationDependencies: WorkflowGenerationRuntimeDependencies
  private activeGenerationExecution: ActiveGenerationExecution | null = null

  constructor(
    generationDependencies: WorkflowGenerationRuntimeDependencies = DEFAULT_GENERATION_DEPENDENCIES,
  ) {
    this.generationDependencies = generationDependencies
  }
  
  /** 抽象执行入口 */
  abstract execute(params: CommandExecuteParams): Promise<TResult>

  /**
   * One command execute owns one immutable model lease, one attempt/token
   * budget and one cancellation signal. Nested helpers consume this scope and
   * cannot reopen or reselect a model.
   */
  protected async executeWithGenerationRuntime<T>(
    intent: WorkflowGenerationIntent,
    params: CommandExecuteParams,
    operation: () => Promise<T>,
    selection?: WorkflowMainGenerationSelection,
  ): Promise<T> {
    if (this.activeGenerationExecution) {
      throw new Error(workflowUiText(
        params.context,
        '同一个工作流命令不能并发或嵌套启动生成运行时。',
        'One workflow command cannot start a generation runtime concurrently or inside another one.',
      ))
    }
    this.assertNotCancelled(params.context)
    const cancellation = observeWorkflowCancellation(params.context)
    try {
      const generationModelId = params.context.generationModelId?.trim() || undefined
      const runtime = await this.generationDependencies.createRuntime({
        budget: WORKFLOW_GENERATION_BUDGETS[intent],
        ...(generationModelId ? { modelId: generationModelId } : {}),
      }, selection ? { context: params.context, callbacks: params.callbacks, selection } : undefined)
      return await runtime.execute(async ({ session }) => {
        this.activeGenerationExecution = {
          context: params.context,
          session: keepReceiptFailuresOnCancel(session, params.context),
          signal: cancellation.signal,
          loggedWritingSkillSteps: new Set(),
          runtime,
          mainOwned: (runtime as Partial<WorkflowMainGenerationRuntime>).mainOwned === true,
        }
        try {
          this.assertNotCancelled(params.context)
          return await operation()
        } finally {
          this.activeGenerationExecution = null
        }
      })
    } finally {
      cancellation.dispose()
      this.activeGenerationExecution = null
    }
  }

  /** Structured orchestrators may consume the same session; they cannot replace its budget. */
  protected requireGenerationExecution(): Readonly<ActiveGenerationExecution> {
    if (!this.activeGenerationExecution) {
      throw new Error('GENERATION_RUNTIME_REQUIRED')
    }
    return this.activeGenerationExecution
  }

  /** After a verified formal batch commit, freeze a new stage under the same root. */
  protected async advanceMainGenerationRun(selection: WorkflowMainGenerationSelection): Promise<void> {
    const execution = this.requireGenerationExecution()
    const runtime = execution.runtime as Partial<WorkflowMainGenerationRuntime>
    if (!execution.mainOwned || !runtime.advance) throw new Error('GENERATION_WORKFLOW_ADVANCE_UNAVAILABLE')
    await runtime.advance(selection)
  }

  protected async readMainVisibleComposition(): Promise<VisibleCompositionReceipt | null> {
    const execution = this.requireGenerationExecution()
    const handle = execution.context.mainGenerationRunHandle
    if (!execution.mainOwned || !handle) throw new Error('GENERATION_COMPOSITION_HANDLE_REQUIRED')
    return ipc.invokeWithProjectSession(execution.context.projectSession, 'generation:read-visible-composition', handle)
  }

  protected async discardRejectedImportOutput(callbacks: StepCallbacks): Promise<void> {
    const execution = this.activeGenerationExecution
    const handle = execution?.context.mainGenerationRunHandle
    if (!execution?.mainOwned || !handle) return
    const { context } = execution
    const logFailure = (error: unknown) => {
      const reason = displayedErrorMessage(context.interfaceLocale, error)
      callbacks.log(workflowUiText(context, `丢弃没通过校验的导入输出失败：${reason}`, `Could not discard the rejected import output: ${reason}`))
    }
    const view = await ipc.invokeWithProjectSession(context.projectSession, 'generation:read', handle).catch(logFailure)
    for (const candidate of view?.candidates ?? []) {
      if (candidate.status !== 'running') await ipc.invokeWithProjectSession(context.projectSession, 'generation:discard-candidate', handle, candidate.artifactId).catch(logFailure)
    }
  }

  /** 获取 LLM 大模型连接代理（支持取消） */
  protected async callLLM(
    prompt: string, 
    systemPrompt: string, 
    callbacks: StepCallbacks,
    options?: WorkflowLLMOptions,
    context?: WorkflowContext
  ): Promise<string> {
    const completion = await this.callLLMResult(prompt, systemPrompt, callbacks, options, context)
    if (completion.finishReason !== 'stop') {
      throw this.createIncompleteCompletionError(this.requireGenerationExecution().context, completion.finishReason, completion.receipt)
    }
    return completion.content
  }

  /**
   * Explicit continuation seam for commands whose product contract permits a
   * bounded retry. Ordinary callLLM callers remain single-shot and fail-closed.
   */
  protected async callLLMWithBoundedCompletion(
    prompt: string,
    systemPrompt: string,
    callbacks: StepCallbacks,
    continuation: { mode: BoundedCompletionMode; maxContinuations: number },
    options: WorkflowLLMOptions | undefined,
    context: WorkflowContext,
  ): Promise<string> {
    const text = (zhCNText: string, enUSText: string) => workflowUiText(context, zhCNText, enUSText)
    const completion = await this.callLLMResult(prompt, systemPrompt, callbacks, options, context)
    callbacks.log(text(
      `  有界生成初始响应：finishReason=${completion.finishReason}`,
      `  Initial bounded response: finishReason=${completion.finishReason}`,
    ))
    let continuationCount = 0
    return completeBoundedCompletion({
      initial: completion,
      mode: continuation.mode,
      maxContinuations: continuation.maxContinuations,
      originalPrompt: prompt,
      writingLanguage: workflowWritingLanguage(context),
      uiLocale: context.uiLocale ?? 'zh-CN',
      interfaceLocale: context.interfaceLocale,
      preserveCompleteStructuredPrompt: continuation.mode === 'replace-structured-output'
        && options?.promptBudget !== undefined,
      isCancelled: () => context.cancelled,
      redactVisibleText: text => this.stripThinkingTags(text),
      requestContinuation: async continuationPrompt => {
        continuationCount += 1
        callbacks.log(text(
          `  自动续写第 ${continuationCount} 轮请求已发起`,
          `  Automatic continuation request ${continuationCount} started`,
        ))
        const next = await this.callLLMResult(
          continuationPrompt,
          systemPrompt,
          callbacks,
          options,
          context,
        )
        callbacks.log(text(
          `  自动续写第 ${continuationCount} 轮响应：finishReason=${next.finishReason}`,
          `  Automatic continuation response ${continuationCount}: finishReason=${next.finishReason}`,
        ))
        return next
      },
    })
  }

  /**
   * 追加型文本续写助手：以 seedText（可为空）为基线，在单个模型租约内反复
   * 请求直到 stop 或自动续写耗尽。seedText 非空时等价于「断点续写」——
   * 不重发已有内容，只让模型从种子末尾自然追加。自动续写耗尽、无进展或
   * 机械不完整等仍可能产出可见文本的失败，会在抛出前调用
   * onPartialAvailable(mergedText)，供调用方把已完成部分落盘后让用户从
   * 断点手动续写。
   */
  protected async callLLMWithAppendContinuation(
    options: {
      taskPrompt: string
      systemPrompt: string
      callbacks: StepCallbacks
      context: WorkflowContext
      llmOptions?: WorkflowLLMOptions
      /** 已完成可见文本种子；为空时先发起一次全新请求。 */
      seedText?: string
      sourceText?: string
      /** 自动续写轮数上限（0–7）。 */
      maxContinuations: number
      /** 部分结果回调：在失败抛出前携带当前合并文本。 */
      onPartialAvailable?: (mergedText: string) => void
      /** 进度日志用的任务描述。 */
      taskLabel?: string
    },
  ): Promise<string> {
    const uiText = (zhCNText: string, enUSText: string) => workflowUiText(options.context, zhCNText, enUSText)
    const seed = options.seedText?.trim() || ''
    const mainOwned = this.requireGenerationExecution().mainOwned
    const prior = mainOwned ? await this.readMainVisibleComposition() : null
    if (mainOwned && seed !== (prior?.text ?? '')) throw new Error('GENERATION_COMPOSITION_SEED_MISMATCH')
    let composedText = prior?.text ?? ''
    const artifactIds = [...(prior?.artifactIds ?? [])]
    const persistComposition = async (completion: LLMCompletion) => {
      if (!mainOwned || !completion.content.trim() || !['stop', 'length'].includes(completion.finishReason)) return
      const artifact = completion.receipt.visibleArtifact
      const handle = options.context.mainGenerationRunHandle
      if (!artifact || !handle) throw new Error('GENERATION_COMPOSITION_ARTIFACT_REQUIRED')
      const next = composedText ? composeVisibleContinuation(composedText, completion.content) : completion.content.trim()
      // A repeated response remains an independent artifact and is not acknowledged as continuation progress.
      if (composedText && (next.match(/[\p{L}\p{N}]/gu)?.length ?? 0) <= (composedText.match(/[\p{L}\p{N}]/gu)?.length ?? 0)) return
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(next))
      const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      const receipt = await ipc.invokeWithProjectSession(options.context.projectSession, 'generation:compose-visible', handle, [...artifactIds, artifact.artifactId], hash)
      if (receipt.text !== next || receipt.textHash !== hash) throw new Error('GENERATION_COMPOSITION_RECEIPT_MISMATCH')
      artifactIds.push(artifact.artifactId); composedText = receipt.text
    }
    let continuationCount = 0
    let initial: { content: string; finishReason: LLMFinishReason }
    if (seed) {
      initial = { content: seed, finishReason: 'length' }
    } else {
      const first = await this.callLLMResult(
        options.taskPrompt,
        options.systemPrompt,
        options.callbacks,
        options.llmOptions,
        options.context,
      )
      initial = first
      await persistComposition(first)
    }
    const prefix = options.taskLabel ? `${options.taskLabel} ` : ''
    options.callbacks.log(uiText(
      `  ${prefix}初始响应：finishReason=${initial.finishReason}`,
      `  ${prefix}initial response: finishReason=${initial.finishReason}`,
    ))
    return completeBoundedCompletion({
      initial,
      mode: 'append-visible-text',
      sourceText: options.sourceText,
      maxContinuations: options.maxContinuations,
      originalPrompt: options.taskPrompt,
      writingLanguage: workflowWritingLanguage(options.context),
      uiLocale: options.context.uiLocale ?? 'zh-CN',
      interfaceLocale: options.context.interfaceLocale,
      isCancelled: () => options.context.cancelled,
      redactVisibleText: redactedText => this.stripThinkingTags(redactedText),
      requestContinuation: async continuationPrompt => {
        continuationCount += 1
        options.callbacks.log(uiText(
          `  自动续写第 ${continuationCount} 轮请求已发起`,
          `  Automatic continuation request ${continuationCount} started`,
        ))
        const next = await this.callLLMResult(
          continuationPrompt,
          options.systemPrompt,
          options.callbacks,
          options.llmOptions,
          options.context,
        )
        await persistComposition(next)
        options.callbacks.log(uiText(
          `  自动续写第 ${continuationCount} 轮响应：finishReason=${next.finishReason}`,
          `  Automatic continuation response ${continuationCount}: finishReason=${next.finishReason}`,
        ))
        return next
      },
      onInterrupted: mergedText => options.onPartialAvailable?.(mergedText),
    })
  }

  /**
   * Returns partial text together with the provider end state. Commands that
   * have a bounded continuation policy (draft generation) may consume a
   * `length` result; all other workflow commands should use callLLM instead.
   */
  protected async callLLMResult(
    prompt: string,
    systemPrompt: string,
    callbacks: StepCallbacks,
    options?: WorkflowLLMOptions,
    context?: WorkflowContext,
  ): Promise<LLMCompletion> {
    this.assertNotCancelled(context)
    const execution = this.requireGenerationExecution()
    if (context && execution.context !== context) {
      throw new Error(workflowUiText(
        execution.context,
        '生成调用上下文与当前命令执行期不一致。',
        'The generation call context does not match the current command execution.',
      ))
    }
    if (!options?.quietProgress) callbacks.setProgress(10)
    try {
      const wantsSkill = options?.writingSkill === true
      const baseTask: GenerationTask = {
        purpose: options?.purpose ?? 'workflow',
        reasoningStage: options?.reasoningStage,
        output: options?.responseFormat ? 'structured-data' : 'visible-text',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
        ...(options?.promptBudget ? { promptBudget: options.promptBudget } : {}),
      }
      const injection = wantsSkill && context
        ? injectWritingSkillIntoTask(baseTask, context)
        : { task: baseTask }
      // 日志按具体操作记一次：同一个注入点的续写 / 重试 / 压缩都是不同的 purpose，
      // 只记注入点会让「这一步跳过了」和「这一步注入了」混成一条。
      const logKey = baseTask.purpose
      if (wantsSkill && !execution.loggedWritingSkillSteps.has(logKey)) {
        execution.loggedWritingSkillSteps.add(logKey)
        if (injection.skillName || injection.styleName) {
          const parts = [injection.skillName, injection.styleName].filter(Boolean).join(' + ')
          const sizeNote = writingSkillSizeNote(context!, baseTask.purpose, injection.task)
          callbacks.log(workflowUiText(
            execution.context,
            `本步使用已冻结写作 Skill：${parts} ${sizeNote}`,
            `Using the workflow-start-frozen writing skill: ${parts} ${sizeNote}`,
          ))
        } else if (injection.skipped?.length) {
          /*
           * 不注入的原因要分开说，否则日志会误导：
           *   retired       → 这份已退役，不该再用（作者可能在旧版本绑过）
           *   not-declared  → 声明了 applies_to，但当前操作不在列
           */
          const retired = injection.skipped.filter(entry => entry.reason === 'retired')
          const notDeclared = injection.skipped.filter(entry => entry.reason === 'not-declared')
          if (retired.length) {
            const names = retired.map(entry => entry.name).join(' / ')
            callbacks.log(workflowUiText(
              execution.context,
              `已跳过写作 Skill：${names}（已退役，产物形状与任何注入点都不匹配；请换一份或取消绑定）`,
              `Skipped writing skill ${names}: it is retired — its output shape matches no injection point. Bind another, or unbind it.`,
            ))
          }
          if (notDeclared.length) {
            const names = notDeclared.map(entry => entry.name).join(' / ')
            callbacks.log(workflowUiText(
              execution.context,
              `已跳过写作 Skill：${names}（声明的适用操作不含 ${baseTask.purpose}）`,
              `Skipped writing skill ${names}: its applies_to does not include ${baseTask.purpose}`,
            ))
          }
        }
      }
      const outcome = await execution.session.complete(injection.task, { signal: execution.signal })
      this.reportGenerationPromptBudget(callbacks, outcome.receipt)
      this.assertNotCancelled(context)
      const content = this.stripThinkingTags(outcome.content)
      if (!execution.mainOwned) callbacks.appendText(content)
      if (!options?.quietProgress) callbacks.setProgress(90)
      return {
        content,
        finishReason: outcome.finishReason,
        receipt: outcome.receipt,
      }
    } catch (error) {
      if (error instanceof GenerationAttemptError) {
        this.reportGenerationPromptBudget(callbacks, error.receipt)
      }
      if (isWorkflowCancellation(error)) {
        if (!context) throw new Error('GENERATION_WORKFLOW_CANCELLED')
        throw new WorkflowCancelledError(workflowUiText(context, '工作流已取消', 'Workflow was cancelled.'))
      }
      throw error
    }
  }

  protected reportGenerationPromptBudget(
    callbacks: StepCallbacks,
    receipt: GenerationAttemptReceipt,
  ): void {
    if (receipt.promptBudget) callbacks.setPromptBudgetReport?.(receipt.promptBudget)
  }

  protected createIncompleteCompletionError(
    context: Pick<WorkflowContext, 'uiLocale' | 'interfaceLocale'>,
    finishReason: LLMFinishReason,
    receipt?: BoundedCompletion['receipt'],
  ): Error {
    return createBoundedCompletionError(finishReason, context.uiLocale, receipt, context.interfaceLocale)
  }

  /**
   * 使用 Builder 的 systemRole + prompt 一键调用 LLM
   * 角色定位由模板自带，command 不再需要硬编码 system message
   */
  protected async callLLMWithBuilder(
    builder: BasePromptBuilder,
    callbacks: StepCallbacks,
    options?: WorkflowLLMOptions,
    context?: WorkflowContext
  ): Promise<string> {
    return this.callLLM(builder.build(), builder.getSystemRole(), callbacks, options, context)
  }

  protected async callLLMResultWithBuilder(
    builder: BasePromptBuilder,
    callbacks: StepCallbacks,
    options?: WorkflowLLMOptions,
    context?: WorkflowContext,
  ): Promise<LLMCompletion> {
    return this.callLLMResult(builder.build(), builder.getSystemRole(), callbacks, options, context)
  }

  /** 在所有异步边界与落盘前复查取消，避免已取消请求继续污染项目。 */
  protected assertNotCancelled(context?: WorkflowContext): void {
    if (context?.cancelled) {
      throw new WorkflowCancelledError(workflowUiText(context, '工作流已取消', 'Workflow was cancelled.'))
    }
  }

  /**
   * 去除 DeepSeek 等模型的 <think> 标签，保证落盘纯净
   */
  protected stripThinkingTags(text: string): string {
    return redactVisibleCompletionText(text)
  }

  /**
   * 全局容错 JSON 解析器
   * 自动剥离 Markdown ```json 代码块并处理尾随逗号等常见大模型幻觉
   */
  protected parseJSON<T>(text: string, uiLocale: Locale): T {
    try {
      // 1. 剥离 Markdown 块
      let cleanText = text.replace(/```json?\n?/gi, '').replace(/```\n?/gi, '').trim()
      // 2. 如果存在前序引导语，截取第一把括号到最后一把括号
      const firstBrace = cleanText.indexOf('{')
      const firstBracket = cleanText.indexOf('[')
      const lastBrace = cleanText.lastIndexOf('}')
      const lastBracket = cleanText.lastIndexOf(']')

      if (firstBrace !== -1 && lastBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
        cleanText = cleanText.substring(firstBrace, lastBrace + 1)
      } else if (firstBracket !== -1 && lastBracket !== -1) {
        cleanText = cleanText.substring(firstBracket, lastBracket + 1)
      }
      
      return JSON.parse(cleanText) as T
    } catch {
      throw new Error(localize(
        uiLocale,
        `AI 返回的数据格式乱码，无法解析为有效层级结构。尝试解析内容末端: ${text.slice(-100)}`,
        `The AI returned malformed data that could not be parsed into a valid structure. End of the attempted content: ${text.slice(-100)}`,
      ))
    }
  }

  /**
   * 解耦的事件驱动：通知 UI 层去更新资产树，而无需去 import Zustand Store
   */
  protected notifyRefresh(
    resources: EventPayloadMap['REFRESH_RESOURCE']['resources'],
    projectPath: string,
    projectSession: ProjectSessionContext,
  ) {
    globalEventBus.emit('REFRESH_RESOURCE', { resources, projectPath, projectSession })
  }
}
