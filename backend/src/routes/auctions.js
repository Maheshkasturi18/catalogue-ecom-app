import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import * as auctionRepo from '../repositories/auctionRepository.js'
import { pool } from '../db/pool.js'
import * as auctions from '../services/auctionService.js'
import { openAuctionStream } from '../realtime/sse.js'
import { notFound } from '../utils/errors.js'

const router = Router()

const idParam = z.object({ id: z.coerce.number().int().positive() })

// Amounts are validated as decimal strings and compared by Postgres as NUMERIC, never as floats.
const bidBody = z.object({
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places'))
    .refine((v) => Number(v) > 0, 'Amount must be greater than zero'),
})

router.get('/:id', validate(idParam, 'params'), async (req, res) => {
  res.json({ auction: await auctions.getAuction(req.valid.params.id, req.user) })
})

router.get('/:id/bids', validate(idParam, 'params'), async (req, res) => {
  res.json({ items: await auctions.getBids(req.valid.params.id, req.user) })
})

router.post('/:id/bids', requireAuth, validate(idParam, 'params'), validate(bidBody), async (req, res) => {
  // The browser sends one key per bid attempt, so a double-click or network retry cannot bid twice.
  const key = String(req.get('Idempotency-Key') ?? '').trim() || randomUUID()
  if (key.length > 100) return res.status(400).json({ error: { code: 'BAD_IDEMPOTENCY_KEY', message: 'Idempotency-Key is too long' } })
  const result = await auctions.placeBid({
    auctionId: req.valid.params.id,
    user: req.user,
    amount: req.valid.body.amount,
    idempotencyKey: key,
  })
  res.status(result.replayed ? 200 : 201).json(result)
})

router.get('/:id/stream', validate(idParam, 'params'), async (req, res) => {
  const { id } = req.valid.params
  if (!(await auctionRepo.auctionExists(pool, id))) throw notFound('Auction not found')
  openAuctionStream(req, res, id)
})

export default router
