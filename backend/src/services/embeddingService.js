import pgvector from 'pgvector'
import { pool } from '../db/pool.js'
import { config } from '../config/index.js'
import { embeddingText } from '../ai/embeddingText.js'
import { getEmbeddings } from '../ai/providers/index.js'
import * as embeddingQueries from '../queries/embedding.js'

// Embeds products in one batch, stores each vector with the model name, and returns how many were stored.
export async function embedProducts(opts = {}) {
  const products = await embeddingQueries.loadProducts(pool, opts)
  if (products.length === 0) return 0
  const provider = getEmbeddings()
  const vectors = await provider.embed(products.map(embeddingText), { kind: 'document' })
  for (const [i, p] of products.entries()) {
    if (vectors[i].length !== config.ai.embedding.dimensions) throw new Error('Embedding size does not match the vector column')
    await embeddingQueries.saveEmbedding(pool, p.id, pgvector.toSql(vectors[i]), provider.model)
  }
  return products.length
}

// Re-embeds one product after an admin edit, logging instead of failing so an AI outage never blocks the edit.
export async function embedProductBestEffort(productId) {
  try {
    await embedProducts({ ids: [productId] })
  } catch (err) {
    console.warn(`Could not embed product ${productId}: ${err.message}`)
  }
}
