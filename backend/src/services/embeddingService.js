import pgvector from 'pgvector'
import { pool } from '../db/pool.js'
import { config } from '../config/index.js'
import { embeddingText } from '../ai/embeddingText.js'
import { getEmbeddings } from '../ai/providers/index.js'

/** Products as the embedding model should see them. Pass ids to restrict, or onlyMissing to skip embedded ones. */
async function loadProducts({ ids = null, onlyMissing = false } = {}) {
  const { rows } = await pool.query(
    `SELECT p.id, p.title, p.description, p.specs, c.name AS category
       FROM products p JOIN categories c ON c.id = p.category_id
      WHERE ($1::bigint[] IS NULL OR p.id = ANY($1)) AND ($2::boolean = false OR p.embedding IS NULL)
      ORDER BY p.id`,
    [ids, onlyMissing],
  )
  return rows
}

/** Embeds products in batches and stores vector + model name. Returns how many were stored. */
export async function embedProducts(opts = {}) {
  const products = await loadProducts(opts)
  if (products.length === 0) return 0
  const provider = getEmbeddings()
  const vectors = await provider.embed(products.map(embeddingText), { kind: 'document' })
  for (const [i, p] of products.entries()) {
    if (vectors[i].length !== config.ai.embedding.dimensions) throw new Error('Embedding size does not match the vector column')
    await pool.query('UPDATE products SET embedding = $2::vector, embedding_model = $3 WHERE id = $1', [p.id, pgvector.toSql(vectors[i]), provider.model])
  }
  return products.length
}

/**
 * Re-embeds one product after an admin created or edited it. An AI outage must never block the edit,
 * so failures are logged and swallowed (the product just has no vector until `npm run ai:embed -- --db`).
 */
export async function embedProductBestEffort(productId) {
  try {
    await embedProducts({ ids: [productId] })
  } catch (err) {
    console.warn(`Could not embed product ${productId}: ${err.message}`)
  }
}
