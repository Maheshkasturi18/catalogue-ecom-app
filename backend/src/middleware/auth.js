import { query } from '../db/pool.js'
import { forbidden, unauthorized } from '../utils/errors.js'

// Loads the logged-in user fresh from the database on every request, so role changes apply at once.
export async function loadUser(req, _res, next) {
  const id = req.session?.userId
  if (!id) return next()
  const { rows } = await query('SELECT id, email, name, role FROM users WHERE id = $1', [id])
  if (rows[0]) req.user = rows[0]
  else delete req.session.userId
  next()
}

// Rejects requests from visitors who are not logged in (401).
export function requireAuth(req, _res, next) {
  next(req.user ? undefined : unauthorized())
}

// Rejects users whose role is not allowed (401 if logged out, 403 if the wrong role); the real security check for admin endpoints.
export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(unauthorized())
  if (!roles.includes(req.user.role)) return next(forbidden())
  next()
}
