import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, Download, FileText, FolderOpen, Link2, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import { projectSessionContextFromProject } from '../../shared/project-session-context'
import { SegmentedControl } from '../ui/SegmentedControl'
import {
  MAX_WRITING_SKILL_BYTES,
  WRITING_SKILL_PURPOSES,
  WRITING_SKILL_STAGES,
  isWritingSkillPurpose,
  writingSkillPurposeMatches,
  writingSkillPurposesOfStage,
  type LocalWritingSkillInspection,
  type LocalWritingSkillSourceKind,
  type RemoteWritingSkillInspection,
  type WritingSkillKind,
  type WritingSkillMetadata,
  type WritingSkillPurpose,
  type WritingSkillStage,
} from '../../shared/writing-skills'
import { currentInterfaceLocale, useLocaleStore } from '../../stores/locale-store'
import { useProjectStore } from '../../stores/project-store'
import { resolveWritingLanguage } from '../../shared/writing-language'
import { ipc } from '../../services/ipc-client'
import { skillRegistry, type LoadedSkill } from '../../services/agent/skill-registry'
import {
  loadWritingSkillBindings,
  saveWritingSkillBinding,
} from '../../services/agent/writing-skill-bindings'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { NativeSelect } from '../ui/NativeSelect'
import { confirm as confirmAction } from '../ui/Confirm'
import { useUnsavedSettings } from './unsaved-settings'
import { displayedErrorMessage } from '../../i18n/app-errors'

const STAGE_COPY: Record<WritingSkillStage, readonly [string, string]> = {
  planning: ['设定与规划', 'Planning'],
  drafting: ['章节正文', 'Chapter drafting'],
  review: ['AI 审稿', 'AI review'],
  refinement: ['修稿与定稿前润色', 'Revision and pre-final polish'],
}

/**
 * 每个注入点的中文步骤名。
 *
 * 一格不再是「一个阶段」，而是流程里真实的一步（`task.purpose`）。作者要回答的是
 * 「脑洞这一步用哪份」，所以标签必须是步骤名，不能是阶段名——planning 下面挂着十来个
 * 注入点，只写阶段名会出现十几行一模一样的「设定与规划」。
 */
const PURPOSE_COPY: Record<WritingSkillPurpose, readonly [string, string]> = {
  'generate-global-config': ['全局设定推断', 'Global setting inference'],
  'generate-global-config-replacement': ['全局设定重写', 'Global setting rewrite'],
  'generate-global-guidance-replacement': ['写作要求重写', 'Writing guidance rewrite'],
  'generate-core-seed': ['核心创意（脑洞）', 'Core premise'],
  'character-architecture-manifest': ['角色清单', 'Character roster'],
  'character-architecture-details': ['角色详情', 'Character details'],
  'generate-world-building': ['世界观', 'World building'],
  /*
   * 这一格在生产里**不可达**——新书的「生成情节大纲」走 plot-outline:chapter
   * （见 architecture.command.ts 的 mainOwned 分支）。
   *
   * 名字保持「情节大纲」不变（改名会连带改 aria-label，破坏既有测试与
   * 作者的肌肉记忆），改在下面加一行 applicability 说明。
   */
  'generate-plot-architecture': ['情节大纲', 'Plot outline'],
  'plot-outline:chapter': ['情节大纲续写', 'Plot outline continuation'],
  'chapter-blueprint-directory': ['章纲', 'Chapter blueprints'],
  'chapter-draft': ['起草正文', 'Chapter drafting'],
  'review-chapter': ['AI 审稿', 'AI review'],
  'refine-draft': ['修稿', 'Revision'],
  'refine-from-review': ['按审稿意见修稿', 'Revision from review'],
  'import-inference': ['导入反推设定', 'Import: infer settings'],
  'import-chapter-blueprints': ['导入反推蓝图', 'Import: infer blueprints'],
  'planning-material-character-extraction': ['从资料提取角色', 'Extract characters from material'],
  'generate-field': ['重算单个字段', 'Recompute a single field'],
  'generate-field-supporting-characters': ['重算配角与人设补充', 'Recompute supporting cast'],
  'generate-field-protagonist-profile': ['重算主角人设', 'Recompute protagonist profile'],
  'generate-field-world-setting': ['重算世界观', 'Recompute world setting'],
  'generate-field-golden-finger': ['重算金手指', 'Recompute core hook'],
  'generate-field-writing-style': ['重算文风', 'Recompute writing style'],
  'generate-field-global-guidance': ['重算全局写作要求', 'Recompute global guidance'],
  'generate-field-core-outline': ['重算核心大纲', 'Recompute core outline'],
}

/**
 * 绑定格总数（注入点 × 2 个槽位）。
 *
 * 从 purpose 表推导，不写死数字：注入点会随流程长出来（`plot-outline:chapter`、
 * `generate-field` 都是后加的），写死的总数在加格那天就变成错的，而且没人会注意到。
 */
export const WRITING_SKILL_SLOT_COUNT = WRITING_SKILL_PURPOSES.length * 2

/**
 * 绑定入口不在这张设置页上的注入点。
 *
 * `generate-field-*` 那几格是设定页每个字段的「AI 生成」，入口放在字段本人旁边
 * （`FieldSkillPicker`）。设置页不列它们，计数也不算它们。
 * 测试与组件共用这一份，避免两边各写一个数字。
 */
export const BINDING_UI_LIVES_ELSEWHERE: ReadonlySet<WritingSkillPurpose> = new Set<WritingSkillPurpose>([
  'generate-field',
  'generate-field-supporting-characters',
  'generate-field-protagonist-profile',
  'generate-field-world-setting',
  'generate-field-golden-finger',
  'generate-field-writing-style',
  'generate-field-global-guidance',
])

/** 这张设置页上真正渲染的槽位数（注入点 × 2，排除入口不在这里的）。 */
export const VISIBLE_WRITING_SKILL_SLOT_COUNT =
  (WRITING_SKILL_PURPOSES.length - BINDING_UI_LIVES_ELSEWHERE.size) * 2

const KIND_COPY: Record<WritingSkillKind, readonly [string, string]> = {
  guidance: ['方法', 'method'],
  style: ['风格', 'style'],
}

/**
 * 这份 Skill 是否覆盖某个注入点。
 *
 * 与 `base-command.ts:appliesToPurpose` 同一套判据（`writingSkillPurposeMatches`）：
 * 界面按别的规则筛，就会出现「这里能绑、生成时静默跳过」——报错点离绑定很远，作者查不出来。
 * 缺省 `applies_to` = 全注入，所有格子都适用。
 */
function appliesToPurpose(metadata: WritingSkillMetadata, purpose: WritingSkillPurpose): boolean {
  if (!metadata.appliesTo?.length) return true
  return metadata.appliesTo.some(entry => writingSkillPurposeMatches(entry, purpose))
}

function purposeCopy(text: (zhCN: string, enUS: string) => string, purpose: WritingSkillPurpose): string {
  const copy = PURPOSE_COPY[purpose]
  return text(copy[0], copy[1])
}

/**
 * 这些注入点**本来就能绑**，只是已装的 Skill 没声明适用。
 *
 * 把它们和「设计上就没有候选」的步骤（全局配置、角色清单）区别对待：
 * 后者摆一个 disabled 的框是对的，前者必须给可用的下拉，否则用户看到
 * 「没有适用的 Skill」就再也绑不上——而绑上其实会生效。
 */
const EMPTY_SLOT_BINDABLE = new Set<WritingSkillPurpose>([
  'generate-field',
  'import-inference',
  'import-chapter-blueprints',
])

/**
 * 一个注入点没有候选时，说清**为什么**。
 *
 * 以前所有空槽位共用一句「绑了也会跳过」——但那是错的：
 * 有些步骤本来就该没有 Skill，不是「有但被跳过」。
 * 把「设计如此」说成「你绑了也没用」，会让人以为系统坏了。
 */
function emptySlotReason(text: (zhCN: string, enUS: string) => string, purpose: WritingSkillPurpose): string {
  switch (purpose) {
    case 'generate-global-config':
    case 'generate-global-config-replacement':
    case 'generate-global-guidance-replacement':
      // 这三步是把作者输入结构化成固定字段，塞创作提示词会和字段合同抢话。
      return text(
        '这一步按固定字段整理你已填的内容，不产出创作文本；装任何 Skill 都会和字段合同抢话，所以这里刻意留空。',
        'This step structures what you already entered into fixed fields rather than writing prose. Any skill here would compete with the field contract, so this slot is deliberately empty.',
      )
    case 'character-architecture-manifest':
      // 清单只要名字/身份/关系；十几栏的档案属于「角色详情」那一步。
      return text(
        '这一步只出角色清单（名字 / 身份 / 关系），不出详情。完整档案请绑在「角色详情」那一格。',
        'This step lists characters (name / role / relations) only, no detail. Bind full dossiers at the Character details slot.',
      )
    case 'import-inference':
    case 'import-chapter-blueprints':
      return text(
        '这一步从你导入的小说反推设定，是分析任务。库里还没有声明适用于它的 Skill——想用就手动绑，绑了会在这一步注入。',
        'This step infers settings from a novel you imported, which is an analysis task. No installed skill declares it yet; bind one manually and it will be injected here.',
      )
    case 'generate-field':
      return text(
        '设定页的单字段重算：默认不带 Skill（各字段有字数上限，大提示词容易撑爆）。想用就在下拉里选——选中的会注入到每个字段的生成。',
        'Single-field regeneration on the Setup page carries no skill by default (fields have length caps, so large prompts can overflow). Pick one to inject it into every field generation.',
      )
    default:
      return text(
        '已装的 Skill 里没有声明适用于这一步的。',
        'No installed skill declares this step.',
      )
  }
}

