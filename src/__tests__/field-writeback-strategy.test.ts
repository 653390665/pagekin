import { describe, expect, it } from 'vitest'

import {
  REPLACE_FIELDS,
  generationReplacesField,
  isGeneratedGlobalGuidanceValid,
  preserveAuthorText,
} from '../services/workflows/novel-config-expansion'
import type { NovelConfig } from '../shared/ipc-channels'

/**
 * 守「写回策略」这条规则：成段叙述替换，可枚举条目追加。
 *
 * 背景：以前只有 bookSynopsis 享受替换，其余 8 个字段一律追加。
 * 而 preserveAuthorText 的行为是「原文在前、新生成在后」，
 * 对世界观这种成段叙述就是灾难——作者写了 10 段，生成一次变 20 段。
 *
 * ## 这份测试原来的写法是空的
 *
 * 它曾经用 `readFileSync('generate-field.command.ts')` 找 `const REPLACE_FIELDS`，
 * 但那份名单后来搬到了 novel-config-expansion.ts。于是：
 *
 *   - 切片拿到空串
 *   - 「六个字段应在名单里」退化成 `src.includes("'coreOutline'")`——
 *     而这些字符串在 GeneratableField 类型和 FIELD_OPERATIONS 里本来就有
 *   - 「块里不含 globalGuidance」——空串当然不含，恒真
 *
 * 结果：把某个字段从真实的替换名单里删掉，这份测试照样绿。
 *
 * 现在直接 import 那个 Set 断言，名单在哪改都逃不掉。
 */

describe('字段写回：替换 vs 追加', () => {
  it('六个成段叙述字段走替换', () => {
    const shouldReplace: (keyof NovelConfig)[] = [
      'coreOutline',
      'worldSetting',
      'protagonistProfile',
      'goldenFinger',
      'writingStyle',
      'bookSynopsis',
    ]
    for (const field of shouldReplace) {
      expect(generationReplacesField(field), `${field} 应该替换`).toBe(true)
      expect(REPLACE_FIELDS.has(field), `${field} 应在 REPLACE_FIELDS 里`).toBe(true)
    }
  })

  it('可枚举条目走追加（替换会丢掉作者已确认的条目）', () => {
    const shouldAppend: (keyof NovelConfig)[] = [
      // 写作要求是 4–8 条规则，替换会丢掉作者已确认的那几条
      'globalGuidance',
      // 配角档案是多个角色，一次只生成一部分，替换会丢人
      'supportingCharacters',
      // 参考作品是列表
      'referenceWorks',
    ]
    for (const field of shouldAppend) {
      expect(generationReplacesField(field), `${field} 应该追加`).toBe(false)
      expect(REPLACE_FIELDS.has(field), `${field} 不该在 REPLACE_FIELDS 里`).toBe(false)
    }
  })

  it('替换名单里没有多余条目（防止顺手塞进不该替换的字段）', () => {
    // 这是一个白名单：新增字段必须是有意加进来的，不能因为「顺手」而替换。
    expect([...REPLACE_FIELDS].sort()).toEqual([
      'bookSynopsis',
      'coreOutline',
      'goldenFinger',
      'protagonistProfile',
      'worldSetting',
      'writingStyle',
    ])
  })
})

describe('preserveAuthorText 的行为（追加为何对成段字段有害）', () => {
  it('原文与新内容并存，不是覆盖', () => {
    expect(preserveAuthorText('第一段', '第二段')).toBe('第一段\n\n第二段')
  })

  it('生成内容包含原文时取生成的那份（不重复）', () => {
    expect(preserveAuthorText('甲', '甲以及乙')).toBe('甲以及乙')
  })

  it('原文为空时直接用生成内容', () => {
    expect(preserveAuthorText('', '新内容')).toBe('新内容')
  })

  it('生成内容为空时保留原文（不能抹掉）', () => {
    expect(preserveAuthorText('原文', '')).toBe('原文')
  })
})

describe('globalGuidance 合并后超限确实会被判无效', () => {
  it('12 条超上限', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => `${i + 1}. 一条规则`).join('\n')
    expect(isGeneratedGlobalGuidanceValid(twelve)).toBe(false)
  })

  it('5 条在合同内', () => {
    const five = Array.from({ length: 5 }, (_, i) => `${i + 1}. 一条规则`).join('\n')
    expect(isGeneratedGlobalGuidanceValid(five)).toBe(true)
  })
})
