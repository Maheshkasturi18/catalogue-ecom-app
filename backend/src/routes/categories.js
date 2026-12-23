import { Router } from 'express'
import * as category from '../controllers/category.js'

const router = Router()

router.get('/', category.listCategories)

export default router
