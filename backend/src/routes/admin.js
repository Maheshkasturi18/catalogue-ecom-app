import { Router } from 'express'
import { z } from 'zod'
import { requireRole } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import * as listings from '../services/listingService.js'

const router = Router()

// Every admin endpoint is checked on the server; hiding links in the UI is not security.
router.use(requireRole('admin'))

const idParam = z.object({ id: z.coerce.number().int().positive() })

router.get('/products', async (_req, res) => {
  res.json({ items: await listings.listAll() })
})

router.get('/products/:id', validate(idParam, 'params'), async (req, res) => {
  res.json({ product: await listings.getOne(req.valid.params.id) })
})

router.post('/products', validate(listings.createSchema), async (req, res) => {
  res.status(201).json({ product: await listings.createListing(req.user, req.valid.body) })
})

router.patch('/products/:id', validate(idParam, 'params'), validate(listings.updateSchema), async (req, res) => {
  res.json({ product: await listings.updateListing(req.valid.params.id, req.valid.body) })
})

export default router
