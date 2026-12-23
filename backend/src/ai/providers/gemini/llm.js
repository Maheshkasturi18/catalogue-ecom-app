import { config } from '../../../config/index.js'
import { outputError } from '../../errors.js'
import { geminiPost } from './client.js'

// Returns the model's raw JSON text; generateStructured() validates it
export function createGeminiLlm({ model = config.ai.llm.model, timeoutMs = config.ai.llm.timeoutMs } = {}) {
  async function complete({ system, prompt, jsonSchema }) {
    const json = await geminiPost(
      `/models/${model}:generateContent`,
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: jsonSchema, maxOutputTokens: 800 },
      },
      { timeoutMs },
    )
    if (json.promptFeedback?.blockReason) throw outputError(`The request was blocked (${json.promptFeedback.blockReason})`)
    const candidate = json.candidates?.[0]
    if (!candidate) throw outputError('The model returned no answer')
    if (candidate.finishReason && candidate.finishReason !== 'STOP') throw outputError(`The model stopped early (${candidate.finishReason})`)
    const text = (candidate.content?.parts ?? []).map((p) => p.text ?? '').join('')
    if (!text.trim()) throw outputError('The model returned an empty answer')
    return text
  }

  return { name: 'gemini', model, complete }
}
