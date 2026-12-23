import { Router } from 'express'
import { requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validation/common.js'
import { auctionParam, payBody } from '../validation/order.js'
import * as order from '../controllers/order.js'

const router = Router()

// Applied per route, not router.use, because this router is mounted at /api and must not answer for unknown URLs.
const buyer = requireRole('buyer')

router.post('/checkout', buyer, validate(payBody), order.checkout)
router.get('/orders', buyer, order.listOrders)
router.get('/orders/:id', buyer, validate(idParam, 'params'), order.getOrder)
router.get('/me/wins', buyer, order.listWins)
router.post('/wins/:auctionId/pay', buyer, validate(auctionParam, 'params'), validate(payBody), order.payForWin)

export default router
