// Takes a lock, held until the transaction ends, so one buyer runs only one payment at a time.
export const lockBuyer = (db, userId) => db.query('SELECT pg_advisory_xact_lock($1)', [userId])

// Finds a buyer's earlier order made with the same idempotency key.
export async function findByKey(db, buyerId, key) {
  const { rows } = await db.query(
    "SELECT id, status FROM orders WHERE buyer_id = $1 AND idempotency_key = $2",
    [buyerId, key],
  );
  return rows[0] ?? null;
}

// Creates an empty order (total 0 until items are added) and returns its id.
export async function insertOrder(
  db,
  { buyerId, auctionId = null, key, status = "pending" },
) {
  const { rows } = await db.query(
    `INSERT INTO orders (buyer_id, auction_id, status, total, idempotency_key) VALUES ($1, $2, $3, 0, $4) RETURNING id`,
    [buyerId, auctionId, status, key],
  );
  return rows[0].id;
}

// Adds one line to an order.
export const insertItem = (
  db,
  orderId,
  productId,
  quantity,
  unitPrice,
  purchaseType,
) =>
  db.query(
    `INSERT INTO order_items (order_id, product_id, quantity, unit_price, purchase_type) VALUES ($1, $2, $3, $4, $5)`,
    [orderId, productId, quantity, unitPrice, purchaseType],
  );

// Sets the order total from its items inside Postgres (NUMERIC) and returns it.
export async function recomputeTotal(db, orderId) {
  const { rows } = await db.query(
    `UPDATE orders SET total = (SELECT COALESCE(SUM(unit_price * quantity), 0) FROM order_items WHERE order_id = $1)
      WHERE id = $1 RETURNING total`,
    [orderId],
  );
  return rows[0].total;
}

// Changes an order's status.
export const setStatus = (db, orderId, status) =>
  db.query("UPDATE orders SET status = $2 WHERE id = $1", [orderId, status]);

// Gets the cart lines to buy in product-id order, so every checkout locks rows in the same order and cannot deadlock.
export async function cartLines(db, userId) {
  const { rows } = await db.query(
    `SELECT ci.product_id, ci.qty, ci.purchase_type, p.title
       FROM cart_items ci JOIN products p ON p.id = ci.product_id
      WHERE ci.user_id = $1 ORDER BY ci.product_id`,
    [userId],
  );
  return rows;
}

// Takes stock atomically and returns the price read in the same statement; null means it could not be reserved.
export async function reserveStock(db, productId, qty) {
  const { rows } = await db.query(
    `UPDATE products SET stock = stock - $2, updated_at = now()
      WHERE id = $1 AND stock >= $2 AND status = 'active' AND listing_type = 'fixed'
      RETURNING price`,
    [productId, qty],
  );
  return rows[0] ?? null;
}

// Reads a product's stock details so a failed reservation can be explained to the buyer.
export async function describeStockProblem(db, productId) {
  const { rows } = await db.query(
    "SELECT title, stock, status, listing_type FROM products WHERE id = $1",
    [productId],
  );
  return rows[0] ?? null;
}

// Locks a product's auction and reports whether Buy-Now is still possible.
export async function lockBuyNowAuction(db, productId) {
  const { rows } = await db.query(
    `SELECT a.id, a.status, a.bid_count, a.buy_now_price, clock_timestamp() >= a.end_time AS ended,
            p.title, p.listing_type, p.status AS product_status
       FROM auctions a JOIN products p ON p.id = a.product_id
      WHERE a.product_id = $1 FOR UPDATE OF a`,
    [productId],
  );
  return rows[0] ?? null;
}

// Ends the auction at once in the buyer's favour at the Buy-Now price.
export async function closeAuctionForBuyNow(db, auctionId, buyerId) {
  await db.query(
    `UPDATE auctions SET status = 'closed_sold', winner_id = $2, highest_bidder_id = $2,
            current_bid = buy_now_price, closed_at = clock_timestamp() WHERE id = $1`,
    [auctionId, buyerId],
  );
}

// Removes one unit of stock if any is left and says whether it worked.
export async function takeLastUnit(db, productId) {
  const { rowCount } = await db.query(
    `UPDATE products SET stock = stock - 1 WHERE id = $1 AND stock >= 1`,
    [productId],
  );
  return rowCount === 1;
}

// Locks an auction row and returns its winner and price, so a win cannot be paid twice at once.
export async function lockWin(db, auctionId) {
  const { rows } = await db.query(
    `SELECT a.id, a.status, a.winner_id, a.current_bid, p.id AS product_id, p.title
       FROM auctions a JOIN products p ON p.id = a.product_id WHERE a.id = $1 FOR UPDATE OF a`,
    [auctionId],
  );
  return rows[0] ?? null;
}

// Tells whether a paid order already covers this auction item (Buy-Now or paying a win).
export async function isAuctionItemPaid(db, productId) {
  const { rows } = await db.query(
    `SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.product_id = $1 AND oi.purchase_type IN ('buy_now', 'auction_win') AND o.status = 'paid' LIMIT 1`,
    [productId],
  );
  return rows.length > 0;
}

const ORDER_SELECT = `
  SELECT o.id, o.status, o.total, o.created_at, o.auction_id,
         COALESCE(json_agg(json_build_object(
           'product_id', oi.product_id, 'title', p.title, 'image', p.images[1],
           'quantity', oi.quantity, 'unit_price', oi.unit_price::text, 'purchase_type', oi.purchase_type
         ) ORDER BY oi.id) FILTER (WHERE oi.id IS NOT NULL), '[]') AS items
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    LEFT JOIN products p ON p.id = oi.product_id`;

// Lists a buyer's orders, newest first, each with its items.
export async function listOrders(db, buyerId) {
  const { rows } = await db.query(
    `${ORDER_SELECT} WHERE o.buyer_id = $1 GROUP BY o.id ORDER BY o.id DESC`,
    [buyerId],
  );
  return rows;
}

// Gets one of the buyer's orders with its items.
export async function getOrder(db, buyerId, orderId) {
  const { rows } = await db.query(
    `${ORDER_SELECT} WHERE o.buyer_id = $1 AND o.id = $2 GROUP BY o.id`,
    [buyerId, orderId],
  );
  return rows[0] ?? null;
}

// Lists the auctions a user won, newest first, with whether each is already paid.
export async function listWins(db, userId) {
  const { rows } = await db.query(
    `SELECT a.id AS auction_id, p.id AS product_id, p.title, p.images[1] AS image,
            a.current_bid AS amount, a.closed_at, a.bid_count,
            EXISTS (SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
                     WHERE oi.product_id = p.id AND o.status = 'paid'
                       AND oi.purchase_type IN ('buy_now', 'auction_win')) AS paid
       FROM auctions a JOIN products p ON p.id = a.product_id
      WHERE a.winner_id = $1 AND a.status = 'closed_sold'
      ORDER BY a.closed_at DESC`,
    [userId],
  );
  return rows;
}
