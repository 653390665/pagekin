import { extractSingleCompleteJsonObject } from './character-proposal-parser'
import type { WritingLanguage } from './writing-language'

export const SETTING_PROMOTION_FIELD_KEYS = [
  'genre',
  'subGenre',
  'targetAudience',
  'plotStructure',
  'narrativePov',
  'coreOutline',
  'goldenFinger',
  'worldSetting',
  'worldbuilding',
  'premise',
  'synopsis',
  'writingStyle',
  'globalGuidance',
] as const

export type SettingPromotionFieldKey = typeof SETTING_PROMOTION_FIELD_KEYS[number]

export type ExtractedSettingFields = Partial<Record<SettingPromotionFieldKey, string>>

export const PLOT_STRUCTURE_VALUES = [
  'three_act',
  'heros_journey',
  'save_the_cat',
  'kishotenketsu',
  'multi_thread',
  'freeform',
] as const

export const NARRATIVE_POV_VALUES = [
  'third_limited',
  'first_person',
  'third_omniscient',
  'multi_pov',
] as const

export const SETTING_PROMOTION_FIELD_LABELS: Readonly<Record<SettingPromotionFieldKey, readonly [string, string]>> = {
  genre: ['类型', 'Genre'],
  subGenre: ['细分类型', 'Subgenre'],
  targetAudience: ['目标读者', 'Target readers'],
  plotStructure: ['故事结构', 'Story structure'],
  narrativePov: ['叙事视角', 'Narrative POV'],
  coreOutline: ['核心大纲', 'Core outline'],
  goldenFinger: ['金手指 / 核心卖点', 'Core hook / special advantage'],
  worldSetting: ['世界观 · 底稿', 'Worldbuilding · Draft'],
  worldbuilding: ['世界观 · 完整版', 'Worldbuilding · Full'],
  premise: ['故事前提', 'Premise'],
  synopsis: ['情节大纲', 'Plot outline'],
  writingStyle: ['文风', 'Writing style'],
  globalGuidance: ['全局写作要求', 'Global guidance'],
}

export interface SettingMaterialSource {
  readonly fileName: string
  readonly text: string
}

function sliceCodePoints(text: string, maxUnits: number): string {
  const codePoints = Array.from(text)
  if (codePoints.length <= maxUnits) return text
  return `${codePoints.slice(0, maxUnits).join('').trimEnd()}\n…[已截断]`
}

export const DEFAULT_SETTING_EXTRACTION_MAX_CHARS = 36_000
export const MIN_SETTING_EXTRACTION_MAX_CHARS = 24_000
export const MAX_SETTING_EXTRACTION_MAX_CHARS = 180_000

export interface SettingMaterialBudgetFile {
  readonly fileName: string
  readonly originalChars: number
  readonly keptChars: number
  readonly truncated: boolean
}

export interface SettingMaterialBudgetSummary {
  readonly totalChars: number
  readonly maxChars: number
  readonly truncated: boolean
  readonly files: readonly SettingMaterialBudgetFile[]
}

export const DIRECT_FILL_FIELD_KEYS = [
  'worldbuilding',
  'synopsis',
  'premise',
  'coreOutline',
  'goldenFinger',
  'worldSetting',
  'writingStyle',
  'globalGuidance',
] as const satisfies readonly SettingPromotionFieldKey[]

export type DirectFillFieldKey = typeof DIRECT_FILL_FIELD_KEYS[number]
export type DirectFillTarget = DirectFillFieldKey | 'knowledge' | 'character-extract' | 'skip'

export function resolveSettingExtractionBudgetChars(contextWindowTokens?: number | null): number {
  if (!contextWindowTokens || !Number.isFinite(contextWindowTokens) || contextWindowTokens <= 0) {
    return DEFAULT_SETTING_EXTRACTION_MAX_CHARS
  }
  const scaled = Math.floor(contextWindowTokens * 0.45)
  return Math.max(MIN_SETTING_EXTRACTION_MAX_CHARS, Math.min(MAX_SETTING_EXTRACTION_MAX_CHARS, scaled))
}

