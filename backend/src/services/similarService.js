import { pool } from '../db/pool.js'
import { AVAILABLE_SQL } from '../repositories/productRepository.js'
import { notFound } from '../utils/errors.js'
import { cardsByIds } from './catalogueService.js'

/**
 * "Similar items": nearest neighbours by embedding (pgvector cosine distance), available items only.
 * There is no LLM call here, but it is real embedding retrieval. If the product has no vector yet,
 * or too few neighbours exist, the list is topped up with newest items from the same category.
 */
export async function getSimilar(productId, limit = 4) {
  const { rows: src } = await pool.query(
    `SELECT id, category_id, embedding IS NOT NULL AS has_vector FROM products WHERE id = $1 AND status = 'active'`,
    [productId],
  )
  if (!src[0]) throw notFound('Product not found')

  const picked = new Map() // id -> similarity (null = chosen by category)
  if (src[0].has_vector) {
    const { rows } = await pool.query(
      `SELECT p.id, 1 - (p.embedding <=> s.embedding) AS similarity
         FROM products p
         JOIN products s ON s.id = $1
         LEFT JOIN auctions a ON a.product_id = p.id
        WHERE p.id <> s.id AND p.status = 'active' AND p.embedding IS NOT NULL AND ${AVAILABLE_SQL}
        ORDER BY p.embedding <=> s.embedding
        LIMIT $2`,
      [productId, limit],
    )
    for (const r of rows) picked.set(r.id, r.similarity)
  }

  if (picked.size < limit) {
    const { rows } = await pool.query(
      `SELECT p.id FROM products p LEFT JOIN auctions a ON a.product_id = p.id
        WHERE p.category_id = $1 AND p.id <> $2 AND p.status = 'active' AND NOT (p.id = ANY($3::bigint[])) AND ${AVAILABLE_SQL}
        ORDER BY p.created_at DESC, p.id DESC LIMIT $4`,
      [src[0].category_id, productId, [...picked.keys()], limit - picked.size],
    )
    for (const r of rows) picked.set(r.id, null)
  }

  const cards = await cardsByIds([...picked.keys()])
  const items = cards.map((c) => ({ ...c, similarity: picked.get(c.id), reason: picked.get(c.id) == null ? 'same_category' : 'similar' }))
  const byEmbedding = items.filter((i) => i.reason === 'similar').length
  return { items, method: byEmbedding === 0 ? 'category' : byEmbedding === items.length ? 'embedding' : 'mixed' }
}
