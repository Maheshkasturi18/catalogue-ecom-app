import { config } from '../../config/index.js'
import { aiError, notConfiguredError } from '../errors.js'
import { createGeminiEmbeddings } from './gemini/embeddings.js'
import { createGeminiLlm } from './gemini/llm.js'
import { FakeEmbeddings } from './fake/index.js'

// Providers are picked by config. To add one, implement complete() or embed() and register it below.
let llm
let embeddings

const unknownProvider = (setting, provider) => aiError(`Unknown ${setting} "${provider}"`, { code: 'AI_NOT_CONFIGURED' })

function buildLlm() {
  const { provider } = config.ai.llm
  if (provider === 'gemini') return createGeminiLlm()
  if (provider === 'fake' && config.nodeEnv === 'test') throw notConfiguredError('Tests must inject a FakeLlm with setLlmProvider()')
  throw unknownProvider('LLM_PROVIDER', provider)
}

function buildEmbeddings() {
  const { provider, dimensions } = config.ai.embedding
  if (provider === 'gemini') return createGeminiEmbeddings()
  if (provider === 'fake' && config.nodeEnv === 'test') return new FakeEmbeddings({ dimensions })
  if (provider === 'none') throw notConfiguredError('EMBEDDING_PROVIDER=none: only precomputed vectors are available')
  throw unknownProvider('EMBEDDING_PROVIDER', provider)
}

export const getLlm = () => (llm ??= buildLlm())
export const getEmbeddings = () => (embeddings ??= buildEmbeddings())

// For tests
export const setLlmProvider = (p) => void (llm = p)
export const setEmbeddingProvider = (p) => void (embeddings = p)

// Summary for /api/health and `npm run ai:check`. Never includes the key.
export function aiStatus() {
  const { llm, embedding, gemini } = config.ai
  const hasKey = Boolean(gemini.apiKey)
  const ready = (provider) => provider !== 'none' && (provider !== 'gemini' || hasKey)
  const problems = []
  if ([llm.provider, embedding.provider].includes('gemini') && !hasKey) problems.push('GEMINI_API_KEY is not set: put it in backend/.env and restart the API')
  if (embedding.provider === 'none') problems.push('EMBEDDING_PROVIDER=none: only precomputed vectors are available')
  return {
    llm: { provider: llm.provider, model: llm.model, ready: ready(llm.provider) },
    embeddings: { provider: embedding.provider, model: embedding.model, dimensions: embedding.dimensions, ready: ready(embedding.provider) },
    problems,
  }
}
