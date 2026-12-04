/**
 * 决定哪些设定页字段还算「作者独立事实」。
 *
 * 背景：`project_core` 里两组列并存——
 *   core_outline / world_setting   作者配置的骨架
 *   premise / worldbuilding        架构产物
 *
 * 表结构刻意分开，为的是作者手写的骨架不被 AI 覆盖。
 * 但正文生成时两边都会注入，而架构通常是设定页那几句的扩写版：
 *
 *   设定页：现代都市，异能在市井
 *   架构页：# 世界观\n\n现代都市，异能隐于市井。存在靠排期…
 *
 * 整段不同，原有的「整段相同才去重」失效，模型会收到两份同类但措辞不同的设定。
 *
 * 所以定一条规则：**架构有内容时，架构为准**——设定页同名的那一栏让位。
 * 金手指与角色档案始终保留，因为架构里没有对应的列。
 */
export interface ConfigFactsSource {
  coreOutline?: string
  worldSetting?: string
  goldenFinger?: string
  protagonistProfile?: string
  supportingCharacters?: string
}

export function selectAuthoredConfigFacts(
  core: { premise?: string | null; worldbuilding?: string | null } | null | undefined,
  config: ConfigFactsSource,
): string[] {
  const hasPremise = Boolean(core?.premise?.trim())
  const hasWorldbuilding = Boolean(core?.worldbuilding?.trim())

  return [
    // 架构已有前提 → 设定页的核心大纲不再单独注入
    hasPremise ? null : config.coreOutline,
    // 架构已有世界观 → 设定页的世界观不再单独注入
    hasWorldbuilding ? null : config.worldSetting,
    // 这两项架构里没有对应列，始终保留
    config.goldenFinger,
    config.protagonistProfile,
    config.supportingCharacters,
  ].filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
}
