import { CANONICAL_PROJECT_DIRECTORY } from '../../shared/project-format'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import type { WritingLanguage } from '../../shared/writing-language'
import {
  WRITING_SKILL_PURPOSES,
  isWritingSkillPurpose,
  writingSkillPurposesOfStage,
  writingSkillStageOfPurpose,
  type WritingSkillKind,
  type WritingSkillPurpose,
  type WritingSkillSource,
  type WritingSkillStage,
} from '../../shared/writing-skills'
import { ipc } from '../ipc-client'
import { skillRegistry } from './skill-registry'
import { currentInterfaceLocale, useLocaleStore } from '../../stores/locale-store'
import { workflowMainProcessError } from '../workflows/workflow-project-session'

/**
 * 绑定文件 v3：一注入点一格。
 *
 * v1/v2 只有 4 个阶段，一条产品线的五个规划步骤（脑洞→世界观→角色→大纲→章纲）
 * 共用 planning 一格，同时只能绑一条。v3 把阶段展开成注入点（purpose），
 * 阶段只保留为「这个注入点属于哪段流程」。
 */
export interface WritingSkillBindingFileV3 {
  version: 3
  /** purpose → { guidance?, style? } */
  bindings: Record<string, Partial<Record<WritingSkillKind, string>>>
}

/** v2：bindings[stage][kind] = id。同阶段可以同时有方法档和风格档。 */
interface WritingSkillBindingFileV2 {
  version: 2
  bindings: Partial<Record<WritingSkillStage, Partial<Record<WritingSkillKind, string>>>>
}

/** v1：bindings[stage] = id，一个阶段只有一个 skillId，语义等同 guidance。 */
interface WritingSkillBindingFileV1 {
  version: 1
  bindings: Partial<Record<WritingSkillStage, string>>
}

export interface FrozenWritingSkill {
  readonly skillId: string
  readonly name: string
  readonly stage: WritingSkillStage
  readonly kind: WritingSkillKind
  readonly source: WritingSkillSource
  readonly writingLanguage: WritingLanguage
  readonly content: string
  readonly utf8Bytes: number
  /** 只在这些操作上注入；缺省 = 该注入点所有操作都注入。见 WritingSkillMetadata.appliesTo。 */
  readonly appliesTo?: readonly string[]
  /**
   * 这份 Skill 已退役（产物形状与任何注入点都不匹配，见 build 脚本的 retired_reason）。
   *
   * 冻结时带上它，是为了让注入侧能 fail-closed：退役件通常没有 `applies_to`，
   * 而「没有声明 = 全注入」的默认规则会让它在**每一个注入点**都生效——
   * 作者在界面上看不到它（候选已过滤），却仍然在被它影响。这属于
   * 「以为停用了、实际还在生效」，比直接注入更糟。
   */
  readonly retired?: true
}

/** 每个注入点最多两份：method（guidance）+ style；键是 purpose。 */
export type FrozenWritingSkillSnapshot = Readonly<
  Record<string, Readonly<Partial<Record<WritingSkillKind, FrozenWritingSkill>>>>
>

const EMPTY_BINDINGS: WritingSkillBindingFileV3 = { version: 3, bindings: {} }

