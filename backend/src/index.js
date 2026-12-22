import { config } from './config/index.js'
import { pool } from './db/pool.js'
import { createApp } from './app.js'
import { startAuctionCloser } from './jobs/auctionCloser.js'
import { aiStatus } from './ai/providers/index.js'

const app = createApp()
const server = app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`)
})
const stopCloser = startAuctionCloser()
reportAiSetup()

async function shutdown() {
  stopCloser()
  server.close()
  await pool.end().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

/** One clear line at startup so a missing key or missing embeddings is never a mystery. Never prints the key. */
async function reportAiSetup() {
  const status = aiStatus()
  for (const problem of status.problems) console.warn(`AI: ${problem}. The assistant will use keyword search only.`)
  if (status.problems.length === 0) console.log(`AI: ${status.llm.provider} (${status.llm.model}) + ${status.embeddings.model}`)
  try {
    const { rows } = await pool.query('SELECT count(*) FILTER (WHERE embedding IS NOT NULL)::int AS embedded, count(*)::int AS total FROM products')
    if (rows[0].total > 0 && rows[0].embedded === 0) {
      console.warn('AI: no products have embeddings yet. Run "npm --prefix backend run ai:embed" then "npm --prefix backend run db:seed".')
    }
  } catch {
    /* database not ready yet: the health endpoint will report it */
  }
}
