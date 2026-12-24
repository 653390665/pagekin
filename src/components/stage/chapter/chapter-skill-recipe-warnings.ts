import type { LoadedSkill } from '../../../services/agent/skill-registry'
import type { WritingSkillBindingFileV3 } from '../../../services/agent/writing-skill-bindings'
import type { WritingLanguage } from '../../../shared/writing-language'
import {
  isAgentOnlyWritingSkill,
  purposeAcceptsSkillAppliesTo,
  writingSkillStageOfPurpose,
  type WritingSkillPurpose,
} from '../../../shared/writing-skills'

export const RECIPE_COMBINED_WARN_BYTES = 12 * 1024
export const HEAVY_GUIDANCE_STYLE_OVERLAP_BYTES = 8 * 1024

export interface ChapterRecipeWarning {
  id: string
  kind: 'budget' | 'style-overlap' | 'step-incompatible'
  purpose: WritingSkillPurpose
  zh: string
  en: string
}

const STYLE_DIRECTIVE_PATTERNS = [
  /短句成段|每段.{0,4}[1-5]句|句长|段落节奏|段落重构|一句话一段|sentence length|paragraph rhythm/u,
  /口语化|大白话|语体|文风|叙事距离|对话生活化|prose style|colloquial|narrative voice/u,
  /去\s*AI|AI\s*(?:腔|高频)|陈词滥调|严禁使用.{0,8}标点|禁用.{0,8}(?:省略号|破折号)|clich[eé]|word choice/u,
]

function skillBytesForLanguage(skill: LoadedSkill, writingLanguage: WritingLanguage): number {
  const localized = skill.localizedContent?.[writingLanguage]
  if (typeof localized === 'string' && localized.length > 0) {
    return new TextEncoder().encode(localized).byteLength
  }
  return skill.writingSkill.utf8Bytes
}

function skillContentForLanguage(skill: LoadedSkill, writingLanguage: WritingLanguage): string {
  return skill.localizedContent?.[writingLanguage] ?? skill.content ?? ''
}

function guidanceDictatesProseStyle(skill: LoadedSkill, writingLanguage: WritingLanguage): boolean {
  const bytes = skillBytesForLanguage(skill, writingLanguage)
  if (skill.source !== 'builtin' && bytes > HEAVY_GUIDANCE_STYLE_OVERLAP_BYTES) return true
  const content = skillContentForLanguage(skill, writingLanguage)
  let matchedCategories = 0
  for (const pattern of STYLE_DIRECTIVE_PATTERNS) {
    if (pattern.test(content)) matchedCategories += 1
  }
  return matchedCategories >= 2
}

function stepName(purpose: WritingSkillPurpose): { zh: string; en: string } {
  switch (purpose) {
    case 'chapter-draft':
      return { zh: '起草正文', en: 'Draft chapter' }
    case 'review-chapter':
      return { zh: 'AI 审稿', en: 'Review chapter' }
    case 'refine-from-review':
      return { zh: '按审稿意见修稿', en: 'Revise from review' }
    case 'refine-draft':
      return { zh: '直接修稿', en: 'Direct revision' }
    default:
      return { zh: purpose, en: purpose }
  }
}

function isSkillIncompatibleForPurpose(
  skill: LoadedSkill,
  purpose: WritingSkillPurpose,
  writingLanguage: WritingLanguage,
): boolean {
  const { metadata, compatible } = skill.writingSkill
  if (!compatible || metadata.retired || isAgentOnlyWritingSkill(skill.writingSkill)) return true
  if (metadata.bindRecommendation === 'advisory') return true
  if (metadata.language && metadata.language !== 'bilingual' && metadata.language !== writingLanguage) return true
  if (metadata.appliesTo?.length) {
    return !purposeAcceptsSkillAppliesTo(metadata.appliesTo, purpose)
  }
  const targetStage = writingSkillStageOfPurpose(purpose)
  return Boolean(metadata.stage && targetStage && metadata.stage !== targetStage)
}

