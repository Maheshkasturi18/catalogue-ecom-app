// All SQL for auctions and bids. `db` is either the pool or a transaction client.
//
// Time rule: decisions about whether an auction is open use clock_timestamp() (the real
// wall clock), never now(). now() is frozen at the START of a transaction, i.e. before a
// bid has waited for the row lock, so it could accept a bid that actually arrives late.

const MIN_BID_SQL = `CASE WHEN a.current_bid IS NULL THEN a.starting_price ELSE a.current_bid + a.min_increment END`
const IS_SOLD_SQL = `(current_bid IS NOT NULL AND (reserve_price IS NULL OR current_bid >= reserve_price))`

/** Takes the per-auction lock. Concurrent bidders queue here, one at a time. */
export async function lockAuction(db, id) {
  const { rows } = await db.query('SELECT id FROM auctions WHERE id = $1 FOR UPDATE', [id])
  return rows[0] ?? null
}

/**
 * Everything the bid rules need, read AFTER the lock is held. All money comparison and all
 * clock comparison happen inside Postgres (NUMERIC and timestamptz), never in JS floats.
 */
export async function getBidContext(db, id, amount) {
  const { rows } = await db.query(
    `SELECT a.id, a.status, a.end_time, a.current_bid, p.seller_id,
            clock_timestamp() >= a.end_time   AS ended,
            clock_timestamp() <  a.start_time AS not_started,
            ${MIN_BID_SQL}                    AS min_bid,
            $2::numeric >= ${MIN_BID_SQL}     AS amount_ok
       FROM auctions a JOIN products p ON p.id = a.product_id
      WHERE a.id = $1`,
    [id, amount],
  )
  return rows[0] ?? null
}

export async function findBidByKey(db, auctionId, key) {
  const { rows } = await db.query(
    'SELECT id, bidder_id, amount, created_at FROM bids WHERE auction_id = $1 AND idempotency_key = $2',
    [auctionId, key],
  )
  return rows[0] ?? null
}

export async function insertBid(db, { auctionId, bidderId, amount, key }) {
  const { rows } = await db.query(
    `INSERT INTO bids (auction_id, bidder_id, amount, idempotency_key, created_at)
     VALUES ($1, $2, $3, $4, clock_timestamp()) RETURNING id, amount, created_at`,
    [auctionId, bidderId, amount, key],
  )
  return rows[0]
}

/** Records the new highest bid and applies anti-sniping (+2 min if within the last 2 min). */
export async function applyBid(db, { auctionId, bidderId, amount }) {
  const { rows } = await db.query(
    `UPDATE auctions
        SET current_bid = $2, highest_bidder_id = $3, bid_count = bid_count + 1,
            end_time = CASE WHEN end_time - clock_timestamp() <= interval '2 minutes'
                            THEN end_time + interval '2 minutes' ELSE end_time END
      WHERE id = $1 RETURNING end_time`,
    [auctionId, amount, bidderId],
  )
  return rows[0]
}

/** scheduled -> open once the start time has passed. Idempotent. */
export async function openDue(db, id = null) {
  const { rows } = await db.query(
    `UPDATE auctions SET status = 'open'
      WHERE status = 'scheduled' AND start_time <= clock_timestamp() AND end_time > clock_timestamp()
        AND ($1::bigint IS NULL OR id = $1)
      RETURNING id`,
    [id],
  )
  return rows.map((r) => r.id)
}

/**
 * Closes every expired auction in ONE statement. Idempotent: the status guard means a second
 * run changes nothing. If a bid extended end_time while this statement waited for the row
 * lock, Postgres re-checks the WHERE clause against the new row version, so an auction that
 * was just anti-sniped is NOT closed.
 */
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
  )
  return rows.map((r) => r.id)
}

export async function auctionExists(db, id) {
  const { rows } = await db.query('SELECT 1 FROM auctions WHERE id = $1', [id])
  return rows.length > 0
}

/** Public view of an auction. The reserve price is never selected; only `reserve_met`. */
export async function getPublicState(db, id, userId = null) {
  const { rows } = await db.query(
    `SELECT a.id, a.product_id, p.listing_type, a.status, a.start_time, a.end_time,
            a.starting_price, a.min_increment, a.current_bid, a.bid_count, a.buy_now_price,
            (a.reserve_price IS NULL OR COALESCE(a.current_bid >= a.reserve_price, false)) AS reserve_met,
            ${MIN_BID_SQL} AS next_min_bid,
            hb.name AS highest_bidder_name,
            ($2::bigint IS NOT NULL AND a.highest_bidder_id = $2) AS you_are_highest,
            ($2::bigint IS NOT NULL AND a.winner_id = $2)         AS you_won,
            clock_timestamp() AS server_time
       FROM auctions a
       JOIN products p ON p.id = a.product_id
       LEFT JOIN users hb ON hb.id = a.highest_bidder_id
      WHERE a.id = $1`,
    [id, userId],
  )
  return rows[0] ?? null
}

export async function listBids(db, auctionId, userId = null, limit = 50) {
  const { rows } = await db.query(
    `SELECT b.id, b.amount, b.created_at, u.name AS bidder_name,
            ($2::bigint IS NOT NULL AND b.bidder_id = $2) AS is_you
       FROM bids b JOIN users u ON u.id = b.bidder_id
      WHERE b.auction_id = $1
      ORDER BY b.amount DESC LIMIT $3`,
    [auctionId, userId, limit],
  )
  return rows
}

/** The winner's contact details, for the "you won" email. */
export async function getWinner(db, auctionId) {
  const { rows } = await db.query(
    `SELECT u.email, u.name, p.title, a.current_bid
       FROM auctions a JOIN users u ON u.id = a.winner_id JOIN products p ON p.id = a.product_id
      WHERE a.id = $1 AND a.status = 'closed_sold'`,
    [auctionId],
  )
  return rows[0] ?? null
}
