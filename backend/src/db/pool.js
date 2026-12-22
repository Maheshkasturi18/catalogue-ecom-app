import pg from 'pg'
import { config } from '../config/index.js'

// BIGINT ids fit safely in a JS number at this scale. NUMERIC (money) is deliberately
// left as a string so no float rounding ever touches it.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v))

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // Each waiting bidder holds a connection while queued on the auction row lock
  max: Number(process.env.PG_POOL_MAX ?? 20),
})

pool.on('error', (err) => console.error('Unexpected Postgres error', err))

export const query = (text, params) => pool.query(text, params)

/**
 * Runs `fn(client)` inside one transaction. Commits if it returns, rolls back if it throws.
 * Anything that must survive a "rejected" outcome (e.g. closing an expired auction) should be
 * returned from `fn` instead of thrown, so it commits.
 */
export async function withTransaction(fn) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