/**
 * 检查当前章节写作配方中的高风险叠加项（不阻塞操作，只给简洁护栏提示）：
 * 1) 起草/直接修稿的 guidance + style 合计超过 12 KiB，可能挤占前文与知识库上下文；
 * 2) 方法档已内置大量语体/节奏规则时再叠加语体档，容易互相拉扯；
 * 3) 审稿 / 按审稿修稿绑了不兼容、退役或格式冲突的 Skill。
 */
export function evaluateChapterRecipeWarnings(params: {
  variant: 'draft' | 'written'
  bindings: WritingSkillBindingFileV3['bindings']
  skills: LoadedSkill[]
  writingLanguage: WritingLanguage
}): ChapterRecipeWarning[] {
  const { variant, bindings, skills, writingLanguage } = params
  if (skills.length === 0) return []
  const byId = new Map(skills.map(skill => [skill.skillId, skill]))
  const warnings: ChapterRecipeWarning[] = []

  const pairedPurposes: WritingSkillPurpose[] = variant === 'written'
    ? ['chapter-draft', 'refine-draft']
    : ['chapter-draft']

  for (const purpose of pairedPurposes) {
    const slot = bindings[purpose]
    if (!slot) continue
    const guidance = slot.guidance ? byId.get(slot.guidance) : undefined
    const style = slot.style ? byId.get(slot.style) : undefined
    const activeGuidance = guidance && !guidance.writingSkill.metadata.retired ? guidance : undefined
    const activeStyle = style && !style.writingSkill.metadata.retired ? style : undefined
    const label = stepName(purpose)

    const totalBytes = (activeGuidance ? skillBytesForLanguage(activeGuidance, writingLanguage) : 0)
      + (activeStyle ? skillBytesForLanguage(activeStyle, writingLanguage) : 0)

    if (totalBytes > RECIPE_COMBINED_WARN_BYTES) {
      const kb = (totalBytes / 1024).toFixed(1)
      warnings.push({
        id: `budget:${purpose}`,
        kind: 'budget',
        purpose,
        zh: `${label.zh}配方合计约 ${kb} KiB（超 12 KiB），可能挤占前文记忆与知识库召回空间。`,
        en: `${label.en} skills total ~${kb} KiB (over 12 KiB), which may squeeze continuity and KB context.`,
      })
    }

    if (activeGuidance && activeStyle && guidanceDictatesProseStyle(activeGuidance, writingLanguage)) {
      warnings.push({
        id: `overlap:${purpose}`,
        kind: 'style-overlap',
        purpose,
        zh: `${label.zh}的方法档已内置文风/节奏规则，再叠加语体档容易互相拉扯；建议换纯结构方法档或只留其一。`,
        en: `${label.en} pairs a style-heavy guidance skill with a prose style; consider using a pure structure guide or keeping just one.`,
      })
    }
  }

  if (variant === 'written') {
    const strictPurposes: WritingSkillPurpose[] = ['review-chapter', 'refine-from-review']
    for (const purpose of strictPurposes) {
      const slot = bindings[purpose]
      if (!slot) continue
      const label = stepName(purpose)
      for (const kind of ['guidance', 'style'] as const) {
        const skillId = slot[kind]
        if (!skillId) continue
        const skill = byId.get(skillId)
        if (!skill) continue
        if (isSkillIncompatibleForPurpose(skill, purpose, writingLanguage)) {
          const name = skill.writingSkill.metadata.displayName || skill.metadata.name || skill.skillId
          warnings.push({
            id: `incompatible:${purpose}:${kind}`,
            kind: 'step-incompatible',
            purpose,
            zh: `${label.zh}当前绑定的「${name}」与该步合同不兼容或存在格式冲突，建议更换或取消绑定。`,
            en: `“${name}” bound on ${label.en} conflicts with this step’s contract; consider switching or unbinding.`,
          })
        }
      }
    }
  }

  return warnings
}
