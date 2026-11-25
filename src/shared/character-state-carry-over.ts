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
