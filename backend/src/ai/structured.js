import { z } from 'zod'
import { outputError } from './errors.js'

// One Zod schema drives both the request and the validation
export function toJsonSchema(schema) {
  const { $schema, ...rest } = z.toJSONSchema(schema)
  return rest
}

function parseAndValidate(text, schema) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw outputError('The model did not return valid JSON')
  }
  const result = schema.safeParse(data)
  if (!result.success) throw outputError(`The model's JSON had the wrong shape: ${result.error.issues[0]?.message}`)
  return result.data
}

// Ask for JSON and validate it. Retries once on retryable errors (timeouts are not retryable).
export async function generateStructured(llm, { system, prompt, schema }) {
  const jsonSchema = toJsonSchema(schema)
  const ask = async (text) => parseAndValidate(await llm.complete({ system, prompt: text, jsonSchema }), schema)

  try {
    return await ask(prompt)
  } catch (err) {
    if (!err.retryable) throw err
    return ask(`${prompt}\n\nReturn ONLY valid JSON that matches the schema.`)
  }
}
