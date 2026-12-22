import { Router } from 'express'
import { z } from 'zod'
import { chat } from '../ai/rag/assistant.js'
import { config } from '../config/index.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { validate } from '../middleware/validate.js'

const router = Router()

// Per logged-in user, or per IP for visitors. The AI costs money and the free tier is small.
export const assistantLimiter = rateLimit({
  max: () => config.ai.assistant.rateLimitPerMinute,
  keyFn: (req) => (req.user ? `user:${req.user.id}` : `ip:${req.ip}`),
})

const body = z.object({
  message: z.string().trim().min(1, 'Ask a question').max(500, 'Please keep your question under 500 characters'),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().max(600) }))
    .max(20)
    .default([]),
})

router.post('/chat', assistantLimiter, validate(body), async (req, res) => {
  res.json(await chat(req.valid.body))
})

export default router
