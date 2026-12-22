import { Router } from 'express'
import { assistantLimiter } from '../middleware/assistantLimiter.js'
import { validate } from '../middleware/validate.js'
import { chatBody } from '../validation/assistant.js'
import * as assistant from '../controllers/assistant.js'

const router = Router()

router.post('/chat', assistantLimiter, validate(chatBody), assistant.chat)

export default router
