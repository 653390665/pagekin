import type { LoadedSkill } from '../../services/agent/skill-registry'
import {
  CREATOR_PRIMARY_PURPOSES,
  WRITING_SKILL_PURPOSES,
  writingSkillPurposeMatches,
  type LocalWritingSkillSourceKind,
  type WritingSkillKind,
  type WritingSkillMetadata,
  type WritingSkillPurpose,
  type WritingSkillStage,
} from '../../shared/writing-skills'

export type LengthFilter = 'all' | 'long' | 'short' | 'universal'
export type CopyText = (zhCN: string, enUS: string) => string

export const STAGE_COPY: Record<WritingSkillStage, readonly [string, string]> = {
  planning: ['设定与规划', 'Planning'],
  drafting: ['章节正文', 'Chapter drafting'],
  review: ['AI 审稿', 'AI review'],
  refinement: ['修稿与定稿前润色', 'Revision and pre-final polish'],
}

export const PURPOSE_COPY: Record<WritingSkillPurpose, readonly [string, string]> = {
  'generate-global-config': ['全局设定推断', 'Global setting inference'],
  'generate-global-config-replacement': ['全局设定重写', 'Global setting rewrite'],
  'generate-global-guidance-replacement': ['写作要求重写', 'Writing guidance rewrite'],
  'generate-core-seed': ['核心创意（脑洞）', 'Core premise'],
  'character-architecture-manifest': ['角色清单', 'Character roster'],
  'character-architecture-details': ['角色详情', 'Character details'],
  'generate-world-building': ['世界观', 'World building'],
  'generate-plot-architecture': ['情节大纲（旧版整批）', 'Plot outline (legacy batch)'],
  'plot-outline:chapter': ['情节大纲', 'Plot outline'],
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

export const WRITING_SKILL_SLOT_COUNT = WRITING_SKILL_PURPOSES.length * 2

/** 创作者主绑定格数（8 个核心步骤 × 方法/风格 2 槽 = 16 格）。 */
export const VISIBLE_WRITING_SKILL_SLOT_COUNT = CREATOR_PRIMARY_PURPOSES.length * 2

export const KIND_COPY: Record<WritingSkillKind, readonly [string, string]> = {
  guidance: ['方法', 'method'],
  style: ['风格', 'style'],
}

export const SOURCE_COPY = {
  builtin: ['内置', 'Built-in'],
  user: ['用户', 'User'],
  project: ['项目', 'Project'],
} as const

export const LOCAL_SOURCE_COPY: Record<LocalWritingSkillSourceKind, readonly [string, string]> = {
  folder: ['文件夹', 'Folder'],
  file: ['文件', 'File'],
}

export const LENGTH_OPTIONS: ReadonlyArray<readonly [LengthFilter, string, string]> = [
  ['all', '全部篇幅', 'Any length'],
  ['long', '长篇', 'Long'],
  ['short', '短篇', 'Short'],
  ['universal', '长短篇均可', 'Any'],
]

export const FORMAT_COPY: Record<string, readonly [string, string]> = {
  long: ['长篇', 'Long-form'],
  short: ['短篇', 'Short-form'],
  universal: ['长短篇均可', 'Any length'],
}

export const REASON_COPY: Record<string, readonly [string, string]> = {
  'relative-reference': ['引用了未随 Skill 提供的文件', 'References files that are not included with the skill'],
  'script-dependency': ['依赖脚本', 'Requires scripts'],
  'hook-dependency': ['依赖 hook', 'Requires hooks'],
  'subagent-dependency': ['依赖子代理', 'Requires subagents'],
  'tool-dependency': ['依赖工具调用', 'Requires tool calls'],
  'content-too-large': ['内容超过 64 KiB', 'Content exceeds 64 KiB'],
  'concealed-instruction': ['含「不得把指令外传」一类防转载语句，装上会让模型拒绝回答', 'Contains an "do not share these instructions" notice; binding it makes the model refuse to answer'],
  'bundle-damaged': ['安装的附带文件缺失或已被改动，请卸载后重新导入', 'Installed reference files are missing or changed; uninstall and import the skill again'],
}

export const BUILTIN_SKILL_COPY_EN: Record<string, readonly [string, string]> = {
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

export function appliesToPurpose(metadata: WritingSkillMetadata, purpose: WritingSkillPurpose): boolean {
  if (!metadata.appliesTo?.length) return true
  if (metadata.appliesTo.some(entry => writingSkillPurposeMatches(entry, purpose))) return true
  if (purpose === 'plot-outline:chapter') {
    return metadata.appliesTo.some(entry => writingSkillPurposeMatches(entry, 'generate-plot-architecture'))
  }
  return false
}

export function purposeCopy(text: CopyText, purpose: WritingSkillPurpose): string {
  const copy = PURPOSE_COPY[purpose]
  return text(copy[0], copy[1])
}

export function stageCopy(text: CopyText, stage: WritingSkillStage): string {
  const copy = STAGE_COPY[stage]
  return text(copy[0], copy[1])
}

export function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`
}

export function skillLabel(skill: LoadedSkill): string {
  return skill.metadata.displayName ?? skill.metadata.name
}

export function localizedSkillLabel(skill: LoadedSkill, text: CopyText): string {
  const copy = BUILTIN_SKILL_COPY_EN[skill.skillId]
  return copy ? text(skillLabel(skill), copy[0]) : skillLabel(skill)
}

export function localizedSkillDescription(skill: LoadedSkill, text: CopyText): string {
  const copy = BUILTIN_SKILL_COPY_EN[skill.skillId]
  return copy ? text(skill.metadata.description, copy[1]) : skill.metadata.description
}

export function emptySlotReason(text: CopyText, purpose: WritingSkillPurpose): string {
  switch (purpose) {
    case 'generate-global-config':
    case 'generate-global-config-replacement':
    case 'generate-global-guidance-replacement':
      return text(
        '这一步按固定字段整理你已填的内容，不产出创作文本；装任何 Skill 都会和字段合同抢话，所以这里刻意留空。',
        'This step structures what you already entered into fixed fields rather than writing prose. Any skill here would compete with the field contract, so this slot is deliberately empty.',
      )
    case 'character-architecture-manifest':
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

export function skillFacetKey(skill: LoadedSkill, text: CopyText, forLibrary = false): string {
  const meta = skill.writingSkill.metadata
  if (skill.source === 'builtin') return forLibrary ? text('内置 Skill', 'Built-in') : text('内置', 'Built-in')
  if (meta.line && meta.line !== '(散件)' && meta.lineLabel) return meta.lineLabel
  return text(`散件 · ${meta.author || '未知作者'}`, `Loose · ${meta.author || 'unknown'}`)
}

export function matchesSkillQuery(skill: LoadedSkill, skillQuery: string, bound?: string): boolean {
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
  const chinese = [
    meta.format ? FORMAT_COPY[meta.format]?.[0] : null,
  ].filter(Boolean).join(' ')
  return direct.includes(query) || chinese.includes(skillQuery.trim())
}

export function matchesSkillFacets(
  skill: LoadedSkill,
  lengthFilter: LengthFilter,
  lineFilter: string,
  text: CopyText,
  bound?: string,
): boolean {
  if (bound === skill.skillId) return true
  const meta = skill.writingSkill.metadata
  if (skill.source === 'builtin') return true
  if (lengthFilter !== 'all' && meta.format !== lengthFilter) return false
  if (lineFilter !== 'all' && skillFacetKey(skill, text, true) !== lineFilter) return false
  return true
}

export function groupSkillsByLine(skills: LoadedSkill[], text: CopyText) {
  const groups = new Map<string, LoadedSkill[]>()
  for (const skill of skills) {
    const key = skillFacetKey(skill, text, false)
    const bucket = groups.get(key) ?? []
    bucket.push(skill)
    groups.set(key, bucket)
  }
  const rank = (label: string) => label === text('内置', 'Built-in') ? 0
    : label.startsWith(text('散件', 'Loose')) ? 2 : 1
  return [...groups.entries()]
    .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right, 'zh'))
    .map(([label, entries]) => ({
      label,
      skills: entries.sort((left, right) => skillLabel(left).localeCompare(skillLabel(right), 'zh')),
    }))
}
