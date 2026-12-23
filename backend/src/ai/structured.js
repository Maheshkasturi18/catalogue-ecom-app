import { z } from 'zod'
import { AiError, AiOutputError } from './errors.js'

/** Zod schema -> the JSON Schema we send to the model (so one definition drives both). */
export function toJsonSchema(schema) {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema)
  return rest
}

function parseAndValidate(text, schema) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new AiOutputError('The model did not return valid JSON')
  }
  const result = schema.safeParse(data)
  if (!result.success) throw new AiOutputError(`The model's JSON had the wrong shape: ${result.error.issues[0]?.message}`)
  return result.data
}

/**
 * Asks the model for JSON and validates it against `schema` before anything uses it.
 * One quick retry for bad output or a fast transient error (429/5xx). A timeout is NOT retried,
 * so a slow model costs the shopper one timeout, not two.
 */
export async function generateStructured(llm, { system, prompt, schema }) {
  const jsonSchema = toJsonSchema(schema)
  let lastError
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const text = await llm.complete({
        system,
        prompt: attempt === 1 ? prompt : `${prompt}\n\nReturn ONLY valid JSON that matches the schema.`,
        jsonSchema,
      })
      return parseAndValidate(text, schema)
    } catch (err) {
      lastError = err
      if (!(err instanceof AiError) || !err.retryable) throw err
    }
  }
  throw lastError
}
