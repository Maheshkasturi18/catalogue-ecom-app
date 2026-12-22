import pgvector from 'pgvector'
import { pool } from '../../db/pool.js'
import { AVAILABLE_SQL } from '../../repositories/productRepository.js'

/**
 * The closest AVAILABLE products to a query vector by cosine similarity (pgvector `<=>` is cosine distance,
 * so similarity = 1 - distance). Sold-out items and ended auctions are never retrieved, so they can never be recommended.
 */
export async function retrieveProducts(queryVector, { limit, minSimilarity }) {
  const { rows } = await pool.query(
    `SELECT p.id, p.title, p.description, p.specs, p.listing_type, c.name AS category,
            1 - (p.embedding <=> $1::vector) AS similarity
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN auctions a ON a.product_id = p.id
      WHERE p.status = 'active' AND p.embedding IS NOT NULL AND ${AVAILABLE_SQL}
      ORDER BY p.embedding <=> $1::vector
      LIMIT $2`,
    [pgvector.toSql(queryVector), limit],
  )
  return rows.filter((r) => r.similarity >= minSimilarity)
}

/** True if at least one product has a vector. Without any, "no semantic match" would be misleading. */
export async function catalogueHasEmbeddings() {
  const { rows } = await pool.query('SELECT EXISTS (SELECT 1 FROM products WHERE embedding IS NOT NULL) AS has')
  return rows[0].has
}
