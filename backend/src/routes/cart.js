import { Router } from 'express'
import { z } from 'zod'
import { requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import * as cart from '../services/cartService.js'

const router = Router()
router.use(requireRole('buyer')) // sellers and admins do not shop

const productParam = z.object({ productId: z.coerce.number().int().positive() })
const qty = z.coerce.number().int().min(1).max(cart.MAX_QTY)

router.get('/', async (req, res) => res.json(await cart.getCart(req.user)))

router.post('/items', validate(z.object({ product_id: z.coerce.number().int().positive(), qty: qty.default(1) })), async (req, res) => {
  res.status(201).json(await cart.addItem(req.user, req.valid.body))
})

router.patch('/items/:productId', validate(productParam, 'params'), validate(z.object({ qty })), async (req, res) => {
  res.json(await cart.setQty(req.user, req.valid.params.productId, req.valid.body.qty))
})

router.delete('/items/:productId', validate(productParam, 'params'), async (req, res) => {
  res.json(await cart.removeItem(req.user, req.valid.params.productId))
})

export default router