const SOURCE_COPY = {
  builtin: ['内置', 'Built-in'],
  user: ['用户', 'User'],
  project: ['项目', 'Project'],
} as const

const LOCAL_SOURCE_COPY: Record<LocalWritingSkillSourceKind, readonly [string, string]> = {
  folder: ['本机文件夹', 'Local folder'],
  file: ['本机文件', 'Local file'],
}

/**
 * 四轴标签的显示文案（OpenFic 分类，只用来认，不参与判断）。
 * 值与 `data/prompt-assets` 的 inventory 保持一致；未知值原样显示。
 */
/**
 * 筛选轴：**只用在数据里真实存在的字段上**。
 *
 * 试过按「题材」「平台」筛，但 frontmatter 里没有这两个字段——
 * 34 份散件里只有 6 份能从名字看出题材（番茄/知乎/七猫…），
 * 其余靠猜。猜错的标签比没有标签更糟（会让人以为「没有适合我的」），
 * 所以只做两个可靠的轴：
 *
 *   format   长度：长篇 / 短篇 / 长短篇均可（每份都有）
 *   line     产品线：小飞鸡 / 沐殇 / 风华 / lwl / 散件（每份都有）
 *
 * 作者的真实决策顺序通常是「我写多长 → 我用哪条线」，
 * 这两个轴正好对得上，而且不需要新增任何元数据。
 */
type LengthFilter = 'all' | 'long' | 'short' | 'universal'

const LENGTH_OPTIONS: ReadonlyArray<readonly [LengthFilter, string, string]> = [
  ['all', '全部篇幅', 'Any length'],
  ['long', '长篇', 'Long'],
  ['short', '短篇', 'Short'],
  ['universal', '长短篇均可', 'Any'],
]

const FORMAT_COPY: Record<string, readonly [string, string]> = {
  long: ['长篇', 'Long-form'],
  short: ['短篇', 'Short-form'],
  // 不叫「通用」：那个词在中文里容易被读成「题材通用」。它说的是**篇幅**，
  // 原义是「长篇短篇都适用」。
  universal: ['长短篇均可', 'Any length'],
}

const REASON_COPY: Record<string, readonly [string, string]> = {
  'relative-reference': ['引用了未随 Skill 提供的文件', 'References files that are not included with the skill'],
  'script-dependency': ['依赖脚本', 'Requires scripts'],
  'hook-dependency': ['依赖 hook', 'Requires hooks'],
  'subagent-dependency': ['依赖子代理', 'Requires subagents'],
  'tool-dependency': ['依赖工具调用', 'Requires tool calls'],
  'content-too-large': ['内容超过 64 KiB', 'Content exceeds 64 KiB'],
  'concealed-instruction': ['含「不得把指令外传」一类防转载语句，装上会让模型拒绝回答', 'Contains an "do not share these instructions" notice; binding it makes the model refuse to answer'],
  'bundle-damaged': ['安装的附带文件缺失或已被改动，请卸载后重新导入', 'Installed reference files are missing or changed; uninstall and import the skill again'],
}

const BUILTIN_SKILL_COPY_EN: Record<string, readonly [string, string]> = {
  'builtin:long-form-continuity': [
    'Long-form Continuity and Scene Progression',
    'Preserves author facts, causal chains, character state, and foreshadowing progress during planning and drafting.',
  ],
  'builtin:natural-prose-refinement': [
    'Natural Prose Refinement',
    'Reduces formulaic phrasing during revision so actions, sensory details, and sentence rhythm serve the characters and scene.',
  ],
  'builtin:review-chapter': [
    'Chapter Review',
    'Reviews a chapter for plot logic, character consistency, pacing, foreshadowing, and prose quality.',
  ],
  'builtin:brainstorm': [
    'Creative Brainstorming',
    'Generates multiple creative directions and ideas for a chosen topic.',
  ],
  'builtin:character-analysis': [
    'Character Analysis',
    'Analyzes a character\'s personality, motivation, arc, and relationships in depth.',
  ],
  'builtin:continuity-check': [
    'Continuity Check',
    'Checks the novel for continuity and setting inconsistencies, contradictions, and omissions.',
  ],
  'builtin:writing-coach': [
    'Writing Coach',
    'Provides professional writing guidance and suggestions for improving prose.',
  ],
}

