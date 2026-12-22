import { Router } from 'express'
import { requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { addItemBody, productParam, setQtyBody } from '../validation/cart.js'
import * as cart from '../controllers/cart.js'

const router = Router()

// Sellers and admins do not shop.
router.use(requireRole('buyer'))

router.get('/', cart.getCart)
router.post('/items', validate(addItemBody), cart.addItem)
router.patch('/items/:productId', validate(productParam, 'params'), validate(setQtyBody), cart.setQty)
router.delete('/items/:productId', validate(productParam, 'params'), cart.removeItem)

export default router
