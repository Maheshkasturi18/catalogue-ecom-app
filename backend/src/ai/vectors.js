import { aiError } from './errors.js'

const badVector = (message) => aiError(message, { code: 'AI_BAD_EMBEDDING' })

// Cut to `dimensions` and re-normalise to unit length (Gemini needs this below its default size)
export function finalizeVector(values, dimensions) {
  if (!Array.isArray(values) || values.length < dimensions || !values.every(Number.isFinite)) {
    throw badVector(`Embedding must be a list of at least ${dimensions} numbers`)
  }
  const cut = values.slice(0, dimensions)
  const norm = Math.hypot(...cut)
  if (!norm) throw badVector('Embedding provider returned an all-zero vector')
  return cut.map((v) => v / norm)
}
