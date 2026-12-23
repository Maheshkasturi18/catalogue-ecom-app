// Loads the products as the embedding model should see them, optionally only some ids or only those without a vector.
export async function loadProducts(db, { ids = null, onlyMissing = false } = {}) {
  const { rows } = await db.query(
    `SELECT p.id, p.title, p.description, p.specs, c.name AS category
       FROM products p JOIN categories c ON c.id = p.category_id
      WHERE ($1::bigint[] IS NULL OR p.id = ANY($1)) AND ($2::boolean = false OR p.embedding IS NULL)
      ORDER BY p.id`,
    [ids, onlyMissing],
  )
  return rows
}

// Stores a product's vector (already converted to pgvector's text form) with the model that made it.
export const saveEmbedding = (db, productId, vector, model) =>
  db.query('UPDATE products SET embedding = $2::vector, embedding_model = $3 WHERE id = $1', [productId, vector, model])
