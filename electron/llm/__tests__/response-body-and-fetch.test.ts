import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { OpenAIProvider } from '../openai-provider'
import { AnthropicProvider } from '../anthropic-provider'
import { GeminiProvider } from '../gemini-provider'
import { llmFetch } from '../llm-fetch'
import {
  MAX_CONNECTION_ERROR_BODY_CHARS,
  formatConnectionServiceBody,
  isProviderApiKeyRejection,
  redactApiKey,
} from '../response-body'
import { providerHttpFailureText } from '../../../src/services/generation/prompt-budget-failure'
import { shown } from '../../../src/i18n/__tests__/shown-locale'
import type { GenerationTransportDiagnostics } from '../../../src/shared/generation-contract'
import type { ModelProfile } from '../../../src/shared/ipc-channels'

const servers: Server[] = []

async function startLocalServer(handler: RequestListener): Promise<{ origin: string }> {
  const server = createServer(handler)
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { origin: `http://127.0.0.1:${port}` }
}

const baseModel: ModelProfile = {
  id: 'test-model',
  name: 'Test Model',
  provider: 'custom',
  protocol: 'openai',
  modelName: 'test-model',
  apiKey: 'sk-secret-key-998877',
  baseUrl: 'https://api.example.com/v1',
  temperature: 0.7,
  maxTokens: 2048,
  purposes: ['generation'],
}

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.closeAllConnections()
    server.close(() => resolve())
  })))
})

describe('connection error body redaction and truncation', () => {
  it('masks verbatim API keys echoed back by the provider', () => {
    const raw = `Invalid token sk-secret-key-998877 provided for key sk-secret-key-998877`
    expect(redactApiKey(raw, 'sk-secret-key-998877')).toBe('Invalid token *** provided for key ***')
    expect(formatConnectionServiceBody(raw, 'sk-secret-key-998877')).not.toContain('sk-secret-key-998877')
    expect(formatConnectionServiceBody(raw, 'sk-secret-key-998877')).toContain('***')
  })

  it('caps long service responses at 2000 characters and surfaces error details first', () => {
    const hugeJson = JSON.stringify({
      debug: 'x'.repeat(5000),
      error: { message: 'API key sk-secret-key-998877 is invalid' },
    })
    const formatted = formatConnectionServiceBody(hugeJson, 'sk-secret-key-998877')
    expect(formatted.length).toBeLessThanOrEqual(MAX_CONNECTION_ERROR_BODY_CHARS)
    expect(formatted.startsWith('API key *** is invalid')).toBe(true)
    expect(formatted).not.toContain('sk-secret-key-998877')
  })

  it('extracts HTML page title/text before truncating a long relay login page', () => {
    const hugeHtml = `<!DOCTYPE html><html><head><title>Relay Sign In</title></head><body><h1>Please log in</h1><p>${'padding '.repeat(600)}</p></body></html>`
    const formatted = formatConnectionServiceBody(hugeHtml, baseModel.apiKey)
    expect(formatted.length).toBeLessThanOrEqual(MAX_CONNECTION_ERROR_BODY_CHARS)
    expect(formatted).toContain('Relay Sign In')
    expect(formatted).toContain('Please log in')
  })
})

describe('HTTP 200 HTML or error payload rejection in generate()', () => {
  const htmlLogin = '<!DOCTYPE html><html><head><title>Gateway Login</title></head><body>Login required</body></html>'
  const jsonError = JSON.stringify({ error: { message: 'Invalid API key sk-secret-key-998877', code: 'invalid_api_key' } })

  it.each([
    ['OpenAIProvider', new OpenAIProvider(), baseModel],
    ['AnthropicProvider', new AnthropicProvider(), { ...baseModel, protocol: 'anthropic' as const }],
    ['GeminiProvider', new GeminiProvider(), { ...baseModel, protocol: 'gemini' as const }],
  ])('%s fails on HTTP 200 HTML response', async (_name, provider, model) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(htmlLogin, { status: 200, headers: { 'Content-Type': 'text/html' } })))
    const result = await provider.generate(model, [{ role: 'user', content: 'hi' }], { temperature: 0.7, maxTokens: 64 })
    expect(result).toMatchObject({
      success: false,
      error: 'LLM_REQUEST_FAILED',
      httpFailure: { status: 200, body: htmlLogin },
    })
  })

  it.each([
    ['OpenAIProvider', new OpenAIProvider(), baseModel],
    ['AnthropicProvider', new AnthropicProvider(), { ...baseModel, protocol: 'anthropic' as const }],
    ['GeminiProvider', new GeminiProvider(), { ...baseModel, protocol: 'gemini' as const }],
  ])('%s fails on HTTP 200 JSON containing an error field', async (_name, provider, model) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(jsonError, { status: 200, headers: { 'Content-Type': 'application/json' } })))
    const result = await provider.generate(model, [{ role: 'user', content: 'hi' }], { temperature: 0.7, maxTokens: 64 })
    expect(result).toMatchObject({
      success: false,
      error: 'LLM_REQUEST_FAILED',
      httpFailure: { status: 200, body: jsonError },
    })
  })
})

describe('HTTP 400 API key rejection classification', () => {
  it('recognizes Gemini/OpenAI 400 API key rejection and surfaces unauthorized guidance', async () => {
    const gemini400 = JSON.stringify({
      error: {
        code: 400,
        message: 'API key not valid. Please pass a valid API key.',
        details: [{ reason: 'API_KEY_INVALID' }],
      },
    })
    expect(isProviderApiKeyRejection(400, gemini400)).toBe(true)

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(gemini400, { status: 400 })))
    const snapshots: GenerationTransportDiagnostics[] = []
    const onError = vi.fn()
    await new GeminiProvider().generateStream(
      { ...baseModel, protocol: 'gemini' },
      [{ role: 'user', content: 'hi' }],
      {
        temperature: 0.7,
        maxTokens: 64,
        signal: new AbortController().signal,
        onChunk: vi.fn(),
        onDone: vi.fn(),
        onError,
        onDiagnostics: value => snapshots.push(value),
      },
    )

    expect(onError).toHaveBeenCalledWith('LLM_AUTH_FAILED')
    expect(snapshots.at(-1)).toMatchObject({ httpStatus: 400, errorCode: 'PROVIDER_AUTH_FAILED' })
    const message = providerHttpFailureText({ diagnostics: snapshots.at(-1) }, shown('zh-CN'))
    expect(message).toContain('API Key')
    expect(message).toContain('设置 → AI 模型')
  })
})

describe('llmFetch long-lived direct HTTP transport', () => {
  it('streams chunks from a local server and respects AbortSignal', async () => {
    const { origin } = await startLocalServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.write('chunk-1 ')
      setTimeout(() => {
        res.end('chunk-2')
      }, 15)
    })

    const res = await llmFetch(`${origin}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ping: true }),
    })
    expect(res.ok).toBe(true)
    expect(await res.text()).toBe('chunk-1 chunk-2')
  })

  it('rejects redirects with fetch failed when redirect is error', async () => {
    const { origin } = await startLocalServer((_req, res) => {
      res.writeHead(307, { Location: `${origin}/elsewhere` })
      res.end()
    })

    await expect(llmFetch(`${origin}/start`, { method: 'POST', redirect: 'error' }))
      .rejects.toThrow('fetch failed')
  })
})
