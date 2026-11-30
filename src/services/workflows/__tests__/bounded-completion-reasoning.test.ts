import { describe, expect, it } from 'vitest'

import { createBoundedCompletionError } from '../bounded-completion'
import { shown } from '../../../i18n/__tests__/shown-locale'

/**
 * 起草失败时的文案要能区分两件事：
 *   - `length`：确实写到了长度上限，缩短任务或调大额度有用 → 旧文案对
 *   - 推理耗尽：额度全花在思考上、正文零字，缩短任务没用 → 必须换文案
 *
 * 分不开的后果是作者按「缩短任务」去改，改十次也不会好。
 */
const receipt = (failureCode: string) => ({ failureCode } as never)

describe('长度截断 vs 推理耗尽的文案', () => {
  it('普通 length：告诉作者缩短任务或调大额度', () => {
    const error = createBoundedCompletionError('length', 'zh-CN', receipt(null as never), shown('zh-CN'))
    expect(error.message).toMatch(/长度限制/)
    expect(error.message).toMatch(/缩短/)
  })

  it('收据标了推理耗尽：改说「调大输出 Tokens 或关思考」，不再叫作者缩短任务', () => {
    const error = createBoundedCompletionError('length', 'zh-CN', receipt('GENERATION_REASONING_EXHAUSTED'), shown('zh-CN'))
    expect(error.message).toMatch(/思考/)
    expect(error.message).toMatch(/最大输出 Tokens/)
    expect(error.message).not.toMatch(/尚未完整生成/)
  })

  it('英文同理', () => {
    const error = createBoundedCompletionError('length', 'en-US', receipt('GENERATION_REASONING_EXHAUSTED'), shown('en-US'))
    expect(error.message).toMatch(/reasoning/i)
    expect(error.message).toMatch(/Max output tokens/i)
  })

  it('其他失败码不影响：仍走原本的分类文案', () => {
    const error = createBoundedCompletionError('length', 'zh-CN', receipt('GENERATION_PROVIDER_FAILED'), shown('zh-CN'))
    expect(error.message).toMatch(/长度限制/)
  })
})
