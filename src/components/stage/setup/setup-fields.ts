import type { NovelConfig } from '../../../shared/ipc-channels'
import type { SetupField } from '../../../stores/navigation/stage-progress'
import type { GeneratableField } from '../../../services/workflows/commands/generate-field.command'
import { AI_SOURCE_FIELDS, type AiSourceField } from '../../../shared/novel-config-ai-sources'

type Pair = readonly [string, string]

export const POV_OPTIONS: readonly (readonly [NovelConfig['narrativePOV'], Pair])[] = [
  ['third_limited', ['第三人称有限', 'Third-person limited']],
  ['first_person', ['第一人称', 'First person']],
  ['third_omniscient', ['第三人称全知', 'Third-person omniscient']],
  ['multi_pov', ['多视角轮换', 'Multiple POV']],
]

export const STRUCTURE_OPTIONS: readonly (readonly [NovelConfig['plotStructure'], Pair])[] = [
  ['three_act', ['三幕结构', 'Three-act']],
  ['heros_journey', ['英雄之旅', 'Hero’s journey']],
  ['save_the_cat', ['节拍表', 'Beat sheet']],
  ['kishotenketsu', ['起承转合', 'Kishōtenketsu']],
  ['multi_thread', ['多线叙事', 'Multi-thread']],
  ['freeform', ['自由结构', 'Freeform']],
]

/** 必填项的名字，与流程脊「还差 N 项」同一组。 */
export const REQUIRED_NAMES: Record<SetupField, Pair> = {
  genre: ['类型', 'genre'],
  length: ['篇幅', 'length'],
  targetAudience: ['目标读者', 'target readers'],
}

/** 只缺一项时，提示直接说怎么补齐。 */
export const ONE_MISSING_HINT: Record<SetupField, Pair> = {
  genre: ['选好类型就能继续', 'Choose a genre to continue'],
  length: ['填好篇幅就能继续', 'Set the length to continue'],
  targetAudience: ['选好目标读者就能继续', 'Choose target readers to continue'],
}

/** aiField：可单独让 AI 生成的字段。 */
export type SheetField = { id: AiSourceField; name: Pair; desc: Pair; placeholder: Pair; aiField?: GeneratableField }

const SHEET_COPY: Record<AiSourceField, Omit<SheetField, 'id'>> = {
  protagonistProfile: { name: ['主角人设', 'Protagonist'], aiField: 'protagonistProfile',
    desc: ['性格、来历与核心目标。生成架构时 AI 会补全关系与成长弧线。', 'Personality, backstory and goal. AI fills in relationships and arc later.'],
    placeholder: ['主角的性格特征、背景故事、核心目标……', 'Personality traits, backstory, central goal…'] },
  // 配角卡无 aiField：角色记录只有 7 个短字段装不下 11 栏档案，这里由作者手填，
  // 十几栏的角色档案塞不进 7 个短字段，所以单设这一个自由文本字段。
  // 和「主角人设」性质相同：都是作者事实，都允许 AI 补全（AI 写的会打标记，
  // 作者一改标记就消失，不会悄悄覆盖）。
  supportingCharacters: { name: ['配角与人设补充', 'Supporting cast'], aiField: 'supportingCharacters',
    desc: ['配角、反派、系统等角色的完整档案。写稿时作为作者事实注入。', 'Full dossiers for supporting characters, antagonists, systems, etc. Injected as author facts when drafting.'],
    placeholder: ['配角的完整设定、反派动机、系统规则……', 'Supporting cast dossiers, antagonist motives, system rules…'] },
  /*
   * 名字从「世界观 · 骨架」改成「世界观 · 底稿」。
   *
   * 原来那对名字（骨架 / 完整版）让人以为是同一件东西的两种写法，
   * 于是作者问「为什么要重复出现」。实际分工是：
   *
   *   底稿  = 作者拍板的前提，写它是为了两件事
   *           ① 给架构展开完整版当输入
   *           ② 这里的「【第N章必现】」在完整版生成之后仍然生效
   *              （写稿按 worldSetting 直接扫描，不受「架构赢」仲裁约束）
   *   完整版 = AI 展开的产物，正文主体读它
   *
   * 「底稿」比「骨架」少一层「这是最终版的简化版」的暗示——
   * 它不是简化版，是作者的原话。
   */
  worldSetting: { name: ['世界观 · 底稿', 'World · authored'], aiField: 'worldSetting',
    desc: [
      '写下时代、地点、规则与稀缺资源等核心铁律，供 AI 展开世界观时参考；'
        + '「【第N章必现】」写在这里、世界观正文、故事前提或角色卡里都生效。',
      'Write the core rules—era, setting, laws, and scarce resources—for AI to reference when expanding the world. '
        + 'A line like “【第N章必现】…” works here, in the world prose, in the premise, or on a character card.',
    ],
    placeholder: ['故事发生的背景、时代、社会结构……', 'Where and when the story happens, and how its world works…'] },
  goldenFinger: { name: ['金手指', 'Core hook'], aiField: 'goldenFinger',
    desc: ['主角与众不同的优势或故事的核心卖点。', 'The protagonist’s distinctive edge, or the story’s core hook.'],
    placeholder: ['获取方式、核心能力、成长路径……', 'How it is gained, what it does, how it grows…'] },
  writingStyle: { name: ['文风', 'Writing style'], aiField: 'writingStyle',
    desc: ['写稿、修稿时 AI 会严格遵循这里的风格要求。', 'AI follows this style when drafting and revising.'],
    placeholder: ['句子长短、用词、节奏、叙述距离……', 'Sentence length, diction, rhythm, narrative distance…'] },
  globalGuidance: { name: ['全局写作要求', 'Global guidance'], aiField: 'globalGuidance',
    desc: ['贯穿全书的规则：禁忌、节奏、必须遵守的写法。', 'Book-wide rules: what to avoid, pacing, house style.'],
    placeholder: ['全局的写作风格要求、禁忌事项、特殊规则……', 'Style requirements, restrictions, special rules…'] },
  /*
   * 参考作品只影响「怎么写」，不影响「写什么」。
   *
   * 它真正起作用的位置有两处：故事前提、角色图谱（架构第 1-2 步），
   * 以及正文的「文风」一节（只借调性与节奏）。
   *
   * 原来的占位符写「参考《证道》的修炼体系」——那是在承诺世界观会照搬，
   * 实际不会。模型即使认识这本书，也只是学一点行文感觉。
   */
  referenceWorks: { name: ['参考作品', 'References'],
    desc: ['只借调性与节奏，不影响世界观和情节。可留空。', 'Borrows tone and pacing only; does not change worldbuilding or plot. Optional.'],
    placeholder: ['如：《证道》的叙事节奏', 'e.g. the pacing of a favourite series'] },
}

