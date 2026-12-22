import { AppError } from '../utils/errors.js'

/**
 * Sliding-window limiter kept in memory (fine for one process; use Redis for several).
 * `max` may be a function so the limit can be read from config at request time.
 */
export function rateLimit({ windowMs = 60_000, max, keyFn }) {
  const hits = new Map() // key -> timestamps of recent requests

  const middleware = (req, res, next) => {
    const now = Date.now()
    const key = keyFn(req)
    const limit = typeof max === 'function' ? max() : max
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
    if (recent.length >= limit) {
      const retryAfter = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000))
      res.set('Retry-After', String(retryAfter))
      return next(new AppError(429, 'RATE_LIMITED', `Too many requests. Try again in ${retryAfter} seconds.`))
    }
    recent.push(now)
    hits.set(key, recent)
    next()
  }

  // forget idle keys so the map cannot grow forever
  const sweeper = setInterval(() => {
    const now = Date.now()
    for (const [k, list] of hits) if (list.every((t) => now - t >= windowMs)) hits.delete(k)
  }, windowMs)
  sweeper.unref()

  middleware.reset = () => hits.clear()
  return middleware
}
