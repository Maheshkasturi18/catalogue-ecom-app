import { ipKeyGenerator, MemoryStore, rateLimit } from 'express-rate-limit'
import { config } from '../config/index.js'
import { appError } from '../utils/errors.js'

export const assistantLimitStore = new MemoryStore()

// Limits chat messages per minute for each logged-in user (or each IP for visitors), because every message costs a Gemini call.
export const assistantLimiter = rateLimit({
  windowMs: 60000,
  limit: () => config.ai.assistant.rateLimitPerMinute,
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : `ip:${ipKeyGenerator(req.ip)}`),
  store: assistantLimitStore,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, _res, next) => {
    const seconds = Math.max(1, Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000))
    next(appError(429, 'RATE_LIMITED', `Too many requests. Try again in ${seconds} seconds.`))
  },
})