/** 顺序与 AI 来源标记的字段表一致。 */
export const SHEET_FIELDS: readonly SheetField[] = AI_SOURCE_FIELDS.map(id => ({ id, ...SHEET_COPY[id] }))

/**
 * 设定页每个字段「AI 生成」时真实发出去的 purpose。
 *
 * 它同时是 Skill 的绑定键：作者在这一格绑了哪份 Skill，点这个字段的
 * 「AI 生成」时就用哪份。放在这里而不是各处硬拼字符串，是因为界面要显示
 * 「这一步用了哪份」，后端要按同一个键取绑定——两边必须一致。
 *
 * 例外：`referenceWorks` 没有 AI 生成（作者自己填参考作品），所以不在表里。
 */
export const SHEET_FIELD_PURPOSE: Readonly<Partial<Record<SheetField['id'], string>>> = {
  protagonistProfile: 'generate-field-protagonist-profile',
  supportingCharacters: 'generate-field-supporting-characters',
  worldSetting: 'generate-field-world-setting',
  goldenFinger: 'generate-field-golden-finger',
  writingStyle: 'generate-field-writing-style',
  globalGuidance: 'generate-field-global-guidance',
}

/**
 * 不在 `SHEET_FIELDS` 里、但同样可以绑 Skill 的字段。
 *
 * 「核心大纲」是必填项、单独占一个 section（`StageSetup.tsx` 的
 * `stage-setup-outline`），所以它不在 7 个细则字段里。但它有「AI 生成」按钮，
 * 也就该有「用哪份 Skill」——否则它是唯一一个无法配置方法档的字段。
 */
export const OUTLINE_FIELD_PURPOSE = 'generate-field-core-outline'

/** 设定页保留的全局写作规约字段（故事锚点已归位至「架构」页）。 */
export const SETUP_RULE_FIELD_IDS: ReadonlySet<SheetField['id']> = new Set([
  'writingStyle',
  'globalGuidance',
  'referenceWorks',
])

/** 归位至「架构」页卡片内作为作者锚点的配置字段。 */
export const ARCHITECTURE_ANCHOR_FIELD_IDS: ReadonlySet<SheetField['id'] | 'coreOutline'> = new Set([
  'coreOutline',
  'goldenFinger',
  'worldSetting',
])