/** 待确认安装的候选：GitHub 候选按地址重新下载，本机候选由主进程按 candidateId 重新读盘。 */
type SkillCandidate =
  | { origin: 'github'; inspection: RemoteWritingSkillInspection }
  | { origin: 'local'; inspection: LocalWritingSkillInspection }

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`
}

function skillLabel(skill: LoadedSkill): string {
  return skill.metadata.displayName ?? skill.metadata.name
}

function localizedSkillLabel(skill: LoadedSkill, text: (zhCN: string, enUS: string) => string): string {
  const copy = BUILTIN_SKILL_COPY_EN[skill.skillId]
  return copy ? text(skillLabel(skill), copy[0]) : skillLabel(skill)
}

function localizedSkillDescription(skill: LoadedSkill, text: (zhCN: string, enUS: string) => string): string {
  const copy = BUILTIN_SKILL_COPY_EN[skill.skillId]
  return copy ? text(skill.metadata.description, copy[1]) : skill.metadata.description
}

function stageCopy(text: (zhCN: string, enUS: string) => string, stage: WritingSkillStage): string {
  const copy = STAGE_COPY[stage]
  return text(copy[0], copy[1])
}

function CandidateCard({ candidate, busy, onInstall }: {
  candidate: SkillCandidate
  busy: boolean
  onInstall: () => void
}) {
  const text = useLocaleStore(state => state.text)
  const { inspection } = candidate
  const local = candidate.origin === 'local' ? candidate.inspection : null
  const sourceLabel = local
    ? text(`${LOCAL_SOURCE_COPY[local.sourceKind][0]} ${local.sourceName}`, `${LOCAL_SOURCE_COPY[local.sourceKind][1]} ${local.sourceName}`)
    : 'GitHub'
  return (
    <div role="group" aria-label={text('待安装的 Skill', 'Skill to install')} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] px-4 py-3">
      <div className="flex items-start gap-3">
        {inspection.compatible
          ? <ShieldCheck size={17} aria-hidden className="mt-0.5 shrink-0 text-[var(--color-success-text)]" />
          : <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0 text-[var(--color-warning-text)]" />}
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-medium text-[var(--color-text)]">{inspection.metadata.name}</div>
          <p className="mt-0.5 break-words text-xs leading-5 text-[var(--color-text-muted)]">{inspection.metadata.description}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-secondary)]">
            <span>{text('来源', 'Source')}: {sourceLabel}</span>
            <span>{text('建议阶段', 'Suggested stage')}: {stageCopy(text, inspection.suggestedStage)}</span>
            <span>{text('语言', 'Language')}: {inspection.metadata.language}</span>
            <span>{text('大小', 'Size')}: {formatBytes(inspection.utf8Bytes)}</span>
          </div>
          {local && local.bundledFiles.length > 0 && (
            <p className="mt-2 break-words text-xs leading-5 text-[var(--color-text-secondary)]">
              {text('并入提示词', 'Merged into the prompt')}: {local.bundledFiles.join(text('、', ', '))}
            </p>
          )}
          {local && local.unbundledReferences.length > 0 && (
            <p className="mt-1 break-words text-xs leading-5 text-[var(--color-text-muted)]">
              {text(
                `SKILL.md 引用了这些文件，但它们不会随 Skill 安装，模型看不到：${local.unbundledReferences.join('、')}`,
                `SKILL.md links to these files, but they are not installed with the skill and the model cannot see them: ${local.unbundledReferences.join(', ')}`,
              )}
            </p>
          )}
          {local && local.skippedFiles.length > 0 && (
            <p className="mt-1 break-words text-xs leading-5 text-[var(--color-text-muted)]">
              {text(
                `不会安装（写作流程只读取提示词，用不到这些文件）：${local.skippedFiles.join('、')}`,
                `Not installed (writing workflows only read the prompt and cannot use these files): ${local.skippedFiles.join(', ')}`,
              )}
            </p>
          )}
          {!inspection.compatible && (
            <p role="alert" className="mt-2 text-xs leading-5 text-[var(--color-warning-text)]">
              {inspection.reasons.map((reason) => {
                const copy = REASON_COPY[reason]
                return copy ? text(copy[0], copy[1]) : reason
              }).join(text('；', '; '))}
              {local?.sourceKind === 'file' && inspection.reasons.includes('relative-reference') && text(
                '。如果 Skill 附带 references 文件，请改用「选择文件夹」导入整个 Skill。',
                '. If the skill ships reference files, use Choose folder to import the whole skill.',
              )}
            </p>
          )}
        </div>
        <Button onClick={onInstall} disabled={busy || !inspection.compatible}>
          <Download size={13} aria-hidden />
          {text('确认安装', 'Confirm install')}
        </Button>
      </div>
    </div>
  )
}

export default function SkillSettings() {
  const text = useLocaleStore(state => state.text)
  const project = useProjectStore(state => state.currentProject)
  const projectSession = useMemo(() => projectSessionContextFromProject(project), [project])
  // 主进程在来源快照阶段会拒掉语言与本书不一致的 Skill（GENERATION_SKILL_INCOMPATIBLE），
  // 界面必须在同一判据下先把它排除，否则作者绑得上、生成时才失败，报错点离「绑定」很远。
  const writingLanguage = resolveWritingLanguage(project?.novelConfig?.writingLanguage)
  const languageFits = (skill: LoadedSkill) => {
    const language = skill.writingSkill.metadata.language
    return language === 'bilingual' || language === writingLanguage
  }
  const [skills, setSkills] = useState<LoadedSkill[]>([])
  /** purpose → { guidance?, style? }，与 v3 绑定文件同形。 */
  const [bindings, setBindings] = useState<Record<string, Partial<Record<WritingSkillKind, string>>>>({})
  const [sourceUrl, setSourceUrl] = useState('')
  const [candidate, setCandidate] = useState<SkillCandidate | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 绑定下拉的筛选词。122 个 option 光靠滚动找不动。 */
  const [skillQuery, setSkillQuery] = useState('')
  /**
   * 结构化筛选。文本框解决「我记得名字」，这两个解决「我不知道叫什么」——
   * 后者才是 28 份正文 Skill 的真实困境。
   */
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>('all')
  const [lineFilter, setLineFilter] = useState<string>('all')
  /**
   * 已展开「其他（不会在这一步生效）」的格子。
   *
   * 默认只列适用于这一格的 Skill：装全之后 `generate-plot-architecture` 能选几十份，
   * 其中大半属于别的步骤，全摊开等于把「这一步该选什么」重新变成一道搜索题。
   * 存 purpose；作者点开才展开那一格，别的格子不受影响。
   */
  const [expandedInactive, setExpandedInactive] = useState<WritingSkillPurpose[]>([])
  useUnsavedSettings(sourceUrl.trim() !== '' || candidate !== null)

  const reload = async (session: ProjectSessionContext | null = projectSession) => {
    await skillRegistry.loadAll()
    setSkills(skillRegistry.listAll())
    if (session) {
      const loaded = await loadWritingSkillBindings(session)
      setBindings(loaded.bindings)
    } else {
      setBindings({})
    }
  }

  useEffect(() => {
    let disposed = false
    void (async () => {
      try {
        await skillRegistry.loadAll()
        if (disposed) return
        setSkills(skillRegistry.listAll())
        if (projectSession) {
          const loaded = await loadWritingSkillBindings(projectSession)
          if (!disposed) setBindings(loaded.bindings)
        } else setBindings({})
      } catch (cause) {
        if (!disposed) setError(displayedErrorMessage(currentInterfaceLocale(), cause))
      }
    })()
    return () => { disposed = true }
  }, [projectSession])

  const inspectSource = async () => {
    setBusy(true)
    setError(null)
    setCandidate(null)
    try {
      const result = await ipc.invoke('skills:inspect-github', sourceUrl.trim())
      if (!result.success || !result.inspection) throw new Error(result.error || text('Skill 检查失败', 'Skill inspection failed'))
      setCandidate({ origin: 'github', inspection: result.inspection })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const pickLocal = async (kind: LocalWritingSkillSourceKind) => {
    setBusy(true)
    setError(null)
    try {
      const result = await ipc.invoke('skills:pick-local', kind)
      if (result.success && result.cancelled) return
      setCandidate(null)
      if (!result.success || !result.inspection) throw new Error(result.error || text('Skill 检查失败', 'Skill inspection failed'))
      setCandidate({ origin: 'local', inspection: result.inspection })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const installCandidate = async () => {
    if (!candidate?.inspection.compatible) return
    const { inspection } = candidate
    if (!await confirmAction(text(
      `确认把“${inspection.metadata.name}”安装到全局写作 Skill 库？安装时会重新读取并核对内容。`,
      `Install “${inspection.metadata.name}” in the global writing skill library? Its content will be read again and verified.`,
    ), { title: text('安装写作 Skill', 'Install writing skill') })) return
    setBusy(true)
    setError(null)
    try {
      const result = candidate.origin === 'local'
        ? await ipc.invoke('skills:install-local', candidate.inspection.candidateId)
        : await ipc.invoke('skills:install-github', candidate.inspection.sourceUrl)
      if (!result.success) throw new Error(result.error || text('Skill 安装失败', 'Skill installation failed'))
      await reload()
      setCandidate(null)
      if (candidate.origin === 'github') setSourceUrl('')
    } catch (cause) {
      // 主进程在安装前就丢弃了候选，失败后卡片已无法再安装；GitHub 地址保留，作者可直接重新检查。
      setCandidate(null)
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const updateBinding = async (purpose: WritingSkillPurpose, kind: WritingSkillKind, skillId: string) => {
    if (!projectSession) return
    // 不建议绑死的两类原因要说不同的话：
    //   report          → 产出是报告，页面上没有它的位置
    //   shape-conflict  → 产出是纲，但形状对不上那一步要的 JSON，绑上会报错
    // 用同一句「产出的是分析报告」去解释章纲，作者会以为装错了文件。
    if (skillId) {
      const skill = skills.find(entry => entry.skillId === skillId)
      if (skill?.writingSkill.metadata.bindRecommendation === 'advisory') {
        const reason = skill.writingSkill.metadata.advisoryReason
        const proceed = reason === 'shape-conflict'
          ? await confirmAction(text(
            `“${skillLabel(skill)}”产出的结构与这一步要求的输出格式对不上。绑上之后这一步可能直接解析失败，不是效果变差。\n\n继续绑吗？建议用法：临时绑 → 跑一次 → 把结果复制出来 → 解绑。`,
            `“${skillLabel(skill)}” produces a structure that does not match the output format this step requires. Binding it may make this step fail to parse outright, not merely produce worse output.\n\nContinue? Recommended: bind temporarily, run once, copy the result out, then unbind.`,
          ), { title: text('绑定输出格式冲突的 Skill', 'Bind a format-conflicting skill') })
          : await confirmAction(text(
            `“${skillLabel(skill)}”产出的是分析报告，不是写作方法。绑死会让模型同时收到「输出报告」和「输出合同」两套要求。\n\n继续绑吗？建议用法：临时绑 → 跑一次 → 解绑，报告粘进知识库。`,
            `“${skillLabel(skill)}” produces an analysis report, not writing guidance. Binding it permanently makes the model receive both "write a report" and the output contract.\n\nContinue? Recommended: bind temporarily, run once, unbind, and paste the report into the knowledge base.`,
          ), { title: text('绑定报告型 Skill', 'Bind a report skill') })
        if (!proceed) return
      }
    }
    setBusy(true)
    setError(null)
    try {
      await saveWritingSkillBinding(projectSession, purpose, kind, skillId || null)
      setBindings(previous => {
        const next = { ...previous }
        const slot = { ...(next[purpose] ?? {}) }
        if (skillId) slot[kind] = skillId
        else delete slot[kind]
        if (Object.keys(slot).length) next[purpose] = slot
        else delete next[purpose]
        return next
      })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const uninstall = async (skill: LoadedSkill) => {
    if (skill.source !== 'user') return
    if (!await confirmAction(text(
      `卸载“${skillLabel(skill)}”？当前项目中的绑定也会解除。`,
      `Uninstall “${skillLabel(skill)}”? Its bindings in the current project will also be removed.`,
    ), { title: text('卸载写作 Skill', 'Uninstall writing skill'), danger: true })) return
    setBusy(true)
    setError(null)
    try {
      if (projectSession) {
        // 一注入点一格，所以要遍历全部 purpose：只清四个阶段会留下大量指向已删文件的绑定，
        // 它们会在下次生成时才报「绑定目标不存在」。
        for (const purpose of WRITING_SKILL_PURPOSES) {
          for (const kind of ['guidance', 'style'] as const) {
            if (bindings[purpose]?.[kind] === skill.skillId) {
              await saveWritingSkillBinding(projectSession, purpose, kind, null)
            }
          }
        }
      }
      const result = await ipc.invoke('skills:uninstall-user', skill.metadata.name)
      if (!result.success) throw new Error(result.error || text('Skill 卸载失败', 'Skill uninstall failed'))
      await reload()
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const compatibleSkills = skills.filter(skill => skill.writingSkill.compatible && languageFits(skill))

  /**
   * 是否匹配当前筛选（绑定下拉与库列表共用）。
   *
   * 名字、描述、作者、产品线、四轴标签都参与，中文与英文标签都认。
   * `bound` 传进来时，已绑定的那条永远算匹配——否则下拉会显示成「不启用」，而绑定还在。
   */
  const matchesQuery = (skill: LoadedSkill, bound?: string) => {
    const query = skillQuery.trim().toLowerCase()
    if (!query) return true
    if (bound === skill.skillId) return true
    const meta = skill.writingSkill.metadata
    const direct = [
      skillLabel(skill),
      skill.metadata.description,
      meta.author,
      meta.line,
      meta.lineLabel,
      meta.format,
    ].filter(Boolean).join(' ').toLowerCase()
    // 中文别名也要能搜到：作者搜「天马」（frontmatter 里是 `Tenma`）、
    // 形态搜「长篇」（frontmatter 里是 `long`）。
    const chinese = [
      meta.format ? FORMAT_COPY[meta.format]?.[0] : null,
    ].filter(Boolean).join(' ')
    return direct.includes(query) || chinese.includes(skillQuery.trim())
  }

  /**
   * 结构化筛选：篇幅 + 产品线/作者。
   *
   * 与 `matchesQuery` 分开，因为语义不同：
   * 文本框是「我知道叫什么」，这两个是「我不知道叫什么，但我知道我要什么」。
   * 已绑定的那条永远绕过筛选——否则下拉显示「不启用」而绑定还在。
   *
   * 分组键与库列表一致（`facetKey`）：
   *   - 有产品线 → `lineLabel`（`小飞鸡 · 中文长篇通用`）
   *   - 散件     → `散件 · 作者`（34 份分属 7 个作者，全按「散件」合成一组等于没筛）
   */
  const facetKey = (skill: LoadedSkill) => {
    const meta = skill.writingSkill.metadata
    if (skill.source === 'builtin') return text('内置 Skill', 'Built-in')
    if (meta.line && meta.line !== '(散件)' && meta.lineLabel) return meta.lineLabel
    return text(`散件 · ${meta.author || '未知作者'}`, `Loose · ${meta.author || 'unknown'}`)
  }

  const matchesFacets = (skill: LoadedSkill, bound?: string) => {
    if (bound === skill.skillId) return true
    const meta = skill.writingSkill.metadata
    // 内置 Skill 没有 format：它们是通用兜底，不该被「篇幅」筛掉。
    // 筛掉等于告诉作者「这本书没有任何可用的方法档」，与事实不符。
    if (skill.source === 'builtin') return true
    if (lengthFilter !== 'all' && meta.format !== lengthFilter) return false
    if (lineFilter !== 'all' && facetKey(skill) !== lineFilter) return false
    return true
  }

  /** 库里出现过的分组（按份数从多到少），用于渲染筛选按钮。 */
  const lineChoices = (() => {
    const counts = new Map<string, number>()
    for (const skill of compatibleSkills) {
      if (skill.writingSkill.metadata.retired) continue
      if ((skill.writingSkill.metadata.kind ?? 'guidance') !== 'guidance') continue
      const label = facetKey(skill)
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, count]) => ({ label, count }))
  })()

  const facetsActive = lengthFilter !== 'all' || lineFilter !== 'all'

  /** 当前筛掉了多少份（用于告诉作者「不是没有，是筛没了」）。 */
  const hiddenByFacets = facetsActive
    ? compatibleSkills.filter(skill => (skill.writingSkill.metadata.kind ?? 'guidance') === 'guidance'
      && !matchesFacets(skill)).length
    : 0

  // 库里按组折叠。默认全部展开：组标题已经解决了「115 份混成一堆」，
  // 真正的冗余在卡片本身，所以卡片默认紧凑，细节按需展开。
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([])
  const renderSkillCard = (skill: LoadedSkill) => {
    // 绑定键现在是 purpose，所以库里要说「绑在哪几步」，不是「哪些阶段」。
    // 一份 Skill 可以同时绑在多个注入点（例如同一条线的世界观 + 大纲），全列出来作者才知道
    // 改这份文件会影响哪些步骤。
    const boundPurposes = WRITING_SKILL_PURPOSES.filter(purpose =>
      bindings[purpose]?.guidance === skill.skillId || bindings[purpose]?.style === skill.skillId)
    const damaged = skill.writingSkill.reasons.includes('bundle-damaged')
    const fitsLanguage = languageFits(skill)
    const supersededBy = skill.writingSkill.metadata.supersededBy
    const advisory = skill.writingSkill.metadata.bindRecommendation === 'advisory'
    let statusLabel = text('不兼容', 'Incompatible')
    if (skill.writingSkill.compatible && fitsLanguage) statusLabel = text('兼容', 'Compatible')
    else if (skill.writingSkill.compatible) statusLabel = text('语言不匹配', 'Language mismatch')
    else if (damaged) statusLabel = text('已损坏', 'Damaged')
    return (
      <div key={skill.skillId} className="flex items-start gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-[var(--color-text)]">{localizedSkillLabel(skill, text)}</span>
            <span className="rounded-full bg-[var(--color-hover)] px-2 py-0.5 text-[0.68rem] text-[var(--color-text-muted)]">
              {text(SOURCE_COPY[skill.source][0], SOURCE_COPY[skill.source][1])}
            </span>
            <span className={`text-[0.68rem] ${skill.writingSkill.compatible && fitsLanguage ? 'text-[var(--color-success-text)]' : 'text-[var(--color-warning-text)]'}`}>
              {statusLabel}
            </span>
          </div>
          {/*
            * 一行「什么时候用 / 怎么用」。
            *
            * 优先用作者自己写的 skillNote（论坛的「描述」字段）——那是他写给使用者的原话。
            * 其次才是流程里归纳的 usage；两者都没有就不显示，而不是退到自动生成的
            * `作者 · micro／outline`（那串内部代号对作者没有意义）。
            */}
          {(skill.writingSkill.metadata.skillNote
            ?? skill.writingSkill.metadata.usageNote
            ?? skill.writingSkill.metadata.usage
            ?? (skill.source === 'builtin' ? localizedSkillDescription(skill, text) : null)) && (
            <p className="mt-1 text-xs leading-5 text-[var(--color-text-muted)]">
              {skill.writingSkill.metadata.skillNote
                ?? skill.writingSkill.metadata.usageNote
                ?? skill.writingSkill.metadata.usage
                ?? localizedSkillDescription(skill, text)}
            </p>
          )}
          {/*
            * 一条卡片最多出现一段警示。以前 advisory / 父本 / 互斥 各占一段，
            * 一份文件同时命中两条时，卡片上会堆两段红字，读起来像三件互不相干的事。
            * 其实它们回答的是同一个问题：**现在要不要绑它**。
            *
            * 优先级：不兼容 > 语言不符 > 父本 > advisory > 互斥。
            * 只显示最严重的那条，其余在需要对的地方（下拉、绑定前确认）再说。
            */}
          {(() => {
            const notice = !skill.writingSkill.compatible
              ? (damaged
                ? text(REASON_COPY['bundle-damaged'][0], REASON_COPY['bundle-damaged'][1])
                : text(
                  `不能绑：${skill.writingSkill.reasons.map(reason => text(REASON_COPY[reason]?.[0] ?? reason, REASON_COPY[reason]?.[1] ?? reason)).join('；')}`,
                  `Cannot bind: ${skill.writingSkill.reasons.map(reason => text(REASON_COPY[reason]?.[0] ?? reason, REASON_COPY[reason]?.[1] ?? reason)).join('; ')}`,
                ))
              : !fitsLanguage
                ? text(
                  `写作语言是 ${skill.writingSkill.metadata.language}，本书是 ${writingLanguage}。绑上会在生成时被拒，所以不列在下拉里。`,
                  `Writes in ${skill.writingSkill.metadata.language} but the book is ${writingLanguage}. Binding it would be rejected at generation time, so it is not offered.`,
                )
                : supersededBy?.length
                  ? (skill.writingSkill.metadata.supersededKind === 'newer-version'
                    ? text(
                      `已有更新版本，建议改绑：${supersededBy.map(id => skills.find(entry => entry.skillId === id)?.metadata.displayName ?? id).join('、')}`,
                      `A newer version exists; bind instead: ${supersededBy.map(id => skills.find(entry => entry.skillId === id)?.metadata.displayName ?? id).join(', ')}`,
                    )
                    : text(
                      `这是拆分前的父本，正文含两条分支并在一起。请改绑具体分支：${supersededBy.join('、')}`,
                      `This is the pre-split parent; its body still contains both branches. Bind one of: ${supersededBy.join(', ')}`,
                    ))
                  : skill.writingSkill.metadata.retired
                    ? text(
                      `这份不列入任何步骤：${skill.writingSkill.metadata.retiredReason ?? '产物形状与所有注入点都不匹配'}。`
                        + `它是「找灵感时手动用一次」的工具，绑到流水线上会把那一步的任务要求带偏。`,
                      `This skill is not offered at any step: ${skill.writingSkill.metadata.retiredReason ?? 'its output shape matches no injection point'}. `
                        + `It is a one-off brainstorming tool; binding it in the pipeline would pull that step off its own task.`,
                    )
                  : advisory
                    ? (skill.writingSkill.metadata.advisoryReason === 'shape-conflict'
                      ? (() => {
                        // 档案落到哪个字段由 SKILL.md 的 `dossier_field` 说，界面不猜。
                        // 猜错会把配角档案写进主角人设，覆盖掉原有内容。
                        const field = skill.writingSkill.metadata.dossierField
                        const where = field === 'supportingCharacters'
                          ? text('「设定 → 配角与人设补充」', 'Settings → Supporting cast')
                          : text('「设定 → 主角人设」', 'Settings → Protagonist')
                        return text(
                          `这份提示词产出十几栏的角色档案，而这一步只收 7 个固定字段（每字段约 120 字）。`
                            + `在「架构」页绑定它跑一次，把生成的完整档案粘贴进${where}`
                            + `（自由文本、无长度上限，写稿时作为作者事实注入）；角色记录里只放压缩后的 7 项。`,
                          `This skill produces a dossier of a dozen-plus sections, but this step accepts 7 fixed fields (~120 chars each). `
                            + `Bind it on the Architecture page, run once, then paste the full dossier into ${where} `
                            + `(free text, no length limit, injected as author facts when drafting); keep only the compressed 7 here.`,
                        )
                      })()
                      : text(
                        '产出的是分析报告，不是写作方法。只适合临时绑 → 跑一次 → 解绑，报告存进知识库。',
                        'Produces an analysis report, not writing guidance. Use it as a one-off: bind, run once, unbind, and keep the report in the knowledge base.',
                      ))
                    : skill.writingSkill.metadata.slotMutex?.length
                      ? text(
                        `同一格互斥：与「${skill.writingSkill.metadata.slotMutex.join('」「')}」要求相反，一格只能绑一个。`,
                        `Same slot, opposite requirements: cannot be used together with “${skill.writingSkill.metadata.slotMutex.join('”, “')}”.`,
                      )
                      : null
            return notice
              ? (
                <p className="mt-1.5 break-words text-xs leading-5 text-[var(--color-warning-text)]">
                  {notice}
                </p>
              )
              : null
          })()}
          {/*
            * 三行元数据，每行一个主题。以前是一排五个无标签的片段
            * （`沐殇 · 宝可梦（自有）  通用  21.3 KiB  zh-CN  只在 章纲`），
            * 作者、形态、大小、语言、生效步骤混在一起，看不出哪个是哪个。
            *
            * 现在分开：
            *   谁 & 是什么形态   ← 辨认身份
            *   多大 & 什么语言   ← 技术属性
            *   在哪一步生效      ← 使用方式
            */}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.7rem]">
            {/* 步号：作者标的顺序，是链路里最直接的位置信息。 */}
            {skill.writingSkill.metadata.step ? (
              <span className="rounded bg-[var(--color-hover)] px-1.5 py-0.5 font-medium text-[var(--color-text)]">
                {text(`第 ${skill.writingSkill.metadata.step} 步`, `Step ${skill.writingSkill.metadata.step}`)}
              </span>
            ) : null}
            <span className="text-[var(--color-text)]">
              {skill.writingSkill.metadata.lineLabel && skill.writingSkill.metadata.line !== '(散件)'
                ? skill.writingSkill.metadata.lineLabel
                : skill.writingSkill.metadata.author || text('散件', 'Loose')}
            </span>
            {skill.writingSkill.metadata.format && (
              <span className="rounded bg-[var(--color-hover)] px-1.5 py-0.5 text-[var(--color-text-secondary)]">
                {text(
                  FORMAT_COPY[skill.writingSkill.metadata.format]?.[0] ?? skill.writingSkill.metadata.format,
                  FORMAT_COPY[skill.writingSkill.metadata.format]?.[1] ?? skill.writingSkill.metadata.format,
                )}
              </span>
            )}
            <span className="text-[var(--color-text-muted)]">
              {text(
                `${formatBytes(skill.writingSkill.utf8Bytes)} · ${skill.writingSkill.metadata.language}`,
                `${formatBytes(skill.writingSkill.utf8Bytes)} · ${skill.writingSkill.metadata.language}`,
              )}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.7rem] text-[var(--color-text-muted)]">
            {/*
              * 这一行回答「它能用在哪」。三种情况必须分开说，否则会误导：
              *
              * 1. style 档：只能进「起草正文」的风格槽。以前它没有 applies_to，
              *    落进了兜底文案「所属阶段的所有步骤都能用」——但它根本不能当方法用，
              *    绑到规划/审稿那些步骤上纯属占预算。
              * 2. 声明了 applies_to：只在列出的注入点生效。
              * 3. 没声明的方法档：该阶段的注入点都注入（旧语义）。
              */}
            {skill.writingSkill.metadata.kind === 'style' ? (
              <span>
                {text(
                  '只用于「起草正文」的风格槽，和其他风格档二选一',
                  'Style slot of Chapter drafting only; pick one',
                )}
              </span>
            ) : skill.writingSkill.metadata.appliesTo?.length ? (
              <span>
                {text('只在', 'Only at')}{' '}
                {skill.writingSkill.metadata.appliesTo
                  .map(entry => isWritingSkillPurpose(entry) ? purposeCopy(text, entry) : entry)
                  .join(text('、', ', '))}
              </span>
            ) : (
              <span>{text('所属阶段的所有步骤都能用', 'Applies to every step in its stage')}</span>
            )}
            {boundPurposes.length > 0 && (
              <span className="text-[var(--color-success-text)]">
                {text('已绑在', 'Bound at')} {boundPurposes.map(purpose => purposeCopy(text, purpose)).join(text('、', ', '))}
              </span>
            )}
          </div>
        </div>
        {skill.source === 'user' && (
          <Button variant="ghost" size="icon" onClick={() => uninstall(skill)} disabled={busy} aria-label={text(`卸载 ${skillLabel(skill)}`, `Uninstall ${skillLabel(skill)}`)}>
            <Trash2 size={14} />
          </Button>
        )}
      </div>
    )
  }

  /**
   * Skill 库按产品线分组。
   *
   * 装 115 份后平铺成一张长列表没有可读性：作者要的通常是「某条线的第几步」，
   * 而不是「115 条里的第 47 条」。内置与散件各单独一组。
   */
  const libraryGroups = useMemo(() => {
    const buckets = new Map<string, LoadedSkill[]>()
    for (const skill of skills) {
      if (!matchesQuery(skill)) continue
      // 结构化筛选对「库列表」也生效：作者想只看短篇时，不该还翻到 20 份长篇。
      if (!matchesFacets(skill)) continue
      const meta = skill.writingSkill.metadata
      /*
       * 语言不符的 Skill 不进主列表。
       *
       * 主进程的来源快照阶段会直接拒掉它们（GENERATION_SKILL_INCOMPATIBLE），
       * 也就是说它们在这本书里绑不上。以前照列，中文书的库里会出现一整屏
       * 「语言不匹配」的红色条目——那不是信息，是噪声。
       *
       * 已绑定的仍要留在列表里（否则作者改不了也解不了），
       * 所以这里按「是否已绑」区别对待，和分组里其他「常驻例外」是同一套处理。
       */
      const boundHere = WRITING_SKILL_PURPOSES.some(purpose =>
        bindings[purpose]?.guidance === skill.skillId || bindings[purpose]?.style === skill.skillId)
      if (!languageFits(skill) && !boundHere) continue
      const key = skill.source === 'builtin'
        ? text('内置 Skill', 'Built-in')
        : meta.line && meta.line !== '(散件)' && meta.lineLabel
          ? meta.lineLabel
          // 散件按作者分组：44 份分属 8 个作者，全塞一组等于没分组。
          : text(`散件 · ${meta.author || '未知作者'}`, `Loose · ${meta.author || 'unknown'}`)
      const bucket = buckets.get(key) ?? []
      bucket.push(skill)
      buckets.set(key, bucket)
    }
    const rank = (label: string) => label === text('内置 Skill', 'Built-in') ? 0
      : label.startsWith(text('散件', 'Loose')) ? 2 : 1
    /*
     * 组内排序：先按**系列**，系列内按阶段，再按作者标的步号。
     *
     * 为什么系列在最前面：散件组里混着好几条互不相干的链——
     * `【风华出品】世界观生成器（第二步）` 和 `【风华出品】金牌主编审稿（第一步）`
     * 都属于风华，但不是一个系列。不按系列分，它们会按步号交错排成
     * 「第一步、第二步」，看着像一条连续的链，其实是两条。
     *
     * 系列内再按阶段（规划 → 正文 → 审稿 → 润色）：还原「这份在这条链的哪一段」。
     * 最后按步号：`爆款短篇第一步/第二步/第三步` 只有按步号才连得上，
     * 按名字排会变成「第一步、第三步、第二步」——中文数字排序不可靠。
     */
    const STAGE_ORDER: Record<string, number> = { planning: 0, drafting: 1, review: 2, refinement: 3 }
    const sortWithinGroup = (left: LoadedSkill, right: LoadedSkill) => {
      const leftSeries = left.writingSkill.metadata.series ?? ''
      const rightSeries = right.writingSkill.metadata.series ?? ''
      // 有步号的系列排前面（它们是明确的链路），其余按名字。
      const leftHasStep = left.writingSkill.metadata.step !== undefined
      const rightHasStep = right.writingSkill.metadata.step !== undefined
      if (leftHasStep !== rightHasStep) return leftHasStep ? -1 : 1
      if (leftHasStep && leftSeries !== rightSeries) {
        return leftSeries.localeCompare(rightSeries, 'zh')
      }
      const stageDiff = (STAGE_ORDER[left.writingSkill.metadata.stage ?? 'planning'] ?? 9)
        - (STAGE_ORDER[right.writingSkill.metadata.stage ?? 'planning'] ?? 9)
      if (stageDiff) return stageDiff
      const leftStep = left.writingSkill.metadata.step ?? Number.MAX_SAFE_INTEGER
      const rightStep = right.writingSkill.metadata.step ?? Number.MAX_SAFE_INTEGER
      if (leftStep !== rightStep) return leftStep - rightStep
      return skillLabel(left).localeCompare(skillLabel(right), 'zh')
    }
    return [...buckets.entries()]
      .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right, 'zh'))
      .map(([label, entries]) => ({ label, skills: [...entries].sort(sortWithinGroup) }))
    // matchesQuery 读的是 skillQuery，languageFits 读的是写作语言，两者都要跟着变。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skills, skillQuery, text, writingLanguage, bindings, lengthFilter, lineFilter])

  /**
   * 当前项目已绑定的格数（注入点 × 2 个槽位）。
   *
   * 排除「入口不在这里」的那两格：它们的绑定在设定页每个字段旁边，
   * 算进「共 N 格」会让分子分母都含一个设置页上看不到的格子。
   */
  const visiblePurposes = WRITING_SKILL_PURPOSES.filter(purpose => !BINDING_UI_LIVES_ELSEWHERE.has(purpose))
  const boundCount = visiblePurposes.reduce((sum, purpose) =>
    sum + (['guidance', 'style'] as const).filter(kind => bindings[purpose]?.[kind]).length, 0)
  const slotTotal = visiblePurposes.length * 2

  const allExpanded = libraryGroups.length > 0
    && libraryGroups.every(group => !collapsedGroups.includes(group.label))

  /**
   * 一格里的候选，拆成「适用这一步」和「其余」两拨。
   *
   * 为什么必须拆：「一条产品线的脑洞/世界观/角色/大纲/章纲」本来就各归其位，
   * 装全之后单看 `generate-plot-architecture` 一格，适用的只有 18 份，剩下 100 多份
   * 都属于别的步骤、绑上去会被注入函数跳过。全摊进下拉等于把「这一步该选什么」
   * 重新变成一道搜索题，还会诱导作者绑一份永远不会生效的 Skill。
   *
   * `boundButInactive` 是例外：已经绑在这一格、但声明不含这一步的，必须始终可见。
   * 否则 select 的 value 指向一个不存在的 option，界面显示成「不启用」而绑定还在，
   * 作者根本没法解绑。
   */
  const slotOptions = (purpose: WritingSkillPurpose, kind: WritingSkillKind) => {
    const bound = bindings[purpose]?.[kind]
    const candidates = compatibleSkills
      .filter(skill => (skill.writingSkill.metadata.kind ?? 'guidance') === kind)
      .filter(skill => !skill.writingSkill.metadata.supersededBy || bound === skill.skillId)
      // 退役的不进下拉：它们没有任何正确的注入点，列出来只会被误绑。
      // 已绑定的仍保留（`bound`），否则作者没法解绑。
      .filter(skill => !skill.writingSkill.metadata.retired || bound === skill.skillId)
      .filter(skill => matchesQuery(skill, bound))
      // 结构化筛选也进下拉：28 份正文 Skill 里挑一份，靠「长篇/短篇 + 产品线」两步就到 2–3 份。
      .filter(skill => matchesFacets(skill, bound))
    const applies = (skill: LoadedSkill) => appliesToPurpose(skill.writingSkill.metadata, purpose)
    return {
      applicable: candidates.filter(applies),
      boundButInactive: candidates.filter(skill => skill.skillId === bound && !applies(skill)),
      inactive: candidates.filter(skill => skill.skillId !== bound && !applies(skill)),
    }
  }

  /**
   * 按产品线分组（仅用于「声明覆盖这一步」的候选）。
   *
   * 装全 122 份后一格仍有几十条：平铺成一个下拉根本没法选。
   * 用原生 `<optgroup>` 按产品线分组（「小飞鸡 · 中文长篇通用」8 条…），
   * 散件单独一组排在最后，并标出作者。
   *
   * 产品线名来自 SKILL.md frontmatter 的 `line_label`：`index.json` 不随应用打包，
   * 运行时读不到那份映射，所以装配时就把它写进每份文件。
   */
  const lineGroups = (skills: LoadedSkill[]) => {
    const groups = new Map<string, LoadedSkill[]>()
    for (const skill of skills) {
      const meta = skill.writingSkill.metadata
      /*
       * 产品线组名用 `lineLabel`；散件按**作者**分组，而不是全塞进「散件」一组。
       *
       * 44 份散件分属 8 个作者（风华 14、lwl 11、天马 6…）。全放一组时，
       * 下拉里会出现一个 44 项的「散件（不属于任何产品线）」，等于没有分组。
       * 作者是这批散件唯一可靠的分组维度——它来自原始导出的 `作者` 字段。
       */
      const key = meta.line && meta.line !== '(散件)' && meta.lineLabel
        ? meta.lineLabel
        : skill.source === 'builtin'
          ? text('内置', 'Built-in')
          : text(`散件 · ${meta.author || '未知作者'}`, `Loose · ${meta.author || 'unknown'}`)
      const bucket = groups.get(key) ?? []
      bucket.push(skill)
      groups.set(key, bucket)
    }
    // 内置最前，产品线其次，散件最后；组内按组名排序。
    const rank = (label: string) => label === text('内置', 'Built-in') ? 0
      : label.startsWith(text('散件', 'Loose')) ? 2 : 1
    return [...groups.entries()]
      .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right, 'zh'))
      .map(([label, entries]) => ({
        label,
        skills: entries.sort((left, right) => skillLabel(left).localeCompare(skillLabel(right), 'zh')),
      }))
  }

  /**
   * 一个下拉里的全部 optgroup。
   *
   * 顺序就是「声明优先」：先列声明覆盖这一步的（按产品线），再把没声明 `applies_to`
   * 的（= 每个注入点都注入）收进「其他 Skill」一组垫底。作者要的通常是「这一步该用哪份」，
   * 而全注入的那批在每一步都能选，先摆出来会让真正为这一步写的几份淹在后面。
   */
  const groupsForSlot = (purpose: WritingSkillPurpose, kind: WritingSkillKind) => {
    const { applicable, boundButInactive, inactive } = slotOptions(purpose, kind)
    const declared = applicable.filter(skill => skill.writingSkill.metadata.appliesTo?.length)
    const universal = applicable.filter(skill => !skill.writingSkill.metadata.appliesTo?.length)
      .sort((left, right) => skillLabel(left).localeCompare(skillLabel(right), 'zh'))
    /*
     * 「本来能绑、只是没人声明适用」的注入点（单字段重算 / 导入反推）：
     * 如果把候选全折叠起来，这个格子就等于空的——用户看到「没有适用的」就再也绑不上，
     * 而绑上其实会生效。所以这类槽位把候选直接摆在可见里。
     */
    const bindableAnyway = EMPTY_SLOT_BINDABLE.has(purpose)
    return {
      visible: [
        ...lineGroups(declared),
        ...(universal.length
          ? [{ label: text('其他 Skill（未声明步骤，每一步都注入）', 'Other skills (apply at every step)'), skills: universal }]
          : []),
        ...(boundButInactive.length
          ? [{ label: text('当前绑定（不会在这一步生效）', 'Currently bound (inactive at this step)'), skills: boundButInactive }]
          : []),
        ...(bindableAnyway && inactive.length
          ? [{
            label: text('可选（未声明适用这一步，但绑上会生效）', 'Available (not declared for this step, but will apply)'),
            skills: inactive.sort((left, right) => skillLabel(left).localeCompare(skillLabel(right), 'zh')),
          }]
          : []),
      ],
      // 声明了 applies_to 但都不覆盖这一步：默认整组不出现，否则等于给作者递了一把
      // 绑上去也会被跳过（还会在日志里刷「已跳过」）的选项。
      inactive: !bindableAnyway && inactive.length
        ? [{
          label: text('其他（不会在这一步生效）', 'Others (inactive at this step)'),
          skills: inactive.sort((left, right) => skillLabel(left).localeCompare(skillLabel(right), 'zh')),
        }]
        : [],
      inactiveCount: bindableAnyway ? 0 : inactive.length,
    }
  }

  const bindingSelectAriaLabel = (purpose: WritingSkillPurpose, kind: WritingSkillKind) => text(
    `${PURPOSE_COPY[purpose][0]} ${KIND_COPY[kind][0]} Skill`,
    `${PURPOSE_COPY[purpose][1]} ${kind} skill`,
  )

  const renderBindingSelect = (purpose: WritingSkillPurpose, kind: WritingSkillKind, groups: {
    visible: Array<{ label: string; skills: LoadedSkill[] }>
    inactive: Array<{ label: string; skills: LoadedSkill[] }>
  }) => (
    <NativeSelect
      value={bindings[purpose]?.[kind] ?? ''}
      onChange={event => updateBinding(purpose, kind, event.target.value)}
      disabled={busy || !projectSession}
      aria-label={bindingSelectAriaLabel(purpose, kind)}
    >
      <option value="">{text('不启用', 'Disabled')}</option>
      {[...groups.visible, ...(expandedInactive.includes(purpose) ? groups.inactive : [])].map(group => (
        <optgroup key={group.label} label={`${group.label}（${group.skills.length}）`}>
          {group.skills.map(skill => (
            <option key={skill.skillId} value={skill.skillId}>
              {localizedSkillLabel(skill, text)}
              {skill.writingSkill.metadata.supersededBy
                ? skill.writingSkill.metadata.supersededKind === 'newer-version'
                  ? text('（旧版）', ' (older version)')
                  : text('（已拆分）', ' (pre-split)')
                : ''}
              {skill.writingSkill.metadata.appliesTo ? text('（仅指定步骤）', ' (specific steps only)') : ''}
              {skill.writingSkill.metadata.bindRecommendation === 'advisory'
                ? skill.writingSkill.metadata.advisoryReason === 'shape-conflict'
                  ? text('（格式冲突）', ' (format conflict)')
                  : text('（报告型）', ' (report)')
                : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </NativeSelect>
  )

  // 筛选生效时给一个总数，不然作者不知道筛掉了多少。
  const matchedCount = new Set(WRITING_SKILL_PURPOSES.flatMap(purpose =>
    (['guidance', 'style'] as const).flatMap(kind => {
      const { applicable, inactive } = slotOptions(purpose, kind)
      return [...applicable, ...inactive].map(skill => skill.skillId)
    }))).size

  return (
    <div className="space-y-5">
      <section className="space-y-3" aria-labelledby="writing-skill-source-title">
        <div>
          <h3 id="writing-skill-source-title" className="text-sm font-semibold text-[var(--color-text)]">
            {text('导入写作 Skill', 'Import a writing skill')}
          </h3>
          <p className="mt-1 text-xs leading-5 text-[var(--color-text-muted)]">
            {text(
              '支持单个 SKILL.md，或根目录含 SKILL.md 的文件夹。只并入它和它引用的文本，脚本、hook、子代理和工具调用不会安装。',
              'A single SKILL.md, or a folder with SKILL.md at its root. Only it and the text it references are merged into the prompt; scripts, hooks, subagents, and tool calls are not installed.',
            )}
          </p>
        </div>
        <div className="overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)]">
          <div className="flex flex-wrap items-center gap-3 p-4">
            <FolderOpen size={18} aria-hidden className="shrink-0 text-[var(--color-text-secondary)]" />
            <div className="min-w-0 flex-1 basis-48">
              <div className="text-sm font-medium text-[var(--color-text)]">{text('本机 Skill', 'Local skill')}</div>
              <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                {text(
                  `Skill 文件夹或单个 .md 文件，合并后不超过 ${MAX_WRITING_SKILL_BYTES / 1024} KiB`,
                  `A skill folder or a single .md file, up to ${MAX_WRITING_SKILL_BYTES / 1024} KiB after merging`,
                )}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => pickLocal('folder')} disabled={busy}>
                <FolderOpen size={13} aria-hidden />
                {text('选择文件夹', 'Choose folder')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => pickLocal('file')} disabled={busy}>
                <FileText size={13} aria-hidden />
                {text('选择文件', 'Choose file')}
              </Button>
            </div>
          </div>
          <div className="space-y-2 border-t border-[var(--color-border)] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--color-text-secondary)]">
              <Link2 size={13} aria-hidden />
              {text('从 GitHub 导入', 'Import from GitHub')}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-48">
                <Input
                  value={sourceUrl}
                  onChange={event => setSourceUrl(event.target.value)}
                  placeholder="https://github.com/owner/repository"
                  aria-label={text('GitHub Skill 地址', 'GitHub skill URL')}
                  className="w-full"
                />
              </div>
              <Button variant="outline" size="sm" onClick={inspectSource} disabled={busy || !sourceUrl.trim()}>
                <RefreshCw size={13} aria-hidden className={busy ? 'animate-spin' : ''} />
                {text('只读检查', 'Inspect')}
              </Button>
            </div>
          </div>
        </div>
        {candidate && <CandidateCard candidate={candidate} busy={busy} onInstall={installCandidate} />}
        {error && <p role="alert" className="text-xs text-[var(--color-error-text)]">{error}</p>}
      </section>

      <section className="space-y-3" aria-labelledby="writing-skill-bindings-title">
        <div>
          <h3 id="writing-skill-bindings-title" className="text-sm font-semibold text-[var(--color-text)]">
            {text('写作注入点绑定', 'Writing injection point bindings')}
          </h3>
          <p className="mt-1 text-xs leading-5 text-[var(--color-text-muted)]">
            {projectSession
              ? text(
                '流程里的每一步（注入点）各有一格方法档（怎么组织、守住哪些事实）和一个风格档（只改语体）。工作流启动时会冻结当次内容。下拉默认只列声明了适用这一步的 Skill；其余收在「其他（不会在这一步生效）」里，绑了也不会被这一步使用。',
                'Each step (injection point) in the workflow has one method slot (how to organise, which facts to keep) and one style slot (prose only). Content is frozen when the workflow starts. The selects list only skills that declare this step; the rest sit under “Others (inactive at this step)” and are skipped even if bound.',
              )
              : text('请先打开项目再绑定 Skill。', 'Open a project to bind skills.')}
          </p>
        </div>
        {projectSession && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 basis-56">
              <Input
                value={skillQuery}
                onChange={event => setSkillQuery(event.target.value)}
                placeholder={text('按名字或标签筛选（题材、长篇/短篇、语体）', 'Filter by name or tag (genre, length, voice)')}
                aria-label={text('筛选 Skill', 'Filter skills')}
                className="w-full"
              />
            </div>
            {skillQuery.trim() && (
              <span className="text-xs text-[var(--color-text-muted)]">
                {text(`${matchedCount} 份匹配`, `${matchedCount} matching`)}
              </span>
            )}
            {skillQuery && (
              <Button variant="ghost" size="sm" onClick={() => setSkillQuery('')}>
                {text('清除', 'Clear')}
              </Button>
            )}
          </div>
        )}
        {/*
          * 结构化筛选：篇幅 + 产品线。
          *
          * 文本框解决「我记得名字」；这两个解决「我不知道叫什么」——
          * 后者才是 28 份正文 Skill 的真实困境。按「我写多长 → 我用哪条线」
          * 两步点下来，通常只剩 2–3 份。
          *
          * 用项目自带的 SegmentedControl：它已经处理好键盘导航与 aria-pressed，
          * 自己写一排 button 等于重造一遍还不带无障碍。
          */}
        {projectSession && (
          <div className="space-y-2 rounded-lg bg-[var(--color-hover)] px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[0.7rem] text-[var(--color-text-muted)]">{text('篇幅', 'Length')}</span>
              <SegmentedControl
                label={text('按篇幅筛选', 'Filter by length')}
                value={lengthFilter}
                onChange={setLengthFilter}
                options={LENGTH_OPTIONS.map(([value, zh, en]) => ({ value, label: text(zh, en) }))}
              />
            </div>
            {lineChoices.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[0.7rem] text-[var(--color-text-muted)]">{text('产品线', 'Line')}</span>
                <SegmentedControl
                  label={text('按产品线筛选', 'Filter by product line')}
                  value={lineFilter}
                  onChange={setLineFilter}
                  options={[
                    { value: 'all', label: text('全部', 'All') },
                    ...lineChoices.map(choice => ({ value: choice.label, label: `${choice.label} ${choice.count}` })),
                  ]}
                />
              </div>
            )}
            {facetsActive && (
              <div className="flex flex-wrap items-center gap-2 text-[0.7rem] text-[var(--color-text-muted)]">
                <span>
                  {hiddenByFacets > 0
                    ? text(`筛掉了 ${hiddenByFacets} 份方法档`, `${hiddenByFacets} method skills filtered out`)
                    : text('没有筛掉任何方法档', 'Nothing filtered out')}
                </span>
                <Button variant="ghost" size="sm" onClick={() => { setLengthFilter('all'); setLineFilter('all') }}>
                  {text('重置筛选', 'Reset filters')}
                </Button>
              </div>
            )}
          </div>
        )}
        {projectSession && boundCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--color-hover)] px-3 py-2">
            <span className="text-xs text-[var(--color-text-secondary)]">
              {text(`当前绑了 ${boundCount} 格（共 ${slotTotal} 格）`, `${boundCount} of ${slotTotal} slots bound`)}
            </span>
            <span className="flex-1" />
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={async () => {
                if (!projectSession) return
                if (!await confirmAction(text(
                  `解除当前项目全部 ${boundCount} 格 Skill 绑定？已装进应用的 Skill 不会被删除。`,
                  `Unbind all ${boundCount} slots in this project? Installed skills are not deleted.`,
                ), { title: text('解除全部绑定', 'Unbind all') })) return
                setBusy(true)
                setError(null)
                try {
                  for (const purpose of WRITING_SKILL_PURPOSES) {
                    for (const kind of ['guidance', 'style'] as const) {
                      if (bindings[purpose]?.[kind]) await saveWritingSkillBinding(projectSession, purpose, kind, null)
                    }
                  }
                  setBindings({})
                } catch (cause) {
                  setError(displayedErrorMessage(currentInterfaceLocale(), cause))
                } finally {
                  setBusy(false)
                }
              }}
            >
              {text('全部解除', 'Unbind all')}
            </Button>
          </div>
        )}
        <div className="space-y-3">
          {WRITING_SKILL_STAGES.map(stage => (
            <div key={stage} className="space-y-2">
              <div className="text-xs font-semibold text-[var(--color-text)]">{stageCopy(text, stage)}</div>
              {writingSkillPurposesOfStage(stage)
                .filter(purpose => !BINDING_UI_LIVES_ELSEWHERE.has(purpose))
                .map(purpose => {
                const guidance = groupsForSlot(purpose, 'guidance')
                const style = groupsForSlot(purpose, 'style')
                // 方法档和风格档都没有适用候选：两个空下拉只会让人以为「还没装够 Skill」。
                // 直接说清楚这一步不会被任何 Skill 影响，比摆两个 disabled 的框诚实。
                // 筛选词生效时不走这条：那时是「筛没了」，不是「这一步没有可用的」，
                // 文案会指错方向（顶部已经报了「0 份匹配」）。
                //
                // 例外：有些步骤**本来就能绑、只是库里的 Skill 没声明适用**（单字段重算、
                // 导入反推）。这些要给可用的下拉——否则用户看到「没有适用的」就再也绑不上，
                // 而绑上其实会生效。
                const bindableAnyway = EMPTY_SLOT_BINDABLE.has(purpose)
                const empty = !skillQuery.trim()
                  && !bindableAnyway
                  && guidance.visible.length === 0
                  && style.visible.length === 0
                return (
                  <div
                    key={purpose}
                    data-purpose={purpose}
                    className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,1fr)] items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-[var(--color-hover)]"
                  >
                    <div className="min-w-0 text-xs leading-5 text-[var(--color-text-secondary)]">
                      <div className="truncate" title={purposeCopy(text, purpose)}>{purposeCopy(text, purpose)}</div>
                      {/* 中文名相近的步骤（全局设定推断 / 全局设定重写）靠内部 id 才能分清；
                          排查日志时也是按这个 id 找。 */}
                      <div className="truncate font-mono text-[0.62rem] text-[var(--color-text-muted)]">{purpose}</div>
                    </div>
                    {empty ? (
                      <>
                        <div className="col-span-2">
                          <NativeSelect
                            value=""
                            disabled
                            aria-label={bindingSelectAriaLabel(purpose, 'guidance')}
                          >
                            <option value="">{text('没有适用的 Skill', 'No applicable skill')}</option>
                          </NativeSelect>
                        </div>
                        <p className="col-span-3 text-[0.68rem] leading-4 text-[var(--color-text-muted)]">
                          {emptySlotReason(text, purpose)}
                        </p>
                      </>
                    ) : (['guidance', 'style'] as const).map(kind => (
                      <div key={kind} className="space-y-1">
                        {renderBindingSelect(purpose, kind, kind === 'guidance' ? guidance : style)}
                        {/*
                          * 「情节大纲」这一格在生产里不可达——新书的生成走
                          * plot-outline:chapter。不说清的话，作者绑完发现
                          * 「大纲风格没变」，找不到原因。
                          *
                          * 只用 kind === 'guidance' 时显示一次，避免两行重复。
                          */}
                        {kind === 'guidance' && purpose === 'generate-plot-architecture' && (
                          <p className="text-[0.68rem] leading-4 text-[var(--color-warn-text,#a5641a)]" data-legacy-purpose>
                            {text(
                              '新书的情节大纲走下面那一格「情节大纲续写」。这一格只对旧版整批生成生效，绑在这里可能看不到变化。',
                              'New books generate the plot outline through “Plot outline continuation” below. This slot only applies to the legacy batch path, so binding here may appear to do nothing.',
                            )}
                          </p>
                        )}
                      </div>
                    ))}
                    {/* 明明能绑、只是库里没声明适用的：给下拉，另配一句说明。 */}
                    {!empty && bindableAnyway && (
                      <p className="col-span-3 text-[0.68rem] leading-4 text-[var(--color-text-muted)]">
                        {emptySlotReason(text, purpose)}
                      </p>
                    )}
                    {!empty && (guidance.inactiveCount + style.inactiveCount) > 0 && (
                      <div className="col-span-3 -mt-0.5">
                        <button
                          type="button"
                          className="text-[0.68rem] text-[var(--color-text-muted)] underline-offset-2 hover:underline"
                          onClick={() => setExpandedInactive(previous => previous.includes(purpose)
                            ? previous.filter(entry => entry !== purpose)
                            : [...previous, purpose])}
                        >
                          {expandedInactive.includes(purpose)
                            ? text('收起不适用的 Skill', 'Hide inactive skills')
                            : text(
                              `显示 ${guidance.inactiveCount + style.inactiveCount} 份不适用的`,
                              `Show ${guidance.inactiveCount + style.inactiveCount} inactive`,
                            )}
                        </button>
                      </div>
                    )}
                    {(() => {
                      // 已绑的正好是「别用这份」的（拆分父本 / 旧版）：不能静默藏掉
                      // （那会让工作流起不来），但要明确告诉作者该改绑哪份。
                      const bound = bindings[purpose]?.guidance ?? bindings[purpose]?.style
                      if (!bound) return null
                      const skill = skills.find(entry => entry.skillId === bound)
                      const supersededBy = skill?.writingSkill.metadata.supersededBy
                      if (!supersededBy?.length) return null
                      const label = (id: string) =>
                        skills.find(entry => entry.skillId === id)?.metadata.displayName ?? id
                      return (
                        <p className="col-span-3 break-words text-xs leading-5 text-[var(--color-warning-text)]">
                          {skill?.writingSkill.metadata.supersededKind === 'newer-version'
                            ? text(
                              `当前绑的是旧版，已有更新版本：${supersededBy.map(label).join('、')}`,
                              `The bound skill is an older version; a newer one exists: ${supersededBy.map(label).join(', ')}`,
                            )
                            : text(
                              `当前绑的是拆分前版本，内容含两条分支。建议改绑其中一份：${supersededBy.join('、')}`,
                              `The bound skill is the pre-split version and contains both branches. Rebind one of: ${supersededBy.join(', ')}`,
                            )}
                        </p>
                      )
                    })()}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2" aria-labelledby="writing-skill-library-title">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 id="writing-skill-library-title" className="text-sm font-semibold text-[var(--color-text)]">
            {text('Skill 库', 'Skill library')}
          </h3>
          <span className="text-xs text-[var(--color-text-muted)]">
            {skillQuery.trim()
              ? text(`${matchedCount} 份匹配`, `${matchedCount} matching`)
              : text(`${skills.length} 份，按产品线分组`, `${skills.length} skills, grouped by product line`)}
          </span>
          <span className="flex-1" />
          {skills.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCollapsedGroups(allExpanded
                ? libraryGroups.map(group => group.label)
                : [])}
            >
              {allExpanded ? text('全部收起', 'Collapse all') : text('全部展开', 'Expand all')}
            </Button>
          )}
        </div>
        {skills.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--color-border)] py-8 text-center text-xs text-[var(--color-text-muted)]">
            {text('暂无可用 Skill', 'No skills available')}
          </div>
        ) : libraryGroups.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--color-border)] py-8 text-center text-xs text-[var(--color-text-muted)]">
            {text('没有符合筛选条件的 Skill。', 'No skills match the filter.')}
          </div>
        ) : libraryGroups.map(group => {
          const collapsed = !skillQuery.trim() && collapsedGroups.includes(group.label)
          const activeInGroup = group.skills.some(skill =>
            WRITING_SKILL_PURPOSES.some(purpose =>
              bindings[purpose]?.guidance === skill.skillId || bindings[purpose]?.style === skill.skillId))
          return (
            <div key={group.label} className="space-y-2">
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--color-hover)]"
                aria-expanded={!collapsed}
                onClick={() => setCollapsedGroups(previous => previous.includes(group.label)
                  ? previous.filter(label => label !== group.label)
                  : [...previous, group.label])}
              >
                <ChevronDown
                  size={13}
                  aria-hidden
                  className={collapsed ? '-rotate-90 text-[var(--color-text-muted)]' : ''}
                />
                <span className="text-xs font-semibold text-[var(--color-text)]">{group.label}</span>
                <span className="text-[0.7rem] text-[var(--color-text-muted)]">{group.skills.length}</span>
                {activeInGroup && (
                  <span className="rounded-full bg-[var(--color-hover)] px-1.5 py-0.5 text-[0.62rem] text-[var(--color-success-text)]">
                    {text('已启用', 'In use')}
                  </span>
                )}
              </button>
              {!collapsed && <div className="space-y-2">{group.skills.map(renderSkillCard)}</div>}
            </div>
          )
        })}
      </section>
    </div>
  )
}
