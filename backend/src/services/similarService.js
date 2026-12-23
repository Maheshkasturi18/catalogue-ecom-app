import { pool } from '../db/pool.js'
import * as similarQueries from '../queries/similar.js'
import { notFound } from '../utils/errors.js'
import { cardsByIds } from './catalogueService.js'

// Finds similar available products by vector distance, topped up with newest items from the same category when there are too few.
export async function getSimilar(productId, limit = 4) {
  const source = await similarQueries.getSource(pool, productId)
  if (!source) throw notFound('Product not found')

  const picked = new Map()
  if (source.has_vector) {
    for (const r of await similarQueries.findNearest(pool, productId, limit)) picked.set(r.id, r.similarity)
  }

  if (picked.size < limit) {
    const rows = await similarQueries.findSameCategory(pool, {
      categoryId: source.category_id,
      productId,
      excludeIds: [...picked.keys()],
      limit: limit - picked.size,
    })
    for (const r of rows) picked.set(r.id, null)
  }

  const cards = await cardsByIds([...picked.keys()])
  const items = cards.map((c) => ({ ...c, similarity: picked.get(c.id), reason: picked.get(c.id) == null ? 'same_category' : 'similar' }))
  const byEmbedding = items.filter((i) => i.reason === 'similar').length
  return { items, method: byEmbedding === 0 ? 'category' : byEmbedding === items.length ? 'embedding' : 'mixed' }
}
