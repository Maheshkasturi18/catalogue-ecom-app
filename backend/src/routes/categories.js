import { Router } from 'express'
import * as catalogue from '../services/catalogueService.js'

const router = Router()

router.get('/', async (_req, res) => {
  res.json({ items: await catalogue.listCategories() })
})

export default router
