import { query } from '../db/pool.js'
import { forbidden, unauthorized } from '../utils/errors.js'

/** Loads the logged-in user (fresh from the DB, so role changes apply at once). */
export async function loadUser(req, _res, next) {
  const id = req.session?.userId
  if (!id) return next()
  const { rows } = await query('SELECT id, email, name, role FROM users WHERE id = $1', [id])
  if (rows[0]) req.user = rows[0]
  else delete req.session.userId // account no longer exists
  next()
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(unauthorized())
  next()
}

/** Server-side role check. Always use this on admin endpoints. */
export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(unauthorized())
  if (!roles.includes(req.user.role)) return next(forbidden())
  next()
}
