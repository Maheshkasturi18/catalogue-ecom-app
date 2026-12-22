import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import * as checkout from '../services/checkoutService.js'

const router = Router()
// Applied per route (not router.use): this router is mounted at /api and must not answer for unknown URLs.
const buyer = requireRole('buyer')

const idParam = z.object({ id: z.coerce.number().int().positive() })
const auctionParam = z.object({ auctionId: z.coerce.number().int().positive() })
// The payment is a mock; this flag lets a demo show what a decline looks like.
const payBody = z.object({ simulate_failure: z.boolean().optional() })

// One key per purchase attempt: a double click or a retry returns the first result.
const keyOf = (req) => String(req.get('Idempotency-Key') ?? '').trim().slice(0, 100) || randomUUID()

router.post('/checkout', buyer, validate(payBody), async (req, res) => {
  const result = await checkout.checkout({ user: req.user, idempotencyKey: keyOf(req), simulateFailure: req.valid.body.simulate_failure })
  res.status(result.replayed ? 200 : 201).json(result)
})

router.get('/orders', buyer, async (req, res) => res.json({ items: await checkout.listOrders(req.user) }))

router.get('/orders/:id', buyer, validate(idParam, 'params'), async (req, res) => {
  res.json({ order: await checkout.getOrder(req.user, req.valid.params.id) })
})

router.get('/me/wins', buyer, async (req, res) => res.json({ items: await checkout.listWins(req.user) }))

router.post('/wins/:auctionId/pay', buyer, validate(auctionParam, 'params'), validate(payBody), async (req, res) => {
  const result = await checkout.payForWin({
    user: req.user,
    auctionId: req.valid.params.auctionId,
    idempotencyKey: keyOf(req),
    simulateFailure: req.valid.body.simulate_failure,
  })
  res.status(result.replayed ? 200 : 201).json(result)
})

export default router
