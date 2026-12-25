export const MAX_CONNECTION_ERROR_BODY_CHARS = 2000

export type ParsedProviderJsonResult =
  | { ok: true; data: unknown }
  | { ok: false; rawBody: string }

function hasProviderErrorField(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (!Object.hasOwn(record, 'error')) return false
  const errorValue = record.error
  if (errorValue === null || errorValue === undefined || errorValue === false || errorValue === '') {
    return false
  }
  return true
}

/**
 * 读取 HTTP 2xx 响应并验证它确实是有效的 JSON 模型回复。
 * 某些中转站会在 200 状态码下返回登录页 HTML 或带 error 字段的报错 JSON，
 * 这里统一判为失败并保留原始返回体供连接测试展示。
 */
export async function readProviderJsonResponse(res: Response): Promise<ParsedProviderJsonResult> {
  if (typeof res.text !== 'function') {
    const data = await res.json()
    if (hasProviderErrorField(data)) {
      return { ok: false, rawBody: JSON.stringify(data) }
    }
    return { ok: true, data }
  }

  const rawBody = await res.text()
  const trimmed = rawBody.trim()
  if (!trimmed) {
    return { ok: false, rawBody: '' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { ok: false, rawBody }
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, rawBody }
  }
  if (hasProviderErrorField(parsed)) {
    return { ok: false, rawBody }
  }
  return { ok: true, data: parsed }
}

/** 隐藏服务商报错中原样回显的 API Key。 */
export function redactApiKey(text: string, apiKey: string | null | undefined): string {
  if (!text || !apiKey) return text
  const candidates = Array.from(new Set([apiKey, apiKey.trim()].filter(value => value.length > 0)))
    .sort((a, b) => b.length - a.length)
  let masked = text
  for (const secret of candidates) {
    masked = masked.replaceAll(secret, '***')
  }
  return masked
}

function extractConciseErrorSummary(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      const err = parsed.error
      if (typeof err === 'string' && err.trim()) return err.trim()
      if (err && typeof err === 'object' && !Array.isArray(err)) {
        const errObj = err as Record<string, unknown>
        for (const key of ['message', 'detail', 'error_description', 'msg']) {
          if (typeof errObj[key] === 'string' && errObj[key].trim()) return errObj[key].trim()
        }
      }
      for (const key of ['message', 'detail', 'error_description', 'msg']) {
        if (typeof parsed[key] === 'string' && parsed[key].trim()) return parsed[key].trim()
      }
    } catch {
      // Not valid JSON; fall through to HTML / plain text handling.
    }
  }

  if (/^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b)/iu.test(trimmed)) {
    const titleMatch = trimmed.match(/<title[^>]*>([\s\S]*?)<\/title>/iu)
    const title = titleMatch?.[1]?.replace(/\s+/gu, ' ').trim()
    const plain = trimmed
      .replace(/<script\b[\s\S]*?<\/script>/giu, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/giu, ' ')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
    if (title && plain && !plain.startsWith(title)) return `${title} — ${plain}`
    if (plain) return plain
    if (title) return title
  }

  return null
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  if (maxChars <= 1) return '…'
  return `${text.slice(0, maxChars - 1)}…`
}

/**
 * 格式化连接测试中展示的「服务返回：」内容：
 * 1. 原样回显的 API Key 替换为 ***；
 * 2. 超长回复优先提取错误说明，再严格截断至 maxChars（默认 2000 字）。
 */
export function formatConnectionServiceBody(
  rawBody: string,
  apiKey?: string | null,
  maxChars = MAX_CONNECTION_ERROR_BODY_CHARS,
): string {
  const safe = redactApiKey(rawBody, apiKey).trim()
  if (!safe) return ''
  if (safe.length <= maxChars) return safe

  const summary = extractConciseErrorSummary(safe)
  if (summary) {
    if (summary.length >= maxChars) return truncateText(summary, maxChars)
    const separator = '\n'
    const remaining = maxChars - summary.length - separator.length
    if (remaining > 40 && !safe.startsWith(summary)) {
      return `${summary}${separator}${truncateText(safe, remaining)}`
    }
    return truncateText(summary, maxChars)
  }

  return truncateText(safe, maxChars)
}

const API_KEY_REJECTION_PATTERNS: readonly RegExp[] = [
  /\bAPI_KEY_INVALID\b/iu,
  /\bAPI_KEY_EXPIRED\b/iu,
  /\binvalid_api_key\b/iu,
  /\bauthentication_error\b/iu,
  /\bapi key not valid\b/iu,
  /\bincorrect api key\b/iu,
  /\binvalid api key\b/iu,
  /\binvalid x-api-key\b/iu,
  /\bapi key (?:is )?(?:invalid|expired|missing|revoked|disabled)\b/iu,
  /无效的\s*api\s*key|api\s*key\s*(?:无效|错误|已过期|被拒绝)/iu,
]

export function isProviderApiKeyRejection(status: number, body: string): boolean {
  if (status === 401 || status === 403) return true
  if (status !== 400 && status !== 200) return false
  return API_KEY_REJECTION_PATTERNS.some(pattern => pattern.test(body))
}
