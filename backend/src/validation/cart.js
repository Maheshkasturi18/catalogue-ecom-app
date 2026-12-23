import { z } from 'zod'
import { MAX_QTY } from '../services/cartService.js'

const qty = z.coerce.number().int().min(1).max(MAX_QTY)

// Validates the :productId route parameter.
export const productParam = z.object({ productId: z.coerce.number().int().positive() })

// Validates adding to the cart (quantity defaults to 1).
export const addItemBody = z.object({ product_id: z.coerce.number().int().positive(), qty: qty.default(1) })

// Validates changing a quantity.
export const setQtyBody = z.object({ qty })