function normalizedNonEmptyMaterials(materials: readonly SettingMaterialSource[]) {
  return materials
    .map(item => ({ fileName: item.fileName.trim() || '设定资料', text: item.text.trim() }))
    .filter(item => item.text.length > 0)
}

export function inspectSettingMaterialBudget(
  materials: readonly SettingMaterialSource[],
  maxChars = DEFAULT_SETTING_EXTRACTION_MAX_CHARS,
): SettingMaterialBudgetSummary {
  const nonEmpty = normalizedNonEmptyMaterials(materials)
  const totalChars = nonEmpty.reduce((sum, item) => sum + item.text.length, 0)
  if (nonEmpty.length === 0 || totalChars <= maxChars) {
    return {
      totalChars,
      maxChars,
      truncated: false,
      files: nonEmpty.map(item => ({
        fileName: item.fileName,
        originalChars: item.text.length,
        keptChars: item.text.length,
        truncated: false,
      })),
    }
  }

  const perFileBudget = Math.max(1200, Math.floor(maxChars / nonEmpty.length))
  const files = nonEmpty.map(item => {
    const codePointCount = Array.from(item.text).length
    const truncated = codePointCount > perFileBudget
    return {
      fileName: item.fileName,
      originalChars: item.text.length,
      keptChars: truncated ? perFileBudget : item.text.length,
      truncated,
    }
  })
  return {
    totalChars,
    maxChars,
    truncated: files.some(file => file.truncated),
    files,
  }
}

const EXTENSION_PRIORITY: Readonly<Record<string, number>> = {
  '.md': 3,
  '.markdown': 3,
  '.txt': 2,
  '.docx': 1,
}

function fileDeduplicationKey(fileName: string): { key: string; priority: number } {
  const trimmed = fileName.trim()
  const match = /^(.*?)(\.[a-z0-9]+)$/iu.exec(trimmed)
  if (!match) {
    return { key: `exact:${trimmed.toLowerCase()}`, priority: 0 }
  }
  const stem = match[1].trim().toLowerCase()
  const ext = match[2].toLowerCase()
  return {
    key: stem ? `stem:${stem}` : `exact:${trimmed.toLowerCase()}`,
    priority: EXTENSION_PRIORITY[ext] ?? 0,
  }
}

/** Prefers clean Markdown/text over Word exports when the same document appears in multiple formats. */
export function deduplicateSettingMaterialFiles<T extends SettingMaterialSource>(
  materials: readonly T[],
): { kept: T[]; dropped: { item: T; keptFileName: string }[] } {
  const winners = new Map<string, { index: number; priority: number; item: T }>()
  for (const [index, item] of materials.entries()) {
    const { key, priority } = fileDeduplicationKey(item.fileName)
    const current = winners.get(key)
    if (!current || priority > current.priority || (priority === current.priority && item.text.length > current.item.text.length)) {
      winners.set(key, { index, priority, item })
    }
  }

  const winnerItems = new Set([...winners.values()].map(entry => entry.item))
  const kept: T[] = []
  const dropped: { item: T; keptFileName: string }[] = []
  for (const item of materials) {
    if (winnerItems.has(item)) {
      kept.push(item)
    } else {
      const { key } = fileDeduplicationKey(item.fileName)
      dropped.push({ item, keptFileName: winners.get(key)!.item.fileName })
    }
  }
  return { kept, dropped }
}

