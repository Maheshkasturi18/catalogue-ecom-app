import { config } from '../../../config/index.js'
import { AiError, AiNotConfiguredError } from '../../errors.js'

const RETRYABLE = new Set([429, 500, 502, 503, 504])

/**
 * The ONLY place that knows how to talk HTTP to Gemini. If Google changes the request shape,
 * this and the two provider files next to it are all that need to change.
 * The key travels in a header, never in the URL, and is never put in an error message.
 */
export async function geminiPost(path, body, { timeoutMs }) {
  const { apiKey, baseUrl } = config.ai.gemini
  if (!apiKey) throw new AiNotConfiguredError('GEMINI_API_KEY is not set')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res, text
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    text = await res.text()
  } catch (err) {
    if (err.name === 'AbortError') throw new AiError(`Gemini did not answer within ${timeoutMs} ms`, { code: 'AI_TIMEOUT' })
    throw new AiError(`Could not reach Gemini: ${err.message}`, { code: 'AI_NETWORK', retryable: true })
  } finally {
    clearTimeout(timer)
  }

  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const detail = json?.error?.message ?? text.slice(0, 200)
    throw new AiError(`Gemini returned ${res.status}: ${detail}`, {
      code: res.status === 429 ? 'AI_RATE_LIMITED' : 'AI_HTTP',
      status: res.status,
      retryable: RETRYABLE.has(res.status),
    })
  }
  if (!json) throw new AiError('Gemini returned a response that is not JSON', { code: 'AI_HTTP', retryable: true })
  return json
}
