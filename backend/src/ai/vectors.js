import { AiError } from './errors.js'

/**
 * Makes any provider's vector exactly `dimensions` long and unit length.
 * Gemini embeddings are trained so a longer vector can be cut to a shorter prefix (then re-normalised)
 * and still work, and gemini-embedding-001 requires manual normalisation below its default size.
 * Doing it here also protects the vector(768) column if a provider ignores the requested size.
 */
export function finalizeVector(values, dimensions) {
  if (!Array.isArray(values) || values.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    throw new AiError('Embedding provider returned an invalid vector', { code: 'AI_BAD_EMBEDDING' })
  }
  if (values.length < dimensions) {
    throw new AiError(`Embedding has ${values.length} dimensions but ${dimensions} are required`, { code: 'AI_BAD_EMBEDDING' })
  }
  const cut = values.slice(0, dimensions)
  const norm = Math.hypot(...cut)
  if (!norm) throw new AiError('Embedding provider returned an all-zero vector', { code: 'AI_BAD_EMBEDDING' })
  return cut.map((v) => v / norm)
}
