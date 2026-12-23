import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { loginSchema, signupSchema } from '../validation/auth.js'
import * as auth from '../controllers/auth.js'

const router = Router()

router.post('/signup', validate(signupSchema), auth.signup)
router.post('/login', validate(loginSchema), auth.login)
router.post('/logout', auth.logout)
router.get('/me', requireAuth, auth.me)

export default router
