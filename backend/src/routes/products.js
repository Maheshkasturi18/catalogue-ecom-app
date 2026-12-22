import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../middleware/validate.js'
import * as catalogue from '../services/catalogueService.js'
import { getSimilar } from '../services/similarService.js'

const router = Router()

const listQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: z.string().regex(/^[a-z0-9-]+$/).max(50).optional(),
    type: z.enum(['fixed', 'auction']).optional(),
    sort: z.enum(['relevance', 'newest', 'price_asc', 'price_desc', 'ending_soon']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(48).default(12),
  })
  .transform((v) => ({
    ...v,
    q: v.q || undefined,
    // relevance only makes sense with a search term
    sort: v.sort === 'relevance' && !v.q ? 'newest' : (v.sort ?? (v.q ? 'relevance' : 'newest')),
  }))

router.get('/', validate(listQuery, 'query'), async (req, res) => {
  res.json(await catalogue.listProducts(req.valid.query))
})

const idParam = z.object({ id: z.coerce.number().int().positive() })

router.get('/:id', validate(idParam, 'params'), async (req, res) => {
  res.json(await catalogue.getProduct(req.valid.params.id))
})

router.get('/:id/similar', validate(idParam, 'params'), async (req, res) => {
  res.json(await getSimilar(req.valid.params.id))
})

export default router
