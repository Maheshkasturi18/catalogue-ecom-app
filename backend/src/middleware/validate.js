import { badRequest } from '../utils/errors.js'

/** Validates (and strips unknown keys from) req[source] with a Zod schema. */
export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source])
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    return next(badRequest('Invalid input', 'VALIDATION_ERROR', details))
  }
  // `req.query` is a getter in Express 5, so store parsed values separately
  req.valid = { ...(req.valid ?? {}), [source]: result.data }
  next()
}
