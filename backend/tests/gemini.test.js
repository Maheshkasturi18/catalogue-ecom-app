import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AiError, AiNotConfiguredError, AiOutputError } from '../src/ai/errors.js'
import { GeminiEmbeddings } from '../src/ai/providers/gemini/embeddings.js'
import { GeminiLlm } from '../src/ai/providers/gemini/llm.js'
import { FakeLlm } from '../src/ai/providers/fake/index.js'
import { generateStructured, toJsonSchema } from '../src/ai/structured.js'
import { finalizeVector } from '../src/ai/vectors.js'
import { config } from '../src/config/index.js'

const KEY = 'test-key-do-not-leak'
let calls
const reply = (body, status = 200) => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })
const mockFetch = (...responses) => {
  calls = []
  vi.stubGlobal('fetch', async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) })
    const next = responses.length > 1 ? responses.shift() : responses[0]
    if (next instanceof Error) throw next
    return next
  })
}

beforeEach(() => {
  config.ai.gemini.apiKey = KEY
})
afterEach(() => {
  vi.unstubAllGlobals()
  config.ai.gemini.apiKey = ''
})

describe('Gemini LLM provider', () => {
  const candidate = (text, finishReason = 'STOP') => ({ candidates: [{ finishReason, content: { parts: [{ text }] } }] })

  it('calls generateContent with the key in a header (never in the URL) and asks for JSON', async () => {
    mockFetch(reply(candidate('{"a":1}')))
    const llm = new GeminiLlm({ model: 'gemini-3.5-flash-lite', timeoutMs: 1000 })
    const text = await llm.complete({ system: 'be brief', prompt: 'hello', jsonSchema: { type: 'object' } })
    expect(text).toBe('{"a":1}')
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(calls[0].url).not.toContain(KEY)
    expect(calls[0].init.headers['x-goog-api-key']).toBe(KEY)
    expect(calls[0].body).toMatchObject({
      systemInstruction: { parts: [{ text: 'be brief' }] },
      contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { type: 'object' } },
    })
  })

  it('refuses to call out without a key', async () => {
    config.ai.gemini.apiKey = ''
    mockFetch(reply(candidate('{}')))
    await expect(new GeminiLlm().complete({ system: 's', prompt: 'p', jsonSchema: {} })).rejects.toBeInstanceOf(AiNotConfiguredError)
    expect(calls).toHaveLength(0)
  })

  it.each([
    ['a blocked prompt', { promptFeedback: { blockReason: 'SAFETY' } }, /blocked/],
    ['no candidates', { candidates: [] }, /no answer/],
    ['a truncated answer', candidate('{"a":', 'MAX_TOKENS'), /stopped early/],
    ['an empty answer', candidate('   '), /empty/],
  ])('treats %s as bad output (retryable once)', async (_n, body, message) => {
    mockFetch(reply(body))
    const err = await new GeminiLlm().complete({ system: 's', prompt: 'p', jsonSchema: {} }).catch((e) => e)
    expect(err).toBeInstanceOf(AiOutputError)
    expect(err.message).toMatch(message)
  })

  it('maps HTTP errors: 429/503 are retryable, 400/403 are not, and the key never appears in a message', async () => {
    for (const [status, retryable] of [[429, true], [503, true], [400, false], [403, false]]) {
      mockFetch(reply({ error: { message: 'something went wrong' } }, status))
      const err = await new GeminiLlm().complete({ system: 's', prompt: 'p', jsonSchema: {} }).catch((e) => e)
      expect(err).toBeInstanceOf(AiError)
      expect(err.status).toBe(status)
      expect(err.retryable).toBe(retryable)
      expect(err.message).not.toContain(KEY)
    }
  })

  it('reports a timeout as AI_TIMEOUT, not retryable', async () => {
    vi.stubGlobal('fetch', (url, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))))
    const err = await new GeminiLlm({ timeoutMs: 30 }).complete({ system: 's', prompt: 'p', jsonSchema: {} }).catch((e) => e)
    expect(err.code).toBe('AI_TIMEOUT')
    expect(err.retryable).toBe(false)
  })

  it('reports a network failure as retryable', async () => {
    mockFetch(new TypeError('fetch failed'))
    const err = await new GeminiLlm().complete({ system: 's', prompt: 'p', jsonSchema: {} }).catch((e) => e)
    expect(err.code).toBe('AI_NETWORK')
    expect(err.retryable).toBe(true)
  })
})

