import { config } from '../../config/index.js'
import { AiError, AiNotConfiguredError } from '../errors.js'
import { GeminiEmbeddings } from './gemini/embeddings.js'
import { GeminiLlm } from './gemini/llm.js'
import { FakeEmbeddings } from './fake/index.js'

// Providers are chosen by configuration (LLM_PROVIDER / EMBEDDING_PROVIDER), not by code changes.
// To add one (OpenRouter, Ollama...): implement complete({system, prompt, jsonSchema}) -> string
// for an LLM, or embed(texts, {kind}) -> number[][] for embeddings, and register it below.
let llm
let embeddings

function buildLlm() {
  const { provider } = config.ai.llm
  if (provider === 'gemini') return new GeminiLlm()
  if (provider === 'fake' && config.nodeEnv === 'test') throw new AiNotConfiguredError('Tests must inject a FakeLlm with setLlmProvider()')
  throw new AiError(`Unknown LLM_PROVIDER "${provider}"`, { code: 'AI_NOT_CONFIGURED' })
}

function buildEmbeddings() {
  const { provider } = config.ai.embedding
  if (provider === 'gemini') return new GeminiEmbeddings()
  if (provider === 'fake' && config.nodeEnv === 'test') return new FakeEmbeddings({ dimensions: config.ai.embedding.dimensions })
  if (provider === 'none') throw new AiNotConfiguredError('EMBEDDING_PROVIDER=none: only precomputed vectors are available')
  throw new AiError(`Unknown EMBEDDING_PROVIDER "${provider}"`, { code: 'AI_NOT_CONFIGURED' })
}

export const getLlm = () => (llm ??= buildLlm())
export const getEmbeddings = () => (embeddings ??= buildEmbeddings())

// Dependency injection for tests
export const setLlmProvider = (p) => void (llm = p)
export const setEmbeddingProvider = (p) => void (embeddings = p)

/** Non-secret summary for /api/health and `npm run ai:check`. Never includes the key itself. */
export function aiStatus() {
  const hasKey = Boolean(config.ai.gemini.apiKey)
  const usesGemini = config.ai.llm.provider === 'gemini' || config.ai.embedding.provider === 'gemini'
  const problems = []
  if (usesGemini && !hasKey) problems.push('GEMINI_API_KEY is not set: put it in backend/.env and restart the API')
  if (config.ai.embedding.provider === 'none') problems.push('EMBEDDING_PROVIDER=none: only precomputed vectors are available')
  return {
    llm: { provider: config.ai.llm.provider, model: config.ai.llm.model, ready: config.ai.llm.provider !== 'gemini' || hasKey },
    embeddings: {
      provider: config.ai.embedding.provider,
      model: config.ai.embedding.model,
      dimensions: config.ai.embedding.dimensions,
      ready: config.ai.embedding.provider === 'none' ? false : config.ai.embedding.provider !== 'gemini' || hasKey,
    },
    problems,
  }
}
