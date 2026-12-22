import { config } from '../../../config/index.js'
import { AiOutputError } from '../../errors.js'
import { geminiPost } from './client.js'

/** LLM provider: returns the model's raw JSON text. Validation happens in generateStructured(). */
export class GeminiLlm {
  constructor({ model = config.ai.llm.model, timeoutMs = config.ai.llm.timeoutMs } = {}) {
    this.name = 'gemini'
    this.model = model
    this.timeoutMs = timeoutMs
  }

  async complete({ system, prompt, jsonSchema }) {
    const json = await geminiPost(
      `/models/${this.model}:generateContent`,
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: jsonSchema,
          maxOutputTokens: 800,
        },
      },
      { timeoutMs: this.timeoutMs },
    )
    if (json.promptFeedback?.blockReason) throw new AiOutputError(`The request was blocked (${json.promptFeedback.blockReason})`)
    const candidate = json.candidates?.[0]
    if (!candidate) throw new AiOutputError('The model returned no answer')
    if (candidate.finishReason && candidate.finishReason !== 'STOP') {
      throw new AiOutputError(`The model stopped early (${candidate.finishReason})`)
    }
    const text = (candidate.content?.parts ?? []).map((p) => p.text ?? '').join('')
    if (!text.trim()) throw new AiOutputError('The model returned an empty answer')
    return text
  }
}