/** Guesses the most likely lossless destination slot from an author's file name. */
export function inferDirectFillTarget(fileName: string): DirectFillTarget {
  const base = fileName.replace(/\.[^.]+$/u, '').trim()
  if (/图鉴|档案|大全|遗物|副本|boss|monster|lore|glossary|compendium|reference|参考/iu.test(base)) return 'knowledge'
  if (/人设|角色|人物|character|cast/iu.test(base)) return 'character-extract'
  if (/世界观|设定白皮书|worldbuilding|world/iu.test(base)) return 'worldbuilding'
  if (/大纲|施工蓝本|剧情线|主线|outline|synopsis/iu.test(base)) return 'synopsis'
  if (/契机|开篇|前提|premise/iu.test(base)) return 'premise'
  if (/金手指|机制|系统|外挂|糖果|能力|hook/iu.test(base)) return 'goldenFinger'
  if (/文风|语体|style/iu.test(base)) return 'writingStyle'
  if (/写作要求|禁忌|规范|guidance/iu.test(base)) return 'globalGuidance'
  return 'knowledge'
}

export function buildDirectFillPromotionPlan(
  items: readonly { material: SettingMaterialSource; target: DirectFillTarget }[],
): {
  patch: ExtractedSettingFields
  knowledgeMaterials: SettingMaterialSource[]
  characterMaterials: SettingMaterialSource[]
} {
  const grouped = new Map<DirectFillFieldKey, string[]>()
  const knowledgeMaterials: SettingMaterialSource[] = []
  const characterMaterials: SettingMaterialSource[] = []

  for (const { material, target } of items) {
    const trimmed = material.text.trim()
    if (!trimmed || target === 'skip') continue
    if (target === 'knowledge') {
      knowledgeMaterials.push(material)
      continue
    }
    if (target === 'character-extract') {
      characterMaterials.push(material)
      continue
    }
    const existing = grouped.get(target) ?? []
    existing.push(trimmed)
    grouped.set(target, existing)
  }

  const patch: ExtractedSettingFields = {}
  for (const [key, parts] of grouped) {
    patch[key] = parts.join('\n\n---\n\n')
  }
  return { patch, knowledgeMaterials, characterMaterials }
}

/** Joins author setting files within a prompt character budget, reserving balanced room per file. */
export function joinSettingMaterialsForPrompt(
  materials: readonly SettingMaterialSource[],
  maxChars = DEFAULT_SETTING_EXTRACTION_MAX_CHARS,
): string {
  const nonEmpty = normalizedNonEmptyMaterials(materials)
  if (nonEmpty.length === 0) return ''

  const totalChars = nonEmpty.reduce((sum, item) => sum + item.text.length, 0)
  if (totalChars <= maxChars) {
    return nonEmpty.map((item, idx) => `【资料 ${idx + 1}｜${item.fileName}】\n${item.text}`).join('\n\n---\n\n')
  }

  const perFileBudget = Math.max(1200, Math.floor(maxChars / nonEmpty.length))
  return nonEmpty
    .map((item, idx) => `【资料 ${idx + 1}｜${item.fileName}】\n${sliceCodePoints(item.text, perFileBudget)}`)
    .join('\n\n---\n\n')
}

