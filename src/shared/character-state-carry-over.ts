import type { CharacterStateTextField } from './character-roster'

/**
 * 累积型状态字段：本章没提到，不等于东西已经没了。
 *
 * 角色状态的写入是整列覆盖（`UPDATE characters SET cs_key_items=?`），
 * 所以模型只要把“干粮、水壶、地图”改写成“钱袋”，前三条就无声消失。
 * 对一本写上百章的书，这是持续的数据丢失，而且正好打在角色卡维持
 * 跨章一致的用处上。
 *
 * 只收 keyItems：它是离散条目，判断“这一条还在不在”足够可靠。
 * physicalState 也会累积，但它是叙述性文字，逐条比对会误伤改写，
 * 交给输出合同里的累积要求处理。
 */
export const CARRY_OVER_STATE_FIELDS = ['keyItems'] as const

export type CarryOverStateField = typeof CARRY_OVER_STATE_FIELDS[number]

export function isCarryOverStateField(field: CharacterStateTextField): field is CarryOverStateField {
  return (CARRY_OVER_STATE_FIELDS as readonly string[]).includes(field)
}

/** 清单分隔符。逗号和顿号是中文清单的主要写法，换行与竖线用来兼容表格。 */
const ITEM_SEPARATOR = /[、，,;；|\n]+/u
/** 条目后的注解会变来变去（第3章、已用、满），比对时先整段去掉。 */
const PARENTHETICAL = /[（(][^）)]{0,40}[）)]/gu
const QUANTITY = /[\d０-９]+/gu
const UNIT_CHARS = /[份个把枚张瓶块只件套袋包盒罐串条根]/gu
const PUNCTUATION_OR_SYMBOL = /[\s\p{P}\p{S}]/gu

/**
 * 已写明不在身上的条目不再要求在下版出现：旧值本身就记着“已用掉”，
 * 模型把它删掉是对的。这里宁可放过，也不要为已经了结的条目反复拦。
 */
const RESOLVED_MARKER = /用完|消耗|耗尽|丢失|遗失|损毁|焚毁|卖掉|卖出|交出|上交|送出|归还|服用|痊愈|愈合|失效|过期/u

/** 只保留用于比对的字符：去注解、去数量单位、去标点。 */
function comparable(value: string): string {
  return value
    .replace(PARENTHETICAL, '')
    .replace(QUANTITY, '')
    .replace(UNIT_CHARS, '')
    .replace(PUNCTUATION_OR_SYMBOL, '')
}

function splitItems(value: string): string[] {
  return value
    .split(ITEM_SEPARATOR)
    .map(item => item.replace(/^[-–—*•·]+\s*/u, '').trim())
    .filter(Boolean)
}

/**
 * 找出上一版记录、这一版却被弄丢的条目。
 *
 * 只在“上一版确实是清单”时才比对：散文式的值没法可靠切条，
 * 强行切会把改写当成丢失。
 *
 * 返回空数组表示没发现问题，可以照常写入。
 */
export function droppedCarryOverItems(
  field: CharacterStateTextField,
  previous: string,
  next: string,
): string[] {
  if (!isCarryOverStateField(field)) return []
  const items = splitItems(previous)
  // 一条或零条：不是清单，无从判断条目边界。
  if (items.length < 2) return []
  // 空值是明确清空（作者或模型主动抹掉），不拦。
  if (!next.trim()) return []

  const haystack = comparable(next)
  const seen = new Set<string>()
  return items.filter((item) => {
    if (RESOLVED_MARKER.test(item)) return false
    const core = comparable(item)
    if (core.length < 2) return false
    if (haystack.includes(core)) return false
    if (seen.has(core)) return false
    seen.add(core)
    return true
  })
}

/** 非真正死亡的近似表述（假死、濒死、未死、生死未卜等），不触发死亡保护。 */
const NON_FATAL_DEATH_PHRASES = /假死|诈死|装死|濒死|险些死|差点死|几乎死|未死|没死|没有死|不死|死里逃生|九死一生|生死未卜|必死之局|拼死|誓死|死战|死守|死心|feigned death|faked death|near[- ]death|almost died|nearly died|not dead|undead|narrowly escaped death/giu

/** 明确表达角色死亡或死因的表述。 */
const RECORDED_DEATH_MARKER = /已死|死亡|身亡|丧命|阵亡|遇害|毙命|自尽|自杀身亡|身故|去世|逝世|陨落|气绝|咽气|断气|死于|被杀|处死|毒死|烧死|淹死|摔死|冻死|饿死|战死|殉职|殉国|埋骨|\b(?:deceased|dead|killed|died|slain|murdered|executed|perished)\b/iu

/**
 * 判断一段角色状态文本是否明确记录了角色死亡（含死因）。
 * 先剔除「假死 / 濒死 / 未死 / 死里逃生」等非死亡词组，再匹配真实死亡表述。
 */
export function writesCausedDeath(text: string | null | undefined): boolean {
  if (!text?.trim()) return false
  const stripped = text.replace(NON_FATAL_DEATH_PHRASES, ' ')
  return RECORDED_DEATH_MARKER.test(stripped)
}

/**
 * 死亡保护守卫：
 * 1. 若角色当前 `physicalState` 或 `recentEvents` 已明确记录死亡，且新写入不再保留死亡（或对已死角色改写状态字段如位置/心理/战力/身体/近事），
 *    拒绝静默覆盖，改为推送人工确认候选（`reason: 'death-protected'`），防止后续定稿把已死角色悄悄“复活”或抹去死因。
 */
export function protectsRecordedDeath(
  field: CharacterStateTextField,
  previous: string,
  next: string,
  characterFields?: readonly { field: CharacterStateTextField; value: string }[],
): boolean {
  if (!next.trim() || next.trim() === previous.trim()) return false
  const deathOnThisField = (field === 'physicalState' || field === 'recentEvents') && writesCausedDeath(previous)
  if (deathOnThisField) {
    return !writesCausedDeath(next)
  }
  if (!characterFields?.length) return false
  const alreadyDead = characterFields.some(
    item => (item.field === 'physicalState' || item.field === 'recentEvents') && writesCausedDeath(item.value),
  )
  if (!alreadyDead) return false
  // 已死角色的 location / powerLevel / physicalState / mentalState / recentEvents 被模型更新为非死亡状态时一律拦截给作者确认。
  if (field === 'keyItems') return false
  return !writesCausedDeath(next)
}
