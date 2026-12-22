import { notFound } from '../utils/errors.js'

// Turns any unmatched URL into a 404.
export const notFoundHandler = (_req, _res, next) => next(notFound('Route not found'))

// Sends every error as JSON: known errors with their status and code, bad JSON as 400, anything else as a logged 500.
export function errorHandler(err, _req, res, _next) {
  if (err.isAppError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details && { details: err.details }) },
    })
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } })
  }
  console.error(err)
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } })
}