export function buildSettingMaterialExtractionPrompt(
  materialsText: string,
  writingLanguage: WritingLanguage,
): { system: string; user: string } {
  if (writingLanguage === 'en-US') {
    return {
      system: 'You are a careful literary assistant who converts an author’s existing planning documents into structured novel setup and architecture fields. Output one valid JSON object only, without Markdown fences or explanations.',
      user: `Extract only the story setup and architecture facts that are explicitly present in the author materials below.
Rules:
1. Never invent, extrapolate, or guess fields that do not appear in the materials — omit them or use an empty string "".
2. Preserve concrete names, rules, numeric tiers, costs, factions, and plot milestones verbatim in clear Markdown prose; do not over-summarize rich worldbuilding or outline documents.
3. Field mapping:
   - genre, subGenre, targetAudience: short classification phrases if stated.
   - plotStructure: only one of "three_act", "heros_journey", "save_the_cat", "kishotenketsu", "multi_thread", "freeform" (or "").
   - narrativePov: only one of "third_limited", "first_person", "third_omniscient", "multi_pov" (or "").
   - coreOutline: 1–3 paragraph core story pitch/conflict.
   - goldenFinger: special system, power mechanism, or core story hook and its cost/rules.
   - worldSetting: concise bedrock world rules, era, factions, and scarcity laws.
   - worldbuilding: complete structured worldbuilding encyclopedia extracted from the world docs.
   - premise: opening situation, protagonist dilemma, and inciting catalyst.
   - synopsis: main plot progression / arc or volume beats.
   - writingStyle: prose tone, pacing, diction, and voice requirements.
   - globalGuidance: book-wide writing rules, taboos, or mandatory constraints.
4. Output JSON object keys only from this allowlist:
   ${JSON.stringify([...SETTING_PROMOTION_FIELD_KEYS])}

[Author Materials]
${materialsText}`,
    }
  }

  return {
    system: '你是一位严谨的文学策划编辑，负责把作者已有的设定文档原文整理填入 Pagekin 的结构化设定与架构字段。只输出一个合法 JSON 对象，禁止 Markdown 代码围栏或额外解释。',
    user: `请严格依据下方作者提供的创作资料，提取可以直接转正写入「设定 / 架构」的字段内容。
硬性规则：
1. 只提取资料里明确写出的事实，严禁脑补、杜撰或扩写未提及的栏位；资料里没有的字段直接留空 "" 或省略。
2. 完整保留专有名词、力量等级、代价/禁忌、派系名、关键事件与节点，使用清晰流畅的 Markdown 组织，不要把详尽的白皮书或大纲压缩成几句空话。
3. 字段分工约定：
   - genre / subGenre / targetAudience：题材类型、细分风格、目标读者（短语，有明确说明才填）。
   - plotStructure：仅当资料明确说明时填以下枚举之一：three_act | heros_journey | save_the_cat | kishotenketsu | multi_thread | freeform；否则留空 ""。
   - narrativePov：仅当资料明确说明时填以下枚举之一：third_limited | first_person | third_omniscient | multi_pov；否则留空 ""。
   - coreOutline：核心大纲（故事主冲突、核心看点与主线方向）。
   - goldenFinger：金手指 / 核心机制（能力机制、升级代价、使用规则与边界）。
   - worldSetting：世界观 · 底稿（最核心的时代背景、底层铁律与稀缺规则浓缩）。
   - worldbuilding：世界观 · 完整版（从白皮书/规则文档提取的完整结构化世界观全貌）。
   - premise：故事前提（主角初始处境、打破日常的契机、核心驱动力）。
   - synopsis：情节大纲（整体主线走向、分卷/阶段关键事件脉络）。
   - writingStyle：文风（叙事语调、节奏、用词与感官倾向）。
   - globalGuidance：全局写作要求（全书禁忌、必须遵守的写法规则）。
4. 只允许返回以下键名组成的 JSON 对象：
   ${JSON.stringify([...SETTING_PROMOTION_FIELD_KEYS])}

【作者已有资料原文】
${materialsText}`,
  }
}

/** Parses and validates the JSON object returned by setting-material extraction. */
export function parseExtractedSettingFields(rawText: string): ExtractedSettingFields {
  const jsonText = extractSingleCompleteJsonObject(rawText, true)
  const parsed = JSON.parse(jsonText) as Record<string, unknown>
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('SETTING_EXTRACTION_INVALID_OBJECT')
  }

  const out: ExtractedSettingFields = {}
  for (const key of SETTING_PROMOTION_FIELD_KEYS) {
    const raw = parsed[key]
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (key === 'plotStructure') {
      if ((PLOT_STRUCTURE_VALUES as readonly string[]).includes(trimmed)) {
        out[key] = trimmed
      }
      continue
    }
    if (key === 'narrativePov') {
      if ((NARRATIVE_POV_VALUES as readonly string[]).includes(trimmed)) {
        out[key] = trimmed
      }
      continue
    }
    out[key] = trimmed
  }
  return out
}
