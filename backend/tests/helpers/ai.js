import { FakeEmbeddings, FakeLlm } from '../../src/ai/providers/fake/index.js'
import { setEmbeddingProvider, setLlmProvider } from '../../src/ai/providers/index.js'
import { config } from '../../src/config/index.js'

/** Product ids the assistant put into the prompt's <catalogue>. */
export const idsInPrompt = (prompt) => [...prompt.matchAll(/<product id="(\d+)"/g)].map((m) => Number(m[1]))

/** A well-behaved model: recommends the first `n` products it was shown. */
export const recommendFirst = (n = 2) => (req) =>
  JSON.stringify({ answer: 'These look like a good fit.', product_ids: idsInPrompt(req.prompt).slice(0, n) })

export function installFakes(llmHandler = recommendFirst()) {
  const embeddings = new FakeEmbeddings({ dimensions: config.ai.embedding.dimensions })
  const llm = new FakeLlm(llmHandler)
  setEmbeddingProvider(embeddings)
  setLlmProvider(llm)
  config.ai.assistant.minSimilarity = 0.2 // the bag-of-words fake gives lower scores than a real model
  config.ai.assistant.rateLimitPerMinute = 100
  return { embeddings, llm }
}
