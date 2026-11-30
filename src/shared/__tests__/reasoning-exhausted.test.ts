import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import {
  TERMINAL_PROVIDER_FAILURE_CODES,
  isTerminalProviderFailure,
  reasoningExhaustedWithoutVisibleText,
} from '../generation-contract'
import { classifyGenerationFailure } from '../../services/generation/prompt-budget-failure'
import { knownAppErrorMessage } from '../../i18n/app-errors'
import { shown } from '../../i18n/__tests__/shown-locale'

/**
 * 推理模型把输出额度全花在思考上、正文为空。
 *
 * 实测（deepseek-v4.1-flash，同一份 10KB 提示词）：
 *   max_tokens=512  → finish_reason: length, choices[].delta.content 全程为空,
 *                     completion_tokens=512, reasoning_tokens=512
 *   非流式同一档   → choices: []（HTTP 200）
 *
 * 不处理的话，自动续写会一轮轮「还没开始写就到了长度上限」，白烧请求次数与截止时间；
 * 而作者看到的失败原因会是「提示词太长」，照着去换长上下文模型，永远修不好。
 */
describe('推理耗尽输出额度', () => {
  it('空正文 + length + 思考占满 → 认定为终止失败', () => {
    expect(reasoningExhaustedWithoutVisibleText({
      finishReason: 'length',
      visibleText: '',
      completionTokens: 512,
      reasoningTokens: 512,
    })).toBe(true)
  })

  it('只有空白字符也算空正文', () => {
    expect(reasoningExhaustedWithoutVisibleText({
      finishReason: 'length',
      visibleText: '  \n\n\t ',
      completionTokens: 4096,
      reasoningTokens: 4096,
    })).toBe(true)
  })

  it('已经写出正文时不算：那是正常的长度截断，可以续写', () => {
    expect(reasoningExhaustedWithoutVisibleText({
      finishReason: 'length',
      visibleText: '沈砚把铜镜翻过来。',
      completionTokens: 4096,
      reasoningTokens: 3500,
    })).toBe(false)
  })

  it('没有思考 token 的空 length 不算：可能是别的原因，不能一律判死', () => {
    expect(reasoningExhaustedWithoutVisibleText({
      finishReason: 'length',
      visibleText: '',
      completionTokens: 4096,
      reasoningTokens: 0,
    })).toBe(false)
    expect(reasoningExhaustedWithoutVisibleText({
      finishReason: 'length',
      visibleText: '',
      completionTokens: 4096,
      reasoningTokens: null,
    })).toBe(false)
  })

  it('stop 但空正文不算：模型明确说结束了', () => {
    expect(reasoningExhaustedWithoutVisibleText({
      finishReason: 'stop',
      visibleText: '',
      completionTokens: 4096,
      reasoningTokens: 4096,
    })).toBe(false)
  })

  it('没有 completion 数字但报了思考：仍算，因为额度确实花在思考上', () => {
    expect(reasoningExhaustedWithoutVisibleText({
      finishReason: 'length',
      visibleText: '',
      completionTokens: null,
      reasoningTokens: 2048,
    })).toBe(true)
  })

  it('是终止码：重发同一请求结果一样', () => {
    expect(TERMINAL_PROVIDER_FAILURE_CODES).toContain('GENERATION_REASONING_EXHAUSTED')
    expect(isTerminalProviderFailure('GENERATION_REASONING_EXHAUSTED')).toBe(true)
    expect(isTerminalProviderFailure('GENERATION_PROVIDER_FAILED')).toBe(false)
  })

  it('失败分类与文案都能认出它，不会落到「未知」', () => {
    expect(classifyGenerationFailure('GENERATION_REASONING_EXHAUSTED', 'length')).not.toBe('unknown')
    for (const locale of ['zh-CN', 'en-US'] as const) {
      expect(knownAppErrorMessage(shown(locale), 'GENERATION_REASONING_EXHAUSTED'), locale).toBeTruthy()
    }
  })

  it('三种语言的文案都写了怎么修（调大输出额度或关思考）', () => {
    const root = path.resolve(__dirname, '../../i18n/messages')
    const zh = readFileSync(path.join(root, 'zh-CN.ts'), 'utf8')
    const en = readFileSync(path.join(root, 'en-US.ts'), 'utf8')
    const ja = readFileSync(path.join(root, 'ja-JP.ts'), 'utf8')
    expect(zh).toContain('generationReasoningExhausted')
    expect(zh).toMatch(/最大输出 Tokens/)
    expect(en).toContain('generationReasoningExhausted')
    expect(en).toMatch(/Max output tokens/)
    expect(ja).toContain('generationReasoningExhausted')
    expect(ja).toMatch(/Max output tokens/)
  })
})
