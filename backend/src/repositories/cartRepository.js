// Cart SQL. Prices are always read from products/auctions at query time, never stored in the cart.

/** `available` is computed in SQL so the cart total can be summed as NUMERIC, not JS floats. */
export async function listCart(db, userId) {
  const { rows } = await db.query(
    `SELECT ci.product_id, ci.qty, ci.purchase_type, p.title, p.images[1] AS image, p.listing_type,
            p.stock, p.status AS product_status, a.id AS auction_id,
            CASE ci.purchase_type WHEN 'buy_now' THEN a.buy_now_price ELSE p.price END AS unit_price,
            CASE ci.purchase_type WHEN 'buy_now' THEN a.buy_now_price ELSE p.price END * ci.qty AS line_total,
            (p.status = 'active' AND CASE ci.purchase_type
               WHEN 'fixed' THEN p.listing_type = 'fixed' AND p.stock >= ci.qty
               ELSE p.listing_type = 'auction_buynow' AND a.status = 'open'
                    AND a.end_time > clock_timestamp() AND a.bid_count = 0 END) AS available,
            COALESCE(SUM(CASE ci.purchase_type WHEN 'buy_now' THEN a.buy_now_price ELSE p.price END * ci.qty)
                     FILTER (WHERE p.status = 'active' AND CASE ci.purchase_type
                       WHEN 'fixed' THEN p.listing_type = 'fixed' AND p.stock >= ci.qty
                       ELSE p.listing_type = 'auction_buynow' AND a.status = 'open'
                            AND a.end_time > clock_timestamp() AND a.bid_count = 0 END) OVER (), 0)::numeric(14, 2) AS cart_total
       FROM cart_items ci
       JOIN products p ON p.id = ci.product_id
       LEFT JOIN auctions a ON a.product_id = p.id
      WHERE ci.user_id = $1
      ORDER BY ci.product_id`,
    [userId],
  )
  return rows
}

export async function getProductForCart(db, productId) {
  const { rows } = await db.query(
    `SELECT p.id, p.title, p.status, p.listing_type, p.stock, a.id AS auction_id,
            (a.id IS NOT NULL AND a.status = 'open' AND a.end_time > clock_timestamp() AND a.bid_count = 0) AS buy_now_open
       FROM products p LEFT JOIN auctions a ON a.product_id = p.id
      WHERE p.id = $1`,
    [productId],
  )
  return rows[0] ?? null
}

export async function getQty(db, userId, productId) {
  const { rows } = await db.query('SELECT qty FROM cart_items WHERE user_id = $1 AND product_id = $2', [userId, productId])
  return rows[0]?.qty ?? 0
}

export async function upsertItem(db, userId, productId, qty, purchaseType) {
  await db.query(
    `INSERT INTO cart_items (user_id, product_id, qty, purchase_type) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, product_id) DO UPDATE SET qty = EXCLUDED.qty, purchase_type = EXCLUDED.purchase_type`,
    [userId, productId, qty, purchaseType],
  )
}

export async function removeItem(db, userId, productId) {
  const { rowCount } = await db.query('DELETE FROM cart_items WHERE user_id = $1 AND product_id = $2', [userId, productId])
  return rowCount > 0
}

export const clearCart = (db, userId) => db.query('DELETE FROM cart_items WHERE user_id = $1', [userId])
