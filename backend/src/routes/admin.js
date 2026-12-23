import { Router } from 'express'
import { requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { idParam } from '../validation/common.js'
import { createSchema, updateSchema } from '../validation/listing.js'
import * as admin from '../controllers/admin.js'

const router = Router()

// Every admin endpoint is checked on the server, because hiding links in the UI is not security.
router.use(requireRole('admin'))

router.get('/products', admin.listProducts)
router.get('/products/:id', validate(idParam, 'params'), admin.getProduct)
router.post('/products', validate(createSchema), admin.createProduct)
router.patch('/products/:id', validate(idParam, 'params'), validate(updateSchema), admin.updateProduct)

export default router
