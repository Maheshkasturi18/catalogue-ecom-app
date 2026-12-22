import { createHash } from 'node:crypto'
import { config } from '../config/index.js'

const { provider, model, dimensions, openaiApiKey } = config.embedding

// Deterministic pseudo-embedding so the pipeline runs without an API key.
// It is NOT semantic: similar meanings do not produce similar vectors.
function stubEmbedding(text) {
  const vec = new Array(dimensions)
  let block = createHash('sha256').update(text).digest()
  for (let i = 0; i < dimensions; i++) {
    if (i % block.length === 0) block = createHash('sha256').update(block).digest()
    vec[i] = block[i % block.length] / 127.5 - 1
  }
  const norm = Math.hypot(...vec) || 1
  return vec.map((v) => v / norm)
}

async function openaiEmbedding(text) {
  if (!openaiApiKey) throw new Error('OPENAI_API_KEY is required for the openai provider')
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${openaiApiKey}`,
    },
    body: JSON.stringify({ model, input: text, dimensions }),
  })
  if (!res.ok) throw new Error(`Embedding request failed: ${res.status}`)
  const json = await res.json()
  return json.data[0].embedding
}

/** Returns an embedding (number[]) of length config.embedding.dimensions. */
export function embed(text) {
  return provider === 'openai' ? openaiEmbedding(text) : stubEmbedding(text)
}

/** Text used to embed a product. */
export const productText = (p) => `${p.name}. ${p.description ?? ''}`.trim()
