import type { NovelConfig } from '../../shared/ipc-channels'
import { configText } from '../../shared/novel-config-ai-sources'

export const GENERATED_GLOBAL_GUIDANCE_MAX_CHARS = 600
export const GENERATED_GLOBAL_GUIDANCE_MIN_RULES = 4
export const GENERATED_GLOBAL_GUIDANCE_MAX_RULES = 8

const CHAPTER_OUTLINE_LINE = /^(?:[-*+]\s*|\d+[.)、]\s*)?(?:第\s*[0-9一二三四五六七八九十百零〇两]+\s*(?:[-–—~～至到]\s*[0-9一二三四五六七八九十百零〇两]+\s*)?章|chapters?\s+\d+(?:\s*[-–—~]\s*\d+)?)/iu

export function generatedGlobalGuidanceRuleCount(content: string): number {
  return content
    .split(/\r?\n/u)
    .map(rule => rule.trim())
    .filter(Boolean)
    .length
}

export function isGeneratedGlobalGuidanceValid(content: string): boolean {
  const ruleCount = generatedGlobalGuidanceRuleCount(content)
  const chapterOutlineLines = content
    .split(/\r?\n/u)
    .filter(line => CHAPTER_OUTLINE_LINE.test(line.trim()))
    .length
  return Array.from(content.trim()).length <= GENERATED_GLOBAL_GUIDANCE_MAX_CHARS
    && ruleCount >= GENERATED_GLOBAL_GUIDANCE_MIN_RULES
    && ruleCount <= GENERATED_GLOBAL_GUIDANCE_MAX_RULES
    && chapterOutlineLines < 2
}

export const EXPANDABLE_NOVEL_CONFIG_FIELDS = [
  'coreOutline',
  /*
   * 世界观必须在名单里。
   *
   * `mergeExpandedNovelConfig` 是「先全取 AI 结果，再只对这份名单做 preserveAuthorText」。
   * 不在名单里 = 直接取 AI 那一份 = 作者原文被整段替换。
   *
   * 而底部「AI 补全其余设定」的弹窗写着「AI 会保留原文，只在后面补充」，
   * 并且把「世界观 · 底稿」明确列在名单里给作者看。
   * 一旦这里漏掉它，界面就在承诺一件不会发生的事，而且是作者最担心那种：
   * 写了 1400 字，点一下补全，原文没了。
   *
   * 它曾经被漏掉过（一次变体测试的备份覆盖失误），所以这里写清楚为什么不能少。
   */
  'worldSetting',
  'goldenFinger',
  'protagonistProfile',
  // 作者可手填配角卡；AI 生成时保留原文，不被空值覆盖。
  'supportingCharacters',
  'globalGuidance',
  'writingStyle',
  'referenceWorks',
] as const satisfies readonly (keyof NovelConfig)[]

const AUTHOR_CHOICE_FIELDS = [
  'genre',
  'subGenre',
  'targetAudience',
  'plotStructure',
  'narrativePOV',
] as const satisfies readonly (keyof NovelConfig)[]

/**
 * 写回策略：成段叙述**替换**，可枚举条目**追加**。
 *
 * 为什么必须分开：
 *   「世界观」是一段连贯叙述。作者先写了 10 段，再点一次 AI 生成，
 *   追加会得到 20 段互不衔接的文字——读者一眼能看出是拼的。
 *   以前只有「简介」享受替换，其余 8 个字段一律追加，于是
 *   世界观、主角人设这些成段字段每生成一次就变长一倍。
 *
 *   「写作要求」是 4–8 条规则、「配角与人设补充」是多个角色档案、
 *   「参考作品」是列表——这些替换会丢掉作者已确认的条目，所以追加。
 *
 * 放在这个轻量模块（而不是命令文件）里，是因为界面也要读它：
 * 点「AI 生成」前得先知道这一次会不会把整段原文换掉。
 * 名单只有一份，界面和后端读同一份，不会出现「界面以为是追加、
 * 后端其实在替换」这种两处各说一套的情况。
 */
export const REPLACE_FIELDS = new Set<keyof NovelConfig>([
  // 一段连贯叙述：两段拼在一起就是两份稿子
  'coreOutline',
  'worldSetting',
  'protagonistProfile',
  'goldenFinger',
  'writingStyle',
  'bookSynopsis',
])

/** 这个字段点「AI 生成」时会不会整段替换掉作者已写的内容。 */
export function generationReplacesField(field: keyof NovelConfig): boolean {
  return REPLACE_FIELDS.has(field)
}

export function preserveAuthorText(existing: unknown, generated: unknown): string {
  const authorText = configText(existing).trim()
  const generatedText = configText(generated).trim()
  if (!authorText) return generatedText
  if (!generatedText || generatedText === authorText) return configText(existing)
  if (generatedText.includes(authorText)) return generatedText
  return `${authorText}\n\n${generatedText}`
}

export function mergeExpandedNovelConfig(
  existing: Partial<NovelConfig>,
  generated: Partial<NovelConfig>,
): Partial<NovelConfig> {
  /*
   * 「骨架」和「核心大纲」不进补全。
   *
   * 它们是**作者的输入**，字段说明写「这里只写骨架，不用写全」，架构页拿它们
   * 当展开的起点。一旦被追加 AI 的完整版，就变成「骨架 + 完整版」混合文本：
   * 作者以为在维护输入，其实输入已被产物污染，下一次架构又拿混合文本去展开。
   *
   * 但**只在这两栏已有作者内容时才排除**：
   *   - 作者写了 → 保护它，不追加
   *   - 作者空着 → 让 AI 填，这正是「补全其余设定」该做的事
   *
   * 否则第一次生成配置时（作者全空），这两栏会一个值都拿不到。
   */
  const expansionExcluded = new Set<keyof NovelConfig>(
    (['coreOutline', 'worldSetting'] as const).filter(field => {
      const authorText = existing[field]
      return typeof authorText === 'string' && authorText.trim() !== ''
    }),
  )
  const generatedWithoutExcluded = { ...generated }
  for (const field of expansionExcluded) delete generatedWithoutExcluded[field]

  const merged: Partial<NovelConfig> = { ...generatedWithoutExcluded }
  for (const field of EXPANDABLE_NOVEL_CONFIG_FIELDS) {
    if (expansionExcluded.has(field)) continue
    merged[field] = preserveAuthorText(existing[field], generated[field])
  }
  for (const field of AUTHOR_CHOICE_FIELDS) {
    const authorChoice = existing[field]
    if (typeof authorChoice === 'string' && authorChoice.trim()) {
      Object.assign(merged, { [field]: authorChoice })
    }
  }
  // 被排除的两栏：作者原文原样保留，AI 结果不写入
  for (const field of expansionExcluded) {
    const authorText = existing[field]
    if (typeof authorText === 'string') Object.assign(merged, { [field]: authorText })
  }
  return merged
}
