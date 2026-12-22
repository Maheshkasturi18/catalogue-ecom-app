import { config } from '../../../config/index.js'
import { AiError } from '../../errors.js'
import { finalizeVector } from '../../vectors.js'
import { geminiPost } from './client.js'

const BATCH = 20 // texts per request: small enough for any plausible limit, and free-tier friendly
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Embedding provider. kind = 'document' (a product) or 'query' (what the shopper typed).
 * gemini-embedding-001 takes a task type; gemini-embedding-2 does not, and expects a text prefix instead.
 */
export class GeminiEmbeddings {
  constructor({ model = config.ai.embedding.model, dimensions = config.ai.embedding.dimensions, timeoutMs = config.ai.embedding.timeoutMs } = {}) {
    this.name = 'gemini'
    this.model = model
    this.dimensions = dimensions
    this.timeoutMs = timeoutMs
    this.usesPrefixes = /embedding-2/.test(model)
  }

  #request(text, kind) {
    const base = { model: `models/${this.model}`, outputDimensionality: this.dimensions }
    if (this.usesPrefixes) {
      const input = kind === 'query' ? `task: search result | query: ${text}` : `title: none | text: ${text}`
      return { ...base, content: { parts: [{ text: input }] } }
    }
    return { ...base, content: { parts: [{ text }] }, taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT' }
  }

  async #batch(texts, kind) {
    for (let attempt = 1; ; attempt++) {
      try {
        const json = await geminiPost(
          `/models/${this.model}:batchEmbedContents`,
          { requests: texts.map((t) => this.#request(t, kind)) },
          { timeoutMs: this.timeoutMs },
        )
        const out = json.embeddings
        if (!Array.isArray(out) || out.length !== texts.length) {
          throw new AiError('Gemini returned an unexpected number of embeddings', { code: 'AI_BAD_EMBEDDING' })
        }
        return out.map((e) => finalizeVector(e.values, this.dimensions))
      } catch (err) {
        // Free tiers rate-limit: back off and try again a couple of times
        if (!(err instanceof AiError) || !err.retryable || attempt >= 3) throw err
        await sleep(1000 * 2 ** (attempt - 1))
      }
    }
  }

  async embed(texts, { kind = 'document' } = {}) {
    const vectors = []
    for (let i = 0; i < texts.length; i += BATCH) vectors.push(...(await this.#batch(texts.slice(i, i + BATCH), kind)))
    return vectors
  }
}
