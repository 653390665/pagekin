import { describe, expect, it, vi } from 'vitest'

import { OpenAIProvider } from '../openai-provider'
import type { ModelProfile } from '../../../src/shared/ipc-channels'

/**
 * 非流式路径也要能认出「思考吃光额度」。
 *
 * 实测同一端点：max_tokens 压到 512 时，10KB 提示词返回
 *   choices: []           （HTTP 200，没有 message、没有 finish_reason）
 * 而流式返回 finish_reason: length + 全程空 delta + reasoning_tokens=512。
 *
 * 两种形态都不能被当成「输入太长」：作者照着「换长上下文模型」去改，
 * 永远修不好这个失败。
 */
const model: ModelProfile = {
  id: 'm1', name: 'probe', provider: 'custom', protocol: 'openai',
  modelName: 'deepseek-v4.1-flash', apiKey: 'k', baseUrl: 'https://probe.test/v1',
  temperature: 0.7, maxTokens: 8192,
} as ModelProfile

const call = (json: unknown) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => json }))
  return new OpenAIProvider().generate(model, [{ role: 'user', content: '写正文' }], { temperature: 0.7, maxTokens: 512 })
}

describe('非流式：推理耗尽输出额度', () => {
  it('length + 空正文 + 思考占满全部额度 → LLM_REASONING_EXHAUSTED', async () => {
    await expect(call({
      choices: [{ message: { content: '' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 2652, completion_tokens: 512, total_tokens: 3164,
        completion_tokens_details: { reasoning_tokens: 512 } },
    })).resolves.toMatchObject({
      success: false,
      content: '',
      finishReason: 'length',
      error: 'LLM_REASONING_EXHAUSTED',
    })
  })

  it('length 但写出了正文：仍是 LLM_RESPONSE_INCOMPLETE（可续写，不算死）', async () => {
    const result = await call({
      choices: [{ message: { content: '沈砚把铜镜翻过来。' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 2652, completion_tokens: 512, total_tokens: 3164,
        completion_tokens_details: { reasoning_tokens: 480 } },
    })
    expect(result).toMatchObject({ success: false, error: 'LLM_RESPONSE_INCOMPLETE' })
    expect(result.content).toContain('铜镜')
  })

  it('length + 空正文但没有思考 token：维持原判，不误伤', async () => {
    await expect(call({
      choices: [{ message: { content: '' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 100, completion_tokens: 512, total_tokens: 612 },
    })).resolves.toMatchObject({ success: false, error: 'LLM_RESPONSE_INCOMPLETE' })
  })

  it('choices 为空但思考占满额度（实测形态）→ LLM_REASONING_EXHAUSTED', async () => {
    await expect(call({
      choices: [],
      usage: { prompt_tokens: 2652, completion_tokens: 512, total_tokens: 3164,
        completion_tokens_details: { reasoning_tokens: 512 } },
    })).resolves.toMatchObject({
      success: false,
      content: '',
      finishReason: 'length',
      error: 'LLM_REASONING_EXHAUSTED',
    })
  })

  it('choices 为空但没有思考证据：不猜，维持 LLM_RESPONSE_INCOMPLETE', async () => {
    await expect(call({
      choices: [],
      usage: { prompt_tokens: 10, completion_tokens: 0, total_tokens: 10 },
    })).resolves.toMatchObject({ success: false, error: 'LLM_RESPONSE_INCOMPLETE' })
  })

  it('正常 stop 不受影响', async () => {
    await expect(call({
      choices: [{ message: { content: '正文' }, finish_reason: 'stop' }],
    })).resolves.toMatchObject({ success: true, content: '正文', finishReason: 'stop' })
  })
})
