import * as auctionService from '../services/auctionService.js'
import { openAuctionStream } from '../realtime/sse.js'
import { idempotencyKey } from '../utils/idempotency.js'

// Returns the auction's public state.
export async function getAuction(req, res) {
  res.json({ auction: await auctionService.getAuction(req.valid.params.id, req.user) })
}

// Returns the auction's bid history.
export async function getBids(req, res) {
  res.json({ items: await auctionService.getBids(req.valid.params.id, req.user) })
}

// Places a bid for the logged-in buyer.
export async function placeBid(req, res) {
  const result = await auctionService.placeBid({
    auctionId: req.valid.params.id,
    user: req.user,
    amount: req.valid.body.amount,
    idempotencyKey: idempotencyKey(req),
  })
  res.status(result.replayed ? 200 : 201).json(result)
}

// Opens the live update stream for an auction.
export async function stream(req, res) {
  const { id } = req.valid.params
  await auctionService.ensureAuctionExists(id)
  openAuctionStream(req, res, id)
}
