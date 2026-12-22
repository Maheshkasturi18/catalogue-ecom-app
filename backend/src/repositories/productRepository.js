import { query } from '../db/pool.js'

/** A product a shopper can actually buy or bid on right now (aliases: p = products, a = auctions). */
export const AVAILABLE_SQL = `((p.listing_type = 'fixed' AND p.stock > 0) OR (a.status = 'open' AND a.end_time > clock_timestamp()))`

// Whitelisted ORDER BY clauses. User input only ever selects a key, it is never interpolated.
const AUCTION_LIVE = `(a.status = 'open' AND a.end_time > now())`
const SORTS = {
  newest: 'p.created_at DESC, p.id DESC',
  price_asc: 'display_price ASC, p.id',
  price_desc: 'display_price DESC, p.id',
  // live auctions first, soonest ending first; everything else after
  ending_soon: `CASE WHEN ${AUCTION_LIVE} THEN 0 ELSE 1 END, a.end_time ASC NULLS LAST, p.id`,
  relevance: 'rank DESC, p.id',
}

/** Escape LIKE wildcards so user text is matched literally. */
const likePattern = (q) => `%${q.replace(/[\\%_]/g, '\\$&')}%`

export async function searchProducts({ q, category, type, sort, page, limit }) {
  const params = []
  const add = (v) => (params.push(v), `$${params.length}`)
  const where = [
    `p.status = 'active'`,
    // Hide auctions that have ended or been cancelled; scheduled and live ones are listed.
    `(a.id IS NULL OR (a.status IN ('open', 'scheduled') AND a.end_time > now()))`,
  ]
  let rank = '0'

  if (q) {
    const text = add(q)
    const like = add(likePattern(q))
    // Full-text (stemmed) OR plain substring, so "head" still finds "headphones"
    where.push(
      `(p.search @@ websearch_to_tsquery('english', ${text})
        OR p.title ILIKE ${like} ESCAPE '\\' OR p.description ILIKE ${like} ESCAPE '\\')`,
    )
    rank = `ts_rank(p.search, websearch_to_tsquery('english', ${text}))`
  }
  if (category) where.push(`c.slug = ${add(category)}`)
  if (type === 'fixed') where.push(`p.listing_type = 'fixed'`)
  if (type === 'auction') where.push(`p.listing_type IN ('auction', 'auction_buynow')`)

  const orderBy = SORTS[sort] ?? SORTS.newest
  const lim = add(limit)
  const off = add((page - 1) * limit)

  const { rows } = await query(
    `SELECT p.id, p.title, p.listing_type, p.price, p.stock, p.images[1] AS image,
            c.name AS category, c.slug AS category_slug, p.created_at,
            a.id AS auction_id, a.status AS auction_status, a.start_time, a.end_time,
            a.starting_price, a.current_bid, a.bid_count, a.buy_now_price,
            COALESCE(p.price, a.current_bid, a.starting_price) AS display_price,
            ${rank} AS rank,
            count(*) OVER() AS total,
            now() AS server_time
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN auctions a ON a.product_id = p.id
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}
      LIMIT ${lim} OFFSET ${off}`,
    params,
  )
  return rows
}

/**
 * Full product detail. reserve_price is deliberately NOT selected: only the boolean
 * `reserve_met` leaves the database.
 */
export async function findProductById(id) {
  const { rows } = await query(
    `SELECT p.id, p.title, p.description, p.specs, p.images, p.listing_type, p.price, p.stock,
            p.status, p.created_at, u.name AS seller_name,
            c.name AS category, c.slug AS category_slug,
            a.id AS auction_id, a.status AS auction_status, a.start_time, a.end_time,
            a.starting_price, a.min_increment, a.current_bid, a.bid_count, a.buy_now_price,
            (a.reserve_price IS NULL OR COALESCE(a.current_bid >= a.reserve_price, false)) AS reserve_met,
            CASE WHEN a.current_bid IS NULL THEN a.starting_price
                 ELSE a.current_bid + a.min_increment END AS next_min_bid,
            now() AS server_time
       FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN users u ON u.id = p.seller_id
       LEFT JOIN auctions a ON a.product_id = p.id
      WHERE p.id = $1 AND p.status = 'active'`,
    [id],
  )
  return rows[0] ?? null
}

export async function listCategories() {
  const { rows } = await query(
    `SELECT c.id, c.name, c.slug, count(p.id) FILTER (WHERE p.id IS NOT NULL
              AND (a.id IS NULL OR (a.status IN ('open','scheduled') AND a.end_time > now()))) AS product_count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id AND p.status = 'active'
       LEFT JOIN auctions a ON a.product_id = p.id
      GROUP BY c.id ORDER BY c.name`,
  )
  return rows
}

/** Cards for specific ids, in the order given. Always read from the database, so prices and bids are never AI-supplied. */
export async function getCardsByIds(ids) {
  if (ids.length === 0) return []
  const { rows } = await query(
    `SELECT p.id, p.title, p.listing_type, p.price, p.stock, p.images[1] AS image,
            c.name AS category, c.slug AS category_slug, p.created_at,
            a.id AS auction_id, a.status AS auction_status, a.start_time, a.end_time,
            a.starting_price, a.current_bid, a.bid_count, a.buy_now_price,
            COALESCE(p.price, a.current_bid, a.starting_price) AS display_price,
            now() AS server_time
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN auctions a ON a.product_id = p.id
      WHERE p.id = ANY($1::bigint[]) AND p.status = 'active'
      ORDER BY array_position($1::bigint[], p.id)`,
    [ids],
  )
  return rows
}