const SKILL_ID_PATTERN = /^(?:builtin|user|project):[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

function bindingPath(projectPath: string): string {
  return `${projectPath.replace(/[\\/]$/, '')}/${CANONICAL_PROJECT_DIRECTORY}/writing-skills.json`
}

/**
 * 阶段级绑定 → 注入点级绑定：把该阶段的一个槽位展开到它下面的所有 purpose。
 *
 * 这就是 v1/v2 迁移的全部语义——旧文件没有注入点信息，只能认为作者
 * 「整段流程用这一条」，所以该阶段的每个注入点都拿到同一条。
 */
function expandStageBinding(
  bindings: WritingSkillBindingFileV3['bindings'],
  stage: WritingSkillStage,
  kinds: Partial<Record<WritingSkillKind, string>>,
): void {
  for (const purpose of writingSkillPurposesOfStage(stage)) {
    bindings[purpose] = { ...bindings[purpose], ...kinds }
  }
}

function upgradeV1(value: WritingSkillBindingFileV1): WritingSkillBindingFileV3 {
  const bindings: WritingSkillBindingFileV3['bindings'] = {}
  for (const [stage, skillId] of Object.entries(value.bindings)) {
    if (typeof skillId !== 'string' || !SKILL_ID_PATTERN.test(skillId)) continue
    const known = writingSkillPurposesOfStage(stage as WritingSkillStage).length > 0
    if (!known) continue
    expandStageBinding(bindings, stage as WritingSkillStage, { guidance: skillId })
  }
  return { version: 3, bindings }
}

function upgradeV2(value: WritingSkillBindingFileV2): WritingSkillBindingFileV3 {
  const bindings: WritingSkillBindingFileV3['bindings'] = {}
  for (const [stage, slot] of Object.entries(value.bindings)) {
    // 不认识的阶段键直接忽略：手改文件里多出来的键不该让整个项目绑不上。
    if (writingSkillPurposesOfStage(stage as WritingSkillStage).length === 0) continue
    if (!slot || typeof slot !== 'object' || Array.isArray(slot)) {
      throw new Error(useLocaleStore.getState().text(`写作 Skill 绑定无效：${stage}`, `Invalid writing Skill binding: ${stage}`))
    }
    const kinds: Partial<Record<WritingSkillKind, string>> = {}
    for (const [kind, skillId] of Object.entries(slot as Record<string, unknown>)) {
      if (kind !== 'guidance' && kind !== 'style') continue
      if (typeof skillId !== 'string' || !SKILL_ID_PATTERN.test(skillId)) {
        throw new Error(useLocaleStore.getState().text(`写作 Skill 绑定无效：${stage}/${kind}`, `Invalid writing Skill binding: ${stage}/${kind}`))
      }
      kinds[kind] = skillId
    }
    if (!Object.keys(kinds).length) continue
    expandStageBinding(bindings, stage as WritingSkillStage, kinds)
  }
  return { version: 3, bindings }
}

function parseBindings(value: unknown): WritingSkillBindingFileV3 {
  const damaged = () => new Error(useLocaleStore.getState().text('写作 Skill 绑定文件已损坏', 'The writing Skill binding file is damaged.'))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw damaged()
  const candidate = value as { version?: unknown; bindings?: unknown }
  if (!candidate.bindings || typeof candidate.bindings !== 'object' || Array.isArray(candidate.bindings)) throw damaged()
  if (candidate.version === 1) return upgradeV1(candidate as unknown as WritingSkillBindingFileV1)
  if (candidate.version === 2) return upgradeV2(candidate as unknown as WritingSkillBindingFileV2)
  if (candidate.version !== 3) throw damaged()

  // 只认已知注入点：手改文件里多出来的键直接忽略，不因为一条写错就让整个项目绑不上。
  const bindings: WritingSkillBindingFileV3['bindings'] = {}
  for (const purpose of WRITING_SKILL_PURPOSES) {
    const slot = (candidate.bindings as Record<string, unknown>)[purpose]
    if (slot === undefined) continue
    if (!slot || typeof slot !== 'object' || Array.isArray(slot)) {
      throw new Error(useLocaleStore.getState().text(`写作 Skill 绑定无效：${purpose}`, `Invalid writing Skill binding: ${purpose}`))
    }
    const kinds: Partial<Record<WritingSkillKind, string>> = {}
    for (const [kind, skillId] of Object.entries(slot as Record<string, unknown>)) {
      if (kind !== 'guidance' && kind !== 'style') continue
      if (typeof skillId !== 'string' || !SKILL_ID_PATTERN.test(skillId)) {
        throw new Error(useLocaleStore.getState().text(`写作 Skill 绑定无效：${purpose}/${kind}`, `Invalid writing Skill binding: ${purpose}/${kind}`))
      }
      kinds[kind] = skillId
    }
    if (Object.keys(kinds).length) bindings[purpose] = kinds
  }
  return { version: 3, bindings }
}

export async function loadWritingSkillBindings(
  projectSession: ProjectSessionContext,
): Promise<WritingSkillBindingFileV3> {
  const path = bindingPath(projectSession.projectPath)
  let exists: boolean
  try {
    exists = await ipc.invokeWithProjectSession(
      projectSession,
      'fs:check-exists',
      path,
      projectSession.projectPath,
    )
  } catch (error) {
    if (error instanceof ReferenceError && error.message === 'window is not defined') {
      return EMPTY_BINDINGS
    }
    throw error
  }
  if (!exists) return EMPTY_BINDINGS
  const result = await ipc.invokeWithProjectSession(
    projectSession,
    'fs:read-file',
    path,
    projectSession.projectPath,
  )
  if (!result.success) {
    throw workflowMainProcessError(currentInterfaceLocale(), result.error, '无法读取写作 Skill 绑定', 'Could not read the writing Skill bindings.')
  }
  try {
    return parseBindings(JSON.parse(result.content))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new Error(useLocaleStore.getState().text('写作 Skill 绑定文件已损坏', 'The writing Skill binding file is damaged.'))
  }
}

function requireBoundSkill(skillId: string) {
  const skill = skillRegistry.getById(skillId)
  if (!skill) {
    throw new Error(useLocaleStore.getState().text(`写作 Skill 绑定目标不存在：${skillId}`, `The bound writing Skill is missing: ${skillId}`))
  }
  if (!skill.writingSkill.compatible) {
    throw new Error(useLocaleStore.getState().text(`写作 Skill 绑定目标不兼容：${skillId}`, `The bound writing Skill is incompatible with this book: ${skillId}`))
  }
  return skill
}

export async function saveWritingSkillBinding(
  projectSession: ProjectSessionContext,
  purpose: WritingSkillPurpose,
  kind: WritingSkillKind,
  skillId: string | null,
  signal?: AbortSignal,
  markSideEffectStarted?: () => void,
): Promise<void> {
  if (!isWritingSkillPurpose(purpose)) throw new Error('Invalid writing skill purpose')
  if (kind !== 'guidance' && kind !== 'style') throw new Error('Invalid writing skill kind')
  if (skillId !== null) {
    const skill = skillRegistry.getById(skillId)
    if (skill && !skill.writingSkill.compatible) {
      throw new Error('Incompatible writing skills cannot be bound to an injection point')
    }
    if (!SKILL_ID_PATTERN.test(skillId)) {
      throw new Error('Invalid writing skill identifier')
    }
    // 风格槽只收 kind=style 的 Skill，方法槽只收 guidance：避免把方法档塞进风格槽后
    // 每章都付一份方法约束的预算，也避免风格档被当成创作要求执行。
    if (skill) {
      const declared = skill.writingSkill.metadata.kind ?? 'guidance'
      if (declared !== kind) throw new Error(`Writing skill kind mismatch: ${skillId} is ${declared}, bound as ${kind}`)
    }
  }
  const current = await loadWritingSkillBindings(projectSession)
  if (signal?.aborted) throw new Error('Writing skill binding was cancelled before commit')
  const bindings = { ...current.bindings }
  const slot = { ...(bindings[purpose] ?? {}) }
  if (skillId) slot[kind] = skillId
  else delete slot[kind]
  if (Object.keys(slot).length) bindings[purpose] = slot
  else delete bindings[purpose]
  markSideEffectStarted?.()
  const result = await ipc.invokeWithProjectSession(
    projectSession,
    'fs:write-file',
    bindingPath(projectSession.projectPath),
    `${JSON.stringify({ version: 3, bindings }, null, 2)}\n`,
    projectSession.projectPath,
  )
  if (!result.success) throw new Error(result.error || 'Could not save writing skill bindings')
}

/**
 * 把一份 Skill 冻结成快照。
 *
 * ## 两个 metadata 别搞混（这里曾经搞混过）
 *
 * `LoadedSkill` 上有两处元数据：
 *
 *   skill.metadata            SkillMetadata：name / displayName / description /
 *                             whenToUse / version / allowedTools / userInvocable
 *   skill.writingSkill.metadata  WritingSkillMetadata：kind / appliesTo / retired /
 *                             stage / language / dossierField …
 *
 * 只有后者带 `appliesTo` 与 `retired`。
 *
 * 这里原来读的是 `skill.metadata.appliesTo`——永远是 `undefined`，
 * 于是冻结出来的快照既没有 `appliesTo` 也没有 `retired`：
 *
 *   - `applies_to` 从加进类型那天起就没生效过：注入侧看到「没有声明」，
 *     按默认规则在**所有注入点**都注入。界面按 `writingSkill.metadata.appliesTo`
 *     正确过滤候选，于是「界面说只适用这一步、实际哪步都在用」。
 *   - `retired` 同理：退役件仍会注入，而界面刚加的提示说「现在不会注入」——
 *     界面在说谎。
 *
 * TypeScript 没报错，是因为这里用了结构化类型、两个字段都可选：
 * 传一个没有它们的对象完全兼容。所以只能靠走真实冻结路径的测试来守。
 */
/**
 * 把一份 Skill 冻结成快照（纯转换，不读绑定文件）。
 *
 * 导出是为了让测试能直接验证「LoadedSkill → FrozenWritingSkill」这一步
 * 有没有把 `appliesTo` / `retired` 带过去——这两个字段曾经因为读错
 * metadata 而永远丢失，且 TypeScript 不会报错。
 */
export function freezeSkill(
  skill: {
    metadata: {
      displayName?: string
      name: string
    }
    /** 真字段在这里：`LoadedSkill.writingSkill.metadata` */
    writingSkill: {
      metadata: {
        kind?: WritingSkillKind
        appliesTo?: readonly string[]
        /** 已退役：产物形状与任何注入点都不匹配，注入侧要 fail-closed。 */
        retired?: boolean
      }
    }
    source: WritingSkillSource
    content: string
    localizedContent?: Partial<Record<WritingLanguage, string>>
  },
  skillId: string,
  stage: WritingSkillStage,
  kind: WritingSkillKind,
  writingLanguage: WritingLanguage,
): FrozenWritingSkill {
  const content = skill.localizedContent?.[writingLanguage] ?? skill.content
  return Object.freeze({
    skillId,
    name: skill.metadata.displayName ?? skill.metadata.name,
    stage,
    kind,
    source: skill.source,
    writingLanguage,
    content,
    utf8Bytes: new TextEncoder().encode(content).byteLength,
    // 读 writingSkill.metadata，不是 metadata——见函数头注释。
    ...(skill.writingSkill?.metadata?.appliesTo ? { appliesTo: skill.writingSkill.metadata.appliesTo } : {}),
    ...(skill.writingSkill?.metadata?.retired ? { retired: true as const } : {}),
  })
}

export async function freezeWritingSkill(
  projectSession: ProjectSessionContext,
  purpose: WritingSkillPurpose,
  kind: WritingSkillKind,
  writingLanguage: WritingLanguage,
): Promise<FrozenWritingSkill | null> {
  const { bindings } = await loadWritingSkillBindings(projectSession)
  const skillId = bindings[purpose]?.[kind]
  if (!skillId) return null
  return freezeSkill(requireBoundSkill(skillId), skillId, writingSkillStageOfPurpose(purpose), kind, writingLanguage)
}

export async function freezeWritingSkillsSnapshot(
  projectSession: ProjectSessionContext,
  writingLanguage: WritingLanguage,
  /**
   * 只冻结这些注入点的绑定（含前缀回退命中它们的键）。
   *
   * 设定页单字段生成不该被别处的坏绑定连坐：`freezeWritingSkillsSnapshot` 遇到
   * 已卸载的 Skill 会抛错，若不限范围，一份残留的 `chapter-draft` 绑定就会让
   * 「改世界观」这种毫无关系的字段也生成失败。工作流仍走全量（一次跑多步，
   * 哪一步的绑定坏了本来就该在启动前拦下）。
   */
  onlyPurposes?: readonly string[],
): Promise<FrozenWritingSkillSnapshot> {
  await skillRegistry.loadAll()
  const { bindings } = await loadWritingSkillBindings(projectSession)
  const snapshot: Record<string, Partial<Record<WritingSkillKind, FrozenWritingSkill>>> = {}
  for (const purpose of WRITING_SKILL_PURPOSES) {
    if (onlyPurposes && !onlyPurposes.some(target =>
      // 方向要和 resolveWritingSkillSlot 一致：绑定键是前缀，命中的是真实 purpose。
      purpose === target || target.startsWith(`${purpose}-`) || target.startsWith(`${purpose}:`))) continue
    const slot = bindings[purpose]
    if (!slot) continue
    const frozen: Partial<Record<WritingSkillKind, FrozenWritingSkill>> = {}
    for (const kind of ['guidance', 'style'] as const) {
      const skillId = slot[kind]
      if (!skillId) continue
      frozen[kind] = freezeSkill(requireBoundSkill(skillId), skillId, writingSkillStageOfPurpose(purpose), kind, writingLanguage)
    }
    if (Object.keys(frozen).length) snapshot[purpose] = Object.freeze(frozen)
  }
  return Object.freeze(snapshot) as FrozenWritingSkillSnapshot
}
