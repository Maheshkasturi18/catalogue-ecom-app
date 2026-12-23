import { runDueTransitions } from '../services/auctionService.js'

// Every second opens auctions that have started and closes expired ones; returns a function that stops it.
export function startAuctionCloser({ intervalMs = 1000 } = {}) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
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
