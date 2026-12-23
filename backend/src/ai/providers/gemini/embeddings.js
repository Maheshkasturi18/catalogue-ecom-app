import { config } from '../../../config/index.js'
import { aiError } from '../../errors.js'
import { finalizeVector } from '../../vectors.js'
import { geminiPost } from './client.js'

const BATCH = 20 // texts per request, free-tier friendly
const MAX_ATTEMPTS = 3
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// kind is 'document' (a product) or 'query' (the shopper's words)
export class GeminiEmbeddings {
  constructor({ model = config.ai.embedding.model, dimensions = config.ai.embedding.dimensions, timeoutMs = config.ai.embedding.timeoutMs } = {}) {
    this.name = 'gemini'
    this.model = model
    this.dimensions = dimensions
    this.timeoutMs = timeoutMs
    this.usesPrefixes = /embedding-2/.test(model) // embedding-2 takes a text prefix, not a task type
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
        if (!Array.isArray(json.embeddings) || json.embeddings.length !== texts.length) {
          throw aiError('Gemini returned an unexpected number of embeddings', { code: 'AI_BAD_EMBEDDING' })
        }
        return json.embeddings.map((e) => finalizeVector(e.values, this.dimensions))
      } catch (err) {
        // Rate limits and server errors: wait 1s, then 2s
        if (!err.retryable || attempt >= MAX_ATTEMPTS) throw err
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
