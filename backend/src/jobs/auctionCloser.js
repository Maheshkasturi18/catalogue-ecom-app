import { runDueTransitions } from '../services/auctionService.js'

/**
 * Every second, opens auctions whose start time has passed and closes expired ones.
 * It works purely from database state, so a restart loses nothing, and it is safe to run
 * twice (or alongside the lazy checks) because every update is guarded by the auction status.
 * Returns a function that stops it.
 */
export function startAuctionCloser({ intervalMs = 1000 } = {}) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return // never overlap two runs
    running = true
    try {
      await runDueTransitions()
    } catch (err) {
      console.error('Auction closer failed:', err.message)
    } finally {
      running = false
    }
  }, intervalMs)
  return () => clearInterval(timer)
}
