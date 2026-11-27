import { CANONICAL_PROJECT_DIRECTORY } from '../../shared/project-format'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import type { WritingLanguage } from '../../shared/writing-language'
import {
  WRITING_SKILL_STAGES,
  type WritingSkillKind,
  type WritingSkillSource,
  type WritingSkillStage,
} from '../../shared/writing-skills'
import { ipc } from '../ipc-client'
import { skillRegistry } from './skill-registry'
import { currentInterfaceLocale, useLocaleStore } from '../../stores/locale-store'
import { workflowMainProcessError } from '../workflows/workflow-project-session'

interface WritingSkillBindingFile {
  version: 2
  /** guidance 与 style 各自独立绑定：同一阶段可以同时有方法档和风格档。 */
  bindings: Partial<Record<WritingSkillStage, Partial<Record<WritingSkillKind, string>>>>
}

/** 旧格式（version 1）：一个阶段只有一个 skillId，语义等同 guidance。 */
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
  /** 只在这些操作上注入；缺省 = 该阶段所有注入点。见 WritingSkillMetadata.appliesTo。 */
  readonly appliesTo?: readonly string[]
}

/** 每个阶段最多两份：method（guidance）+ style。 */
export type FrozenWritingSkillSnapshot = Readonly<
  Partial<Record<WritingSkillStage, Readonly<Partial<Record<WritingSkillKind, FrozenWritingSkill>>>>>
>

const EMPTY_BINDINGS: WritingSkillBindingFile = { version: 2, bindings: {} }

const SKILL_ID_PATTERN = /^(?:builtin|user|project):[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

function bindingPath(projectPath: string): string {
  return `${projectPath.replace(/[\\/]$/, '')}/${CANONICAL_PROJECT_DIRECTORY}/writing-skills.json`
}

/** v1 → v2：旧文件里每个阶段的一个 skillId 都是方法档。 */
function upgradeV1(value: WritingSkillBindingFileV1): WritingSkillBindingFile {
  const bindings: WritingSkillBindingFile['bindings'] = {}
  for (const [stage, skillId] of Object.entries(value.bindings)) {
    if (!WRITING_SKILL_STAGES.includes(stage as WritingSkillStage) || typeof skillId !== 'string') continue
    if (!SKILL_ID_PATTERN.test(skillId)) continue
    bindings[stage as WritingSkillStage] = { guidance: skillId }
  }
  return { version: 2, bindings }
}

function parseBindings(value: unknown): WritingSkillBindingFile {
  const damaged = () => new Error(useLocaleStore.getState().text('写作 Skill 绑定文件已损坏', 'The writing Skill binding file is damaged.'))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw damaged()
  const candidate = value as { version?: unknown; bindings?: unknown }
  if (!candidate.bindings || typeof candidate.bindings !== 'object') throw damaged()
  if (candidate.version === 1) return upgradeV1(candidate as unknown as WritingSkillBindingFileV1)
  if (candidate.version !== 2) throw damaged()

  const bindings: WritingSkillBindingFile['bindings'] = {}
  for (const stage of WRITING_SKILL_STAGES) {
    const slot = (candidate.bindings as Record<string, unknown>)[stage]
    if (slot === undefined) continue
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
    if (Object.keys(kinds).length) bindings[stage] = kinds
  }
  return { version: 2, bindings }
}

export async function loadWritingSkillBindings(
  projectSession: ProjectSessionContext,
): Promise<WritingSkillBindingFile> {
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
  stage: WritingSkillStage,
  kind: WritingSkillKind,
  skillId: string | null,
  signal?: AbortSignal,
  markSideEffectStarted?: () => void,
): Promise<void> {
  if (!WRITING_SKILL_STAGES.includes(stage)) throw new Error('Invalid writing skill stage')
  if (kind !== 'guidance' && kind !== 'style') throw new Error('Invalid writing skill kind')
  if (skillId !== null) {
    const skill = skillRegistry.getById(skillId)
    if (skill && !skill.writingSkill.compatible) {
      throw new Error('Incompatible writing skills cannot be bound to a workflow stage')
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
  const slot = { ...(bindings[stage] ?? {}) }
  if (skillId) slot[kind] = skillId
  else delete slot[kind]
  if (Object.keys(slot).length) bindings[stage] = slot
  else delete bindings[stage]
  markSideEffectStarted?.()
  const result = await ipc.invokeWithProjectSession(
    projectSession,
    'fs:write-file',
    bindingPath(projectSession.projectPath),
    `${JSON.stringify({ version: 2, bindings }, null, 2)}\n`,
    projectSession.projectPath,
  )
  if (!result.success) throw new Error(result.error || 'Could not save writing skill bindings')
}

function freezeSkill(
  skill: { metadata: { displayName?: string; name: string; kind?: WritingSkillKind; appliesTo?: readonly string[] }; source: WritingSkillSource; content: string; localizedContent?: Partial<Record<WritingLanguage, string>> },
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
    ...(skill.metadata.appliesTo ? { appliesTo: skill.metadata.appliesTo } : {}),
  })
}

export async function freezeWritingSkill(
  projectSession: ProjectSessionContext,
  stage: WritingSkillStage,
  kind: WritingSkillKind,
  writingLanguage: WritingLanguage,
): Promise<FrozenWritingSkill | null> {
  const { bindings } = await loadWritingSkillBindings(projectSession)
  const skillId = bindings[stage]?.[kind]
  if (!skillId) return null
  return freezeSkill(requireBoundSkill(skillId), skillId, stage, kind, writingLanguage)
}

export async function freezeWritingSkillsSnapshot(
  projectSession: ProjectSessionContext,
  writingLanguage: WritingLanguage,
): Promise<FrozenWritingSkillSnapshot> {
  await skillRegistry.loadAll()
  const { bindings } = await loadWritingSkillBindings(projectSession)
  const snapshot: Partial<Record<WritingSkillStage, Partial<Record<WritingSkillKind, FrozenWritingSkill>>>> = {}
  for (const stage of WRITING_SKILL_STAGES) {
    const slot = bindings[stage]
    if (!slot) continue
    const frozen: Partial<Record<WritingSkillKind, FrozenWritingSkill>> = {}
    for (const kind of ['guidance', 'style'] as const) {
      const skillId = slot[kind]
      if (!skillId) continue
      frozen[kind] = freezeSkill(requireBoundSkill(skillId), skillId, stage, kind, writingLanguage)
    }
    if (Object.keys(frozen).length) snapshot[stage] = Object.freeze(frozen)
  }
  return Object.freeze(snapshot) as FrozenWritingSkillSnapshot
}
