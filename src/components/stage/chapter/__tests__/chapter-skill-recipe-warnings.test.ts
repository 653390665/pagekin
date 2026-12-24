import { describe, expect, it } from 'vitest'
import type { LoadedSkill } from '../../../../services/agent/skill-registry'
import { evaluateChapterRecipeWarnings } from '../chapter-skill-recipe-warnings'

function makeSkill(overrides: Partial<LoadedSkill> & {
  skillId: string
  name: string
  content: string
  kind?: 'guidance' | 'style'
  stage?: 'planning' | 'drafting' | 'review' | 'refinement'
  appliesTo?: string[]
  bindRecommendation?: 'advisory'
  advisoryReason?: 'shape-conflict' | 'report'
  retired?: boolean
  utf8Bytes?: number
}): LoadedSkill {
  const bytes = overrides.utf8Bytes ?? new TextEncoder().encode(overrides.content).byteLength
  return {
    skillId: overrides.skillId,
    baseDir: '/tmp/skills',
    filePath: '/tmp/skills/SKILL.md',
    metadata: {
      name: overrides.name,
      displayName: overrides.name,
      description: overrides.name,
    },
    content: overrides.content,
    source: overrides.source ?? 'user',
    writingSkill: {
      content: overrides.content,
      compatible: true,
      reasons: [],
      suggestedStage: overrides.stage ?? 'drafting',
      utf8Bytes: bytes,
      metadata: {
        name: overrides.name,
        displayName: overrides.name,
        description: overrides.name,
        language: 'zh-CN',
        kind: overrides.kind ?? 'guidance',
        stage: overrides.stage ?? 'drafting',
        appliesTo: overrides.appliesTo,
        bindRecommendation: overrides.bindRecommendation,
        advisoryReason: overrides.advisoryReason,
        retired: overrides.retired,
      },
    },
  }
}

describe('evaluateChapterRecipeWarnings', () => {
  it('returns zero warnings for a lean, well-separated Tomato-Cthulhu recipe', () => {
    const draftGuide = makeSkill({
      skillId: 'user:draft-guide',
      name: '番茄克苏鲁起草法',
      content: '单章两到三场核心戏，注重选择、代价与状态变更，章末留悬念。',
      kind: 'guidance',
      stage: 'drafting',
      appliesTo: ['chapter-draft'],
    })
    const styleSkill = makeSkill({
      skillId: 'user:style-crisp',
      name: '番茄极简白描语体',
      content: '短段推进，省主语，硬动词白描。',
      kind: 'style',
      stage: 'drafting',
      appliesTo: ['chapter-draft', 'refine-draft'],
    })
    const reviewGuide = makeSkill({
      skillId: 'user:review-guide',
      name: '主编硬逻辑审稿法',
      content: '检查章内道具状态机、时间线与规则逻辑。',
      kind: 'guidance',
      stage: 'review',
      appliesTo: ['review-chapter'],
    })
    const patchGuide = makeSkill({
      skillId: 'user:patch-guide',
      name: '外科最小补丁法',
      content: '仅修审稿意见涉及段落，未波及段零改动。',
      kind: 'guidance',
      stage: 'refinement',
      appliesTo: ['refine-from-review'],
    })

    const warnings = evaluateChapterRecipeWarnings({
      variant: 'written',
      writingLanguage: 'zh-CN',
      skills: [draftGuide, styleSkill, reviewGuide, patchGuide],
      bindings: {
        'chapter-draft': { guidance: draftGuide.skillId, style: styleSkill.skillId },
        'review-chapter': { guidance: reviewGuide.skillId },
        'refine-from-review': { guidance: patchGuide.skillId },
        'refine-draft': { style: styleSkill.skillId },
      },
    })

    expect(warnings).toEqual([])
  })

  it('flags combined budget > 12 KiB, style-heavy guidance overlap, and advisory review skills', () => {
    const heavyGuide = makeSkill({
      skillId: 'user:heavy-guide',
      name: '超重口语化正文',
      content: '短句成段，口语化推进，去AI腔。',
      kind: 'guidance',
      stage: 'drafting',
      appliesTo: ['chapter-draft'],
      utf8Bytes: 10 * 1024,
    })
    const styleSkill = makeSkill({
      skillId: 'user:style-x',
      name: '语体档',
      content: '语体约束。',
      kind: 'style',
      stage: 'drafting',
      utf8Bytes: 4 * 1024,
    })
    const badReview = makeSkill({
      skillId: 'user:bad-review',
      name: '短篇买断审稿',
      content: '给十分制打分。',
      kind: 'guidance',
      stage: 'review',
      appliesTo: ['review-chapter'],
      bindRecommendation: 'advisory',
      advisoryReason: 'shape-conflict',
    })

    const warnings = evaluateChapterRecipeWarnings({
      variant: 'written',
      writingLanguage: 'zh-CN',
      skills: [heavyGuide, styleSkill, badReview],
      bindings: {
        'chapter-draft': { guidance: heavyGuide.skillId, style: styleSkill.skillId },
        'review-chapter': { guidance: badReview.skillId },
      },
    })

    expect(warnings.map(item => item.kind)).toEqual(['budget', 'style-overlap', 'step-incompatible'])
  })
})
