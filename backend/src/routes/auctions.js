import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validation/common.js'
import { bidBody } from '../validation/auction.js'
import * as auction from '../controllers/auction.js'

const router = Router()

router.get('/:id', validate(idParam, 'params'), auction.getAuction)
router.get('/:id/bids', validate(idParam, 'params'), auction.getBids)
router.post('/:id/bids', requireAuth, validate(idParam, 'params'), validate(bidBody), auction.placeBid)
router.get('/:id/stream', validate(idParam, 'params'), auction.stream)

export default router
