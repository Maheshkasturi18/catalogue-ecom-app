import { Router } from 'express'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validation/common.js'
import { listQuery } from '../validation/product.js'
import * as product from '../controllers/product.js'

const router = Router()

router.get('/', validate(listQuery, 'query'), product.listProducts)
router.get('/:id', validate(idParam, 'params'), product.getProduct)
router.get('/:id/similar', validate(idParam, 'params'), product.getSimilar)

export default router
