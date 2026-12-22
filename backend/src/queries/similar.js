import { AVAILABLE_SQL } from './product.js'

// Gets the product's category and whether it has a vector, or null if it is not an active product.
export async function getSource(db, productId) {
  const { rows } = await db.query(
    `SELECT id, category_id, embedding IS NOT NULL AS has_vector FROM products WHERE id = $1 AND status = 'active'`,
    [productId],
  )
  return rows[0] ?? null
}

// Finds the nearest available products by cosine distance, with a similarity score.
export async function findNearest(db, productId, limit) {
  const { rows } = await db.query(
    `SELECT p.id, 1 - (p.embedding <=> s.embedding) AS similarity
       FROM products p
       JOIN products s ON s.id = $1
       LEFT JOIN auctions a ON a.product_id = p.id
      WHERE p.id <> s.id AND p.status = 'active' AND p.embedding IS NOT NULL AND ${AVAILABLE_SQL}
      ORDER BY p.embedding <=> s.embedding
      LIMIT $2`,
    [productId, limit],
  )
  return rows
}

// Finds the newest available products in a category, skipping the product itself and any ids already picked.
export async function findSameCategory(db, { categoryId, productId, excludeIds, limit }) {
  const { rows } = await db.query(
    `SELECT p.id FROM products p LEFT JOIN auctions a ON a.product_id = p.id
      WHERE p.category_id = $1 AND p.id <> $2 AND p.status = 'active' AND NOT (p.id = ANY($3::bigint[])) AND ${AVAILABLE_SQL}
      ORDER BY p.created_at DESC, p.id DESC LIMIT $4`,
    [categoryId, productId, excludeIds, limit],
  )
  return rows
}
