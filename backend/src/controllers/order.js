import * as checkoutService from '../services/checkoutService.js'
import { idempotencyKey } from '../utils/idempotency.js'

// Buys everything in the cart.
export async function checkout(req, res) {
  const result = await checkoutService.checkout({
    user: req.user,
    idempotencyKey: idempotencyKey(req),
    simulateFailure: req.valid.body.simulate_failure,
  })
  res.status(result.replayed ? 200 : 201).json(result)
}

// Lists the buyer's orders.
export async function listOrders(req, res) {
  res.json({ items: await checkoutService.listOrders(req.user) })
}

// Returns one of the buyer's orders.
export async function getOrder(req, res) {
  res.json({ order: await checkoutService.getOrder(req.user, req.valid.params.id) })
}

// Lists the auctions the buyer has won.
export async function listWins(req, res) {
  res.json({ items: await checkoutService.listWins(req.user) })
}

// Pays for a won auction.
export async function payForWin(req, res) {
  const result = await checkoutService.payForWin({
    user: req.user,
    auctionId: req.valid.params.auctionId,
    idempotencyKey: idempotencyKey(req),
    simulateFailure: req.valid.body.simulate_failure,
  })
  res.status(result.replayed ? 200 : 201).json(result)
}
