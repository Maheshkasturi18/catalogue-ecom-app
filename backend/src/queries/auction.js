const MIN_BID_SQL = `CASE WHEN a.current_bid IS NULL THEN a.starting_price ELSE a.current_bid + a.min_increment END`;
const IS_SOLD_SQL = `(current_bid IS NOT NULL AND (reserve_price IS NULL OR current_bid >= reserve_price))`;

// Takes the per-auction row lock; concurrent bidders queue here one at a time.
export async function lockAuction(db, id) {
  const { rows } = await db.query(
    "SELECT id FROM auctions WHERE id = $1 FOR UPDATE",
    [id],
  );
  return rows[0] ?? null;
}

// Reads everything the bid rules need after the lock, comparing money and time inside Postgres using clock_timestamp() (now() is frozen at transaction start).
export async function getBidContext(db, id, amount) {
  const { rows } = await db.query(
    `SELECT a.id, a.status, a.end_time, a.current_bid, a.highest_bidder_id, p.seller_id,
            clock_timestamp() >= a.end_time   AS ended,
            clock_timestamp() <  a.start_time AS not_started,
            ${MIN_BID_SQL}                    AS min_bid,
            $2::numeric >= ${MIN_BID_SQL}     AS amount_ok
       FROM auctions a JOIN products p ON p.id = a.product_id
      WHERE a.id = $1`,
    [id, amount],
  );
  return rows[0] ?? null;
}

// Finds an earlier bid made with the same idempotency key, so a retry is not a second bid.
export async function findBidByKey(db, auctionId, key) {
  const { rows } = await db.query(
    "SELECT id, bidder_id, amount, created_at FROM bids WHERE auction_id = $1 AND idempotency_key = $2",
    [auctionId, key],
  );
  return rows[0] ?? null;
}

// Inserts the bid row; the unique constraints on (auction, amount) and (auction, key) are the second line of defence.
export async function insertBid(db, { auctionId, bidderId, amount, key }) {
  const { rows } = await db.query(
    `INSERT INTO bids (auction_id, bidder_id, amount, idempotency_key, created_at)
     VALUES ($1, $2, $3, $4, clock_timestamp()) RETURNING id, amount, created_at`,
    [auctionId, bidderId, amount, key],
  );
  return rows[0];
}

// Records the new highest bid and adds 2 minutes if it arrived in the last 2 minutes (anti-sniping).
export async function applyBid(db, { auctionId, bidderId, amount }) {
  const { rows } = await db.query(
    `UPDATE auctions
        SET current_bid = $2, highest_bidder_id = $3, bid_count = bid_count + 1,
            end_time = CASE WHEN end_time - clock_timestamp() <= interval '2 minutes'
                            THEN end_time + interval '2 minutes' ELSE end_time END
      WHERE id = $1 RETURNING end_time`,
    [auctionId, amount, bidderId],
  );
  return rows[0];
}

// Opens scheduled auctions whose start time has passed (all of them, or just one id); safe to repeat.
export async function openDue(db, id = null) {
  const { rows } = await db.query(
    `UPDATE auctions SET status = 'open'
      WHERE status = 'scheduled' AND start_time <= clock_timestamp() AND end_time > clock_timestamp()
        AND ($1::bigint IS NULL OR id = $1)
      RETURNING id`,
    [id],
  );
  return rows.map((r) => r.id);
}

// Closes expired auctions in one statement; Postgres re-checks the WHERE after any lock wait, so a just-extended auction stays open.
export async function closeDue(db, id = null) {
  const { rows } = await db.query(
    `UPDATE auctions
        SET status    = CASE WHEN ${IS_SOLD_SQL} THEN 'closed_sold' ELSE 'closed_unsold' END,
            winner_id = CASE WHEN ${IS_SOLD_SQL} THEN highest_bidder_id END,
            closed_at = clock_timestamp()
      WHERE status IN ('open', 'scheduled') AND end_time <= clock_timestamp()
        AND ($1::bigint IS NULL OR id = $1)
      RETURNING id`,
    [id],
  );
  return rows.map((r) => r.id);
}

// Tells whether an auction with this id exists.
export async function auctionExists(db, id) {
  const { rows } = await db.query("SELECT 1 FROM auctions WHERE id = $1", [id]);
  return rows.length > 0;
}

// Public view of an auction; the reserve price is never selected, only the reserve_met flag.
export async function getPublicState(db, id, userId = null) {
  const { rows } = await db.query(
    `SELECT a.id, a.product_id, p.listing_type, a.status, a.start_time, a.end_time,
            a.starting_price, a.min_increment, a.current_bid, a.bid_count, a.buy_now_price,
            (a.reserve_price IS NULL OR COALESCE(a.current_bid >= a.reserve_price, false)) AS reserve_met,
            ${MIN_BID_SQL} AS next_min_bid,
            hb.name AS highest_bidder_name,
            ($2::bigint IS NOT NULL AND a.highest_bidder_id = $2) AS you_are_highest,
            ($2::bigint IS NOT NULL AND a.winner_id = $2)         AS you_won,
            ($2::bigint IS NOT NULL AND a.winner_id = $2 AND EXISTS (
               SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
                WHERE oi.product_id = a.product_id AND o.status = 'paid'
                  AND oi.purchase_type IN ('buy_now', 'auction_win'))) AS you_paid,
            clock_timestamp() AS server_time
       FROM auctions a
       JOIN products p ON p.id = a.product_id
       LEFT JOIN users hb ON hb.id = a.highest_bidder_id
      WHERE a.id = $1`,
    [id, userId],
  );
  return rows[0] ?? null;
}

// Lists the highest bids first, flagging the viewer's own bids.
export async function listBids(db, auctionId, userId = null, limit = 50) {
  const { rows } = await db.query(
    `SELECT b.id, b.amount, b.created_at, u.name AS bidder_name,
            ($2::bigint IS NOT NULL AND b.bidder_id = $2) AS is_you
       FROM bids b JOIN users u ON u.id = b.bidder_id
      WHERE b.auction_id = $1
      ORDER BY b.amount DESC LIMIT $3`,
    [auctionId, userId, limit],
  );
  return rows;
}

// Gets the winner's contact details for the "you won" email.
export async function getWinner(db, auctionId) {
  const { rows } = await db.query(
    `SELECT u.email, u.name, p.title, a.current_bid
       FROM auctions a JOIN users u ON u.id = a.winner_id JOIN products p ON p.id = a.product_id
      WHERE a.id = $1 AND a.status = 'closed_sold'`,
    [auctionId],
  );
  return rows[0] ?? null;
}
