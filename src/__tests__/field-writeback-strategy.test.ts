import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { preserveAuthorText, isGeneratedGlobalGuidanceValid } from '../services/workflows/novel-config-expansion'

/**
 * 守「写回策略」这条规则：成段叙述替换，可枚举条目追加。
 *
 * 背景：以前只有 bookSynopsis 享受替换，其余 8 个字段一律追加。
 * 而 preserveAuthorText 的行为是「原文在前、新生成在后」，
 * 对世界观这种成段叙述就是灾难——作者写了 10 段，生成一次变 20 段。
 */

const SOURCE = path.resolve(__dirname, '../services/workflows/commands/generate-field.command.ts')
const src = readFileSync(SOURCE, 'utf8')

describe('字段写回：替换 vs 追加', () => {
  it('六个成段叙述字段走替换', () => {
    for (const field of ['coreOutline', 'worldSetting', 'protagonistProfile', 'goldenFinger', 'writingStyle', 'bookSynopsis']) {
      expect(src, `${field} 应该在 REPLACE_FIELDS 里`).toContain(`'${field}'`)
    }
  })

  it('可枚举条目留在追加名单里（不在 REPLACE_FIELDS）', () => {
    const block = src.slice(src.indexOf('const REPLACE_FIELDS'), src.indexOf('])', src.indexOf('const REPLACE_FIELDS')))
    // 写作要求是 4–8 条规则，替换会丢掉作者已确认的条目
    expect(block).not.toContain("'globalGuidance'")
    // 配角档案是多个角色，一次只生成一部分，替换会丢人
    expect(block).not.toContain("'supportingCharacters'")
    expect(block).not.toContain("'referenceWorks'")
  })

  it('合并后的写作要求要重新校验（原校验只看单次生成）', () => {
    // 追加模式下 expandedResult = 旧 + 新，可能超 8 条
    expect(src).toContain("this.fieldKey === 'globalGuidance' && !isGeneratedGlobalGuidanceValid(expandedResult)")
  })

  it('替换时会记日志，告诉作者原文被换掉了', () => {
    expect(src).toContain('已用新生成的内容替换')
  })
})

describe('preserveAuthorText 的行为（追加为何对成段字段有害）', () => {
  it('原文与新内容并存，不是覆盖', () => {
    const merged = preserveAuthorText('第一段', '第二段')
    expect(merged).toBe('第一段\n\n第二段')
  })

  it('生成内容包含原文时取生成的那份（不重复）', () => {
    expect(preserveAuthorText('甲', '甲以及乙')).toBe('甲以及乙')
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
