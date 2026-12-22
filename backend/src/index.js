import { config } from './config/index.js'
import { pool } from './db/pool.js'
import { createApp } from './app.js'
import { startAuctionCloser } from './jobs/auctionCloser.js'

const app = createApp()
const server = app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`)
})
const stopCloser = startAuctionCloser()

async function shutdown() {
  stopCloser()
  server.close()
  await pool.end().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
