import http from 'node:http'
import https from 'node:https'
import { isNetworkProxyEnabled } from '../network-proxy'

const NATIVE_FETCH = globalThis.fetch
const MAX_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const SENSITIVE_REDIRECT_HEADERS = new Set(['authorization', 'x-api-key', 'x-goog-api-key', 'cookie'])

// 禁用空闲 headersTimeout / bodyTimeout：慢速本地模型（如 Ollama / 本地推理）
// 可能在首字或思考期间静默超过 5 分钟（undici 默认 300s 会直接掐断）；
// 实际生命周期统一由调用方传入的 AbortSignal（总时限 / 用户取消）控制。
const longLivedHttpAgent = new http.Agent({ keepAlive: true, timeout: 0 })
const longLivedHttpsAgent = new https.Agent({ keepAlive: true, timeout: 0 })

export function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[(.*)\]$/u, '$1')
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1'
}

function abortErrorFrom(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason
  return new DOMException('This operation was aborted', 'AbortError')
}

function normalizeHeaders(headers: RequestInit['headers']): Record<string, string> {
  const result: Record<string, string> = {}
  if (!headers) return result
  if (headers instanceof Headers) {
    headers.forEach((value, key) => { result[key] = value })
    return result
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) result[key] = value
    return result
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) result[key] = String(value)
  }
  return result
}

function stripCrossOriginHeaders(headers: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(key.toLowerCase())) next[key] = value
  }
  return next
}

function bodyToBuffer(body: RequestInit['body']): Buffer | undefined {
  if (body === null || body === undefined) return undefined
  if (typeof body === 'string') return Buffer.from(body, 'utf8')
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  if (body instanceof ArrayBuffer) return Buffer.from(body)
  return undefined
}

function responseHeadersFrom(rawHeaders: http.IncomingHttpHeaders): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item)
    } else {
      headers.set(key, value)
    }
  }
  return headers
}

function nodeLongLivedRequest(
  url: URL,
  method: string,
  headers: Record<string, string>,
  payload: Buffer | undefined,
  redirect: RequestRedirect,
  signal: AbortSignal | null | undefined,
  hopsRemaining: number,
): Promise<Response> {
  if (signal?.aborted) return Promise.reject(abortErrorFrom(signal))

  return new Promise<Response>((resolve, reject) => {
    let settled = false
    const finishReject = (error: unknown) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      reject(error)
    }
    const finishResolve = (response: Response) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      resolve(response)
    }

    const requestHeaders: Record<string, string> = { ...headers }
    if (payload !== undefined && !Object.keys(requestHeaders).some(k => k.toLowerCase() === 'content-length')) {
      requestHeaders['Content-Length'] = String(payload.byteLength)
    }

    const transport = url.protocol === 'https:' ? https : http
    const req = transport.request(url, {
      method,
      headers: requestHeaders,
      agent: url.protocol === 'https:' ? longLivedHttpsAgent : longLivedHttpAgent,
    }, (res) => {
      res.setTimeout(0)
      const status = res.statusCode ?? 0
      const location = res.headers.location

      if (REDIRECT_STATUSES.has(status) && typeof location === 'string' && location.length > 0) {
        res.resume()
        res.destroy()
        if (redirect === 'error') {
          finishReject(new TypeError('fetch failed', { cause: new TypeError('unexpected redirect') }))
          return
        }
        if (redirect === 'follow' && hopsRemaining > 0) {
          let target: URL
          try {
            target = new URL(location, url)
          } catch (error) {
            finishReject(new TypeError('fetch failed', { cause: error }))
            return
          }
          const sameOrigin = target.origin === url.origin
          const nextHeaders = sameOrigin ? headers : stripCrossOriginHeaders(headers)
          const nextMethod = status === 303 ? 'GET' : method
          const nextPayload = status === 303 ? undefined : payload
          signal?.removeEventListener('abort', onAbort)
          nodeLongLivedRequest(target, nextMethod, nextHeaders, nextPayload, redirect, signal, hopsRemaining - 1)
            .then(finishResolve, finishReject)
          return
        }
      }

      const headersObj = responseHeadersFrom(res.headers)
      if (NULL_BODY_STATUSES.has(status)) {
        res.resume()
        finishResolve(new Response(null, { status, statusText: res.statusMessage ?? '', headers: headersObj }))
        return
      }

      let streamClosed = false
      let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
      const closeStreamWithError = (error: unknown) => {
        signal?.removeEventListener('abort', onStreamAbort)
        if (streamClosed) return
        streamClosed = true
        try { streamController?.error(error) } catch { /* already settled */ }
      }
      const onStreamAbort = () => {
        const error = abortErrorFrom(signal!)
        closeStreamWithError(error)
        res.destroy()
        req.destroy()
      }
      signal?.addEventListener('abort', onStreamAbort, { once: true })

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
          if (signal?.aborted) {
            onStreamAbort()
            return
          }
          res.on('data', (chunk: Buffer | string) => {
            if (streamClosed) return
            const bytes = typeof chunk === 'string'
              ? Buffer.from(chunk, 'utf8')
              : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
            try {
              controller.enqueue(bytes)
            } catch {
              streamClosed = true
              res.destroy()
              req.destroy()
            }
          })
          res.on('end', () => {
            signal?.removeEventListener('abort', onStreamAbort)
            if (streamClosed) return
            streamClosed = true
            try { controller.close() } catch { /* already closed */ }
          })
          res.on('error', (error) => {
            closeStreamWithError(signal?.aborted ? abortErrorFrom(signal) : error)
          })
          res.on('close', () => {
            signal?.removeEventListener('abort', onStreamAbort)
            if (streamClosed) return
            streamClosed = true
            try {
              if (signal?.aborted) {
                controller.error(abortErrorFrom(signal))
              } else if (!res.complete) {
                controller.error(Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }))
              } else {
                controller.close()
              }
            } catch { /* already settled */ }
          })
        },
        cancel() {
          signal?.removeEventListener('abort', onStreamAbort)
          streamClosed = true
          res.destroy()
          req.destroy()
        },
      })

      finishResolve(new Response(stream, {
        status,
        statusText: res.statusMessage ?? '',
        headers: headersObj,
      }))
    })

    const onAbort = () => {
      req.destroy(abortErrorFrom(signal!))
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    req.setTimeout(0)
    req.on('error', (error) => {
      if (signal?.aborted) {
        finishReject(abortErrorFrom(signal))
        return
      }
      finishReject(new TypeError('fetch failed', { cause: error }))
    })

    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

/**
 * 供 LLM 请求使用的 fetch 包装：
 * - 单测 stub globalThis.fetch 时原样走 globalThis.fetch；
 * - 配置了全局代理且目标不是本机回环地址时，走 globalThis.fetch 复用全局代理；
 * - 直连或本机慢模型走无空闲超时的 node:http(s) 请求，避免 5 分钟无输出被 undici 断开。
 */
export function llmFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (globalThis.fetch !== NATIVE_FETCH) {
    return globalThis.fetch(url, init)
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return globalThis.fetch(url, init)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return globalThis.fetch(url, init)
  }

  if (isNetworkProxyEnabled() && !isLoopbackHost(parsed.hostname)) {
    return globalThis.fetch(url, init)
  }

  const payload = bodyToBuffer(init.body)
  if (init.body !== undefined && init.body !== null && payload === undefined) {
    return globalThis.fetch(url, init)
  }

  return nodeLongLivedRequest(
    parsed,
    (init.method ?? 'GET').toUpperCase(),
    normalizeHeaders(init.headers),
    payload,
    init.redirect ?? 'follow',
    init.signal,
    MAX_REDIRECTS,
  )
}
