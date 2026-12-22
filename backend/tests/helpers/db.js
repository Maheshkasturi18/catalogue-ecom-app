import { pool } from '../../src/db/pool.js'

export { pool }

/** Empties every table. Refuses to run anywhere except a database whose name ends in _test. */
export async function resetDb() {
  const { rows } = await pool.query('SELECT current_database() AS db')
  if (!rows[0].db.endsWith('_test')) throw new Error(`resetDb refused: connected to "${rows[0].db}"`)
  await pool.query(
    'TRUNCATE order_items, orders, cart_items, bids, auctions, products, categories, users, session RESTART IDENTITY CASCADE',
  )
}

/** Runs SQL against one auction using the DATABASE clock, e.g. endsIn(id, '-1 second'). */
export const setEnd = (auctionId, interval) =>
  pool.query(`UPDATE auctions SET end_time = clock_timestamp() + $2::interval WHERE id = $1`, [auctionId, interval])

export const getAuctionRow = async (id) => (await pool.query('SELECT * FROM auctions WHERE id = $1', [id])).rows[0]
export const getBidRows = async (auctionId) =>
  (await pool.query('SELECT * FROM bids WHERE auction_id = $1 ORDER BY id', [auctionId])).rows