describe('Gemini embeddings provider', () => {
  const vec = (n, v = 0.1) => ({ values: Array(n).fill(v) })

  it('sends a batch with task type and requested size, and returns unit-length vectors of the right size', async () => {
    mockFetch(reply({ embeddings: [vec(3072), vec(3072)] })) // pretend the server ignored outputDimensionality
    const out = await new GeminiEmbeddings({ model: 'gemini-embedding-001', dimensions: 768 }).embed(['one', 'two'], { kind: 'document' })
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents')
    expect(calls[0].body.requests).toHaveLength(2)
    expect(calls[0].body.requests[0]).toMatchObject({
      model: 'models/gemini-embedding-001', taskType: 'RETRIEVAL_DOCUMENT', outputDimensionality: 768, content: { parts: [{ text: 'one' }] },
    })
    expect(out).toHaveLength(2)
    expect(out[0]).toHaveLength(768) // cut to size even though the server sent 3072
    expect(Math.hypot(...out[0])).toBeCloseTo(1, 6) // and normalised
  })

  it('uses the query task type for questions', async () => {
    mockFetch(reply({ embeddings: [vec(768)] }))
    await new GeminiEmbeddings({ model: 'gemini-embedding-001', dimensions: 768 }).embed(['what is good'], { kind: 'query' })
    expect(calls[0].body.requests[0].taskType).toBe('RETRIEVAL_QUERY')
  })

  it('gemini-embedding-2 has no task type and uses text prefixes instead', async () => {
    mockFetch(reply({ embeddings: [vec(768)] }))
    await new GeminiEmbeddings({ model: 'gemini-embedding-2', dimensions: 768 }).embed(['red sofa'], { kind: 'query' })
    const r = calls[0].body.requests[0]
    expect(r.taskType).toBeUndefined()
    expect(r.content.parts[0].text).toBe('task: search result | query: red sofa')
  })

  it('splits large inputs into batches of 20', async () => {
    mockFetch(reply({ embeddings: Array.from({ length: 20 }, () => vec(768)) }), reply({ embeddings: Array.from({ length: 5 }, () => vec(768)) }))
    const out = await new GeminiEmbeddings({ dimensions: 768 }).embed(Array.from({ length: 25 }, (_, i) => `t${i}`))
    expect(calls).toHaveLength(2)
    expect(out).toHaveLength(25)
  })

  it('rejects a vector that is too short instead of storing it', async () => {
    mockFetch(reply({ embeddings: [vec(100)] }))
    await expect(new GeminiEmbeddings({ dimensions: 768 }).embed(['x'])).rejects.toMatchObject({ code: 'AI_BAD_EMBEDDING' })
  })

  it('rejects a response with the wrong number of embeddings', async () => {
    mockFetch(reply({ embeddings: [vec(768)] }))
    await expect(new GeminiEmbeddings({ dimensions: 768 }).embed(['a', 'b'])).rejects.toMatchObject({ code: 'AI_BAD_EMBEDDING' })
  })

  it('backs off and retries a rate-limited batch (429), then succeeds', async () => {
    vi.useFakeTimers()
    mockFetch(reply({ error: { message: 'quota' } }, 429), reply({ embeddings: [vec(768)] }))
    const promise = new GeminiEmbeddings({ dimensions: 768 }).embed(['x'])
    await vi.advanceTimersByTimeAsync(1100)
    expect(await promise).toHaveLength(1)
    expect(calls).toHaveLength(2)
    vi.useRealTimers()
  })

  it('gives up after 3 attempts at a persistent 429', async () => {
    vi.useFakeTimers()
    mockFetch(reply({ error: { message: 'quota' } }, 429))
    const promise = new GeminiEmbeddings({ dimensions: 768 }).embed(['x']).catch((e) => e)
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await promise).code).toBe('AI_RATE_LIMITED')
    expect(calls).toHaveLength(3)
    vi.useRealTimers()
  })
})

describe('finalizeVector', () => {
  it('truncates then normalises', () => {
    const v = finalizeVector([3, 4, 100, 100], 2)
    expect(v).toEqual([0.6, 0.8])
  })
  it.each([[[1, 2], 3], [[NaN, 1, 1], 3], [[0, 0, 0], 3], ['nope', 3]])('rejects %j', (values, dims) => {
    expect(() => finalizeVector(values, dims)).toThrow(AiError)
  })
})

describe('generateStructured', () => {
  const schema = z.object({ answer: z.string(), n: z.coerce.number().int() })
  const run = (handler) => generateStructured(new FakeLlm(handler), { system: 's', prompt: 'p', schema })

  it('returns validated, coerced data', async () => {
    expect(await run(() => '{"answer":"hi","n":"3"}')).toEqual({ answer: 'hi', n: 3 })
  })
  it('sends a JSON Schema derived from the same Zod schema', async () => {
    const llm = new FakeLlm(() => '{"answer":"x","n":1}')
    await generateStructured(llm, { system: 's', prompt: 'p', schema })
    expect(llm.requests[0].jsonSchema.properties.answer).toEqual({ type: 'string' })
    expect(toJsonSchema(schema).$schema).toBeUndefined()
  })
  it('rejects non-JSON and wrong shapes after one retry', async () => {
    await expect(run(() => 'oops')).rejects.toBeInstanceOf(AiOutputError)
    await expect(run(() => '{"answer":1}')).rejects.toBeInstanceOf(AiOutputError)
  })
  it('does not retry a non-retryable error', async () => {
    const llm = new FakeLlm(() => { throw new AiError('boom', { retryable: false }) })
    await expect(generateStructured(llm, { system: 's', prompt: 'p', schema })).rejects.toThrow('boom')
    expect(llm.requests).toHaveLength(1)
  })
})
